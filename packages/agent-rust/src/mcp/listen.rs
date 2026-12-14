//! What keeps a 2026-07-28 connection's `subscriptions/listen` stream open (the cores'
//! `mcp/listen.ts`): the stream is opened again when it ends while the connection is open - with
//! a jittered backoff from 1 s to 60 s, at most 10 attempts in a row (a stream that stays up a
//! minute resets the count) - and never after a final refusal (401 / 403 / 404 / 405, -32601,
//! -32602). Once a stream is back the tool list is reported as changed: a change in the gap was
//! announced to nobody.

use crate::mcp::transport::{McpError, McpListenSubscription, McpLog};
use futures::future::BoxFuture;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::oneshot;
use tokio_util::sync::CancellationToken;

pub const MCP_LISTEN_RETRY_BASE_MS: u64 = 1000;
pub const MCP_LISTEN_RETRY_MAX_MS: u64 = 60_000;
pub const MCP_LISTEN_STABLE_MS: u64 = 60_000;
pub const MCP_LISTEN_MAX_ATTEMPTS: u32 = 10;

/// The delay before attempt `attempt` (1-based): the full exponential delay less up to half of
/// it, by `drawn` (a number in 0..1).
pub fn mcp_listen_retry_delay(attempt: u32, drawn: f64) -> u64 {
    let exponent = attempt.saturating_sub(1).min(30);
    let full = (MCP_LISTEN_RETRY_BASE_MS as f64 * 2f64.powi(exponent as i32))
        .min(MCP_LISTEN_RETRY_MAX_MS as f64);
    let share = if drawn.is_finite() {
        drawn.clamp(0.0, 1.0)
    } else {
        0.0
    };
    crate::util::js_round(full - (full / 2.0) * share)
}

/// Why a failed attempt is not tried again, or `None` when it may be.
pub fn mcp_listen_final_reason(err: &McpError) -> Option<&'static str> {
    match err {
        McpError::Unauthorized(_) => Some("the server refused the authorization"),
        McpError::Http {
            status: 401 | 403, ..
        } => Some("the server refused the authorization"),
        McpError::Http {
            status: 404 | 405, ..
        } => Some("the server does not offer subscriptions/listen"),
        McpError::Rpc { code: -32601, .. } => {
            Some("the server does not offer subscriptions/listen")
        }
        McpError::Rpc { code: -32602, .. } => Some("the server refused the request"),
        _ => None,
    }
}

/// Opens one listen stream; the token ends it.
pub type McpListenOpen = Arc<
    dyn Fn(CancellationToken) -> BoxFuture<'static, Result<McpListenSubscription, McpError>>
        + Send
        + Sync,
>;

fn random_share() -> f64 {
    (uuid::Uuid::new_v4().as_u128() >> 76) as f64 / (1u64 << 52) as f64
}

/// One server's listen stream, kept open.
pub struct McpListenSupervisor {
    server: String,
    listen: McpListenOpen,
    log: McpLog,
    on_resubscribed: Arc<dyn Fn() + Send + Sync>,
    stopped: CancellationToken,
}

impl McpListenSupervisor {
    pub fn new(
        server: &str,
        listen: McpListenOpen,
        log: McpLog,
        on_resubscribed: Arc<dyn Fn() + Send + Sync>,
    ) -> Self {
        McpListenSupervisor {
            server: server.to_string(),
            listen,
            log,
            on_resubscribed,
            stopped: CancellationToken::new(),
        }
    }

    /// Open the first stream. Completes once it was acknowledged, or the attempt failed; the
    /// stream is then kept open in the background.
    pub async fn start(&self) {
        let (first, done) = oneshot::channel::<()>();
        let (server, listen, log, announce, stopped) = (
            self.server.clone(),
            self.listen.clone(),
            self.log.clone(),
            self.on_resubscribed.clone(),
            self.stopped.clone(),
        );
        tokio::spawn(async move {
            let mut first = Some(first);
            let mut attempts: u32 = 0;
            let mut resubscribe = false;
            loop {
                if stopped.is_cancelled() {
                    return;
                }
                let live = stopped.child_token();
                let opened = tokio::select! {
                    _ = stopped.cancelled() => return,
                    r = listen(live.clone()) => r,
                };
                drop(first.take());
                let what = match opened {
                    Err(err) => {
                        if let Some(last) = mcp_listen_final_reason(&err) {
                            log(
                                "warn",
                                &format!(
                                    "[mcp] {server}: could not subscribe to tool list changes - {err}; not tried again: {last}"
                                ),
                            );
                            return;
                        }
                        format!("could not subscribe to tool list changes - {err}")
                    }
                    Ok(sub) => {
                        if sub.honored_filter.get("toolsListChanged")
                            != Some(&serde_json::Value::Bool(true))
                        {
                            log(
                                "info",
                                &format!(
                                    "[mcp] {server}: the server did not agree to announce tool list changes"
                                ),
                            );
                            live.cancel();
                            return;
                        }
                        if resubscribe {
                            log(
                                "info",
                                &format!(
                                    "[mcp] {server}: listening for tool list changes again (attempt {attempts}); the tool list is read again"
                                ),
                            );
                            announce();
                        }
                        let since = tokio::time::Instant::now();
                        let cause = tokio::select! {
                            _ = stopped.cancelled() => return,
                            c = sub.closed => c.unwrap_or("remote"),
                        };
                        if cause == "local" {
                            return;
                        }
                        if since.elapsed() >= Duration::from_millis(MCP_LISTEN_STABLE_MS) {
                            attempts = 0;
                        }
                        format!(
                            "the tool list change stream ended ({})",
                            if cause == "graceful" {
                                "closed by the server"
                            } else {
                                "dropped"
                            }
                        )
                    }
                };
                if attempts >= MCP_LISTEN_MAX_ATTEMPTS {
                    log(
                        "warn",
                        &format!(
                            "[mcp] {server}: {what}; gave up after {attempts} attempts in a row - tool list changes are not announced until the server is connected again (refresh_server still re-lists)"
                        ),
                    );
                    return;
                }
                attempts += 1;
                let delay = mcp_listen_retry_delay(attempts, random_share());
                log(
                    "warn",
                    &format!(
                        "[mcp] {server}: {what}; listening again in {:.1} s (attempt {attempts} of {MCP_LISTEN_MAX_ATTEMPTS})",
                        delay as f64 / 1000.0
                    ),
                );
                tokio::select! {
                    _ = stopped.cancelled() => return,
                    _ = tokio::time::sleep(Duration::from_millis(delay)) => {}
                }
                resubscribe = true;
            }
        });
        let _ = done.await;
    }

    /// For good: no retry, no log, nothing pending. Safe to call twice.
    pub fn stop(&self) {
        self.stopped.cancel();
    }
}
