//! The words of a text: the storage contract's base rule of splitting words, tokenizer id
//! [`TOKENIZER`] (`packages/agent-protocol/storage`, "Search"; `fixtures/search/words.json`).

use std::collections::HashSet;
use std::sync::LazyLock;

use icu_normalizer::{ComposingNormalizerBorrowed, DecomposingNormalizerBorrowed};
use regex::Regex;

use crate::util::take16;

/// The tokenizer's id: an index whose words were made by another one is made again.
pub const TOKENIZER: &str = "t1-basic";

/// A word is cut to this many characters.
pub(super) const MAX_TOKEN_CHARS: usize = 48;
/// A query's first UTF-16 units that count, and its distinct words.
pub(super) const MAX_QUERY_UNITS: usize = 500;
pub(super) const MAX_QUERY_TERMS: usize = 32;
/// A query word of this many characters also matches the words it begins.
pub(super) const PREFIX_MIN_CHARS: usize = 4;

/// The scripts written without spaces between words.
const NO_SPACE: &str = r"[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]+";

static NO_SPACE_RUN: LazyLock<Regex> = LazyLock::new(|| Regex::new(NO_SPACE).unwrap());
static WORD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\p{L}\p{M}\p{N}]+").unwrap());
static FORMAT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\p{Cf}").unwrap());
static LETTER_OR_DIGIT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\p{L}\p{N}]").unwrap());
static DIGIT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\p{N}").unwrap());

/// A text as it is matched: format characters removed, compatibility forms and case folded, the
/// few letters that do not decompose replaced, accents and vowel points removed.
pub fn fold(text: &str) -> String {
    let plain = FORMAT.replace_all(text, "");
    let lower = ComposingNormalizerBorrowed::new_nfkc()
        .normalize(&plain)
        .to_lowercase();
    let mut replaced = String::with_capacity(lower.len());
    for c in lower.chars() {
        match c {
            'ß' => replaced.push_str("ss"),
            'æ' => replaced.push_str("ae"),
            'œ' => replaced.push_str("oe"),
            'ø' => replaced.push('o'),
            'đ' | 'ð' => replaced.push('d'),
            'ł' => replaced.push('l'),
            'ı' => replaced.push('i'),
            'þ' => replaced.push_str("th"),
            'ħ' => replaced.push('h'),
            'ς' => replaced.push('σ'),
            other => replaced.push(other),
        }
    }
    let bare: String = DecomposingNormalizerBorrowed::new_nfd()
        .normalize(&replaced)
        .chars()
        .filter(|c| !is_removed_mark(*c))
        .collect();
    ComposingNormalizerBorrowed::new_nfc()
        .normalize(&bare)
        .into_owned()
}

/// Combining accents (Latin, Greek, Cyrillic), Arabic tashkeel, the superscript alef and the
/// tatweel, Hebrew points.
fn is_removed_mark(c: char) -> bool {
    matches!(
        c,
        '\u{300}'..='\u{36f}'
            | '\u{610}'..='\u{61a}'
            | '\u{64b}'..='\u{65f}'
            | '\u{670}'
            | '\u{640}'
            | '\u{591}'..='\u{5bd}'
            | '\u{5bf}'
            | '\u{5c1}'
            | '\u{5c2}'
            | '\u{5c4}'
            | '\u{5c5}'
            | '\u{5c7}'
    )
}

fn is_apostrophe(c: char) -> bool {
    matches!(c, '\'' | '’' | 'ʼ' | '‘' | '`' | '´')
}

/// The words of a stretch of text in a script with spaces.
fn push_words(out: &mut Vec<String>, text: &str) {
    for word in WORD.find_iter(text) {
        for part in word.as_str().split(is_apostrophe) {
            if part.is_empty() {
                continue;
            }
            let token = fold(part);
            if !LETTER_OR_DIGIT.is_match(&token) {
                continue;
            }
            // One letter is noise ("a", "l'"); one digit is not.
            if token.chars().nth(1).is_none() && !DIGIT.is_match(&token) {
                continue;
            }
            out.push(token.chars().take(MAX_TOKEN_CHARS).collect());
        }
    }
}

/// A run of a script without spaces: its overlapping pairs (a lone character is itself).
fn push_run(out: &mut Vec<String>, run: &str) {
    let chars: Vec<String> = run
        .chars()
        .map(|c| fold(c.encode_utf8(&mut [0; 4])))
        .collect();
    if chars.len() == 1 {
        out.extend(chars);
        return;
    }
    out.extend(chars.windows(2).map(|pair| pair.concat()));
}

/// The words of `text`, in order, repeats kept.
pub fn tokenize(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut last = 0;
    // The text is cut first and each word folded after it, never the other way round.
    for run in NO_SPACE_RUN.find_iter(text) {
        push_words(&mut out, &text[last..run.start()]);
        push_run(&mut out, run.as_str());
        last = run.end();
    }
    push_words(&mut out, &text[last..]);
    out
}

/// A query's words: the distinct words of its first 500 UTF-16 units, in order, at most 32.
pub fn query_terms(query: &str) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut terms = tokenize(take16(query, MAX_QUERY_UNITS));
    terms.retain(|term| seen.insert(term.clone()));
    terms.truncate(MAX_QUERY_TERMS);
    terms
}

/// Whether a query word also matches the words it begins: 4 characters or more, of a script
/// with spaces. There is no stemming.
pub fn expands_as_prefix(term: &str) -> bool {
    term.chars().count() >= PREFIX_MIN_CHARS && !NO_SPACE_RUN.is_match(term)
}
