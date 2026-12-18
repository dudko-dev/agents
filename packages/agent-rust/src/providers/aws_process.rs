//! A profile's `credential_process`: the AWS CLI's way to get credentials from a program
//! (`aws-vault`, a company's helper). The program's line is split as botocore splits it (POSIX
//! words, quotes and backslashes; [`split_command_line`]) and run WITHOUT a shell, with no stdin,
//! a time limit (the child and its process group killed at it), a cap on what it prints and a
//! short bound on what of its stderr an error says; its stdout - the credentials - is never in an
//! error. What it prints is the AWS SDK's JSON: `Version` 1, `AccessKeyId`, `SecretAccessKey`,
//! `SessionToken`, `Expiration`.
//!
//! The host decides whether a program may run at all ([`CredentialProcessPolicy`],
//! `providerOptions.credentialProcess`): on by default as in the AWS SDK, off with `false`, and
//! narrowed by allow / deny patterns matched against the exact argv the child gets (the resolved
//! program and its arguments, after the split: a quote cannot hide a word from a rule).

use crate::error::{Error, Result};
use crate::providers::aws_credentials::{EnvReader, ProvidedCredentials, parse_time};
use crate::providers::bedrock::AwsCredentials;
use serde_json::Value;
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, SystemTime};
use tokio::io::AsyncReadExt;

/// How long a `credential_process` program may take, by default (ms).
pub const CREDENTIAL_PROCESS_TIMEOUT_MS: u64 = 60_000;
/// What a `credential_process` program may print on stdout, at most.
pub const CREDENTIAL_PROCESS_MAX_OUTPUT_BYTES: usize = 64 * 1024;
/// The most of a program's stderr (its first line) an error says, in characters.
pub const CREDENTIAL_PROCESS_STDERR_SHOWN: usize = 160;
const STDERR_READ: usize = 4096;

/// Whether a profile's `credential_process` may run, and which programs. The wire's
/// `providerOptions.credentialProcess`: `true` / `false`, or `{ "enabled", "allow", "deny",
/// "timeoutMs" }`.
///
/// A pattern is a command line split as the program's is ([`split_command_line`]): its first word
/// matches the program, the others its arguments. The program's word is matched against the
/// program's resolved absolute path when it holds a `/`, else against the program's file name.
/// Without argument words a pattern matches any arguments; with them, the arguments one for one,
/// except that a word `**` matches any number of arguments (none included) wherever it stands
/// (`helper --profile **`, `** --profile prod`). Inside a word, `*` matches any run of characters (`/` included) and
/// `?` exactly one; everything else is literal. `deny` wins over `allow`; a non-empty `allow`
/// refuses every program none of its patterns match; `enabled: false` refuses every program.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CredentialProcessPolicy {
    /// `false`: no program is run; a profile with `credential_process` is refused by name.
    /// Default `true`, as in the AWS SDK.
    pub enabled: bool,
    /// When not empty, only programs one of these patterns matches are run.
    pub allow: Vec<String>,
    /// Programs these patterns match are never run; wins over `allow`.
    pub deny: Vec<String>,
    /// The time limit, ms. `None` = [`CREDENTIAL_PROCESS_TIMEOUT_MS`].
    pub timeout_ms: Option<u64>,
}

impl Default for CredentialProcessPolicy {
    fn default() -> Self {
        CredentialProcessPolicy {
            enabled: true,
            allow: vec![],
            deny: vec![],
            timeout_ms: None,
        }
    }
}

/// Why a policy refused a program.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CredentialProcessRefusal {
    /// `enabled: false`.
    Disabled,
    /// A `deny` pattern matched (or a `deny` pattern is not one: refused, never skipped).
    Denied,
    /// `allow` is not empty and none of its patterns matched.
    NotAllowed,
}

impl CredentialProcessPolicy {
    /// No program runs.
    pub fn disabled() -> Self {
        CredentialProcessPolicy {
            enabled: false,
            ..Default::default()
        }
    }

    /// The wire's `credentialProcess`: a boolean, or an object of `enabled` (boolean), `allow` /
    /// `deny` (arrays of non-empty strings, each a pattern), `timeoutMs` (1..=600000). Anything
    /// else is an error, never a default.
    pub fn from_value(v: &Value) -> std::result::Result<Self, String> {
        let bad = |why: &str| format!("providerOptions.credentialProcess: {why}");
        match v {
            Value::Bool(enabled) => Ok(CredentialProcessPolicy {
                enabled: *enabled,
                ..Default::default()
            }),
            Value::Object(o) => {
                let mut p = CredentialProcessPolicy::default();
                for (k, v) in o {
                    match k.as_str() {
                        "enabled" => {
                            p.enabled = v.as_bool().ok_or_else(|| bad("enabled is a boolean"))?
                        }
                        "allow" | "deny" => {
                            let list = v
                                .as_array()
                                .ok_or_else(|| bad(&format!("{k} is an array of patterns")))?;
                            let mut out = vec![];
                            for p in list {
                                let s = p
                                    .as_str()
                                    .ok_or_else(|| bad(&format!("{k} holds strings only")))?;
                                if pattern_words(s).is_none() {
                                    return Err(bad(&format!("a {k} pattern is not a command")));
                                }
                                out.push(s.to_string());
                            }
                            if k == "allow" {
                                p.allow = out;
                            } else {
                                p.deny = out;
                            }
                        }
                        "timeoutMs" => {
                            let ms = v
                                .as_u64()
                                .filter(|ms| (1..=600_000).contains(ms))
                                .ok_or_else(|| bad("timeoutMs is 1..600000"))?;
                            p.timeout_ms = Some(ms);
                        }
                        _ => return Err(bad(&format!("unknown key {k:?}"))),
                    }
                }
                Ok(p)
            }
            _ => Err(bad(
                "takes true, false or { enabled, allow, deny, timeoutMs }",
            )),
        }
    }

    /// Whether the program at `program` (its resolved path) may run with `argv` (`argv[0]` the
    /// program as the line names it, the rest its arguments).
    pub fn check(
        &self,
        program: &Path,
        argv: &[String],
    ) -> std::result::Result<(), CredentialProcessRefusal> {
        if !self.enabled {
            return Err(CredentialProcessRefusal::Disabled);
        }
        let path = program.to_string_lossy();
        for pattern in &self.deny {
            // A deny pattern that is not one refuses: a typo never opens what it meant to close.
            match pattern_words(pattern) {
                None => return Err(CredentialProcessRefusal::Denied),
                Some(words) if words_match(&words, &path, argv) => {
                    return Err(CredentialProcessRefusal::Denied);
                }
                Some(_) => {}
            }
        }
        if !self.allow.is_empty()
            && !self.allow.iter().any(|pattern| {
                pattern_words(pattern).is_some_and(|words| words_match(&words, &path, argv))
            })
        {
            return Err(CredentialProcessRefusal::NotAllowed);
        }
        Ok(())
    }
}

fn pattern_words(pattern: &str) -> Option<Vec<String>> {
    split_command_line(pattern).ok()
}

fn words_match(words: &[String], path: &str, argv: &[String]) -> bool {
    let Some((program, args)) = words.split_first() else {
        return false;
    };
    let target = if program.contains('/') {
        path
    } else {
        Path::new(path)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(path)
    };
    if !wildcard(program, target) {
        return false;
    }
    if args.is_empty() {
        return true;
    }
    args_match(args, argv.get(1..).unwrap_or(&[]))
}

/// Argument words against arguments: a word `**` matches any number of arguments (none
/// included), any other word exactly one argument by [`wildcard`]. Iterative, as [`wildcard`].
fn args_match(words: &[String], given: &[String]) -> bool {
    let (mut wi, mut gi) = (0usize, 0usize);
    let mut back: Option<(usize, usize)> = None;
    while gi < given.len() {
        if wi < words.len() && words[wi] != "**" && wildcard(&words[wi], &given[gi]) {
            wi += 1;
            gi += 1;
        } else if wi < words.len() && words[wi] == "**" {
            back = Some((wi, gi));
            wi += 1;
        } else if let Some((bw, bg)) = back {
            wi = bw + 1;
            gi = bg + 1;
            back = Some((bw, bg + 1));
        } else {
            return false;
        }
    }
    while wi < words.len() && words[wi] == "**" {
        wi += 1;
    }
    wi == words.len()
}

/// `*` any run of characters, `?` one character, the rest literal. Iterative, with one point to
/// go back to: O(pattern x text) at worst.
pub fn wildcard(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    let (mut pi, mut ti) = (0usize, 0usize);
    let mut back: Option<(usize, usize)> = None;
    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || (p[pi] != '*' && p[pi] == t[ti])) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            back = Some((pi, ti));
            pi += 1;
        } else if let Some((bp, bt)) = back {
            pi = bp + 1;
            ti = bt + 1;
            back = Some((bp, bt + 1));
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

/// A command line as POSIX words, as botocore's `shlex.split` makes them (no shell runs it):
/// white space separates words; `'...'` is literal; inside `"..."` a backslash escapes only
/// `\`, `"`, `$`, `` ` `` and a newline; outside quotes a backslash makes the next character
/// literal. No `#` comments, no expansion of any kind. An unclosed quote, a trailing backslash or
/// no word at all is an error.
pub fn split_command_line(line: &str) -> std::result::Result<Vec<String>, &'static str> {
    let mut words = vec![];
    let mut word = String::new();
    let mut in_word = false;
    let mut chars = line.chars();
    while let Some(c) = chars.next() {
        match c {
            c if c.is_whitespace() => {
                if in_word {
                    words.push(std::mem::take(&mut word));
                    in_word = false;
                }
            }
            '\'' => {
                in_word = true;
                loop {
                    match chars.next() {
                        Some('\'') => break,
                        Some(c) => word.push(c),
                        None => return Err("an unclosed quote"),
                    }
                }
            }
            '"' => {
                in_word = true;
                loop {
                    match chars.next() {
                        Some('"') => break,
                        Some('\\') => match chars.next() {
                            Some(e @ ('\\' | '"' | '$' | '`')) => word.push(e),
                            Some('\n') => {}
                            Some(e) => {
                                word.push('\\');
                                word.push(e);
                            }
                            None => return Err("an unclosed quote"),
                        },
                        Some(c) => word.push(c),
                        None => return Err("an unclosed quote"),
                    }
                }
            }
            '\\' => {
                in_word = true;
                match chars.next() {
                    Some(e) => word.push(e),
                    None => return Err("a backslash at the end"),
                }
            }
            c => {
                in_word = true;
                word.push(c);
            }
        }
    }
    if in_word {
        words.push(word);
    }
    if words.is_empty() {
        return Err("no program");
    }
    Ok(words)
}

/// The program `argv0` names, as an absolute path: a name is looked up on `PATH` (the
/// [`EnvReader`]'s), a path made absolute against the working directory and cleaned of `.` and
/// `..` (lexically - a link is not followed, so a rule sees the path that is run).
pub fn resolve_program(argv0: &str, env: &EnvReader) -> Option<PathBuf> {
    if argv0.contains('/') || Path::new(argv0).is_absolute() {
        let p = Path::new(argv0);
        let abs = if p.is_absolute() {
            p.to_path_buf()
        } else {
            std::env::current_dir().ok()?.join(p)
        };
        let clean = clean_path(&abs);
        return is_executable(&clean).then_some(clean);
    }
    let path = env("PATH").filter(|p| !p.is_empty())?;
    for dir in std::env::split_paths(&path) {
        if !dir.is_absolute() {
            // A relative PATH entry would make the program depend on the working directory.
            continue;
        }
        let mut names = vec![argv0.to_string()];
        if cfg!(windows) && Path::new(argv0).extension().is_none() {
            names.push(format!("{argv0}.exe"));
        }
        for n in names {
            let candidate = clean_path(&dir.join(n));
            if is_executable(&candidate) {
                return Some(candidate);
            }
        }
    }
    None
}

fn clean_path(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

fn is_executable(p: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(p) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

fn failed(source: &str, why: impl std::fmt::Display) -> Error {
    Error::Config(format!("amazon-bedrock credentials ({source}): {why}"))
}

/// What may be said of a program's stderr: its first non-empty line, control characters out,
/// at most [`CREDENTIAL_PROCESS_STDERR_SHOWN`] characters.
fn stderr_hint(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    let line = text.lines().map(str::trim).find(|l| !l.is_empty());
    match line {
        None => String::new(),
        Some(l) => {
            let clean: String = l
                .chars()
                .filter(|c| !c.is_control())
                .take(CREDENTIAL_PROCESS_STDERR_SHOWN)
                .collect();
            format!(": {clean}")
        }
    }
}

fn kill_all(child: &mut tokio::process::Child) {
    #[cfg(unix)]
    if let Some(pid) = child.id().and_then(|id| i32::try_from(id).ok()) {
        // The program's whole process group: a helper's own children go with it.
        let _ = nix::sys::signal::killpg(
            nix::unistd::Pid::from_raw(pid),
            nix::sys::signal::Signal::SIGKILL,
        );
    }
    let _ = child.start_kill();
}

/// Run a profile's `credential_process` under `policy` and read its credentials. `source` names
/// the profile in an error. The child inherits this process's environment and working directory
/// (as the AWS SDK's does), never its stdin.
pub async fn run_credential_process(
    source: &str,
    line: &str,
    policy: &CredentialProcessPolicy,
    env: &EnvReader,
) -> Result<ProvidedCredentials> {
    if !policy.enabled {
        return Err(failed(
            source,
            "credential_process is not run: it is switched off (providerOptions.credentialProcess)",
        ));
    }
    let argv = split_command_line(line).map_err(|why| {
        failed(
            source,
            format!("credential_process is not a command ({why})"),
        )
    })?;
    let program = resolve_program(&argv[0], env).ok_or_else(|| {
        failed(
            source,
            "credential_process names a program that is not found or not executable",
        )
    })?;
    match policy.check(&program, &argv) {
        Ok(()) => {}
        Err(CredentialProcessRefusal::Disabled) => {
            return Err(failed(
                source,
                "credential_process is not run: it is switched off (providerOptions.credentialProcess)",
            ));
        }
        Err(CredentialProcessRefusal::Denied) => {
            return Err(failed(
                source,
                "credential_process is refused by a rule of providerOptions.credentialProcess.deny",
            ));
        }
        Err(CredentialProcessRefusal::NotAllowed) => {
            return Err(failed(
                source,
                "credential_process is refused: no pattern of providerOptions.credentialProcess.allow matches it",
            ));
        }
    }
    let mut command = tokio::process::Command::new(&program);
    command
        .args(&argv[1..])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(unix)]
    command.process_group(0);
    let mut child = command.spawn().map_err(|_| {
        failed(
            source,
            "the credential_process program could not be started",
        )
    })?;
    let (Some(mut stdout), Some(stderr)) = (child.stdout.take(), child.stderr.take()) else {
        kill_all(&mut child);
        return Err(failed(
            source,
            "the credential_process program has no output",
        ));
    };
    // stderr drained on its own, so a chatty program never blocks on a full pipe.
    let stderr_task = tokio::spawn(async move {
        let mut kept = Vec::new();
        let mut buf = [0u8; 1024];
        let mut stderr = stderr;
        while let Ok(n) = stderr.read(&mut buf).await {
            if n == 0 {
                break;
            }
            if kept.len() < STDERR_READ {
                kept.extend_from_slice(&buf[..n.min(STDERR_READ - kept.len())]);
            }
        }
        kept
    });
    let limit = Duration::from_millis(policy.timeout_ms.unwrap_or(CREDENTIAL_PROCESS_TIMEOUT_MS));
    let run = async {
        let mut out = Vec::new();
        let mut buf = [0u8; 4096];
        loop {
            let n = stdout.read(&mut buf).await.map_err(|_| "read")?;
            if n == 0 {
                break;
            }
            if out.len() + n > CREDENTIAL_PROCESS_MAX_OUTPUT_BYTES {
                return Err("size");
            }
            out.extend_from_slice(&buf[..n]);
        }
        Ok(out)
    };
    let out = match tokio::time::timeout(limit, run).await {
        Err(_) => {
            kill_all(&mut child);
            let _ = tokio::time::timeout(Duration::from_secs(2), child.wait()).await;
            stderr_task.abort();
            return Err(failed(
                source,
                format!(
                    "the credential_process program did not finish within {} ms and was killed",
                    limit.as_millis()
                ),
            ));
        }
        Ok(Err(why)) => {
            kill_all(&mut child);
            let _ = tokio::time::timeout(Duration::from_secs(2), child.wait()).await;
            stderr_task.abort();
            return Err(failed(
                source,
                if why == "size" {
                    format!(
                        "the credential_process program printed more than {CREDENTIAL_PROCESS_MAX_OUTPUT_BYTES} bytes"
                    )
                } else {
                    "the credential_process program's output could not be read".to_string()
                },
            ));
        }
        Ok(Ok(out)) => out,
    };
    let status = match tokio::time::timeout(limit, child.wait()).await {
        Ok(Ok(s)) => s,
        _ => {
            kill_all(&mut child);
            stderr_task.abort();
            return Err(failed(
                source,
                "the credential_process program did not exit and was killed",
            ));
        }
    };
    let err = tokio::time::timeout(Duration::from_secs(1), stderr_task)
        .await
        .ok()
        .and_then(|r| r.ok())
        .unwrap_or_default();
    if !status.success() {
        let code = status
            .code()
            .map_or("a signal".to_string(), |c| format!("status {c}"));
        return Err(failed(
            source,
            format!(
                "the credential_process program exited with {code}{}",
                stderr_hint(&err)
            ),
        ));
    }
    parse_process_output(source, &out)
}

/// The AWS SDK's `credential_process` JSON. Never echoed in an error.
pub fn parse_process_output(source: &str, out: &[u8]) -> Result<ProvidedCredentials> {
    let v: Value = serde_json::from_slice(out)
        .map_err(|_| failed(source, "the credential_process output is not JSON"))?;
    if v.get("Version").and_then(Value::as_u64) != Some(1) {
        return Err(failed(
            source,
            "the credential_process output's Version is not 1",
        ));
    }
    let text = |k: &str| {
        v.get(k)
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    };
    let (Some(access_key_id), Some(secret_access_key)) =
        (text("AccessKeyId"), text("SecretAccessKey"))
    else {
        return Err(failed(
            source,
            "the credential_process output carries no credentials",
        ));
    };
    let expires_at =
        match v.get("Expiration") {
            None | Some(Value::Null) => None,
            Some(e) => Some(e.as_str().and_then(parse_time).ok_or_else(|| {
                failed(source, "the credential_process Expiration is not a time")
            })?),
        };
    if expires_at.is_some_and(|at| at <= SystemTime::now()) {
        return Err(failed(
            source,
            "the credentials the credential_process program gave have expired",
        ));
    }
    Ok(ProvidedCredentials {
        credentials: AwsCredentials {
            access_key_id,
            secret_access_key,
            session_token: text("SessionToken"),
        },
        expires_at,
    })
}
