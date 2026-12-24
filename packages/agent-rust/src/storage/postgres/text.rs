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
use serde_json::Value;
use std::borrow::Cow;

/// The deepest JSON that reads back (`serde_json` refuses to read deeper).
const JSON_MAX_DEPTH: usize = 127;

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

/// Whether arrays and objects nest no deeper than what can be read back.
fn shallow(value: &Value, depth: usize) -> bool {
    match value {
        Value::Array(items) => {
            depth < JSON_MAX_DEPTH && items.iter().all(|v| shallow(v, depth + 1))
        }
        Value::Object(map) => depth < JSON_MAX_DEPTH && map.values().all(|v| shallow(v, depth + 1)),
        _ => true,
    }
}

/// The text of a `json` column. `invalid_argument` for a value nested deeper than it could be
/// read back.
pub(super) fn json_text(value: &Value) -> StorageResult<String> {
    if !shallow(value, 0) {
        return Err(StorageError::invalid(format!(
            "JSON nested deeper than {JSON_MAX_DEPTH}"
        )));
    }
    serde_json::to_string(value).map_err(|_| StorageError::invalid("a value that is not JSON"))
}

pub(super) fn json_value(text: &str) -> StorageResult<Value> {
    serde_json::from_str(text).map_err(|_| corrupt("a JSON value"))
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
    fn json_is_refused_when_it_could_not_be_read_back() {
        let nested = |n: usize| (0..n).fold(Value::Null, |v, _| Value::Array(vec![v]));
        let text = json_text(&nested(JSON_MAX_DEPTH)).unwrap();
        assert_eq!(json_value(&text).unwrap(), nested(JSON_MAX_DEPTH));
        assert!(json_text(&nested(JSON_MAX_DEPTH + 1)).is_err());
    }
}
