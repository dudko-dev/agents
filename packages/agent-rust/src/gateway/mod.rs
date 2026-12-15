//! The HTTP + SSE gateway of agent-protocol (protocol `1`): an agent of this crate behind the
//! API `packages/agent-protocol/spec/openapi.yaml` describes, held to its server conformance
//! (`rust:server-conformance`). Behind the cargo feature `gateway` (it pulls axum in).
//!
//! ```text
//! POST /sessions                          start a session (optionally with its first message)
//! POST /sessions/:id/messages             { text, id?, steer?, thinking? }
//! POST /sessions/:id/answers/:requestId   the answer to an item a turn waits for
//! POST /sessions/:id/stop                 { end? }
//! GET  /sessions/:id                      the session's state
//! GET  /sessions/:id/events               SSE: replay from the log, then live
//! GET  /sessions/:id/subagents | /pipelines   (always empty: no static children here)
//! GET  /healthz  /readyz                  no auth
//! ```
//!
//! Everything is IN MEMORY and in this process: sessions, their event logs and the turns (one
//! `Agent::run` per turn). A turn that waits for a person (a tool approval, `ask_user`) stays a
//! running `Agent::run` whose handler waits for the answers route; the state shows it as
//! `parked`. Nothing survives a restart, and one process serves one gateway.
//!
//! The guards (each with a `guard_*` test in `tests/gateway.rs`, or beside the session's code in
//! `session.rs`): loopback only without a token; the bearer check (constant time, health routes
//! open); a request's head and its body each read under a deadline ([`serve`]: a head that does
//! not arrive is answered 408 and the connection closed); bodies bounded before and while they
//! are read; ids in routes and bodies (never a path - the gateway reads no file at all); the
//! caps on message length, queued messages, sessions, open streams, held answers, kept items
//! and a session's event log; the cursor; an answer checked per kind, once, for its own session.

mod rules;
mod serving;
mod session;

pub use rules::{
    BearerCheck, Cursor, HttpError, PROTOCOL_VERSION, PROTOCOL_VERSION_HEADER, ParkedKind, Route,
    answer_kind_of, answer_problem, check_bind, constant_time_equal, format_cursor, is_id,
    match_route, parse_body, parse_cursor,
};

use crate::agent::{Agent, create_agent};
use crate::config::AgentConfig;
use crate::error::{Error, Result};
use crate::memory::store::MemoryStore;
use crate::tools::approval::{ToolApprovalDecision, ToolApprovalRequest};
use crate::tools::ask_user::{ASK_USER_TOOL, AskUserAnswer, AskUserRequest};
use crate::util::random_uuid;
use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue, Response, StatusCode};
use futures::FutureExt;
use rules::{message_of, object_body, steer_of};
use serde_json::{Map, Value, json};
use session::{Accepted, AgentOf, Session, SessionLimits};
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

/// Who may call.
#[derive(Clone, Default)]
pub enum GatewayAuth {
    /// No check: a local try. Loopback only ([`bind`] refuses anything else).
    #[default]
    None,
    /// Shared operator tokens (`Authorization: Bearer <token>`; more than one: rotation).
    Bearer(Vec<String>),
}

impl std::fmt::Debug for GatewayAuth {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Never a token.
        f.write_str(match self {
            GatewayAuth::None => "None",
            GatewayAuth::Bearer(_) => "Bearer(..)",
        })
    }
}

/// The gateway's own settings. The defaults are the reference gateway's.
#[derive(Debug, Clone)]
pub struct GatewayOptions {
    pub auth: GatewayAuth,
    /// Where [`bind`] listens. Default `127.0.0.1`.
    pub host: IpAddr,
    /// Default 0: any free port.
    pub port: u16,
    /// Origins CORS allows (exact, or `*`). Default none.
    pub cors_origins: Vec<String>,
    /// A request body at most (default 65536 bytes).
    pub max_body_bytes: usize,
    /// A request's head (its request line and headers) must arrive within this (default
    /// 10000 ms, the reference server's `headersTimeout`); [`serve`] answers 408 and closes the
    /// connection. Not applied by a host that mounts [`Gateway::router`] in a server of its own.
    pub head_timeout_ms: u64,
    /// A body must arrive within this (default 10000 ms).
    pub body_timeout_ms: u64,
    /// A message at most (default 8000 characters).
    pub message_max_chars: usize,
    /// Messages waiting in a session at most (default 10); more are dropped and counted.
    pub max_queued_messages: usize,
    /// Sessions in memory at most (default 1000); a new one is then refused (503) unless an
    /// ended or idle one can make room.
    pub max_sessions: usize,
    /// Open event streams at most (default 64); more: 503.
    pub sse_max_connections: usize,
    /// The keep-alive comment of an idle stream (default 15000 ms).
    pub sse_keep_alive_ms: u64,
    /// The conversation a session keeps for its state at most (default 200000 characters).
    pub history_max_chars: usize,
    /// The events one session keeps for its stream at most (default 20000) ...
    pub max_session_events: usize,
    /// ... and their size as JSON at most (default 8 MiB). The oldest are dropped first (the
    /// newest is always kept); a stream whose cursor is older than what is kept goes on from
    /// the oldest event there is - "every stored frame after the cursor", as a pruned event
    /// log of the reference gateway is read.
    pub max_session_event_bytes: usize,
}

impl Default for GatewayOptions {
    fn default() -> Self {
        GatewayOptions {
            auth: GatewayAuth::None,
            host: IpAddr::V4(Ipv4Addr::LOCALHOST),
            port: 0,
            cors_origins: vec![],
            max_body_bytes: 65_536,
            head_timeout_ms: 10_000,
            body_timeout_ms: 10_000,
            message_max_chars: 8000,
            max_queued_messages: 10,
            max_sessions: 1000,
            sse_max_connections: 64,
            sse_keep_alive_ms: 15_000,
            history_max_chars: 200_000,
            max_session_events: 20_000,
            max_session_event_bytes: 8 * 1024 * 1024,
        }
    }
}

struct Inner {
    options: GatewayOptions,
    bearer: Option<BearerCheck>,
    config: AgentConfig,
    sessions: Mutex<indexmap::IndexMap<String, Arc<Session>>>,
    agents: Mutex<HashMap<String, Arc<Agent>>>,
    streams: AtomicUsize,
    closing: CancellationToken,
}

/// The gateway: cheap to clone, every clone is the same gateway.
#[derive(Clone)]
pub struct Gateway(Arc<Inner>);

/// One open event stream, counted until it is dropped.
struct StreamSlot(Arc<Inner>);

impl Drop for StreamSlot {
    fn drop(&mut self) {
        self.0.streams.fetch_sub(1, Ordering::SeqCst);
    }
}

fn question_of(request: &AskUserRequest) -> Value {
    json!({
        "toolName": ASK_USER_TOOL,
        "input": {
            "question": request.question.question,
            "options": request.question.options,
            "multiple": request.question.multiple,
            "allowOther": request.question.allow_other,
        },
    })
}

/// A `tool` item's answer as the question's: `{ output: { choice | other | declined } }`, or
/// `{ error }` - the question failed.
fn ask_user_answer(answer: &Map<String, Value>) -> Result<AskUserAnswer> {
    if let Some(Value::String(error)) = answer.get("error") {
        return Err(Error::msg(error.clone()));
    }
    let output = answer.get("output").and_then(Value::as_object);
    let labels = output
        .and_then(|o| o.get("choice"))
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|l| l.as_str().map(str::to_string))
                .collect::<Vec<_>>()
        });
    if let Some(labels) = labels {
        return Ok(AskUserAnswer::Choice(labels));
    }
    if let Some(Value::String(other)) = output.and_then(|o| o.get("other")) {
        return Ok(AskUserAnswer::Other(other.clone()));
    }
    if output.and_then(|o| o.get("declined")) == Some(&Value::Bool(true)) {
        return Ok(AskUserAnswer::Declined);
    }
    Err(Error::msg(
        "the answer is not one to a question: { choice: [label, ...] }, { other: text } or { declined: true }",
    ))
}

impl Gateway {
    /// A gateway for agents of `config`. Each session gets an agent of its own: the config's
    /// `tool_approval.on_request` and `ask_user.on_question` (where the config has those
    /// sections) are the gateway's - a call that asks waits for the session's answers route -
    /// and a config without `memory` gets the gateway's (a conversation per session).
    pub fn new(mut config: AgentConfig, options: GatewayOptions) -> Self {
        if config.memory.is_none() {
            config.memory = Some(Arc::new(MemoryStore::new()));
        }
        let bearer = match &options.auth {
            GatewayAuth::None => None,
            GatewayAuth::Bearer(tokens) => Some(BearerCheck::new(tokens)),
        };
        Gateway(Arc::new(Inner {
            options,
            bearer,
            config,
            sessions: Mutex::default(),
            agents: Mutex::default(),
            streams: AtomicUsize::new(0),
            closing: CancellationToken::new(),
        }))
    }

    /// The axum router of the API.
    pub fn router(&self) -> axum::Router {
        axum::Router::new()
            .fallback(handle)
            .with_state(self.clone())
    }

    /// End every event stream and stop every running turn.
    pub fn close(&self) {
        self.0.closing.cancel();
        for session in self.0.sessions.lock().unwrap().values() {
            session.close();
        }
    }

    /// Open event streams right now.
    pub fn open_streams(&self) -> usize {
        self.0.streams.load(Ordering::SeqCst)
    }

    fn agent_of(&self) -> AgentOf {
        let inner = Arc::downgrade(&self.0);
        Arc::new(move |session: Arc<Session>| {
            let inner = inner.clone();
            async move {
                let inner = inner.upgrade().ok_or_else(Error::aborted)?;
                if let Some(agent) = inner.agents.lock().unwrap().get(&session.id) {
                    return Ok(agent.clone());
                }
                let agent = Arc::new(create_agent(session_config(&inner.config, &session)).await?);
                inner
                    .agents
                    .lock()
                    .unwrap()
                    .insert(session.id.clone(), agent.clone());
                Ok(agent)
            }
            .boxed()
        })
    }

    fn session(&self, id: &str) -> std::result::Result<Arc<Session>, HttpError> {
        self.0
            .sessions
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .ok_or_else(|| HttpError::not_found(format!("no session {id}")))
    }

    fn create_session(&self) -> std::result::Result<Arc<Session>, HttpError> {
        let mut sessions = self.0.sessions.lock().unwrap();
        if sessions.len() >= self.0.options.max_sessions {
            // Room is made only by a session nothing runs in; else the new one is refused.
            let spare = sessions
                .iter()
                .find(|(_, s)| s.is_idle_or_ended())
                .map(|(id, _)| id.clone());
            match spare {
                Some(id) => {
                    sessions.shift_remove(&id);
                    self.0.agents.lock().unwrap().remove(&id);
                }
                None => {
                    return Err(HttpError::new(
                        503,
                        "unavailable",
                        "the service is unavailable: try again shortly",
                    )
                    .header("retry-after", "2"));
                }
            }
        }
        let session = Session::new(
            random_uuid(),
            SessionLimits {
                max_queued_messages: self.0.options.max_queued_messages,
                history_max_chars: self.0.options.history_max_chars,
                max_events: self.0.options.max_session_events,
                max_event_bytes: self.0.options.max_session_event_bytes,
            },
        );
        sessions.insert(session.id.clone(), session.clone());
        Ok(session)
    }
}

/// The agent config of one session: the gateway's handlers in place of the host's.
fn session_config(base: &AgentConfig, session: &Arc<Session>) -> AgentConfig {
    let mut config = base.clone();
    if let Some(approval) = config.tool_approval.as_mut() {
        let session: Weak<Session> = Arc::downgrade(session);
        approval.on_request = Some(Arc::new(
            move |request: ToolApprovalRequest, cancel: CancellationToken| {
                let session = session.clone();
                async move {
                    let session = session.upgrade().ok_or_else(Error::aborted)?;
                    let mut ask = json!({
                        "toolName": request.tool_name,
                        "input": request.input,
                        "readOnly": request.read_only,
                    });
                    if let Some(rule) = &request.rule {
                        ask["rule"] = json!(rule);
                    }
                    let answer = session
                        .ask(
                            &request.id,
                            ParkedKind::Approval,
                            json!({"request": ask}),
                            cancel,
                        )
                        .await?;
                    Ok(ToolApprovalDecision {
                        approved: answer.get("approved") == Some(&Value::Bool(true)),
                        reason: answer
                            .get("reason")
                            .and_then(Value::as_str)
                            .map(str::to_string),
                        park: false,
                        // Every call is decided on its own: the answer cannot widen the gate.
                        remember: false,
                    })
                }
                .boxed()
            },
        ));
        // The person answers through the API, in their own time.
        approval.timeout_ms.get_or_insert(0);
    }
    if let Some(ask_user) = config.ask_user.as_mut() {
        let session: Weak<Session> = Arc::downgrade(session);
        ask_user.on_question = Arc::new(move |request: AskUserRequest, cancel| {
            let session = session.clone();
            async move {
                let session = session.upgrade().ok_or_else(Error::aborted)?;
                let answer = session
                    .ask(&request.id, ParkedKind::Tool, question_of(&request), cancel)
                    .await?;
                ask_user_answer(&answer)
            }
            .boxed()
        });
        ask_user.timeout_ms.get_or_insert(0);
    }
    config
}

// ── HTTP ─────────────────────────────────────────────────────────────────

fn header(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get(name)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string)
}

fn with_headers(mut response: Response<Body>, extra: &[(&'static str, String)]) -> Response<Body> {
    for (name, value) in extra {
        if let Ok(value) = HeaderValue::from_str(value) {
            response
                .headers_mut()
                .insert(HeaderName::from_static(name), value);
        }
    }
    response
}

fn json_response(status: u16, body: &Value, extra: &[(&'static str, String)]) -> Response<Body> {
    let text = body.to_string();
    let response = Response::builder()
        .status(StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR))
        .header("x-content-type-options", "nosniff")
        .header("cache-control", "no-store")
        .header("content-type", "application/json; charset=utf-8")
        .header("content-length", text.len())
        .body(Body::from(text))
        .unwrap_or_default();
    with_headers(response, extra)
}

fn error_response(err: &HttpError, cors: &[(&'static str, String)]) -> Response<Body> {
    let mut headers = cors.to_vec();
    headers.extend(err.headers.iter().cloned());
    if err.code.is_empty() {
        // An answer of the HTTP server, not of the API: a status and nothing else.
        let response = Response::builder()
            .status(StatusCode::from_u16(err.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR))
            .header("content-length", 0)
            .body(Body::empty())
            .unwrap_or_default();
        return with_headers(response, &headers);
    }
    if err.status == 413 {
        // The rest of an oversized body is not read: the connection is not reused.
        headers.push(("connection", "close".into()));
    }
    json_response(
        err.status,
        &json!({"error": {"code": err.code, "message": err.message}}),
        &headers,
    )
}

fn cors_headers(
    origin: Option<&str>,
    allowed: &[String],
    preflight: bool,
) -> Vec<(&'static str, String)> {
    let wildcard = allowed.iter().any(|o| o == "*");
    let Some(origin) = origin.filter(|o| wildcard || allowed.iter().any(|a| a == o)) else {
        return vec![];
    };
    let mut out = vec![
        (
            "access-control-allow-origin",
            if wildcard {
                "*".into()
            } else {
                origin.to_string()
            },
        ),
        ("vary", "Origin".into()),
    ];
    if preflight {
        out.push(("access-control-allow-methods", "GET, POST, OPTIONS".into()));
        out.push((
            "access-control-allow-headers",
            "authorization, content-type, last-event-id".into(),
        ));
        out.push(("access-control-max-age", "600".into()));
    } else {
        out.push((
            "access-control-expose-headers",
            PROTOCOL_VERSION_HEADER.into(),
        ));
    }
    out
}

async fn handle(State(gateway): State<Gateway>, request: Request) -> Response<Body> {
    let origin = header(request.headers(), "origin");
    let allowed = &gateway.0.options.cors_origins;
    if request.method() == axum::http::Method::OPTIONS {
        let response = Response::builder()
            .status(StatusCode::NO_CONTENT)
            .body(Body::empty())
            .unwrap_or_default();
        return with_headers(response, &cors_headers(origin.as_deref(), allowed, true));
    }
    let cors = cors_headers(origin.as_deref(), allowed, false);
    let response = match route(&gateway, request, &cors).await {
        Ok(response) => response,
        Err(err) => error_response(&err, &cors),
    };
    with_headers(
        response,
        &[(PROTOCOL_VERSION_HEADER, PROTOCOL_VERSION.into())],
    )
}

/// The body as JSON: refused by its `Content-Length` before a byte is read, counted while it
/// streams, and read under a deadline.
async fn read_json(
    gateway: &Gateway,
    headers: &HeaderMap,
    body: Body,
) -> std::result::Result<Option<Value>, HttpError> {
    let max = gateway.0.options.max_body_bytes;
    let declared = header(headers, "content-length").and_then(|v| v.trim().parse::<u64>().ok());
    if declared.is_some_and(|n| n > max as u64) {
        return Err(rules::body_too_large(max));
    }
    let read = tokio::time::timeout(
        Duration::from_millis(gateway.0.options.body_timeout_ms),
        axum::body::to_bytes(body, max),
    )
    .await
    .map_err(|_| HttpError::request_timeout())?;
    let bytes = read.map_err(|_| rules::body_too_large(max))?;
    parse_body(header(headers, "content-type").as_deref(), &bytes)
}

async fn route(
    gateway: &Gateway,
    request: Request,
    cors: &[(&'static str, String)],
) -> std::result::Result<Response<Body>, HttpError> {
    let (parts, body) = request.into_parts();
    let matched = match_route(parts.method.as_str(), parts.uri.path())?;
    let inner = &gateway.0;
    match matched {
        Route::Healthz => return Ok(json_response(200, &json!({"status": "ok"}), cors)),
        Route::Readyz => {
            return Ok(json_response(
                200,
                &json!({"status": "ready", "checks": {"events": "ok", "backend": "ok"}}),
                cors,
            ));
        }
        _ => {}
    }
    // Who calls: before anything of a session is read, and before the body is.
    if let Some(bearer) = &inner.bearer
        && !bearer.check(header(&parts.headers, "authorization").as_deref())
    {
        return Err(
            HttpError::new(401, "unauthorized", "a valid bearer token is required")
                .header("www-authenticate", "Bearer"),
        );
    }
    let agent_of = gateway.agent_of();
    let max_chars = inner.options.message_max_chars;
    match matched {
        Route::Healthz | Route::Readyz => unreachable!("answered above"),
        Route::Create => {
            let body = object_body(read_json(gateway, &parts.headers, body).await?, false)?;
            if !matches!(body.get("steer"), None | Some(Value::Bool(false))) {
                return Err(HttpError::new(
                    400,
                    "steer_not_here",
                    "a new session has no running turn: \"steer\" is for POST /sessions/:id/messages",
                ));
            }
            let first = match body.contains_key("message") {
                true => Some(message_of(&body, "message", max_chars, random_uuid)?),
                false => None,
            };
            let session = gateway.create_session()?;
            let mut answer = json!({"sessionId": session.id});
            if let Some(first) = first {
                answer["messageId"] = json!(first.id);
                session.accept_message(first, false)?;
                session.pump(&agent_of);
            }
            let mut headers = cors.to_vec();
            headers.push(("location", format!("/sessions/{}", session.id)));
            Ok(json_response(201, &answer, &headers))
        }
        Route::Message(id) => {
            let body = object_body(read_json(gateway, &parts.headers, body).await?, true)?;
            let session = gateway.session(&id)?;
            let steer = steer_of(&body)?;
            let message = message_of(&body, "text", max_chars, random_uuid)?;
            let mut answer = json!({"messageId": message.id});
            let decided = session.accept_message(message, steer)?;
            session.pump(&agent_of);
            if steer {
                answer["steer"] = json!(decided == Accepted::Steered);
            }
            Ok(json_response(202, &answer, cors))
        }
        Route::Answer(id, request_id) => {
            let value = object_body(read_json(gateway, &parts.headers, body).await?, true)?;
            let session = gateway.session(&id)?;
            let (kind, held) = session.accept_answer(&request_id, value)?;
            let mut answer = json!({"requestId": request_id, "kind": kind.as_str()});
            if held {
                answer["held"] = json!(true);
            }
            Ok(json_response(202, &answer, cors))
        }
        Route::Stop(id) => {
            let body = object_body(read_json(gateway, &parts.headers, body).await?, false)?;
            let end = match body.get("end") {
                None => false,
                Some(Value::Bool(end)) => *end,
                Some(_) => {
                    return Err(HttpError::new(
                        400,
                        "invalid_body",
                        "\"end\" must be a boolean",
                    ));
                }
            };
            gateway.session(&id)?.accept_stop(end, &agent_of)?;
            let mut answer = json!({"stopping": true});
            if end {
                answer["ending"] = json!(true);
            }
            Ok(json_response(202, &answer, cors))
        }
        Route::State(id) => {
            let mut view = gateway.session(&id)?.view()?;
            view["protocolVersion"] = json!(PROTOCOL_VERSION);
            Ok(json_response(200, &view, cors))
        }
        Route::Subagents(id) => {
            gateway.session(&id)?;
            Ok(json_response(200, &json!({"subagents": []}), cors))
        }
        Route::Pipelines(id) => {
            gateway.session(&id)?;
            Ok(json_response(200, &json!({"pipelines": []}), cors))
        }
        Route::ChildEvents(id) => {
            cursor_of(&parts)?;
            Err(HttpError::not_found(format!(
                "no such stream of session {id}"
            )))
        }
        Route::Events(id) => {
            let from = cursor_of(&parts)?;
            // The slot is taken before the session is looked at: the cap holds under a race.
            let open = inner.streams.fetch_add(1, Ordering::SeqCst);
            let slot = StreamSlot(inner.clone());
            if open >= inner.options.sse_max_connections {
                return Err(
                    HttpError::new(503, "too_many_streams", "too many open event streams")
                        .header("retry-after", "5"),
                );
            }
            let session = gateway
                .session(&id)
                .map_err(|_| HttpError::not_found(format!("no such stream: {id}")))?;
            let response = Response::builder()
                .status(StatusCode::OK)
                .header("content-type", "text/event-stream; charset=utf-8")
                .header("cache-control", "no-store, no-transform")
                .header("x-content-type-options", "nosniff")
                .header("x-accel-buffering", "no")
                .body(Body::from_stream(event_stream(
                    session,
                    from,
                    slot,
                    inner.closing.clone(),
                    Duration::from_millis(inner.options.sse_keep_alive_ms.max(1)),
                )))
                .unwrap_or_default();
            Ok(with_headers(response, cors))
        }
    }
}

/// Where a stream starts: `Last-Event-ID` (a reconnecting EventSource) over `?after=`.
fn cursor_of(parts: &axum::http::request::Parts) -> std::result::Result<Cursor, HttpError> {
    let last = header(&parts.headers, "last-event-id").filter(|v| !v.trim().is_empty());
    let after = parts.uri.query().and_then(|q| {
        q.split('&')
            .find_map(|pair| pair.strip_prefix("after="))
            .map(|v| v.replace("%3A", ":").replace("%3a", ":"))
    });
    parse_cursor(last.as_deref().or(after.as_deref()))
        .map_err(|problem| HttpError::new(400, "invalid_cursor", problem))
}

/// Rows per read of the log.
const BATCH: usize = 100;

fn event_stream(
    session: Arc<Session>,
    from: Cursor,
    slot: StreamSlot,
    closing: CancellationToken,
    keep_alive: Duration,
) -> impl futures::Stream<Item = std::result::Result<String, std::convert::Infallible>> {
    async_stream::stream! {
        // Held for as long as the client reads; dropped when it goes away.
        let _slot = slot;
        let mut cursor = from;
        let mut news = session.subscribe();
        yield Ok("retry: 2000\n\n".to_string());
        loop {
            // Marked seen BEFORE the read: a row written after it wakes the wait below.
            news.borrow_and_update();
            let rows = session.rows_after(cursor, BATCH);
            let full = rows.len() == BATCH;
            for (at, json) in rows {
                let id = format_cursor(at);
                yield Ok(format!(
                    "id: {id}\ndata: {{\"cursor\":\"{id}\",\"turn\":{},\"event\":{json}}}\n\n",
                    at.0
                ));
                cursor = at;
            }
            if full {
                continue;
            }
            tokio::select! {
                changed = news.changed() => if changed.is_err() { break },
                _ = tokio::time::sleep(keep_alive) => yield Ok(": keep-alive\n\n".to_string()),
                _ = closing.cancelled() => break,
            }
        }
    }
}

// ── serving ──────────────────────────────────────────────────────────────

/// Listen where the options say. A gateway without a bearer token listens on loopback only:
/// anything else is refused here.
pub async fn bind(options: &GatewayOptions) -> Result<tokio::net::TcpListener> {
    let has_token = matches!(&options.auth, GatewayAuth::Bearer(tokens) if tokens.iter().any(|t| !t.is_empty()));
    check_bind(options.host, has_token).map_err(Error::Config)?;
    if let GatewayAuth::Bearer(tokens) = &options.auth
        && tokens.iter().any(|t| t.is_empty())
    {
        return Err(Error::Config("a bearer token must not be empty".into()));
    }
    tokio::net::TcpListener::bind(SocketAddr::new(options.host, options.port))
        .await
        .map_err(|e| {
            Error::msg(format!(
                "cannot listen on {}:{}: {e}",
                options.host, options.port
            ))
        })
}

/// Serve the gateway on `listener` until `shutdown` is cancelled; its streams and turns end
/// then. Every connection's request head is read under `head_timeout_ms`: one that does not
/// arrive is answered `408 Request Timeout` and the connection is closed.
pub async fn serve(
    gateway: Gateway,
    listener: tokio::net::TcpListener,
    shutdown: CancellationToken,
) -> Result<()> {
    let head = Duration::from_millis(gateway.0.options.head_timeout_ms.max(1));
    let closing = gateway.clone();
    serving::serve(gateway.router(), listener, head, shutdown, move || {
        closing.close()
    })
    .await;
    Ok(())
}
