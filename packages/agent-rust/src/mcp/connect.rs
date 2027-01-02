//! Remote MCP servers over HTTP as the agent's tools (`mcp/http.ts`'s `connectMcpHttp`): servers
//! connect concurrently, each under its own deadline; every tool of `tools/list` (all pages, up
//! to [`MAX_TOOL_LIST_PAGES`]) is mounted as `server__tool` (sanitized, at most 64 characters,
//! `_2`... on a clash - never dropped silently, never another server's key); `readOnlyHint`
//! passes the consent gate in 'ask-writes'; a result that breaks its tool's `outputSchema` is
//! passed on with a note; an `isError` result is a failed call; structured content reaches the
//! model once. `refresh_server` re-lists one server; `close` ends every stream and session.

use crate::mcp::elicitation::{
    MCP_ELICITATION_TIMEOUT_MAX_MS, McpElicitationCallInfo, McpElicitationDeps,
    McpElicitationHandler, McpElicitationOptions, McpElicitationResult, McpElicitationSession,
    McpServerRequests, McpToolCallLeg, resolve_mcp_elicitation_options,
};
use crate::mcp::enterprise::{McpEnterpriseOAuthProvider, McpEnterpriseTransportAuth};
use crate::mcp::listen::{McpListenOpen, McpListenSupervisor};
use crate::mcp::oauth::{
    McpAuthOptions, McpAuthResult, McpOAuthProvider, McpOAuthTransportAuth,
    assert_secure_oauth_url, mcp_auth_after,
};
use crate::mcp::sampling::{McpRoot, McpSampler, McpSamplingOptions, check_mcp_roots};
use crate::mcp::shared::{
    McpHttpTransport, McpProtocolMode, McpServerInstructions, McpServerProtocol,
    check_sse_protocol, clean_mcp_instructions, drop_structured_duplicates, flatten_content,
    is_structured_content, mark_mcp_tool, mcp_input_required_message, output_schema_note,
    with_structured_content,
};
use crate::mcp::skills::{
    MCP_SKILLS_EXTENSION, McpSkillCatalog, McpSkillsOptions, mcp_skills_capability_of,
};
use crate::mcp::sse_reconnect::{
    McpReconnectionOptions, McpSseReconnect, McpSseReconnector, McpSseState,
    mcp_sse_reconnection_of, sse_unavailable,
};
use crate::mcp::stdio::{MCP_STDIO_PROBE_TIMEOUT_MS, McpStdioCommand};
use crate::mcp::transport::{
    MCP_DEFAULT_REQUEST_TIMEOUT_MS, MCP_LISTEN_ACK_TIMEOUT_MS, McpError, McpHttpClientBuilder,
    McpLog, McpRequestOptions, McpTransport, McpTransportAuth, McpTransportConfig, mcp_http_client,
    mcp_http_client_with,
};
use crate::tools::schema::validate_json_schema;
use crate::tools::tool::{AgentTool, ToolCallContext, ToolSet};
use futures::future::{BoxFuture, join_all};
use indexmap::IndexMap;
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};
use tokio_util::sync::CancellationToken;
use url::Url;

type Json = Map<String, Value>;

/// Headers made at connect time (a rotating bearer).
pub type McpGetHeaders =
    Arc<dyn Fn() -> BoxFuture<'static, Result<Vec<(String, String)>, String>> + Send + Sync>;

/// A server's authorization (`authProvider`).
#[derive(Clone)]
pub enum McpAuth {
    /// OAuth 2.1 (see `oauth.rs`): its token is sent, refreshed on a 401 and before the connect
    /// when it has expired; when a person must sign in, the server reports
    /// `needs_authorization`.
    OAuth(Arc<McpOAuthProvider>),
    /// Enterprise-managed authorization (ID-JAG, no human step): its extension is declared, the
    /// token is got before the connect when there is none and again on a 401, and a refusal by
    /// the IdP or the authorization server fails the server with the error that names who
    /// refused.
    Enterprise(Arc<McpEnterpriseOAuthProvider>),
}

/// One server of [`connect_mcp_http`].
#[derive(Clone, Default)]
pub struct McpHttpServerConfig {
    pub url: String,
    /// Static headers (a token you already hold).
    pub headers: Option<Vec<(String, String)>>,
    /// Headers made at connect time. Not with `headers`.
    pub get_headers: Option<McpGetHeaders>,
    pub auth: Option<McpAuth>,
    /// Give up on this server after this many ms of connect + listing.
    pub connect_timeout_ms: Option<u64>,
    /// The deadline of one request (default 60 s).
    pub request_timeout_ms: Option<u64>,
    /// `Legacy` (default), `Auto` or `Modern`.
    pub protocol: McpProtocolMode,
    /// Streamable HTTP (default) or the deprecated HTTP+SSE transport; with the latter
    /// `protocol` must be `Legacy`.
    pub transport: McpHttpTransport,
    /// EXPERIMENTAL (the Skills extension is Beta): load the skills this server serves into the
    /// agent's skills catalog, as `<server>/<skill>`. Needs `protocol` `Auto` or `Modern`.
    pub skills: Option<McpSkillsOptions>,
    /// The reconnect backoff, over the defaults (1 s, x1.5, at most 30 s, 5 attempts).
    pub reconnection: Option<McpReconnectionOptions>,
    /// The Node core's `fetch`: a host's hand in the HTTP client of every request to this
    /// server and of its OAuth / enterprise flow (a proxy, mTLS, root certificates,
    /// instrumentation). A redirect is never followed, whatever it sets.
    pub http_client: Option<McpHttpClientBuilder>,
    /// The roots this server may see (`roots/list`): `file://` URIs of local absolute paths,
    /// checked when it connects. Without it the capability is NOT declared.
    pub roots: Option<Vec<McpRoot>>,
}

impl McpHttpServerConfig {
    pub fn new(url: impl Into<String>) -> Self {
        McpHttpServerConfig {
            url: url.into(),
            ..Default::default()
        }
    }
}

/// A local MCP server started as a child process: JSON-RPC over its stdin and stdout, one
/// message a line. Its stderr is inherited by default, so the server's log shows in the host's
/// terminal (`stderr`: discarded, or into `on_log`, bounded).
///
/// The command is an executable and `args` its argv, handed to the system as they are - never
/// a shell's line. The process does NOT get this process's environment: only the short list
/// in [`crate::mcp::MCP_STDIO_INHERITED_ENV`] (`PATH`, `HOME`, ...) with `env` over it. It is
/// killed when the connection closes or is dropped. A process that ends is not started again:
/// its calls fail (one in flight is never sent twice) until the host connects again.
#[derive(Clone, Default, Debug)]
pub struct McpStdioServerConfig {
    pub command: String,
    pub args: Vec<String>,
    pub env: Option<Vec<(String, String)>>,
    pub cwd: Option<std::path::PathBuf>,
    /// See [`McpHttpServerConfig::connect_timeout_ms`].
    pub connect_timeout_ms: Option<u64>,
    /// The deadline of one request (default 60 s).
    pub request_timeout_ms: Option<u64>,
    /// Where the process's stderr goes (default: inherited, as in the Node core).
    pub stderr: crate::mcp::McpStdioStderr,
    /// See [`McpHttpServerConfig::protocol`]. `Auto` and `Modern` ask on a SECOND, short-lived
    /// process started from the same command (a server that exits on a request it does not
    /// know must not take the session's process with it): the command runs twice per connect.
    pub protocol: McpProtocolMode,
    /// See [`McpHttpServerConfig::skills`].
    pub skills: Option<McpSkillsOptions>,
    /// See [`McpHttpServerConfig::roots`].
    pub roots: Option<Vec<McpRoot>>,
}

impl McpStdioServerConfig {
    pub fn new(
        command: impl Into<String>,
        args: impl IntoIterator<Item = impl Into<String>>,
    ) -> Self {
        McpStdioServerConfig {
            command: command.into(),
            args: args.into_iter().map(Into::into).collect(),
            ..Default::default()
        }
    }
}

/// One server of [`connect_mcp_servers`] and of `AgentConfig.mcp_servers`: remote, or local.
#[derive(Clone)]
pub enum McpServerConfig {
    Http(McpHttpServerConfig),
    Stdio(McpStdioServerConfig),
}

impl From<McpHttpServerConfig> for McpServerConfig {
    fn from(cfg: McpHttpServerConfig) -> Self {
        McpServerConfig::Http(cfg)
    }
}

impl From<McpStdioServerConfig> for McpServerConfig {
    fn from(cfg: McpStdioServerConfig) -> Self {
        McpServerConfig::Stdio(cfg)
    }
}

impl McpServerConfig {
    pub fn protocol(&self) -> McpProtocolMode {
        match self {
            McpServerConfig::Http(c) => c.protocol,
            McpServerConfig::Stdio(c) => c.protocol,
        }
    }

    pub fn skills(&self) -> Option<McpSkillsOptions> {
        match self {
            McpServerConfig::Http(c) => c.skills,
            McpServerConfig::Stdio(c) => c.skills,
        }
    }

    pub fn roots(&self) -> Option<&[McpRoot]> {
        match self {
            McpServerConfig::Http(c) => c.roots.as_deref(),
            McpServerConfig::Stdio(c) => c.roots.as_deref(),
        }
    }

    pub fn connect_timeout_ms(&self) -> Option<u64> {
        match self {
            McpServerConfig::Http(c) => c.connect_timeout_ms,
            McpServerConfig::Stdio(c) => c.connect_timeout_ms,
        }
    }

    pub fn request_timeout_ms(&self) -> Option<u64> {
        match self {
            McpServerConfig::Http(c) => c.request_timeout_ms,
            McpServerConfig::Stdio(c) => c.request_timeout_ms,
        }
    }
}

/// A mounted tool, for a catalogue.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct McpCatalogEntry {
    pub name: String,
    pub description: String,
    pub server: String,
    pub read_only: bool,
}

/// A tool a server listed, as a host may show it: every tool of `tools/list`, mounted or not.
/// Its text is the server's: show it as text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct McpListedTool {
    pub server: String,
    pub name: String,
    /// The name the consent rules match: the key it is mounted under, or one of its own.
    pub key: String,
    pub mounted: bool,
    pub title: Option<String>,
    pub description: String,
    pub read_only: bool,
    /// MCP's reading of `destructiveHint`: true for a tool that is not read-only unless the
    /// server says `false`.
    pub destructive: bool,
}

/// One server's connect outcome.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct McpServerResult {
    pub name: String,
    pub connected: bool,
    pub error: Option<String>,
    /// The server demands OAuth and there is no usable token: the provider's
    /// `authorization_url` holds the page to send the person to; connect again once they are
    /// back.
    pub needs_authorization: bool,
}

/// Options of [`connect_mcp_http`].
#[derive(Clone, Default)]
pub struct ConnectMcpOptions {
    pub client_name: Option<String>,
    pub client_version: Option<String>,
    pub on_log: Option<McpLog>,
    /// A server announced a tool list change (`notifications/tools/list_changed`; on 2026-07-28
    /// over a `subscriptions/listen` stream opened only when this is given). Call
    /// `refresh_server(name)` and hand the new `tools()` to the agent.
    pub on_tools_changed: Option<Arc<dyn Fn(&str) + Send + Sync>>,
    /// Per-server deadline for connect + listing (default 30 000 ms).
    pub connect_timeout_ms: Option<u64>,
    /// MCP elicitation: a server may ask the user for input in the middle of a tool call (a
    /// form, or - with `elicitation.url` - a link), and this callback answers. The HOST decides,
    /// never the model. Without it the capability is NOT declared and no server can ask. The
    /// events `mcp.elicitation-requested` / `mcp.elicitation-answered` are emitted into the run
    /// (the answered one names the fields sent, never their values).
    pub on_elicitation: Option<McpElicitationHandler>,
    /// The limits of `on_elicitation` (see [`McpElicitationOptions`]).
    pub elicitation: Option<McpElicitationOptions>,
    /// MCP sampling: a server may ask the client's model for a completion
    /// (`sampling/createMessage`), each time with the host's consent (see
    /// [`McpSamplingOptions`]). Without it, or without a model, the capability is NOT declared.
    pub sampling: Option<McpSamplingOptions>,
    /// The host's redaction of a tool's result (`outputSanitizer`, see
    /// [`crate::config::OutputSanitizer`]): the raw content and the structured content, each in a
    /// call of its own, before the content is flattened. Whether the call failed is read first.
    pub output_sanitizer: Option<crate::config::OutputSanitizer>,
    /// The host's redaction of a tool's arguments before they are sent (`inputSanitizer`, see
    /// [`crate::config::InputSanitizer`]): what it returns is sent (anything but an object as
    /// `{"value": ...}`); a sanitizer that fails sends `{"_redacted": "inputSanitizer failed"}`.
    pub input_sanitizer: Option<crate::config::InputSanitizer>,
}

/// Hard stop for a server whose pagination never ends.
pub const MAX_TOOL_LIST_PAGES: usize = 100;
/// The longest name a tool is mounted under.
pub const MAX_TOOL_NAME_LENGTH: usize = 64;
const OUTPUT_SCHEMA_ERROR_MAX_CHARS: usize = 200;
const DEFAULT_CONNECT_TIMEOUT_MS: u64 = 30_000;

/// A name in the alphabet every provider takes for a tool.
pub fn sanitize_mcp_name(s: &str) -> String {
    s.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

/// `base`, or `base_2`... when taken (cut to keep the length); `None` when nothing is free.
pub fn unique_mcp_tool_key(base: &str, taken: &dyn Fn(&str) -> bool) -> Option<String> {
    if !taken(base) {
        return Some(base.to_string());
    }
    let max = base.len().max(MAX_TOOL_NAME_LENGTH);
    for n in 2..100 {
        let suffix = format!("_{n}");
        let cut = max - suffix.len();
        let head = if base.len() > cut { &base[..cut] } else { base };
        let candidate = format!("{head}{suffix}");
        if !taken(&candidate) {
            return Some(candidate);
        }
    }
    None
}

/// Every tool of a server, following `nextCursor` (up to [`MAX_TOOL_LIST_PAGES`]; a repeated
/// cursor ends the walk). The flag says the walk was cut at the cap.
pub async fn list_all_tools(transport: &McpTransport) -> Result<(Vec<Json>, bool), McpError> {
    let mut all = vec![];
    let mut cursor: Option<String> = None;
    let mut seen = HashSet::new();
    for _ in 0..MAX_TOOL_LIST_PAGES {
        let params = cursor.as_ref().map(|c| json!({"cursor": c}));
        let res = transport
            .request("tools/list", params, McpRequestOptions::default())
            .await?;
        if let Some(tools) = res.get("tools").and_then(Value::as_array) {
            for t in tools {
                if let Some(t) = t.as_object()
                    && t.get("name").is_some_and(Value::is_string)
                {
                    all.push(t.clone());
                }
            }
        }
        match res.get("nextCursor").and_then(Value::as_str) {
            Some(next) if !next.is_empty() && seen.insert(next.to_string()) => {
                cursor = Some(next.to_string());
            }
            _ => return Ok((all, false)),
        }
    }
    Ok((all, true))
}

/// Why a result does not follow its tool's `outputSchema`, or `None` when it does (the SDK's
/// rule and wording; an `isError` result is not checked).
pub fn output_schema_violation(tool_name: &str, result: &Json, schema: &Value) -> Option<String> {
    if result.get("isError") == Some(&Value::Bool(true)) {
        return None;
    }
    let Some(structured) = result.get("structuredContent").filter(|s| !s.is_null()) else {
        return Some(format!(
            "Tool {tool_name} has an output schema but did not return structured content"
        ));
    };
    validate_json_schema(schema, structured, "").map(|problem| {
        format!("Structured content does not match the tool's output schema: {problem}")
    })
}

#[derive(Default)]
struct Maps {
    transports: HashMap<String, (u64, McpTransport)>,
    tools: ToolSet,
    catalog: Vec<McpCatalogEntry>,
    listed: Vec<McpListedTool>,
    results: Vec<McpServerResult>,
    instructions: Vec<McpServerInstructions>,
    instructions_of: HashMap<String, String>,
    protocols: Vec<McpServerProtocol>,
    listeners: HashMap<String, Arc<McpListenSupervisor>>,
    mounted_keys: HashMap<String, Vec<String>>,
    unmounted_keys: HashMap<String, HashSet<String>>,
    skill_catalogs: HashMap<String, Arc<McpSkillCatalog>>,
    reconnectors: HashMap<String, McpSseReconnector>,
    mounted_listings: HashMap<String, String>,
}

struct Shared {
    servers: IndexMap<String, McpServerConfig>,
    opts: ConnectMcpOptions,
    client: reqwest::Client,
    log: McpLog,
    closed: AtomicBool,
    seq: AtomicU64,
    m: Mutex<Maps>,
    /// Per server, the elicitation side of its connection (and of its other requests: sampling,
    /// roots). Empty when none is offered.
    sessions: Mutex<HashMap<String, Arc<McpElicitationSession>>>,
    /// `opts.sampling`, resolved (an `Err`: its options cannot work - every server fails).
    sampler: std::result::Result<Option<Arc<McpSampler>>, String>,
    /// Cancelled at close: a server's request outside a tool call ends with it.
    idle: CancellationToken,
}

impl Shared {
    fn log(&self, level: &str, message: &str) {
        (self.log)(level, message)
    }

    fn wait_ms_of(&self, name: &str) -> u64 {
        self.servers
            .get(name)
            .and_then(McpServerConfig::connect_timeout_ms)
            .or(self.opts.connect_timeout_ms)
            .unwrap_or(DEFAULT_CONNECT_TIMEOUT_MS)
    }

    fn reconnector(&self, name: &str) -> Option<McpSseReconnector> {
        self.m.lock().unwrap().reconnectors.get(name).cloned()
    }

    fn transport(&self, name: &str) -> Option<McpTransport> {
        let m = self.m.lock().unwrap();
        m.transports.get(name).map(|(_, t)| t.clone())
    }

    /// The elicitation session of a server: `None` without `on_elicitation` - then nothing is
    /// declared and nobody is asked.
    /// The same with sampling and roots: a session is made when any of the three is offered to
    /// this server, and answers only what is.
    fn session_of(&self, name: &str) -> Option<Arc<McpElicitationSession>> {
        let sampler = self.sampler.clone().ok().flatten();
        let roots = self
            .servers
            .get(name)
            .and_then(McpServerConfig::roots)
            .and_then(|r| check_mcp_roots(name, r).ok());
        let elicit = self.opts.on_elicitation.is_some();
        if !elicit && sampler.is_none() && roots.is_none() {
            return None;
        }
        let handler = self.opts.on_elicitation.clone().unwrap_or_else(|| {
            // Never called: without `on_elicitation` the session refuses `elicitation/create`.
            Arc::new(|_, _| Box::pin(async { Ok(McpElicitationResult::Cancel) }))
        });
        let mut methods = vec![];
        if sampler.is_some() {
            methods.push("sampling/createMessage".to_string());
        }
        if roots.is_some() {
            methods.push("roots/list".to_string());
        }
        let others = (!methods.is_empty()).then(|| {
            let server = name.to_string();
            McpServerRequests {
                methods,
                answer: Arc::new(move |method, params, scope| {
                    let (server, sampler, roots) = (server.clone(), sampler.clone(), roots.clone());
                    Box::pin(async move {
                        match (method.as_str(), sampler, roots) {
                            ("sampling/createMessage", Some(sampler), _) => sampler
                                .answer(
                                    &server,
                                    scope.tool.as_deref(),
                                    params.as_ref(),
                                    &scope.clocks,
                                    &scope.cancel,
                                )
                                .await
                                .map_err(|e| e.rpc()),
                            ("roots/list", _, Some(roots)) => Ok(roots),
                            _ => Err((-32601, "Method not found".to_string())),
                        }
                    })
                }),
            }
        });
        let mut sessions = self.sessions.lock().unwrap();
        Some(
            sessions
                .entry(name.to_string())
                .or_insert_with(|| {
                    Arc::new(
                        McpElicitationSession::new(
                            name,
                            McpElicitationDeps {
                                handler,
                                options: resolve_mcp_elicitation_options(
                                    self.opts.elicitation.as_ref(),
                                ),
                                log: self.log.clone(),
                            },
                        )
                        .with_server_requests(elicit, others),
                    )
                })
                .clone(),
        )
    }

    fn warn_truncated(&self, name: &str) {
        self.log(
            "warn",
            &format!(
                "[mcp] {name}: tools/list still paginating after {MAX_TOOL_LIST_PAGES} pages; the rest of the tools are not mounted"
            ),
        );
    }
}

#[derive(Default)]
struct ServerConnect {
    id: u64,
    transport: Option<McpTransport>,
    instructions: Option<String>,
    protocol: Option<McpServerProtocol>,
    listed: Option<Vec<Json>>,
    listener: Option<Arc<McpListenSupervisor>>,
    skills: Option<Arc<McpSkillCatalog>>,
    error: Option<String>,
    needs_authorization: bool,
}

/// What an attempt made so far, where a timeout can reach it.
#[derive(Default)]
struct Opening {
    transport: Mutex<Option<McpTransport>>,
    listener: Mutex<Option<Arc<McpListenSupervisor>>>,
}

/// The HTTP side of a connect: the headers, the authorization and the address.
#[allow(clippy::type_complexity)]
async fn http_parts(
    shared: &Arc<Shared>,
    name: &str,
    cfg: &McpHttpServerConfig,
    client: &reqwest::Client,
) -> Result<
    (
        Url,
        Vec<(String, String)>,
        Option<Arc<dyn McpTransportAuth>>,
    ),
    McpError,
> {
    let log = |level: &str, message: &str| shared.log(level, message);
    if cfg.headers.is_some() && cfg.get_headers.is_some() {
        return Err(McpError::Config(format!(
            "MCP server \"{name}\": specify either headers or getHeaders, not both"
        )));
    }
    let headers = match &cfg.get_headers {
        Some(get) => get().await.map_err(McpError::Other)?,
        None => cfg.headers.clone().unwrap_or_default(),
    };
    let is_authorization = |k: &str| k.eq_ignore_ascii_case("authorization");
    let mut auth: Option<Arc<dyn McpTransportAuth>> = None;
    let url = match &cfg.auth {
        Some(provider) => {
            if headers.iter().any(|(k, _)| is_authorization(k)) {
                log(
                    "warn",
                    &format!(
                        "[mcp] {name}: an explicit Authorization header is not sent: the token comes from authProvider"
                    ),
                );
            }
            let url = assert_secure_oauth_url(&cfg.url, name)?;
            match provider {
                McpAuth::Enterprise(p) => {
                    // No human step and no refresh token (the ID-JAG replaces it): get the
                    // token now. A refusal by the IdP or the authorization server is final, so
                    // it fails this server with the error that names who refused. Only a
                    // discovery failure is left to the transport: the server's 401 may say
                    // where its metadata lives, or it may need no authorization at all.
                    if p.is_access_token_expired().await? {
                        match p
                            .authorize(client, shared.opts.on_log.as_ref(), None, None)
                            .await
                        {
                            Err(McpError::Enterprise(e)) if e.hop == "discovery" => {
                                log("info", &format!("[mcp] {name}: {}; continuing", e.message));
                            }
                            other => other?,
                        }
                    }
                    auth = Some(Arc::new(McpEnterpriseTransportAuth {
                        provider: p.clone(),
                        client: client.clone(),
                        on_log: shared.opts.on_log.clone(),
                    }));
                }
                McpAuth::OAuth(p) => {
                    // Read before the expiry check: a renewal made meanwhile then shows as a
                    // change.
                    let held = p.tokens().await.ok().flatten().unwrap_or_default();
                    if p.is_access_token_expired().await?
                        && held.get("refresh_token").is_some_and(Value::is_string)
                    {
                        let refresh = McpAuthOptions {
                            refresh_only: true,
                            ..Default::default()
                        };
                        let stale = held.get("access_token").and_then(Value::as_str);
                        match mcp_auth_after(p, client, refresh, stale).await {
                            Ok(McpAuthResult::Authorized) => {}
                            Ok(McpAuthResult::Redirect) => log(
                                "info",
                                &format!(
                                    "[mcp] {name}: the stored token could not be refreshed; a new authorization is needed"
                                ),
                            ),
                            Err(e) => log(
                                "info",
                                &format!(
                                    "[mcp] {name}: proactive token refresh failed ({e}); continuing"
                                ),
                            ),
                        }
                    }
                    auth = Some(Arc::new(McpOAuthTransportAuth {
                        provider: p.clone(),
                        client: client.clone(),
                    }));
                }
            }
            url
        }
        None => Url::parse(&cfg.url).map_err(|_| {
            McpError::Config(format!(
                "MCP server \"{name}\": \"{}\" is not a URL",
                cfg.url
            ))
        })?,
    };
    // The provider's token is set per request, and only for the server's own address: a host's
    // Authorization header is left out when a provider is given.
    let headers = headers
        .into_iter()
        .filter(|(k, _)| cfg.auth.is_none() || !is_authorization(k))
        .collect();
    Ok((url, headers, auth))
}

async fn attempt(
    shared: &Arc<Shared>,
    name: &str,
    server: &McpServerConfig,
    opening: &Opening,
    id: u64,
) -> Result<ServerConnect, McpError> {
    let log = |level: &str, message: &str| shared.log(level, message);
    let mode = server.protocol();
    let http = match server {
        McpServerConfig::Http(cfg) => Some(cfg),
        McpServerConfig::Stdio(_) => None,
    };
    if http.is_some_and(|c| c.transport == McpHttpTransport::Sse) {
        check_sse_protocol(mode, name).map_err(McpError::Config)?;
    }
    // `skills` (experimental): the Skills extension is written against 2026-07-28, so it is
    // declared only where that revision may be spoken.
    let skills_setting = server.skills();
    let skills_wanted = skills_setting.is_some() && mode != McpProtocolMode::Legacy;
    if skills_setting.is_some() && mode == McpProtocolMode::Legacy {
        log(
            "warn",
            &format!(
                "[mcp] {name}: skills: true needs protocol 'auto' or 'modern' (the Skills extension is written against 2026-07-28); no skills are requested"
            ),
        );
    }
    let mut tc = match server {
        McpServerConfig::Http(cfg) => {
            // The host's client for this server, or the shared one; neither follows a redirect.
            let client = match &cfg.http_client {
                Some(_) => mcp_http_client_with(cfg.http_client.as_ref())
                    .map_err(|e| McpError::Config(format!("MCP server \"{name}\": {e}")))?,
                None => shared.client.clone(),
            };
            let (url, headers, auth) = http_parts(shared, name, cfg, &client).await?;
            let mut tc = McpTransportConfig::new(url);
            tc.client = client;
            tc.headers = headers;
            tc.auth = auth;
            tc.sse = cfg.transport == McpHttpTransport::Sse;
            tc.reconnection = mcp_sse_reconnection_of(cfg.reconnection.as_ref());
            tc
        }
        McpServerConfig::Stdio(cfg) => {
            if cfg.command.is_empty() {
                return Err(McpError::Config(format!(
                    "MCP server \"{name}\": config must specify either a url (HTTP) or a command (stdio)"
                )));
            }
            // The command and its arguments as they are: an argv array, never a shell's line.
            let mut tc = McpTransportConfig::stdio(McpStdioCommand {
                command: cfg.command.clone(),
                args: cfg.args.clone(),
                env: cfg.env.clone().unwrap_or_default(),
                cwd: cfg.cwd.clone(),
                stderr: cfg.stderr,
            });
            // A silent server is a 2025 one, after this long.
            let budget = shared.wait_ms_of(name);
            tc.probe_timeout_ms = if budget > 0 {
                MCP_STDIO_PROBE_TIMEOUT_MS.min(budget / 2)
            } else {
                MCP_STDIO_PROBE_TIMEOUT_MS
            };
            tc
        }
    };
    let mut extensions = Json::new();
    if let Some(McpAuth::Enterprise(p)) = http.and_then(|c| c.auth.as_ref()) {
        extensions.insert(p.extension().to_string(), json!({}));
    }
    if skills_wanted {
        extensions.insert(MCP_SKILLS_EXTENSION.to_string(), json!({}));
    }
    // Sampling and roots: options that cannot work fail the server before anything is sent.
    if let Err(e) = &shared.sampler {
        return Err(McpError::Config(e.clone()));
    }
    if let Some(roots) = server.roots() {
        check_mcp_roots(name, roots).map_err(McpError::Config)?;
    }
    // Elicitation is declared only with a handler, sampling only with a model and the host's
    // consent callback, roots only with roots: what is not declared, a server cannot ask.
    let session = shared.session_of(name);
    let mut capabilities = Json::new();
    if let Some(session) = &session {
        if session.elicits() {
            capabilities.insert("elicitation".into(), session.capability());
        }
        if let Some(others) = session.server_requests() {
            for method in &others.methods {
                match method.as_str() {
                    "sampling/createMessage" => {
                        capabilities.insert("sampling".into(), json!({}));
                    }
                    "roots/list" => {
                        capabilities.insert("roots".into(), json!({}));
                    }
                    _ => {}
                }
            }
        }
    }
    if !extensions.is_empty() {
        capabilities.insert("extensions".into(), Value::Object(extensions));
    }
    tc.client_info = json!({
        "name": shared.opts.client_name.as_deref().unwrap_or("agent-rust"),
        "version": shared.opts.client_version.as_deref().unwrap_or("0.0.0"),
    });
    tc.capabilities = Value::Object(capabilities);
    tc.request_timeout_ms = server
        .request_timeout_ms()
        .unwrap_or(MCP_DEFAULT_REQUEST_TIMEOUT_MS);
    let (outer, prefix) = (shared.log.clone(), format!("[mcp] {name}: "));
    tc.log = Some(Arc::new(move |level: &str, message: &str| {
        outer(level, &format!("{prefix}{message}"))
    }));
    let t = McpTransport::new(tc);
    // 2025 revisions: the server's question is a request of its own.
    if let Some(session) = session {
        let idle = shared.idle.clone();
        t.set_request_handler(Arc::new(move |method: String, params: Value| {
            let (session, idle) = (session.clone(), idle.clone());
            Box::pin(async move {
                if method == "elicitation/create" && session.elicits() {
                    return session
                        .on_request(Some(&params))
                        .await
                        .map_err(|_| (-32603, "the client could not answer".to_string()));
                }
                match session.server_requests() {
                    Some(others) if others.methods.contains(&method) => {
                        // It names no call: the call in flight's clocks stand still meanwhile.
                        let scope = session.current_scope(&idle);
                        (others.answer)(method, Some(params), scope).await
                    }
                    _ => Err((-32601, "Method not found".to_string())),
                }
            })
        }));
    }
    {
        // A drop of the current transport's stream; a stale one's (a connect that failed, one
        // already replaced) is nobody's business. The connector is told first (it counts the
        // drop), then the transport is closed.
        let (weak, name) = (Arc::downgrade(shared), name.to_string());
        t.set_sse_dropped_handler(Arc::new(move |why: &str| {
            let Some(shared) = weak.upgrade() else { return };
            if shared.closed.load(Ordering::SeqCst) {
                return;
            }
            let (current, reconnector) = {
                let m = shared.m.lock().unwrap();
                (
                    m.transports
                        .get(&name)
                        .filter(|(tid, _)| *tid == id)
                        .map(|(_, t)| t.clone()),
                    m.reconnectors.get(&name).cloned(),
                )
            };
            if let Some(t) = current {
                if let Some(r) = reconnector {
                    r.dropped(why);
                }
                tokio::spawn(async move { t.close().await });
            }
        }));
    }
    *opening.transport.lock().unwrap() = Some(t.clone());

    let probe_blocked = AtomicBool::new(false);
    let on_blocked = || probe_blocked.store(true, Ordering::SeqCst);
    let hs = t.connect(mode, Some(&on_blocked)).await?;
    if mode != McpProtocolMode::Legacy {
        log(
            "info",
            &format!(
                "[mcp] {name}: protocol {} ({}; configured '{}')",
                hs.version,
                if hs.era == "modern" {
                    "modern: stateless, no session"
                } else {
                    "legacy: the initialize handshake"
                },
                mode.as_str()
            ),
        );
        if hs.era == "legacy" && probe_blocked.load(Ordering::SeqCst) {
            log(
                "warn",
                &format!(
                    "[mcp] {name}: the version probe (server/discover) was blocked before it reached the server, so the connection uses {}",
                    hs.version
                ),
            );
        }
    }
    // `skills`: only on 2026-07-28, and only from a server that declares it. Listed here;
    // nothing of a skill is read yet.
    let mut skills: Option<Arc<McpSkillCatalog>> = None;
    if skills_wanted {
        if hs.era != "modern" {
            log(
                "info",
                &format!(
                    "[mcp] {name}: skills: true, but the connection uses {} - the Skills extension needs 2026-07-28; no skills",
                    hs.version
                ),
            );
        } else if mcp_skills_capability_of(&hs.capabilities).is_none() {
            log(
                "info",
                &format!("[mcp] {name}: the server does not offer skills ({MCP_SKILLS_EXTENSION})"),
            );
        } else {
            let directory_read = mcp_skills_capability_of(&hs.capabilities)
                .and_then(|c| c.get("directoryRead"))
                == Some(&Value::Bool(true));
            // A skill that changed on the server (a directory read showed it): the host lists
            // the server's skills again between runs, as for a tool list change.
            let on_changed = shared.opts.on_tools_changed.clone().map(|notify| {
                let name = name.to_string();
                Arc::new(move || notify(&name)) as Arc<dyn Fn() + Send + Sync>
            });
            let catalog = Arc::new(McpSkillCatalog::new(
                name,
                t.clone(),
                shared.log.clone(),
                skills_setting.unwrap_or_default(),
                directory_read,
                on_changed,
            ));
            catalog.refresh().await;
            skills = Some(catalog);
        }
    }
    // Subscribe before the first list: a change in between is not lost.
    let mut listener = None;
    if let Some(notify) = shared.opts.on_tools_changed.clone() {
        let announce: Arc<dyn Fn() + Send + Sync> = {
            let name = name.to_string();
            Arc::new(move || notify(&name))
        };
        let with_skills = skills.is_some();
        let on_notice = announce.clone();
        t.set_notification_handler(Arc::new(move |method: &str, _: &Value| {
            // A change of the server's skills is a resource list change: the refresh re-lists
            // both.
            if method == "notifications/tools/list_changed"
                || (with_skills && method == "notifications/resources/list_changed")
            {
                on_notice();
            }
        }));
        if hs.era == "modern" {
            let changes = |of: &str| {
                hs.capabilities.get(of).and_then(|c| c.get("listChanged"))
                    == Some(&Value::Bool(true))
            };
            if changes("tools") {
                let mut filter = json!({"toolsListChanged": true});
                if with_skills && changes("resources") {
                    filter["resourcesListChanged"] = json!(true);
                }
                let lt = t.clone();
                let open: McpListenOpen = Arc::new(move |cancel: CancellationToken| {
                    let (lt, filter) = (lt.clone(), filter.clone());
                    Box::pin(
                        async move { lt.listen(filter, cancel, MCP_LISTEN_ACK_TIMEOUT_MS).await },
                    )
                });
                let l = Arc::new(McpListenSupervisor::new(
                    name,
                    open,
                    shared.log.clone(),
                    announce,
                ));
                *opening.listener.lock().unwrap() = Some(l.clone());
                l.start().await;
                listener = Some(l);
            } else {
                log(
                    "info",
                    &format!("[mcp] {name}: the server does not announce tool list changes"),
                );
            }
        } else {
            t.open_notice_stream();
        }
    }
    let (listed, truncated) = list_all_tools(&t).await?;
    if truncated {
        shared.warn_truncated(name);
    }
    Ok(ServerConnect {
        id,
        instructions: Some(clean_mcp_instructions(
            hs.instructions.as_deref().unwrap_or(""),
        )),
        protocol: Some(McpServerProtocol {
            server: name.to_string(),
            version: hs.version.clone(),
            era: hs.era.to_string(),
        }),
        listed: Some(listed),
        listener,
        skills,
        transport: Some(t),
        error: None,
        needs_authorization: false,
    })
}

async fn open(shared: &Arc<Shared>, name: &str, cfg: &McpServerConfig) -> ServerConnect {
    let timeout_ms = shared.wait_ms_of(name);
    let opening = Opening::default();
    let id = shared.seq.fetch_add(1, Ordering::SeqCst) + 1;
    let outcome = tokio::time::timeout(
        std::time::Duration::from_millis(timeout_ms),
        attempt(shared, name, cfg, &opening, id),
    )
    .await;
    let err = match outcome {
        Ok(Ok(connected)) => return connected,
        Ok(Err(e)) => Ok(e),
        Err(_) => Err(format!("connect timed out after {timeout_ms} ms")),
    };
    if let Some(l) = opening.listener.lock().unwrap().take() {
        l.stop();
    }
    let transport = opening.transport.lock().unwrap().take();
    if let Some(t) = transport {
        t.close().await;
    }
    let needs_authorization = matches!(err, Ok(McpError::Unauthorized(_)));
    let error = match err {
        Ok(e) => e.to_string(),
        Err(text) => text,
    };
    shared.log(
        "error",
        &if needs_authorization {
            format!(
                "[mcp] {name}: authorization required - send the user to the provider's authorizationUrl"
            )
        } else {
            format!("[mcp] {name}: failed to connect - {error}")
        },
    );
    ServerConnect {
        id,
        error: Some(error),
        needs_authorization,
        ..Default::default()
    }
}

async fn call_tool(
    shared: &Shared,
    server: &str,
    key: &str,
    tool_name: &str,
    args: Value,
    ctx: &ToolCallContext,
) -> Result<Json, McpError> {
    let cancel = Some(ctx.cancel.clone());
    // HTTP+SSE: wait while the server reconnects; a drop while this call is in flight fails it
    // - never sent again.
    let reconnector = shared.reconnector(server);
    if let Some(r) = &reconnector {
        r.ready(shared.wait_ms_of(server), cancel.as_ref()).await?;
    }
    let transport = shared
        .transport(server)
        .filter(|t| !t.is_closed())
        .ok_or_else(|| McpError::Other(format!("MCP server \"{server}\" is not connected")))?;
    let drops = reconnector.as_ref().map(McpSseReconnector::drops);
    let sent = match shared.session_of(server) {
        // The server may ask the user something during this call; the session answers it and
        // keeps the caps (see elicitation.rs).
        Some(session) => {
            let run = ctx.run.as_ref();
            let modern = transport.era() == "modern";
            let send = |leg: McpToolCallLeg| -> BoxFuture<'_, Result<Json, McpError>> {
                let mut params = Json::new();
                params.insert("name".into(), json!(tool_name));
                params.insert("arguments".into(), args.clone());
                params.extend(leg.retry.unwrap_or_default());
                let transport = &transport;
                Box::pin(async move {
                    transport
                        .request(
                            "tools/call",
                            Some(Value::Object(params)),
                            McpRequestOptions {
                                cancel: leg.cancel,
                                // The session keeps the call's own pausable clock (2025): the
                                // request waits for it.
                                timeout_ms: leg
                                    .own_timeout
                                    .then_some(MCP_ELICITATION_TIMEOUT_MAX_MS),
                                allow_input_required: modern,
                            },
                        )
                        .await
                })
            };
            session
                .call(
                    modern,
                    McpElicitationCallInfo {
                        tool: key.to_string(),
                        tool_name: tool_name.to_string(),
                        cancel: cancel.clone(),
                        emit: run.map(|r| {
                            let r = r.clone();
                            Arc::new(move |e| r.emit(e)) as Arc<dyn Fn(_) + Send + Sync>
                        }),
                        run_id: run.map(|r| r.run_id.clone()),
                        step: run.and_then(|r| r.step.clone()),
                        subagent: run.and_then(|r| r.subagent.clone()),
                        // One count of the questions asked of the user per run the HOST started.
                        run: run.map(|r| r.shared.elicitations.clone()),
                        clock: run.map(|r| r.shared.clock.clone()),
                    },
                    &send,
                )
                .await
        }
        None => {
            transport
                .request(
                    "tools/call",
                    Some(json!({"name": tool_name, "arguments": args})),
                    McpRequestOptions {
                        cancel,
                        ..Default::default()
                    },
                )
                .await
        }
    };
    match sent {
        Ok(res) => Ok(res),
        Err(McpError::InputRequired) => Err(McpError::Other(mcp_input_required_message(tool_name))),
        Err(e) => {
            if let Some(r) = &reconnector
                && Some(r.drops()) != drops
            {
                return Err(sse_unavailable(
                    server,
                    "dropped",
                    Some(tool_name),
                    None,
                    None,
                ));
            }
            Err(e)
        }
    }
}

async fn execute(
    shared: Arc<Shared>,
    server: String,
    key: String,
    tool_name: String,
    output_schema: Option<Value>,
    input: Value,
    ctx: ToolCallContext,
) -> crate::error::Result<Value> {
    let mut args = if input.is_object() { input } else { json!({}) };
    if let Some(sanitize) = &shared.opts.input_sanitizer {
        args = match sanitize(&key, args).await {
            // The arguments stay a JSON object.
            Ok(v @ Value::Object(_)) => v,
            Ok(other) => json!({"value": other}),
            Err(e) => {
                shared.log(
                    "warn",
                    &format!(
                        "[mcp] {key}: inputSanitizer threw - {e}; input replaced with placeholder"
                    ),
                );
                json!({"_redacted": "inputSanitizer failed"})
            }
        };
    }
    let res = call_tool(&shared, &server, &key, &tool_name, args, &ctx).await?;
    let mut note = None;
    if let Some(schema) = &output_schema
        && let Some(violation) = output_schema_violation(&tool_name, &res, schema)
    {
        let v = crate::util::take16(&violation, OUTPUT_SCHEMA_ERROR_MAX_CHARS * 10);
        note = Some(output_schema_note(&tool_name, v));
        shared.log(
            "warn",
            &format!(
                "[mcp] {key}: result does not follow the declared outputSchema - {v}; passed on with a note"
            ),
        );
    }
    // A failure is read BEFORE the sanitizer: one that fails cannot turn it into a success.
    let is_error = res.get("isError") == Some(&Value::Bool(true));
    // The structured content of a successful result only: an error reaches the model as text.
    let mut structured = res
        .get("structuredContent")
        .filter(|s| !is_error && is_structured_content(Some(s)))
        .cloned();
    // A server that sends the structured content also sends it as text: not twice.
    let mut raw = match (&structured, res.get("content")) {
        (Some(s), Some(content)) => Some(drop_structured_duplicates(content, s)),
        (_, content) => content.cloned(),
    };
    if let Some(sanitize) = &shared.opts.output_sanitizer {
        let sanitized = async {
            // The structured value is model-facing too: a call of its own, or it would be a way
            // around the redaction.
            let emptied = raw
                .as_ref()
                .is_some_and(|r| r.as_array().is_some_and(Vec::is_empty));
            if structured.is_none() || !emptied {
                raw = Some(sanitize(&key, raw.take().unwrap_or(Value::Null)).await?);
            }
            if let Some(s) = structured.take() {
                structured = Some(sanitize(&key, s).await?);
            }
            crate::error::Result::Ok(())
        }
        .await;
        if let Err(e) = sanitized {
            shared.log(
                "warn",
                &format!(
                    "[mcp] {key}: outputSanitizer threw - {e}; output replaced with placeholder"
                ),
            );
            let placeholder = crate::config::OUTPUT_SANITIZER_PLACEHOLDER;
            if is_error {
                return Err(McpError::Tool(placeholder.into()).into());
            }
            return Ok(Value::String(placeholder.into()));
        }
    }
    let flat = flatten_content(raw.as_ref());
    if is_error {
        let text = match flat {
            Value::String(s) => s,
            other => other.to_string(),
        };
        return Err(McpError::Tool(text).into());
    }
    Ok(with_structured_content(
        flat,
        structured.as_ref(),
        note.as_deref(),
    ))
}

fn mount(shared: &Arc<Shared>, name: &str, descriptors: &[Json]) {
    let mut guard = shared.m.lock().unwrap();
    let m = &mut *guard;
    m.mounted_listings.insert(
        name.to_string(),
        serde_json::to_string(descriptors).unwrap_or_default(),
    );
    let prefix = format!("{}__", sanitize_mcp_name(name));
    for k in m.mounted_keys.remove(name).unwrap_or_default() {
        m.tools.shift_remove(&k);
    }
    m.catalog.retain(|e| e.server != name);
    m.listed.retain(|e| e.server != name);
    let mut keys = vec![];
    let mut unmounted: Vec<(usize, String)> = vec![];
    let instructions = m.instructions_of.get(name).cloned();
    let skills = m.skill_catalogs.get(name).cloned();
    for t in descriptors {
        let tool_name = t.get("name").and_then(Value::as_str).unwrap_or_default();
        let prefixed = format!("{prefix}{}", sanitize_mcp_name(tool_name));
        let annotations = t.get("annotations");
        let hint = |k: &str| annotations.and_then(|a| a.get(k));
        let read_only = hint("readOnlyHint") == Some(&Value::Bool(true));
        let title = t
            .get("title")
            .and_then(Value::as_str)
            .or_else(|| hint("title").and_then(Value::as_str))
            .filter(|s| !s.is_empty());
        let description = t
            .get("description")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        m.listed.push(McpListedTool {
            server: name.to_string(),
            name: tool_name.to_string(),
            key: prefixed.clone(),
            mounted: false,
            title: title.map(str::to_string),
            description: description.clone(),
            read_only,
            destructive: !read_only && hint("destructiveHint") != Some(&Value::Bool(false)),
        });
        let at = m.listed.len() - 1;
        if prefixed.len() > MAX_TOOL_NAME_LENGTH {
            shared.log(
                "warn",
                &format!(
                    "[mcp] {name}: tool \"{tool_name}\" exceeds the {MAX_TOOL_NAME_LENGTH}-char name limit; skipping"
                ),
            );
            unmounted.push((at, prefixed));
            continue;
        }
        let taken = |k: &str| {
            m.tools.contains_key(k)
                || m.unmounted_keys
                    .iter()
                    .any(|(server, own)| server != name && own.contains(k))
        };
        let Some(key) = unique_mcp_tool_key(&prefixed, &taken) else {
            shared.log(
                "warn",
                &format!(
                    "[mcp] {name}: cannot find a free name for tool \"{tool_name}\"; skipping"
                ),
            );
            unmounted.push((at, prefixed));
            continue;
        };
        if key != prefixed {
            shared.log(
                "warn",
                &format!(
                    "[mcp] {name}: tool name \"{prefixed}\" already taken; mounted as \"{key}\""
                ),
            );
        }
        m.listed[at].key = key.clone();
        m.listed[at].mounted = true;
        let output_schema = t.get("outputSchema").filter(|s| s.is_object()).cloned();
        let input_schema = t
            .get("inputSchema")
            .filter(|s| s.is_object())
            .cloned()
            .unwrap_or_else(|| json!({"type": "object", "properties": {}}));
        let (sh, server, k, tn) = (
            shared.clone(),
            name.to_string(),
            key.clone(),
            tool_name.to_string(),
        );
        let tool = AgentTool {
            code_execution: false,
            subagent_worker: None,
            journal_rerun: false,
            to_model_output: None,
            model_output_final: false,
            sandbox: false,
            sandbox_files: false,
            file_binding: None,
            call_consent: None,
            site_consent: None,
            keeps: &[],
            undo_check: None,
            description: description.clone(),
            input_schema,
            execute: Arc::new(move |input, ctx| {
                Box::pin(execute(
                    sh.clone(),
                    server.clone(),
                    k.clone(),
                    tn.clone(),
                    output_schema.clone(),
                    input,
                    ctx,
                ))
            }),
            read_only,
            prompt_hint: None,
            // The server checks its own input.
            raw_input: true,
            mcp: None,
        };
        // And its skills: they come with its tools, like its instructions.
        m.tools.insert(
            key.clone(),
            mark_mcp_tool(tool, name, instructions.as_deref(), skills.clone()),
        );
        m.catalog.push(McpCatalogEntry {
            name: key.clone(),
            description,
            server: name.to_string(),
            read_only,
        });
        keys.push(key);
    }
    let mounted = keys.len();
    m.mounted_keys.insert(name.to_string(), keys);
    let mut own: HashSet<String> = HashSet::new();
    for (at, prefixed) in unmounted {
        let taken = |k: &str| {
            m.tools.contains_key(k)
                || own.contains(k)
                || m.unmounted_keys
                    .iter()
                    .any(|(server, o)| server != name && o.contains(k))
        };
        if let Some(key) = unique_mcp_tool_key(&prefixed, &taken) {
            m.listed[at].key = key.clone();
            own.insert(key);
        }
    }
    m.unmounted_keys.insert(name.to_string(), own);
    shared.log("info", &format!("[mcp] {name}: {mounted} tools mounted"));
}

fn sse_reconnect(shared: &Arc<Shared>, name: &str) -> McpSseReconnect {
    let (weak, name): (Weak<Shared>, String) = (Arc::downgrade(shared), name.to_string());
    Arc::new(move || {
        let (weak, name) = (weak.clone(), name.clone());
        Box::pin(async move {
            let gone = || "the connection is closed".to_string();
            let shared = weak.upgrade().ok_or_else(gone)?;
            let cfg = shared.servers.get(&name).cloned().ok_or_else(gone)?;
            let next = open(&shared, &name, &cfg).await;
            let (Some(nt), Some(listed)) = (next.transport, next.listed) else {
                return Err(next.error.unwrap_or_else(|| "the connect failed".into()));
            };
            let reconnecting = shared
                .reconnector(&name)
                .is_some_and(|r| r.state() == McpSseState::Reconnecting);
            if shared.closed.load(Ordering::SeqCst) || !reconnecting {
                // Closed (or given up on) while this attempt was on its way.
                nt.close().await;
                return Err(gone());
            }
            let differs = {
                let mut m = shared.m.lock().unwrap();
                m.transports.insert(name.clone(), (next.id, nt));
                m.mounted_listings.get(&name)
                    != Some(&serde_json::to_string(&listed).unwrap_or_default())
            };
            // The mounted names stay as they are; a listing that differs is announced the way
            // a `notifications/tools/list_changed` is, and `refresh_server` mounts it.
            if differs {
                shared.log(
                    "info",
                    &format!(
                        "[mcp] {name}: the reconnected server lists other tools; announced as a change"
                    ),
                );
                if let Some(notify) = &shared.opts.on_tools_changed {
                    notify(&name);
                }
            }
            Ok(())
        })
    })
}

/// What [`connect_mcp_http`] answers.
pub struct ConnectedMcp {
    shared: Arc<Shared>,
}

impl ConnectedMcp {
    /// The tools, keyed `server__tool`, to merge into the agent's `tools`: a snapshot (take it
    /// again after [`ConnectedMcp::refresh_server`]).
    pub fn tools(&self) -> ToolSet {
        self.shared.m.lock().unwrap().tools.clone()
    }

    pub fn catalog(&self) -> Vec<McpCatalogEntry> {
        self.shared.m.lock().unwrap().catalog.clone()
    }

    pub fn listed(&self) -> Vec<McpListedTool> {
        self.shared.m.lock().unwrap().listed.clone()
    }

    /// One outcome per server, in declaration order.
    pub fn results(&self) -> Vec<McpServerResult> {
        self.shared.m.lock().unwrap().results.clone()
    }

    pub fn instructions(&self) -> Vec<McpServerInstructions> {
        self.shared.m.lock().unwrap().instructions.clone()
    }

    pub fn protocols(&self) -> Vec<McpServerProtocol> {
        self.shared.m.lock().unwrap().protocols.clone()
    }

    /// stdio: the id of a server's process (`None` for an HTTP server, or one not connected).
    pub fn stdio_pid(&self, name: &str) -> Option<u32> {
        self.shared.transport(name).and_then(|t| t.stdio_pid())
    }

    /// Re-list one server's tools (and its skills) and rewrite its entries.
    pub async fn refresh_server(&self, name: &str) -> Result<(), McpError> {
        let shared = &self.shared;
        if let Some(r) = shared.reconnector(name) {
            r.ready(shared.wait_ms_of(name), None).await?;
        }
        let t = shared
            .transport(name)
            .filter(|t| !t.is_closed())
            .ok_or_else(|| McpError::Other(format!("MCP server \"{name}\" is not connected")))?;
        let (listed, truncated) = list_all_tools(&t).await?;
        if truncated {
            shared.warn_truncated(name);
        }
        mount(shared, name, &listed);
        let skills = shared.m.lock().unwrap().skill_catalogs.get(name).cloned();
        if let Some(skills) = skills {
            skills.refresh().await;
        }
        Ok(())
    }

    /// Close every connection. The tools given out fail from here on.
    pub async fn close(&self) {
        self.shared.closed.store(true, Ordering::SeqCst);
        self.shared.idle.cancel();
        let transports: Vec<McpTransport> = {
            let mut m = self.shared.m.lock().unwrap();
            for r in m.reconnectors.values() {
                r.stop();
            }
            for l in m.listeners.values() {
                l.stop();
            }
            m.listeners.clear();
            m.reconnectors.clear();
            // The mounted tools hold this connection: let go of them.
            m.tools.clear();
            m.transports.drain().map(|(_, (_, t))| t).collect()
        };
        join_all(transports.iter().map(McpTransport::close)).await;
    }
}

// A connection dropped without `close`: a stdio server's process must not outlive it. (The
// mounted tools hold the connection too, so without this nothing would ever end the process.)
impl Drop for ConnectedMcp {
    fn drop(&mut self) {
        let stdio: Vec<McpTransport> = {
            let m = self.shared.m.lock().unwrap();
            let all = m.transports.values().map(|(_, t)| t.clone());
            all.filter(McpTransport::is_stdio).collect()
        };
        if stdio.is_empty() {
            return;
        }
        self.shared.closed.store(true, Ordering::SeqCst);
        self.shared.idle.cancel();
        for t in &stdio {
            t.kill_stdio();
        }
        // Reaped where there is a runtime to do it on.
        if let Ok(runtime) = tokio::runtime::Handle::try_current() {
            runtime.spawn(async move {
                for t in stdio {
                    t.close().await;
                }
            });
        }
    }
}

/// Connect to HTTP MCP servers and mount their tools. The outcome is in declaration order,
/// whatever order the servers answer in. A wrong option of one server fails that server only.
pub async fn connect_mcp_http(
    servers: IndexMap<String, McpHttpServerConfig>,
    opts: ConnectMcpOptions,
) -> ConnectedMcp {
    let servers = servers
        .into_iter()
        .map(|(name, cfg)| (name, McpServerConfig::Http(cfg)))
        .collect();
    connect_mcp_servers(servers, opts).await
}

/// Connect to MCP servers - over HTTP, or started here as child processes (stdio) - and mount
/// their tools (the Node core's `connectMcpServers`). As [`connect_mcp_http`], for both kinds.
pub async fn connect_mcp_servers(
    servers: IndexMap<String, McpServerConfig>,
    opts: ConnectMcpOptions,
) -> ConnectedMcp {
    let on_log = opts.on_log.clone();
    let log: McpLog = Arc::new(move |level: &str, message: &str| {
        if let Some(l) = &on_log {
            l(level, message)
        }
    });
    let sampler = match &opts.sampling {
        None => Ok(None),
        Some(o) => McpSampler::new(o, log.clone()).map(|s| s.map(Arc::new)),
    };
    let shared = Arc::new(Shared {
        servers,
        opts,
        // Every request of this module goes through a client that follows no redirect.
        client: mcp_http_client(),
        log,
        closed: AtomicBool::new(false),
        seq: AtomicU64::new(0),
        m: Mutex::new(Maps::default()),
        sessions: Mutex::default(),
        sampler,
        idle: CancellationToken::new(),
    });
    let connects = join_all(
        shared
            .servers
            .iter()
            .map(|(name, cfg)| open(&shared, name, cfg)),
    )
    .await;
    let names: Vec<String> = shared.servers.keys().cloned().collect();
    {
        let mut m = shared.m.lock().unwrap();
        for (name, s) in names.iter().zip(&connects) {
            if let (Some(_), Some(skills)) = (&s.transport, &s.skills) {
                m.skill_catalogs.insert(name.clone(), skills.clone());
            }
        }
    }
    for (name, s) in names.iter().zip(connects) {
        let (Some(t), Some(listed)) = (s.transport, s.listed) else {
            shared.m.lock().unwrap().results.push(McpServerResult {
                name: name.clone(),
                connected: false,
                error: s.error,
                needs_authorization: s.needs_authorization,
            });
            continue;
        };
        {
            let mut m = shared.m.lock().unwrap();
            m.transports.insert(name.clone(), (s.id, t.clone()));
            if let Some(l) = s.listener {
                m.listeners.insert(name.clone(), l);
            }
            if let Some(text) = s.instructions.filter(|i| !i.is_empty()) {
                shared.log(
                    "info",
                    &format!(
                        "[mcp] {name}: the server sent instructions ({} chars)",
                        crate::util::len16(&text)
                    ),
                );
                m.instructions.push(McpServerInstructions {
                    server: name.clone(),
                    instructions: text.clone(),
                });
                m.instructions_of.insert(name.clone(), text);
            }
            if let Some(p) = s.protocol {
                m.protocols.push(p);
            }
        }
        mount(&shared, name, &listed);
        let mut m = shared.m.lock().unwrap();
        if t.is_sse() {
            m.reconnectors.insert(
                name.clone(),
                McpSseReconnector::new(
                    name,
                    t.reconnection(),
                    sse_reconnect(&shared, name),
                    shared.log.clone(),
                ),
            );
        }
        m.results.push(McpServerResult {
            name: name.clone(),
            connected: true,
            error: None,
            needs_authorization: false,
        });
    }
    ConnectedMcp { shared }
}
