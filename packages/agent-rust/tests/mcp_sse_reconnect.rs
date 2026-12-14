//! HTTP+SSE after a dropped stream: the backoff and its options, the reconnector's states (a
//! drop, the attempts, down, stop), `ready` for a call that waits, and the connector over the
//! real test server (`sseFaults`, `dropSse`): a call in flight when the stream drops fails as
//! `dropped` and is NEVER sent again, a call made while reconnecting waits, down after the
//! retries, nothing after `close`.

mod mcp_support;

use dudko_agent::mcp::*;
use indexmap::IndexMap;
use mcp_support::{LocalMcp, call_tool};
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

type Logs = Arc<Mutex<Vec<(String, String)>>>;

struct Rig {
    r: McpSseReconnector,
    attempts: Arc<AtomicUsize>,
    fail: Arc<AtomicBool>,
    logs: Logs,
}

/// A reconnector with a 20 ms first wait whose attempt fails while `fail` is set.
fn rig(max_retries: f64) -> Rig {
    let attempts = Arc::new(AtomicUsize::new(0));
    let fail = Arc::new(AtomicBool::new(false));
    let logs: Logs = Arc::default();
    let (a, f, l) = (attempts.clone(), fail.clone(), logs.clone());
    let r = McpSseReconnector::new(
        "docs",
        mcp_sse_reconnection_of(Some(&McpReconnectionOptions {
            initial_reconnection_delay: Some(20.0),
            max_reconnection_delay: Some(40.0),
            reconnection_delay_grow_factor: Some(1.5),
            max_retries: Some(max_retries),
        })),
        Arc::new(move || {
            a.fetch_add(1, Ordering::SeqCst);
            let failed = f.load(Ordering::SeqCst);
            Box::pin(async move {
                if failed {
                    Err("refused".to_string())
                } else {
                    Ok(())
                }
            })
        }),
        Arc::new(move |level: &str, m: &str| {
            l.lock().unwrap().push((level.to_string(), m.to_string()))
        }),
    );
    Rig {
        r,
        attempts,
        fail,
        logs,
    }
}

impl Rig {
    fn said(&self, level: &str, text: &str) -> bool {
        self.logs
            .lock()
            .unwrap()
            .iter()
            .any(|(l, m)| l == level && m.contains(text))
    }
    async fn until(&self, state: McpSseState) {
        for _ in 0..400 {
            if self.r.state() == state {
                return;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        panic!("never {state:?}: {:?}", self.r.state());
    }
}

fn unavailable(err: McpError) -> (&'static str, String) {
    match err {
        McpError::SseUnavailable {
            reason, message, ..
        } => (reason, message),
        other => panic!("not an SSE error: {other:?}"),
    }
}

#[test]
fn the_backoff_and_the_options() {
    let d = McpSseReconnection::default();
    let delays: Vec<u64> = [0, 1, 2, 3, 4, 20]
        .iter()
        .map(|n| mcp_sse_reconnect_delay(&d, *n))
        .collect();
    assert_eq!(delays, [1000, 1500, 2250, 3375, 5063, 30000]);
    let o = mcp_sse_reconnection_of(Some(&McpReconnectionOptions {
        initial_reconnection_delay: Some(10.0),
        max_reconnection_delay: Some(40.0),
        reconnection_delay_grow_factor: Some(2.0),
        max_retries: Some(0.0),
    }));
    assert_eq!(
        (
            o.initial_reconnection_delay,
            o.max_reconnection_delay,
            o.reconnection_delay_grow_factor,
            o.max_retries
        ),
        (10.0, 40.0, 2.0, 0)
    );
    let bad = mcp_sse_reconnection_of(Some(&McpReconnectionOptions {
        initial_reconnection_delay: Some(-1.0),
        max_reconnection_delay: Some(f64::NAN),
        reconnection_delay_grow_factor: Some(0.5),
        max_retries: Some(1.5),
    }));
    assert_eq!(bad, d);
    assert_eq!(mcp_sse_reconnection_of(None), d);
    assert!(
        mcp_sse_unavailable_message("docs", "dropped", Some("write"), None, None).starts_with(
            "MCP server \"docs\": the HTTP+SSE stream dropped while \"write\" was in flight; the call was not sent again"
        )
    );
}

#[tokio::test]
async fn a_drop_waits_the_first_delay_one_attempt_back_to_connected() {
    let f = rig(5.0);
    assert_eq!(f.r.state(), McpSseState::Connected);
    f.r.ready(10, None).await.unwrap();
    assert!(f.r.dropped("cut"));
    assert_eq!((f.r.drops(), f.r.state()), (1, McpSseState::Reconnecting));
    // A second drop while reconnecting starts nothing.
    assert!(!f.r.dropped("again"));
    assert_eq!(f.r.drops(), 1);
    assert_eq!(f.attempts.load(Ordering::SeqCst), 0);
    // A call that waits goes on when the stream is back.
    f.r.ready(5000, None).await.unwrap();
    assert_eq!(f.attempts.load(Ordering::SeqCst), 1);
    assert_eq!(f.r.state(), McpSseState::Connected);
    assert!(f.said("warn", "stream dropped (cut)"));
    assert!(f.said("info", "reconnected over HTTP+SSE"));
}

#[tokio::test]
async fn guard_failed_attempts_back_off_then_down_after_max_retries() {
    let f = rig(3.0);
    f.fail.store(true, Ordering::SeqCst);
    f.r.dropped("cut");
    // A call waiting through the attempts fails as down with the last of them.
    let (reason, message) = unavailable(f.r.ready(5000, None).await.unwrap_err());
    assert_eq!(reason, "down");
    assert!(
        message
            .contains("is down: its HTTP+SSE stream dropped and 3 reconnection attempt(s) failed"),
        "{message}"
    );
    assert_eq!(f.attempts.load(Ordering::SeqCst), 3);
    assert_eq!(f.r.state(), McpSseState::Down);
    let logs = f.logs.lock().unwrap().clone();
    let failed = regex::Regex::new(r"attempt \d of 3 failed").unwrap();
    assert_eq!(logs.iter().filter(|(_, m)| failed.is_match(m)).count(), 3);
    let last = logs.last().unwrap();
    assert_eq!(last.0, "error");
    assert!(
        last.1
            .contains("gave up reconnecting the HTTP+SSE stream after 3 attempt"),
        "{}",
        last.1
    );
    // Down is final: no attempt is made behind the host's back.
    assert!(!f.r.dropped("x"));
    tokio::time::sleep(Duration::from_millis(120)).await;
    assert_eq!(f.attempts.load(Ordering::SeqCst), 3);
}

#[tokio::test]
async fn max_retries_0_gives_up_at_once_and_the_count_starts_afresh_after_a_reconnection() {
    let f = rig(0.0);
    f.r.dropped("cut");
    f.until(McpSseState::Down).await;
    assert_eq!(f.attempts.load(Ordering::SeqCst), 0);
    assert!(f.said("warn", "no reconnection is tried"));

    let f = rig(2.0);
    f.fail.store(true, Ordering::SeqCst);
    f.r.dropped("one");
    while f.attempts.load(Ordering::SeqCst) < 1 {
        tokio::time::sleep(Duration::from_millis(2)).await;
    }
    f.fail.store(false, Ordering::SeqCst);
    f.until(McpSseState::Connected).await;
    assert_eq!(f.attempts.load(Ordering::SeqCst), 2);
    // Two more may fail before it is down: the count is of attempts in a row.
    f.fail.store(true, Ordering::SeqCst);
    f.r.dropped("two");
    f.until(McpSseState::Down).await;
    assert_eq!(f.attempts.load(Ordering::SeqCst), 4);
}

#[tokio::test]
async fn ready_is_bounded_and_abortable_and_stop_ends_everything() {
    let f = rig(5.0);
    f.fail.store(true, Ordering::SeqCst);
    f.r.dropped("cut");
    let (reason, message) = unavailable(f.r.ready(5, None).await.unwrap_err());
    assert_eq!(reason, "reconnecting");
    assert!(
        message.contains("did not come back within 5 ms"),
        "{message}"
    );
    let cancel = CancellationToken::new();
    cancel.cancel();
    assert!(
        matches!(f.r.ready(60_000, Some(&cancel)).await, Err(e) if !matches!(e, McpError::SseUnavailable { .. }))
    );
    // stop: the waiting call is released, nothing is attempted or logged after it.
    let waiting = {
        let r = f.r.clone();
        tokio::spawn(async move { r.ready(60_000, None).await })
    };
    tokio::time::sleep(Duration::from_millis(5)).await;
    f.r.stop();
    waiting.await.unwrap().unwrap();
    assert_eq!(f.r.state(), McpSseState::Closed);
    let (attempts, logged) = (
        f.attempts.load(Ordering::SeqCst),
        f.logs.lock().unwrap().len(),
    );
    f.r.stop();
    assert!(!f.r.dropped("late"));
    tokio::time::sleep(Duration::from_millis(120)).await;
    assert_eq!(f.attempts.load(Ordering::SeqCst), attempts);
    assert_eq!(f.logs.lock().unwrap().len(), logged);
}

// ---- the connector, over the test server ----

fn sse_config(s: &LocalMcp, reconnection: McpReconnectionOptions) -> McpHttpServerConfig {
    let mut cfg = McpHttpServerConfig::new(s.info["sseUrl"].as_str().unwrap().to_string());
    cfg.transport = McpHttpTransport::Sse;
    cfg.reconnection = Some(reconnection);
    cfg
}

const FAST: McpReconnectionOptions = McpReconnectionOptions {
    initial_reconnection_delay: Some(20.0),
    max_reconnection_delay: Some(50.0),
    reconnection_delay_grow_factor: None,
    max_retries: Some(3.0),
};

fn initializes(s: &LocalMcp) -> usize {
    s.state()["requests"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|r| r["method"] == "initialize")
        .count()
}

async fn until(what: &str, done: impl Fn() -> bool) {
    for _ in 0..600 {
        if done() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("never: {what}");
}

fn message_of(result: Result<Value, dudko_agent::Error>) -> String {
    result.unwrap_err().to_string()
}

struct Watch {
    changed: Arc<Mutex<Vec<String>>>,
    logs: Logs,
    opts: ConnectMcpOptions,
}

fn watch() -> Watch {
    let changed: Arc<Mutex<Vec<String>>> = Arc::default();
    let logs: Logs = Arc::default();
    let (c, l) = (changed.clone(), logs.clone());
    let opts = ConnectMcpOptions {
        on_tools_changed: Some(Arc::new(move |name: &str| {
            c.lock().unwrap().push(name.to_string())
        })),
        on_log: Some(Arc::new(move |level: &str, m: &str| {
            l.lock().unwrap().push((level.to_string(), m.to_string()))
        })),
        ..Default::default()
    };
    Watch {
        changed,
        logs,
        opts,
    }
}

impl Watch {
    fn count(&self, text: &str) -> usize {
        self.logs
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, m)| m.contains(text))
            .count()
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_a_call_in_flight_when_the_stream_drops_fails_and_is_never_sent_again() {
    let s = LocalMcp::start(json!({"sse": true}));
    let w = watch();
    let c = connect_mcp_http(
        IndexMap::from([("old".to_string(), sse_config(&s, FAST))]),
        w.opts.clone(),
    )
    .await;
    let names: Vec<String> = c.tools().keys().cloned().collect();
    s.set("sseFaults", json!({"dropOnCall": "echo"}));
    let message = message_of(call_tool(&c, "old__echo", json!({"text": "lost"})).await);
    assert!(
        message.contains("was in flight; the call was not sent again"),
        "{message}"
    );
    // The next call goes over the new session - and only IT reached the tool.
    assert_eq!(
        call_tool(&c, "old__echo", json!({"text": "ok"}))
            .await
            .unwrap(),
        json!("echo:ok")
    );
    assert_eq!(initializes(&s), 2);
    assert_eq!(
        s.state()["calls"],
        json!([{"name": "echo", "args": {"text": "ok"}}])
    );
    assert_eq!(c.tools().keys().cloned().collect::<Vec<_>>(), names);
    assert!(w.changed.lock().unwrap().is_empty());
    c.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn tools_added_while_away_are_announced_down_after_the_retries_a_new_connection_works() {
    let s = LocalMcp::start(json!({"sse": true}));
    let w = watch();
    let c = connect_mcp_http(
        IndexMap::from([("old".to_string(), sse_config(&s, FAST))]),
        w.opts.clone(),
    )
    .await;
    s.set("sseFaults", json!({"refuse": true}));
    s.send(json!({"cmd": "dropSse"}));
    s.send(json!({"cmd": "addTool", "name": "fresh"}));
    s.set("sseFaults", json!({"refuse": false}));
    until("the change is announced", || {
        !w.changed.lock().unwrap().is_empty()
    })
    .await;
    assert_eq!(*w.changed.lock().unwrap(), ["old"]);
    assert!(!c.tools().contains_key("old__fresh"));
    c.refresh_server("old").await.unwrap();
    assert_eq!(
        call_tool(&c, "old__fresh", json!({})).await.unwrap(),
        json!("fresh:ok")
    );

    s.set("sseFaults", json!({"refuse": true}));
    s.send(json!({"cmd": "dropSse"}));
    until("gave up", || w.count("gave up reconnecting") > 0).await;
    let gave_up = w
        .logs
        .lock()
        .unwrap()
        .iter()
        .find(|(_, m)| m.contains("gave up reconnecting"))
        .cloned();
    assert_eq!(gave_up.unwrap().0, "error");
    let message = message_of(call_tool(&c, "old__echo", json!({"text": "x"})).await);
    assert!(
        message.contains("is down: its HTTP+SSE stream dropped"),
        "{message}"
    );
    s.set("sseFaults", json!({"refuse": false}));
    let mut cfg = McpHttpServerConfig::new(s.info["sseUrl"].as_str().unwrap().to_string());
    cfg.transport = McpHttpTransport::Sse;
    let again = connect_mcp_http(
        IndexMap::from([("old".to_string(), cfg)]),
        ConnectMcpOptions::default(),
    )
    .await;
    assert_eq!(
        call_tool(&again, "old__echo", json!({"text": "y"}))
            .await
            .unwrap(),
        json!("echo:y")
    );
    again.close().await;
    c.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_call_made_while_reconnecting_waits_one_past_the_wait_fails_close_stops_it() {
    let s = LocalMcp::start(json!({"sse": true}));
    let w = watch();
    let slow = McpReconnectionOptions {
        initial_reconnection_delay: Some(300.0),
        max_retries: Some(3.0),
        ..Default::default()
    };
    let c = connect_mcp_http(
        IndexMap::from([("old".to_string(), sse_config(&s, slow))]),
        w.opts.clone(),
    )
    .await;
    s.send(json!({"cmd": "dropSse"}));
    until("the drop is seen", || {
        w.count("HTTP+SSE stream dropped") == 1
    })
    .await;
    assert_eq!(
        call_tool(&c, "old__echo", json!({"text": "w"}))
            .await
            .unwrap(),
        json!("echo:w")
    );
    assert_eq!(initializes(&s), 2);
    s.send(json!({"cmd": "dropSse"}));
    until("the second drop is seen", || {
        w.count("HTTP+SSE stream dropped") == 2
    })
    .await;
    // Guard: nothing reconnects after close.
    c.close().await;
    let before = initializes(&s);
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(initializes(&s), before);

    let w = watch();
    let mut cfg = sse_config(
        &s,
        McpReconnectionOptions {
            initial_reconnection_delay: Some(2000.0),
            max_retries: Some(1.0),
            ..Default::default()
        },
    );
    cfg.connect_timeout_ms = Some(100);
    let short = connect_mcp_http(IndexMap::from([("old".to_string(), cfg)]), w.opts.clone()).await;
    s.send(json!({"cmd": "dropSse"}));
    until("the drop is seen", || {
        w.count("HTTP+SSE stream dropped") == 1
    })
    .await;
    let message = message_of(call_tool(&short, "old__echo", json!({"text": "x"})).await);
    assert!(
        message.contains("did not come back within 100 ms"),
        "{message}"
    );
    short.close().await;
}
