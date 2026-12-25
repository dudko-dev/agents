//! The two texts every backend writes the same way: the name of who holds a blob, and the id of a
//! key of an older store that breaks the rules of an id.

use super::types::ID_MAX_CHARS;
use sha2::{Digest, Sha256};
use std::fmt::Write;

/// What is left of a key that is too long: 988 characters + `%~` + 32 hex digits.
const LEGACY_KEPT_CHARS: usize = 988;

/// A holder's whole key in one text (`blob_refs.refId`): each part percent-encoded (the UTF-8
/// bytes; everything but `A-Z a-z 0-9 - . _ ~` as `%XX`, upper case), joined with `/`. A file's
/// parts are its namespace and path, a message's its chat id and message id.
pub fn ref_id(parts: &[&str]) -> String {
    let mut out = String::new();
    for (i, part) in parts.iter().enumerate() {
        if i > 0 {
            out.push('/');
        }
        for &b in part.as_bytes() {
            if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~') {
                out.push(char::from(b));
            } else {
                let _ = write!(out, "%{b:02X}");
            }
        }
    }
    out
}

/// The id a key of an older store gets (README, "Legacy keys"): control characters and `%` as
/// `%XX`, the empty key as `%`, and a key too long cut with a hash of the whole. The same key
/// always gets the same id; a row keeps the original beside it (`legacyKey`).
pub fn legacy_id(key: &str) -> String {
    if key.is_empty() {
        return "%".into();
    }
    let units: Vec<String> = key
        .chars()
        .map(|c| {
            if (c as u32) < 0x20 || c == '\u{7f}' || c == '%' {
                format!("%{:02X}", c as u32)
            } else {
                c.to_string()
            }
        })
        .collect();
    let length = |unit: &String| unit.chars().count();
    if units.iter().map(length).sum::<usize>() <= ID_MAX_CHARS {
        return units.concat();
    }
    let mut kept = String::new();
    let mut n = 0;
    for unit in &units {
        if n + length(unit) > LEGACY_KEPT_CHARS {
            break;
        }
        kept.push_str(unit);
        n += length(unit);
    }
    kept.push_str("%~");
    for b in &Sha256::digest(key.as_bytes())[..16] {
        let _ = write!(kept, "{b:02x}");
    }
    kept
}

/// The first text after all that start with `prefix`, in code point order; none when there is no
/// such text.
#[cfg(any(feature = "storage-sqlite", feature = "storage-postgres"))]
pub(crate) fn past_prefix(prefix: &str) -> Option<String> {
    let mut chars: Vec<char> = prefix.chars().collect();
    while let Some(last) = chars.pop() {
        // The next code point there is: surrogates are not characters.
        let next = match last {
            '\u{d7ff}' => Some('\u{e000}'),
            c => char::from_u32(u32::from(c) + 1),
        };
        if let Some(next) = next {
            chars.push(next);
            return Some(chars.into_iter().collect());
        }
    }
    None
}

#[cfg(all(test, any(feature = "storage-sqlite", feature = "storage-postgres")))]
mod tests {
    use super::*;

    #[test]
    fn the_end_of_a_prefix() {
        assert_eq!(past_prefix("ab").as_deref(), Some("ac"));
        // Past the surrogates, which are no characters.
        assert_eq!(past_prefix("a\u{d7ff}").as_deref(), Some("a\u{e000}"));
        assert_eq!(past_prefix("a\u{10ffff}").as_deref(), Some("b"));
        assert_eq!(past_prefix("\u{10ffff}"), None);
        assert_eq!(past_prefix(""), None);
    }
}
