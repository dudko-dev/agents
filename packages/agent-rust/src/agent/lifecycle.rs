//! An agent's life between runs (the Node core's `agent.ts`: `run`'s gate, the deferred tool
//! refreshes, `reconnect`, `close`). A run starts on the agent as it is and keeps it to its end;
//! a server's changed tool list is re-listed only while no run is going (the notices wait, and
//! are taken in turn when the last run ends); `reconnect` replaces the connection between runs
//! only; `close` can wait for the runs, and never takes longer than its budget.

use super::runner::{Core, build_core};
use crate::config::AgentConfig;
use crate::error::{Error, Result};
use crate::loop_types::Usage;
use crate::mcp::{ConnectMcpOptions, ConnectedMcp, McpServerConfig, McpSkillSnapshotMemory};
use crate::thinking::Stage;
use crate::tools::approval::ApprovalState;
use indexmap::{IndexMap, IndexSet};
use std::collections::HashSet;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, OnceLock, RwLock, Weak};
use std::time::{Duration, Instant};
use tokio::sync::Notify;
use tokio_util::sync::CancellationToken;

/// How [`crate::Agent::close_with`] ends the agent (the Node core's `ICloseOptions`).
#[derive(Debug, Clone, Copy)]
pub struct CloseOptions {
    /// Wait until the runs in flight end (or `timeout_ms` passes) before the MCP connections
    /// are closed. Default `false`: closed at once, a run in flight fails at its next call.
    pub wait_for_runs: bool,
    /// The budget of the WHOLE close: the wait for runs, then the teardown of the connections
    /// (a peer that never answers is abandoned when it runs out). Default 30 000 ms.
    pub timeout_ms: u64,
}

impl Default for CloseOptions {
    fn default() -> Self {
        CloseOptions {
            wait_for_runs: false,
            timeout_ms: DEFAULT_CLOSE_TIMEOUT_MS,
        }
    }
}

/// The default budget of `close`.
pub const DEFAULT_CLOSE_TIMEOUT_MS: u64 = 30_000;
/// How often `close` looks at the runs in flight while it waits for them.
const CLOSE_POLL_MS: u64 = 50;

/// What an agent keeps across a refresh or a reconnect: the person's answers (approval
/// state), what it spent, what it learnt of its models' reasoning, its copies of generated
/// skills.
#[derive(Clone)]
pub(crate) struct Carry {
    pub approval: Arc<ApprovalState>,
    pub usage: Arc<Mutex<Usage>>,
    pub reasoning: Arc<Mutex<HashSet<Stage>>>,
    /// A summary call was seen to reason (its model's id did not say so).
    pub summary_reasoner: Arc<AtomicBool>,
    pub memory: Arc<McpSkillSnapshotMemory>,
}

/// What the agent connects again on a reconnect, and builds its tools from on a refresh.
pub(crate) struct Remake {
    /// The config as the host gave it, without the servers' tools.
    pub base: AgentConfig,
    pub servers: IndexMap<String, McpServerConfig>,
    pub options: ConnectMcpOptions,
}

#[derive(Default)]
struct Life {
    active: usize,
    closed: bool,
    reconnecting: bool,
    refreshing: bool,
    /// Servers whose `tools/list_changed` came while the agent was busy.
    pending: IndexSet<String>,
}

pub(crate) struct AgentInner {
    core: RwLock<Arc<Core>>,
    life: Mutex<Life>,
    /// Woken when a refresh ends.
    settled: Notify,
    mcp: Mutex<Option<Arc<ConnectedMcp>>>,
    remake: Option<Remake>,
    carry: Carry,
}

/// The slot a connection's `on_tools_changed` reaches its agent through (filled once the agent
/// exists; a notice before that is for tools the agent is about to mount anyway).
pub(crate) type AgentSlot = Arc<OnceLock<Weak<AgentInner>>>;

/// The notice handler of an agent's MCP connection: the server is queued, and its tools are
/// re-listed as soon as no run is going.
pub(crate) fn tools_changed_handler(slot: AgentSlot) -> Arc<dyn Fn(&str) + Send + Sync> {
    Arc::new(move |server: &str| {
        let Some(inner) = slot.get().and_then(Weak::upgrade) else {
            return;
        };
        inner
            .life
            .lock()
            .unwrap()
            .pending
            .insert(server.to_string());
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn(drain(inner));
        }
    })
}

impl AgentInner {
    pub(crate) fn new(
        core: Core,
        mcp: Option<ConnectedMcp>,
        remake: Option<Remake>,
        slot: Option<&AgentSlot>,
    ) -> Arc<Self> {
        let carry = core.carry();
        let inner = Arc::new(AgentInner {
            core: RwLock::new(Arc::new(core)),
            life: Mutex::new(Life::default()),
            settled: Notify::new(),
            mcp: Mutex::new(mcp.map(Arc::new)),
            remake,
            carry,
        });
        if let Some(slot) = slot {
            let _ = slot.set(Arc::downgrade(&inner));
        }
        inner
    }

    pub(crate) fn core(&self) -> Arc<Core> {
        self.core.read().unwrap().clone()
    }

    pub(crate) fn mcp(&self) -> Option<Arc<ConnectedMcp>> {
        self.mcp.lock().unwrap().clone()
    }

    pub(crate) fn active_runs(&self) -> usize {
        self.life.lock().unwrap().active
    }

    /// A warning of the agent's own, outside a run (the Node core's agent-level `log` event):
    /// `on_warning` and the logger.
    fn warn(&self, message: &str) {
        let config = &self.core().config;
        if let Some(w) = &config.on_warning {
            w(message)
        }
        if let Some(sink) = &config.logger
            && crate::config::log_passes(config.log_level.as_deref(), "warn")
        {
            sink("warn", message)
        }
    }

    /// Wait for a refresh in flight (or for `cancel`): never reported, as it starts by itself.
    /// Returns with the lifecycle checked again under the same lock.
    async fn refresh_over(&self, cancel: Option<&CancellationToken>) -> Result<()> {
        loop {
            let notified = self.settled.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            if !self.life.lock().unwrap().refreshing {
                return Ok(());
            }
            match cancel {
                Some(c) => tokio::select! {
                    _ = c.cancelled() => return Err(Error::Aborted("Aborted".into())),
                    _ = notified => {}
                },
                None => notified.await,
            }
        }
    }
}

/// A run in flight: counted from its start to its end (or its drop), then the refreshes that
/// waited for it are taken.
pub(crate) struct ActiveRun {
    inner: Arc<AgentInner>,
}

impl Drop for ActiveRun {
    fn drop(&mut self) {
        let quiet = {
            let mut life = self.inner.life.lock().unwrap();
            life.active -= 1;
            life.active == 0 && !life.pending.is_empty()
        };
        if quiet && let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn(drain(self.inner.clone()));
        }
    }
}

/// The gate of `run`: a refresh in flight is waited for; a closed agent, or one that is
/// reconnecting, refuses. The run is counted until the returned guard is dropped.
pub(crate) async fn enter(
    inner: &Arc<AgentInner>,
    cancel: Option<&CancellationToken>,
) -> Result<ActiveRun> {
    loop {
        inner.refresh_over(cancel).await?;
        let mut life = inner.life.lock().unwrap();
        // A refresh that started between the wait and this lock is waited for too.
        if life.refreshing {
            continue;
        }
        if life.closed {
            return Err(Error::msg("Agent is closed"));
        }
        if life.reconnecting {
            return Err(Error::msg("Agent is reconnecting; retry shortly"));
        }
        life.active += 1;
        return Ok(ActiveRun {
            inner: inner.clone(),
        });
    }
}

/// Build the agent's core again over `tools` of its connection: the host's config, the
/// connection's tools merged in (a clash refuses), what the agent carries kept.
async fn rebuild(inner: &AgentInner, mcp: &ConnectedMcp) -> Result<Core> {
    let Some(remake) = &inner.remake else {
        return Err(Error::msg("the agent has no MCP servers of its own"));
    };
    let mut config = remake.base.clone();
    let mounted = mcp.tools();
    if let Some(name) = mounted.keys().find(|n| config.tools.contains_key(*n)) {
        return Err(Error::Config(format!(
            "Native tool \"{name}\" collides with an MCP-registered tool of the same name"
        )));
    }
    config.tools.extend(mounted);
    build_core(config, Some(&inner.carry)).await
}

fn swap_core(inner: &AgentInner, core: Core) {
    let old = std::mem::replace(&mut *inner.core.write().unwrap(), Arc::new(core));
    if let Some(book) = &old.book {
        book.release_mcp();
    }
}

/// Take the queued refreshes, one server at a time, while no run is going.
async fn drain(inner: Arc<AgentInner>) {
    {
        let mut life = inner.life.lock().unwrap();
        if life.refreshing
            || life.closed
            || life.reconnecting
            || life.active > 0
            || life.pending.is_empty()
        {
            return;
        }
        life.refreshing = true;
    }
    loop {
        let next = {
            let mut life = inner.life.lock().unwrap();
            if life.active > 0 || life.closed || life.reconnecting {
                None
            } else {
                life.pending.shift_remove_index(0)
            }
        };
        let Some(server) = next else { break };
        let Some(mcp) = inner.mcp() else { break };
        let refreshed = match mcp.refresh_server(&server).await {
            Ok(()) => rebuild(&inner, &mcp).await,
            Err(e) => Err(Error::from(e)),
        };
        match refreshed {
            Ok(core) => swap_core(&inner, core),
            Err(e) => inner.warn(&format!("[mcp] {server}: refresh failed - {e}")),
        }
    }
    inner.life.lock().unwrap().refreshing = false;
    inner.settled.notify_waiters();
}

/// `reconnect`: between runs only - the MCP connections are made again, the tools mounted
/// from the new ones, then the old ones closed (a failed reconnect leaves the agent as it was).
pub(crate) async fn reconnect(inner: &Arc<AgentInner>) -> Result<()> {
    loop {
        inner.refresh_over(None).await?;
        let mut life = inner.life.lock().unwrap();
        if life.refreshing {
            continue;
        }
        if life.closed {
            return Err(Error::msg("Agent is closed"));
        }
        if life.reconnecting {
            return Err(Error::msg("Already reconnecting"));
        }
        if life.active > 0 {
            return Err(Error::msg(format!(
                "Cannot reconnect with {} active run(s)",
                life.active
            )));
        }
        life.reconnecting = true;
        // The new connection lists afresh and subscribes again: the queued notices are stale.
        life.pending.clear();
        break;
    }
    let outcome = reconnect_now(inner).await;
    inner.life.lock().unwrap().reconnecting = false;
    outcome
}

async fn reconnect_now(inner: &Arc<AgentInner>) -> Result<()> {
    let Some(remake) = &inner.remake else {
        // Nothing of its own to connect: the agent is rebuilt as it is.
        return Ok(());
    };
    let fresh =
        crate::mcp::connect_mcp_servers(remake.servers.clone(), remake.options.clone()).await;
    let results = fresh.results();
    let failed: Vec<String> = results
        .iter()
        .filter(|r| !r.connected)
        .map(|r| format!("{}: {}", r.name, r.error.as_deref().unwrap_or("unknown")))
        .collect();
    // Nothing came up: the connection that works is not traded for none, whatever
    // `fail_on_no_tools` says of starting an agent without tools.
    if !results.is_empty() && failed.len() == results.len() {
        fresh.close().await;
        return Err(Error::Config(format!(
            "All {} configured MCP server(s) failed to connect [{}]",
            results.len(),
            failed.join("; ")
        )));
    }
    let core = match rebuild(inner, &fresh).await {
        Ok(core) => core,
        Err(e) => {
            fresh.close().await;
            return Err(e);
        }
    };
    let old = inner.mcp.lock().unwrap().replace(Arc::new(fresh));
    swap_core(inner, core);
    // Closed only once the new one is in place.
    if let Some(old) = old {
        old.close().await;
    }
    if !failed.is_empty() {
        inner.warn(&format!(
            "[mcp] reconnected without {} of {} server(s): their tools are gone until a later reconnect [{}]",
            failed.len(),
            results.len(),
            failed.join("; ")
        ));
    }
    Ok(())
}

/// `close`: no run starts after it; with `wait_for_runs`, the runs in flight are waited for
/// within the budget; the MCP teardown gets what is left of it and is abandoned after.
pub(crate) async fn close(inner: &Arc<AgentInner>, options: CloseOptions) {
    inner.life.lock().unwrap().closed = true;
    let deadline = Instant::now() + Duration::from_millis(options.timeout_ms);
    if options.wait_for_runs {
        while inner.active_runs() > 0 && Instant::now() < deadline {
            let left = deadline.saturating_duration_since(Instant::now());
            tokio::time::sleep(left.min(Duration::from_millis(CLOSE_POLL_MS))).await;
        }
    }
    let active = inner.active_runs();
    if active > 0 {
        inner.warn(&format!(
            "[agent] close called with {active} active run(s); they will fail mid-flight"
        ));
    }
    if let Some(book) = &inner.core().book {
        book.release_mcp();
    }
    let Some(mcp) = inner.mcp() else { return };
    let budget = deadline.saturating_duration_since(Instant::now());
    if tokio::time::timeout(budget, mcp.close()).await.is_err() {
        inner.warn(&format!(
            "[agent] MCP teardown exceeded {}ms; abandoning transport(s)",
            budget.as_millis()
        ));
    }
}
