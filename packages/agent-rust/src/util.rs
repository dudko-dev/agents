//! Small helpers shared by the modules. Lengths are counted in UTF-16 code units wherever a text
//! limit is shared with the TypeScript cores (`String.length` there), so a cap cuts in the same place.

use serde_json::Value;

/// The length of `s` in UTF-16 code units (JavaScript's `String.length`).
pub fn len16(s: &str) -> usize {
    s.encode_utf16().count()
}

/// The first `n` UTF-16 code units of `s`, never splitting a character.
pub fn take16(s: &str, n: usize) -> &str {
    let mut units = 0;
    for (i, c) in s.char_indices() {
        units += c.len_utf16();
        if units > n {
            return &s[..i];
        }
    }
    s
}

/// `s` cut to `max` characters, the last one an ellipsis.
pub fn clip(s: &str, max: usize) -> String {
    if len16(s) > max {
        format!("{}…", take16(s, max.saturating_sub(1)))
    } else {
        s.to_string()
    }
}

/// `s` cut to `max` characters for a log or a prompt line, saying how much is not shown.
pub fn clip_for_log(s: &str, max: usize) -> String {
    let n = len16(s);
    if n > max {
        format!(
            "{}… [{} more characters not shown in this log - not missing from the result itself]",
            take16(s, max),
            n - max
        )
    } else {
        s.to_string()
    }
}

/// A random UUID (v4).
pub fn random_uuid() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// Milliseconds since the epoch.
pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// A value as the text a model or a log reads: a string as it is, anything else as JSON.
pub fn value_text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

/// JavaScript's `Math.round` of a non-negative number.
pub fn js_round(x: f64) -> u64 {
    (x + 0.5).floor().max(0.0) as u64
}

/// A number in base 36 (JavaScript's `toString(36)`).
pub fn base36(mut n: u64) -> String {
    if n == 0 {
        return "0".into();
    }
    let mut out = Vec::new();
    while n > 0 {
        out.push(b"0123456789abcdefghijklmnopqrstuvwxyz"[(n % 36) as usize]);
        n /= 36;
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}
