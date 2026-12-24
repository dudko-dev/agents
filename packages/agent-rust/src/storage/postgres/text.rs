//! Text and JSON on the way to Postgres and back.
//!
//! Postgres refuses the character U+0000 in `text`. A free string of the model (a title, a
//! chunk's text, a legacy key...) may hold it, so every such string is written escaped: U+0000 as
//! U+0001 U+0001, and U+0001 itself as U+0001 U+0002. Every other character is itself. The
//! escape keeps code point order and prefixes (`a < b` and `a` starts `b` stay true of the
//! escaped texts), so ordering, ranges and prefix searches work on the column as it is. Names
//! (owners, ids, namespaces) hold no control characters and are unchanged by it.
//!
//! JSON goes into `json` columns, not `jsonb`: `json` keeps the text as it was written (the
//! order of keys, `-0.0`, `1.0`), where `jsonb` reorders keys and rewrites numbers, and `json`
//! takes the `\u0000` escape that `jsonb` refuses.

use super::super::{StorageError, StorageResult};
use crate::storage::checks;
use serde::Deserialize;
use serde_json::Value;
use std::borrow::Cow;

/// The stack a deeply nested value is read on: parsing recurses once for each level, and the
/// caller's thread (an async worker has 2 MiB) may not hold [`checks::MAX_DEPTH`] of them.
const DEEP_STACK: usize = 16 << 20;

pub(super) fn enc(text: &str) -> Cow<'_, str> {
    if !text.bytes().any(|b| b <= 1) {
        return Cow::Borrowed(text);
    }
    let mut out = String::with_capacity(text.len() + 8);
    for c in text.chars() {
        match c {
            '\u{0}' => out.push_str("\u{1}\u{1}"),
            '\u{1}' => out.push_str("\u{1}\u{2}"),
            c => out.push(c),
        }
    }
    Cow::Owned(out)
}

pub(super) fn dec(text: String) -> StorageResult<String> {
    if !text.bytes().any(|b| b == 1) {
        return Ok(text);
    }
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        if c != '\u{1}' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some('\u{1}') => out.push('\u{0}'),
            Some('\u{2}') => out.push('\u{1}'),
            _ => return Err(corrupt("a text")),
        }
    }
    Ok(out)
}

/// A row that is not what this code writes.
pub(super) fn corrupt(what: &str) -> StorageError {
    StorageError::internal(format!("the database holds {what} this code cannot read"))
}

/// The text of a `json` column. `invalid_argument` for a value nested deeper than
/// [`checks::MAX_DEPTH`].
pub(super) fn json_text(value: &Value) -> StorageResult<String> {
    checks::json(value)?;
    serde_json::to_string(value).map_err(|_| StorageError::invalid("a value that is not JSON"))
}

/// The value of a `json` column.
pub(super) fn json_value(text: &str) -> StorageResult<Value> {
    // Nearly every value is within `serde_json`'s own limit of 127 levels.
    serde_json::from_str(text).or_else(|_| deep_value(text))
}

fn deep_value(text: &str) -> StorageResult<Value> {
    let unreadable = || corrupt("a JSON value");
    // This code writes nothing deeper: without the bound, a row written by something else could
    // overflow any stack.
    if deeper_than(text, checks::MAX_DEPTH) {
        return Err(unreadable());
    }
    let parse = || -> serde_json::Result<Value> {
        let mut parser = serde_json::Deserializer::from_str(text);
        parser.disable_recursion_limit();
        let value = Value::deserialize(&mut parser)?;
        parser.end()?;
        Ok(value)
    };
    std::thread::scope(|scope| {
        std::thread::Builder::new()
            .stack_size(DEEP_STACK)
            .spawn_scoped(scope, parse)
            .map_err(|_| StorageError::internal("no thread to read a deeply nested value on"))?
            .join()
            .map_err(|_| unreadable())?
            .map_err(|_| unreadable())
    })
}

/// Whether arrays and objects open more than `max` levels deep, outside the text's strings.
fn deeper_than(text: &str, max: usize) -> bool {
    let (mut depth, mut in_string, mut escaped) = (0usize, false, false);
    for byte in text.bytes() {
        match byte {
            _ if escaped => escaped = false,
            b'\\' if in_string => escaped = true,
            b'"' => in_string = !in_string,
            b'[' | b'{' if !in_string => {
                depth += 1;
                if depth > max {
                    return true;
                }
            }
            b']' | b'}' if !in_string => depth = depth.saturating_sub(1),
            _ => {}
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_escape_keeps_text_order_and_prefixes() {
        let mut texts = vec![
            "",
            "\u{0}",
            "\u{0}a",
            "\u{1}",
            "\u{1}\u{1}",
            "\u{2}",
            "a",
            "a\u{0}",
            "a\u{0}b",
            "a\u{1}",
            "a\u{1}\u{2}",
            "a\u{2}",
            "ab",
            "b",
            "\u{7f}",
            "é",
            "\u{10000}",
        ];
        texts.sort_unstable();
        for a in &texts {
            assert_eq!(dec(enc(a).into_owned()).unwrap(), *a);
            assert!(!enc(a).contains('\u{0}'));
            for b in &texts {
                assert_eq!(enc(a).cmp(&enc(b)), a.cmp(b), "{a:?} {b:?}");
                assert_eq!(
                    enc(b).starts_with(enc(a).as_ref()),
                    b.starts_with(a),
                    "{a:?} {b:?}"
                );
            }
        }
        assert!(dec("\u{1}".into()).is_err());
        assert!(dec("\u{1}a".into()).is_err());
    }

    #[test]
    fn guard_json_is_read_back_up_to_the_contract_depth_and_no_deeper() {
        let nested = |n: usize| (0..n).fold(Value::Null, |v, _| Value::Array(vec![v]));
        for depth in [127, 128, checks::MAX_DEPTH] {
            let text = json_text(&nested(depth)).unwrap();
            assert_eq!(json_value(&text).unwrap(), nested(depth), "{depth}");
        }
        assert!(json_text(&nested(checks::MAX_DEPTH + 1)).is_err());
        // A row this code did not write: refused, on whatever stack.
        for depth in [checks::MAX_DEPTH + 1, 1_000_000] {
            let text = format!("{}{}", "[".repeat(depth), "]".repeat(depth));
            assert!(json_value(&text).is_err(), "{depth}");
        }
        // Brackets inside a string are not levels.
        let text = format!(r#"["\"{}"]"#, "[".repeat(checks::MAX_DEPTH + 1));
        assert!(!deeper_than(&text, checks::MAX_DEPTH));
    }
}
