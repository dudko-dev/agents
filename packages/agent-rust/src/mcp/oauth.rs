//! OAuth 2.1 for remote MCP servers (the cores' `mcp/oauth.ts` and the part of the MCP SDK's
//! `auth()` it leans on): the protected resource's metadata (RFC 9728) and its authorization
//! server's (RFC 8414, OpenID discovery as the fallback), the client registered by a client ID
//! metadata document (CIMD) or dynamically (DCR, RFC 7591) - `registration: auto | cimd | dcr` -,
//! the authorization-code flow with PKCE (S256), the `state` check, the `iss` check on the way
//! back (RFC 9207), the resource indicator (RFC 8707), and refresh-token rotation.
//!
//! Where things are kept is the host's: an [`McpOAuthStorage`]. Every key is bound to the
//! server's origin, path and query ([`mcp_oauth_namespace`]), so a token of one server is never
//! sent to another. Nothing navigates by itself: the authorization URL is handed to the
//! provider's `on_redirect` and kept as [`McpOAuthProvider::authorization_url`]; the host opens
//! it and calls [`finish_mcp_oauth`] with what came back.
//!
//! The stored tokens and the registered client name the authorization server that issued them
//! (`issuer`, stamped where the MCP SDK stamps it): one issued by another server is not used.
//! A record saved without the stamp is bound to the authorization server of the discovery
//! stored with it, or - with none stored - to the one resolved at its first use.
//!
//! Renewals of one store and server take turns in this process: the tokens are read again inside
//! the turn, and one that is no longer the expired or refused one is used as it is. A turn is
//! given up after 30 s, and none is held while a person signs in. Several processes on one store
//! take no turns with each other: a refused grant is forgotten only while it is the stored one.

use crate::mcp::transport::{McpAuthChallenge, McpError, McpTransportAuth, mcp_http_client};
use async_trait::async_trait;
use base64::Engine;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex, Weak};
use std::time::Duration;
use tokio::sync::OwnedMutexGuard;
use tokio::time::Instant;
use url::Url;

type Json = Map<String, Value>;

/// Where an OAuth provider keeps its tokens, registration, PKCE verifier, state and discovery.
#[async_trait]
pub trait McpOAuthStorage: Send + Sync {
    async fn get(&self, key: &str) -> Result<Option<String>, McpError>;
    async fn set(&self, key: &str, value: &str) -> Result<(), McpError>;
    async fn delete(&self, key: &str) -> Result<(), McpError>;

    /// Where the records are kept, when another store can keep them in the same place (a file):
    /// renewals of stores that answer the same take turns. `None`, the default: this one alone.
    fn location(&self) -> Option<String> {
        None
    }
}

/// Non-persistent storage: everything dies with the object.
#[derive(Default)]
pub struct MemoryOAuthStorage {
    map: Mutex<HashMap<String, String>>,
}

impl MemoryOAuthStorage {
    pub fn new() -> Self {
        Self::default()
    }

    /// The keys held now (for a test, or a host's "what is stored").
    pub fn keys(&self) -> Vec<String> {
        let mut keys: Vec<String> = self.map.lock().unwrap().keys().cloned().collect();
        keys.sort();
        keys
    }

    /// A value as it is stored.
    pub fn peek(&self, key: &str) -> Option<String> {
        self.map.lock().unwrap().get(key).cloned()
    }
}

#[async_trait]
impl McpOAuthStorage for MemoryOAuthStorage {
    async fn get(&self, key: &str) -> Result<Option<String>, McpError> {
        Ok(self.map.lock().unwrap().get(key).cloned())
    }
    async fn set(&self, key: &str, value: &str) -> Result<(), McpError> {
        self.map
            .lock()
            .unwrap()
            .insert(key.to_string(), value.to_string());
        Ok(())
    }
    async fn delete(&self, key: &str) -> Result<(), McpError> {
        self.map.lock().unwrap().remove(key);
        Ok(())
    }
}

/// How the client is registered: `auto` (CIMD when the authorization server supports it and a
/// `client_metadata_url` is set, DCR otherwise), `cimd` only, or `dcr` only.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum McpOAuthRegistration {
    #[default]
    Auto,
    Cimd,
    Dcr,
}

pub(crate) fn is_loopback(u: &Url) -> bool {
    matches!(u.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
}

/// OAuth over plaintext hands the bearer token to anyone on the path: only https, or a loopback
/// host. Parsed, not pattern-matched (`http://localhost.attacker.example/` is another host).
pub fn assert_secure_oauth_url(url: &str, label: &str) -> Result<Url, McpError> {
    let parsed = Url::parse(url)
        .ok()
        .filter(|u| u.host_str().is_some_and(|h| !h.is_empty()))
        .ok_or_else(|| McpError::Config(format!("{label}: \"{url}\" is not a valid URL")))?;
    if parsed.scheme() == "https" || (parsed.scheme() == "http" && is_loopback(&parsed)) {
        return Ok(parsed);
    }
    Err(McpError::Config(format!(
        "{label}: MCP OAuth requires https (or a loopback host) - refusing to send tokens to \"{url}\""
    )))
}

fn assert_client_metadata_url(url: &str) -> Result<(), McpError> {
    match Url::parse(url) {
        Ok(u) if u.scheme() == "https" && !u.path().is_empty() && u.path() != "/" => Ok(()),
        _ => Err(McpError::Config(format!(
            "MCP OAuth: clientMetadataUrl requires https and a non-root path - refusing \"{url}\""
        ))),
    }
}

/// The storage namespace of a server under `prefix`: its origin, path (no trailing slash) and
/// query - two servers on one host never share a registration or a token.
pub(crate) fn namespace_for(prefix: &str, server: &Url) -> String {
    let path = server.path().trim_end_matches('/');
    format!(
        "{prefix}:{}{path}{}",
        server.origin().ascii_serialization(),
        server.query().map(|q| format!("?{q}")).unwrap_or_default()
    )
}

/// The storage namespace of a server's OAuth records.
pub fn mcp_oauth_namespace(server_url: &str) -> Result<String, McpError> {
    let u = Url::parse(server_url)
        .map_err(|_| McpError::Config(format!("\"{server_url}\" is not a valid URL")))?;
    Ok(namespace_for("mcp-oauth", &u))
}

fn application_type_for(redirect_url: &str) -> &'static str {
    match Url::parse(redirect_url) {
        Ok(u) if u.scheme() == "https" && !is_loopback(&u) => "web",
        _ => "native",
    }
}

const KIND_KEY: &str = "x-agent-registration";

/// 32 random bytes as hex (two v4 UUIDs: 244 random bits).
pub(crate) fn random_token() -> String {
    format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}

pub(crate) fn base64_url(bytes: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

/// The PKCE challenge of a verifier (S256).
pub fn pkce_challenge(verifier: &str) -> String {
    base64_url(&Sha256::digest(verifier.as_bytes()))
}

/// RFC 9207: is the `iss` of an authorization response the authorization server this flow was
/// started with? An error when it is not; the code is then never exchanged.
pub fn check_authorization_response_issuer(
    iss: Option<&str>,
    discovery_state: Option<&Json>,
    client_issuer: Option<&str>,
) -> Result<(), McpError> {
    let meta = discovery_state
        .and_then(|d| d.get("authorizationServerMetadata"))
        .and_then(Value::as_object);
    let expected: Option<String> = match discovery_state {
        Some(d) => meta
            .and_then(|m| m.get("issuer"))
            .and_then(Value::as_str)
            .or_else(|| d.get("authorizationServerUrl").and_then(Value::as_str))
            .map(str::to_string),
        None => client_issuer.map(str::to_string),
    };
    let Some(iss) = iss else {
        if meta.and_then(|m| m.get("authorization_response_iss_parameter_supported"))
            == Some(&Value::Bool(true))
        {
            return Err(McpError::Auth(
                "Authorization response carried no \"iss\", which this authorization server says it always sends; refusing to exchange the code (possible mix-up attack)".into(),
            ));
        }
        return Ok(());
    };
    if let Some(expected) = expected
        && iss != expected
    {
        return Err(McpError::Auth(format!(
            "Authorization response came from issuer \"{iss}\", expected \"{expected}\"; refusing to exchange the code (possible mix-up attack)"
        )));
    }
    Ok(())
}

/// Called when the person must visit the authorization server.
pub type McpOAuthRedirect = Arc<dyn Fn(&Url) + Send + Sync>;

/// What an [`McpOAuthProvider`] is made of.
#[derive(Clone)]
pub struct McpOAuthProviderOptions {
    /// The MCP endpoint this provider authorizes against.
    pub server_url: String,
    /// Where the authorization server sends the person back.
    pub redirect_url: String,
    pub storage: Option<Arc<dyn McpOAuthStorage>>,
    pub client_name: String,
    pub scope: Option<String>,
    /// Over the client metadata this provider registers with.
    pub client_metadata: Option<Json>,
    /// The client ID metadata document (CIMD): https, a non-root path.
    pub client_metadata_url: Option<String>,
    pub registration: McpOAuthRegistration,
    pub expiry_skew_seconds: u64,
    pub on_redirect: Option<McpOAuthRedirect>,
    /// The clock, in ms (a test's).
    pub now: Option<Arc<dyn Fn() -> u64 + Send + Sync>>,
}

impl McpOAuthProviderOptions {
    pub fn new(server_url: &str, redirect_url: &str) -> Self {
        McpOAuthProviderOptions {
            server_url: server_url.to_string(),
            redirect_url: redirect_url.to_string(),
            storage: None,
            client_name: "agent-rust".into(),
            scope: None,
            client_metadata: None,
            client_metadata_url: None,
            registration: McpOAuthRegistration::Auto,
            expiry_skew_seconds: 30,
            on_redirect: None,
            now: None,
        }
    }
}

/// The stored records of one server: what a refresh, which may outlive the request that asked
/// for it, needs of its provider.
#[derive(Clone)]
struct Records {
    storage: Arc<dyn McpOAuthStorage>,
    ns: String,
    now: Arc<dyn Fn() -> u64 + Send + Sync>,
}

impl Records {
    fn key(&self, suffix: &str) -> String {
        format!("{}:{suffix}", self.ns)
    }

    async fn read_json(&self, suffix: &str) -> Option<Json> {
        // A value that cannot be read is no value: the flow authorizes again instead of failing
        // forever.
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

    async fn write_json(&self, suffix: &str, record: Json) -> Result<(), McpError> {
        self.storage
            .set(&self.key(suffix), &Value::Object(record).to_string())
            .await
    }

    async fn delete(&self, suffix: &str) -> Result<(), McpError> {
        self.storage.delete(&self.key(suffix)).await
    }

    async fn tokens(&self) -> Option<Json> {
        self.read_json("tokens")
            .await
            .and_then(|s| s.get("tokens").and_then(Value::as_object).cloned())
    }

    async fn save_tokens(&self, tokens: &Json) -> Result<(), McpError> {
        let mut record = Json::new();
        record.insert("tokens".into(), Value::Object(tokens.clone()));
        if let Some(expires_in) = tokens.get("expires_in").and_then(Value::as_f64) {
            let at = (self.now)() as f64 + (expires_in * 1000.0).round();
            record.insert("expiresAt".into(), json!(at.max(0.0) as u64));
        }
        self.write_json("tokens", record).await
    }
}

/// One silent renewal at a time of what one store keeps for one server: a rotating refresh token
/// is spent once.
type Turn = Arc<tokio::sync::Mutex<()>>;

/// The longest a renewal holds its turn.
const TURN_LIMIT: Duration = Duration::from_secs(30);

/// The turn of the server `ns` in `storage`, the same one for every provider of this process.
fn turn_of(storage: &Arc<dyn McpOAuthStorage>, ns: &str) -> Turn {
    static TURNS: Mutex<BTreeMap<(String, String), Weak<tokio::sync::Mutex<()>>>> =
        Mutex::new(BTreeMap::new());
    // An address names one store as long as a turn of it lives: whoever holds one holds it.
    let store = storage
        .location()
        .unwrap_or_else(|| format!("{:x}", Arc::as_ptr(storage).cast::<()>() as usize));
    let mut turns = TURNS.lock().unwrap_or_else(|e| e.into_inner());
    turns.retain(|_, turn| turn.strong_count() > 0);
    let slot = turns.entry((store, ns.to_string())).or_default();
    slot.upgrade().unwrap_or_else(|| {
        let turn = Turn::default();
        *slot = Arc::downgrade(&turn);
        turn
    })
}

fn too_slow() -> McpError {
    McpError::Other(format!(
        "MCP OAuth: the token refresh did not finish in {} ms",
        TURN_LIMIT.as_millis()
    ))
}

/// A request of the turn's flow, given up on at `until`.
async fn before<T>(
    until: Instant,
    work: impl Future<Output = Result<T, McpError>>,
) -> Result<T, McpError> {
    tokio::time::timeout_at(until, work)
        .await
        .unwrap_or_else(|_| Err(too_slow()))
}

/// A token request in the turn, on a task of its own: a server that rotates has spent the grant
/// once it answers, so the answer is stored even when the caller is gone. Past `until` the turn
/// is given up and the caller told, and the request goes on.
async fn in_turn<T: Send + 'static>(
    turn: OwnedMutexGuard<()>,
    until: Instant,
    work: impl Future<Output = T> + Send + 'static,
) -> Result<(T, OwnedMutexGuard<()>), McpError> {
    let task = tokio::spawn(async move {
        let mut work = Box::pin(work);
        match tokio::time::timeout_at(until, &mut work).await {
            Ok(done) => Some((done, turn)),
            Err(_) => {
                drop(turn);
                work.await;
                None
            }
        }
    });
    match tokio::time::timeout_at(until, task).await {
        Ok(Ok(Some(done))) => Ok(done),
        Ok(Ok(None)) | Err(_) => Err(too_slow()),
        Ok(Err(_)) => Err(McpError::Other(
            "MCP OAuth: the token refresh failed".into(),
        )),
    }
}

/// Two issuer identifiers: equal as written, or differing by one trailing slash (the MCP SDK's
/// `issuersMatch`).
fn issuers_match(a: &str, b: &str) -> bool {
    a == b || a.strip_suffix('/') == Some(b) || b.strip_suffix('/') == Some(a)
}

/// Was this stored record issued by `issuer`? One without a stamp is taken as its own.
fn issued_by(record: &Json, issuer: &str) -> bool {
    record
        .get("issuer")
        .and_then(Value::as_str)
        .is_none_or(|stamp| issuers_match(stamp, issuer))
}

/// The authorization server a discovery record is of: its metadata's `issuer`, else the URL it
/// was discovered at (a server without metadata).
fn issuer_of(discovery: &Json) -> Option<String> {
    discovery
        .get("authorizationServerMetadata")
        .and_then(|m| m.get("issuer"))
        .and_then(Value::as_str)
        .or_else(|| {
            discovery
                .get("authorizationServerUrl")
                .and_then(Value::as_str)
        })
        .map(str::to_string)
}

/// RFC 8414 section 3.3: metadata must name the authorization server it was asked of as its
/// `issuer` (with the MCP SDK's one tolerance, a trailing slash on what was asked).
fn check_metadata_issuer(meta: &Json, asked: &str) -> Result<(), McpError> {
    let named = meta.get("issuer").and_then(Value::as_str);
    if named.is_some_and(|n| n == asked || asked.strip_suffix('/') == Some(n)) {
        return Ok(());
    }
    let names = match named {
        Some(n) => format!("names another issuer (\"{n}\")"),
        None => "names no issuer".into(),
    };
    Err(McpError::Auth(format!(
        "The authorization server metadata read for \"{asked}\" {names}; refusing to authorize (RFC 8414 section 3.3)"
    )))
}

fn refresh_token_of(tokens: Option<Json>) -> Option<String> {
    tokens?
        .get("refresh_token")
        .and_then(Value::as_str)
        .filter(|r| !r.is_empty())
        .map(str::to_string)
}

/// The OAuth client of one MCP server: what it keeps and how the person is sent to sign in.
pub struct McpOAuthProvider {
    server_url: String,
    server: Url,
    redirect_url: String,
    storage: Arc<dyn McpOAuthStorage>,
    ns: String,
    skew_ms: u64,
    now: Arc<dyn Fn() -> u64 + Send + Sync>,
    client_metadata_url: Option<String>,
    registration: McpOAuthRegistration,
    client_metadata: Json,
    on_redirect: Option<McpOAuthRedirect>,
    authorization_url: Mutex<Option<Url>>,
    redirect_port: Mutex<Option<u16>>,
    settled: tokio::sync::Mutex<bool>,
    /// Shared with every provider of this store and server ([`turn_of`]): a renewal, a code
    /// exchange and a sign-out take it. Never held while a person signs in.
    turn: Turn,
}

impl std::fmt::Debug for McpOAuthProvider {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("McpOAuthProvider")
            .field("server_url", &self.server_url)
            .finish_non_exhaustive()
    }
}

struct StoredClient {
    info: Json,
    kind: &'static str,
}

impl McpOAuthProvider {
    pub fn new(opts: McpOAuthProviderOptions) -> Result<Self, McpError> {
        let server = assert_secure_oauth_url(&opts.server_url, "MCP server")?;
        if let Some(u) = &opts.client_metadata_url {
            assert_client_metadata_url(u)?;
        }
        if opts.registration == McpOAuthRegistration::Cimd && opts.client_metadata_url.is_none() {
            return Err(McpError::Config(
                "MCP OAuth: registration 'cimd' needs a clientMetadataUrl - the client ID metadata document to sign in with".into(),
            ));
        }
        let mut meta = Json::new();
        meta.insert("client_name".into(), json!(opts.client_name));
        meta.insert("redirect_uris".into(), json!([opts.redirect_url]));
        meta.insert(
            "grant_types".into(),
            json!(["authorization_code", "refresh_token"]),
        );
        meta.insert("response_types".into(), json!(["code"]));
        // A public client: an app cannot hold a client_secret. PKCE protects the exchange.
        meta.insert("token_endpoint_auth_method".into(), json!("none"));
        meta.insert(
            "application_type".into(),
            json!(application_type_for(&opts.redirect_url)),
        );
        if let Some(scope) = &opts.scope {
            meta.insert("scope".into(), json!(scope));
        }
        for (k, v) in opts.client_metadata.unwrap_or_default() {
            meta.insert(k, v);
        }
        let ns = namespace_for("mcp-oauth", &server);
        let storage = opts
            .storage
            .unwrap_or_else(|| Arc::new(MemoryOAuthStorage::new()));
        Ok(McpOAuthProvider {
            turn: turn_of(&storage, &ns),
            ns,
            server,
            server_url: opts.server_url,
            redirect_url: opts.redirect_url,
            storage,
            skew_ms: opts.expiry_skew_seconds * 1000,
            now: opts.now.unwrap_or_else(|| Arc::new(crate::util::now_ms)),
            client_metadata_url: opts.client_metadata_url,
            registration: opts.registration,
            client_metadata: meta,
            on_redirect: opts.on_redirect,
            authorization_url: Mutex::new(None),
            redirect_port: Mutex::new(None),
            settled: tokio::sync::Mutex::new(false),
        })
    }

    pub fn server_url(&self) -> &str {
        &self.server_url
    }

    pub fn redirect_url(&self) -> &str {
        &self.redirect_url
    }

    pub fn registration(&self) -> McpOAuthRegistration {
        self.registration
    }

    pub fn client_metadata(&self) -> &Json {
        &self.client_metadata
    }

    /// Set when an authorization redirect was asked for; the host opens it.
    pub fn authorization_url(&self) -> Option<Url> {
        self.authorization_url.lock().unwrap().clone()
    }

    /// The port of a LOOPBACK redirect for the flow under way (RFC 8252 section 7.3). What is
    /// registered stays without it; the authorization request and the code exchange carry
    /// [`Self::redirect_uri`]. Only for an http loopback redirect URL.
    pub fn set_redirect_port(&self, port: Option<u16>) {
        *self.redirect_port.lock().unwrap() = port;
    }

    /// The `redirect_uri` of the authorization request and of the code exchange.
    pub fn redirect_uri(&self) -> Result<String, McpError> {
        let Some(port) = *self.redirect_port.lock().unwrap() else {
            return Ok(self.redirect_url.clone());
        };
        let refused =
            || McpError::Auth("redirectPort is for an http loopback redirectUrl only".into());
        let mut u = Url::parse(&self.redirect_url).map_err(|_| refused())?;
        if u.scheme() != "http" || !is_loopback(&u) || port < 1 {
            return Err(refused());
        }
        u.set_port(Some(port)).map_err(|_| refused())?;
        Ok(u.to_string())
    }

    /// The client ID metadata document (CIMD) - never with `registration: dcr`.
    pub fn client_metadata_url(&self) -> Option<&str> {
        if self.registration == McpOAuthRegistration::Dcr {
            None
        } else {
            self.client_metadata_url.as_deref()
        }
    }

    fn records(&self) -> Records {
        Records {
            storage: self.storage.clone(),
            ns: self.ns.clone(),
            now: self.now.clone(),
        }
    }

    fn key(&self, suffix: &str) -> String {
        format!("{}:{suffix}", self.ns)
    }

    async fn read_json(&self, suffix: &str) -> Option<Json> {
        self.records().read_json(suffix).await
    }

    /// Stamp `issuer` on the records saved without one: they are that authorization server's.
    async fn bind_unstamped(&self, issuer: &str) -> Result<(), McpError> {
        let records = self.records();
        if let Some(mut record) = records.read_json("tokens").await
            && let Some(tokens) = record.get_mut("tokens").and_then(Value::as_object_mut)
            && !tokens.get("issuer").is_some_and(Value::is_string)
        {
            tokens.insert("issuer".into(), json!(issuer));
            records.write_json("tokens", record).await?;
        }
        if let Some(mut record) = records.read_json("client").await
            && !record.get("issuer").is_some_and(Value::is_string)
        {
            record.insert("issuer".into(), json!(issuer));
            records.write_json("client", record).await?;
        }
        Ok(())
    }

    /// A new `state`, kept for the way back.
    pub async fn state(&self) -> Result<String, McpError> {
        let value = random_token();
        self.storage.set(&self.key("state"), &value).await?;
        Ok(value)
    }

    /// The `state` check of the way back. Single-use: dropped whether or not it matched.
    pub async fn verify_state(&self, returned: Option<&str>) -> Result<bool, McpError> {
        let expected = self.storage.get(&self.key("state")).await?;
        self.storage.delete(&self.key("state")).await?;
        Ok(matches!((expected, returned), (Some(e), Some(r)) if e == r))
    }

    fn kind_of(&self, client_id: Option<&Value>) -> &'static str {
        match (&self.client_metadata_url, client_id.and_then(Value::as_str)) {
            (Some(url), Some(id)) if url == id => "cimd",
            _ => "dcr",
        }
    }

    async fn read_client(&self) -> Option<StoredClient> {
        let mut info = self.read_json("client").await?;
        let kind = match info.shift_remove(KIND_KEY).as_ref().and_then(Value::as_str) {
            Some("cimd") => "cimd",
            Some("dcr") => "dcr",
            _ => self.kind_of(info.get("client_id")),
        };
        Some(StoredClient { info, kind })
    }

    fn fits(&self, client: &StoredClient) -> bool {
        match self.registration {
            McpOAuthRegistration::Cimd => {
                client.kind == "cimd"
                    && client.info.get("client_id").and_then(Value::as_str)
                        == self.client_metadata_url.as_deref()
            }
            McpOAuthRegistration::Dcr => client.kind == "dcr",
            McpOAuthRegistration::Auto => true,
        }
    }

    async fn forget_client(&self) -> Result<(), McpError> {
        self.storage.delete(&self.key("client")).await?;
        self.storage.delete(&self.key("tokens")).await
    }

    /// Under `cimd` / `dcr`: a stored client of the other kind is forgotten with its tokens,
    /// once.
    async fn settle(&self) -> Result<(), McpError> {
        if self.registration == McpOAuthRegistration::Auto {
            return Ok(());
        }
        let mut settled = self.settled.lock().await;
        if !*settled {
            if let Some(client) = self.read_client().await
                && !self.fits(&client)
            {
                self.forget_client().await?;
            }
            *settled = true;
        }
        Ok(())
    }

    async fn assert_cimd_supported(&self) -> Result<(), McpError> {
        let discovery = self.discovery_state().await;
        let meta = discovery
            .as_ref()
            .and_then(|d| d.get("authorizationServerMetadata"))
            .and_then(Value::as_object);
        if meta.and_then(|m| m.get("client_id_metadata_document_supported"))
            == Some(&Value::Bool(true))
        {
            return Ok(());
        }
        let _ = self.storage.delete(&self.key("discovery")).await;
        let server = meta
            .and_then(|m| m.get("issuer"))
            .and_then(Value::as_str)
            .or_else(|| {
                discovery
                    .as_ref()
                    .and_then(|d| d.get("authorizationServerUrl"))
                    .and_then(Value::as_str)
            });
        let url = &self.server_url;
        Err(McpError::Auth(match server {
            Some(server) => format!(
                "MCP OAuth: the authorization server {server} of {url} does not support client ID metadata documents (CIMD), which this connection requires (registration: 'cimd') - nothing was sent to its registration endpoint"
            ),
            None => format!(
                "MCP OAuth: no record of the authorization server of {url}, so its support for client ID metadata documents (CIMD), which this connection requires (registration: 'cimd'), cannot be confirmed - nothing was registered"
            ),
        }))
    }

    /// The client to sign in as, or `None` to register one.
    pub async fn client_information(&self) -> Result<Option<Json>, McpError> {
        self.client_for(None).await
    }

    /// [`Self::client_information`], and with an `issuer`: a client another authorization server
    /// issued is not there.
    async fn client_for(&self, issuer: Option<&str>) -> Result<Option<Json>, McpError> {
        self.settle().await?;
        match self.read_client().await {
            Some(client) if self.fits(&client) => {
                if issuer.is_none_or(|i| issued_by(&client.info, i)) {
                    return Ok(Some(client.info));
                }
            }
            Some(_) => self.forget_client().await?,
            None => {}
        }
        if self.registration == McpOAuthRegistration::Cimd {
            self.assert_cimd_supported().await?;
        }
        Ok(None)
    }

    pub async fn save_client_information(&self, info: &Json) -> Result<(), McpError> {
        let mut record = info.clone();
        record.insert(KIND_KEY.into(), json!(self.kind_of(info.get("client_id"))));
        self.storage
            .set(&self.key("client"), &Value::Object(record).to_string())
            .await
    }

    /// How the stored client was registered: `cimd`, `dcr`, or `None`.
    pub async fn registration_kind(&self) -> Result<Option<&'static str>, McpError> {
        self.settle().await?;
        Ok(self
            .read_client()
            .await
            .filter(|c| self.fits(c))
            .map(|c| c.kind))
    }

    /// The stored tokens (`access_token`, ...), or `None`.
    pub async fn tokens(&self) -> Result<Option<Json>, McpError> {
        self.settle().await?;
        Ok(self.records().tokens().await)
    }

    async fn access_token(&self) -> Result<Option<String>, McpError> {
        Ok(self.tokens().await?.and_then(|t| {
            t.get("access_token")
                .and_then(Value::as_str)
                .map(str::to_string)
        }))
    }

    /// The stored tokens `issuer` issued, or `None`.
    async fn tokens_for(&self, issuer: &str) -> Result<Option<Json>, McpError> {
        Ok(self.tokens().await?.filter(|t| issued_by(t, issuer)))
    }

    pub async fn save_tokens(&self, tokens: &Json) -> Result<(), McpError> {
        self.records().save_tokens(tokens).await
    }

    pub async fn save_code_verifier(&self, verifier: &str) -> Result<(), McpError> {
        self.storage.set(&self.key("verifier"), verifier).await
    }

    pub async fn code_verifier(&self) -> Result<String, McpError> {
        match self.storage.get(&self.key("verifier")).await? {
            Some(v) if !v.is_empty() => Ok(v),
            _ => Err(McpError::Auth(
                "No PKCE code verifier stored: the authorization was started on another device or profile, or storage was cleared mid-flow".into(),
            )),
        }
    }

    pub async fn save_discovery_state(&self, state: &Json) -> Result<(), McpError> {
        self.storage
            .set(
                &self.key("discovery"),
                &Value::Object(state.clone()).to_string(),
            )
            .await
    }

    pub async fn discovery_state(&self) -> Option<Json> {
        self.read_json("discovery").await.filter(|s| {
            s.get("authorizationServerUrl")
                .is_some_and(Value::is_string)
        })
    }

    fn redirect_to_authorization(&self, url: Url) {
        *self.authorization_url.lock().unwrap() = Some(url.clone());
        if let Some(tell) = &self.on_redirect {
            tell(&url);
        }
    }

    /// Forget what the server rejected: `tokens`, `client`, `verifier`, `discovery`, or `all`.
    /// A refresh under way is waited for, so that it cannot store a token after this.
    pub async fn invalidate_credentials(&self, scope: &str) -> Result<(), McpError> {
        let _turn = self.turn.lock().await;
        let all = ["tokens", "client", "verifier", "state", "discovery"];
        let targets: &[&str] = if scope == "all" { &all } else { &[scope] };
        for t in targets {
            self.storage.delete(&self.key(t)).await?;
        }
        Ok(())
    }

    /// True when there is no access token, or it expires within the skew window.
    pub async fn is_access_token_expired(&self) -> Result<bool, McpError> {
        self.settle().await?;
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
            Some(at) => ((self.now)() + self.skew_ms) as f64 >= at,
            None => false,
        })
    }

    pub async fn is_authorized(&self) -> Result<bool, McpError> {
        Ok(self.tokens().await?.is_some())
    }

    /// Forget tokens, registration, verifier, state and discovery for this server.
    pub async fn reset(&self) -> Result<(), McpError> {
        *self.authorization_url.lock().unwrap() = None;
        self.invalidate_credentials("all").await
    }
}

/// What an authorization callback carried.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct McpOAuthCallback {
    pub code: Option<String>,
    pub state: Option<String>,
    pub iss: Option<String>,
    pub error: Option<String>,
    pub error_description: Option<String>,
}

/// The authorization-code parameters of a redirect URL (its query and, for a hash-routed page,
/// what follows `?` in its fragment), or `None` when it carries neither a code nor an error.
pub fn read_oauth_callback(href: &str) -> Option<McpOAuthCallback> {
    let url = Url::parse(href).ok()?;
    let mut params: HashMap<String, String> = HashMap::new();
    for (k, v) in url.query_pairs() {
        params.entry(k.into_owned()).or_insert(v.into_owned());
    }
    if let Some((_, q)) = url.fragment().and_then(|f| f.split_once('?')) {
        for (k, v) in url::form_urlencoded::parse(q.as_bytes()) {
            params.entry(k.into_owned()).or_insert(v.into_owned());
        }
    }
    let filled = |k: &str| params.get(k).filter(|v| !v.is_empty()).cloned();
    if filled("code").is_none() && filled("error").is_none() {
        return None;
    }
    Some(McpOAuthCallback {
        code: params.get("code").cloned(),
        state: params.get("state").cloned(),
        iss: params.get("iss").cloned(),
        error: params.get("error").cloned(),
        error_description: params.get("error_description").cloned(),
    })
}

/// The most one OAuth document or token answer may take, in bytes.
pub const MCP_OAUTH_MAX_RESPONSE_BYTES: usize = 1024 * 1024;

pub(crate) enum OAuthBody {
    None,
    Json(String),
    Form(Vec<(String, String)>),
}

pub(crate) struct OAuthAnswer {
    pub status: u16,
    pub json: Option<Json>,
}

/// One request of an OAuth flow: https (or loopback) only, no redirect followed (the client's),
/// the answer bounded, 30 s.
pub(crate) async fn fetch_json(
    client: &reqwest::Client,
    url: &str,
    headers: &[(&str, String)],
    body: OAuthBody,
) -> Result<OAuthAnswer, McpError> {
    // Every endpoint an OAuth flow talks to carries a code, a verifier or a token: https only.
    let target = assert_secure_oauth_url(url, "MCP OAuth")?;
    let mut req = match body {
        OAuthBody::None => client.get(target),
        OAuthBody::Json(text) => client
            .post(target)
            .header("content-type", "application/json")
            .body(text),
        OAuthBody::Form(fields) => client
            .post(target)
            .header("content-type", "application/x-www-form-urlencoded")
            .body(
                url::form_urlencoded::Serializer::new(String::new())
                    .extend_pairs(fields)
                    .finish(),
            ),
    }
    .header("accept", "application/json");
    for (k, v) in headers {
        req = req.header(*k, v);
    }
    let run = async {
        let res = req
            .send()
            .await
            .map_err(|e| McpError::Network(format!("Cannot connect: {}", e.without_url())))?;
        let status = res.status().as_u16();
        let text = crate::mcp::transport::read_bounded(res, MCP_OAUTH_MAX_RESPONSE_BYTES).await?;
        Ok(OAuthAnswer {
            status,
            json: serde_json::from_str::<Value>(&text)
                .ok()
                .and_then(|v| v.as_object().cloned()),
        })
    };
    tokio::time::timeout(Duration::from_millis(30_000), run)
        .await
        .unwrap_or_else(|_| Err(McpError::Timeout("The operation timed out.".into())))
}

/// The well-known URLs for `suffix` of `base`, path-aware first (RFC 8414 / RFC 9728).
pub(crate) fn well_known(base: &Url, suffix: &str) -> Vec<Url> {
    let path = base.path().strip_suffix('/').unwrap_or(base.path());
    let at = |p: String| {
        let mut u = base.clone();
        u.set_path(&p);
        u.set_query(None);
        u.set_fragment(None);
        u
    };
    let mut out = vec![];
    if !path.is_empty() {
        out.push(at(format!("/.well-known/{suffix}{path}")));
    }
    out.push(at(format!("/.well-known/{suffix}")));
    out
}

pub(crate) async fn discover_resource(
    client: &reqwest::Client,
    server: &Url,
    resource_metadata_url: Option<&str>,
) -> Result<Option<Json>, McpError> {
    let candidates: Vec<String> = match resource_metadata_url {
        Some(u) => vec![u.to_string()],
        None => well_known(server, "oauth-protected-resource")
            .iter()
            .map(Url::to_string)
            .collect(),
    };
    for u in candidates {
        let r = fetch_json(
            client,
            &u,
            &[("mcp-protocol-version", "2025-11-25".into())],
            OAuthBody::None,
        )
        .await?;
        if r.status == 200 && r.json.is_some() {
            return Ok(r.json);
        }
        if r.status >= 500 {
            return Err(McpError::OAuth {
                error: "server_error".into(),
                description: Some("resource metadata".into()),
                status: Some(r.status),
            });
        }
    }
    Ok(None)
}

/// The metadata of an authorization server and the URL it was read from.
pub(crate) async fn discover_authorization_server(
    client: &reqwest::Client,
    issuer: &str,
) -> Result<Option<(Json, Url)>, McpError> {
    let base = assert_secure_oauth_url(issuer, "MCP OAuth")?;
    let path = base
        .path()
        .strip_suffix('/')
        .unwrap_or(base.path())
        .to_string();
    let at = |p: String| {
        let mut u = base.clone();
        u.set_path(&p);
        u
    };
    let mut candidates = well_known(&base, "oauth-authorization-server");
    // For an issuer with a path the root document is another issuer's, unless it names this one.
    let root = (!path.is_empty())
        .then(|| candidates.last().cloned())
        .flatten();
    if path.is_empty() {
        candidates.push(at("/.well-known/openid-configuration".into()));
    } else {
        candidates.push(at(format!("/.well-known/openid-configuration{path}")));
        candidates.push(at(format!("{path}/.well-known/openid-configuration")));
    }
    for u in candidates {
        let r = fetch_json(client, u.as_str(), &[], OAuthBody::None).await?;
        if let (200, Some(json)) = (r.status, r.json) {
            let named = json.get("issuer").and_then(Value::as_str);
            if root.as_ref() == Some(&u) && !named.is_some_and(|n| issuers_match(n, issuer)) {
                continue;
            }
            return Ok(Some((json, u)));
        }
    }
    Ok(None)
}

/// The resource a token is asked for (RFC 8707): the protected resource's own `resource`, which
/// must be the server's URL or a parent of it on the same origin.
pub(crate) fn resource_of(
    server: &Url,
    resource_metadata: Option<&Json>,
) -> Result<Option<String>, McpError> {
    let Some(declared) = resource_metadata
        .and_then(|m| m.get("resource"))
        .and_then(Value::as_str)
    else {
        return Ok(None);
    };
    match Url::parse(declared) {
        Ok(r) if r.origin() == server.origin() && server.path().starts_with(r.path()) => {
            Ok(Some(declared.to_string()))
        }
        _ => Err(McpError::Auth(format!(
            "Protected resource {declared} does not match the MCP server {server}; refusing to authorize"
        ))),
    }
}

/// What [`mcp_auth`] answers.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum McpAuthResult {
    /// A usable token is in hand.
    Authorized,
    /// The person must visit [`McpOAuthProvider::authorization_url`].
    Redirect,
}

/// The arguments of [`mcp_auth`].
#[derive(Default, Clone)]
pub struct McpAuthOptions {
    pub authorization_code: Option<String>,
    pub resource_metadata_url: Option<String>,
    pub scope: Option<String>,
    /// Never start an authorization: a refresh that cannot be made answers `Redirect` without a
    /// URL.
    pub refresh_only: bool,
}

fn origin_of(url: &str) -> String {
    Url::parse(url)
        .map(|u| u.origin().ascii_serialization())
        .unwrap_or_default()
}

fn oauth_error(json: Option<&Json>, fallback: &str, status: u16) -> McpError {
    let text = |k: &str| json.and_then(|j| j.get(k)).and_then(Value::as_str);
    McpError::OAuth {
        error: text("error").unwrap_or(fallback).to_string(),
        description: text("error_description").map(str::to_string),
        status: Some(status),
    }
}

/// Where a token request goes and what it is for.
struct Grant {
    records: Records,
    client: reqwest::Client,
    endpoint: String,
    client_id: String,
    resource: Option<String>,
    issuer: String,
}

impl Grant {
    /// One request of the token endpoint; what it answers is stored under its issuer, with
    /// `previous` as the refresh token when it names none.
    async fn request(
        &self,
        mut form: Vec<(String, String)>,
        previous: Option<String>,
    ) -> Result<(), McpError> {
        form.push(("client_id".into(), self.client_id.clone()));
        if let Some(resource) = &self.resource {
            form.push(("resource".into(), resource.clone()));
        }
        let r = fetch_json(&self.client, &self.endpoint, &[], OAuthBody::Form(form)).await?;
        let mut tokens = match r.json {
            Some(j) if r.status == 200 && j.get("access_token").is_some_and(Value::is_string) => j,
            other => return Err(oauth_error(other.as_ref(), "invalid_response", r.status)),
        };
        // A server that does not rotate keeps the refresh token it gave.
        if tokens.get("refresh_token").is_none_or(Value::is_null)
            && let Some(previous) = previous
        {
            tokens.insert("refresh_token".into(), json!(previous));
        }
        tokens.insert("issuer".into(), json!(self.issuer));
        self.records.save_tokens(&tokens).await
    }

    /// Refresh with `sent`. `true`: a usable token is stored. A grant or a client the server
    /// refuses is forgotten - unless the stored refresh token is no longer the one sent: then
    /// somebody else (another process on the same store) renewed it, and theirs stays.
    async fn refresh(&self, sent: String) -> Result<bool, McpError> {
        let form = vec![
            ("grant_type".into(), "refresh_token".into()),
            ("refresh_token".into(), sent.clone()),
        ];
        let error = match self.request(form, Some(sent.clone())).await {
            Ok(()) => return Ok(true),
            Err(McpError::OAuth { error, .. }) => error,
            Err(_) => return Ok(false),
        };
        let client_refused = matches!(error.as_str(), "invalid_client" | "unauthorized_client");
        if !client_refused && error != "invalid_grant" {
            return Ok(false);
        }
        if let Some(stored) = self.records.tokens().await
            && stored.get("refresh_token").and_then(Value::as_str) != Some(&sent)
        {
            return Ok(issued_by(&stored, &self.issuer)
                && stored.get("access_token").is_some_and(Value::is_string));
        }
        if client_refused {
            self.records.delete("client").await?;
        }
        self.records.delete("tokens").await?;
        Ok(false)
    }
}

/// The SDK's `auth()`: discovery, the client, then the code exchange, a refresh, or a new
/// authorization.
pub async fn mcp_auth(
    provider: &McpOAuthProvider,
    client: &reqwest::Client,
    opts: McpAuthOptions,
) -> Result<McpAuthResult, McpError> {
    let stale = provider.access_token().await?;
    mcp_auth_after(provider, client, opts, stale.as_deref()).await
}

/// [`mcp_auth`] for a caller that found the access token `stale` expired or refused (`None`: it
/// had none). Read again in the turn: another one was renewed meanwhile, and is used.
pub(crate) async fn mcp_auth_after(
    provider: &McpOAuthProvider,
    client: &reqwest::Client,
    opts: McpAuthOptions,
    stale: Option<&str>,
) -> Result<McpAuthResult, McpError> {
    let turn = provider.turn.clone().lock_owned().await;
    if opts.authorization_code.is_none()
        && (provider.access_token().await?).is_some_and(|now| Some(now.as_str()) != stale)
    {
        return Ok(McpAuthResult::Authorized);
    }
    auth_in_turn(provider, client, opts, turn, Instant::now() + TURN_LIMIT).await
}

/// The SDK's `auth()` with the turn taken, to be given up at `until`.
async fn auth_in_turn(
    provider: &McpOAuthProvider,
    client: &reqwest::Client,
    opts: McpAuthOptions,
    mut turn: OwnedMutexGuard<()>,
    until: Instant,
) -> Result<McpAuthResult, McpError> {
    let code = opts.authorization_code.as_deref();
    // Discovery: what was found before is reused (and must be, for a code).
    let mut discovery = provider.discovery_state().await;
    // Records saved without their issuer are of the discovery stored with them: bound to it
    // before a new one can take its place.
    if let Some(issuer) = discovery.as_ref().and_then(issuer_of) {
        provider.bind_unstamped(&issuer).await?;
    }
    if discovery.is_none() || (opts.resource_metadata_url.is_some() && code.is_none()) {
        if code.is_some() {
            return Err(McpError::Auth(
                "Authorization cannot be completed: the record of which authorization server it was started with is not in the store; start the authorization again".into(),
            ));
        }
        let asked = opts.resource_metadata_url.as_deref();
        let prm = before(until, discover_resource(client, &provider.server, asked)).await?;
        let listed = prm
            .as_ref()
            .and_then(|p| p.get("authorization_servers"))
            .and_then(Value::as_array)
            .and_then(|a| a.first())
            .and_then(Value::as_str)
            .map(str::to_string);
        let as_url = listed
            .clone()
            .unwrap_or_else(|| provider.server.origin().ascii_serialization());
        assert_secure_oauth_url(&as_url, "MCP OAuth")?;
        let as_meta = before(until, discover_authorization_server(client, &as_url)).await?;
        if let Some((meta, _)) = &as_meta {
            // With nothing listed the SDK asks the origin as a URL, with its slash.
            check_metadata_issuer(meta, &listed.unwrap_or_else(|| format!("{as_url}/")))?;
        }
        let mut found = Json::new();
        found.insert("authorizationServerUrl".into(), json!(as_url));
        if let Some(prm) = prm {
            found.insert("resourceMetadata".into(), Value::Object(prm));
        }
        if let Some((meta, _)) = as_meta {
            found.insert("authorizationServerMetadata".into(), Value::Object(meta));
        }
        provider.save_discovery_state(&found).await?;
        discovery = Some(found);
    }
    let discovery = discovery.unwrap_or_default();
    let issuer = issuer_of(&discovery).unwrap_or_default();
    // With no discovery stored before, this is the records' first use.
    provider.bind_unstamped(&issuer).await?;
    let as_url = discovery
        .get("authorizationServerUrl")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let as_meta = discovery
        .get("authorizationServerMetadata")
        .and_then(Value::as_object);
    let prm = discovery.get("resourceMetadata").and_then(Value::as_object);
    let resource = resource_of(&provider.server, prm)?;
    let endpoint = |key: &str, fallback: &str| {
        as_meta
            .and_then(|m| m.get(key))
            .and_then(Value::as_str)
            .map(str::to_string)
            .unwrap_or_else(|| format!("{}{fallback}", origin_of(&as_url)))
    };
    let token_endpoint = endpoint("token_endpoint", "/token");

    // The client.
    let info = match provider.client_for(Some(&issuer)).await? {
        Some(info) => info,
        None => {
            if code.is_some() {
                return Err(McpError::Auth(
                    "Existing OAuth client information is required when exchanging an authorization code".into(),
                ));
            }
            if opts.refresh_only {
                return Ok(McpAuthResult::Redirect);
            }
            let cimd_supported = as_meta
                .and_then(|m| m.get("client_id_metadata_document_supported"))
                == Some(&Value::Bool(true));
            let info = match provider.client_metadata_url() {
                Some(cimd) if cimd_supported => {
                    let mut info = Json::new();
                    info.insert("client_id".into(), json!(cimd));
                    info
                }
                _ => {
                    let Some(reg) = as_meta
                        .and_then(|m| m.get("registration_endpoint"))
                        .and_then(Value::as_str)
                    else {
                        return Err(McpError::Auth(format!(
                            "The authorization server of {} does not support dynamic client registration",
                            provider.server_url
                        )));
                    };
                    let asked = Value::Object(provider.client_metadata.clone()).to_string();
                    let body = OAuthBody::Json(asked);
                    let r = before(until, fetch_json(client, reg, &[], body)).await?;
                    match r.json {
                        Some(j)
                            if (200..300).contains(&r.status)
                                && j.get("client_id").is_some_and(Value::is_string) =>
                        {
                            j
                        }
                        other => {
                            return Err(oauth_error(
                                other.as_ref(),
                                "registration_failed",
                                r.status,
                            ));
                        }
                    }
                }
            };
            let mut info = info;
            info.insert("issuer".into(), json!(issuer));
            provider.save_client_information(&info).await?;
            info
        }
    };
    let client_id = info
        .get("client_id")
        .map(crate::util::value_text)
        .unwrap_or_default();

    let grant = Grant {
        records: provider.records(),
        client: client.clone(),
        endpoint: token_endpoint,
        client_id: client_id.clone(),
        resource: resource.clone(),
        issuer: issuer.clone(),
    };

    if let Some(code) = code {
        let previous = refresh_token_of(provider.tokens_for(&issuer).await?);
        let form = vec![
            ("grant_type".into(), "authorization_code".into()),
            ("code".into(), code.to_string()),
            ("code_verifier".into(), provider.code_verifier().await?),
            ("redirect_uri".into(), provider.redirect_uri()?),
        ];
        let exchange = async move { grant.request(form, previous).await };
        in_turn(turn, until, exchange).await?.0?;
        return Ok(McpAuthResult::Authorized);
    }

    if let Some(refresh) = refresh_token_of(provider.tokens_for(&issuer).await?) {
        let renewal = async move { grant.refresh(refresh).await };
        let (renewed, held) = in_turn(turn, until, renewal).await?;
        turn = held;
        if renewed? {
            return Ok(McpAuthResult::Authorized);
        }
    }
    if opts.refresh_only {
        return Ok(McpAuthResult::Redirect);
    }
    // The registration may have been dropped by a refused refresh: the next call registers anew.
    if provider.client_for(Some(&issuer)).await?.is_none() {
        return Box::pin(auth_in_turn(provider, client, opts, turn, until)).await;
    }

    // A new authorization: PKCE, state, and the URL the person visits.
    let verifier = base64_url(
        &[
            *uuid::Uuid::new_v4().as_bytes(),
            *uuid::Uuid::new_v4().as_bytes(),
        ]
        .concat(),
    );
    let challenge = pkce_challenge(&verifier);
    provider.save_code_verifier(&verifier).await?;
    let state = provider.state().await?;
    let wanted = opts
        .scope
        .clone()
        .or_else(|| {
            prm.and_then(|p| p.get("scopes_supported"))
                .and_then(Value::as_array)
                .filter(|a| !a.is_empty())
                .map(|a| {
                    a.iter()
                        .map(crate::util::value_text)
                        .collect::<Vec<_>>()
                        .join(" ")
                })
        })
        .or_else(|| {
            provider
                .client_metadata
                .get("scope")
                .and_then(Value::as_str)
                .map(str::to_string)
        });
    let mut url = assert_secure_oauth_url(
        &endpoint("authorization_endpoint", "/authorize"),
        "MCP OAuth",
    )?;
    {
        let mut q = url.query_pairs_mut();
        q.append_pair("response_type", "code")
            .append_pair("client_id", &client_id)
            .append_pair("code_challenge", &challenge)
            .append_pair("code_challenge_method", "S256")
            .append_pair("redirect_uri", &provider.redirect_uri()?)
            .append_pair("state", &state);
        if let Some(scope) = &wanted {
            q.append_pair("scope", scope);
        }
        if let Some(resource) = &resource {
            q.append_pair("resource", resource);
        }
    }
    // The person signs in with the turn free.
    drop(turn);
    provider.redirect_to_authorization(url);
    Ok(McpAuthResult::Redirect)
}

/// Begin (or silently renew) an authorization.
pub async fn begin_mcp_oauth(provider: &McpOAuthProvider) -> Result<McpAuthResult, McpError> {
    *provider.authorization_url.lock().unwrap() = None;
    mcp_auth(provider, &mcp_http_client(), McpAuthOptions::default()).await
}

/// Finish the flow after the authorization server sent the person back: the `state`, then the
/// issuer (RFC 9207), then the code exchange (PKCE). An error on a refusal, a state mismatch, an
/// issuer that is not the one the flow started with, or a failed exchange.
pub async fn finish_mcp_oauth(
    provider: &McpOAuthProvider,
    callback: &McpOAuthCallback,
) -> Result<(), McpError> {
    if let Some(error) = &callback.error {
        return Err(McpError::Auth(format!(
            "Authorization denied by the server: {error}{}",
            callback
                .error_description
                .as_ref()
                .map(|d| format!(" - {d}"))
                .unwrap_or_default()
        )));
    }
    let Some(code) = callback.code.as_ref().filter(|c| !c.is_empty()) else {
        return Err(McpError::Auth(
            "Authorization callback carried no code".into(),
        ));
    };
    if !provider.verify_state(callback.state.as_deref()).await? {
        return Err(McpError::Auth(
            "Authorization state mismatch; refusing to exchange the code (possible CSRF)".into(),
        ));
    }
    let discovery = provider.discovery_state().await;
    let client_issuer = provider
        .client_information()
        .await?
        .and_then(|c| c.get("issuer").and_then(Value::as_str).map(str::to_string));
    check_authorization_response_issuer(
        callback.iss.as_deref(),
        discovery.as_ref(),
        client_issuer.as_deref(),
    )?;
    if discovery.is_none() {
        return Err(McpError::Auth(
            "Authorization cannot be completed: the record of which authorization server it was started with is not in the store (started by an older version, or cleared in between); start the authorization again".into(),
        ));
    }
    let result = mcp_auth(
        provider,
        &mcp_http_client(),
        McpAuthOptions {
            authorization_code: Some(code.clone()),
            ..Default::default()
        },
    )
    .await?;
    if result != McpAuthResult::Authorized {
        return Err(McpError::Auth(
            "Token exchange did not complete (REDIRECT)".into(),
        ));
    }
    Ok(())
}

/// The transport's side of a provider: the token to send, a refresh on a 401, and - when no
/// refresh helps - the authorization URL recorded for the host (never opened from inside a
/// call: the connect or the call fails with [`McpError::Unauthorized`]).
pub struct McpOAuthTransportAuth {
    pub provider: Arc<McpOAuthProvider>,
    pub client: reqwest::Client,
}

#[async_trait]
impl McpTransportAuth for McpOAuthTransportAuth {
    async fn access_token(&self) -> Result<Option<String>, McpError> {
        self.provider.access_token().await
    }

    async fn unauthorized(&self, challenge: Option<&McpAuthChallenge>) -> Result<bool, McpError> {
        let sent = self.provider.access_token().await?;
        self.unauthorized_after(sent.as_deref(), challenge).await
    }

    async fn unauthorized_after(
        &self,
        sent: Option<&str>,
        challenge: Option<&McpAuthChallenge>,
    ) -> Result<bool, McpError> {
        let opts = McpAuthOptions {
            resource_metadata_url: challenge.and_then(|c| c.resource_metadata.clone()),
            scope: challenge.and_then(|c| c.scope.clone()),
            ..Default::default()
        };
        let result = mcp_auth_after(&self.provider, &self.client, opts, sent).await?;
        Ok(result == McpAuthResult::Authorized)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};

    #[tokio::test(start_paused = true)]
    async fn guard_a_turn_is_given_up_after_the_limit_and_the_request_goes_on() {
        let turn = Turn::default();
        let answered = Arc::new(AtomicBool::new(false));
        let stored = answered.clone();
        let started = Instant::now();
        let slow = async move {
            tokio::time::sleep(TURN_LIMIT * 2).await;
            stored.store(true, Ordering::SeqCst);
        };
        let held = turn.clone().lock_owned().await;
        let out = in_turn(held, started + TURN_LIMIT, slow).await;
        assert!(out.is_err_and(|e| e.to_string().contains("30000 ms")));
        // The next one has its turn while the request is still under way.
        let _next = turn.lock().await;
        assert!(started.elapsed() < TURN_LIMIT + Duration::from_secs(1));
        assert!(!answered.load(Ordering::SeqCst));
        tokio::time::sleep(TURN_LIMIT * 2).await;
        assert!(answered.load(Ordering::SeqCst));
    }
}
