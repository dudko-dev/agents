//! What a document must never hold: a secret VALUE (the ui package's
//! `pipeline-format/secrets.ts`). A document is stored, versioned, exported and shown in an
//! editor - a key pasted into a node's instructions or settings would be everywhere. A node names
//! the secrets it may use (`secrets: ["GITHUB_TOKEN"]`, or `{ "$secret": "NAME" }` in its
//! settings) and the executor's secrets store resolves the names at run time.
//!
//! The check is a heuristic, deliberately on the strict side: the known key shapes of the common
//! providers, private keys, JWTs, bearer / basic credentials, `key=value` pairs whose key sounds
//! secret, and long random-looking runs. It is LINEAR in the text (the `regex` crate never
//! backtracks) and reads at most [`SECRET_SCAN_MAX_CHARS`] characters of a string.

use std::sync::LazyLock;

use regex::Regex;

use crate::util::{len16, take16};

/// How much of one string is scanned (UTF-16 code units, as `String.length`).
pub const SECRET_SCAN_MAX_CHARS: usize = 100_000;

/// What kind of secret a value looks like - said in the issue, never the value itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SecretKind {
    ApiKey,
    PrivateKey,
    Jwt,
    Credential,
    Assignment,
    RandomToken,
}

impl SecretKind {
    /// The TypeScript name: `api-key`, `private-key`, `jwt`, `credential`, `assignment`,
    /// `random-token`.
    pub fn as_str(self) -> &'static str {
        match self {
            SecretKind::ApiKey => "api-key",
            SecretKind::PrivateKey => "private-key",
            SecretKind::Jwt => "jwt",
            SecretKind::Credential => "credential",
            SecretKind::Assignment => "assignment",
            SecretKind::RandomToken => "random-token",
        }
    }

    /// How an issue names it.
    pub(crate) fn words(self) -> &'static str {
        match self {
            SecretKind::ApiKey => "an API key",
            SecretKind::PrivateKey => "a private key",
            SecretKind::Jwt => "a signed token (JWT)",
            SecretKind::Credential => "a bearer or basic credential",
            SecretKind::Assignment => "a secret assigned to a name (key=value)",
            SecretKind::RandomToken => "a random token",
        }
    }
}

// JavaScript's `\b` is ASCII: `(?-u:\b)` here.
static PATTERNS: LazyLock<Vec<(SecretKind, Regex)>> = LazyLock::new(|| {
    let b = r"(?-u:\b)";
    [
        // Providers' key shapes: OpenAI / Anthropic / OpenRouter / DeepSeek (sk-...), Google
        // (AIza...), GitHub, Slack, AWS access key ids, Stripe, Hugging Face, GitLab.
        (SecretKind::ApiKey, format!(r"{b}(?:sk|rk|pk)-[A-Za-z0-9_-]{{16,}}")),
        (SecretKind::ApiKey, format!(r"{b}AIza[0-9A-Za-z_-]{{30,}}")),
        (SecretKind::ApiKey, format!(r"{b}(?:ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{{30,}}")),
        (SecretKind::ApiKey, format!(r"{b}github_pat_[A-Za-z0-9_]{{30,}}")),
        (SecretKind::ApiKey, format!(r"{b}glpat-[A-Za-z0-9_-]{{20,}}")),
        (SecretKind::ApiKey, format!(r"{b}xox[abprs]-[A-Za-z0-9-]{{10,}}")),
        (SecretKind::ApiKey, format!(r"{b}(?:AKIA|ASIA)[0-9A-Z]{{16}}{b}")),
        (SecretKind::ApiKey, format!(r"{b}(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{{16,}}")),
        (SecretKind::ApiKey, format!(r"{b}hf_[A-Za-z0-9]{{30,}}")),
        (SecretKind::PrivateKey, r"-----BEGIN [A-Z ]*PRIVATE KEY-----".to_string()),
        (
            SecretKind::Jwt,
            format!(r"{b}eyJ[A-Za-z0-9_-]{{8,}}\.eyJ[A-Za-z0-9_-]{{8,}}\.[A-Za-z0-9_-]{{8,}}"),
        ),
        (
            SecretKind::Credential,
            format!(r"(?i){b}(?:bearer|basic)[ \t]+[A-Za-z0-9._~+/=-]{{16,}}"),
        ),
        // `password=...`, `"api_key": "..."`, `token: ...` with a value of 8+ characters.
        (
            SecretKind::Assignment,
            format!(
                r#"(?i){b}(?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|secret[_-]?key|token|secret|password|passwd)["']?[ \t]*[:=][ \t]*["']?[^\s"',;}}]{{8,}}"#
            ),
        ),
    ]
    .into_iter()
    .map(|(kind, re)| (kind, Regex::new(&re).expect("a secret pattern compiles")))
    .collect()
});

// A long run of key-like characters with letters AND digits in it: a random token.
static RUN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[A-Za-z0-9_+/=-]{32,}").unwrap());

// Words with numbers in them switch between letters and digits too, but their letter runs are
// long; a token's are short. So: many switches, and short letter runs on average.
fn random_looking(run: &str) -> bool {
    let (mut switches, mut letter_runs, mut letters) = (0u32, 0u32, 0u32);
    let mut prev = 'o';
    for ch in run.chars() {
        let cls = if ch.is_ascii_digit() {
            'd'
        } else if ch.is_ascii_alphabetic() {
            'l'
        } else {
            'o'
        };
        if cls == 'l' {
            letters += 1;
            if prev != 'l' {
                letter_runs += 1;
            }
        }
        if (cls == 'l' && prev == 'd') || (cls == 'd' && prev == 'l') {
            switches += 1;
        }
        prev = cls;
    }
    switches >= 8 && letter_runs > 0 && letters as f64 / letter_runs as f64 <= 4.0
}

/// The kind of secret `text` looks like, or `None` when it looks like none (`secretKindOf`).
pub fn secret_kind_of(text: &str) -> Option<SecretKind> {
    let t = if len16(text) > SECRET_SCAN_MAX_CHARS {
        take16(text, SECRET_SCAN_MAX_CHARS)
    } else {
        text
    };
    for (kind, re) in PATTERNS.iter() {
        if re.is_match(t) {
            return Some(*kind);
        }
    }
    RUN.find_iter(t)
        .any(|m| random_looking(m.as_str()))
        .then_some(SecretKind::RandomToken)
}

/// True when `text` looks like it holds a secret value (`looksLikeSecret`).
pub fn looks_like_secret(text: &str) -> bool {
    secret_kind_of(text).is_some()
}

static SECRET_KEY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(?:^|[_-])(?:api[_-]?key|apikey|token|secret|password|passwd|credentials?|private[_-]?key|auth(?:orization)?)$").unwrap()
});
static SECRET_KEY_CAMEL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?:apiKey|Token|Secret|Password|Credentials?|PrivateKey|Authorization)$").unwrap()
});

/// Whether a settings key names a secret (`apiKey`, `github_token`, `password`, ...): such a key
/// takes a `{ "$secret": NAME }` only (`isSecretKey`).
pub fn is_secret_key(key: &str) -> bool {
    SECRET_KEY.is_match(key) || SECRET_KEY_CAMEL.is_match(key)
}

/// A secret's name as the executor's store keys it: `GITHUB_TOKEN` (`SECRET_NAME`).
pub const SECRET_NAME_PATTERN: &str = "^[A-Z][A-Z0-9_]{0,63}$";

pub(crate) static SECRET_NAME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(SECRET_NAME_PATTERN).unwrap());

/// Whether `name` is a secret's name.
pub fn is_secret_name(name: &str) -> bool {
    SECRET_NAME.is_match(name)
}
