//! The MCP client's wire: JSON-RPC over Streamable HTTP in both revisions the cores speak - the
//! 2025 revisions (the `initialize` handshake, `Mcp-Session-Id`, the GET stream for a server's
//! notices) and 2026-07-28 (`server/discover`, no session, every request carrying its version,
//! client info and capabilities in `_meta` and the `Mcp-Method` / `Mcp-Name` headers, a
//! `subscriptions/listen` stream for notices) - and the deprecated HTTP+SSE transport
//! (2024-11-05). The TypeScript cores use the MCP SDK's client for this; here, as in the Dart
//! port, the same headers and bodies are written out.
//!
//! Bounds: every message the server sends - a JSON body or one Server-Sent Event - is read up to
//! `max_message_bytes` and refused past it, and every request has a deadline. No redirect is
//! ever followed ([`mcp_http_client`]): a request carries a token, and its body the call.

use crate::mcp::shared::{
    MCP_LEGACY_PROTOCOL_VERSION, MCP_LEGACY_PROTOCOL_VERSIONS, MCP_MODERN_PROTOCOL_VERSION,
    MCP_MODERN_REFUSED_HINT, McpProtocolMode,
};
use crate::mcp::sse_reconnect::{McpSseReconnection, mcp_sse_reconnect_delay};
use crate::mcp::stdio::{LineReader, McpStdioCommand, StdioProcess};
use async_trait::async_trait;
use futures::future::BoxFuture;
use regex::Regex;
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::Duration;
use tokio::sync::oneshot;
use tokio_util::sync::CancellationToken;
use url::Url;

/// The SDK's request deadline.
pub const MCP_DEFAULT_REQUEST_TIMEOUT_MS: u64 = 60_000;
/// The most one message from a server may take, in bytes (a JSON body, or one event's data).
pub const MCP_MAX_MESSAGE_BYTES: usize = 16 * 1024 * 1024;
/// 2026-07-28: how long a `subscriptions/listen` stream may take to be acknowledged.
pub const MCP_LISTEN_ACK_TIMEOUT_MS: u64 = 10_000;

/// A log line: its level (`info` | `warn` | `error`) and its text.
pub type McpLog = Arc<dyn Fn(&str, &str) + Send + Sync>;

/// Why a hop of enterprise authorization refused (see `enterprise.rs`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EnterpriseOAuthError {
    /// `discovery` | `idp` | `authorization-server`.
    pub hop: &'static str,
    /// Short and safe to show: never a request body, a token, an assertion, a secret or a key.
    pub message: String,
    /// The OAuth `error` code the server answered with, when it sent one.
    pub code: Option<String>,
}

/// Everything the MCP client can fail with.
#[derive(Debug, Clone, thiserror::Error)]
pub enum McpError {
    /// The server answered a request with a JSON-RPC error.
    #[error("MCP error {code}: {message}")]
    Rpc {
        code: i64,
        message: String,
        data: Option<Value>,
    },
    /// The server answered with an HTTP status the request could not go on with.
    #[error("{message}")]
    Http { status: u16, message: String },
    /// The server demands an authorization the connection does not hold (the TypeScript
    /// `UnauthorizedError`).
    #[error("{0}")]
    Unauthorized(String),
    /// A 403 `insufficient_scope` in the middle of a connection: the call fails with the scope
    /// the server asked for - never a new authorization from inside a tool call.
    #[error("The MCP server needs a wider authorization{}; the call was not sent again", .0.as_ref().map(|s| format!(" (scope \"{s}\")")).unwrap_or_default())]
    InsufficientScope(Option<String>),
    /// A message from the server was larger than the bound.
    #[error("the MCP server sent a message larger than {0} bytes; refused")]
    MessageTooLarge(usize),
    /// A 2026-07-28 `input_required` result reached a caller that does not answer one.
    #[error("the MCP server answered input_required")]
    InputRequired,
    /// A failure of the elicitation boundary (the TypeScript `McpElicitationError`): a question
    /// nobody decided, a call that ran out of rounds or of its own time.
    #[error("{0}")]
    Elicitation(String),
    #[error("{0}")]
    Aborted(String),
    #[error("{0}")]
    Timeout(String),
    /// The server's answer is not what the protocol says (not JSON, no response, another
    /// version).
    #[error("{0}")]
    Protocol(String),
    /// The request did not reach the server.
    #[error("{0}")]
    Network(String),
    #[error("the MCP connection is closed")]
    Closed,
    /// An option is wrong: said before anything is sent.
    #[error("{0}")]
    Config(String),
    /// An OAuth endpoint answered with an error (`{ error, error_description }`).
    #[error("OAuth error \"{error}\"{}{}", .description.as_ref().map(|d| format!(": {d}")).unwrap_or_default(), .status.map(|s| format!(" (HTTP {s})")).unwrap_or_default())]
    OAuth {
        error: String,
        description: Option<String>,
        status: Option<u16>,
    },
    /// A check of the OAuth flow refused to go on (state, issuer, resource, storage).
    #[error("{0}")]
    Auth(String),
    #[error("{}", .0.message)]
    Enterprise(EnterpriseOAuthError),
    /// A call to a server over HTTP+SSE that failed for its stream (`reason`: `dropped` |
    /// `reconnecting` | `down`).
    #[error("{message}")]
    SseUnavailable {
        server: String,
        reason: &'static str,
        message: String,
    },
    /// An MCP tool's own failure (`isError`): its text is the error's message.
    #[error("{0}")]
    Tool(String),
    #[error("{0}")]
    Other(String),
}

impl McpError {
    pub(crate) fn aborted() -> Self {
        McpError::Aborted("This operation was aborted".into())
    }

    /// The JSON-RPC error code, when the server answered one.
    pub fn rpc_code(&self) -> Option<i64> {
        match self {
            McpError::Rpc { code, .. } => Some(*code),
            _ => None,
        }
    }
}

impl From<McpError> for crate::error::Error {
    fn from(e: McpError) -> Self {
        match e {
            McpError::Aborted(m) => crate::error::Error::Aborted(m),
            McpError::Timeout(m) => crate::error::Error::Timeout(m),
            McpError::Config(m) => crate::error::Error::Config(m),
            other => crate::error::Error::Other(other.to_string()),
        }
    }
}

/// The HTTP client every MCP and OAuth request goes through: it follows NO redirect. A request
/// carries a bearer token (or a code, a verifier, an ID token, a client secret); a redirect
/// would hand it to whoever the answer names.
pub fn mcp_http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .unwrap_or_default()
}

/// A host's hand in the HTTP client of one server (the Node core's `fetch` option): a corporate
/// proxy, a client certificate (mTLS), extra root certificates, a user agent, timeouts. It is
/// given reqwest's builder and returns it; the redirect policy is set AFTER it, so a redirect is
/// still never followed whatever it sets.
pub type McpHttpClientBuilder =
    Arc<dyn Fn(reqwest::ClientBuilder) -> reqwest::ClientBuilder + Send + Sync>;

/// [`mcp_http_client`] with a host's [`McpHttpClientBuilder`] applied first. A builder that
/// cannot be built (a bad certificate, a bad proxy) is a config error of that server.
pub fn mcp_http_client_with(
    customize: Option<&McpHttpClientBuilder>,
) -> Result<reqwest::Client, McpError> {
    let Some(customize) = customize else {
        return Ok(mcp_http_client());
    };
    customize(reqwest::Client::builder())
        // Last, so the host's builder cannot turn it back on.
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| McpError::Config(format!("the HTTP client could not be built: {e}")))
}

/// A Bearer challenge (`WWW-Authenticate`): what discovery and a wider scope start from.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct McpAuthChallenge {
    pub resource_metadata: Option<String>,
    pub scope: Option<String>,
    pub error: Option<String>,
}

impl McpAuthChallenge {
    pub fn parse(header: Option<&str>) -> Option<Self> {
        let header = header?;
        if !Regex::new(r"(?i)^\s*bearer\b").ok()?.is_match(header) {
            return None;
        }
        let param = |name: &str| {
            let re = Regex::new(&format!(
                r#"(?i)\b{name}\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,]+))"#
            ))
            .ok()?;
            let m = re.captures(header)?;
            m.get(1).or(m.get(2)).map(|v| v.as_str().to_string())
        };
        Some(McpAuthChallenge {
            resource_metadata: param("resource_metadata"),
            scope: param("scope"),
            error: param("error"),
        })
    }
}

/// What the transport asks of an authorization: the token to send, and what to do with a 401.
#[async_trait]
pub trait McpTransportAuth: Send + Sync {
    /// The access token to send, or `None` for none.
    async fn access_token(&self) -> Result<Option<String>, McpError>;

    /// A 401 arrived: renew and answer `true` to send the request again once, or answer `false` -
    /// the request then fails with [`McpError::Unauthorized`].
    async fn unauthorized(&self, challenge: Option<&McpAuthChallenge>) -> Result<bool, McpError>;

    /// [`Self::unauthorized`], told the access token the refused request carried (`None` for
    /// none): one renewed since - by a parallel call - only needs the request sent again. The
    /// transport calls this one.
    async fn unauthorized_after(
        &self,
        sent: Option<&str>,
        challenge: Option<&McpAuthChallenge>,
    ) -> Result<bool, McpError> {
        let _ = sent;
        self.unauthorized(challenge).await
    }
}

/// One Server-Sent Event.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Event {
    pub event: Option<String>,
    pub data: String,
    pub id: Option<String>,
    pub retry: Option<u64>,
}

/// Server-Sent Events read from bytes, each event's data at most `max` bytes.
pub(crate) struct EventReader {
    buffer: Vec<u8>,
    event: Option<String>,
    id: Option<String>,
    retry: Option<u64>,
    data: Vec<String>,
    size: usize,
    max: usize,
}

impl EventReader {
    pub fn new(max: usize) -> Self {
        EventReader {
            buffer: vec![],
            event: None,
            id: None,
            retry: None,
            data: vec![],
            size: 0,
            max,
        }
    }

    fn flush(&mut self, out: &mut Vec<Event>) {
        if !self.data.is_empty() {
            out.push(Event {
                event: self.event.clone(),
                data: self.data.join("\n"),
                id: self.id.clone(),
                retry: self.retry,
            });
        }
        self.event = None;
        self.retry = None;
        self.data.clear();
        self.size = 0;
    }

    fn line(&mut self, line: &str, out: &mut Vec<Event>) -> Result<(), McpError> {
        let line = line.strip_suffix('\r').unwrap_or(line);
        if line.is_empty() {
            self.flush(out);
            return Ok(());
        }
        if line.starts_with(':') {
            return Ok(());
        }
        let (field, value) = line.split_once(':').unwrap_or((line, ""));
        let value = value.strip_prefix(' ').unwrap_or(value);
        match field {
            "event" => self.event = Some(value.to_string()),
            "data" => {
                self.size += value.len() + 1;
                if self.size > self.max.saturating_add(1) {
                    return Err(McpError::MessageTooLarge(self.max));
                }
                self.data.push(value.to_string());
            }
            "id" => self.id = Some(value.to_string()),
            "retry" => self.retry = value.trim().parse().ok(),
            _ => {}
        }
        Ok(())
    }

    /// The events `chunk` completed.
    pub fn push(&mut self, chunk: &[u8]) -> Result<Vec<Event>, McpError> {
        self.buffer.extend_from_slice(chunk);
        let mut out = vec![];
        while let Some(at) = self.buffer.iter().position(|b| *b == b'\n') {
            let line: Vec<u8> = self.buffer.drain(..=at).collect();
            let line = String::from_utf8_lossy(&line[..line.len() - 1]).into_owned();
            self.line(&line, &mut out)?;
        }
        // A line that never ends is a message that never ends.
        if self.buffer.len() > self.max.saturating_add(16) {
            return Err(McpError::MessageTooLarge(self.max));
        }
        Ok(out)
    }

    /// The event left when the stream ends without a blank line.
    pub fn finish(&mut self) -> Result<Vec<Event>, McpError> {
        let mut out = vec![];
        if !self.buffer.is_empty() {
            let line = String::from_utf8_lossy(&std::mem::take(&mut self.buffer)).into_owned();
            self.line(&line, &mut out)?;
        }
        self.flush(&mut out);
        Ok(out)
    }
}

/// A body read whole, at most `max` bytes.
pub(crate) async fn read_bounded(
    mut res: reqwest::Response,
    max: usize,
) -> Result<String, McpError> {
    let mut out: Vec<u8> = vec![];
    loop {
        match res.chunk().await {
            Ok(Some(chunk)) => {
                out.extend_from_slice(&chunk);
                if out.len() > max {
                    return Err(McpError::MessageTooLarge(max));
                }
            }
            Ok(None) => break,
            Err(e) => {
                return Err(McpError::Network(format!(
                    "the answer could not be read: {}",
                    e.without_url()
                )));
            }
        }
    }
    Ok(String::from_utf8_lossy(&out).into_owned())
}

fn decode(text: &str) -> Result<Value, McpError> {
    serde_json::from_str(text)
        .map_err(|_| McpError::Protocol("the MCP server sent a message that is not JSON".into()))
}

fn object(v: Option<&Value>) -> Map<String, Value> {
    v.and_then(Value::as_object).cloned().unwrap_or_default()
}

fn id_key(id: &Value) -> String {
    match id {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

fn rpc_error_of(err: &Value) -> McpError {
    McpError::Rpc {
        code: err.get("code").and_then(Value::as_i64).unwrap_or(-32603),
        message: err
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        data: err.get("data").cloned(),
    }
}

fn clip300(text: &str) -> &str {
    crate::util::take16(text, 300)
}

/// A server notice: its method and params.
pub type McpNotificationHandler = Arc<dyn Fn(&str, &Value) + Send + Sync>;

/// A server's request to the client (`elicitation/create`): answer its result, or
/// `Err((code, message))` to answer a JSON-RPC error. `ping` is answered by the transport.
pub type McpServerRequestHandler = Arc<
    dyn Fn(String, Value) -> futures::future::BoxFuture<'static, Result<Value, (i64, String)>>
        + Send
        + Sync,
>;

/// The result of the handshake.
#[derive(Debug, Clone)]
pub struct McpHandshake {
    /// `legacy` | `modern`.
    pub era: &'static str,
    pub version: String,
    pub capabilities: Map<String, Value>,
    pub instructions: Option<String>,
    pub server_info: Option<Value>,
}

/// A `subscriptions/listen` stream (2026-07-28) once acknowledged.
pub struct McpListenSubscription {
    /// The filter the server agreed to (its acknowledgement).
    pub honored_filter: Map<String, Value>,
    /// How the stream ended: `local` (this side), `graceful` (the server's result), `remote`.
    pub closed: oneshot::Receiver<&'static str>,
}

/// How one request is made.
#[derive(Default, Clone)]
pub struct McpRequestOptions {
    /// Cancelled when the caller gives up (a stopped run).
    pub cancel: Option<CancellationToken>,
    /// Over the transport's `request_timeout_ms`.
    pub timeout_ms: Option<u64>,
    /// Hand a 2026-07-28 `input_required` result to the caller (who answers it) instead of
    /// failing with [`McpError::InputRequired`].
    pub allow_input_required: bool,
}

/// What a transport is made of.
#[derive(Clone)]
pub struct McpTransportConfig {
    pub url: Url,
    pub client: reqwest::Client,
    pub headers: Vec<(String, String)>,
    pub auth: Option<Arc<dyn McpTransportAuth>>,
    pub client_info: Value,
    pub capabilities: Value,
    pub request_timeout_ms: u64,
    pub max_message_bytes: usize,
    pub log: Option<McpLog>,
    /// The deprecated HTTP+SSE transport: `url` is the GET stream, whose `endpoint` event names
    /// where to POST (the same origin only). The 2025 revisions only.
    pub sse: bool,
    /// The backoff of the 2025 GET stream.
    pub reconnection: McpSseReconnection,
    /// The stdio transport: the server is this command's child process and the messages are
    /// lines on its stdin and stdout. `url`, `client`, `headers` and `auth` are then unused.
    pub stdio: Option<McpStdioCommand>,
    /// stdio, `Auto` / `Modern`: how long the `server/discover` probe waits on its own process.
    pub probe_timeout_ms: u64,
}

impl McpTransportConfig {
    pub fn new(url: Url) -> Self {
        McpTransportConfig {
            url,
            client: mcp_http_client(),
            headers: vec![],
            auth: None,
            client_info: json!({"name": "agent-rust", "version": "0.0.0"}),
            capabilities: json!({}),
            request_timeout_ms: MCP_DEFAULT_REQUEST_TIMEOUT_MS,
            max_message_bytes: MCP_MAX_MESSAGE_BYTES,
            log: None,
            sse: false,
            reconnection: McpSseReconnection::default(),
            stdio: None,
            probe_timeout_ms: crate::mcp::stdio::MCP_STDIO_PROBE_TIMEOUT_MS,
        }
    }

    /// A transport over a child process's stdin and stdout.
    pub fn stdio(command: McpStdioCommand) -> Self {
        let mut cfg = Self::new(Url::parse("stdio://local/").expect("a URL"));
        cfg.max_message_bytes = crate::mcp::stdio::MCP_STDIO_MAX_MESSAGE_BYTES;
        cfg.stdio = Some(command);
        cfg
    }
}

#[derive(Default)]
struct State {
    modern: bool,
    version: String,
    session_id: Option<String>,
    initialized: bool,
    endpoint: Option<Url>,
    last_event_id: Option<String>,
}

type Waiter = oneshot::Sender<Result<Value, McpError>>;

struct Inner {
    cfg: McpTransportConfig,
    state: Mutex<State>,
    closed: CancellationToken,
    next_id: AtomicU64,
    listen_seq: AtomicU64,
    on_notification: Mutex<Option<McpNotificationHandler>>,
    on_request: Mutex<Option<McpServerRequestHandler>>,
    on_sse_dropped: Mutex<Option<Arc<dyn Fn(&str) + Send + Sync>>>,
    waiting: Mutex<HashMap<String, Waiter>>,
    /// stdio, 2026-07-28: the `subscriptions/listen` requests not yet acknowledged, by id (the
    /// acknowledgement is a notice that names the subscription in its `_meta`).
    listen_acks: Mutex<HashMap<String, oneshot::Sender<Map<String, Value>>>>,
    /// stdio: the open subscriptions, by id - a server's `notifications/cancelled` for one ends it.
    listen_ends: Mutex<HashMap<String, oneshot::Sender<()>>>,
    /// stdio: the child process. Dropped with the last handle of the transport, which kills it.
    process: Mutex<Option<Arc<StdioProcess>>>,
}

/// One connection's wire. `connect_mcp_http` drives it.
#[derive(Clone)]
pub struct McpTransport {
    inner: Arc<Inner>,
}

impl McpTransport {
    pub fn new(cfg: McpTransportConfig) -> Self {
        McpTransport {
            inner: Arc::new(Inner {
                cfg,
                state: Mutex::new(State::default()),
                closed: CancellationToken::new(),
                next_id: AtomicU64::new(0),
                listen_seq: AtomicU64::new(0),
                on_notification: Mutex::new(None),
                on_request: Mutex::new(None),
                on_sse_dropped: Mutex::new(None),
                waiting: Mutex::new(HashMap::new()),
                listen_acks: Mutex::new(HashMap::new()),
                listen_ends: Mutex::new(HashMap::new()),
                process: Mutex::new(None),
            }),
        }
    }

    fn log(&self, level: &str, message: &str) {
        if let Some(log) = &self.inner.cfg.log {
            log(level, message);
        }
    }

    pub fn set_notification_handler(&self, handler: McpNotificationHandler) {
        *self.inner.on_notification.lock().unwrap() = Some(handler);
    }

    /// HTTP+SSE: told when the stream dropped after the session was up (its reason), BEFORE the
    /// requests waiting on it fail. Not after [`McpTransport::close`].
    /// Who answers a server's own requests. Without one every request but `ping` is answered
    /// "Method not found".
    pub fn set_request_handler(&self, handler: McpServerRequestHandler) {
        *self.inner.on_request.lock().unwrap() = Some(handler);
    }

    pub fn set_sse_dropped_handler(&self, handler: Arc<dyn Fn(&str) + Send + Sync>) {
        *self.inner.on_sse_dropped.lock().unwrap() = Some(handler);
    }

    /// `modern` | `legacy`.
    pub fn era(&self) -> &'static str {
        if self.inner.state.lock().unwrap().modern {
            "modern"
        } else {
            "legacy"
        }
    }

    pub fn is_sse(&self) -> bool {
        self.inner.cfg.sse
    }

    pub fn is_stdio(&self) -> bool {
        self.inner.cfg.stdio.is_some()
    }

    /// stdio: the id of the server's process, once it is started.
    pub fn stdio_pid(&self) -> Option<u32> {
        let process = self.inner.process.lock().unwrap();
        process.as_ref().and_then(|p| p.pid())
    }

    /// stdio: kill the server's process now, without waiting (what a dropped connection does;
    /// [`McpTransport::close`] is the orderly way).
    pub fn kill_stdio(&self) {
        let process = self.inner.process.lock().unwrap().clone();
        if let Some(process) = process {
            process.kill();
        }
    }

    pub fn is_closed(&self) -> bool {
        self.inner.closed.is_cancelled()
    }

    pub fn reconnection(&self) -> McpSseReconnection {
        self.inner.cfg.reconnection
    }

    fn set_era(&self, modern: bool, version: &str) {
        let mut s = self.inner.state.lock().unwrap();
        s.modern = modern;
        s.version = version.to_string();
    }

    // ── the handshake ──

    /// Connect with `mode`. `on_probe_blocked` is told when the version probe did not reach the
    /// server (a network failure): an `auto` connection then speaks the 2025 revisions.
    pub async fn connect(
        &self,
        mode: McpProtocolMode,
        on_probe_blocked: Option<&(dyn Fn() + Send + Sync)>,
    ) -> Result<McpHandshake, McpError> {
        if self.inner.cfg.stdio.is_some() {
            return self.connect_stdio(mode).await;
        }
        if self.inner.cfg.sse {
            if mode != McpProtocolMode::Legacy {
                return Err(McpError::Config(
                    "the HTTP+SSE transport speaks the 2025 revisions only".into(),
                ));
            }
            self.open_sse().await?;
        }
        if mode != McpProtocolMode::Legacy {
            self.set_era(true, MCP_MODERN_PROTOCOL_VERSION);
            let mut refusal: Option<String> = None;
            let discovered = match self
                .request("server/discover", None, McpRequestOptions::default())
                .await
            {
                Ok(d) => Some(d),
                Err(
                    e @ (McpError::Unauthorized(_)
                    | McpError::InsufficientScope(_)
                    | McpError::MessageTooLarge(_)
                    | McpError::Aborted(_)
                    | McpError::Timeout(_)
                    | McpError::Closed
                    | McpError::Enterprise(_)),
                ) => return Err(e),
                Err(e) => {
                    if matches!(e, McpError::Network(_))
                        && let Some(told) = on_probe_blocked
                    {
                        told();
                    }
                    refusal = Some(e.to_string());
                    None
                }
            };
            if let Some(d) = &discovered
                && d.get("supportedVersions")
                    .and_then(Value::as_array)
                    .is_some_and(|v| v.iter().any(|x| x == MCP_MODERN_PROTOCOL_VERSION))
            {
                return Ok(McpHandshake {
                    era: "modern",
                    version: MCP_MODERN_PROTOCOL_VERSION.to_string(),
                    capabilities: object(d.get("capabilities")),
                    instructions: d
                        .get("instructions")
                        .and_then(Value::as_str)
                        .map(str::to_string),
                    server_info: d
                        .get("_meta")
                        .and_then(|m| m.get("io.modelcontextprotocol/serverInfo"))
                        .filter(|v| v.is_object())
                        .cloned(),
                });
            }
            self.set_era(false, "");
            if mode == McpProtocolMode::Modern {
                return Err(McpError::Protocol(format!(
                    "The server did not offer protocol {MCP_MODERN_PROTOCOL_VERSION}{} - {MCP_MODERN_REFUSED_HINT}",
                    refusal.map(|r| format!(" ({r})")).unwrap_or_default()
                )));
            }
            self.log(
                "info",
                &format!(
                    "version probe (server/discover) - {}",
                    refusal.unwrap_or_else(|| "not offered".into())
                ),
            );
        }
        self.legacy_handshake().await
    }

    /// The 2025 revisions' `initialize` handshake.
    async fn legacy_handshake(&self) -> Result<McpHandshake, McpError> {
        self.set_era(false, "");
        let init = self
            .request(
                "initialize",
                Some(json!({
                    "protocolVersion": MCP_LEGACY_PROTOCOL_VERSION,
                    "capabilities": self.inner.cfg.capabilities,
                    "clientInfo": self.inner.cfg.client_info,
                })),
                McpRequestOptions::default(),
            )
            .await?;
        let version = init
            .get("protocolVersion")
            .and_then(Value::as_str)
            .filter(|v| MCP_LEGACY_PROTOCOL_VERSIONS.contains(v))
            .ok_or_else(|| {
                McpError::Protocol(format!(
                    "Server's protocol version is not supported: {}",
                    init.get("protocolVersion").unwrap_or(&Value::Null)
                ))
            })?
            .to_string();
        {
            let mut s = self.inner.state.lock().unwrap();
            s.version = version.clone();
            s.initialized = true;
        }
        self.notify("notifications/initialized", None).await?;
        Ok(McpHandshake {
            era: "legacy",
            version,
            capabilities: object(init.get("capabilities")),
            instructions: init
                .get("instructions")
                .and_then(Value::as_str)
                .map(str::to_string),
            server_info: init.get("serverInfo").filter(|v| v.is_object()).cloned(),
        })
    }

    // ── requests ──

    fn with_meta(&self, params: Option<&Value>) -> Value {
        let modern = self.inner.state.lock().unwrap().modern;
        let mut out = object(params);
        if !modern {
            return Value::Object(out);
        }
        let mut meta = object(out.get("_meta"));
        meta.insert(
            "io.modelcontextprotocol/protocolVersion".into(),
            json!(MCP_MODERN_PROTOCOL_VERSION),
        );
        meta.insert(
            "io.modelcontextprotocol/clientInfo".into(),
            self.inner.cfg.client_info.clone(),
        );
        meta.insert(
            "io.modelcontextprotocol/clientCapabilities".into(),
            self.inner.cfg.capabilities.clone(),
        );
        out.insert("_meta".into(), Value::Object(meta));
        Value::Object(out)
    }

    fn envelope(&self, id: Option<&Value>, method: &str, params: Option<&Value>) -> Value {
        let modern = self.inner.state.lock().unwrap().modern;
        let mut body = Map::new();
        body.insert("jsonrpc".into(), json!("2.0"));
        if let Some(id) = id {
            body.insert("id".into(), id.clone());
        }
        body.insert("method".into(), json!(method));
        if modern || params.is_some() {
            body.insert("params".into(), self.with_meta(params));
        }
        Value::Object(body)
    }

    /// Send a request and answer its result. A JSON-RPC error is [`McpError::Rpc`]; an
    /// `input_required` result is [`McpError::InputRequired`].
    pub async fn request(
        &self,
        method: &str,
        params: Option<Value>,
        opts: McpRequestOptions,
    ) -> Result<Map<String, Value>, McpError> {
        if self.is_closed() {
            return Err(McpError::Closed);
        }
        let n = self.inner.next_id.fetch_add(1, Ordering::Relaxed);
        let id = if method == "server/discover" {
            json!(format!("server-discover-probe-{n}"))
        } else {
            json!(n)
        };
        let body = self.envelope(Some(&id), method, params.as_ref());
        let deadline = opts.timeout_ms.unwrap_or(self.inner.cfg.request_timeout_ms);
        let cancelled = async {
            match &opts.cancel {
                Some(c) => c.cancelled().await,
                None => futures::future::pending().await,
            }
        };
        let outcome = tokio::select! {
            biased;
            _ = self.inner.closed.cancelled() => Err(McpError::Closed),
            _ = cancelled => Err(McpError::aborted()),
            r = self.post(&body, method, params.as_ref(), Some(&id)) => r,
            _ = tokio::time::sleep(Duration::from_millis(deadline)) => Err(McpError::Timeout(
                format!("MCP request \"{method}\" timed out after {deadline} ms"),
            )),
        };
        // Given up on our side: a 2025 server is told (`notifications/cancelled`).
        if let Err(e @ (McpError::Aborted(_) | McpError::Timeout(_))) = &outcome {
            let tell = {
                let s = self.inner.state.lock().unwrap();
                !s.modern && s.initialized && method != "initialize"
            };
            if tell {
                let (me, reason) = (self.clone(), e.to_string());
                tokio::spawn(async move {
                    let _ = me
                        .notify(
                            "notifications/cancelled",
                            Some(json!({"requestId": id, "reason": reason})),
                        )
                        .await;
                });
            }
        }
        let result = outcome?.ok_or_else(|| {
            McpError::Protocol(format!("the MCP server sent no response to \"{method}\""))
        })?;
        if result.get("resultType").and_then(Value::as_str) == Some("input_required")
            && !opts.allow_input_required
        {
            return Err(McpError::InputRequired);
        }
        Ok(result)
    }

    /// Send a notification.
    pub async fn notify(&self, method: &str, params: Option<Value>) -> Result<(), McpError> {
        let body = self.envelope(None, method, params.as_ref());
        let deadline = Duration::from_millis(self.inner.cfg.request_timeout_ms);
        tokio::select! {
            _ = self.inner.closed.cancelled() => Err(McpError::Closed),
            r = self.post(&body, method, params.as_ref(), None) => r.map(|_| ()),
            _ = tokio::time::sleep(deadline) => Err(McpError::Timeout(
                format!("MCP notification \"{method}\" timed out"),
            )),
        }
    }

    fn headers_for(
        &self,
        method: &str,
        params: Option<&Value>,
        token: Option<&str>,
    ) -> Vec<(String, String)> {
        let s = self.inner.state.lock().unwrap();
        let name = match method {
            "tools/call" | "prompts/get" => params.and_then(|p| p.get("name")),
            "resources/read" => params.and_then(|p| p.get("uri")),
            _ => None,
        }
        .and_then(Value::as_str);
        let mut h = self.inner.cfg.headers.clone();
        h.push((
            "accept".into(),
            "application/json, text/event-stream".into(),
        ));
        h.push(("content-type".into(), "application/json".into()));
        if s.modern {
            h.push(("mcp-method".into(), method.to_string()));
            if let Some(name) = name {
                h.push(("mcp-name".into(), name.to_string()));
            }
        }
        if !s.version.is_empty() {
            h.push(("mcp-protocol-version".into(), s.version.clone()));
        }
        if let (Some(sid), false) = (&s.session_id, s.modern) {
            h.push(("mcp-session-id".into(), sid.clone()));
        }
        if let Some(token) = token {
            h.push(("authorization".into(), format!("Bearer {token}")));
        }
        h
    }

    async fn send(
        &self,
        verb: reqwest::Method,
        target: &Url,
        headers: Vec<(String, String)>,
        body: Option<String>,
    ) -> Result<reqwest::Response, McpError> {
        let mut req = self.inner.cfg.client.request(verb, target.clone());
        for (k, v) in headers {
            req = req.header(k, v);
        }
        if let Some(body) = body {
            req = req.body(body);
        }
        req.send()
            .await
            .map_err(|e| McpError::Network(format!("Cannot connect: {}", e.without_url())))
    }

    async fn token(&self) -> Result<Option<String>, McpError> {
        match &self.inner.cfg.auth {
            Some(auth) => auth.access_token().await,
            None => Ok(None),
        }
    }

    /// A 401: answered once through the authorization, else the request fails.
    async fn on_401(
        &self,
        res: &reqwest::Response,
        attempt: u32,
        sent: Option<&str>,
    ) -> Result<(), McpError> {
        let challenge = McpAuthChallenge::parse(
            res.headers()
                .get("www-authenticate")
                .and_then(|v| v.to_str().ok()),
        );
        if attempt == 0
            && let Some(auth) = &self.inner.cfg.auth
            && auth.unauthorized_after(sent, challenge.as_ref()).await?
        {
            return Ok(());
        }
        Err(McpError::Unauthorized(format!(
            "the MCP server requires an authorization{}",
            if self.inner.cfg.auth.is_none() {
                ""
            } else {
                " - a person must sign in"
            }
        )))
    }

    /// POST `message`; for a request, read until the response with `expect_id` and answer its
    /// result.
    async fn post(
        &self,
        message: &Value,
        method: &str,
        params: Option<&Value>,
        expect_id: Option<&Value>,
    ) -> Result<Option<Map<String, Value>>, McpError> {
        let encoded = message.to_string();
        if self.inner.cfg.stdio.is_some() {
            return self.post_stdio(encoded, expect_id).await;
        }
        if self.inner.cfg.sse {
            return self.post_sse(encoded, expect_id).await;
        }
        let max = self.inner.cfg.max_message_bytes;
        let mut attempt = 0;
        loop {
            let token = self.token().await?;
            let res = self
                .send(
                    reqwest::Method::POST,
                    &self.inner.cfg.url,
                    self.headers_for(method, params, token.as_deref()),
                    Some(encoded.clone()),
                )
                .await?;
            let status = res.status().as_u16();
            if status == 401 {
                self.on_401(&res, attempt, token.as_deref()).await?;
                attempt += 1;
                continue;
            }
            if status == 403 {
                let challenge = McpAuthChallenge::parse(
                    res.headers()
                        .get("www-authenticate")
                        .and_then(|v| v.to_str().ok()),
                );
                if let Some(c) = challenge
                    && c.error.as_deref() == Some("insufficient_scope")
                {
                    return Err(McpError::InsufficientScope(c.scope));
                }
            }
            if method == "initialize"
                && let Some(sid) = res
                    .headers()
                    .get("mcp-session-id")
                    .and_then(|v| v.to_str().ok())
                    .filter(|s| !s.is_empty())
            {
                self.inner.state.lock().unwrap().session_id = Some(sid.to_string());
            }
            if status == 202 || status == 204 {
                return Ok(None);
            }
            if !(200..300).contains(&status) {
                let text = read_bounded(res, 64 * 1024).await.unwrap_or_default();
                if let Some(err) = serde_json::from_str::<Value>(&text)
                    .ok()
                    .as_ref()
                    .and_then(|v| v.get("error"))
                    .filter(|e| e.get("code").is_some_and(Value::is_i64))
                {
                    return Err(rpc_error_of(err));
                }
                if status == 404 && self.inner.state.lock().unwrap().session_id.is_some() {
                    return Err(McpError::Http {
                        status,
                        message: "the MCP session expired (HTTP 404)".into(),
                    });
                }
                return Err(McpError::Http {
                    status,
                    message: format!(
                        "HTTP {status}{}",
                        if text.is_empty() {
                            String::new()
                        } else {
                            format!(": {}", clip300(&text))
                        }
                    ),
                });
            }
            let is_stream = res
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok())
                .is_some_and(|t| t.contains("text/event-stream"));
            if is_stream {
                let mut res = res;
                let mut reader = EventReader::new(max);
                loop {
                    let (events, done) = match res.chunk().await {
                        Ok(Some(chunk)) => (reader.push(&chunk)?, false),
                        Ok(None) => (reader.finish()?, true),
                        Err(e) => {
                            return Err(McpError::Network(format!(
                                "the response stream failed: {}",
                                e.without_url()
                            )));
                        }
                    };
                    for ev in events {
                        if ev.data.len() > max {
                            return Err(McpError::MessageTooLarge(max));
                        }
                        if let Some(answer) = self.dispatch(&decode(&ev.data)?, expect_id) {
                            return result_of(&answer).map(Some);
                        }
                    }
                    if done {
                        break;
                    }
                }
                if expect_id.is_some() {
                    return Err(McpError::Protocol(format!(
                        "the MCP server closed the stream before answering \"{method}\""
                    )));
                }
                return Ok(None);
            }
            let text = read_bounded(res, max).await?;
            if text.trim().is_empty() {
                return Ok(None);
            }
            return match self.dispatch(&decode(&text)?, expect_id) {
                Some(answer) => result_of(&answer).map(Some),
                None if expect_id.is_some() => Err(McpError::Protocol(format!(
                    "the MCP server sent no response to \"{method}\""
                ))),
                None => Ok(None),
            };
        }
    }

    /// One message or a batch: notices handled, a server's request answered (`ping` here, anything else by
    /// the request handler, or refused without one), the response with `expect_id` answered.
    fn dispatch(&self, decoded: &Value, expect_id: Option<&Value>) -> Option<Value> {
        let one = [decoded.clone()];
        let messages = decoded.as_array().map(Vec::as_slice).unwrap_or(&one);
        let mut answer = None;
        for msg in messages.iter().filter(|m| m.is_object()) {
            let method = msg.get("method").and_then(Value::as_str);
            let id = msg.get("id").filter(|v| !v.is_null());
            match (method, id) {
                (Some(method), Some(id)) => {
                    let (me, id, method) = (self.clone(), id.clone(), method.to_string());
                    let params = msg.get("params").cloned().unwrap_or(Value::Null);
                    tokio::spawn(async move { me.answer_server(id, &method, params).await });
                }
                (Some(method), None) => {
                    let handler = self.inner.on_notification.lock().unwrap().clone();
                    if let Some(h) = handler {
                        h(method, msg.get("params").unwrap_or(&Value::Null));
                    }
                }
                (None, Some(id)) if expect_id.is_some_and(|e| id_key(e) == id_key(id)) => {
                    answer = Some(msg.clone());
                }
                _ => {}
            }
        }
        answer
    }

    async fn answer_server(&self, id: Value, method: &str, params: Value) {
        let handler = self.inner.on_request.lock().unwrap().clone();
        let answer = match (method, handler) {
            ("ping", _) => Ok(json!({})),
            (_, None) => Err((-32601, format!("Method not found: {method}"))),
            (_, Some(handler)) => {
                tokio::select! {
                    _ = self.inner.closed.cancelled() => return,
                    r = handler(method.to_string(), params) => r,
                }
            }
        };
        let reply = match answer {
            Ok(result) => json!({"jsonrpc": "2.0", "id": id, "result": result}),
            Err((code, message)) => json!({
                "jsonrpc": "2.0",
                "id": id,
                "error": {"code": code, "message": message},
            }),
        };
        if self.is_closed() {
            return;
        }
        let deadline = Duration::from_millis(self.inner.cfg.request_timeout_ms);
        let sent = tokio::select! {
            _ = self.inner.closed.cancelled() => return,
            r = self.post(&reply, "", None, None) => r.map(|_| ()),
            _ = tokio::time::sleep(deadline) => Err(McpError::Timeout("timed out".into())),
        };
        if let Err(e) = sent {
            self.log(
                "warn",
                &format!("could not answer the server's \"{method}\" - {e}"),
            );
        }
    }

    // ── the deprecated HTTP+SSE transport (2024-11-05) ──

    fn fail_sse(&self, error: &McpError) {
        let waiting: Vec<Waiter> = self
            .inner
            .waiting
            .lock()
            .unwrap()
            .drain()
            .map(|(_, w)| w)
            .collect();
        for w in waiting {
            let _ = w.send(Err(error.clone()));
        }
    }

    /// Open the GET stream and wait for its `endpoint` event. A 401 is answered once through the
    /// authorization; the endpoint must be on the stream's own origin.
    async fn open_sse(&self) -> Result<(), McpError> {
        let url = self.inner.cfg.url.clone();
        let mut attempt = 0;
        let res = loop {
            let token = self.token().await?;
            let mut headers = self.inner.cfg.headers.clone();
            headers.push(("accept".into(), "text/event-stream".into()));
            if let Some(token) = &token {
                headers.push(("authorization".into(), format!("Bearer {token}")));
            }
            let res = self.send(reqwest::Method::GET, &url, headers, None).await?;
            let status = res.status().as_u16();
            if status == 401 {
                self.on_401(&res, attempt, token.as_deref()).await?;
                attempt += 1;
                continue;
            }
            if !(200..300).contains(&status) {
                return Err(McpError::Http {
                    status,
                    message: format!("SSE error: HTTP {status}"),
                });
            }
            if !res
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok())
                .is_some_and(|t| t.contains("text/event-stream"))
            {
                return Err(McpError::Http {
                    status,
                    message: "SSE error: the answer is not an event stream".into(),
                });
            }
            break res;
        };
        let (found, endpoint) = oneshot::channel::<Result<Url, McpError>>();
        let me = self.clone();
        tokio::spawn(async move { me.read_sse(res, found).await });
        let target = tokio::select! {
            _ = self.inner.closed.cancelled() => return Err(McpError::Closed),
            t = endpoint => t.unwrap_or_else(|_| Err(McpError::Protocol(
                "the MCP server ended the SSE stream".into(),
            )))?,
        };
        self.inner.state.lock().unwrap().endpoint = Some(target);
        Ok(())
    }

    async fn read_sse(
        &self,
        mut res: reqwest::Response,
        found: oneshot::Sender<Result<Url, McpError>>,
    ) {
        let max = self.inner.cfg.max_message_bytes;
        let url = self.inner.cfg.url.clone();
        let mut found = Some(found);
        let mut reader = EventReader::new(max);
        let ended: McpError = 'stream: loop {
            let chunk = tokio::select! {
                _ = self.inner.closed.cancelled() => return,
                c = res.chunk() => c,
            };
            let events = match chunk {
                Ok(Some(chunk)) => match reader.push(&chunk) {
                    Ok(events) => events,
                    Err(e) => break e,
                },
                Ok(None) => break McpError::Protocol("the MCP server ended the SSE stream".into()),
                Err(e) => {
                    break McpError::Network(format!("the SSE stream failed: {}", e.without_url()));
                }
            };
            for ev in events {
                if ev.event.as_deref() == Some("endpoint") {
                    // One session per connection: a second endpoint is not followed.
                    let Some(tell) = found.take() else { continue };
                    let target = match url.join(ev.data.trim()) {
                        Ok(t) => t,
                        Err(_) => {
                            let _ = tell.send(Err(McpError::Protocol(
                                "the SSE endpoint is not a URL".into(),
                            )));
                            return;
                        }
                    };
                    // The endpoint gets every call and the token: only the stream's own origin.
                    if target.origin() != url.origin() {
                        let _ = tell.send(Err(McpError::Protocol(format!(
                            "Endpoint origin does not match connection origin: {}",
                            target.origin().ascii_serialization()
                        ))));
                        return;
                    }
                    let _ = tell.send(Ok(target));
                    continue;
                }
                if ev.event.as_deref().is_some_and(|e| e != "message") {
                    continue;
                }
                if ev.data.len() > max {
                    break 'stream McpError::MessageTooLarge(max);
                }
                let decoded = match decode(&ev.data) {
                    Ok(d) => d,
                    Err(e) => {
                        self.log("warn", &format!("SSE stream: {e}"));
                        continue;
                    }
                };
                let one = [decoded.clone()];
                let mut notices = vec![];
                for msg in decoded.as_array().map(Vec::as_slice).unwrap_or(&one) {
                    if !msg.is_object() {
                        continue;
                    }
                    let id = msg.get("id").filter(|v| !v.is_null());
                    match (msg.get("method"), id) {
                        (None, Some(id)) => {
                            let waiter = self.inner.waiting.lock().unwrap().remove(&id_key(id));
                            if let Some(w) = waiter {
                                let _ = w.send(Ok(msg.clone()));
                            }
                        }
                        _ => notices.push(msg.clone()),
                    }
                }
                if !notices.is_empty() {
                    self.dispatch(&Value::Array(notices), None);
                }
            }
        };
        match found.take() {
            Some(tell) => {
                let _ = tell.send(Err(ended.clone()));
            }
            None if !self.is_closed() => {
                let handler = self.inner.on_sse_dropped.lock().unwrap().clone();
                if let Some(h) = handler {
                    h(&match &ended {
                        McpError::Protocol(_) => "the server ended the stream".to_string(),
                        other => other.to_string(),
                    });
                }
                self.log("warn", "the SSE stream ended");
            }
            None => {}
        }
        self.fail_sse(&ended);
    }

    /// POST one message to the endpoint (answered 202); a request's response is read off the
    /// stream.
    async fn post_sse(
        &self,
        encoded: String,
        expect_id: Option<&Value>,
    ) -> Result<Option<Map<String, Value>>, McpError> {
        let (endpoint, version) = {
            let s = self.inner.state.lock().unwrap();
            (s.endpoint.clone(), s.version.clone())
        };
        let endpoint = endpoint.ok_or_else(|| McpError::Protocol("Not connected".into()))?;
        let key = expect_id.map(id_key);
        let waiter = key.as_ref().map(|key| {
            let (tx, rx) = oneshot::channel();
            self.inner.waiting.lock().unwrap().insert(key.clone(), tx);
            rx
        });
        // Whatever ends this call (an answer, a failure, the caller giving up), nobody waits on.
        struct Forget<'a>(&'a Inner, Option<String>);
        impl Drop for Forget<'_> {
            fn drop(&mut self) {
                if let Some(key) = &self.1 {
                    self.0.waiting.lock().unwrap().remove(key);
                }
            }
        }
        let _forget = Forget(&self.inner, key);
        let mut attempt = 0;
        loop {
            let token = self.token().await?;
            let mut headers = self.inner.cfg.headers.clone();
            headers.push(("content-type".into(), "application/json".into()));
            if !version.is_empty() {
                headers.push(("mcp-protocol-version".into(), version.clone()));
            }
            if let Some(token) = &token {
                headers.push(("authorization".into(), format!("Bearer {token}")));
            }
            let res = self
                .send(
                    reqwest::Method::POST,
                    &endpoint,
                    headers,
                    Some(encoded.clone()),
                )
                .await?;
            let status = res.status().as_u16();
            if status == 401 {
                self.on_401(&res, attempt, token.as_deref()).await?;
                attempt += 1;
                continue;
            }
            if !(200..300).contains(&status) {
                let text = read_bounded(res, 64 * 1024).await.unwrap_or_default();
                return Err(McpError::Http {
                    status,
                    message: format!(
                        "Error POSTing to endpoint (HTTP {status}){}",
                        if text.is_empty() {
                            String::new()
                        } else {
                            format!(": {}", clip300(&text))
                        }
                    ),
                });
            }
            break;
        }
        let Some(waiter) = waiter else {
            return Ok(None);
        };
        let answer = waiter.await.unwrap_or_else(|_| {
            Err(McpError::Protocol(
                "the MCP server ended the SSE stream".into(),
            ))
        })?;
        result_of(&answer).map(Some)
    }

    // ── stdio ──

    /// Start the server's process and the task that reads its stdout. The task holds no handle
    /// of the transport: when the last one is dropped the process is killed and the task ends.
    fn open_stdio(&self) -> Result<(), McpError> {
        let command = self.inner.cfg.stdio.as_ref().expect("a stdio transport");
        let (process, stdout, stderr) = StdioProcess::spawn(command)?;
        *self.inner.process.lock().unwrap() = Some(process);
        if let Some(stderr) = stderr {
            tokio::spawn(crate::mcp::stdio::drain_stderr(
                stderr,
                self.inner.cfg.log.clone(),
            ));
        }
        let weak = Arc::downgrade(&self.inner);
        let max = self.inner.cfg.max_message_bytes;
        tokio::spawn(read_stdio(weak, stdout, max));
        Ok(())
    }

    /// Connect over stdio. `Auto` and `Modern` ask `server/discover` of a SECOND, short-lived
    /// process started from the same command (a server that exits on a request it does not know
    /// must not take the session's process with it), its stderr discarded; the session's
    /// process starts once, after the revision is known.
    async fn connect_stdio(&self, mode: McpProtocolMode) -> Result<McpHandshake, McpError> {
        let mut discovered = None;
        if mode != McpProtocolMode::Legacy {
            let mut cfg = self.inner.cfg.clone();
            if let Some(c) = &mut cfg.stdio {
                c.stderr = crate::mcp::stdio::McpStdioStderr::Discard;
            }
            cfg.log = None;
            let wait = cfg.probe_timeout_ms;
            let sibling = McpTransport::new(cfg);
            let asked = async {
                sibling.open_stdio()?;
                sibling.set_era(true, MCP_MODERN_PROTOCOL_VERSION);
                let opts = McpRequestOptions {
                    timeout_ms: Some(wait),
                    ..Default::default()
                };
                sibling.request("server/discover", None, opts).await
            };
            let answer = tokio::select! {
                _ = self.inner.closed.cancelled() => Err(McpError::Closed),
                a = asked => a,
            };
            // Reaped before anything else happens, whatever it answered.
            sibling.inner.closed.cancel();
            let process = sibling.inner.process.lock().unwrap().clone();
            if let Some(process) = process {
                process.shutdown(0).await;
            }
            let refusal = match answer {
                Ok(d)
                    if d.get("supportedVersions")
                        .and_then(Value::as_array)
                        .is_some_and(|v| v.iter().any(|x| x == MCP_MODERN_PROTOCOL_VERSION)) =>
                {
                    discovered = Some(d);
                    None
                }
                Ok(_) => Some("not offered".to_string()),
                Err(
                    e @ (McpError::Closed | McpError::MessageTooLarge(_) | McpError::Config(_)),
                ) => {
                    return Err(e);
                }
                Err(e) => Some(e.to_string()),
            };
            if let Some(refusal) = refusal {
                if mode == McpProtocolMode::Modern {
                    return Err(McpError::Protocol(format!(
                        "The server did not offer protocol {MCP_MODERN_PROTOCOL_VERSION} ({refusal}) - {MCP_MODERN_REFUSED_HINT}"
                    )));
                }
                self.log(
                    "info",
                    &format!("version probe (server/discover) - {refusal}"),
                );
            }
        }
        if self.is_closed() {
            return Err(McpError::Closed);
        }
        self.open_stdio()?;
        let Some(d) = discovered else {
            return self.legacy_handshake().await;
        };
        self.set_era(true, MCP_MODERN_PROTOCOL_VERSION);
        Ok(McpHandshake {
            era: "modern",
            version: MCP_MODERN_PROTOCOL_VERSION.to_string(),
            capabilities: object(d.get("capabilities")),
            instructions: d
                .get("instructions")
                .and_then(Value::as_str)
                .map(str::to_string),
            server_info: d
                .get("_meta")
                .and_then(|m| m.get("io.modelcontextprotocol/serverInfo"))
                .filter(|v| v.is_object())
                .cloned(),
        })
    }

    /// Write one message as a line; a request's response is read off the process's stdout. A
    /// process that has ended fails the call: nothing is started again and nothing is sent
    /// twice.
    async fn post_stdio(
        &self,
        encoded: String,
        expect_id: Option<&Value>,
    ) -> Result<Option<Map<String, Value>>, McpError> {
        let process = self.inner.process.lock().unwrap().clone();
        let process = process.ok_or_else(|| McpError::Protocol("Not connected".into()))?;
        let key = expect_id.map(id_key);
        let waiter = key.as_ref().map(|key| {
            let (tx, rx) = oneshot::channel();
            self.inner.waiting.lock().unwrap().insert(key.clone(), tx);
            rx
        });
        struct Forget<'a>(&'a Inner, Option<String>);
        impl Drop for Forget<'_> {
            fn drop(&mut self) {
                if let Some(key) = &self.1 {
                    self.0.waiting.lock().unwrap().remove(key);
                }
            }
        }
        let _forget = Forget(&self.inner, key);
        // After the waiter is in place: a process that ended before it could not fail it.
        if let Some(why) = process.ended() {
            return Err(McpError::Network(format!(
                "Not connected: {why}; the call was not sent"
            )));
        }
        process.write_line(&encoded).await?;
        let Some(waiter) = waiter else {
            return Ok(None);
        };
        let answer = waiter.await.unwrap_or_else(|_| {
            Err(McpError::Network(
                "the MCP server process ended; the call was not sent again".into(),
            ))
        })?;
        result_of(&answer).map(Some)
    }

    /// One line of the process's stdout. A line that is not a JSON-RPC message (a banner, a
    /// debug line of a dev runner) is passed over.
    fn on_stdio_line(&self, line: &str) {
        let Ok(decoded) = serde_json::from_str::<Value>(line) else {
            return;
        };
        let one = [decoded.clone()];
        let mut notices = vec![];
        for msg in decoded.as_array().map(Vec::as_slice).unwrap_or(&one) {
            if !msg.is_object() {
                continue;
            }
            let id = msg.get("id").filter(|v| !v.is_null());
            match (msg.get("method"), id) {
                (None, Some(id)) => {
                    let waiter = self.inner.waiting.lock().unwrap().remove(&id_key(id));
                    if let Some(w) = waiter {
                        let _ = w.send(Ok(msg.clone()));
                    }
                }
                (Some(_), _) if !self.take_listen_notice(msg) => notices.push(msg.clone()),
                _ => {}
            }
        }
        if !notices.is_empty() {
            self.dispatch(&Value::Array(notices), None);
        }
    }

    // ── the 2025 GET stream ──

    /// Open the server's notice stream (the 2025 revisions' GET), and open it again when it ends
    /// (resumed with `Last-Event-ID`). A server that answers 405 offers none.
    pub fn open_notice_stream(&self) {
        // Over stdio a notice comes down the pipe: there is no stream to open.
        if self.era() != "legacy"
            || self.is_closed()
            || self.inner.cfg.sse
            || self.inner.cfg.stdio.is_some()
        {
            return;
        }
        let me = self.clone();
        tokio::spawn(async move {
            let options = me.inner.cfg.reconnection;
            let mut attempts: u32 = 0;
            loop {
                let mut retry_hint = None;
                let why = tokio::select! {
                    _ = me.inner.closed.cancelled() => return,
                    r = me.read_notices(&mut attempts, &mut retry_hint) => match r {
                        Ok(true) => "the notice stream ended".to_string(),
                        Ok(false) => return,
                        Err(e) => format!("the notice stream failed - {e}"),
                    },
                };
                if attempts >= options.max_retries {
                    me.log("warn", &format!("{why}; gave up after {attempts} attempts"));
                    return;
                }
                let delay =
                    retry_hint.unwrap_or_else(|| mcp_sse_reconnect_delay(&options, attempts));
                attempts += 1;
                me.log("info", &format!("{why}; reconnecting in {delay} ms"));
                tokio::select! {
                    _ = me.inner.closed.cancelled() => return,
                    _ = tokio::time::sleep(Duration::from_millis(delay)) => {}
                }
            }
        });
    }

    /// One life of the notice stream: `Ok(false)` when the server offers none (405).
    async fn read_notices(
        &self,
        attempts: &mut u32,
        retry_hint: &mut Option<u64>,
    ) -> Result<bool, McpError> {
        let token = self.token().await?;
        let mut headers = self.inner.cfg.headers.clone();
        headers.push(("accept".into(), "text/event-stream".into()));
        {
            let s = self.inner.state.lock().unwrap();
            if !s.version.is_empty() {
                headers.push(("mcp-protocol-version".into(), s.version.clone()));
            }
            if let Some(sid) = &s.session_id {
                headers.push(("mcp-session-id".into(), sid.clone()));
            }
            if let Some(last) = &s.last_event_id {
                headers.push(("last-event-id".into(), last.clone()));
            }
        }
        if let Some(token) = token {
            headers.push(("authorization".into(), format!("Bearer {token}")));
        }
        let mut res = self
            .send(reqwest::Method::GET, &self.inner.cfg.url, headers, None)
            .await?;
        let status = res.status().as_u16();
        if status == 405 {
            return Ok(false);
        }
        if !(200..300).contains(&status) {
            return Err(McpError::Http {
                status,
                message: format!("HTTP {status}"),
            });
        }
        *attempts = 0;
        let mut reader = EventReader::new(self.inner.cfg.max_message_bytes);
        loop {
            let (events, done) = match res.chunk().await {
                Ok(Some(chunk)) => (reader.push(&chunk)?, false),
                Ok(None) => (reader.finish()?, true),
                Err(e) => return Err(McpError::Network(e.without_url().to_string())),
            };
            for ev in events {
                if let Some(id) = &ev.id {
                    self.inner.state.lock().unwrap().last_event_id = Some(id.clone());
                }
                if ev.retry.is_some() {
                    *retry_hint = ev.retry;
                }
                match decode(&ev.data) {
                    Ok(d) => {
                        self.dispatch(&d, None);
                    }
                    Err(e) => self.log("warn", &format!("notice stream: {e}")),
                }
            }
            if done {
                return Ok(true);
            }
        }
    }

    // ── the 2026-07-28 listen stream ──

    /// Open a `subscriptions/listen` stream for `filter`; answers once the server acknowledged
    /// it. `cancel` ends the stream (its `closed` is then `local`).
    pub async fn listen(
        &self,
        filter: Value,
        cancel: CancellationToken,
        ack_timeout_ms: u64,
    ) -> Result<McpListenSubscription, McpError> {
        let id = format!(
            "listen:{}",
            self.inner.listen_seq.fetch_add(1, Ordering::Relaxed)
        );
        if self.inner.cfg.stdio.is_some() {
            return self.listen_stdio(id, filter, cancel, ack_timeout_ms).await;
        }
        let body = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": "subscriptions/listen",
            "params": self.with_meta(Some(&json!({"notifications": filter}))),
        })
        .to_string();
        let (ack_tx, ack_rx) = oneshot::channel::<Result<Map<String, Value>, McpError>>();
        let (closed_tx, closed_rx) = oneshot::channel::<&'static str>();
        let me = self.clone();
        let stop = cancel.clone();
        tokio::spawn(async move {
            let mut ack = Some(ack_tx);
            let run = me.read_listen(&id, body, &mut ack);
            let outcome = tokio::select! {
                _ = stop.cancelled() => Err(McpError::aborted()),
                _ = me.inner.closed.cancelled() => Err(McpError::Closed),
                r = run => r,
            };
            let local = stop.is_cancelled() || me.is_closed();
            let cause = match &outcome {
                Ok(true) => "graceful",
                _ if local => "local",
                _ => "remote",
            };
            if let Some(tx) = ack.take() {
                let _ = tx.send(Err(outcome.err().unwrap_or_else(|| {
                    McpError::Protocol(
                        "subscriptions/listen ended before it was acknowledged".into(),
                    )
                })));
            }
            let _ = closed_tx.send(cause);
        });
        let honored = tokio::select! {
            a = ack_rx => a.unwrap_or(Err(McpError::Closed)),
            _ = tokio::time::sleep(Duration::from_millis(ack_timeout_ms)) => {
                cancel.cancel();
                Err(McpError::Timeout(format!(
                    "subscriptions/listen was not acknowledged in {ack_timeout_ms} ms"
                )))
            }
        }?;
        Ok(McpListenSubscription {
            honored_filter: honored,
            closed: closed_rx,
        })
    }

    /// stdio (the MCP SDK's `listen` over a pipe): the request is a line like any other; the
    /// server acknowledges it with `notifications/subscriptions/acknowledged` naming the
    /// subscription (`_meta["io.modelcontextprotocol/subscriptionId"]`), its notices come down
    /// the pipe to the notice handler, and it ends the subscription with its result or with
    /// `notifications/cancelled` for its id. This side ends it with `notifications/cancelled`.
    async fn listen_stdio(
        &self,
        id: String,
        filter: Value,
        cancel: CancellationToken,
        ack_timeout_ms: u64,
    ) -> Result<McpListenSubscription, McpError> {
        let process = self.inner.process.lock().unwrap().clone();
        let process = process.ok_or_else(|| McpError::Protocol("Not connected".into()))?;
        let key = id_key(&Value::String(id.clone()));
        let (ack_tx, ack_rx) = oneshot::channel::<Map<String, Value>>();
        let (end_tx, end_rx) = oneshot::channel::<()>();
        let (done_tx, done_rx) = oneshot::channel::<Result<Value, McpError>>();
        self.inner
            .listen_acks
            .lock()
            .unwrap()
            .insert(id.clone(), ack_tx);
        self.inner
            .listen_ends
            .lock()
            .unwrap()
            .insert(id.clone(), end_tx);
        self.inner
            .waiting
            .lock()
            .unwrap()
            .insert(key.clone(), done_tx);
        let forget = |inner: &Inner| {
            inner.listen_acks.lock().unwrap().remove(&id);
            inner.listen_ends.lock().unwrap().remove(&id);
            inner.waiting.lock().unwrap().remove(&key);
        };
        let body = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": "subscriptions/listen",
            "params": self.with_meta(Some(&json!({"notifications": filter}))),
        })
        .to_string();
        let sent = match process.ended() {
            Some(why) => Err(McpError::Network(format!("Not connected: {why}"))),
            None => process.write_line(&body).await,
        };
        if let Err(e) = sent {
            forget(&self.inner);
            return Err(e);
        }
        // What ends the subscription, and the answer that came before the acknowledgement (an
        // error: the server refused it).
        let (refused_tx, refused_rx) = oneshot::channel::<McpError>();
        let (closed_tx, closed_rx) = oneshot::channel::<&'static str>();
        let me = self.clone();
        let stop = cancel.clone();
        let listen_id = id.clone();
        tokio::spawn(async move {
            let cause = tokio::select! {
                _ = stop.cancelled() => {
                    let _ = me
                        .notify("notifications/cancelled", Some(json!({"requestId": listen_id})))
                        .await;
                    "local"
                }
                _ = me.inner.closed.cancelled() => "local",
                _ = end_rx => "remote",
                answer = done_rx => match answer {
                    Ok(Ok(msg)) => {
                        if let Some(e) = msg.get("error").filter(|e| e.get("code").is_some()) {
                            let _ = refused_tx.send(rpc_error_of(e));
                        }
                        "graceful"
                    }
                    _ => "remote",
                },
            };
            me.inner.listen_acks.lock().unwrap().remove(&listen_id);
            me.inner.listen_ends.lock().unwrap().remove(&listen_id);
            me.inner
                .waiting
                .lock()
                .unwrap()
                .remove(&id_key(&Value::String(listen_id)));
            let _ = closed_tx.send(cause);
        });
        let honored = tokio::select! {
            a = ack_rx => a.map_err(|_| McpError::Protocol(
                "subscriptions/listen ended before it was acknowledged".into(),
            )),
            e = refused_rx => Err(e.unwrap_or_else(|_| McpError::Protocol(
                "subscriptions/listen ended before it was acknowledged".into(),
            ))),
            _ = tokio::time::sleep(Duration::from_millis(ack_timeout_ms)) => {
                cancel.cancel();
                Err(McpError::Timeout(format!(
                    "subscriptions/listen was not acknowledged in {ack_timeout_ms} ms"
                )))
            }
        };
        let honored = match honored {
            Ok(h) => h,
            Err(e) => {
                cancel.cancel();
                return Err(e);
            }
        };
        Ok(McpListenSubscription {
            honored_filter: honored,
            closed: closed_rx,
        })
    }

    /// stdio: a notice that belongs to a `subscriptions/listen` of this side (its
    /// acknowledgement, or the server ending it) - taken here, never passed on.
    fn take_listen_notice(&self, msg: &Value) -> bool {
        let method = msg.get("method").and_then(Value::as_str);
        let params = msg.get("params");
        match method {
            Some("notifications/subscriptions/acknowledged") => {
                let Some(id) = params
                    .and_then(|p| p.get("_meta"))
                    .and_then(|m| m.get("io.modelcontextprotocol/subscriptionId"))
                    .and_then(Value::as_str)
                else {
                    return false;
                };
                let Some(tx) = self.inner.listen_acks.lock().unwrap().remove(id) else {
                    return false;
                };
                let _ = tx.send(object(params.and_then(|p| p.get("notifications"))));
                true
            }
            Some("notifications/cancelled") => {
                let Some(id) = params
                    .and_then(|p| p.get("requestId"))
                    .and_then(Value::as_str)
                else {
                    return false;
                };
                let Some(tx) = self.inner.listen_ends.lock().unwrap().remove(id) else {
                    return false;
                };
                let _ = tx.send(());
                true
            }
            _ => false,
        }
    }

    /// `Ok(true)`: the server ended the stream with its result.
    async fn read_listen(
        &self,
        id: &str,
        body: String,
        ack: &mut Option<oneshot::Sender<Result<Map<String, Value>, McpError>>>,
    ) -> Result<bool, McpError> {
        let max = self.inner.cfg.max_message_bytes;
        let token = self.token().await?;
        let mut res = self
            .send(
                reqwest::Method::POST,
                &self.inner.cfg.url,
                self.headers_for("subscriptions/listen", None, token.as_deref()),
                Some(body),
            )
            .await?;
        let status = res.status().as_u16();
        let is_stream = res
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .is_some_and(|t| t.contains("text/event-stream"));
        let ok = (200..300).contains(&status);
        if !ok || !is_stream {
            let text = read_bounded(res, if ok { max } else { 64 * 1024 })
                .await
                .unwrap_or_default();
            let err = serde_json::from_str::<Value>(&text).ok();
            if let Some(e) = err
                .as_ref()
                .and_then(|v| v.get("error"))
                .filter(|e| e.get("code").is_some_and(Value::is_i64))
            {
                return Err(rpc_error_of(e));
            }
            return Err(if ok {
                McpError::Protocol("subscriptions/listen was not answered with a stream".into())
            } else {
                McpError::Http {
                    status,
                    message: format!("HTTP {status}"),
                }
            });
        }
        let mut reader = EventReader::new(max);
        loop {
            let (events, done) = match res.chunk().await {
                Ok(Some(chunk)) => (reader.push(&chunk)?, false),
                Ok(None) => (reader.finish()?, true),
                Err(e) => return Err(McpError::Network(e.without_url().to_string())),
            };
            for ev in events {
                let msg = decode(&ev.data)?;
                if !msg.is_object() {
                    continue;
                }
                if msg.get("method").and_then(Value::as_str)
                    == Some("notifications/subscriptions/acknowledged")
                {
                    if let Some(tx) = ack.take() {
                        let _ = tx.send(Ok(object(
                            msg.get("params").and_then(|p| p.get("notifications")),
                        )));
                    }
                    continue;
                }
                if msg.get("id").is_some_and(|v| id_key(v) == id) {
                    if let (Some(tx), Some(e)) = (
                        ack.take(),
                        msg.get("error").filter(|e| e.get("code").is_some()),
                    ) {
                        let _ = tx.send(Err(rpc_error_of(e)));
                    }
                    return Ok(true);
                }
                self.dispatch(&msg, None);
            }
            if done {
                return Ok(false);
            }
        }
    }

    /// Close the connection: every request and stream given up; a 2025 session is ended with a
    /// DELETE (best effort).
    pub async fn close(&self) {
        if self.is_closed() {
            return;
        }
        self.inner.closed.cancel();
        self.fail_sse(&McpError::Closed);
        if self.inner.cfg.stdio.is_some() {
            let process = self.inner.process.lock().unwrap().clone();
            if let Some(process) = process {
                process
                    .shutdown(crate::mcp::stdio::MCP_STDIO_CLOSE_GRACE_MS)
                    .await;
            }
            self.log("info", "transport closed");
            return;
        }
        let (session, version) = {
            let s = self.inner.state.lock().unwrap();
            (
                s.session_id.clone().filter(|_| !s.modern),
                s.version.clone(),
            )
        };
        if let (Some(session), false) = (session, self.inner.cfg.sse) {
            let delete = async {
                let token = self.token().await.ok().flatten();
                let mut headers = self.inner.cfg.headers.clone();
                headers.push(("mcp-session-id".into(), session));
                if !version.is_empty() {
                    headers.push(("mcp-protocol-version".into(), version));
                }
                if let Some(token) = token {
                    headers.push(("authorization".into(), format!("Bearer {token}")));
                }
                let _ = self
                    .send(reqwest::Method::DELETE, &self.inner.cfg.url, headers, None)
                    .await;
            };
            let _ = tokio::time::timeout(Duration::from_millis(5000), delete).await;
        }
        self.log("info", "transport closed");
    }
}

/// Read a stdio server's stdout until it ends: every line a message, none past the bound. The
/// end of the stream is the end of the process - every call waiting on it fails, and the
/// process is not started again.
async fn read_stdio(weak: Weak<Inner>, mut stdout: tokio::process::ChildStdout, max: usize) {
    use tokio::io::AsyncReadExt;
    let mut reader = LineReader::new(max);
    let mut chunk = vec![0u8; 64 * 1024];
    let ended = loop {
        let n = match stdout.read(&mut chunk).await {
            Ok(0) => break None,
            Ok(n) => n,
            Err(e) => {
                break Some(McpError::Network(format!(
                    "the MCP server's stdout failed: {e}"
                )));
            }
        };
        let Some(inner) = weak.upgrade() else { return };
        let me = McpTransport { inner };
        match reader.push(&chunk[..n]) {
            Ok(lines) => lines.iter().for_each(|line| me.on_stdio_line(line)),
            Err(e) => break Some(e),
        }
    };
    let Some(inner) = weak.upgrade() else { return };
    let me = McpTransport { inner };
    let process = me.inner.process.lock().unwrap().clone();
    let Some(process) = process else { return };
    // A message past the bound: the stream cannot be followed any further, so the process goes.
    let too_large = matches!(ended, Some(McpError::MessageTooLarge(_)));
    if too_large {
        process.kill();
    }
    let why = process.mark_ended(too_large).await;
    let error = ended.unwrap_or_else(|| {
        McpError::Network(format!("{why}; a call in flight was not sent again"))
    });
    if !me.is_closed() {
        me.log("warn", &format!("transport closed - {error}"));
    }
    me.fail_sse(&error);
}

fn result_of(response: &Value) -> Result<Map<String, Value>, McpError> {
    if let Some(err) = response.get("error").filter(|e| e.is_object()) {
        return Err(rpc_error_of(err));
    }
    Ok(object(response.get("result")))
}

/// A request a caller makes of a server (`tools/call`, `resources/read`, ...): what the skills
/// client and the connector need of a transport.
pub type McpRequestFn = Arc<
    dyn Fn(
            String,
            Option<Value>,
            McpRequestOptions,
        ) -> BoxFuture<'static, Result<Map<String, Value>, McpError>>
        + Send
        + Sync,
>;
