//! Where Amazon Bedrock's AWS credentials come from besides a spec's own keys: the AWS SDK's
//! sources, read here over plain HTTP and files (no AWS SDK crate) - the environment, a shared
//! profile (static keys, or IAM Identity Center / SSO through the AWS CLI's token cache), an ECS
//! / EKS container's credentials endpoint and EC2's instance metadata (IMDSv2 only) - and
//! [`default_credential_chain`], which asks them in the SDK's order. The Node core takes the same
//! through the AWS SDK's chain when a host passes `credentialProvider`; a host here can bring its
//! own [`AwsCredentialProvider`] too (`BedrockAuth::Provider`).
//!
//! A security boundary: a secret key, a session token, an SSO access token and a container's
//! authorization token travel in these requests. None is ever in a URL, an error or `Debug`;
//! no redirect is followed; every answer is bounded in size and time; an SSO token goes only to
//! the SSO portal of its region (https, or loopback http for a test endpoint), a container token
//! only to a container endpoint the SDK allows. What would run a program (`credential_process`)
//! or needs STS (`role_arn`, `web_identity_token_file`) is refused by name, never half-done.

use crate::error::{Error, Result};
use crate::providers::bedrock::AwsCredentials;
use futures::StreamExt;
use serde_json::Value;
use std::collections::HashMap;
use std::path::PathBuf;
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
/// ([`AWS_CREDENTIALS_REFRESH_BEFORE`]); one fetch at a time.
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
        let c = self.inner.provide().await?;
        *slot = Some(c.clone());
        Ok(c)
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

/// A profile of `~/.aws/credentials` and `~/.aws/config` (`AWS_SHARED_CREDENTIALS_FILE`,
/// `AWS_CONFIG_FILE`): static keys, or IAM Identity Center (`sso_session`, or the legacy
/// `sso_start_url`) through the AWS CLI's token cache (`aws sso login`). The SSO portal is
/// `portal.sso.<sso_region>.amazonaws.com`, or `AWS_ENDPOINT_URL_SSO`.
pub struct ProfileCredentials {
    env: EnvReader,
    profile: String,
}

impl ProfileCredentials {
    /// `profile`, else `AWS_PROFILE`, else `default`.
    pub fn new(env: EnvReader, profile: Option<String>) -> Self {
        let profile = profile
            .filter(|p| !p.is_empty())
            .or_else(|| env("AWS_PROFILE").filter(|p| !p.is_empty()))
            .unwrap_or_else(|| "default".into());
        ProfileCredentials { env, profile }
    }

    fn file(&self, var: &str, default: &str) -> Option<PathBuf> {
        match (self.env)(var).filter(|v| !v.is_empty()) {
            Some(p) => Some(expand(&self.env, p)),
            None => home(&self.env).map(|h| h.join(".aws").join(default)),
        }
    }

    async fn read_ini(path: Option<PathBuf>) -> HashMap<String, HashMap<String, String>> {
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
        let source = format!("profile \"{}\"", self.profile);
        let credentials = Self::read_ini(self.file("AWS_SHARED_CREDENTIALS_FILE", "credentials"))
            .await
            .remove(&self.profile);
        let config = Self::read_ini(self.file("AWS_CONFIG_FILE", "config")).await;
        let section = if self.profile == "default" {
            "default".to_string()
        } else {
            format!("profile {}", self.profile)
        };
        let profile = config.get(&section);
        if credentials.is_none() && profile.is_none() {
            return Ok(None);
        }
        let get = |k: &str| {
            credentials
                .as_ref()
                .and_then(|c| c.get(k))
                .or_else(|| profile.and_then(|p| p.get(k)))
                .filter(|v| !v.is_empty())
                .cloned()
        };
        if let (Some(access_key_id), Some(secret_access_key)) =
            (get("aws_access_key_id"), get("aws_secret_access_key"))
        {
            return Ok(Some(ProvidedCredentials {
                credentials: AwsCredentials {
                    access_key_id,
                    secret_access_key,
                    session_token: get("aws_session_token"),
                },
                expires_at: None,
            }));
        }
        // Refused by name: these would run a program or need STS, which this crate does not do.
        for (key, why) in [
            (
                "credential_process",
                "credential_process is not run by this crate (it would start a program)",
            ),
            (
                "role_arn",
                "role_arn (assuming a role through STS) is not supported here",
            ),
            (
                "web_identity_token_file",
                "web_identity_token_file (STS) is not supported here",
            ),
        ] {
            if get(key).is_some() {
                return Err(failed(
                    &source,
                    format!(
                        "{why}: give the model credentials of a profile with keys or SSO, or bring your own AwsCredentialProvider"
                    ),
                ));
            }
        }
        if let Some(session) = get("sso_session") {
            let s = config
                .get(&format!("sso-session {session}"))
                .ok_or_else(|| failed(&source, format!("no [sso-session {session}] section")))?;
            let region = s
                .get("sso_region")
                .cloned()
                .ok_or_else(|| failed(&source, "the sso-session has no sso_region"))?;
            return self.sso(&source, &session, &region).await.map(Some);
        }
        if let Some(start_url) = get("sso_start_url") {
            let region = get("sso_region")
                .ok_or_else(|| failed(&source, "the profile has no sso_region"))?;
            return self.sso(&source, &start_url, &region).await.map(Some);
        }
        Err(failed(
            &source,
            "it has neither keys (aws_access_key_id / aws_secret_access_key) nor SSO settings",
        ))
    }

    /// IAM Identity Center: the cached token of `aws sso login`, exchanged for the role's
    /// credentials. `cache_key` is the session's name (or the legacy start URL).
    async fn sso(
        &self,
        source: &str,
        cache_key: &str,
        region: &str,
    ) -> Result<ProvidedCredentials> {
        let config = Self::read_ini(self.file("AWS_CONFIG_FILE", "config")).await;
        let section = if self.profile == "default" {
            "default".to_string()
        } else {
            format!("profile {}", self.profile)
        };
        let profile = config.get(&section);
        let field = |k: &str| {
            profile
                .and_then(|p| p.get(k))
                .filter(|v| !v.is_empty())
                .cloned()
                .ok_or_else(|| failed(source, format!("the profile has no {k}")))
        };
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
        let token = text_of(&cached, "accessToken").ok_or_else(|| {
            failed(
                source,
                format!("the cached SSO token is not readable: {login}"),
            )
        })?;
        let expired = text_of(&cached, "expiresAt")
            .and_then(|e| parse_time(&e))
            .is_none_or(|at| at <= SystemTime::now());
        if expired {
            return Err(failed(
                source,
                format!("the SSO token has expired: {login}"),
            ));
        }
        let endpoint = sso_endpoint(&self.env, region).map_err(|why| failed(source, why))?;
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

/// Where an SSO token may go: the region's portal, or `AWS_ENDPOINT_URL_SSO` when it is https
/// (or http to a loopback address, for a local stand-in).
fn sso_endpoint(env: &EnvReader, region: &str) -> std::result::Result<String, String> {
    if !region
        .chars()
        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        || region.is_empty()
    {
        return Err("the sso_region is not a region name".into());
    }
    match env("AWS_ENDPOINT_URL_SSO").filter(|v| !v.is_empty()) {
        None => Ok(format!("https://portal.sso.{region}.amazonaws.com")),
        Some(e) => {
            let url = reqwest::Url::parse(&e).map_err(|_| "AWS_ENDPOINT_URL_SSO is not a URL")?;
            if !url.username().is_empty() || url.password().is_some() {
                return Err("AWS_ENDPOINT_URL_SSO carries credentials".into());
            }
            match url.scheme() {
                "https" => {}
                "http" if is_loopback(&url) => {}
                _ => {
                    return Err(
                        "AWS_ENDPOINT_URL_SSO must be https (http only to a loopback address)"
                            .into(),
                    );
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

/// The AWS SDK's default order: the environment, the profile (`AWS_PROFILE` or `default`: keys
/// or SSO), a container's endpoint, then the instance's metadata. A source that is set up but
/// fails ends the chain with its error (an expired SSO token is said, not skipped). Wrapped in
/// [`CachedCredentials`] by [`default_credential_chain`].
pub struct CredentialChain {
    env: EnvReader,
    profile: Option<String>,
}

impl CredentialChain {
    pub fn new(env: EnvReader, profile: Option<String>) -> Self {
        CredentialChain { env, profile }
    }
}

#[async_trait::async_trait]
impl AwsCredentialProvider for CredentialChain {
    async fn provide(&self) -> Result<ProvidedCredentials> {
        if let Some(c) = EnvironmentCredentials::new(self.env.clone()).read() {
            return Ok(c);
        }
        if let Some(c) = ProfileCredentials::new(self.env.clone(), self.profile.clone())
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
                "no credentials: none in the environment, the profile or a container, and the instance metadata is disabled",
            ));
        }
        imds.provide().await.map_err(|e| {
            failed(
                "default chain",
                format!("no credentials in the environment, the profile or a container; {e}"),
            )
        })
    }
}

/// [`CredentialChain`] behind a cache: what `providerOptions.credentialProvider: "default"`
/// builds.
pub fn default_credential_chain(
    env: EnvReader,
    profile: Option<String>,
) -> Arc<dyn AwsCredentialProvider> {
    Arc::new(CachedCredentials::new(Arc::new(CredentialChain::new(
        env, profile,
    ))))
}
