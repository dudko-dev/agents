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
