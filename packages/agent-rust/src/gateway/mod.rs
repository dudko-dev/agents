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
//! GET  /sessions/:id/subagents             the static subagents' children (their own streams)
//! GET  /sessions/:id/subagents/:item/events   SSE: one child's stream
//! GET  /sessions/:id/pipelines              (always empty: no pipelines here)
//! GET  /healthz  /readyz                  no auth
//! ```
//!
//! One `Agent::run` per turn. A turn that needs a person (a tool approval, `ask_user`, a static
//! subagent's call) PARKS: its run ends `parked` with the core's call journal, the items wait in
//! the session, and once each has its answer the SAME run is resumed (`resume_from_run_id`,
//! `answers`) as its next attempt - the swarm's `planTurn` / `takeTurn`. Static subagents
//! ([`GatewaySubagent`]) run as children of the session, each on a stream of its own; a child's
//! answer is the call's. A message may carry the page's context (`context`), kept only under
//! `context_keys`.
//!
//! The sessions, their event logs, the runs (snapshots + journal) and the conversations live in a
//! [`GatewayStore`]: this process's memory by default, or files ([`FileGatewayStore`]) that a
//! gateway opened again ([`GatewayBuilder::open`]) goes on from - a parked turn still waits, a
//! turn or a child that was running is resumed from its run's snapshot (or started again when it
//! had no plan yet). One process serves one store.
//!
//! The guards (each with a `guard_*` test in `tests/gateway.rs`, or beside the code in
//! `session.rs` / `store.rs`): loopback only without a token; the bearer check (constant time,
//! health routes open); a request's head and its body each read under a deadline ([`serve`]: a
//! head that does not arrive is answered 408 and the connection closed); bodies bounded before
//! and while they are read; ids in routes and bodies (never a path; the file store takes only
//! ids for names); the caps on message length, queued messages, sessions, open streams, held
//! answers, kept items, subagent calls per round and per session, and a session's event log; the
//! cursor; an answer checked per kind, once, for its own session and never for an item a
//! subagent answers; a child's stream only for a child of THAT session; the page context only
//! under its allowed keys.

mod common;
mod pipelines;
#[cfg(feature = "gateway-postgres")]
pub mod postgres;
mod rules;
mod serving;
mod session;
mod shared;
mod store;
pub mod visitor;

pub use pipelines::GatewayPipeline;
pub use rules::{
    BearerCheck, Cursor, HttpError, PROTOCOL_VERSION, PROTOCOL_VERSION_HEADER, ParkedKind, Route,
    answer_kind_of, answer_problem, check_bind, constant_time_equal, format_cursor, is_id,
    match_route, parse_body, parse_cursor,
};
pub use shared::{SessionCommand, SessionRecord, SharedGatewayStore, TakenSession};
pub use store::{FileGatewayStore, FileRunStore, GatewayStore, StoredRow, StoredSession};
pub use visitor::{
    AnonymousVisitors, ClientIpOf, MemoryRateLimiter, Principal, RateDecision, RateLimiter,
    RateRule, SameSite, VisitorAuth, VisitorClaims, VisitorRates, sign_anonymous_cookie,
    sign_visitor_token,
};

use crate::agent::{Agent, MemoryRunStore, RunPersistence, create_agent, defer_result};
use crate::config::AgentConfig;
use crate::error::{Error, Result};
use crate::memory::store::{ContextStore, MemoryStore};
use crate::page_context::{PAGE_CONTEXT_DEFAULT_MAX_CHARS, PageContextConfig, clean_page_context};
use crate::storage::{Owner, StorageBackend};
use crate::subagent::{RemoteSubagentDispatch, SubagentToolOptions, create_subagent_tool};
use crate::tools::approval::{ToolApprovalDecision, ToolApprovalRequest};
use crate::tools::ask_user::{AskUserAnswer, AskUserRequest};
use crate::util::random_uuid;
use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue, Response, StatusCode};
use common::Common;
use futures::FutureExt;
use rules::{message_of, object_body, steer_of};
use serde_json::{Map, Value, json};
use session::{Accepted, AgentOf, Env, LoseSession, Session, SessionLimits, Write};
use std::collections::{HashMap, HashSet, VecDeque};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{OnceCell, mpsc, oneshot};
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;
use visitor::VisitorSettings;

/// Who may call.
#[derive(Clone, Default)]
pub enum GatewayAuth {
    /// No check: a local try. Loopback only ([`bind`] refuses anything else).
    #[default]
    None,
    /// Shared operator tokens (`Authorization: Bearer <token>`; more than one: rotation).
    Bearer(Vec<String>),
    /// The end users of one website ([`visitor`]): each reaches only the sessions they started;
    /// operator tokens next to them reach every session.
    Visitor(Box<VisitorAuth>),
}

impl std::fmt::Debug for GatewayAuth {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Never a token.
        f.write_str(match self {
            GatewayAuth::None => "None",
            GatewayAuth::Bearer(_) => "Bearer(..)",
            GatewayAuth::Visitor(_) => "Visitor(..)",
        })
    }
}

/// Which write an admission is asked about (swarm-shared's `IAdmission.route`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AdmitRoute {
    Create,
    Message,
    Answer,
}

/// What an [`AdmitHook`] is asked about: a write that can make the model work, AFTER the
/// credential, the session's owner and the caller's own rate buckets (visitor, address,
/// network) - a request that fails any of them spends nothing there - and BEFORE the buckets all
/// visitors share, so a request it refuses uses up nothing of those. The body is not read yet
/// (and is not given).
#[derive(Debug, Clone)]
pub struct Admission {
    pub principal: Principal,
    pub route: AdmitRoute,
    /// The session the request names (message, answer): already shown to be the caller's.
    pub session_id: Option<String>,
    pub headers: HeaderMap,
    /// The connection's address, when [`serve`] (or the host's server) recorded it.
    pub peer: Option<SocketAddr>,
}

/// Why an admission failed: `Refused` reaches the client as it is (its status, code and
/// message); `Failed` (anything else that went wrong) refuses too, as a `503` that names
/// nothing - never an open door.
#[derive(Debug)]
pub enum AdmitError {
    Refused(HttpError),
    Failed(String),
}

/// The host's own admission of a write (swarm-shared's `IGatewayDeps.admit`): a captcha, a
/// daily budget, a cap per session.
pub type AdmitHook = Arc<
    dyn Fn(Admission) -> futures::future::BoxFuture<'static, std::result::Result<(), AdmitError>>
        + Send
        + Sync,
>;

/// What an [`AdmitGiveBackHook`] hands over with its yes: run to give back what it counted for
/// this request, when a bucket all visitors share then refuses it (or its limiter fails); else
/// dropped. A failure in it is the hook's to report - the refusal stands.
pub type AdmissionGiveBack = futures::future::BoxFuture<'static, ()>;

/// An [`AdmitHook`] that counts something and can give it back
/// ([`GatewayBuilder::admit_with_give_back`]).
pub type AdmitGiveBackHook = Arc<
    dyn Fn(
            Admission,
        ) -> futures::future::BoxFuture<
            'static,
            std::result::Result<Option<AdmissionGiveBack>, AdmitError>,
        > + Send
        + Sync,
>;

/// What a [`CheckContextHook`] is told besides the context.
#[derive(Debug, Clone)]
pub struct ContextCheck {
    pub principal: Principal,
    /// The session it goes to; `None` for a session being started.
    pub session_id: Option<String>,
}

/// The host's own check of a message's page context (swarm-shared's `checkContext`), after
/// `context_keys` and the caps: what it answers is what the turn gets (`Ok(None)`: none). It
/// only narrows - its answer is held to the same keys and caps again. An `Err` drops the
/// context, never the message.
pub type CheckContextHook = Arc<
    dyn Fn(
            &Map<String, Value>,
            &ContextCheck,
        ) -> std::result::Result<Option<Map<String, Value>>, String>
        + Send
        + Sync,
>;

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
    /// Request headers the host's own checks read (an [`AdmitHook`]'s captcha token, ...),
    /// allowed by CORS's preflight besides the API's own: a browser on a listed origin sends
    /// them only then. Lowercase header names (`[a-z0-9][a-z0-9-]*`); anything else is refused
    /// when the gateway is built. Default none.
    pub cors_allow_headers: Vec<String>,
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
    /// Sessions in memory at most (default 1000). Room is made by a session nothing runs or
    /// waits in: an ended one first, then one nobody streams, then the longest idle; with none
    /// to spare the new one is refused (503). With a store the session only leaves memory and
    /// is read back on its next use - the gateway removes nothing from the store. Without one
    /// it is removed.
    pub max_sessions: usize,
    /// Open event streams at most (default 64); more: 503. One visitor has a share of them: a
    /// quarter, 4 at least.
    pub sse_max_connections: usize,
    /// The keep-alive comment of an idle stream (default 15000 ms).
    pub sse_keep_alive_ms: u64,
    /// The conversation a session keeps for its state at most (default 200000 characters).
    pub history_max_chars: usize,
    /// The events one stream keeps at most (default 20000) ...
    pub max_session_events: usize,
    /// ... and their size as JSON at most (default 8 MiB). The oldest are dropped first (the
    /// newest is always kept); a stream whose cursor is older than what is kept goes on from
    /// the oldest event there is - "every stored frame after the cursor", as a pruned event
    /// log of the reference gateway is read.
    pub max_session_event_bytes: usize,
    /// The page context a message may carry (`context` of `POST /sessions` and of a message):
    /// the keys the operator allows, exact names - every other key is dropped. Empty (the
    /// default): no context at all, a message's `context` is ignored. The values are cleaned
    /// and capped as the core does (`context_max_chars`, default 2000).
    pub context_keys: Vec<String>,
    pub context_max_chars: usize,
    /// Whether a message may ask to steer the running turn (`"steer": true`). Default yes.
    pub steer: bool,
    /// Static subagent calls started per round of a turn (default 4) and per session (50); a
    /// call beyond them is answered with an error the model reads.
    pub subagents_per_round: usize,
    pub subagents_per_session: usize,
    /// Pipeline calls started per round of a turn (default 2) and per session (20) (swarm's
    /// `PIPELINES_PER_ROUND` / `PIPELINES_PER_SESSION`); a call beyond them is answered with an
    /// error the model reads.
    pub pipelines_per_round: usize,
    pub pipelines_per_session: usize,
    /// What a static subagent's questions (an approval to ask, `ask_user`) do (swarm's
    /// `CHILD_ASK`, default [`ChildAsk::Park`]).
    pub child_ask: ChildAsk,
    /// A session ends after this long without a message, an answer or a turn that ends - not
    /// while a turn or a child runs (swarm's `SESSION_IDLE_TIMEOUT_MS`). A turn that waits for
    /// a person when it runs out ends as stopped. 0 (the default, the reference gateway's):
    /// never.
    pub idle_timeout_ms: u64,
    /// The attempts of one turn before it counts as failed (swarm's `TURN_MAX_ATTEMPTS`, 1 to
    /// 100). A turn whose run fails is tried again after 1 s, doubled to at most 30 s: its run
    /// resumed from its snapshot, or started again under the turn's next run id when nothing of
    /// it can be resumed. A refused model call or refused credentials are never tried again,
    /// nor is a stopped turn. Default 1 (the reference gateway's): no retry.
    pub max_turn_attempts: u32,
}

/// What a child's questions do (swarm's `CHILD_ASK`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum ChildAsk {
    /// The child's run parks; its items are the session's, owned by the child, answered by the
    /// person through the same answers route as the turn's; it resumes the same run once every
    /// one has its answer. The turn's stream says so (`subagent.waiting` / `subagent.resumed`).
    #[default]
    Park,
    /// Nobody is asked inside a child: an approval to ask is refused, `ask_user` is off.
    Deny,
}

impl Default for GatewayOptions {
    fn default() -> Self {
        GatewayOptions {
            auth: GatewayAuth::None,
            host: IpAddr::V4(Ipv4Addr::LOCALHOST),
            port: 0,
            cors_origins: vec![],
            cors_allow_headers: vec![],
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
            context_keys: vec![],
            context_max_chars: PAGE_CONTEXT_DEFAULT_MAX_CHARS,
            steer: true,
            subagents_per_round: 4,
            subagents_per_session: 50,
            pipelines_per_round: 2,
            pipelines_per_session: 20,
            child_ask: ChildAsk::Park,
            idle_timeout_ms: 0,
            max_turn_attempts: 1,
        }
    }
}

/// A static subagent of the gateway (the swarm's `SUBAGENTS`): a tool of the session's agent
/// whose call PARKS the turn, and an agent of its own that the session runs as a child, on a
/// stream of its own (`GET /sessions/:id/subagents/:itemId/events`); the child's answer is the
/// call's result. A question in it (an approval to ask, `ask_user`) parks the child for the
/// person, or is refused - [`GatewayOptions::child_ask`].
#[derive(Clone)]
pub struct GatewaySubagent {
    /// The tool's name: `[a-z][a-z0-9_-]{0,47}`, no `__`, not a tool of the agent's.
    pub name: String,
    /// When the parent model should call it.
    pub description: String,
    pub config: AgentConfig,
    /// Mark the tool read-only for the parent's approval gate.
    pub read_only: bool,
}

impl GatewaySubagent {
    pub fn new(
        name: impl Into<String>,
        description: impl Into<String>,
        config: AgentConfig,
    ) -> Self {
        GatewaySubagent {
            name: name.into(),
            description: description.into(),
            config,
            read_only: false,
        }
    }
}

/// The note a subagent call's parked item carries (swarm's `subagentNote`).
fn subagent_note(name: &str) -> String {
    format!(
        "subagent \"{name}\" runs as a child of this session; its answer will be this call's result"
    )
}

/// A lowercase header name (`[a-z0-9][a-z0-9-]*`).
fn cors_header_name_ok(name: &str) -> bool {
    let mut chars = name.chars();
    chars
        .next()
        .is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn subagent_name_ok(name: &str) -> bool {
    let mut chars = name.chars();
    chars.next().is_some_and(|c| c.is_ascii_lowercase())
        && name.len() <= 48
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' || c == '-')
        && !name.contains("__")
}

struct Inner {
    options: GatewayOptions,
    bearer: Option<BearerCheck>,
    /// Visitor auth: its settings and the operator tokens next to the visitors.
    visitor: Option<VisitorSettings>,
    operator: Option<BearerCheck>,
    limiter: Arc<dyn RateLimiter>,
    admit: Option<AdmitGiveBackHook>,
    check_context: Option<CheckContextHook>,
    env: Arc<Env>,
    /// What a session read from a shared store is built on: it never writes, never runs.
    replica_env: Arc<Env>,
    sessions: Sessions,
    /// A store several gateway processes share: sessions this process holds run here, the
    /// others are read from the store and written through their holder.
    shared: Option<Arc<dyn SharedGatewayStore>>,
    streams: AtomicUsize,
    /// The open streams of each visitor.
    visitor_streams: Mutex<HashMap<String, usize>>,
    closing: CancellationToken,
    unsaved: Unsaved,
    /// This process's own durable store: what left memory is read back from it.
    store: Option<Arc<dyn GatewayStore>>,
    /// The sessions that store has and memory does not. Locked after `sessions`.
    evicted: Mutex<HashSet<String>>,
    /// One session read back at a time.
    loading: tokio::sync::Mutex<()>,
}

type Sessions = Arc<Mutex<indexmap::IndexMap<String, Arc<Session>>>>;

/// The sessions with writes the store has not taken yet: `/readyz` says the backend is down
/// while there is one.
type Unsaved = Arc<Mutex<HashSet<String>>>;

/// A session this process gives up (a shared store: its lease is another's now, or a run's lease
/// could not be held): out of memory, what runs interrupted - nothing more of it is written.
fn evict(sessions: &Sessions, common: Option<&Common>, id: &str) {
    let session = sessions.lock().unwrap().shift_remove(id);
    if let Some(session) = session {
        session.retire();
        if let Some(common) = common {
            common.forget(id);
        }
    }
}

/// The gateway: cheap to clone, every clone is the same gateway.
#[derive(Clone)]
pub struct Gateway(Arc<Inner>);

/// One open event stream, counted until it is dropped - and, a visitor's, in their share.
struct StreamSlot(Arc<Inner>, Option<String>);

impl Drop for StreamSlot {
    fn drop(&mut self) {
        self.0.streams.fetch_sub(1, Ordering::SeqCst);
        if let Some(user) = &self.1 {
            let mut open = self.0.visitor_streams.lock().unwrap();
            if let Some(n) = open.get_mut(user) {
                *n -= 1;
                if *n == 0 {
                    open.remove(user);
                }
            }
        }
    }
}

/// How many of the `max` open streams one visitor may have: a quarter, 4 at least.
fn visitor_share(max: usize) -> usize {
    (max / 4).max(4).min(max)
}

/// How a gateway is put together: its agent, its options, its static subagents, its store.
pub struct GatewayBuilder {
    config: AgentConfig,
    options: GatewayOptions,
    subagents: Vec<GatewaySubagent>,
    pipelines: Vec<GatewayPipeline>,
    store: Option<Arc<dyn GatewayStore>>,
    shared: Option<Arc<dyn SharedGatewayStore>>,
    limiter: Option<Arc<dyn RateLimiter>>,
    admit: Option<AdmitGiveBackHook>,
    check_context: Option<CheckContextHook>,
    storage: Option<(Arc<dyn StorageBackend>, Owner)>,
}

impl GatewayBuilder {
    /// A store several gateway processes share ([`SharedGatewayStore`]; with the feature
    /// `gateway-postgres`, [`postgres::PostgresGatewayStore`]): each session is held by one
    /// process at a time - the one that runs it -, the others serve its state and streams from
    /// the store and send its writes to the holder; a session whose holder is gone is taken by
    /// the next process that needs it. The agents' runs get the store's run lease
    /// (`config.run_lease`) unless the host set one.
    pub fn shared_store(mut self, store: Arc<dyn SharedGatewayStore>) -> Self {
        self.store = Some(store.clone());
        self.shared = Some(store);
        self
    }

    /// A static subagent (see [`GatewaySubagent`]).
    pub fn subagent(mut self, subagent: GatewaySubagent) -> Self {
        self.subagents.push(subagent);
        self
    }

    /// A pipeline (see [`GatewayPipeline`]).
    pub fn pipeline(mut self, pipeline: GatewayPipeline) -> Self {
        self.pipelines.push(pipeline);
        self
    }

    /// Where the sessions, their streams, the runs and the conversations are kept (default:
    /// this process's memory - nothing survives it).
    pub fn store(mut self, store: Arc<dyn GatewayStore>) -> Self {
        self.store = Some(store);
        self
    }

    /// Keep the agents' run snapshots, call journals and conversations in the storage ports
    /// ([`StorageBackend`]: `runs`, `run_journal`, `session_messages`), a visitor's under the
    /// visitor's id as the owner and everything else under `operator`. The gateway's store
    /// keeps the sessions and their streams as before; what it held of runs and conversations
    /// is read while the storage has none of it, and is not written again - so there is no way
    /// back without losing what was written since. Every process of a shared store must be
    /// given the same. A config's own `persistence` / `memory` still win.
    pub fn storage(mut self, backend: Arc<dyn StorageBackend>, operator: Owner) -> Self {
        self.storage = Some((backend, operator));
        self
    }

    /// Where the visitors' rate buckets live (default: this process's memory).
    pub fn rate_limiter(mut self, limiter: Arc<dyn RateLimiter>) -> Self {
        self.limiter = Some(limiter);
        self
    }

    /// The host's admission of a write (see [`AdmitHook`]).
    pub fn admit(self, hook: AdmitHook) -> Self {
        self.admit_with_give_back(Arc::new(move |admission| {
            let asked = hook(admission);
            async move { asked.await.map(|()| None) }.boxed()
        }))
    }

    /// [`GatewayBuilder::admit`] for a hook that counts (see [`AdmitGiveBackHook`]). The gateway
    /// has one admission: the last of the two set.
    pub fn admit_with_give_back(mut self, hook: AdmitGiveBackHook) -> Self {
        self.admit = Some(hook);
        self
    }

    /// The host's check of a message's page context (see [`CheckContextHook`]).
    pub fn check_context(mut self, hook: CheckContextHook) -> Self {
        self.check_context = Some(hook);
        self
    }

    /// The gateway, with every session its store has: a parked turn still waits, a turn or a
    /// child that was running goes on from its run's snapshot. On a shared store nothing is
    /// read whole: the process renews its leases, takes the writes sent to it and takes the
    /// sessions nobody holds that have work to go on with.
    pub async fn open(self) -> Result<Gateway> {
        let store = self.store.clone();
        let gateway = self.build()?;
        if gateway.0.shared.is_some() {
            gateway.start_shared();
            return Ok(gateway);
        }
        let Some(store) = store else {
            return Ok(gateway);
        };
        let stored = store.load_sessions().await?;
        let mut restored = vec![];
        for one in stored {
            restored.push(Session::restore(one, gateway.0.env.clone())?);
        }
        // Memory keeps what has something to do, then the latest active, `max_sessions` in
        // all; the others are read back when they are used.
        restored.sort_by_cached_key(|s| {
            std::cmp::Reverse(match s.spare_rank() {
                None => (true, true, u64::MAX),
                Some((live, _, active_at)) => (false, live, active_at),
            })
        });
        let max = gateway.0.options.max_sessions;
        let mut kept = vec![];
        {
            let mut sessions = gateway.0.sessions.lock().unwrap();
            let mut evicted = gateway.0.evicted.lock().unwrap();
            for session in restored {
                if sessions.len() < max || session.spare_rank().is_none() {
                    sessions.insert(session.id.clone(), session.clone());
                    kept.push(session);
                } else {
                    evicted.insert(session.id.clone());
                }
            }
        }
        for session in kept {
            session.recover(session.unfinished());
            session.watch_idle();
        }
        Ok(gateway)
    }

    fn build(self) -> Result<Gateway> {
        let GatewayBuilder {
            mut config,
            options,
            subagents,
            pipelines,
            store,
            shared,
            limiter,
            admit,
            check_context,
            storage,
        } = self;
        if !(1..=100).contains(&options.max_turn_attempts) {
            return Err(Error::Config(format!(
                "max_turn_attempts must be 1 to 100, not {}",
                options.max_turn_attempts
            )));
        }
        for h in &options.cors_allow_headers {
            if !cors_header_name_ok(h) {
                return Err(Error::Config(format!(
                    "cors_allow_headers: not a header name: {h}"
                )));
            }
        }
        let visitor = match &options.auth {
            GatewayAuth::Visitor(auth) => {
                if options.cors_origins.iter().any(|o| o == "*") {
                    return Err(Error::Config(
                        "visitor auth: CORS origins must be listed exactly (no \"*\")".into(),
                    ));
                }
                Some(VisitorSettings::new(auth)?)
            }
            _ => None,
        };
        // An operator's owner a visitor could be named would put their rows together.
        if let Some((_, operator)) = &storage
            && visitor.is_some()
            && visitor::is_visitor_id(operator.as_str())
        {
            return Err(Error::Config(
                "storage: the operator's owner must not be a possible visitor id (use a \":\")"
                    .into(),
            ));
        }
        let common = storage.map(|(backend, operator)| Common::new(backend, operator));
        // A shared store: one process at a time runs a run (unless the host brought a lease).
        let run_lease = shared.as_ref().map(|s| s.run_lease());
        if config.run_lease.is_none() {
            config.run_lease = run_lease.clone();
        }
        let runs: Arc<dyn RunPersistence> = match &store {
            Some(store) => store.runs(),
            None => Arc::new(MemoryRunStore::with_journal()),
        };
        let runs = match &common {
            Some(common) => common.runs(runs),
            None => runs,
        };
        // Parking needs a journal: the host's store when it keeps one, else the gateway's.
        if config
            .persistence
            .as_ref()
            .is_none_or(|p| p.journal().is_none())
        {
            config.persistence = Some(runs.clone());
        }
        let runs = config.persistence.clone().unwrap_or(runs);
        let memory: Arc<dyn ContextStore> = match &store {
            Some(store) => store.memory(),
            None => Arc::new(MemoryStore::new()),
        };
        let memory = match &common {
            Some(common) => common.memory(memory),
            None => memory,
        };
        if config.memory.is_none() {
            config.memory = Some(memory.clone());
        }
        let budgets: session::Budgets = Arc::default();
        let mut memories: HashMap<Option<String>, Arc<dyn ContextStore>> = HashMap::new();
        memories.insert(
            None,
            config.memory.clone().unwrap_or_else(|| memory.clone()),
        );
        // What a pipeline's nodes resolve against: the worker as the host configured it.
        let base = config.clone();
        let mut names = HashSet::new();
        let mut children: HashMap<String, AgentConfig> = HashMap::new();
        for sub in subagents {
            if !subagent_name_ok(&sub.name) {
                return Err(Error::Config(format!(
                    "subagent \"{}\" must match [a-z][a-z0-9_-]{{0,47}} (and have no \"__\")",
                    sub.name
                )));
            }
            if config.tools.contains_key(&sub.name) || !names.insert(sub.name.clone()) {
                return Err(Error::Config(format!(
                    "subagent \"{}\" is already a tool of the agent",
                    sub.name
                )));
            }
            let (name, budgets) = (sub.name.clone(), budgets.clone());
            // Within the turn's budget (per round, per session) the call defers - the turn parks
            // and the session starts the child; beyond it, a tool error the model reads.
            let dispatch: RemoteSubagentDispatch = Arc::new(move |task, _ctx| {
                let taken =
                    session::take_dispatch(&budgets, task.parent_run_id.as_deref(), false, &name);
                let note = subagent_note(&name);
                async move {
                    match taken {
                        Ok(()) => Err(defer_result(Some(&note))),
                        Err(refusal) => Err(Error::msg(refusal)),
                    }
                }
                .boxed()
            });
            let mut tool = SubagentToolOptions::remote(&sub.name, &sub.description, dispatch);
            tool.read_only = sub.read_only;
            config
                .tools
                .insert(sub.name.clone(), create_subagent_tool(tool)?);
            let mut child = sub.config;
            if child.run_lease.is_none() {
                child.run_lease = run_lease.clone();
            }
            if child
                .persistence
                .as_ref()
                .is_none_or(|p| p.journal().is_none())
            {
                child.persistence = Some(runs.clone());
            }
            if child.memory.is_none() {
                child.memory = Some(memory.clone());
            }
            memories.insert(
                Some(sub.name.clone()),
                child.memory.clone().unwrap_or_else(|| memory.clone()),
            );
            let child = match options.child_ask {
                // Its questions park the child's run: the person answers them.
                ChildAsk::Park => park_questions(child),
                // Nobody to ask inside a child: its questions are refused.
                ChildAsk::Deny => {
                    if let Some(approval) = child.tool_approval.as_mut() {
                        approval.on_request = None;
                    }
                    child.ask_user = None;
                    child
                }
            };
            children.insert(sub.name, child);
        }
        let mut plans = HashMap::new();
        let mut nodes: HashMap<(String, String), AgentConfig> = HashMap::new();
        for p in pipelines {
            if !subagent_name_ok(&p.name) {
                return Err(Error::Config(format!(
                    "pipeline \"{}\" must match [a-z][a-z0-9_-]{{0,47}} (and have no \"__\")",
                    p.name
                )));
            }
            // (A subagent's name is a tool of the agent by now, and so is an earlier pipeline's.)
            if config.tools.contains_key(&p.name) {
                return Err(Error::Config(format!(
                    "pipeline \"{}\" is already a tool of the agent",
                    p.name
                )));
            }
            let plan = pipelines::check_pipeline(&p, &base)?;
            for node in plan.definition["nodes"].as_array().into_iter().flatten() {
                let id = node["id"].as_str().unwrap_or_default().to_string();
                // The visit's run on the gateway's runs: a restart resumes it from its journal.
                let mut node_config = pipelines::pipeline_node_config(&base, node);
                node_config.persistence = Some(runs.clone());
                if node_config.run_lease.is_none() {
                    node_config.run_lease = run_lease.clone();
                }
                nodes.insert((p.name.clone(), id), node_config);
            }
            let (name, budgets) = (p.name.clone(), budgets.clone());
            let dispatch: RemoteSubagentDispatch = Arc::new(move |task, _ctx| {
                let taken =
                    session::take_dispatch(&budgets, task.parent_run_id.as_deref(), true, &name);
                let note = pipelines::pipeline_note(&name);
                async move {
                    match taken {
                        Ok(()) => Err(defer_result(Some(&note))),
                        Err(refusal) => Err(Error::msg(refusal)),
                    }
                }
                .boxed()
            });
            let mut tool = SubagentToolOptions::remote(&p.name, &p.description, dispatch);
            tool.read_only = p.read_only;
            config
                .tools
                .insert(p.name.clone(), create_subagent_tool(tool)?);
            plans.insert(p.name, Arc::new(plan));
        }
        let config = park_questions(config);
        let bearer = match &options.auth {
            GatewayAuth::None => None,
            GatewayAuth::Bearer(tokens) => Some(BearerCheck::new(tokens)),
            GatewayAuth::Visitor(_) => None,
        };
        let operator = visitor
            .as_ref()
            .map(|v| BearerCheck::new(&v.operator_tokens));
        let unsaved = Unsaved::default();
        let sessions: Sessions = Arc::default();
        let persist = store.clone().map(|store| {
            writer(
                store,
                shared.clone(),
                sessions.clone(),
                unsaved.clone(),
                common.clone(),
            )
        });
        // A run's lease not held: the session goes (released after what it wrote), and the
        // next process that needs it - or a sweep - takes it again.
        let lose: Option<LoseSession> = shared.as_ref().map(|_| {
            let (sessions, persist) = (sessions.clone(), persist.clone());
            let common = common.clone();
            Arc::new(move |id: &str| {
                evict(&sessions, common.as_deref(), id);
                if let Some(tx) = &persist {
                    let _ = tx.send(Write::Release(id.to_string()));
                }
            }) as LoseSession
        });
        let agent_of = agents(config, children);
        let env = Arc::new(Env {
            agent_of,
            subagents: names,
            runs,
            persist,
            budgets,
            memories,
            pipelines: plans,
            node_agent_of: node_agents(nodes),
            lose,
            common,
            limits: SessionLimits {
                max_queued_messages: options.max_queued_messages,
                history_max_chars: options.history_max_chars,
                max_events: options.max_session_events,
                max_event_bytes: options.max_session_event_bytes,
                subagents_per_round: options.subagents_per_round,
                subagents_per_session: options.subagents_per_session,
                child_ask_park: options.child_ask == ChildAsk::Park,
                pipelines_per_round: options.pipelines_per_round,
                pipelines_per_session: options.pipelines_per_session,
                idle_timeout_ms: options.idle_timeout_ms,
                max_turn_attempts: options.max_turn_attempts,
            },
        });
        let mut replica_env = (*env).clone();
        replica_env.persist = None;
        replica_env.lose = None;
        Ok(Gateway(Arc::new(Inner {
            replica_env: Arc::new(replica_env),
            store: store.filter(|_| shared.is_none()),
            shared,
            options,
            bearer,
            visitor,
            operator,
            limiter: limiter.unwrap_or_else(|| Arc::new(MemoryRateLimiter::default())),
            admit,
            check_context,
            env,
            sessions,
            streams: AtomicUsize::new(0),
            visitor_streams: Mutex::default(),
            closing: CancellationToken::new(),
            unsaved,
            evicted: Mutex::default(),
            loading: tokio::sync::Mutex::new(()),
        })))
    }
}

/// The store's writer: one task, the writes in the order they were made. A write the store
/// does not take is kept - and every later write of its session behind it - and tried again
/// until it is taken: while the process lives nothing is lost or reordered, and `/readyz`
/// answers 503 while anything waits. On a shared store a write refused because the session's
/// lease is lost gives the session up here (it is another process's now), and what waited of it
/// goes with it.
fn writer(
    store: Arc<dyn GatewayStore>,
    shared: Option<Arc<dyn SharedGatewayStore>>,
    sessions: Sessions,
    unsaved: Unsaved,
    common: Option<Arc<Common>>,
) -> mpsc::UnboundedSender<Write> {
    let (tx, mut rx) = mpsc::unbounded_channel::<Write>();
    let writer = Writer {
        store,
        shared,
        sessions,
        common,
    };
    tokio::spawn(async move {
        let mut waiting = Waiting::new();
        let (mut pause, mut retry_at) = (RETRY_MIN, Instant::now());
        loop {
            let write = tokio::select! {
                write = rx.recv() => match write {
                    Some(write) => write,
                    None => break,
                },
                _ = tokio::time::sleep_until(retry_at), if !waiting.is_empty() => {
                    pause = if writer.retry(&mut waiting).await {
                        RETRY_MIN
                    } else {
                        (pause * 2).min(RETRY_MAX)
                    };
                    retry_at = Instant::now() + pause;
                    report(&unsaved, &waiting);
                    continue;
                }
            };
            if let Write::Barrier(done) = write {
                writer.retry(&mut waiting).await;
                report(&unsaved, &waiting);
                let _ = done.send(());
                continue;
            }
            let Some(id) = write.session_id().map(str::to_string) else {
                continue;
            };
            if let Some(queue) = waiting.get_mut(&id) {
                // A state says all of the one before it: only the latest of a row is kept.
                match (queue.back_mut(), &write) {
                    (Some(last @ Write::State(..)), Write::State(..)) => *last = write,
                    _ => queue.push_back(write),
                }
            } else if !writer.apply(&write).await && !writer.lost(&id) {
                if waiting.is_empty() {
                    (pause, retry_at) = (RETRY_MIN, Instant::now() + RETRY_MIN);
                }
                waiting.insert(id, VecDeque::from([write]));
                report(&unsaved, &waiting);
            }
        }
        writer.retry(&mut waiting).await;
    });
    tx
}

/// How long a write that failed waits for its next try: doubled while the store takes nothing.
const RETRY_MIN: Duration = Duration::from_millis(200);
const RETRY_MAX: Duration = Duration::from_secs(5);

/// The writes the store has not taken, per session, oldest first.
type Waiting = indexmap::IndexMap<String, VecDeque<Write>>;

fn report(unsaved: &Unsaved, waiting: &Waiting) {
    let mut unsaved = unsaved.lock().unwrap();
    unsaved.clear();
    unsaved.extend(waiting.keys().cloned());
}

struct Writer {
    store: Arc<dyn GatewayStore>,
    shared: Option<Arc<dyn SharedGatewayStore>>,
    sessions: Sessions,
    common: Option<Arc<Common>>,
}

impl Writer {
    /// Whether the store took the write. Each one may be made again: it says the same twice.
    async fn apply(&self, write: &Write) -> bool {
        let done = match write {
            Write::Release(id) => match &self.shared {
                Some(shared) => shared.release_session(id).await,
                None => Ok(()),
            },
            Write::State(id, state) => self.store.save_session(id, state).await,
            Write::Row(id, row) => self.store.append_event(id, row).await,
            Write::Compact(id, stream, rows) => {
                self.store.rewrite_stream(id, stream.as_deref(), rows).await
            }
            Write::Barrier(_) => Ok(()),
        };
        done.is_ok()
    }

    /// A shared store: the session's lease is another's now - it is given up here.
    fn lost(&self, id: &str) -> bool {
        let lost = self.shared.as_ref().is_some_and(|shared| !shared.holds(id));
        if lost {
            evict(&self.sessions, self.common.as_deref(), id);
        }
        lost
    }

    /// Each session's waiting writes, in order, up to the first the store does not take.
    /// Whether any was taken.
    async fn retry(&self, waiting: &mut Waiting) -> bool {
        let mut taken = false;
        let ids: Vec<String> = waiting.keys().cloned().collect();
        for id in ids {
            while let Some(write) = waiting.get(&id).and_then(VecDeque::front) {
                if self.apply(write).await {
                    taken = true;
                    if let Some(queue) = waiting.get_mut(&id) {
                        queue.pop_front();
                    }
                } else if self.lost(&id) {
                    waiting.shift_remove(&id);
                } else {
                    break;
                }
            }
            if waiting.get(&id).is_some_and(VecDeque::is_empty) {
                waiting.shift_remove(&id);
            }
        }
        taken
    }
}

/// The agents: the session's (built once, for every session) and each subagent's.
fn agents(config: AgentConfig, children: HashMap<String, AgentConfig>) -> AgentOf {
    let main: Arc<OnceCell<Arc<Agent>>> = Arc::new(OnceCell::new());
    let config = Arc::new(config);
    let children: Arc<HashMap<String, (AgentConfig, OnceCell<Arc<Agent>>)>> = Arc::new(
        children
            .into_iter()
            .map(|(k, v)| (k, (v, OnceCell::new())))
            .collect(),
    );
    Arc::new(move |name: Option<String>| {
        let (main, config, children) = (main.clone(), config.clone(), children.clone());
        async move {
            match name {
                None => main
                    .get_or_try_init(|| async {
                        create_agent((*config).clone()).await.map(Arc::new)
                    })
                    .await
                    .cloned(),
                Some(name) => {
                    let (child, cell) = children
                        .get(&name)
                        .ok_or_else(|| Error::msg(format!("no subagent \"{name}\" here")))?;
                    cell.get_or_try_init(|| async {
                        create_agent(child.clone()).await.map(Arc::new)
                    })
                    .await
                    .cloned()
                }
            }
        }
        .boxed()
    })
}

/// The pipelines' node agents, each built once, when its node first runs.
fn node_agents(nodes: HashMap<(String, String), AgentConfig>) -> session::NodeAgentOf {
    let nodes: Arc<HashMap<(String, String), (AgentConfig, OnceCell<Arc<Agent>>)>> = Arc::new(
        nodes
            .into_iter()
            .map(|(k, v)| (k, (v, OnceCell::new())))
            .collect(),
    );
    Arc::new(move |pipeline: String, node: String| {
        let nodes = nodes.clone();
        async move {
            let (config, cell) = nodes
                .get(&(pipeline.clone(), node.clone()))
                .ok_or_else(|| {
                    Error::msg(format!("no node \"{node}\" in pipeline \"{pipeline}\""))
                })?;
            cell.get_or_try_init(|| async { create_agent(config.clone()).await.map(Arc::new) })
                .await
                .cloned()
        }
        .boxed()
    })
}

/// The agent's questions PARK its turn: an approval the gate asks and an `ask_user` question
/// wait for the answers route, without holding the run (the core's journal).
fn park_questions(mut config: AgentConfig) -> AgentConfig {
    if let Some(approval) = config.tool_approval.as_mut() {
        approval.on_request = Some(Arc::new(
            |_request: ToolApprovalRequest, _cancel: CancellationToken| {
                async { Ok(ToolApprovalDecision::park()) }.boxed()
            },
        ));
    }
    if let Some(ask_user) = config.ask_user.as_mut() {
        ask_user.on_question =
            Arc::new(|_request: AskUserRequest, _cancel| async { Ok(AskUserAnswer::Park) }.boxed());
    }
    config
}

impl Gateway {
    /// A gateway for agents of `config`, in this process's memory. Every session's turns run
    /// on one agent of `config`: its `tool_approval` and `ask_user` questions PARK the turn
    /// until the session's answers route has their answers (`on_request` / `on_question` are
    /// the gateway's), a config without `memory` gets the gateway's (a conversation per
    /// session), and one whose `persistence` keeps no journal gets the gateway's runs.
    ///
    /// Panics when the options cannot work (visitor settings that are refused - a short secret,
    /// a CORS `*`; [`bind`] refuses the same first): [`Gateway::builder`] gives the error.
    pub fn new(config: AgentConfig, options: GatewayOptions) -> Self {
        Self::builder(config, options)
            .build()
            .unwrap_or_else(|e| panic!("the gateway's options are refused: {e}"))
    }

    /// A gateway with static subagents and a store (see [`GatewayBuilder`]).
    pub fn builder(config: AgentConfig, options: GatewayOptions) -> GatewayBuilder {
        GatewayBuilder {
            config,
            options,
            subagents: vec![],
            pipelines: vec![],
            store: None,
            shared: None,
            limiter: None,
            admit: None,
            check_context: None,
            storage: None,
        }
    }

    /// The axum router of the API.
    pub fn router(&self) -> axum::Router {
        axum::Router::new()
            .fallback(handle)
            .with_state(self.clone())
    }

    /// End every event stream and stop every running turn. With a store a running turn is
    /// interrupted, not stopped: a gateway opened on the store again goes on with it.
    pub fn close(&self) {
        self.0.closing.cancel();
        for session in self.0.sessions.lock().unwrap().values() {
            session.close();
        }
    }

    /// Every write made so far is in the store.
    pub async fn flush(&self) {
        if let Some(tx) = &self.0.env.persist {
            let (done, wait) = oneshot::channel();
            if tx.send(Write::Barrier(done)).is_ok() {
                let _ = wait.await;
            }
        }
    }

    /// Open event streams right now.
    pub fn open_streams(&self) -> usize {
        self.0.streams.load(Ordering::SeqCst)
    }

    /// End every stream, interrupt what runs, wait (5 s at most) for it to stop, write what is
    /// left - and, on a shared store, give up every session this process holds, so the next
    /// process takes them at once instead of after their leases run out.
    pub async fn shutdown(&self) {
        self.close();
        let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
        loop {
            let live = {
                let sessions = self.0.sessions.lock().unwrap();
                sessions.values().any(|s| s.is_live())
            };
            if !live || tokio::time::Instant::now() >= deadline {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        if let (Some(_), Some(tx)) = (&self.0.shared, &self.0.env.persist) {
            let ids: Vec<String> = self.0.sessions.lock().unwrap().keys().cloned().collect();
            for id in ids {
                let _ = tx.send(Write::Release(id));
            }
        }
        self.flush().await;
    }

    /// A shared store: renew the leases, take the writes sent here, take the sessions nobody
    /// holds that have work to go on with. Each loop ends with the gateway.
    fn start_shared(&self) {
        let Some(shared) = self.0.shared.clone() else {
            return;
        };
        let ttl = shared.lease_ttl_ms();
        let closing = self.0.closing.clone();
        // The leases: renewed every third of their life. A renew that fails is waited out only
        // while the leases may still be held (two thirds of their life since the last one that
        // worked): after that nothing shows this process holds anything, and it gives every
        // session up - the strict reading the run lease has too.
        {
            let (weak, shared, closing) =
                (Arc::downgrade(&self.0), shared.clone(), closing.clone());
            tokio::spawn(async move {
                let mut last_ok = tokio::time::Instant::now();
                loop {
                    tokio::select! {
                        _ = closing.cancelled() => return,
                        _ = tokio::time::sleep(Duration::from_millis(shared::renew_every_ms(ttl))) => {}
                    }
                    let Some(inner) = weak.upgrade() else {
                        return;
                    };
                    match shared.renew_sessions().await {
                        Ok(lost) => {
                            last_ok = tokio::time::Instant::now();
                            for id in lost {
                                evict(&inner.sessions, inner.env.common.as_deref(), &id);
                            }
                        }
                        Err(_) if last_ok.elapsed() >= Duration::from_millis(ttl * 2 / 3) => {
                            let ids: Vec<String> =
                                inner.sessions.lock().unwrap().keys().cloned().collect();
                            for id in ids {
                                evict(&inner.sessions, inner.env.common.as_deref(), &id);
                                let _ = shared.release_session(&id).await;
                            }
                        }
                        Err(_) => {}
                    }
                }
            });
        }
        // The writes other processes sent to the sessions this one holds.
        {
            let (weak, shared, closing) =
                (Arc::downgrade(&self.0), shared.clone(), closing.clone());
            tokio::spawn(async move {
                let mut changes = shared.command_changes();
                loop {
                    changes.borrow_and_update();
                    let Some(inner) = weak.upgrade() else {
                        return;
                    };
                    let gateway = Gateway(inner);
                    let ids: Vec<String> = gateway
                        .0
                        .sessions
                        .lock()
                        .unwrap()
                        .keys()
                        .filter(|id| shared.holds(id))
                        .cloned()
                        .collect();
                    if let Ok(commands) = shared.take_commands(&ids, 32).await {
                        for command in commands {
                            let reply = gateway.apply_command(&command);
                            let _ = shared.answer_command(&command.id, &reply).await;
                        }
                    }
                    drop(gateway);
                    tokio::select! {
                        _ = closing.cancelled() => return,
                        changed = changes.changed() => if changed.is_err() { return },
                        _ = tokio::time::sleep(Duration::from_millis(500)) => {}
                    }
                }
            });
        }
        // The sessions nobody holds that have work (a holder that crashed, or let go).
        {
            let (weak, closing) = (Arc::downgrade(&self.0), closing);
            let every = Duration::from_millis((ttl / 2).max(500));
            tokio::spawn(async move {
                loop {
                    let Some(inner) = weak.upgrade() else {
                        return;
                    };
                    let gateway = Gateway(inner);
                    let room = gateway
                        .0
                        .options
                        .max_sessions
                        .saturating_sub(gateway.0.sessions.lock().unwrap().len());
                    if room > 0
                        && let Ok(ids) = shared.unheld_sessions(room.min(16)).await
                    {
                        for id in ids {
                            if let Ok(TakenSession::Taken(stored)) = shared.take_session(&id).await
                            {
                                let _ = gateway.adopt(stored);
                            }
                        }
                    }
                    let _ = shared.sweep().await;
                    drop(gateway);
                    tokio::select! {
                        _ = closing.cancelled() => return,
                        _ = tokio::time::sleep(every) => {}
                    }
                }
            });
        }
    }

    /// A session this process has just taken from the shared store: it runs here from now on -
    /// a turn or a child that was running goes on from its run's snapshot.
    fn adopt(&self, stored: StoredSession) -> std::result::Result<Arc<Session>, HttpError> {
        let id = stored.id.clone();
        let session = match Session::restore(stored, self.0.env.clone()) {
            Ok(session) => session,
            Err(_) => {
                if let Some(tx) = &self.0.env.persist {
                    let _ = tx.send(Write::Release(id));
                }
                return Err(HttpError::internal());
            }
        };
        // Read before a write can find it in the map.
        let left = session.unfinished();
        let existing = {
            let mut sessions = self.0.sessions.lock().unwrap();
            match sessions.get(&id) {
                Some(existing) => Some(existing.clone()),
                None => {
                    sessions.insert(id, session.clone());
                    None
                }
            }
        };
        if let Some(existing) = existing {
            return Ok(existing);
        }
        session.recover(left);
        session.watch_idle();
        Ok(session)
    }

    /// A session to read: this process's, or - on a shared store - as the store has it.
    async fn find(&self, id: &str) -> std::result::Result<Target, HttpError> {
        if let Ok(session) = self.session(id) {
            return Ok(Target::Local(session));
        }
        let Some(shared) = &self.0.shared else {
            return self.reload(id).await.map(Target::Local);
        };
        match shared.read_session(id).await {
            Ok(Some(record)) => self.replica(id, record.state).map(Target::Remote),
            Ok(None) => Err(HttpError::not_found(format!("no session {id}"))),
            Err(_) => Err(unavailable()),
        }
    }

    fn replica(&self, id: &str, state: Value) -> std::result::Result<Arc<Session>, HttpError> {
        Session::restore(
            StoredSession {
                id: id.to_string(),
                state,
                rows: vec![],
            },
            self.0.replica_env.clone(),
        )
        .map_err(|_| HttpError::internal())
    }

    /// A session to write: this process's; on a shared store one nobody holds is taken here,
    /// and one another live process holds is written through it.
    async fn for_write(&self, id: &str) -> std::result::Result<Target, HttpError> {
        if let Ok(session) = self.session(id) {
            return Ok(Target::Local(session));
        }
        if self.0.shared.is_none() {
            return self.reload(id).await.map(Target::Local);
        }
        // In a task of its own: a request dropped half-way must not leave a session taken and
        // not served - its lease renewed, every write sent here and never applied.
        let (gateway, id) = (self.clone(), id.to_string());
        tokio::spawn(async move { gateway.take(&id).await })
            .await
            .unwrap_or_else(|_| Err(HttpError::internal()))
    }

    async fn take(&self, id: &str) -> std::result::Result<Target, HttpError> {
        let Some(shared) = &self.0.shared else {
            return Err(HttpError::internal());
        };
        match shared.take_session(id).await {
            Ok(TakenSession::Taken(stored)) => self.adopt(stored).map(Target::Local),
            Ok(TakenSession::Held) => Ok(Target::Holder),
            Ok(TakenSession::Missing) => Err(HttpError::not_found(format!("no session {id}"))),
            Err(_) => Err(unavailable()),
        }
    }

    /// A session this process's store has and memory does not: read back, once what was
    /// written before it left is in the store.
    async fn reload(&self, id: &str) -> std::result::Result<Arc<Session>, HttpError> {
        let missing = || HttpError::not_found(format!("no session {id}"));
        let Some(store) = &self.0.store else {
            return Err(missing());
        };
        if !self.0.evicted.lock().unwrap().contains(id) {
            // Maybe read back by another request a moment ago.
            return self.session(id);
        }
        let _one = self.0.loading.lock().await;
        if let Ok(session) = self.session(id) {
            return Ok(session);
        }
        self.flush().await;
        if self.0.unsaved.lock().unwrap().contains(id) {
            return Err(unavailable());
        }
        let Some(stored) = store.load_session(id).await.map_err(|_| unavailable())? else {
            self.0.evicted.lock().unwrap().remove(id);
            return Err(missing());
        };
        let session =
            Session::restore(stored, self.0.env.clone()).map_err(|_| HttpError::internal())?;
        let left = session.unfinished();
        {
            let mut sessions = self.0.sessions.lock().unwrap();
            self.make_room(&mut sessions)?;
            sessions.insert(id.to_string(), session.clone());
            self.0.evicted.lock().unwrap().remove(id);
        }
        session.recover(left);
        // Idle past its time while it was out of memory: ended before it is used.
        session.end_if_overdue();
        session.watch_idle();
        Ok(session)
    }

    /// Room for one more session in memory: an ended one leaves first, then one nobody
    /// streams, then the longest idle; one with something to do never does. With a store it
    /// only leaves memory (a shared one's lease is given up); without one it is removed. 503
    /// when there is no room to make.
    fn make_room(
        &self,
        sessions: &mut indexmap::IndexMap<String, Arc<Session>>,
    ) -> std::result::Result<(), HttpError> {
        let max = self.0.options.max_sessions;
        if sessions.len() < max {
            return Ok(());
        }
        let mut spare: Vec<((bool, bool, u64), String)> = {
            let unsaved = self.0.unsaved.lock().unwrap();
            sessions
                .iter()
                .filter(|(id, _)| !unsaved.contains(*id))
                .filter_map(|(id, s)| s.spare_rank().map(|rank| (rank, id.clone())))
                .collect()
        };
        // Nothing leaves when that would not make room.
        if sessions.len() - spare.len() >= max {
            return Err(unavailable());
        }
        spare.sort();
        for (_, id) in spare {
            if sessions.len() < max {
                break;
            }
            let Some(session) = sessions.get(&id).cloned() else {
                continue;
            };
            if !session.retire_if_idle() {
                continue;
            }
            sessions.shift_remove(&id);
            let common = self.0.env.common.clone();
            if self.0.shared.is_some() || self.0.store.is_some() {
                if let Some(common) = &common {
                    common.forget(&id);
                }
                if self.0.store.is_some() {
                    self.0.evicted.lock().unwrap().insert(id.clone());
                }
                if self.0.shared.is_some()
                    && let Some(tx) = &self.0.env.persist
                {
                    let _ = tx.send(Write::Release(id));
                }
            } else if let Some(common) = common {
                session.claim_conversation(&id);
                // Its claims leave with it, now: a session of this id may come at once.
                let leaving = common.take(&id);
                tokio::spawn(async move {
                    let _ = common.remove(leaving).await;
                });
            }
        }
        if sessions.len() < max {
            Ok(())
        } else {
            Err(unavailable())
        }
    }

    /// A write for a session: applied here, or sent to the process that holds it and its
    /// answer awaited (10 s; then `503`, and the write expires unapplied).
    async fn write(&self, id: &str, body: Value) -> std::result::Result<Value, HttpError> {
        // A copy this process gave up between the look-up and the write is looked up again.
        for _ in 0..3 {
            match self.for_write(id).await? {
                Target::Local(session) => match apply_write(&session, &body) {
                    Err(_) if session.is_retired() => continue,
                    done => return done,
                },
                Target::Remote(_) | Target::Holder => return self.forward(id, body).await,
            }
        }
        Err(unavailable())
    }

    async fn forward(&self, id: &str, body: Value) -> std::result::Result<Value, HttpError> {
        let Some(shared) = &self.0.shared else {
            return Err(HttpError::internal());
        };
        let mut changes = shared.session_changes(id);
        let command = shared
            .send_command(id, &body, FORWARD_MS)
            .await
            .map_err(|_| unavailable())?;
        let deadline = tokio::time::Instant::now() + Duration::from_millis(FORWARD_MS);
        loop {
            changes.borrow_and_update();
            match shared.command_reply(&command).await {
                Ok(Some(reply)) => return reply_of(&reply),
                Ok(None) => {}
                Err(_) => return Err(unavailable()),
            }
            if tokio::time::Instant::now() >= deadline {
                return Err(unavailable());
            }
            tokio::select! {
                _ = changes.changed() => {}
                _ = tokio::time::sleep(Duration::from_millis(250)) => {}
                _ = tokio::time::sleep_until(deadline) => {}
            }
        }
    }

    /// A write another process sent to a session this one holds: applied exactly as if it had
    /// come here. Its answer goes back through the store.
    fn apply_command(&self, command: &SessionCommand) -> Value {
        let result = match self.session(&command.session_id) {
            Ok(session) => apply_write(&session, &command.body),
            Err(_) => Err(unavailable()),
        };
        match result {
            Ok(body) => json!({"ok": body}),
            Err(err) => json!({"error": {
                "status": err.status,
                "code": err.code,
                "message": err.message,
                "headers": err.headers.iter().map(|(k, v)| json!([k, v])).collect::<Vec<_>>(),
            }}),
        }
    }

    async fn create_shared(
        &self,
        shared: &Arc<dyn SharedGatewayStore>,
        id: Option<String>,
        owner: Option<String>,
    ) -> std::result::Result<Arc<Session>, HttpError> {
        let id = id.unwrap_or_else(random_uuid);
        {
            let mut sessions = self.0.sessions.lock().unwrap();
            if sessions.contains_key(&id) {
                return Err(exists(&id));
            }
            self.make_room(&mut sessions)?;
        }
        match shared
            .create_session(
                &id,
                owner.as_deref(),
                &Session::initial_state(owner.clone()),
            )
            .await
        {
            Ok(true) => {}
            Ok(false) => return Err(exists(&id)),
            Err(_) => return Err(unavailable()),
        }
        let session = Session::new(id, self.0.env.clone(), owner);
        session.watch_idle();
        self.0
            .sessions
            .lock()
            .unwrap()
            .insert(session.id.clone(), session.clone());
        Ok(session)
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

    fn create_session(
        &self,
        id: Option<String>,
        owner: Option<String>,
    ) -> std::result::Result<Arc<Session>, HttpError> {
        let mut sessions = self.0.sessions.lock().unwrap();
        // A session-bound token starts the session it names - once, never one that is there.
        if let Some(id) = &id
            && (sessions.contains_key(id) || self.0.evicted.lock().unwrap().contains(id))
        {
            return Err(exists(id));
        }
        self.make_room(&mut sessions)?;
        let session = Session::new(id.unwrap_or_else(random_uuid), self.0.env.clone(), owner);
        session.watch_idle();
        sessions.insert(session.id.clone(), session.clone());
        Ok(session)
    }
}

/// How long a write sent to a session's holder is waited for (and lives in the store).
const FORWARD_MS: u64 = 10_000;

/// Where a session is.
enum Target {
    /// This process holds it.
    Local(Arc<Session>),
    /// Another process does: its state as the store has it (never written, never run here).
    Remote(Arc<Session>),
    /// Another live process holds it (a write found it so).
    Holder,
}

fn exists(id: &str) -> HttpError {
    HttpError::new(
        409,
        "session_exists",
        format!("session {id} exists already"),
    )
}

/// A write as the session takes it (here, or in the process that holds it): its body as the
/// client gets it, or the refusal.
///
/// ```text
/// {"kind":"message","message":{"id","text","thinking"?,"context"?},"steer":bool}
/// {"kind":"answer","requestId","value":{..},"allowed":["approval"|"tool",..]|null}
/// {"kind":"stop","end":bool}
/// ```
fn apply_write(session: &Arc<Session>, body: &Value) -> std::result::Result<Value, HttpError> {
    let bad = || HttpError::new(400, "invalid_body", "not a write of this gateway");
    match body["kind"].as_str() {
        Some("message") => {
            let m = &body["message"];
            let id = m["id"].as_str().filter(|id| is_id(id)).ok_or_else(bad)?;
            let message = rules::Incoming {
                id: id.to_string(),
                text: m["text"].as_str().ok_or_else(bad)?.to_string(),
                thinking: m["thinking"].as_str().map(str::to_string),
                context: m["context"].as_object().cloned(),
            };
            let steer = body["steer"].as_bool().unwrap_or(false);
            let mut answer = json!({"messageId": message.id});
            let decided = session.accept_message(message, steer)?;
            session.pump();
            if steer {
                answer["steer"] = json!(decided == Accepted::Steered);
            }
            Ok(answer)
        }
        Some("answer") => {
            let request_id = body["requestId"]
                .as_str()
                .filter(|id| is_id(id))
                .ok_or_else(bad)?;
            let value = body["value"].as_object().cloned().ok_or_else(bad)?;
            let allowed: Option<Vec<ParkedKind>> = match &body["allowed"] {
                Value::Null => None,
                Value::Array(kinds) => Some(
                    kinds
                        .iter()
                        .filter_map(|k| match k.as_str() {
                            Some("approval") => Some(ParkedKind::Approval),
                            Some("tool") => Some(ParkedKind::Tool),
                            _ => None,
                        })
                        .collect(),
                ),
                _ => return Err(bad()),
            };
            let accepted = session.accept_answer(request_id, value, allowed.as_deref())?;
            let mut answer = json!({"requestId": request_id, "kind": accepted.kind.as_str()});
            if accepted.held {
                answer["held"] = json!(true);
            }
            if let Some(child) = accepted.child {
                answer["child"] = child;
            }
            Ok(answer)
        }
        Some("stop") => {
            let end = body["end"].as_bool().unwrap_or(false);
            session.accept_stop(end)?;
            let mut answer = json!({"stopping": true});
            if end {
                answer["ending"] = json!(true);
            }
            Ok(answer)
        }
        _ => Err(bad()),
    }
}

/// The error codes a holder may answer with (an `HttpError`'s code is a `&'static str`).
const CODES: &[&str] = &[
    "already_answered",
    "answer_not_allowed",
    "answered_by_pipeline",
    "answered_by_subagent",
    "invalid_answer",
    "invalid_body",
    "invalid_message",
    "message_too_long",
    "not_found",
    "session_ended",
    "steer_not_allowed",
    "unavailable",
    "internal",
    "queue_full",
    "child_ended",
    "not_parked",
    "duplicate",
    "rate_limited",
    "invalid_id",
];

/// A holder's answer to a write, as this process gives it to the client.
fn reply_of(reply: &Value) -> std::result::Result<Value, HttpError> {
    if let Some(ok) = reply.get("ok") {
        return Ok(ok.clone());
    }
    let e = &reply["error"];
    let status = e["status"]
        .as_u64()
        .and_then(|s| u16::try_from(s).ok())
        .filter(|s| (400..600).contains(s))
        .unwrap_or(500);
    let code = e["code"]
        .as_str()
        .and_then(|c| CODES.iter().find(|k| **k == c).copied())
        .unwrap_or(if status >= 500 {
            "internal"
        } else {
            "invalid_body"
        });
    let message: String = e["message"]
        .as_str()
        .unwrap_or("")
        .chars()
        .take(2000)
        .collect();
    let mut err = HttpError::new(status, code, message);
    for pair in e["headers"].as_array().into_iter().flatten() {
        if pair[0] == "retry-after"
            && let Some(v) = pair[1].as_str()
        {
            err = err.header("retry-after", v.to_string());
        }
    }
    Err(err)
}

/// A message's page context as the turn gets it, or `None` (swarm-shared's `contextOf`).
/// Untrusted - the page, or the visitor, writes it: not an object is a 400; only the
/// operator's `context_keys` (none: ignored), cleaned and capped as the core does.
pub fn context_of(
    raw: Option<&Value>,
    keys: &[String],
    max_chars: usize,
) -> std::result::Result<Option<Map<String, Value>>, HttpError> {
    let raw = match raw {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::Object(_)) => raw.unwrap_or(&Value::Null),
        Some(_) => {
            return Err(HttpError::new(
                400,
                "invalid_context",
                "\"context\" must be an object",
            ));
        }
    };
    if keys.is_empty() {
        return Ok(None);
    }
    let config = PageContextConfig {
        max_chars: Some(max_chars),
        include: Some(keys.to_vec()),
        exclude: None,
    };
    Ok(clean_page_context(raw, Some(&config))
        .filter(|c| !c.entries.is_empty())
        .map(|c| {
            c.entries
                .into_iter()
                .map(|(k, v)| (k, Value::String(v)))
                .collect()
        }))
}

/// [`context_of`], then the host's check (`check`): what it answers is cleaned again under the
/// same keys and caps - it narrows, it never widens. `None` from it: no context.
fn checked_context_of(
    raw: Option<&Value>,
    keys: &[String],
    max_chars: usize,
    check: Option<&dyn Fn(&Map<String, Value>) -> Option<Map<String, Value>>>,
) -> std::result::Result<Option<Map<String, Value>>, HttpError> {
    let Some(clean) = context_of(raw, keys, max_chars)? else {
        return Ok(None);
    };
    let Some(check) = check else {
        return Ok(Some(clean));
    };
    let Some(checked) = check(&clean) else {
        return Ok(None);
    };
    context_of(Some(&Value::Object(checked)), keys, max_chars)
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
    credentials: bool,
    extra: &[String],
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
    // Visitor auth: the cookie and the credentials go with an exact origin only (a `*` is
    // refused when the gateway is built).
    if credentials {
        out.push(("access-control-allow-credentials", "true".into()));
    }
    if preflight {
        out.push(("access-control-allow-methods", "GET, POST, OPTIONS".into()));
        let mut names = vec!["authorization", "content-type", "last-event-id"];
        names.extend(extra.iter().map(String::as_str));
        out.push(("access-control-allow-headers", names.join(", ")));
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
    let credentials = gateway.0.visitor.is_some();
    if request.method() == axum::http::Method::OPTIONS {
        let response = Response::builder()
            .status(StatusCode::NO_CONTENT)
            .body(Body::empty())
            .unwrap_or_default();
        return with_headers(
            response,
            &cors_headers(
                origin.as_deref(),
                allowed,
                true,
                credentials,
                &gateway.0.options.cors_allow_headers,
            ),
        );
    }
    let cors = cors_headers(origin.as_deref(), allowed, false, credentials, &[]);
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
            let down = !inner.unsaved.lock().unwrap().is_empty();
            return Ok(json_response(
                if down { 503 } else { 200 },
                &json!({
                    "status": if down { "not ready" } else { "ready" },
                    "checks": {"events": "ok", "backend": if down { "down" } else { "ok" }},
                }),
                cors,
            ));
        }
        _ => {}
    }
    // Who calls: before anything of a session is read, and before the body is.
    if let Some(bearer) = &inner.bearer
        && !bearer.check(header(&parts.headers, "authorization").as_deref())
    {
        return Err(unauthorized(None));
    }
    let (principal, set_cookie) = authenticate(inner, &parts, &matched)?;
    let mut with_cookie;
    let cors = match set_cookie {
        Some(cookie) => {
            with_cookie = cors.to_vec();
            with_cookie.push(("set-cookie", cookie));
            &with_cookie[..]
        }
        None => cors,
    };
    // A visitor reaches only a session it started (and, with a session-bound token, only that
    // one): checked before anything else of the session is read; someone else's session and
    // one that does not exist answer the same 404.
    let target = match matched.session_id() {
        Some(id) => {
            let target = gateway.find(id).await;
            own_session(&principal, id, target.as_ref().ok())?;
            Some(target?)
        }
        None => None,
    };
    let visitor = inner.visitor.as_ref();
    if let (Route::Answer(..), Principal::Visitor { .. }, Some(v)) = (&matched, &principal, visitor)
        && v.answer_kinds.is_empty()
    {
        return Err(visitor::answer_not_allowed(None));
    }
    if matches!(
        matched,
        Route::Create | Route::Message(_) | Route::Answer(..)
    ) {
        // The caller's own buckets, the host's admission, then what all visitors share: a
        // request the admission refuses uses up nothing of the last.
        let (shared_buckets, own_buckets): (Vec<_>, Vec<_>) =
            visitor_buckets(inner, &principal, &parts)
                .into_iter()
                .partition(|(key, _)| key.starts_with("all:"));
        take_each(inner, &own_buckets).await?;
        let mut give_back = None;
        if let Some(admit) = &inner.admit {
            let admission = Admission {
                principal: principal.clone(),
                route: match matched {
                    Route::Create => AdmitRoute::Create,
                    Route::Message(_) => AdmitRoute::Message,
                    _ => AdmitRoute::Answer,
                },
                session_id: matched.session_id().map(str::to_string),
                headers: parts.headers.clone(),
                peer: peer_of(&parts),
            };
            give_back = match admit(admission).await {
                Ok(give_back) => give_back,
                Err(AdmitError::Refused(err)) => return Err(err),
                Err(AdmitError::Failed(_)) => return Err(unavailable()),
            };
        }
        if let Err(refused) = take_each(inner, &shared_buckets).await {
            if let Some(give_back) = give_back {
                give_back.await;
            }
            return Err(refused);
        }
    }
    // A visitor does not choose how hard the model thinks, unless the operator lets visitors:
    // the field is taken off, as if it had not been sent.
    let keeps_thinking = !matches!(principal, Principal::Visitor { .. })
        || visitor.is_some_and(|v| v.allow_thinking);
    let asked_by = |mut body: Map<String, Value>| {
        if !keeps_thinking {
            body.remove("thinking");
        }
        body
    };
    let max_chars = match (&principal, visitor.and_then(|v| v.message_max_chars)) {
        (Principal::Visitor { .. }, Some(limit)) => limit.min(inner.options.message_max_chars),
        _ => inner.options.message_max_chars,
    };
    let context = |body: &Map<String, Value>, session_id: Option<&str>| {
        let check = inner.check_context.as_ref().map(|hook| {
            let about = ContextCheck {
                principal: principal.clone(),
                session_id: session_id.map(str::to_string),
            };
            move |context: &Map<String, Value>| hook(context, &about).ok().flatten()
        });
        checked_context_of(
            body.get("context"),
            &inner.options.context_keys,
            inner.options.context_max_chars,
            check
                .as_ref()
                .map(|f| f as &dyn Fn(&Map<String, Value>) -> Option<Map<String, Value>>),
        )
    };
    match matched {
        Route::Healthz | Route::Readyz => unreachable!("answered above"),
        Route::Create => {
            let body = asked_by(object_body(
                read_json(gateway, &parts.headers, body).await?,
                false,
            )?);
            if !matches!(body.get("steer"), None | Some(Value::Bool(false))) {
                return Err(HttpError::new(
                    400,
                    "steer_not_here",
                    "a new session has no running turn: \"steer\" is for POST /sessions/:id/messages",
                ));
            }
            let first = match body.contains_key("message") {
                true => {
                    let mut first = message_of(&body, "message", max_chars, random_uuid)?;
                    first.context = context(&body, None)?;
                    Some(first)
                }
                false => None,
            };
            let (id, owner) = match &principal {
                Principal::Visitor {
                    user_id,
                    session_id,
                    ..
                } => (session_id.clone(), Some(user_id.clone())),
                Principal::Operator => (None, None),
            };
            let session = match &inner.shared {
                Some(shared) => gateway.create_shared(shared, id, owner).await?,
                None => gateway.create_session(id, owner)?,
            };
            let mut answer = json!({"sessionId": session.id});
            if let Some(first) = first {
                answer["messageId"] = json!(first.id);
                session.accept_message(first, false)?;
                session.pump();
            }
            let mut headers = cors.to_vec();
            headers.push(("location", format!("/sessions/{}", session.id)));
            Ok(json_response(201, &answer, &headers))
        }
        Route::Message(id) => {
            let body = asked_by(object_body(
                read_json(gateway, &parts.headers, body).await?,
                true,
            )?);
            let steer = steer_of(&body)?;
            if steer && !inner.options.steer {
                return Err(HttpError::new(
                    400,
                    "steer_not_allowed",
                    "this gateway does not take messages into a running turn: send it without \"steer\"",
                ));
            }
            let mut message = message_of(&body, "text", max_chars, random_uuid)?;
            message.context = context(&body, Some(&id))?;
            let write = json!({
                "kind": "message",
                "message": {
                    "id": message.id,
                    "text": message.text,
                    "thinking": message.thinking,
                    "context": message.context,
                },
                "steer": steer,
            });
            let answer = gateway.write(&id, write).await?;
            Ok(json_response(202, &answer, cors))
        }
        Route::Answer(id, request_id) => {
            let value = object_body(read_json(gateway, &parts.headers, body).await?, true)?;
            let allowed = match (&principal, visitor) {
                (Principal::Visitor { .. }, Some(v)) => Some(
                    v.answer_kinds
                        .iter()
                        .map(|k| k.as_str())
                        .collect::<Vec<_>>(),
                ),
                _ => None,
            };
            let write = json!({
                "kind": "answer",
                "requestId": request_id,
                "value": value,
                "allowed": allowed,
            });
            let answer = gateway.write(&id, write).await?;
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
            let answer = gateway
                .write(&id, json!({"kind": "stop", "end": end}))
                .await?;
            Ok(json_response(202, &answer, cors))
        }
        Route::State(_) => {
            let mut view = target_session(target)?.view()?;
            view["protocolVersion"] = json!(PROTOCOL_VERSION);
            Ok(json_response(200, &view, cors))
        }
        Route::Subagents(_) => {
            let session = target_session(target)?;
            Ok(json_response(
                200,
                &json!({"subagents": session.subagents()}),
                cors,
            ))
        }
        Route::Pipelines(_) => {
            let session = target_session(target)?;
            Ok(json_response(
                200,
                &json!({"pipelines": session.pipelines()}),
                cors,
            ))
        }
        Route::PipelineEvents(id, item, visit) => {
            let wanted = Some(Stream::Pipeline(item, visit));
            events(gateway, &parts, cors, &principal, &id, target, wanted).await
        }
        Route::Events(id) => events(gateway, &parts, cors, &principal, &id, target, None).await,
        Route::SubagentEvents(id, item) => {
            let wanted = Some(Stream::Child(item));
            events(gateway, &parts, cors, &principal, &id, target, wanted).await
        }
    }
}

fn target_session(target: Option<Target>) -> std::result::Result<Arc<Session>, HttpError> {
    match target {
        Some(Target::Local(session)) | Some(Target::Remote(session)) => Ok(session),
        _ => Err(HttpError::internal()),
    }
}

/// A child's stream: a static subagent's, or a pipeline call's (its own, or a node visit's).
enum Stream {
    Child(String),
    Pipeline(String, Option<(String, u32)>),
}

/// An event stream: the session's own (`stream` `None`) or a child's.
async fn events(
    gateway: &Gateway,
    parts: &axum::http::request::Parts,
    cors: &[(&'static str, String)],
    principal: &Principal,
    id: &str,
    target: Option<Target>,
    stream: Option<Stream>,
) -> std::result::Result<Response<Body>, HttpError> {
    let inner = &gateway.0;
    let from = cursor_of(parts)?;
    // The slot is taken before the session is looked at: the cap holds under a race.
    let open = inner.streams.fetch_add(1, Ordering::SeqCst);
    let mut slot = StreamSlot(inner.clone(), None);
    let too_many = || {
        HttpError::new(503, "too_many_streams", "too many open event streams")
            .header("retry-after", "5")
    };
    if open >= inner.options.sse_max_connections {
        return Err(too_many());
    }
    // And one visitor no more than their share of them.
    if let Principal::Visitor { user_id, .. } = principal {
        let mut visitors = inner.visitor_streams.lock().unwrap();
        let mine = visitors.entry(user_id.clone()).or_default();
        if *mine >= visitor_share(inner.options.sse_max_connections) {
            return Err(too_many());
        }
        *mine += 1;
        slot.1 = Some(user_id.clone());
    }
    let no_stream = || HttpError::not_found(format!("no such stream: {id}"));
    let (session, remote) = match target {
        Some(Target::Local(session)) => (session, false),
        Some(Target::Remote(session)) => (session, true),
        _ => return Err(no_stream()),
    };
    if remote {
        // Another process holds the session: the stream is read from the shared store.
        let Some(shared) = inner.shared.clone() else {
            return Err(no_stream());
        };
        let key = match stream {
            None => None,
            Some(Stream::Child(item)) if session.has_child(&item) => Some(item),
            Some(Stream::Pipeline(item, None))
                if !session::is_graph_item(&item) && session.has_pipeline_item(&item) =>
            {
                Some(item)
            }
            Some(Stream::Pipeline(item, Some((node, visit))))
                if session::is_graph_item(&item) || session.has_pipeline_item(&item) =>
            {
                let key = session::visit_stream(&item, &node, visit);
                let any = shared
                    .read_rows(id, Some(&key), (0, 0, 0), 1)
                    .await
                    .map_err(|_| unavailable())?;
                if any.is_empty() {
                    return Err(no_stream());
                }
                Some(key)
            }
            Some(_) => return Err(no_stream()),
        };
        let response = Response::builder()
            .status(StatusCode::OK)
            .header("content-type", "text/event-stream; charset=utf-8")
            .header("cache-control", "no-store, no-transform")
            .header("x-content-type-options", "nosniff")
            .header("x-accel-buffering", "no")
            .body(Body::from_stream(store_event_stream(
                shared,
                id.to_string(),
                key,
                from,
                session.has_ended(),
                slot,
                inner.closing.clone(),
                Duration::from_millis(inner.options.sse_keep_alive_ms.max(1)),
            )))
            .unwrap_or_default();
        return Ok(with_headers(response, cors));
    }
    // A child's stream only for an item a child of THIS session answers.
    let item = match stream {
        None => None,
        Some(Stream::Child(item)) if session.has_child(&item) => Some(item),
        Some(Stream::Pipeline(item, None)) if session.has_pipeline_stream(&item, None) => {
            Some(item)
        }
        Some(Stream::Pipeline(item, Some((node, visit))))
            if session.has_pipeline_stream(&item, Some((&node, visit))) =>
        {
            Some(session::visit_stream(&item, &node, visit))
        }
        Some(_) => return Err(no_stream()),
    };
    let response = Response::builder()
        .status(StatusCode::OK)
        .header("content-type", "text/event-stream; charset=utf-8")
        .header("cache-control", "no-store, no-transform")
        .header("x-content-type-options", "nosniff")
        .header("x-accel-buffering", "no")
        .body(Body::from_stream(event_stream(
            session,
            item,
            from,
            slot,
            inner.closing.clone(),
            Duration::from_millis(inner.options.sse_keep_alive_ms.max(1)),
        )))
        .unwrap_or_default();
    Ok(with_headers(response, cors))
}

/// Where a stream starts: `Last-Event-ID` (a reconnecting EventSource) over `?after=`.
fn unauthorized(message: Option<&str>) -> HttpError {
    HttpError::new(
        401,
        "unauthorized",
        message.unwrap_or("a valid bearer token is required"),
    )
    .header("www-authenticate", "Bearer")
}

fn query_token_rule() -> String {
    format!(
        "a token in ?access_token= must be a visitor token bound to one session that expires within {} seconds (a URL ends up in logs); send any other credential in the Authorization header",
        visitor::QUERY_TOKEN_MAX_SECONDS
    )
}

/// One parameter of a URL's query, percent-decoded (`+` a space), its first occurrence.
fn query_param(parts: &axum::http::request::Parts, name: &str) -> Option<String> {
    let query = parts.uri.query()?;
    let raw = query.split('&').find_map(|pair| {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        (k == name).then_some(v)
    })?;
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let decoded = (bytes[i] == b'%')
            .then(|| raw.get(i + 1..i + 3))
            .flatten()
            .and_then(|hex| u8::from_str_radix(hex, 16).ok());
        match (bytes[i], decoded) {
            (_, Some(b)) => {
                out.push(b);
                i += 3;
            }
            (b'+', None) => {
                out.push(b' ');
                i += 1;
            }
            (b, None) => {
                out.push(b);
                i += 1;
            }
        }
    }
    Some(String::from_utf8_lossy(&out).into_owned())
}

fn now_seconds() -> u64 {
    crate::util::now_ms() / 1000
}

/// Who calls, and a cookie to set on the answer (swarm-shared's `createAuthenticator`, visitor
/// mode; the other modes are an operator once the bearer check passed).
fn authenticate(
    inner: &Inner,
    parts: &axum::http::request::Parts,
    route: &Route,
) -> std::result::Result<(Principal, Option<String>), HttpError> {
    let Some(v) = &inner.visitor else {
        return Ok((Principal::Operator, None));
    };
    let stream = route.is_stream();
    let now = now_seconds();
    if let Some(given) = header(&parts.headers, "authorization") {
        // An explicit credential is the one that counts: a bad one is never replaced by the
        // cookie.
        let token = rules::bearer_token(&given).ok_or_else(|| unauthorized(None))?;
        if token.starts_with(&format!("{}.", visitor::VISITOR_TAG)) {
            let claims = visitor::verify_visitor_credential(
                &token,
                visitor::VISITOR_TAG,
                &v.verify_options(now),
            )
            .map_err(|_| unauthorized(None))?;
            return Ok((
                Principal::Visitor {
                    user_id: claims.user_id,
                    session_id: claims.session_id,
                    by_cookie: false,
                },
                None,
            ));
        }
        let operator = inner
            .operator
            .as_ref()
            .is_some_and(|o| o.check(Some(&given)));
        if !operator {
            return Err(unauthorized(None));
        }
        return Ok((Principal::Operator, None));
    }
    // An EventSource sends no header: a stream takes the token from its URL too - only a
    // visitor token bound to one session and short-lived (a URL lands in logs).
    if stream && let Some(query) = query_param(parts, "access_token") {
        if !query.starts_with(&format!("{}.", visitor::VISITOR_TAG)) {
            return Err(unauthorized(Some(&query_token_rule())));
        }
        let claims = visitor::verify_visitor_credential(
            &query,
            visitor::VISITOR_TAG,
            &v.verify_options(now),
        )
        .map_err(|_| unauthorized(None))?;
        let Some(session_id) = claims.session_id else {
            return Err(unauthorized(Some(&query_token_rule())));
        };
        if claims.expires_at.saturating_sub(now) > visitor::QUERY_TOKEN_MAX_SECONDS {
            return Err(unauthorized(Some(&query_token_rule())));
        }
        return Ok((
            Principal::Visitor {
                user_id: claims.user_id,
                session_id: Some(session_id),
                by_cookie: false,
            },
            None,
        ));
    }
    let Some(anonymous) = &v.anonymous else {
        return Err(unauthorized(None));
    };
    // The cookie goes with ANY request to this host, a cross-site one included: from an origin
    // that is neither listed nor the gateway's own, it is not taken.
    if let Some(origin) = header(&parts.headers, "origin")
        && !inner.options.cors_origins.contains(&origin)
        && !own_origin(&parts.headers, &origin)
    {
        return Err(HttpError::new(
            403,
            "origin_not_allowed",
            "this origin may not use the visitor cookie",
        ));
    }
    let new_cookie = |user_id: &str| -> std::result::Result<String, HttpError> {
        let value =
            visitor::sign_anonymous_cookie(&v.signing_secret, user_id, now + anonymous.ttl_seconds)
                .map_err(|_| HttpError::internal())?;
        Ok(visitor::set_cookie_header(
            &anonymous.cookie_name,
            &value,
            anonymous.ttl_seconds,
            anonymous.same_site,
        ))
    };
    let cookie = visitor::cookie_value(
        header(&parts.headers, "cookie").as_deref(),
        &anonymous.cookie_name,
    );
    let checked = cookie.and_then(|value| {
        let mut options = v.verify_options(now);
        options.max_lifetime_seconds = anonymous.ttl_seconds;
        visitor::verify_visitor_credential(&value, visitor::ANONYMOUS_TAG, &options).ok()
    });
    if let Some(claims) = checked {
        // Past half its life, the cookie is renewed (not on a stream: its headers go early).
        let renew = !stream && claims.expires_at.saturating_sub(now) < anonymous.ttl_seconds / 2;
        let set = if renew {
            Some(new_cookie(&claims.user_id)?)
        } else {
            None
        };
        return Ok((
            Principal::Visitor {
                user_id: claims.user_id,
                session_id: None,
                by_cookie: true,
            },
            set,
        ));
    }
    // No valid cookie (none, expired, tampered): only a new session names a new visitor.
    if *route != Route::Create {
        return Err(unauthorized(None));
    }
    let user_id = format!("anon-{}", random_uuid());
    let set = new_cookie(&user_id)?;
    Ok((
        Principal::Visitor {
            user_id,
            session_id: None,
            by_cookie: true,
        },
        Some(set),
    ))
}

/// Whether `origin` is the gateway's own: the scheme and the `Host` the request came to (a
/// browser never sends another site's Host with its Origin).
fn own_origin(headers: &HeaderMap, origin: &str) -> bool {
    header(headers, "host").is_some_and(|host| {
        origin == format!("https://{host}") || origin == format!("http://{host}")
    })
}

/// A visitor reaches only a session it started; a session-bound token only that one.
fn own_session(
    principal: &Principal,
    id: &str,
    target: Option<&Target>,
) -> std::result::Result<(), HttpError> {
    let Principal::Visitor {
        user_id,
        session_id,
        ..
    } = principal
    else {
        return Ok(());
    };
    if session_id.as_deref().is_some_and(|bound| bound != id) {
        return Err(visitor::not_your_session(id));
    }
    let owner = match target {
        Some(Target::Local(s)) | Some(Target::Remote(s)) => s.owner(),
        _ => None,
    };
    if owner.as_deref() != Some(user_id.as_str()) {
        return Err(visitor::not_your_session(id));
    }
    Ok(())
}

/// The rate buckets a visitor's write that can make the model work draws from, in order.
fn visitor_buckets(
    inner: &Inner,
    principal: &Principal,
    parts: &axum::http::request::Parts,
) -> Vec<(String, RateRule)> {
    let (Principal::Visitor { user_id, .. }, Some(v)) = (principal, &inner.visitor) else {
        return vec![];
    };
    let peer = peer_of(parts);
    let ip = v.client_ip.as_ref().and_then(|f| f(&parts.headers, peer));
    v.buckets(user_id, ip.as_deref())
}

/// One token of each bucket, in order, or 429. A limiter that fails refuses (503): never an open
/// door.
async fn take_each(
    inner: &Inner,
    buckets: &[(String, RateRule)],
) -> std::result::Result<(), HttpError> {
    for (key, rule) in buckets {
        match inner.limiter.take(key, *rule).await {
            Ok(RateDecision::Ok) => {}
            Ok(RateDecision::Wait { retry_after_ms }) => {
                return Err(visitor::too_many_requests(retry_after_ms));
            }
            Err(_) => return Err(unavailable()),
        }
    }
    Ok(())
}

/// The connection's address: [`serve`]'s, or axum's `ConnectInfo`.
fn peer_of(parts: &axum::http::request::Parts) -> Option<SocketAddr> {
    parts.extensions.get::<PeerAddr>().map(|p| p.0).or_else(|| {
        parts
            .extensions
            .get::<axum::extract::ConnectInfo<SocketAddr>>()
            .map(|c| c.0)
    })
}

/// An outage, as the client hears it: it names nothing (swarm-shared's `UNAVAILABLE_MESSAGE`).
fn unavailable() -> HttpError {
    HttpError::new(
        503,
        "unavailable",
        "the service is unavailable: try again shortly",
    )
    .header("retry-after", "2")
}

/// The address a connection [`serve`] accepted came from (for [`VisitorAuth::client_ip`]).
#[derive(Debug, Clone, Copy)]
pub struct PeerAddr(pub SocketAddr);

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
    item: Option<String>,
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
            // Asked before the read: what was written before the session ended is in it.
            let ended = session.has_ended();
            let rows = session.rows_after(item.as_deref(), cursor, BATCH);
            let full = rows.len() == BATCH;
            for (at, json) in rows {
                yield Ok(frame(at, &json));
                cursor = at;
            }
            if full {
                continue;
            }
            if ended && session::last_of_ended(item.is_some(), cursor) {
                break;
            }
            tokio::select! {
                changed = news.changed() => if changed.is_err() { break },
                _ = tokio::time::sleep(keep_alive) => yield Ok(": keep-alive\n\n".to_string()),
                _ = closing.cancelled() => break,
                // Out of memory here: the client connects again with its cursor.
                _ = session.closed().cancelled() => break,
            }
        }
    }
}

/// One SSE frame: the cursor as the `id:`, the event under `data:`.
fn frame(at: Cursor, json: &str) -> String {
    let id = format_cursor(at);
    format!(
        "id: {id}\ndata: {{\"cursor\":\"{id}\",\"turn\":{},\"event\":{json}}}\n\n",
        at.0
    )
}

/// How often a quiet stream from the shared store asks whether its session has ended.
const ENDED_EVERY: Duration = Duration::from_secs(5);

/// A stream of a session another process holds, read from the shared store: woken by its
/// notifications and read again every second besides (a notification can be missed). A store
/// that cannot be read ends the stream - the client reconnects with its cursor.
#[allow(clippy::too_many_arguments)]
fn store_event_stream(
    shared: Arc<dyn SharedGatewayStore>,
    id: String,
    key: Option<String>,
    from: Cursor,
    mut ended: bool,
    slot: StreamSlot,
    closing: CancellationToken,
    keep_alive: Duration,
) -> impl futures::Stream<Item = std::result::Result<String, std::convert::Infallible>> {
    async_stream::stream! {
        let _slot = slot;
        let mut cursor = from;
        let mut changes = shared.session_changes(&id);
        let mut quiet_since = tokio::time::Instant::now();
        let (mut woken, mut ask_at) = (false, quiet_since + ENDED_EVERY);
        yield Ok("retry: 2000\n\n".to_string());
        loop {
            changes.borrow_and_update();
            let Ok(rows) = shared.read_rows(&id, key.as_deref(), cursor, BATCH).await else {
                break;
            };
            let full = rows.len() == BATCH;
            let quiet = rows.is_empty();
            if !quiet {
                quiet_since = tokio::time::Instant::now();
            }
            for row in rows {
                yield Ok(frame(row.cursor, &row.event));
                cursor = row.cursor;
            }
            if full {
                continue;
            }
            if ended && session::last_of_ended(key.is_some(), cursor) {
                break;
            }
            // Ended meanwhile: asked when woken for nothing new, and now and then besides.
            if !ended && ((woken && quiet) || tokio::time::Instant::now() >= ask_at) {
                ask_at = tokio::time::Instant::now() + ENDED_EVERY;
                let Ok(Some(record)) = shared.read_session(&id).await else {
                    break;
                };
                ended = session::state_is_ended(&record.state);
                if ended {
                    // Read once more: what was written before it ended.
                    continue;
                }
            }
            if quiet_since.elapsed() >= keep_alive {
                quiet_since = tokio::time::Instant::now();
                yield Ok(": keep-alive\n\n".to_string());
            }
            let wait = keep_alive
                .saturating_sub(quiet_since.elapsed())
                .min(Duration::from_secs(1));
            woken = tokio::select! {
                changed = changes.changed() => if changed.is_err() { break } else { true },
                _ = tokio::time::sleep(wait) => false,
                _ = closing.cancelled() => break,
            };
        }
    }
}

// ── serving ──────────────────────────────────────────────────────────────

/// Listen where the options say. A gateway without a bearer token listens on loopback only:
/// anything else is refused here.
pub async fn bind(options: &GatewayOptions) -> Result<tokio::net::TcpListener> {
    let has_token = match &options.auth {
        GatewayAuth::Bearer(tokens) => tokens.iter().any(|t| !t.is_empty()),
        // Every request is a visitor's or an operator's: authenticated.
        GatewayAuth::Visitor(auth) => {
            VisitorSettings::new(auth)?;
            true
        }
        GatewayAuth::None => false,
    };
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
    if gateway.0.shared.is_some() {
        gateway.shutdown().await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ProviderModelSpec;

    #[tokio::test]
    async fn a_gateway_opened_on_its_store_keeps_no_more_sessions_in_memory_than_it_may() {
        let dir = std::env::temp_dir().join(format!("dudko-agent-open-{}", random_uuid()));
        let store = Arc::new(FileGatewayStore::new(&dir).unwrap());
        for id in ["s1", "s2", "s3"] {
            let state = Session::initial_state(None);
            store.save_session(id, &state).await.unwrap();
        }
        // One with a message waiting: it stays whatever the bound says.
        let mut busy = Session::initial_state(None);
        busy["inbox"] = json!([{"id": "m", "text": "hi", "at": 1}]);
        store.save_session("s4", &busy).await.unwrap();
        let config = AgentConfig::new(
            ProviderModelSpec::new("openai-compatible", "m")
                .base_url("http://127.0.0.1:9/v1")
                .api_key("test"),
        );
        let options = GatewayOptions {
            max_sessions: 2,
            ..GatewayOptions::default()
        };
        let gateway = Gateway::builder(config, options)
            .store(store)
            .open()
            .await
            .unwrap();
        let held: Vec<String> = gateway.0.sessions.lock().unwrap().keys().cloned().collect();
        assert_eq!(held.len(), 2, "{held:?}");
        assert!(held.contains(&"s4".to_string()), "{held:?}");
        assert_eq!(gateway.0.evicted.lock().unwrap().len(), 2);
        gateway.close();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
