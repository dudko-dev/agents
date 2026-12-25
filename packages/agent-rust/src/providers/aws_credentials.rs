//! Where Amazon Bedrock's AWS credentials come from besides a spec's own keys: the AWS SDK's
//! sources, read here over plain HTTP and files (no AWS SDK crate) - the environment, a shared
//! profile (static keys, or IAM Identity Center / SSO through the AWS CLI's token cache), an ECS
//! / EKS container's credentials endpoint and EC2's instance metadata (IMDSv2 only) - and
//! [`default_credential_chain`], which asks them in the SDK's order. The Node core takes the same
//! through the AWS SDK's chain when a host passes `credentialProvider`; a host here can bring its
//! own [`AwsCredentialProvider`] too (`BedrockAuth::Provider`).
//!
//! Roles are assumed through STS (`role_arn` with `source_profile` / `credential_source`, signed
//! with SigV4 as Bedrock's calls are; `web_identity_token_file` and `AWS_WEB_IDENTITY_TOKEN_FILE`
//! unsigned), an `sso_session`'s token is refreshed through SSO OIDC when it is about to expire,
//! and a profile's `credential_process` is run under the host's [`CredentialProcessPolicy`]
//! (`crate::providers::aws_process`).
//!
//! A security boundary: a secret key, a session token, an SSO access token, an SSO refresh token
//! and client secret, a web identity token and a container's authorization token travel in these
//! requests. None is ever in a URL, an error or `Debug`; no redirect is followed; every answer is
//! bounded in size and time and its error is its status only; an SSO token goes only to the SSO
//! portal of its region, a refresh token only to SSO OIDC, a request to STS only to STS (https, or
//! loopback http for a test endpoint), a container token only to a container endpoint the SDK
//! allows.

use crate::error::{Error, Result};
pub use crate::providers::aws_process::CredentialProcessPolicy;
use crate::providers::aws_process::run_credential_process;
use crate::providers::bedrock::{AwsCredentials, amz_date, sign_v4};
use futures::StreamExt;
use serde_json::Value;
use std::collections::HashMap;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// Reads an environment variable (`std::env::var` in production; a map in a test).
pub type EnvReader = Arc<dyn Fn(&str) -> Option<String> + Send + Sync>;

/// The process environment as an [`EnvReader`].
pub fn process_env() -> EnvReader {
    Arc::new(|name| std::env::var(name).ok())
}

/// An answer from a credentials endpoint, at most.
pub const AWS_CREDENTIALS_MAX_RESPONSE_BYTES: usize = 64 * 1024;
/// One request to a credentials endpoint, at most (connect, headers and body).
pub const AWS_CREDENTIALS_TIMEOUT: Duration = Duration::from_secs(5);
/// Credentials that expire within this are fetched again before a call.
pub const AWS_CREDENTIALS_REFRESH_BEFORE: Duration = Duration::from_secs(5 * 60);

/// Credentials and when they stop working (`None`: they do not expire).
#[derive(Clone, Debug)]
pub struct ProvidedCredentials {
    pub credentials: AwsCredentials,
    pub expires_at: Option<SystemTime>,
}

/// Where a model's AWS credentials come from (the AI SDK's `credentialProvider`). Asked before
/// each signed request: wrap a provider that fetches in [`CachedCredentials`].
#[async_trait::async_trait]
pub trait AwsCredentialProvider: Send + Sync {
    async fn provide(&self) -> Result<ProvidedCredentials>;
}

fn failed(source: &str, why: impl std::fmt::Display) -> Error {
    Error::Config(format!("amazon-bedrock credentials ({source}): {why}"))
}

// ── the cache ────────────────────────────────────────────────────────────────

/// A provider asked once and again only when its credentials are about to expire
/// ([`AWS_CREDENTIALS_REFRESH_BEFORE`]); one fetch at a time. A fetch ahead of the expiry that
/// fails leaves the held credentials in use until they expire.
pub struct CachedCredentials {
    inner: Arc<dyn AwsCredentialProvider>,
    slot: tokio::sync::Mutex<Option<ProvidedCredentials>>,
}

impl CachedCredentials {
    pub fn new(inner: Arc<dyn AwsCredentialProvider>) -> Self {
        CachedCredentials {
            inner,
            slot: tokio::sync::Mutex::new(None),
        }
    }
}

impl std::fmt::Debug for CachedCredentials {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("CachedCredentials")
    }
}

fn fresh(c: &ProvidedCredentials) -> bool {
    match c.expires_at {
        None => true,
        Some(at) => at
            .checked_sub(AWS_CREDENTIALS_REFRESH_BEFORE)
            .is_some_and(|edge| SystemTime::now() < edge),
    }
}

#[async_trait::async_trait]
impl AwsCredentialProvider for CachedCredentials {
    async fn provide(&self) -> Result<ProvidedCredentials> {
        let mut slot = self.slot.lock().await;
        if let Some(c) = slot.as_ref().filter(|c| fresh(c)) {
            return Ok(c.clone());
        }
        match self.inner.provide().await {
            Ok(c) => {
                *slot = Some(c.clone());
                Ok(c)
            }
            Err(e) => slot
                .clone()
                .filter(|c| c.expires_at.is_some_and(|at| SystemTime::now() < at))
                .ok_or(e),
        }
    }
}

// ── HTTP: no redirect, bounded, the status only ──────────────────────────────

fn client(proxy: bool) -> reqwest::Client {
    let mut b = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(2))
        .timeout(AWS_CREDENTIALS_TIMEOUT);
    if !proxy {
        // A metadata endpoint is link-local or loopback: never through a proxy.
        b = b.no_proxy();
    }
    b.build().unwrap_or_default()
}

async fn send(source: &str, request: reqwest::RequestBuilder) -> Result<Vec<u8>> {
    let res = request
        .send()
        .await
        .map_err(|e| failed(source, format!("the request failed ({})", kind_of(&e))))?;
    let status = res.status().as_u16();
    if !(200..300).contains(&status) {
        // The status only: an answer's text is the endpoint's, and may echo what was sent.
        return Err(failed(source, format!("the endpoint answered {status}")));
    }
    let mut body = Vec::new();
    let mut stream = res.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk =
            chunk.map_err(|e| failed(source, format!("the answer broke off ({})", kind_of(&e))))?;
        if body.len() + chunk.len() > AWS_CREDENTIALS_MAX_RESPONSE_BYTES {
            return Err(failed(
                source,
                format!("the answer is larger than {AWS_CREDENTIALS_MAX_RESPONSE_BYTES} bytes"),
            ));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

fn kind_of(e: &reqwest::Error) -> &'static str {
    if e.is_timeout() {
        "timeout"
    } else if e.is_connect() {
        "connect"
    } else {
        "network"
    }
}

fn json_of(source: &str, body: &[u8]) -> Result<Value> {
    serde_json::from_slice(body).map_err(|_| failed(source, "the answer is not JSON"))
}

fn text_of(v: &Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// `{AccessKeyId, SecretAccessKey, Token, Expiration}` - a container's and an instance's answer.
fn metadata_credentials(source: &str, v: &Value) -> Result<ProvidedCredentials> {
    match (text_of(v, "AccessKeyId"), text_of(v, "SecretAccessKey")) {
        (Some(access_key_id), Some(secret_access_key)) => Ok(ProvidedCredentials {
            credentials: AwsCredentials {
                access_key_id,
                secret_access_key,
                session_token: text_of(v, "Token"),
            },
            expires_at: text_of(v, "Expiration").and_then(|e| parse_time(&e)),
        }),
        _ => Err(failed(source, "the answer carries no credentials")),
    }
}

/// An ISO 8601 moment in UTC (`2026-12-17T21:00:00Z`, fractions, `+00:00` or `UTC`).
pub fn parse_time(text: &str) -> Option<SystemTime> {
    let t = text.trim();
    let t = t
        .strip_suffix('Z')
        .or_else(|| t.strip_suffix("UTC"))
        .or_else(|| t.strip_suffix("+00:00"))?;
    let (date, time) = t.split_once('T')?;
    let mut d = date.split('-').map(|p| p.parse::<i64>().ok());
    let (y, m, day) = (d.next()??, d.next()??, d.next()??);
    let time = time.split('.').next()?;
    let mut h = time.split(':').map(|p| p.parse::<i64>().ok());
    let (hh, mm, ss) = (h.next()??, h.next()??, h.next()??);
    if !(1..=12).contains(&m) || !(1..=31).contains(&day) || hh > 23 || mm > 59 || ss > 60 {
        return None;
    }
    // Days from the civil date (Howard Hinnant's algorithm).
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    let secs = days * 86_400 + hh * 3600 + mm * 60 + ss;
    u64::try_from(secs)
        .ok()
        .map(|s| UNIX_EPOCH + Duration::from_secs(s))
}

// ── the environment ──────────────────────────────────────────────────────────

/// `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`.
pub struct EnvironmentCredentials {
    env: EnvReader,
}

impl EnvironmentCredentials {
    pub fn new(env: EnvReader) -> Self {
        EnvironmentCredentials { env }
    }

    fn read(&self) -> Option<ProvidedCredentials> {
        let get = |n: &str| (self.env)(n).filter(|v| !v.is_empty());
        Some(ProvidedCredentials {
            credentials: AwsCredentials {
                access_key_id: get("AWS_ACCESS_KEY_ID")?,
                secret_access_key: get("AWS_SECRET_ACCESS_KEY")?,
                session_token: get("AWS_SESSION_TOKEN"),
            },
            expires_at: None,
        })
    }
}

#[async_trait::async_trait]
impl AwsCredentialProvider for EnvironmentCredentials {
    async fn provide(&self) -> Result<ProvidedCredentials> {
        self.read().ok_or_else(|| {
            failed(
                "environment",
                "AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY are not set",
            )
        })
    }
}

// ── a shared profile ─────────────────────────────────────────────────────────

/// An INI file of the AWS CLI: section -> key -> value (keys lower-cased, comments dropped).
pub fn parse_aws_ini(text: &str) -> HashMap<String, HashMap<String, String>> {
    let mut out: HashMap<String, HashMap<String, String>> = HashMap::new();
    let mut section: Option<String> = None;
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if let Some(name) = line.strip_prefix('[').and_then(|l| l.strip_suffix(']')) {
            let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
            out.entry(name.clone()).or_default();
            section = Some(name);
            continue;
        }
        // A line that starts with white space continues a nested value: not used here.
        if let (Some(s), Some((k, v))) = (&section, line.split_once('=')) {
            let v = v.trim();
            let v = v
                .split_once(" #")
                .or_else(|| v.split_once(" ;"))
                .map_or(v, |(v, _)| v.trim_end());
            out.get_mut(s)
                .map(|m| m.insert(k.trim().to_ascii_lowercase(), v.to_string()));
        }
    }
    out
}

fn home(env: &EnvReader) -> Option<PathBuf> {
    env("HOME")
        .or_else(|| env("USERPROFILE"))
        .filter(|h| !h.is_empty())
        .map(PathBuf::from)
}

fn expand(env: &EnvReader, path: String) -> PathBuf {
    match path.strip_prefix("~/").zip(home(env)) {
        Some((rest, h)) => h.join(rest),
        None => PathBuf::from(path),
    }
}

type Ini = HashMap<String, HashMap<String, String>>;

/// How many `source_profile` hops a role may take, at most.
pub const AWS_PROFILE_MAX_CHAIN: usize = 8;
/// A web identity token file, at most.
pub const AWS_WEB_IDENTITY_TOKEN_MAX_BYTES: u64 = 64 * 1024;
/// `duration_seconds` of a profile's role: what STS takes.
const ROLE_DURATION: std::ops::RangeInclusive<u32> = 900..=43_200;

/// The two files of the AWS CLI, read once per [`ProfileCredentials::provide`].
struct AwsFiles {
    credentials: Ini,
    config: Ini,
}

impl AwsFiles {
    fn section(profile: &str) -> String {
        if profile == "default" {
            "default".to_string()
        } else {
            format!("profile {profile}")
        }
    }

    fn has(&self, profile: &str) -> bool {
        self.credentials.contains_key(profile) || self.config.contains_key(&Self::section(profile))
    }

    /// A key of a profile: the credentials file first, then the config file.
    fn get(&self, profile: &str, key: &str) -> Option<String> {
        self.credentials
            .get(profile)
            .and_then(|c| c.get(key))
            .or_else(|| {
                self.config
                    .get(&Self::section(profile))
                    .and_then(|p| p.get(key))
            })
            .filter(|v| !v.is_empty())
            .cloned()
    }
}

/// A profile of `~/.aws/credentials` and `~/.aws/config` (`AWS_SHARED_CREDENTIALS_FILE`,
/// `AWS_CONFIG_FILE`), resolved in the AWS SDK's order: a role assumed through STS (`role_arn` with
/// `source_profile` - chained, at most [`AWS_PROFILE_MAX_CHAIN`] hops, a cycle refused - or
/// `credential_source`), static keys, a role assumed with a web identity token
/// (`web_identity_token_file`), IAM Identity Center (`sso_session`, or the legacy
/// `sso_start_url`) through the AWS CLI's token cache (`aws sso login`; an `sso_session`'s token
/// refreshed through SSO OIDC when it is about to expire), then `credential_process` under the
/// host's [`CredentialProcessPolicy`]. As a `source_profile`, a profile's keys win over its own
/// role (the SDK's rule).
///
/// The endpoints: the SSO portal `portal.sso.<sso_region>.amazonaws.com` (`AWS_ENDPOINT_URL_SSO`),
/// SSO OIDC `oidc.<sso_region>.amazonaws.com` (`AWS_ENDPOINT_URL_SSO_OIDC`), STS
/// `sts.<region>.amazonaws.com` (`AWS_ENDPOINT_URL_STS`) - an override https, or http to a
/// loopback address only. STS's region: the profile's `region`, else the caller's
/// ([`ProfileCredentials::with_region`]: Bedrock's), else `AWS_REGION` / `AWS_DEFAULT_REGION`,
/// else `us-east-1`.
pub struct ProfileCredentials {
    env: EnvReader,
    profile: String,
    credential_process: CredentialProcessPolicy,
    region: Option<String>,
}

impl ProfileCredentials {
    /// `profile`, else `AWS_PROFILE`, else `default`.
    pub fn new(env: EnvReader, profile: Option<String>) -> Self {
        let profile = profile
            .filter(|p| !p.is_empty())
            .or_else(|| env("AWS_PROFILE").filter(|p| !p.is_empty()))
            .unwrap_or_else(|| "default".into());
        ProfileCredentials {
            env,
            profile,
            credential_process: CredentialProcessPolicy::default(),
            region: None,
        }
    }

    /// Whether (and which) `credential_process` programs may run. Default: any, as in the SDK.
    pub fn with_credential_process(mut self, policy: CredentialProcessPolicy) -> Self {
        self.credential_process = policy;
        self
    }

    /// The caller's region: STS's when the profile names none.
    pub fn with_region(mut self, region: Option<String>) -> Self {
        self.region = region.filter(|r| !r.is_empty());
        self
    }

    fn file(&self, var: &str, default: &str) -> Option<PathBuf> {
        match (self.env)(var).filter(|v| !v.is_empty()) {
            Some(p) => Some(expand(&self.env, p)),
            None => home(&self.env).map(|h| h.join(".aws").join(default)),
        }
    }

    async fn read_ini(path: Option<PathBuf>) -> Ini {
        match path {
            Some(p) => tokio::fs::read_to_string(p)
                .await
                .map(|t| parse_aws_ini(&t))
                .unwrap_or_default(),
            None => HashMap::new(),
        }
    }

    /// `None` when neither file has the profile.
    async fn try_provide(&self) -> Result<Option<ProvidedCredentials>> {
        let files = AwsFiles {
            credentials: Self::read_ini(self.file("AWS_SHARED_CREDENTIALS_FILE", "credentials"))
                .await,
            config: Self::read_ini(self.file("AWS_CONFIG_FILE", "config")).await,
        };
        if !files.has(&self.profile) {
            return Ok(None);
        }
        let mut visited = Vec::new();
        self.resolve(&files, self.profile.clone(), &mut visited)
            .await
            .map(Some)
    }

    fn sts_region(&self, profile_region: Option<String>) -> String {
        profile_region
            .or_else(|| self.region.clone())
            .or_else(|| (self.env)("AWS_REGION").filter(|r| !r.is_empty()))
            .or_else(|| (self.env)("AWS_DEFAULT_REGION").filter(|r| !r.is_empty()))
            .unwrap_or_else(|| "us-east-1".into())
    }

    /// One profile; `visited` holds the source profiles followed so far (the first profile is
    /// not in it, so a profile may name itself as the source of its own keys).
    fn resolve<'a>(
        &'a self,
        files: &'a AwsFiles,
        name: String,
        visited: &'a mut Vec<String>,
    ) -> Pin<Box<dyn Future<Output = Result<ProvidedCredentials>> + Send + 'a>> {
        Box::pin(async move {
            let source = format!("profile \"{name}\"");
            if !files.has(&name) {
                return Err(failed(
                    &source,
                    "no such profile in the AWS credentials or config file",
                ));
            }
            let get = |k: &str| files.get(&name, k);
            let keys = || match (get("aws_access_key_id"), get("aws_secret_access_key")) {
                (Some(access_key_id), Some(secret_access_key)) => Some(ProvidedCredentials {
                    credentials: AwsCredentials {
                        access_key_id,
                        secret_access_key,
                        session_token: get("aws_session_token"),
                    },
                    expires_at: None,
                }),
                _ => None,
            };
            if !visited.is_empty()
                && let Some(c) = keys()
            {
                return Ok(c);
            }
            let role_arn = get("role_arn");
            if let Some(role_arn) = &role_arn {
                let source_profile = get("source_profile");
                let credential_source = get("credential_source");
                if source_profile.is_some() || credential_source.is_some() {
                    return self
                        .assume_role(
                            files,
                            &name,
                            &source,
                            role_arn,
                            source_profile,
                            credential_source,
                            visited,
                        )
                        .await;
                }
            }
            if let Some(c) = keys() {
                return Ok(c);
            }
            if let (Some(role_arn), Some(token_file)) = (&role_arn, get("web_identity_token_file"))
            {
                let region = self.sts_region(get("region"));
                return web_identity(
                    &self.env,
                    &source,
                    &region,
                    role_arn,
                    &token_file,
                    get("role_session_name"),
                )
                .await;
            }
            if let Some(session) = get("sso_session") {
                let s = files
                    .config
                    .get(&format!("sso-session {session}"))
                    .ok_or_else(|| {
                        failed(&source, format!("no [sso-session {session}] section"))
                    })?;
                let region = s
                    .get("sso_region")
                    .cloned()
                    .ok_or_else(|| failed(&source, "the sso-session has no sso_region"))?;
                return self.sso(&source, &get, &session, &region, true).await;
            }
            if let Some(start_url) = get("sso_start_url") {
                let region = get("sso_region")
                    .ok_or_else(|| failed(&source, "the profile has no sso_region"))?;
                return self.sso(&source, &get, &start_url, &region, false).await;
            }
            if let Some(line) = get("credential_process") {
                return run_credential_process(&source, &line, &self.credential_process, &self.env)
                    .await;
            }
            if role_arn.is_some() {
                return Err(failed(
                    &source,
                    "role_arn needs source_profile, credential_source or web_identity_token_file",
                ));
            }
            Err(failed(
                &source,
                "it has neither keys (aws_access_key_id / aws_secret_access_key), a role, SSO settings nor credential_process",
            ))
        })
    }

    /// `role_arn` assumed through STS's AssumeRole, signed with the source's credentials.
    #[allow(clippy::too_many_arguments)]
    async fn assume_role(
        &self,
        files: &AwsFiles,
        name: &str,
        source: &str,
        role_arn: &str,
        source_profile: Option<String>,
        credential_source: Option<String>,
        visited: &mut Vec<String>,
    ) -> Result<ProvidedCredentials> {
        let get = |k: &str| files.get(name, k);
        if get("mfa_serial").is_some() {
            return Err(failed(
                source,
                "mfa_serial is not supported here (it needs a code a person types): bring your own AwsCredentialProvider",
            ));
        }
        let base = match (source_profile, credential_source) {
            (Some(_), Some(_)) => {
                return Err(failed(
                    source,
                    "it names both source_profile and credential_source",
                ));
            }
            (Some(sp), None) => {
                if visited.contains(&sp) {
                    return Err(failed(
                        source,
                        format!("source_profile \"{sp}\" makes a cycle"),
                    ));
                }
                if visited.len() >= AWS_PROFILE_MAX_CHAIN {
                    return Err(failed(
                        source,
                        format!("more than {AWS_PROFILE_MAX_CHAIN} source_profile hops"),
                    ));
                }
                visited.push(sp.clone());
                self.resolve(files, sp, visited).await?
            }
            (None, Some(cs)) => credential_source_of(&self.env, source, &cs).await?,
            (None, None) => return Err(failed(source, "role_arn has no source")),
        };
        let duration = match get("duration_seconds") {
            None => None,
            Some(d) => Some(
                d.parse::<u32>()
                    .ok()
                    .filter(|d| ROLE_DURATION.contains(d))
                    .ok_or_else(|| failed(source, "duration_seconds is 900..43200"))?,
            ),
        };
        let session = session_name(source, get("role_session_name"))?;
        let region = self.sts_region(get("region"));
        let duration = duration.map(|d| d.to_string());
        let external_id = get("external_id");
        let mut form: Vec<(&str, &str)> = vec![
            ("Action", "AssumeRole"),
            ("Version", "2011-06-15"),
            ("RoleArn", role_arn),
            ("RoleSessionName", &session),
        ];
        if let Some(d) = &duration {
            form.push(("DurationSeconds", d));
        }
        if let Some(e) = &external_id {
            form.push(("ExternalId", e));
        }
        sts_call(&self.env, source, &region, &form, Some(&base.credentials)).await
    }

    /// IAM Identity Center: the cached token of `aws sso login`, exchanged for the role's
    /// credentials. `cache_key` is the session's name (or the legacy start URL); `refresh` (an
    /// `sso_session` only, as in the SDK) refreshes a token about to expire through SSO OIDC.
    async fn sso(
        &self,
        source: &str,
        get: &(dyn Fn(&str) -> Option<String> + Sync),
        cache_key: &str,
        region: &str,
        refresh: bool,
    ) -> Result<ProvidedCredentials> {
        let field =
            |k: &str| get(k).ok_or_else(|| failed(source, format!("the profile has no {k}")));
        let (account, role) = (field("sso_account_id")?, field("sso_role_name")?);
        let digest = ring::digest::digest(
            &ring::digest::SHA1_FOR_LEGACY_USE_ONLY,
            cache_key.as_bytes(),
        );
        let name: String = digest.as_ref().iter().map(|b| format!("{b:02x}")).collect();
        let path = home(&self.env)
            .ok_or_else(|| failed(source, "no home directory for the SSO token cache"))?
            .join(".aws/sso/cache")
            .join(format!("{name}.json"));
        let login = "run `aws sso login` for this profile";
        let cached = tokio::fs::read(&path)
            .await
            .map_err(|_| failed(source, format!("no cached SSO token: {login}")))?;
        let cached = json_of(source, &cached)?;
        let mut token = text_of(&cached, "accessToken").ok_or_else(|| {
            failed(
                source,
                format!("the cached SSO token is not readable: {login}"),
            )
        })?;
        let mut expires = text_of(&cached, "expiresAt").and_then(|e| parse_time(&e));
        let about_to_expire = expires.is_none_or(|at| {
            at.checked_sub(AWS_CREDENTIALS_REFRESH_BEFORE)
                .is_none_or(|edge| SystemTime::now() >= edge)
        });
        if refresh
            && about_to_expire
            && let Some((t, at)) = refresh_sso_token(&self.env, region, &path, cached).await
        {
            token = t;
            expires = Some(at);
        }
        if expires.is_none_or(|at| at <= SystemTime::now()) {
            return Err(failed(
                source,
                format!("the SSO token has expired: {login}"),
            ));
        }
        let endpoint = service_endpoint(&self.env, region, "AWS_ENDPOINT_URL_SSO", "portal.sso")
            .map_err(|why| failed(source, why))?;
        let url = reqwest::Url::parse_with_params(
            &format!("{endpoint}/federation/credentials"),
            &[
                ("role_name", role.as_str()),
                ("account_id", account.as_str()),
            ],
        )
        .map_err(|_| failed(source, "the SSO endpoint is not a URL"))?;
        let body = send(
            source,
            client(true)
                .get(url)
                .header("x-amz-sso_bearer_token", token),
        )
        .await?;
        let v = json_of(source, &body)?;
        let rc = v
            .get("roleCredentials")
            .ok_or_else(|| failed(source, "the answer carries no credentials"))?;
        match (text_of(rc, "accessKeyId"), text_of(rc, "secretAccessKey")) {
            (Some(access_key_id), Some(secret_access_key)) => Ok(ProvidedCredentials {
                credentials: AwsCredentials {
                    access_key_id,
                    secret_access_key,
                    session_token: text_of(rc, "sessionToken"),
                },
                expires_at: rc
                    .get("expiration")
                    .and_then(Value::as_u64)
                    .map(|ms| UNIX_EPOCH + Duration::from_millis(ms)),
            }),
            _ => Err(failed(source, "the answer carries no credentials")),
        }
    }
}

/// SSO OIDC's CreateToken with `grant_type` `refresh_token`, from the cache file's `clientId`,
/// `clientSecret` and `refreshToken` (the client's registration not expired), as the AWS CLI /
/// SDK do; the new token written back into the cache file atomically (a write that fails is
/// ignored, as there). `None` on any failure: the caller says `aws sso login`.
async fn refresh_sso_token(
    env: &EnvReader,
    region: &str,
    path: &Path,
    mut cached: Value,
) -> Option<(String, SystemTime)> {
    let client_id = text_of(&cached, "clientId")?;
    let client_secret = text_of(&cached, "clientSecret")?;
    let refresh_token = text_of(&cached, "refreshToken")?;
    if let Some(reg) = text_of(&cached, "registrationExpiresAt")
        && parse_time(&reg).is_none_or(|at| at <= SystemTime::now())
    {
        return None;
    }
    let endpoint = service_endpoint(env, region, "AWS_ENDPOINT_URL_SSO_OIDC", "oidc").ok()?;
    let body = send(
        "SSO OIDC",
        client(true)
            .post(format!("{endpoint}/token"))
            .json(&serde_json::json!({
                "clientId": client_id,
                "clientSecret": client_secret,
                "grantType": "refresh_token",
                "refreshToken": refresh_token,
            })),
    )
    .await
    .ok()?;
    let v: Value = serde_json::from_slice(&body).ok()?;
    let token = text_of(&v, "accessToken")?;
    let expires_in = v
        .get("expiresIn")
        .and_then(Value::as_u64)
        .filter(|s| *s > 0)?;
    let at = SystemTime::now() + Duration::from_secs(expires_in);
    if let Some(o) = cached.as_object_mut() {
        o.insert("accessToken".into(), Value::String(token.clone()));
        o.insert("expiresAt".into(), Value::String(format_time(at)));
        if let Some(r) = text_of(&v, "refreshToken") {
            o.insert("refreshToken".into(), Value::String(r));
        }
        if let Ok(bytes) = serde_json::to_vec(&cached) {
            let _ = write_atomically(path, &bytes).await;
        }
    }
    Some((token, at))
}

/// A file replaced whole: a new file beside it (`0600` on Unix), synced, renamed over it.
async fn write_atomically(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use tokio::io::AsyncWriteExt;
    let dir = path
        .parent()
        .ok_or_else(|| std::io::Error::other("no directory"))?;
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("token");
    let tmp = dir.join(format!(".{name}.{}.tmp", uuid::Uuid::new_v4().simple()));
    let mut options = tokio::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    options.mode(0o600);
    let written = async {
        let mut f = options.open(&tmp).await?;
        f.write_all(bytes).await?;
        f.sync_all().await?;
        drop(f);
        tokio::fs::rename(&tmp, path).await
    }
    .await;
    if written.is_err() {
        let _ = tokio::fs::remove_file(&tmp).await;
    }
    written
}

/// An ISO 8601 moment in UTC, whole seconds (`2026-12-17T21:00:00Z`): the inverse of
/// [`parse_time`].
pub fn format_time(at: SystemTime) -> String {
    let secs = at
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0) as i64;
    let d = crate::providers::bedrock::amz_date(UNIX_EPOCH + Duration::from_secs(secs as u64));
    // `YYYYMMDDTHHMMSSZ` -> `YYYY-MM-DDTHH:MM:SSZ`.
    format!(
        "{}-{}-{}T{}:{}:{}Z",
        &d[0..4],
        &d[4..6],
        &d[6..8],
        &d[9..11],
        &d[11..13],
        &d[13..15]
    )
}

/// `credential_source`: where a role's source credentials come from, as the SDK names them.
async fn credential_source_of(
    env: &EnvReader,
    source: &str,
    credential_source: &str,
) -> Result<ProvidedCredentials> {
    match credential_source {
        "Environment" => EnvironmentCredentials::new(env.clone()).provide().await,
        "Ec2InstanceMetadata" => {
            InstanceMetadataCredentials::new(env.clone())
                .provide()
                .await
        }
        "EcsContainer" => ContainerCredentials::new(env.clone()).provide().await,
        _ => Err(failed(
            source,
            "credential_source is Environment, Ec2InstanceMetadata or EcsContainer",
        )),
    }
}

/// A role session's name: the given one if STS would take it (`[\w+=,.@-]`, 2-64), else an
/// error; none given, `dudko-agent-<ms>` (the SDK's `aws-sdk-*-<ms>`).
fn session_name(source: &str, given: Option<String>) -> Result<String> {
    match given {
        None => Ok(format!(
            "dudko-agent-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0)
        )),
        Some(n)
            if (2..=64).contains(&n.len())
                && n.chars()
                    .all(|c| c.is_ascii_alphanumeric() || "+=,.@_-".contains(c)) =>
        {
            Ok(n)
        }
        Some(_) => Err(failed(source, "the role session name is not one STS takes")),
    }
}

/// STS's AssumeRoleWithWebIdentity: unsigned, the token read from its file at each call and sent
/// in the form body only.
async fn web_identity(
    env: &EnvReader,
    source: &str,
    region: &str,
    role_arn: &str,
    token_file: &str,
    session: Option<String>,
) -> Result<ProvidedCredentials> {
    let path = expand(env, token_file.to_string());
    let unreadable = || failed(source, "the web identity token file cannot be read");
    let meta = tokio::fs::metadata(&path).await.map_err(|_| unreadable())?;
    if meta.len() > AWS_WEB_IDENTITY_TOKEN_MAX_BYTES {
        return Err(failed(
            source,
            format!(
                "the web identity token file is larger than {AWS_WEB_IDENTITY_TOKEN_MAX_BYTES} bytes"
            ),
        ));
    }
    let token = tokio::fs::read_to_string(&path)
        .await
        .map_err(|_| unreadable())?
        .trim()
        .to_string();
    if token.is_empty() {
        return Err(failed(source, "the web identity token file is empty"));
    }
    let session = session_name(source, session)?;
    sts_call(
        env,
        source,
        region,
        &[
            ("Action", "AssumeRoleWithWebIdentity"),
            ("Version", "2011-06-15"),
            ("RoleArn", role_arn),
            ("RoleSessionName", &session),
            ("WebIdentityToken", &token),
        ],
        None,
    )
    .await
}

/// One STS call (the query protocol: a form POSTed to `/`, an XML answer), signed with SigV4
/// when `signer` is given. Its parameters go in the body, never the URL.
async fn sts_call(
    env: &EnvReader,
    source: &str,
    region: &str,
    form: &[(&str, &str)],
    signer: Option<&AwsCredentials>,
) -> Result<ProvidedCredentials> {
    let endpoint = service_endpoint(env, region, "AWS_ENDPOINT_URL_STS", "sts")
        .map_err(|why| failed(source, why))?;
    let url = reqwest::Url::parse(&format!("{endpoint}/"))
        .map_err(|_| failed(source, "the STS endpoint is not a URL"))?;
    let body = url::form_urlencoded::Serializer::new(String::new())
        .extend_pairs(form)
        .finish();
    let content_type = "application/x-www-form-urlencoded; charset=utf-8";
    let mut request = client(true)
        .post(url.clone())
        .header("content-type", content_type);
    if let Some(credentials) = signer {
        let host = url.host_str().unwrap_or_default();
        let host = match url.port() {
            Some(p) => format!("{host}:{p}"),
            None => host.to_string(),
        };
        for (k, v) in sign_v4(
            "POST",
            url.path(),
            "",
            &[
                ("host".into(), host),
                ("content-type".into(), content_type.into()),
            ],
            body.as_bytes(),
            region,
            "sts",
            credentials,
            &amz_date(SystemTime::now()),
        ) {
            request = request.header(k, v);
        }
    }
    let answer = send(source, request.body(body)).await?;
    sts_credentials(source, &answer)
}

/// The `<Credentials>` of an STS answer.
fn sts_credentials(source: &str, body: &[u8]) -> Result<ProvidedCredentials> {
    let none = || failed(source, "the STS answer carries no credentials");
    let text = std::str::from_utf8(body).map_err(|_| none())?;
    let block = xml_element(text, "Credentials").ok_or_else(none)?;
    let field = |tag: &str| {
        xml_element(block, tag)
            .map(xml_unescape)
            .filter(|v| !v.is_empty())
    };
    match (field("AccessKeyId"), field("SecretAccessKey")) {
        (Some(access_key_id), Some(secret_access_key)) => Ok(ProvidedCredentials {
            credentials: AwsCredentials {
                access_key_id,
                secret_access_key,
                session_token: field("SessionToken"),
            },
            expires_at: field("Expiration").and_then(|e| parse_time(&e)),
        }),
        _ => Err(none()),
    }
}

fn xml_element<'a>(xml: &'a str, tag: &str) -> Option<&'a str> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = xml.find(&open)? + open.len();
    let end = xml[start..].find(&close)? + start;
    Some(xml[start..end].trim())
}

fn xml_unescape(s: &str) -> String {
    s.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
}

/// Where a service's request may go: `https://<service>.<region>.amazonaws.com` (`.com.cn` in a
/// China region), or the override in `var` when it is https (or http to a loopback address, for
/// a local stand-in) without credentials.
fn service_endpoint(
    env: &EnvReader,
    region: &str,
    var: &str,
    service: &str,
) -> std::result::Result<String, String> {
    if region.is_empty()
        || !region
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    {
        return Err(format!("the region of {service} is not a region name"));
    }
    match env(var).filter(|v| !v.is_empty()) {
        None => {
            let suffix = if region.starts_with("cn-") {
                "amazonaws.com.cn"
            } else {
                "amazonaws.com"
            };
            Ok(format!("https://{service}.{region}.{suffix}"))
        }
        Some(e) => {
            let url = reqwest::Url::parse(&e).map_err(|_| format!("{var} is not a URL"))?;
            if !url.username().is_empty() || url.password().is_some() {
                return Err(format!("{var} carries credentials"));
            }
            if url.query().is_some() || url.fragment().is_some() {
                return Err(format!("{var} carries a query or a fragment"));
            }
            match url.scheme() {
                "https" => {}
                "http" if is_loopback(&url) => {}
                _ => {
                    return Err(format!(
                        "{var} must be https (http only to a loopback address)"
                    ));
                }
            }
            Ok(e.trim_end_matches('/').to_string())
        }
    }
}

fn is_loopback(url: &reqwest::Url) -> bool {
    match url.host() {
        Some(url::Host::Ipv4(a)) => a.is_loopback(),
        Some(url::Host::Ipv6(a)) => a.is_loopback(),
        Some(url::Host::Domain(d)) => d == "localhost",
        None => false,
    }
}

#[async_trait::async_trait]
impl AwsCredentialProvider for ProfileCredentials {
    async fn provide(&self) -> Result<ProvidedCredentials> {
        self.try_provide().await?.ok_or_else(|| {
            failed(
                &format!("profile \"{}\"", self.profile),
                "no such profile in the AWS credentials or config file",
            )
        })
    }
}

// ── a web identity from the environment (EKS IRSA and the like) ──────────────

/// `AWS_WEB_IDENTITY_TOKEN_FILE` + `AWS_ROLE_ARN` (+ `AWS_ROLE_SESSION_NAME`): the role assumed
/// through STS's AssumeRoleWithWebIdentity, the token read from its file at each call. STS's
/// region: the caller's ([`WebIdentityCredentials::with_region`]), else `AWS_REGION` /
/// `AWS_DEFAULT_REGION`, else `us-east-1`.
pub struct WebIdentityCredentials {
    env: EnvReader,
    region: Option<String>,
}

impl WebIdentityCredentials {
    pub fn new(env: EnvReader) -> Self {
        WebIdentityCredentials { env, region: None }
    }

    pub fn with_region(mut self, region: Option<String>) -> Self {
        self.region = region.filter(|r| !r.is_empty());
        self
    }

    async fn try_provide(&self) -> Result<Option<ProvidedCredentials>> {
        let get = |n: &str| (self.env)(n).filter(|v| !v.is_empty());
        let (Some(token_file), Some(role_arn)) =
            (get("AWS_WEB_IDENTITY_TOKEN_FILE"), get("AWS_ROLE_ARN"))
        else {
            return Ok(None);
        };
        let region = self
            .region
            .clone()
            .or_else(|| get("AWS_REGION"))
            .or_else(|| get("AWS_DEFAULT_REGION"))
            .unwrap_or_else(|| "us-east-1".into());
        web_identity(
            &self.env,
            "web identity",
            &region,
            &role_arn,
            &token_file,
            get("AWS_ROLE_SESSION_NAME"),
        )
        .await
        .map(Some)
    }
}

#[async_trait::async_trait]
impl AwsCredentialProvider for WebIdentityCredentials {
    async fn provide(&self) -> Result<ProvidedCredentials> {
        self.try_provide().await?.ok_or_else(|| {
            failed(
                "web identity",
                "AWS_WEB_IDENTITY_TOKEN_FILE and AWS_ROLE_ARN are not set",
            )
        })
    }
}

// ── a container's endpoint (ECS, EKS Pod Identity) ───────────────────────────

/// The credentials endpoint of an ECS task or an EKS pod: `AWS_CONTAINER_CREDENTIALS_RELATIVE_URI`
/// (on `169.254.170.2`) or `AWS_CONTAINER_CREDENTIALS_FULL_URI` (https, or http only to the
/// addresses the AWS SDK allows: loopback, `169.254.170.2`, `169.254.170.23`, `fd00:ec2::23`),
/// with `AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE` / `AWS_CONTAINER_AUTHORIZATION_TOKEN`.
pub struct ContainerCredentials {
    env: EnvReader,
}

impl ContainerCredentials {
    pub fn new(env: EnvReader) -> Self {
        ContainerCredentials { env }
    }

    fn endpoint(&self) -> Result<Option<reqwest::Url>> {
        let source = "container";
        if let Some(rel) =
            (self.env)("AWS_CONTAINER_CREDENTIALS_RELATIVE_URI").filter(|v| !v.is_empty())
        {
            if !rel.starts_with('/') {
                return Err(failed(source, "the relative URI must start with /"));
            }
            return reqwest::Url::parse(&format!("http://169.254.170.2{rel}"))
                .map(Some)
                .map_err(|_| failed(source, "the relative URI is not a path"));
        }
        let Some(full) = (self.env)("AWS_CONTAINER_CREDENTIALS_FULL_URI").filter(|v| !v.is_empty())
        else {
            return Ok(None);
        };
        let url =
            reqwest::Url::parse(&full).map_err(|_| failed(source, "the full URI is not a URL"))?;
        if !url.username().is_empty() || url.password().is_some() {
            return Err(failed(source, "the full URI carries credentials"));
        }
        let allowed_http = is_loopback(&url)
            || matches!(url.host(), Some(url::Host::Ipv4(a)) if a == std::net::Ipv4Addr::new(169, 254, 170, 2) || a == std::net::Ipv4Addr::new(169, 254, 170, 23))
            || matches!(url.host(), Some(url::Host::Ipv6(a)) if a == "fd00:ec2::23".parse::<std::net::Ipv6Addr>().unwrap_or(std::net::Ipv6Addr::LOCALHOST));
        match url.scheme() {
            "https" => Ok(Some(url)),
            "http" if allowed_http => Ok(Some(url)),
            _ => Err(failed(
                source,
                "the full URI must be https, or http to a loopback or the container service's address",
            )),
        }
    }

    async fn try_provide(&self) -> Result<Option<ProvidedCredentials>> {
        let source = "container";
        let Some(url) = self.endpoint()? else {
            return Ok(None);
        };
        let token =
            match (self.env)("AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE").filter(|v| !v.is_empty()) {
                Some(path) => Some(
                    tokio::fs::read_to_string(expand(&self.env, path))
                        .await
                        .map_err(|_| failed(source, "the authorization token file cannot be read"))?
                        .trim()
                        .to_string(),
                ),
                None => (self.env)("AWS_CONTAINER_AUTHORIZATION_TOKEN").filter(|v| !v.is_empty()),
            };
        let mut request = client(false).get(url);
        if let Some(token) = token {
            if token.chars().any(|c| c == '\r' || c == '\n') {
                return Err(failed(source, "the authorization token holds a line break"));
            }
            request = request.header("authorization", token);
        }
        let body = send(source, request).await?;
        metadata_credentials(source, &json_of(source, &body)?).map(Some)
    }
}

#[async_trait::async_trait]
impl AwsCredentialProvider for ContainerCredentials {
    async fn provide(&self) -> Result<ProvidedCredentials> {
        self.try_provide()
            .await?
            .ok_or_else(|| failed("container", "no container credentials endpoint is set"))
    }
}

// ── EC2 instance metadata (IMDSv2) ───────────────────────────────────────────

/// An EC2 instance's role through IMDSv2 (a session token first; never v1's unauthenticated
/// reads). `AWS_EC2_METADATA_SERVICE_ENDPOINT` moves it, `AWS_EC2_METADATA_DISABLED=true`
/// switches it off.
pub struct InstanceMetadataCredentials {
    env: EnvReader,
}

impl InstanceMetadataCredentials {
    pub fn new(env: EnvReader) -> Self {
        InstanceMetadataCredentials { env }
    }

    fn disabled(&self) -> bool {
        (self.env)("AWS_EC2_METADATA_DISABLED").is_some_and(|v| v.eq_ignore_ascii_case("true"))
    }
}

#[async_trait::async_trait]
impl AwsCredentialProvider for InstanceMetadataCredentials {
    async fn provide(&self) -> Result<ProvidedCredentials> {
        let source = "instance metadata";
        if self.disabled() {
            return Err(failed(source, "AWS_EC2_METADATA_DISABLED is set"));
        }
        let base = (self.env)("AWS_EC2_METADATA_SERVICE_ENDPOINT")
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| "http://169.254.169.254".into());
        let base = reqwest::Url::parse(&base)
            .ok()
            .filter(|u| {
                matches!(u.scheme(), "http" | "https")
                    && u.username().is_empty()
                    && u.password().is_none()
            })
            .ok_or_else(|| failed(source, "the endpoint is not an http(s) URL"))?;
        let base = base.as_str().trim_end_matches('/').to_string();
        let http = client(false);
        let token = send(
            source,
            http.put(format!("{base}/latest/api/token"))
                .header("x-aws-ec2-metadata-token-ttl-seconds", "21600"),
        )
        .await?;
        let token = String::from_utf8(token)
            .ok()
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty() && !t.contains(['\r', '\n']))
            .ok_or_else(|| failed(source, "the session token is not readable"))?;
        let path = format!("{base}/latest/meta-data/iam/security-credentials/");
        let roles = send(
            source,
            http.get(&path).header("x-aws-ec2-metadata-token", &token),
        )
        .await?;
        let role = String::from_utf8_lossy(&roles)
            .lines()
            .map(str::trim)
            .find(|l| !l.is_empty())
            .map(str::to_string)
            .ok_or_else(|| failed(source, "the instance has no role"))?;
        if role.contains(['/', '?', '#', '%']) || role.contains("..") {
            return Err(failed(source, "the role's name is not one"));
        }
        let body = send(
            source,
            http.get(format!("{path}{role}"))
                .header("x-aws-ec2-metadata-token", &token),
        )
        .await?;
        let v = json_of(source, &body)?;
        if v.get("Code")
            .and_then(Value::as_str)
            .is_some_and(|c| c != "Success")
        {
            return Err(failed(source, "the endpoint did not give credentials"));
        }
        metadata_credentials(source, &v)
    }
}

// ── the chain ────────────────────────────────────────────────────────────────

/// The AWS SDK's default order: the environment, the profile (`AWS_PROFILE` or `default`: keys,
/// a role, SSO or `credential_process`), a web identity from the environment
/// (`AWS_WEB_IDENTITY_TOKEN_FILE` + `AWS_ROLE_ARN`), a container's endpoint, then the instance's
/// metadata. A source that is set up but fails ends the chain with its error (an expired SSO
/// token is said, not skipped). Wrapped in [`CachedCredentials`] by [`default_credential_chain`].
pub struct CredentialChain {
    env: EnvReader,
    profile: Option<String>,
    credential_process: CredentialProcessPolicy,
    region: Option<String>,
}

impl CredentialChain {
    pub fn new(env: EnvReader, profile: Option<String>) -> Self {
        CredentialChain {
            env,
            profile,
            credential_process: CredentialProcessPolicy::default(),
            region: None,
        }
    }

    /// Whether (and which) a profile's `credential_process` programs may run.
    pub fn with_credential_process(mut self, policy: CredentialProcessPolicy) -> Self {
        self.credential_process = policy;
        self
    }

    /// The caller's region: STS's when a profile names none.
    pub fn with_region(mut self, region: Option<String>) -> Self {
        self.region = region.filter(|r| !r.is_empty());
        self
    }
}

#[async_trait::async_trait]
impl AwsCredentialProvider for CredentialChain {
    async fn provide(&self) -> Result<ProvidedCredentials> {
        if let Some(c) = EnvironmentCredentials::new(self.env.clone()).read() {
            return Ok(c);
        }
        if let Some(c) = ProfileCredentials::new(self.env.clone(), self.profile.clone())
            .with_credential_process(self.credential_process.clone())
            .with_region(self.region.clone())
            .try_provide()
            .await?
        {
            return Ok(c);
        }
        if let Some(c) = WebIdentityCredentials::new(self.env.clone())
            .with_region(self.region.clone())
            .try_provide()
            .await?
        {
            return Ok(c);
        }
        if let Some(c) = ContainerCredentials::new(self.env.clone())
            .try_provide()
            .await?
        {
            return Ok(c);
        }
        let imds = InstanceMetadataCredentials::new(self.env.clone());
        if imds.disabled() {
            return Err(failed(
                "default chain",
                "no credentials: none in the environment, the profile, a web identity or a container, and the instance metadata is disabled",
            ));
        }
        imds.provide().await.map_err(|e| {
            failed(
                "default chain",
                format!("no credentials in the environment, the profile, a web identity or a container; {e}"),
            )
        })
    }
}

/// [`CredentialChain`] behind a cache: what `providerOptions.credentialProvider: "default"`
/// builds (with the spec's `credentialProcess` and region, through
/// [`CredentialChain::with_credential_process`] / [`CredentialChain::with_region`]).
pub fn default_credential_chain(
    env: EnvReader,
    profile: Option<String>,
) -> Arc<dyn AwsCredentialProvider> {
    Arc::new(CachedCredentials::new(Arc::new(CredentialChain::new(
        env, profile,
    ))))
}
