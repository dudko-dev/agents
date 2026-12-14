//! The deprecated HTTP+SSE transport (2024-11-05): a dropped stream, opened again - the port of
//! the cores' `mcp/sse-reconnect.ts` (the same names, rules and sentences).
//!
//! On that transport the GET stream IS the session: a stream that drops takes the session with
//! it, and a new stream is a NEW session - so "reconnecting" is a new connection: the handshake
//! again (`initialize`) and the tools listed again. This file keeps the schedule and the state;
//! the connector does the connecting.
//!
//! - Attempt n (0, 1, ...) waits `initial_reconnection_delay * grow_factor^n`, at most
//!   `max_reconnection_delay`; after `max_retries` failed attempts the server is given up on
//!   ("down") until the host connects it again. A reconnection that succeeds starts the count
//!   afresh at the next drop.
//! - A call in flight when the stream dropped is NOT sent again (`dropped`).
//! - A call made while reconnecting waits for it, at most the connect deadline, then fails with
//!   `reconnecting`; once the attempts are spent, with `down`.

use crate::mcp::transport::{McpError, McpLog};
use futures::future::BoxFuture;
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;

/// The backoff of a dropped stream as a host gives it: the names and meaning of Streamable
/// HTTP's `reconnection`. A field left out, or not a usable number, keeps its default.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct McpReconnectionOptions {
    /// The wait before the first attempt, in ms (default 1000).
    pub initial_reconnection_delay: Option<f64>,
    /// The longest wait between two attempts, in ms (default 30 000).
    pub max_reconnection_delay: Option<f64>,
    /// Each wait is the one before times this (default 1.5).
    pub reconnection_delay_grow_factor: Option<f64>,
    /// Failed attempts in a row before the server is given up on (default 5; 0: none is made).
    pub max_retries: Option<f64>,
}

/// The options a connection uses (every field set).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct McpSseReconnection {
    pub initial_reconnection_delay: f64,
    pub max_reconnection_delay: f64,
    pub reconnection_delay_grow_factor: f64,
    pub max_retries: u32,
}

impl Default for McpSseReconnection {
    fn default() -> Self {
        McpSseReconnection {
            initial_reconnection_delay: 1000.0,
            max_reconnection_delay: 30_000.0,
            reconnection_delay_grow_factor: 1.5,
            max_retries: 5,
        }
    }
}

/// `given` over the defaults, field by field; a field that is not a usable number (finite, not
/// negative; the grow factor at least 1, the retries whole) keeps its default.
pub fn mcp_sse_reconnection_of(given: Option<&McpReconnectionOptions>) -> McpSseReconnection {
    let d = McpSseReconnection::default();
    let pick = |value: Option<f64>, fallback: f64, ok: &dyn Fn(f64) -> bool| match value {
        Some(v) if v.is_finite() && v >= 0.0 && ok(v) => v,
        _ => fallback,
    };
    let g = given.copied().unwrap_or_default();
    McpSseReconnection {
        initial_reconnection_delay: pick(
            g.initial_reconnection_delay,
            d.initial_reconnection_delay,
            &|_| true,
        ),
        max_reconnection_delay: pick(g.max_reconnection_delay, d.max_reconnection_delay, &|_| {
            true
        }),
        reconnection_delay_grow_factor: pick(
            g.reconnection_delay_grow_factor,
            d.reconnection_delay_grow_factor,
            &|v| v >= 1.0,
        ),
        max_retries: pick(g.max_retries, d.max_retries as f64, &|v| v == v.round()) as u32,
    }
}

/// The wait before attempt `attempt` (0, 1, ...), in ms.
pub fn mcp_sse_reconnect_delay(options: &McpSseReconnection, attempt: u32) -> u64 {
    let grown = options.initial_reconnection_delay
        * options.reconnection_delay_grow_factor.powi(attempt as i32);
    crate::util::js_round(grown.min(options.max_reconnection_delay))
}

/// Why a call to a server over HTTP+SSE failed without a result: `dropped` (in flight when the
/// stream dropped; not sent again), `reconnecting` (did not come back within the wait), `down`
/// (the attempts were spent).
pub fn mcp_sse_unavailable_message(
    server: &str,
    reason: &str,
    tool: Option<&str>,
    wait_ms: Option<u64>,
    attempts: Option<u32>,
) -> String {
    match reason {
        "dropped" => format!(
            "MCP server \"{server}\": the HTTP+SSE stream dropped while {} was in flight; the call was not sent again (a tool call may not be safe to repeat), and whether the server ran it is unknown",
            tool.map(|t| format!("\"{t}\""))
                .unwrap_or_else(|| "the call".into())
        ),
        "reconnecting" => format!(
            "MCP server \"{server}\" is reconnecting (its HTTP+SSE stream dropped) and did not come back within {} ms; the call was not sent",
            wait_ms.unwrap_or(0)
        ),
        _ => format!(
            "MCP server \"{server}\" is down: its HTTP+SSE stream dropped and {} reconnection attempt(s) failed; the call was not sent - connect the server again",
            attempts.unwrap_or(0)
        ),
    }
}

pub(crate) fn sse_unavailable(
    server: &str,
    reason: &'static str,
    tool: Option<&str>,
    wait_ms: Option<u64>,
    attempts: Option<u32>,
) -> McpError {
    McpError::SseUnavailable {
        server: server.to_string(),
        reason,
        message: mcp_sse_unavailable_message(server, reason, tool, wait_ms, attempts),
    }
}

/// Where one server's reconnection stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum McpSseState {
    Connected,
    Reconnecting,
    Down,
    Closed,
}

/// One attempt: a new stream, the handshake and the listing, the connection switched to it.
pub type McpSseReconnect = Arc<dyn Fn() -> BoxFuture<'static, Result<(), String>> + Send + Sync>;

struct Inner {
    server: String,
    options: McpSseReconnection,
    reconnect: Mutex<Option<McpSseReconnect>>,
    log: McpLog,
    state: watch::Sender<McpSseState>,
    drops: AtomicU64,
    attempts: AtomicU32,
    stopped: CancellationToken,
}

/// One server's reconnection (`createMcpSseReconnector`).
#[derive(Clone)]
pub struct McpSseReconnector {
    inner: Arc<Inner>,
}

impl McpSseReconnector {
    pub fn new(
        server: &str,
        options: McpSseReconnection,
        reconnect: McpSseReconnect,
        log: McpLog,
    ) -> Self {
        McpSseReconnector {
            inner: Arc::new(Inner {
                server: server.to_string(),
                options,
                reconnect: Mutex::new(Some(reconnect)),
                log,
                state: watch::channel(McpSseState::Connected).0,
                drops: AtomicU64::new(0),
                attempts: AtomicU32::new(0),
                stopped: CancellationToken::new(),
            }),
        }
    }

    pub fn state(&self) -> McpSseState {
        *self.inner.state.borrow()
    }

    /// How many times the stream dropped: a call that saw this change while in flight was cut.
    pub fn drops(&self) -> u64 {
        self.inner.drops.load(Ordering::SeqCst)
    }

    fn is(&self, state: McpSseState) -> bool {
        self.state() == state
    }

    fn settle(&self, next: McpSseState) {
        self.inner.state.send_replace(next);
    }

    async fn run(self) {
        let (i, max) = (&self.inner, self.inner.options.max_retries);
        loop {
            let attempts = i.attempts.load(Ordering::SeqCst);
            if attempts >= max {
                (i.log)(
                    "error",
                    &format!(
                        "[mcp] {}: gave up reconnecting the HTTP+SSE stream after {attempts} attempt(s) - the server is down; connect it again",
                        i.server
                    ),
                );
                self.settle(McpSseState::Down);
                return;
            }
            let delay = mcp_sse_reconnect_delay(&i.options, attempts);
            tokio::select! {
                _ = i.stopped.cancelled() => return,
                _ = tokio::time::sleep(Duration::from_millis(delay)) => {}
            }
            if !self.is(McpSseState::Reconnecting) {
                return;
            }
            let attempts = i.attempts.fetch_add(1, Ordering::SeqCst) + 1;
            let Some(reconnect) = i.reconnect.lock().unwrap().clone() else {
                return;
            };
            let outcome = tokio::select! {
                _ = i.stopped.cancelled() => return,
                r = reconnect() => r,
            };
            if !self.is(McpSseState::Reconnecting) {
                return;
            }
            match outcome {
                Err(err) => {
                    let more = attempts < max;
                    (i.log)(
                        "warn",
                        &format!(
                            "[mcp] {}: reconnection attempt {attempts} of {max} failed - {err}{}",
                            i.server,
                            if more {
                                format!(
                                    "; the next in {} ms",
                                    mcp_sse_reconnect_delay(&i.options, attempts)
                                )
                            } else {
                                String::new()
                            }
                        ),
                    );
                }
                Ok(()) => {
                    (i.log)(
                        "info",
                        &format!(
                            "[mcp] {}: reconnected over HTTP+SSE (a new session, after {attempts} attempt(s) and {delay} ms of the last wait)",
                            i.server
                        ),
                    );
                    i.attempts.store(0, Ordering::SeqCst);
                    self.settle(McpSseState::Connected);
                    return;
                }
            }
        }
    }

    /// The stream dropped (`why`): reconnect. Ignored unless connected. `true` when it started.
    pub fn dropped(&self, why: &str) -> bool {
        let i = &self.inner;
        let mut started = false;
        i.state.send_if_modified(|s| {
            started = *s == McpSseState::Connected;
            if started {
                *s = McpSseState::Reconnecting;
            }
            started
        });
        if !started {
            return false;
        }
        i.drops.fetch_add(1, Ordering::SeqCst);
        i.attempts.store(0, Ordering::SeqCst);
        let max = i.options.max_retries;
        (i.log)(
            "warn",
            &format!(
                "[mcp] {}: the HTTP+SSE stream dropped ({why}); calls in flight fail, {}",
                i.server,
                if max > 0 {
                    format!(
                        "reconnecting in {} ms (at most {max} attempt(s))",
                        mcp_sse_reconnect_delay(&i.options, 0)
                    )
                } else {
                    "no reconnection is tried (maxRetries: 0)".to_string()
                }
            ),
        );
        tokio::spawn(self.clone().run());
        true
    }

    /// Completes when a call may be sent: at once while connected (and after [`Self::stop`]);
    /// while reconnecting, once it is back - at most `wait_ms`, or until `cancel` gives up.
    pub async fn ready(
        &self,
        wait_ms: u64,
        cancel: Option<&CancellationToken>,
    ) -> Result<(), McpError> {
        let i = &self.inner;
        let down = || {
            sse_unavailable(
                &i.server,
                "down",
                None,
                None,
                Some(i.attempts.load(Ordering::SeqCst)),
            )
        };
        let mut state = i.state.subscribe();
        let settled = async {
            loop {
                match *state.borrow_and_update() {
                    McpSseState::Connected | McpSseState::Closed => return Ok(()),
                    McpSseState::Down => return Err(down()),
                    McpSseState::Reconnecting => {}
                }
                if state.changed().await.is_err() {
                    return Ok(());
                }
            }
        };
        let cancelled = async {
            match cancel {
                Some(c) => c.cancelled().await,
                None => futures::future::pending().await,
            }
        };
        tokio::select! {
            biased;
            r = settled => r,
            _ = cancelled => Err(McpError::aborted()),
            _ = tokio::time::sleep(Duration::from_millis(wait_ms)) => {
                Err(sse_unavailable(&i.server, "reconnecting", None, Some(wait_ms), None))
            }
        }
    }

    /// For good: no attempt, no log. Safe to call twice.
    pub fn stop(&self) {
        self.inner.stopped.cancel();
        // The closure holds the connection: let it go.
        self.inner.reconnect.lock().unwrap().take();
        if !self.is(McpSseState::Closed) {
            self.settle(McpSseState::Closed);
        }
    }
}
