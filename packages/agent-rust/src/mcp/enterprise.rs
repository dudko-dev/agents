//! Enterprise-Managed Authorization for remote MCP servers (the cores' `mcp/enterprise-oauth.ts`;
//! the MCP extension `io.modelcontextprotocol/enterprise-managed-authorization`, also called
//! Cross App Access): the organization's identity provider decides which MCP servers a user's
//! client may reach, and no one is sent to a consent page.
//!
//! Two hops, both plain HTTP POSTs:
//!
//! 1. at the IdP - an RFC 8693 token exchange turns the user's ID token into an Identity
//!    Assertion JWT Authorization Grant (ID-JAG) addressed to the MCP server's authorization
//!    server;
//! 2. at the MCP authorization server - an RFC 7523 `jwt-bearer` grant turns the ID-JAG into an
//!    ordinary access token.
//!
//! Only the resulting access token is stored. The ID token, the ID-JAG and the client assertions
//! pass through memory and are never written, logged or put in an error. The client
//! authenticates on each hop with a secret or with a signed assertion (`private_key_jwt`, RFC
//! 7523 section 2.2) made by a host-supplied [`EnterpriseAssertionSigner`]: this crate never
//! holds a private key.
//!
//! A security boundary: every guard has a test (`tests/mcp_enterprise.rs`, against the
//! TypeScript cores' own test IdP and authorization server) and a mutation check.

use crate::mcp::oauth::{
    McpOAuthStorage, MemoryOAuthStorage, assert_secure_oauth_url, base64_url,
    discover_authorization_server, discover_resource, namespace_for,
};
use crate::mcp::transport::{
    EnterpriseOAuthError, McpAuthChallenge, McpError, McpLog, McpTransportAuth, read_bounded,
};
use async_trait::async_trait;
use base64::Engine;
use futures::future::BoxFuture;
use regex::Regex;
use serde_json::{Map, Value, json};
use std::sync::Arc;
use std::time::Duration;
use url::Url;

type Json = Map<String, Value>;

/// The extension identifier a client declares in its capabilities.
pub const ENTERPRISE_MANAGED_AUTHORIZATION_EXTENSION: &str =
    "io.modelcontextprotocol/enterprise-managed-authorization";

const GRANT_TOKEN_EXCHANGE: &str = "urn:ietf:params:oauth:grant-type:token-exchange";
const GRANT_JWT_BEARER: &str = "urn:ietf:params:oauth:grant-type:jwt-bearer";
const TOKEN_TYPE_ID_JAG: &str = "urn:ietf:params:oauth:token-type:id-jag";
const TOKEN_TYPE_ID_TOKEN: &str = "urn:ietf:params:oauth:token-type:id_token";
const CLIENT_ASSERTION_TYPE: &str = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";

/// Seconds a client assertion lives: long enough for one request, no more.
const CLIENT_ASSERTION_LIFETIME_SECONDS: u64 = 60;

/// Signature algorithms for a `private_key_jwt` client assertion.
pub const ENTERPRISE_ASSERTION_ALGORITHMS: [&str; 9] = [
    "ES256", "ES384", "ES512", "RS256", "RS384", "RS512", "PS256", "PS384", "PS512",
];

fn err(hop: &'static str, message: String, code: Option<String>) -> McpError {
    McpError::Enterprise(EnterpriseOAuthError { hop, message, code })
}

fn config(message: &str) -> McpError {
    McpError::Config(format!("Enterprise MCP authorization: {message}"))
}

/// A key that signs a `private_key_jwt` client assertion WITHOUT handing its private part over:
/// a key in the platform's secure storage, a hardware keystore, a KMS. `sign` answers the JWS
/// signature (for ES*, the fixed-size `r || s`) of `input` under `algorithm`.
#[async_trait]
pub trait EnterpriseAssertionSigner: Send + Sync {
    async fn sign(&self, algorithm: &str, input: &[u8]) -> Result<Vec<u8>, String>;

    /// The private strings of a key this process itself holds (a JWK's private members, a PEM
    /// text): struck out of every error and log line of the provider. A key in a keystore has
    /// none to give.
    fn secrets(&self) -> Vec<String> {
        vec![]
    }
}

/// How a client authenticates at a token endpoint.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EnterpriseClientAuthMethod {
    ClientSecretBasic,
    ClientSecretPost,
    PrivateKeyJwt,
    /// `client_id` alone. Not for the IdP.
    None,
}

impl EnterpriseClientAuthMethod {
    fn as_str(self) -> &'static str {
        match self {
            Self::ClientSecretBasic => "client_secret_basic",
            Self::ClientSecretPost => "client_secret_post",
            Self::PrivateKeyJwt => "private_key_jwt",
            Self::None => "none",
        }
    }
}

/// The audience of a client assertion: the server's issuer identifier (the default,
/// draft-ietf-oauth-rfc7523bis), or its token endpoint.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EnterpriseAssertionAudience {
    Issuer,
    TokenEndpoint,
}

/// The `typ` header of a client assertion: `client-authentication+jwt` (the default) or `JWT`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EnterpriseAssertionType {
    ClientAuthenticationJwt,
    Jwt,
}

/// The credential of one client: shared by the two hops.
#[derive(Clone, Default)]
pub struct EnterpriseClientCredential {
    pub client_secret: Option<String>,
    pub client_auth_method: Option<EnterpriseClientAuthMethod>,
    /// The key for `private_key_jwt`: asked for a signature, never read.
    pub signer: Option<Arc<dyn EnterpriseAssertionSigner>>,
    /// `kid` header of the assertion.
    pub key_id: Option<String>,
    /// Signature algorithm of the assertion ([`ENTERPRISE_ASSERTION_ALGORITHMS`]).
    pub algorithm: Option<String>,
    /// Only with `private_key_jwt`.
    pub assertion_audience: Option<EnterpriseAssertionAudience>,
    /// Only with `private_key_jwt`.
    pub assertion_type: Option<EnterpriseAssertionType>,
}

impl EnterpriseClientCredential {
    fn has_secret(&self) -> bool {
        self.client_secret.as_ref().is_some_and(|s| !s.is_empty())
    }
}

/// The enterprise identity provider.
#[derive(Clone)]
pub struct EnterpriseIdpOptions {
    /// The IdP's token endpoint, where the token exchange is posted. Configured, not discovered:
    /// it is where the user's ID token and the client's IdP credentials go.
    pub token_endpoint: String,
    /// The IdP's issuer identifier. Required with `private_key_jwt` (the audience of the client
    /// assertion) unless the assertion audience is the token endpoint.
    pub issuer: Option<String>,
    /// This client's `client_id` at the IdP (the audience of the ID token).
    pub client_id: String,
    pub credential: EnterpriseClientCredential,
}

/// Two issuer identifiers, equal as written or differing by one trailing slash.
fn same_issuer(a: &str, b: &str) -> bool {
    a == b || a == format!("{b}/") || b == format!("{a}/")
}

fn strip_fragment(url: &str) -> String {
    match Url::parse(url) {
        Ok(mut u) => {
            u.set_fragment(None);
            u.to_string()
        }
        Err(_) => url.to_string(),
    }
}

/// RFC 9728 section 3.3: the resource a server publishes must be the URL we were configured
/// with, or a parent path of it on the same origin.
fn resource_covers(resource: &str, server_url: &str) -> bool {
    let (Ok(published), Ok(requested)) = (Url::parse(resource), Url::parse(server_url)) else {
        return false;
    };
    if published.origin() != requested.origin() {
        return false;
    }
    let slashed = |p: &str| {
        if p.ends_with('/') {
            p.to_string()
        } else {
            format!("{p}/")
        }
    };
    slashed(requested.path()).starts_with(&slashed(published.path()))
}

/// Where a grant goes: read from checked discovery only.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EnterpriseGrantTarget {
    /// The issuer of the authorization server: the audience of the ID-JAG.
    pub audience: String,
    pub resource: String,
    /// Handed out only after the issuer and the scheme checks.
    pub token_endpoint: Option<String>,
}

/// The audience and the resource of the ID-JAG, read from what discovery found for THIS server
/// and from nothing else - and, once every check has passed, the token endpoint that metadata
/// names. An error (`hop: discovery`) when the published metadata cannot be trusted: the
/// authorization server and its token endpoint must be https or loopback; it must have published
/// metadata with an `issuer`, and that issuer must be the URL the metadata was fetched for (RFC
/// 8414 section 3.3); with `expected_issuer`, it must be that one; the published resource must
/// cover the configured server URL.
pub fn enterprise_grant_target(
    server_url: &str,
    state: Option<&Json>,
    expected_issuer: Option<&str>,
) -> Result<EnterpriseGrantTarget, McpError> {
    let refuse = |message: String| {
        err(
            "discovery",
            format!("Enterprise MCP authorization: {message}"),
            None,
        )
    };
    let Some(state) = state else {
        return Err(refuse(
            "nothing is known about the authorization server of this MCP server yet".into(),
        ));
    };
    let as_url = state
        .get("authorizationServerUrl")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let metadata = state
        .get("authorizationServerMetadata")
        .and_then(Value::as_object);
    let Some(issuer) = metadata
        .and_then(|m| m.get("issuer"))
        .and_then(Value::as_str)
        .filter(|i| !i.is_empty())
    else {
        return Err(refuse(format!(
            "the authorization server \"{as_url}\" published no metadata with an issuer, so there is no audience to ask the identity provider for"
        )));
    };
    if !same_issuer(issuer, as_url) {
        return Err(refuse(format!(
            "the metadata fetched for \"{as_url}\" names another issuer (\"{issuer}\"); refusing to request a grant for it"
        )));
    }
    if let Some(expected) = expected_issuer
        && !same_issuer(issuer, expected)
    {
        return Err(refuse(format!(
            "this MCP server points at the authorization server \"{issuer}\", expected \"{expected}\"; refusing to send credentials there"
        )));
    }
    let token_endpoint = metadata
        .and_then(|m| m.get("token_endpoint"))
        .and_then(Value::as_str);
    let secure = assert_secure_oauth_url(as_url, "MCP authorization server").and_then(|_| {
        match token_endpoint {
            Some(t) => assert_secure_oauth_url(t, "MCP authorization server token endpoint"),
            None => Url::parse(as_url).map_err(|_| McpError::Closed),
        }
    });
    if let Err(e) = secure {
        return Err(refuse(e.to_string()));
    }
    let published = state
        .get("resourceMetadata")
        .and_then(|p| p.get("resource"))
        .and_then(Value::as_str);
    if let Some(published) = published
        && !resource_covers(published, server_url)
    {
        return Err(refuse(format!(
            "the protected resource \"{published}\" this server published does not cover \"{server_url}\""
        )));
    }
    Ok(EnterpriseGrantTarget {
        audience: issuer.to_string(),
        resource: published
            .map(str::to_string)
            .unwrap_or_else(|| strip_fragment(server_url)),
        token_endpoint: token_endpoint.filter(|t| !t.is_empty()).map(str::to_string),
    })
}

/// Printable ASCII only, clipped: a server's words, safe to put in an error.
fn printable(value: &str, max: usize) -> Option<String> {
    let mut clean = String::new();
    let mut gap = false;
    for c in value.chars() {
        if (' '..='~').contains(&c) {
            if gap {
                clean.push(' ');
                gap = false;
            }
            clean.push(c);
        } else {
            gap = true;
        }
    }
    let clean = clean.trim();
    if clean.is_empty() {
        return None;
    }
    Some(if clean.len() > max {
        format!("{}...", &clean[..max])
    } else {
        clean.to_string()
    })
}

/// `application/x-www-form-urlencoded` of one value.
fn form_encode(value: &str) -> String {
    url::form_urlencoded::byte_serialize(value.as_bytes()).collect()
}

/// Whatever a failure message is built from, the secrets of this exchange never leave in it - a
/// server that echoes the request, or a client that quotes it, included.
pub(crate) fn redact(message: &str, secrets: &[Option<String>]) -> String {
    let mut out = message.to_string();
    for secret in secrets.iter().flatten().filter(|s| !s.is_empty()) {
        // As written, and as a form or a URL would spell it.
        let form = form_encode(secret);
        for spelling in [secret.clone(), form.replace('+', "%20"), form] {
            out = out.replace(&spelling, "[redacted]");
        }
    }
    out
}

fn b64_json(value: &Value) -> String {
    base64_url(value.to_string().as_bytes())
}

/// A `private_key_jwt` client assertion (RFC 7523 section 2.2, with the audience rule of
/// draft-ietf-oauth-rfc7523bis): `iss` = `sub` = the client, `aud` = the one audience the caller
/// chose, a random `jti`, `iat`, and an `exp` one minute away; header `typ`
/// `client-authentication+jwt` unless `assertion_type` says `JWT`. A failure to sign says so and
/// nothing more: the underlying error may describe the key.
pub async fn sign_client_assertion(
    client_id: &str,
    audience: &str,
    signer: &dyn EnterpriseAssertionSigner,
    algorithm: &str,
    key_id: Option<&str>,
    assertion_type: Option<EnterpriseAssertionType>,
    now_ms: u64,
) -> Result<String, String> {
    let at = now_ms / 1000;
    let mut header = Json::new();
    header.insert("alg".into(), json!(algorithm));
    header.insert(
        "typ".into(),
        json!(if assertion_type == Some(EnterpriseAssertionType::Jwt) {
            "JWT"
        } else {
            "client-authentication+jwt"
        }),
    );
    if let Some(kid) = key_id.filter(|k| !k.is_empty()) {
        header.insert("kid".into(), json!(kid));
    }
    let payload = json!({
        "iss": client_id,
        "sub": client_id,
        "aud": audience,
        "jti": crate::util::random_uuid(),
        "iat": at,
        "exp": at + CLIENT_ASSERTION_LIFETIME_SECONDS,
    });
    let input = format!(
        "{}.{}",
        b64_json(&Value::Object(header)),
        b64_json(&payload)
    );
    match signer.sign(algorithm, input.as_bytes()).await {
        Ok(signature) => Ok(format!("{input}.{}", base64_url(&signature))),
        Err(_) => Err(format!(
            "Enterprise MCP authorization: could not sign the client assertion with {algorithm}; check that privateKey is a private key for that algorithm"
        )),
    }
}

/// One ID-JAG request (hop 1).
pub struct IdJagRequest<'a> {
    pub idp: &'a EnterpriseIdpOptions,
    /// The ID token (the subject token).
    pub id_token: &'a str,
    /// The issuer of the MCP server's authorization server.
    pub audience: &'a str,
    /// The resource identifier of the MCP server.
    pub resource: &'a str,
    pub scope: Option<&'a str>,
    /// The signed client assertion, when the IdP client uses `private_key_jwt`.
    pub client_assertion: Option<&'a str>,
}

fn basic(client_id: &str, secret: &str) -> String {
    // RFC 6749 section 2.3.1: both parts are form-encoded before the base64.
    format!(
        "Basic {}",
        base64::engine::general_purpose::STANDARD.encode(format!(
            "{}:{}",
            form_encode(client_id),
            form_encode(secret)
        ))
    )
}

/// A form POST that never follows a redirect (the client's rule), its answer read up to the
/// OAuth bound.
async fn post_form(
    client: &reqwest::Client,
    url: &str,
    authorization: Option<String>,
    form: &[(String, String)],
) -> Result<(u16, String), String> {
    let body: String = url::form_urlencoded::Serializer::new(String::new())
        .extend_pairs(form)
        .finish();
    let mut req = client
        .post(url)
        .header("content-type", "application/x-www-form-urlencoded")
        .header("accept", "application/json")
        .body(body);
    if let Some(a) = authorization {
        req = req.header("authorization", a);
    }
    let run = async {
        let res = req.send().await.map_err(|_| "network error".to_string())?;
        let status = res.status().as_u16();
        let text = read_bounded(res, crate::mcp::oauth::MCP_OAUTH_MAX_RESPONSE_BYTES)
            .await
            .map_err(|e| e.to_string())?;
        Ok((status, text))
    };
    tokio::time::timeout(Duration::from_millis(30_000), run)
        .await
        .unwrap_or_else(|_| Err("timed out".into()))
}

fn body_of(text: &str) -> Json {
    serde_json::from_str::<Value>(text)
        .ok()
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

/// Hop 1: exchange the ID token for an ID-JAG at the IdP's token endpoint (RFC 8693, as profiled
/// by the ID-JAG draft, section 4.3). Answers the ID-JAG. An error (`hop: idp`) unless the
/// answer is a 200 whose `issued_token_type` is the ID-JAG type and whose `access_token` is a
/// non-empty string. A redirect is refused, not followed: the body holds the ID token and the
/// client's credential.
pub async fn request_id_jag(
    req: IdJagRequest<'_>,
    client: &reqwest::Client,
) -> Result<String, McpError> {
    let idp = req.idp;
    let secrets = [
        Some(req.id_token.to_string()),
        idp.credential.client_secret.clone(),
        req.client_assertion.map(str::to_string),
    ];
    // Redacted BEFORE it is clipped: a clipped token no longer matches itself.
    let said = |value: Option<&Value>, max: usize| {
        value
            .and_then(Value::as_str)
            .and_then(|v| printable(&redact(v, &secrets), max))
    };
    let fail = |message: String, code: Option<String>| {
        err(
            "idp",
            redact(
                &format!("Enterprise IdP token exchange failed: {message}"),
                &secrets,
            ),
            code,
        )
    };
    let mut params: Vec<(String, String)> = vec![
        ("grant_type".into(), GRANT_TOKEN_EXCHANGE.into()),
        ("requested_token_type".into(), TOKEN_TYPE_ID_JAG.into()),
        ("audience".into(), req.audience.into()),
        ("resource".into(), req.resource.into()),
        ("subject_token".into(), req.id_token.into()),
        ("subject_token_type".into(), TOKEN_TYPE_ID_TOKEN.into()),
    ];
    if let Some(scope) = req.scope.filter(|s| !s.is_empty()) {
        params.push(("scope".into(), scope.into()));
    }
    let mut authorization = None;
    let method = idp.credential.client_auth_method;
    if method == Some(EnterpriseClientAuthMethod::PrivateKeyJwt) {
        let Some(assertion) = req.client_assertion else {
            return Err(fail(
                "no client assertion was made for the identity provider".into(),
                None,
            ));
        };
        params.push(("client_assertion_type".into(), CLIENT_ASSERTION_TYPE.into()));
        params.push(("client_assertion".into(), assertion.into()));
    } else {
        match idp.credential.client_secret.as_deref() {
            Some(secret) if method != Some(EnterpriseClientAuthMethod::ClientSecretPost) => {
                authorization = Some(basic(&idp.client_id, secret));
            }
            secret => {
                params.push(("client_id".into(), idp.client_id.clone()));
                if let Some(secret) = secret {
                    params.push(("client_secret".into(), secret.into()));
                }
            }
        }
    }
    let (status, text) = match post_form(client, &idp.token_endpoint, authorization, &params).await
    {
        Ok(answer) => answer,
        Err(e) => {
            return Err(fail(
                format!(
                    "the request did not complete ({})",
                    printable(&redact(&e, &secrets), 300).unwrap_or_else(|| "network error".into())
                ),
                None,
            ));
        }
    };
    if (300..400).contains(&status) {
        return Err(fail(
            "the request did not complete (a redirect was refused)".into(),
            None,
        ));
    }
    let body = body_of(&text);
    if !(200..300).contains(&status) {
        let code = said(body.get("error"), 80);
        let description = said(body.get("error_description"), 300);
        return Err(fail(
            format!(
                "the identity provider answered {status}{}{}",
                code.as_ref().map(|c| format!(" {c}")).unwrap_or_default(),
                description.map(|d| format!(" - {d}")).unwrap_or_default()
            ),
            code,
        ));
    }
    if body.get("issued_token_type").and_then(Value::as_str) != Some(TOKEN_TYPE_ID_JAG) {
        return Err(fail(
            format!(
                "the identity provider returned {} where an ID-JAG ({TOKEN_TYPE_ID_JAG}) was requested; nothing was sent to the MCP authorization server",
                said(body.get("issued_token_type"), 120)
                    .unwrap_or_else(|| "no issued_token_type".into())
            ),
            None,
        ));
    }
    match body.get("access_token").and_then(Value::as_str) {
        Some(token) if !token.is_empty() => Ok(token.to_string()),
        _ => Err(fail(
            "the identity provider returned no ID-JAG; nothing was sent to the MCP authorization server".into(),
            None,
        )),
    }
}

fn looks_like_url(value: &str) -> bool {
    Regex::new(r"(?i)^[a-z][a-z0-9+.-]*://")
        .map(|r| r.is_match(value))
        .unwrap_or(false)
}

/// The two options that shape a client assertion are refused where no assertion is signed.
fn check_assertion_shape(prefix: &str, c: &EnterpriseClientCredential) -> Result<(), McpError> {
    if c.client_auth_method != Some(EnterpriseClientAuthMethod::PrivateKeyJwt)
        && (c.assertion_audience.is_some() || c.assertion_type.is_some())
    {
        return Err(config(&format!(
            "{prefix}assertionAudience and {prefix}assertionType are only used with {prefix}clientAuthMethod 'private_key_jwt'"
        )));
    }
    Ok(())
}

/// The host's source of the user's ID token: asked at each grant, never kept.
pub type EnterpriseIdTokenSource =
    Arc<dyn Fn() -> BoxFuture<'static, Result<String, String>> + Send + Sync>;

/// What an [`McpEnterpriseOAuthProvider`] is made of.
#[derive(Clone)]
pub struct McpEnterpriseOAuthOptions {
    /// The MCP endpoint this provider authorizes against.
    pub server_url: String,
    /// This client's `client_id` at the MCP authorization server.
    pub client_id: String,
    pub credential: EnterpriseClientCredential,
    pub idp: EnterpriseIdpOptions,
    pub get_id_token: EnterpriseIdTokenSource,
    /// The issuer of the authorization server the credentials are for. Required with a secret or
    /// `private_key_jwt`: without it the MCP server decides who receives them.
    pub expected_issuer: Option<String>,
    pub scope: Option<String>,
    pub storage: Option<Arc<dyn McpOAuthStorage>>,
    pub expiry_skew_seconds: u64,
    /// What is said about a refusal that its error leaves out (redacted).
    pub on_log: Option<McpLog>,
    pub now: Option<Arc<dyn Fn() -> u64 + Send + Sync>>,
}

/// A non-interactive OAuth provider: no redirect, no browser, no human. On first use, and
/// whenever the access token is missing, expired or rejected, it asks the IdP for a fresh ID-JAG
/// and trades it for an access token.
pub struct McpEnterpriseOAuthProvider {
    o: McpEnterpriseOAuthOptions,
    storage: Arc<dyn McpOAuthStorage>,
    ns: String,
    now: Arc<dyn Fn() -> u64 + Send + Sync>,
    // One renewal at a time: parallel calls refused a token wait and use the new one.
    turn: tokio::sync::Mutex<()>,
}

impl std::fmt::Debug for McpEnterpriseOAuthProvider {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("McpEnterpriseOAuthProvider")
            .field("server_url", &self.o.server_url)
            .finish_non_exhaustive()
    }
}

/// The storage namespace of a server's enterprise token: its origin, path and query (as the
/// interactive provider's), under a prefix of its own - a token obtained for a user through the
/// IdP is never mistaken for one a person authorized by hand.
pub fn mcp_enterprise_oauth_namespace(server_url: &str) -> Result<String, McpError> {
    let u = Url::parse(server_url)
        .map_err(|_| McpError::Config(format!("\"{server_url}\" is not a valid URL")))?;
    Ok(namespace_for("mcp-enterprise-oauth", &u))
}

/// An OAuth `error` code as RFC 6749 spells one, or nothing.
fn oauth_code(value: Option<&Value>) -> Option<String> {
    let v = value?.as_str()?;
    let ok = (1..=64).contains(&v.len())
        && v.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'));
    ok.then(|| v.to_string())
}

impl McpEnterpriseOAuthProvider {
    /// Every rule keeps a credential from going where nobody chose to send it: said when the
    /// provider is built, not in the middle of a flow.
    pub fn new(o: McpEnterpriseOAuthOptions) -> Result<Self, McpError> {
        Self::check_options(&o)?;
        Ok(McpEnterpriseOAuthProvider {
            ns: mcp_enterprise_oauth_namespace(&o.server_url)?,
            storage: o
                .storage
                .clone()
                .unwrap_or_else(|| Arc::new(MemoryOAuthStorage::new())),
            now: o
                .now
                .clone()
                .unwrap_or_else(|| Arc::new(crate::util::now_ms)),
            turn: Default::default(),
            o,
        })
    }

    fn check_options(o: &McpEnterpriseOAuthOptions) -> Result<(), McpError> {
        use EnterpriseClientAuthMethod as M;
        assert_secure_oauth_url(&o.server_url, "MCP server")?;
        assert_secure_oauth_url(&o.idp.token_endpoint, "Enterprise IdP token endpoint")?;
        if let Some(expected) = &o.expected_issuer {
            assert_secure_oauth_url(expected, "MCP authorization server")?;
        }
        if o.client_id.is_empty() || o.idp.client_id.is_empty() {
            return Err(config("clientId and idp.clientId are required"));
        }
        // The client at the MCP authorization server.
        let c = &o.credential;
        let method = c.client_auth_method;
        let has_secret = c.has_secret();
        if looks_like_url(&o.client_id) {
            let ok = Url::parse(&o.client_id)
                .is_ok_and(|u| u.scheme() == "https" && !u.path().is_empty() && u.path() != "/");
            if !ok {
                return Err(config(&format!(
                    "a clientId that is a URL is a client ID metadata document: it requires https and a non-root path - refusing \"{}\"",
                    o.client_id
                )));
            }
            if has_secret {
                return Err(config(
                    "a client ID metadata document cannot be used with clientSecret: use private_key_jwt, or no credential",
                ));
            }
        }
        if has_secret && matches!(method, Some(M::PrivateKeyJwt | M::None)) {
            return Err(config(&format!(
                "clientSecret is not used with clientAuthMethod '{}': remove one",
                method.map(M::as_str).unwrap_or_default()
            )));
        }
        if matches!(method, Some(M::ClientSecretBasic | M::ClientSecretPost)) && !has_secret {
            return Err(config(&format!(
                "clientAuthMethod '{}' needs clientSecret",
                method.map(M::as_str).unwrap_or_default()
            )));
        }
        if has_secret && o.expected_issuer.is_none() {
            return Err(config(
                "clientSecret needs expectedIssuer: without the issuer of the authorization server, the MCP server decides who receives the secret",
            ));
        }
        let known = |a: &Option<String>| {
            a.as_deref()
                .is_some_and(|a| ENTERPRISE_ASSERTION_ALGORITHMS.contains(&a))
        };
        let algorithms = ENTERPRISE_ASSERTION_ALGORITHMS.join(", ");
        if method == Some(M::PrivateKeyJwt) {
            if c.signer.is_none() || !known(&c.algorithm) {
                return Err(config(&format!(
                    "clientAuthMethod 'private_key_jwt' needs privateKey and an algorithm ({algorithms})"
                )));
            }
            if o.expected_issuer.is_none() {
                return Err(config(
                    "private_key_jwt needs expectedIssuer: the audience of the client assertion must not come from the MCP server alone",
                ));
            }
        } else if c.signer.is_some() {
            return Err(config(
                "privateKey is only used with clientAuthMethod 'private_key_jwt'",
            ));
        }
        check_assertion_shape("", c)?;

        // The client at the IdP.
        let idp = &o.idp;
        let ic = &idp.credential;
        if ic.client_auth_method == Some(M::None) {
            return Err(config(
                "idp.clientAuthMethod must be 'client_secret_basic', 'client_secret_post' or 'private_key_jwt'",
            ));
        }
        check_assertion_shape("idp.", ic)?;
        if ic.client_auth_method == Some(M::PrivateKeyJwt) {
            if ic.signer.is_none() || !known(&ic.algorithm) {
                return Err(config(&format!(
                    "idp.clientAuthMethod 'private_key_jwt' needs idp.privateKey and an idp.algorithm ({algorithms})"
                )));
            }
            // The audience is configuration either way: the issuer, or the token endpoint.
            if ic.assertion_audience != Some(EnterpriseAssertionAudience::TokenEndpoint)
                && idp.issuer.as_ref().is_none_or(|i| i.is_empty())
            {
                return Err(config(
                    "idp.clientAuthMethod private_key_jwt needs idp.issuer: it is the audience of the client assertion (or set idp.assertionAudience to 'token-endpoint')",
                ));
            }
            if ic.has_secret() {
                return Err(config(
                    "idp.clientSecret is not used with idp.clientAuthMethod 'private_key_jwt'",
                ));
            }
        } else if ic.signer.is_some() {
            return Err(config(
                "idp.privateKey is only used with idp.clientAuthMethod 'private_key_jwt'",
            ));
        }
        if let Some(issuer) = &idp.issuer {
            assert_secure_oauth_url(issuer, "Enterprise IdP issuer")?;
        }
        Ok(())
    }

    pub fn server_url(&self) -> &str {
        &self.o.server_url
    }

    /// The MCP extension this provider implements; the connector declares it.
    pub fn extension(&self) -> &'static str {
        ENTERPRISE_MANAGED_AUTHORIZATION_EXTENSION
    }

    fn key(&self, suffix: &str) -> String {
        format!("{}:{suffix}", self.ns)
    }

    async fn read_json(&self, suffix: &str) -> Option<Json> {
        let raw = self.storage.get(&self.key(suffix)).await.ok()??;
        match serde_json::from_str::<Value>(&raw) {
            Ok(Value::Object(m)) => Some(m),
            Ok(_) => None,
            Err(_) => {
                let _ = self.storage.delete(&self.key(suffix)).await;
                None
            }
        }
    }

    /// Everything of this provider that must not appear in an error or a log line.
    fn secrets(&self) -> Vec<Option<String>> {
        let mut all = vec![
            self.o.credential.client_secret.clone(),
            self.o.idp.credential.client_secret.clone(),
        ];
        // A key held here (`EnterprisePrivateKey`): its private members.
        for signer in [&self.o.credential.signer, &self.o.idp.credential.signer]
            .into_iter()
            .flatten()
        {
            all.extend(signer.secrets().into_iter().map(Some));
        }
        all
    }

    /// The detail an error leaves out, to the log: redacted first, then clipped. `sent` is what
    /// this exchange carries besides the provider's own secrets: the grant, the assertion.
    fn report(&self, log: Option<&McpLog>, detail: &str, sent: &[Option<String>]) {
        let secrets = [sent.to_vec(), self.secrets()].concat();
        let safe = printable(&redact(detail, &secrets), 600).unwrap_or_else(|| "no detail".into());
        if let Some(sink) = log.or(self.o.on_log.as_ref()) {
            sink(
                "warn",
                &format!(
                    "[mcp] enterprise authorization for {}: {safe}",
                    self.o.server_url
                ),
            );
        }
    }

    /// The stored tokens (`access_token`, ...), or `None`.
    pub async fn tokens(&self) -> Result<Option<Json>, McpError> {
        Ok(self
            .read_json("tokens")
            .await
            .and_then(|s| s.get("tokens").and_then(Value::as_object).cloned()))
    }

    async fn save_tokens(&self, tokens: &Json) -> Result<(), McpError> {
        // Nothing but the access token is kept: no ID token, no grant, no refresh token.
        let mut kept = Json::new();
        for k in ["access_token", "token_type", "expires_in", "scope"] {
            if let Some(v) = tokens.get(k) {
                kept.insert(k.into(), v.clone());
            }
        }
        let mut record = Json::new();
        if let Some(expires_in) = kept.get("expires_in").and_then(Value::as_f64) {
            let at = (self.now)() as f64 + (expires_in * 1000.0).round();
            record.insert("expiresAt".into(), json!(at.max(0.0) as u64));
        }
        record.insert("tokens".into(), Value::Object(kept));
        self.storage
            .set(&self.key("tokens"), &Value::Object(record).to_string())
            .await
    }

    pub async fn discovery_state(&self) -> Option<Json> {
        self.read_json("discovery").await.filter(|s| {
            s.get("authorizationServerUrl")
                .is_some_and(Value::is_string)
        })
    }

    /// True when there is no access token, or it expires within the skew window.
    pub async fn is_access_token_expired(&self) -> Result<bool, McpError> {
        let Some(stored) = self.read_json("tokens").await else {
            return Ok(true);
        };
        if !stored
            .get("tokens")
            .and_then(|t| t.get("access_token"))
            .is_some_and(Value::is_string)
        {
            return Ok(true);
        }
        Ok(match stored.get("expiresAt").and_then(Value::as_f64) {
            Some(at) => ((self.now)() + self.o.expiry_skew_seconds * 1000) as f64 >= at,
            None => false,
        })
    }

    pub async fn is_authorized(&self) -> Result<bool, McpError> {
        Ok(self.tokens().await?.is_some())
    }

    /// The client is configuration, so there is nothing of it to forget; tokens and discovery are
    /// dropped as asked (`tokens`, `discovery`, `all`).
    pub async fn invalidate_credentials(&self, scope: &str) -> Result<(), McpError> {
        for t in ["tokens", "discovery"] {
            if scope == "all" || scope == t {
                self.storage.delete(&self.key(t)).await?;
            }
        }
        Ok(())
    }

    /// Forget what a provider for `server_url` kept in `storage` - without building one: a host
    /// removing a server.
    pub async fn forget(server_url: &str, storage: &dyn McpOAuthStorage) -> Result<(), McpError> {
        let ns = mcp_enterprise_oauth_namespace(server_url)?;
        storage.delete(&format!("{ns}:tokens")).await?;
        storage.delete(&format!("{ns}:discovery")).await
    }

    /// Forget the access token and what discovery found for this server.
    pub async fn reset(&self) -> Result<(), McpError> {
        self.invalidate_credentials("all").await
    }

    /// Get an ID token from the host and exchange it at the IdP for an ID-JAG addressed to
    /// exactly the authorization server and resource discovery found for this server.
    async fn prepare(
        &self,
        client: &reqwest::Client,
        target: &EnterpriseGrantTarget,
        scope: Option<&str>,
    ) -> Result<String, McpError> {
        let id_token = match (self.o.get_id_token)().await {
            // The host's error is not repeated: it may quote the token it failed on.
            Err(_) => {
                return Err(err(
                    "idp",
                    "Enterprise IdP token exchange failed: getIdToken() threw, so there is no ID token to exchange".into(),
                    None,
                ));
            }
            Ok(t) if t.is_empty() => {
                return Err(err(
                    "idp",
                    "Enterprise IdP token exchange failed: getIdToken() returned no ID token"
                        .into(),
                    None,
                ));
            }
            Ok(t) => t,
        };
        let idp = &self.o.idp;
        let ic = &idp.credential;
        // Signed for the IdP and for nothing else - its issuer or, when configured so, its token
        // endpoint, both from configuration.
        let mut client_assertion = None;
        if let (Some(EnterpriseClientAuthMethod::PrivateKeyJwt), Some(signer)) =
            (ic.client_auth_method, &ic.signer)
        {
            let audience =
                if ic.assertion_audience == Some(EnterpriseAssertionAudience::TokenEndpoint) {
                    idp.token_endpoint.clone()
                } else {
                    idp.issuer.clone().unwrap_or_default()
                };
            client_assertion = Some(
                sign_client_assertion(
                    &idp.client_id,
                    &audience,
                    signer.as_ref(),
                    ic.algorithm.as_deref().unwrap_or_default(),
                    ic.key_id.as_deref(),
                    ic.assertion_type,
                    (self.now)(),
                )
                .await
                .map_err(|m| err("idp", m, None))?,
            );
        }
        request_id_jag(
            IdJagRequest {
                idp,
                id_token: &id_token,
                audience: &target.audience,
                resource: &target.resource,
                scope: scope.or(self.o.scope.as_deref()),
                client_assertion: client_assertion.as_deref(),
            },
            client,
        )
        .await
        // The hop redacts what it sent; a key held here (its private members) is struck out
        // too, as the Node core's `keySecrets` are.
        .map_err(|e| match e {
            McpError::Enterprise(mut e) => {
                e.message = redact(&e.message, &self.secrets());
                McpError::Enterprise(e)
            }
            other => other,
        })
    }

    /// The client authentication of the grant: an assertion signed here for the issuer discovery
    /// found (and `expected_issuer` confirmed), a secret, or `client_id` alone. Without an
    /// explicit method: a secret the way the server's metadata allows (Basic first), no secret
    /// means `client_id` alone.
    async fn authenticate_client(
        &self,
        params: &mut Vec<(String, String)>,
        as_meta: Option<&Json>,
        target: &EnterpriseGrantTarget,
    ) -> Result<Option<String>, McpError> {
        use EnterpriseClientAuthMethod as M;
        let c = &self.o.credential;
        let secret = c.client_secret.as_deref().filter(|s| !s.is_empty());
        let method = c.client_auth_method.unwrap_or_else(|| {
            let supported: Vec<&str> = as_meta
                .and_then(|m| m.get("token_endpoint_auth_methods_supported"))
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_str).collect())
                .unwrap_or_default();
            if secret.is_none() {
                M::None
            } else if supported.is_empty() || supported.contains(&"client_secret_basic") {
                M::ClientSecretBasic
            } else if supported.contains(&"client_secret_post") {
                M::ClientSecretPost
            } else {
                M::None
            }
        });
        match (method, secret, &c.signer) {
            (M::PrivateKeyJwt, _, Some(signer)) => {
                let audience =
                    if c.assertion_audience == Some(EnterpriseAssertionAudience::TokenEndpoint) {
                        target.token_endpoint.clone()
                    } else {
                        Some(target.audience.clone())
                    };
                let Some(audience) = audience else {
                    return Err(err(
                        "discovery",
                        format!(
                            "Enterprise MCP authorization: the authorization server \"{}\" published no token endpoint, so there is no audience for the client assertion (assertionAudience 'token-endpoint')",
                            target.audience
                        ),
                        None,
                    ));
                };
                let assertion = sign_client_assertion(
                    &self.o.client_id,
                    &audience,
                    signer.as_ref(),
                    c.algorithm.as_deref().unwrap_or_default(),
                    c.key_id.as_deref(),
                    c.assertion_type,
                    (self.now)(),
                )
                .await
                .map_err(|m| err("authorization-server", m, None))?;
                params.push(("client_assertion_type".into(), CLIENT_ASSERTION_TYPE.into()));
                params.push(("client_assertion".into(), assertion));
                Ok(None)
            }
            (M::ClientSecretBasic, Some(secret), _) => Ok(Some(basic(&self.o.client_id, secret))),
            (method, secret, _) => {
                params.push(("client_id".into(), self.o.client_id.clone()));
                if let (M::ClientSecretPost, Some(secret)) = (method, secret) {
                    params.push(("client_secret".into(), secret.into()));
                }
                Ok(None)
            }
        }
    }

    async fn discover(
        &self,
        client: &reqwest::Client,
        resource_metadata_url: Option<&str>,
    ) -> Result<Json, McpError> {
        if resource_metadata_url.is_none()
            && let Some(found) = self.discovery_state().await
        {
            return Ok(found);
        }
        let server = assert_secure_oauth_url(&self.o.server_url, "MCP server")?;
        let prm = discover_resource(client, &server, resource_metadata_url).await?;
        let as_url = prm
            .as_ref()
            .and_then(|p| p.get("authorization_servers"))
            .and_then(Value::as_array)
            .and_then(|a| a.first())
            .and_then(Value::as_str)
            .map(str::to_string)
            .unwrap_or_else(|| server.origin().ascii_serialization());
        assert_secure_oauth_url(&as_url, "MCP OAuth")?;
        let meta = discover_authorization_server(client, &as_url).await?;
        let mut found = Json::new();
        found.insert("authorizationServerUrl".into(), json!(as_url));
        if let Some(prm) = prm {
            found.insert("resourceMetadata".into(), Value::Object(prm));
        }
        if let Some((meta, _)) = meta {
            found.insert("authorizationServerMetadata".into(), Value::Object(meta));
        }
        self.storage
            .set(
                &self.key("discovery"),
                &Value::Object(found.clone()).to_string(),
            )
            .await?;
        Ok(found)
    }

    /// Run the whole flow now (discovery, IdP exchange, grant) and store the access token. The
    /// connector calls it before connecting when there is no usable token, and again when the
    /// server answers 401. A refusal is [`McpError::Enterprise`], whose `hop` says who refused.
    pub async fn authorize(
        &self,
        client: &reqwest::Client,
        on_log: Option<&McpLog>,
        resource_metadata_url: Option<&str>,
        scope: Option<&str>,
    ) -> Result<(), McpError> {
        let discovery = match self.discover(client, resource_metadata_url).await {
            Ok(d) => d,
            Err(e @ McpError::Enterprise(_)) => return Err(e),
            Err(e) => {
                let _ = self.storage.delete(&self.key("discovery")).await;
                let code = match &e {
                    McpError::OAuth { error, .. } => Some(error.clone()),
                    _ => None,
                };
                return Err(err(
                    "discovery",
                    format!(
                        "Enterprise MCP authorization: discovery failed ({})",
                        printable(&redact(&e.to_string(), &self.secrets()), 500)
                            .unwrap_or_else(|| "no reason given".into())
                    ),
                    code,
                ));
            }
        };
        let as_meta = discovery
            .get("authorizationServerMetadata")
            .and_then(Value::as_object);
        // Every check of what discovery found, before anything is sent anywhere.
        let target = match enterprise_grant_target(
            &self.o.server_url,
            Some(&discovery),
            self.o.expected_issuer.as_deref(),
        ) {
            Ok(t) => t,
            Err(e) => {
                // Never keep a discovery result that was refused: the next attempt starts clean.
                let _ = self.storage.delete(&self.key("discovery")).await;
                return Err(e);
            }
        };
        // Hop 1.
        let assertion = self.prepare(client, &target, scope).await?;
        let mut params: Vec<(String, String)> = vec![
            ("grant_type".into(), GRANT_JWT_BEARER.into()),
            ("assertion".into(), assertion),
            ("resource".into(), target.resource.clone()),
        ];
        let token_endpoint = target.token_endpoint.clone().unwrap_or_else(|| {
            let origin = discovery
                .get("authorizationServerUrl")
                .and_then(Value::as_str)
                .and_then(|u| Url::parse(u).ok())
                .map(|u| u.origin().ascii_serialization())
                .unwrap_or_default();
            format!("{origin}/token")
        });
        let authorization = self
            .authenticate_client(&mut params, as_meta, &target)
            .await?;
        // Nothing said about a failure from here on may carry the grant or the assertion.
        let carried: Vec<Option<String>> = params
            .iter()
            .filter(|(k, _)| k == "assertion" || k == "client_assertion")
            .map(|(_, v)| Some(v.clone()))
            .collect();
        // Hop 2: the grant. A refusal is final - every grant is already a fresh one.
        let sent = match assert_secure_oauth_url(
            &token_endpoint,
            "MCP authorization server token endpoint",
        ) {
            Ok(_) => post_form(client, &token_endpoint, authorization, &params).await,
            Err(e) => Err(e.to_string()),
        };
        let (status, text) = match sent {
            Ok((status, _)) if (300..400).contains(&status) => {
                self.report(
                    on_log,
                    "the grant request did not complete: a redirect was refused",
                    &carried,
                );
                return Err(err(
                    "authorization-server",
                    "MCP authorization server could not be reached for the ID-JAG grant".into(),
                    None,
                ));
            }
            Ok(answer) => answer,
            Err(e) => {
                let detail = format!("the grant request did not complete: {e}");
                self.report(on_log, &detail, &carried);
                return Err(err(
                    "authorization-server",
                    "MCP authorization server could not be reached for the ID-JAG grant".into(),
                    None,
                ));
            }
        };
        let body = body_of(&text);
        if !(200..300).contains(&status) {
            let code = oauth_code(body.get("error"));
            let description = body
                .get("error_description")
                .and_then(Value::as_str)
                .unwrap_or(&text);
            self.report(
                on_log,
                &format!(
                    "the authorization server refused the ID-JAG grant with {status}{}{}",
                    code.as_ref().map(|c| format!(" {c}")).unwrap_or_default(),
                    if description.is_empty() {
                        String::new()
                    } else {
                        format!(": {description}")
                    }
                ),
                &carried,
            );
            return Err(err(
                "authorization-server",
                format!(
                    "MCP authorization server refused the ID-JAG grant: {} (HTTP {status})",
                    code.as_deref().unwrap_or("no error code")
                ),
                code,
            ));
        }
        let usable = body
            .get("access_token")
            .and_then(Value::as_str)
            .is_some_and(|a| !a.is_empty())
            && body.get("token_type").is_some_and(Value::is_string);
        if !usable {
            self.report(
                on_log,
                "the answer to the ID-JAG grant could not be used: not a token response",
                &carried,
            );
            return Err(err(
                "authorization-server",
                "MCP authorization server answered the ID-JAG grant with something that is not a token response".into(),
                None,
            ));
        }
        self.save_tokens(&body).await
    }
}

/// The transport's side of the enterprise provider: the token to send and, on a 401, a fresh
/// grant (no refresh token: the ID-JAG replaces it). A refusal by the IdP or the authorization
/// server fails the request with the error that names who refused.
pub struct McpEnterpriseTransportAuth {
    pub provider: Arc<McpEnterpriseOAuthProvider>,
    pub client: reqwest::Client,
    pub on_log: Option<McpLog>,
}

#[async_trait]
impl McpTransportAuth for McpEnterpriseTransportAuth {
    async fn access_token(&self) -> Result<Option<String>, McpError> {
        Ok(self.provider.tokens().await?.and_then(|t| {
            t.get("access_token")
                .and_then(Value::as_str)
                .map(str::to_string)
        }))
    }

    async fn unauthorized(&self, challenge: Option<&McpAuthChallenge>) -> Result<bool, McpError> {
        let _turn = self.provider.turn.lock().await;
        self.renew(challenge).await
    }

    async fn unauthorized_after(
        &self,
        sent: Option<&str>,
        challenge: Option<&McpAuthChallenge>,
    ) -> Result<bool, McpError> {
        let _turn = self.provider.turn.lock().await;
        let held = self.access_token().await?;
        if held.is_some() && held.as_deref() != sent {
            return Ok(true);
        }
        self.renew(challenge).await
    }
}

impl McpEnterpriseTransportAuth {
    async fn renew(&self, challenge: Option<&McpAuthChallenge>) -> Result<bool, McpError> {
        self.provider.invalidate_credentials("tokens").await?;
        match self
            .provider
            .authorize(
                &self.client,
                self.on_log.as_ref(),
                challenge.and_then(|c| c.resource_metadata.as_deref()),
                challenge.and_then(|c| c.scope.as_deref()),
            )
            .await
        {
            Ok(()) => Ok(true),
            Err(McpError::Enterprise(e)) if e.hop == "discovery" => Ok(false),
            Err(e) => Err(e),
        }
    }
}
