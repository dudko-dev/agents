//! The HTTP + SSE gateway (the `gateway` feature), served on loopback against a scripted
//! OpenAI-compatible endpoint. agent-protocol's server conformance (`rust:server-conformance`)
//! holds the protocol; these tests hold the guards. Every `guard_*` test has a mutation check.
#![cfg(feature = "gateway")]

mod common;
mod steered_support;

use common::{Reply, Seen, openai_json, openai_text, openai_tool_call, serve_with, system_of};
use dudko_agent::gateway::{
    AdmissionGiveBack, AdmitError, AdmitGiveBackHook, AdmitHook, AdmitRoute, AnonymousVisitors,
    BearerCheck, CheckContextHook, ChildAsk, FileGatewayStore, Gateway, GatewayAuth,
    GatewayOptions, GatewayPipeline, GatewaySubagent, HttpError, ParkedKind, RateDecision,
    RateLimiter, RateRule, Route, VisitorAuth, VisitorClaims, bind, check_bind,
    constant_time_equal, is_id, match_route, parse_cursor, serve, sign_anonymous_cookie,
    sign_visitor_token,
};
use dudko_agent::storage::conformance::ConformanceBackend;
use dudko_agent::storage::{Id, Limit, MemoryStorage, Owner, PageRequest, RunPort, SessionPort};
use dudko_agent::{
    AgentConfig, AgentMode, AskUserAnswer, AskUserConfig, Planning, ProviderModelSpec, Synthesize,
    ToolApprovalConfig, ToolMode, ToolPermission, define_tool,
};
use futures::{FutureExt, StreamExt};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::net::{IpAddr, Ipv4Addr};
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio_util::sync::CancellationToken;

fn say(seen: &Seen, text: &str) -> Reply {
    if seen.body["stream"] == json!(true) {
        openai_text(text)
    } else {
        openai_json(text)
    }
}

fn tool_results(seen: &Seen) -> usize {
    seen.body["messages"]
        .as_array()
        .map(|m| m.iter().filter(|m| m["role"] == "tool").count())
        .unwrap_or(0)
}

/// A gateway on a free loopback port. The model: a request that says PLEASE-HOLD never answers;
/// HOLD-WHILE-SET never answers while `hold` is set; WRITE-THE-NOTE calls `write_note` (asked);
/// ASK-A-COLOUR calls `ask_user`; ASK-RESEARCH calls the static subagent `research`, whose own
/// run (it sees CHILD-TASK) answers "found it"; anything else is answered "hello".
struct Served {
    url: String,
    notes: Arc<AtomicU32>,
    hold: Arc<AtomicBool>,
    gateway: Gateway,
    shutdown: CancellationToken,
    model: Arc<common::Server>,
}

impl Drop for Served {
    fn drop(&mut self) {
        self.shutdown.cancel();
    }
}

/// What else a test's gateway has.
#[derive(Default, Clone)]
struct Setup {
    /// A file store in this directory.
    store: Option<PathBuf>,
    /// The static subagent `research`.
    research: bool,
    /// The host's admission of a write.
    admit: Option<AdmitHook>,
    /// One that counts and can give back.
    admit_counting: Option<AdmitGiveBackHook>,
    /// The host's check of a page context.
    check_context: Option<CheckContextHook>,
    /// The planner on (the tests' agents run without it).
    planning: bool,
    /// `research` has `write_note` too (asked): a child that asks.
    child_asks: bool,
    /// The pipeline `review` (see [`review`]).
    review: bool,
    /// `review`'s `limits.maxRuns`.
    review_max_runs: Option<u32>,
    /// Runs and conversations in these storage ports, an operator's under `OPERATOR_OWNER`.
    storage: Option<Arc<MemoryStorage>>,
}

/// The pipeline `review`: `draft` (no tools) then `polish` (`write_note` only).
fn review() -> GatewayPipeline {
    GatewayPipeline::new(
        "review",
        "Review a text in two steps.",
        json!({
            "version": 1,
            "entry": "draft",
            "nodes": [
                {"id": "draft", "instructions": "You draft."},
                {"id": "polish", "instructions": "You polish.", "tools": ["write_note"]},
            ],
            "edges": [{"from": "draft", "to": "polish"}],
        }),
    )
}

/// The requests the model had from one node of `review` (by its instructions).
fn node_requests(s: &Served, instructions: &str) -> Vec<Seen> {
    s.model
        .requests()
        .into_iter()
        .filter(|r| r.body["messages"].to_string().contains(instructions))
        .collect()
}

fn tool_names(seen: &Seen) -> Vec<String> {
    seen.body["tools"]
        .as_array()
        .map(|t| {
            t.iter()
                .filter_map(|t| t["function"]["name"].as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

async fn served(change: impl FnOnce(&mut GatewayOptions)) -> Served {
    served_with(change, Setup::default()).await
}

async fn served_with(change: impl FnOnce(&mut GatewayOptions), setup: Setup) -> Served {
    let hold = Arc::new(AtomicBool::new(false));
    let held = hold.clone();
    let model = serve_with(move |_, seen| {
        let text = seen.body["messages"].to_string();
        if text.contains("PLEASE-HOLD") || (text.contains("HOLD-WHILE-SET") && held.load(Ordering::SeqCst)) {
            Reply::hang()
        } else if text.contains("WRITE-THE-NOTE") && tool_results(seen) == 0 {
            openai_tool_call("write_note", json!({"text": "buy milk"}))
        } else if text.contains("WRITE-THE-NOTE") {
            say(seen, "the note is saved")
        } else if text.contains("ASK-A-COLOUR") && tool_results(seen) == 0 {
            openai_tool_call(
                "ask_user",
                json!({"question": "Which colour?", "options": [{"label": "red"}, {"label": "blue"}]}),
            )
        } else if text.contains("ASK-A-COLOUR") {
            say(seen, &format!("the answer was {}", last_tool_result(seen)))
        } else if text.contains("DELEGATE-NOTE") && tool_results(seen) == 0 {
            openai_tool_call("research", json!({"task": "CHILD-NOTE please"}))
        } else if text.contains("DELEGATE-NOTE") {
            say(seen, &format!("research said {}", last_tool_result(seen)))
        } else if text.contains("CHILD-NOTE") && tool_results(seen) == 0 {
            openai_tool_call("write_note", json!({"text": "from the child"}))
        } else if text.contains("CHILD-NOTE") {
            say(seen, &format!("child wrote it: {}", last_tool_result(seen)))
        } else if text.contains("JOURNAL-REVIEW") && tool_results(seen) == 0 {
            openai_tool_call("review", json!({"task": "POLISH-WITH-NOTE"}))
        } else if text.contains("JOURNAL-REVIEW") {
            say(seen, &format!("review said {}", last_tool_result(seen)))
        } else if text.contains("You polish.") && text.contains("POLISH-WITH-NOTE") && tool_results(seen) == 0 {
            openai_tool_call("write_note", json!({"text": "polish note"}))
        } else if text.contains("ASK-REVIEW") && tool_results(seen) == 0 {
            openai_tool_call("review", json!({"task": "REVIEW-TASK"}))
        } else if text.contains("ASK-REVIEW") {
            say(seen, &format!("review said {}", last_tool_result(seen)))
        } else if text.contains("You polish.") && held.load(Ordering::SeqCst) {
            Reply::hang()
        } else if text.contains("You polish.") {
            say(seen, "POLISHED")
        } else if text.contains("You draft.") {
            say(seen, "DRAFTED")
        } else if text.contains("ASK-RESEARCH") && tool_results(seen) == 0 {
            openai_tool_call("research", json!({"task": "look up CHILD-TASK"}))
        } else if text.contains("ASK-RESEARCH") {
            say(seen, &format!("research said {}", last_tool_result(seen)))
        } else if text.contains("CHILD-TASK") && held.load(Ordering::SeqCst) {
            Reply::hang()
        } else if text.contains("CHILD-TASK") {
            say(seen, "found it")
        } else {
            say(seen, "hello")
        }
    })
    .await;
    start(
        Arc::new(model),
        hold,
        Arc::new(AtomicU32::new(0)),
        change,
        setup,
    )
    .await
}

fn last_tool_result(seen: &Seen) -> String {
    seen.body["messages"]
        .as_array()
        .and_then(|m| m.iter().rev().find(|m| m["role"] == "tool"))
        .map(|m| m["content"].to_string())
        .unwrap_or_default()
}

fn config_of(model: &common::Server) -> AgentConfig {
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", model.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    config.planning = Planning::Off;
    config.synthesize = Synthesize::Off;
    config.replan = false;
    config
}

/// A gateway (again) on `model`: what a restart is, when `setup.store` is the same directory.
async fn start(
    model: Arc<common::Server>,
    hold: Arc<AtomicBool>,
    notes: Arc<AtomicU32>,
    change: impl FnOnce(&mut GatewayOptions),
    setup: Setup,
) -> Served {
    let mut config = config_of(&model);
    if setup.planning {
        config.planning = Planning::On;
    }
    with_note(&mut config, &notes);
    config.ask_user = Some(AskUserConfig {
        on_question: Arc::new(|_, _| async { Ok(AskUserAnswer::Declined) }.boxed()),
        timeout_ms: None,
        max_per_run: None,
    });
    let mut options = GatewayOptions::default();
    change(&mut options);
    let listener = bind(&options).await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let mut builder = Gateway::builder(config, options);
    if setup.research {
        let mut child = config_of(&model);
        if setup.child_asks {
            with_note(&mut child, &notes);
        }
        builder = builder.subagent(GatewaySubagent::new(
            "research",
            "Research one question.",
            child,
        ));
    }
    if setup.review {
        let mut p = review();
        if let Some(n) = setup.review_max_runs {
            p.definition["limits"] = json!({"maxRuns": n});
        }
        builder = builder.pipeline(p);
    }
    if let Some(admit) = &setup.admit {
        builder = builder.admit(admit.clone());
    }
    if let Some(admit) = &setup.admit_counting {
        builder = builder.admit_with_give_back(admit.clone());
    }
    if let Some(check) = &setup.check_context {
        builder = builder.check_context(check.clone());
    }
    if let Some(dir) = &setup.store {
        builder = builder.store(Arc::new(FileGatewayStore::new(dir).unwrap()));
    }
    if let Some(storage) = &setup.storage {
        builder = builder.storage(storage.clone(), Owner::new(OPERATOR_OWNER).unwrap());
    }
    let gateway = builder.open().await.unwrap();
    let shutdown = CancellationToken::new();
    tokio::spawn(serve(gateway.clone(), listener, shutdown.clone()));
    Served {
        url,
        notes,
        hold,
        gateway,
        shutdown,
        model,
    }
}

/// `write_note`, asked every time, counted in `notes`.
fn with_note(config: &mut AgentConfig, notes: &Arc<AtomicU32>) {
    let count = notes.clone();
    config.tools.insert(
        "write_note".into(),
        define_tool(
            "Write a note.",
            json!({"type": "object", "properties": {"text": {"type": "string"}}}),
            move |_input, _ctx| {
                count.fetch_add(1, Ordering::SeqCst);
                async { Ok(json!({"saved": true})) }
            },
        ),
    );
    let mut approval = ToolApprovalConfig::default();
    approval
        .rules
        .insert("write_note".into(), ToolPermission::Ask);
    config.tool_approval = Some(approval);
}

/// The same gateway after a restart: this one closed, its writes done, another opened on the
/// same store and model.
async fn restarted(s: Served, setup: Setup) -> Served {
    // As `serve` ends: what runs has stopped and is written before the next one opens the store.
    s.gateway.shutdown().await;
    s.shutdown.cancel();
    let (model, hold, notes) = (s.model.clone(), s.hold.clone(), s.notes.clone());
    drop(s);
    start(model, hold, notes, |_| {}, setup).await
}

fn store_dir(tag: &str) -> PathBuf {
    std::env::temp_dir().join(format!("dudko-agent-gateway-{tag}-{}", std::process::id()))
}

fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .unwrap()
}

async fn post(url: &str, body: Value) -> (u16, Value) {
    let r = client().post(url).json(&body).send().await.unwrap();
    let status = r.status().as_u16();
    (status, r.json().await.unwrap_or(Value::Null))
}

async fn get(url: &str) -> (u16, Value) {
    let r = client().get(url).send().await.unwrap();
    let status = r.status().as_u16();
    (status, r.json().await.unwrap_or(Value::Null))
}

async fn create(s: &Served, message: &str) -> String {
    let (status, body) = post(&format!("{}/sessions", s.url), json!({"message": message})).await;
    assert_eq!(status, 201, "{body}");
    body["sessionId"].as_str().unwrap().to_string()
}

/// The session's state, once `ready` says so.
async fn state_when(s: &Served, id: &str, ready: impl Fn(&Value) -> bool) -> Value {
    for _ in 0..400 {
        let (_, view) = get(&format!("{}/sessions/{id}", s.url)).await;
        if ready(&view) {
            return view;
        }
        tokio::time::sleep(Duration::from_millis(15)).await;
    }
    panic!("the session never got there")
}

/// The stream's events from `after`, read until `done` says so.
async fn events_until(url: &str, done: impl Fn(&Value) -> bool) -> Vec<Value> {
    let response = client().get(url).send().await.unwrap();
    assert_eq!(response.status().as_u16(), 200);
    let mut stream = response.bytes_stream();
    let (mut text, mut events) = (String::new(), vec![]);
    let read = async {
        while let Some(chunk) = stream.next().await {
            text.push_str(&String::from_utf8_lossy(&chunk.unwrap()));
            while let Some(end) = text.find("\n\n") {
                let frame: String = text.drain(..end + 2).collect();
                for line in frame.lines() {
                    if let Some(data) = line.strip_prefix("data: ") {
                        let frame: Value = serde_json::from_str(data).unwrap();
                        events.push(frame["event"].clone());
                    }
                }
                if events.last().is_some_and(&done) {
                    return;
                }
            }
        }
    };
    tokio::time::timeout(Duration::from_secs(20), read)
        .await
        .expect("the stream gets there");
    events
}

fn ended(e: &Value) -> bool {
    e["type"] == "turn.ended"
}

/// One raw HTTP exchange: what the server answered before it closed, or within `wait`.
async fn raw(url: &str, request: &[u8], wait: Duration) -> String {
    let addr = url.strip_prefix("http://").unwrap();
    let mut socket = tokio::net::TcpStream::connect(addr).await.unwrap();
    socket.write_all(request).await.unwrap();
    let mut out = vec![];
    let _ = tokio::time::timeout(wait, async {
        let mut chunk = [0u8; 4096];
        loop {
            match socket.read(&mut chunk).await {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    out.extend_from_slice(&chunk[..n]);
                    if out.windows(4).any(|w| w == b"\r\n\r\n") && out.ends_with(b"}") {
                        break;
                    }
                }
            }
        }
    })
    .await;
    String::from_utf8_lossy(&out).to_string()
}

// ── the protocol, in short (its conformance is `rust:server-conformance`) ──

#[tokio::test]
async fn a_conversation_over_http_and_its_stream() {
    let s = served(|_| {}).await;
    let r = client()
        .post(format!("{}/sessions", s.url))
        .json(&json!({"message": "hi", "id": "m-1"}))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 201);
    assert_eq!(r.headers()["agent-protocol-version"], "1");
    assert_eq!(r.headers()["cache-control"], "no-store");
    assert_eq!(r.headers()["x-content-type-options"], "nosniff");
    let body: Value = r.json().await.unwrap();
    let id = body["sessionId"].as_str().unwrap().to_string();
    assert_eq!(body["messageId"], "m-1");

    let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    assert_eq!(events[0]["type"], "turn.started");
    assert_eq!(events[0]["messageIds"], json!(["m-1"]));
    assert_eq!(events[0]["input"], "hi");
    let last = events.last().unwrap();
    assert_eq!(
        (&last["status"], &last["text"]),
        (&json!("completed"), &json!("hello"))
    );
    assert_eq!(last["runId"], format!("run-{id}-1"));
    // Every event of the run names its run, its attempt and its number.
    for e in &events[1..events.len() - 1] {
        assert_eq!(e["runId"], format!("run-{id}-1"), "{e}");
        assert!(e["seq"].as_u64().unwrap() >= 1 && e["attempt"] == 1, "{e}");
    }
    let view = state_when(&s, &id, |v| v["status"] == "idle").await;
    assert_eq!(view["protocolVersion"], "1");
    assert_eq!(view["turn"], 1);
    assert_eq!(
        view["history"],
        json!([{"role": "user", "content": "hi"}, {"role": "assistant", "content": "hello"}])
    );
    assert_eq!(view["turns"][0]["status"], "completed");

    // A replay from the start is the same stream; from the last cursor there is nothing more.
    let again = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    assert_eq!(again, events);
}

// ── where it listens, who may call ───────────────────────────────────────

#[tokio::test]
async fn guard_without_a_token_the_gateway_listens_on_loopback_only() {
    let defaults = GatewayOptions::default();
    assert_eq!(defaults.host, IpAddr::V4(Ipv4Addr::LOCALHOST));
    assert!(matches!(defaults.auth, GatewayAuth::None));
    let any = IpAddr::V4(Ipv4Addr::UNSPECIFIED);
    let lan: IpAddr = "192.168.1.10".parse().unwrap();
    assert!(check_bind(any, false).is_err());
    assert!(check_bind(lan, false).is_err());
    assert!(check_bind("::".parse().unwrap(), false).is_err());
    assert!(check_bind(IpAddr::V4(Ipv4Addr::LOCALHOST), false).is_ok());
    assert!(check_bind("::1".parse().unwrap(), false).is_ok());
    assert!(check_bind(any, true).is_ok());

    // The door itself: no listener on every interface without a token ...
    let open = GatewayOptions {
        host: any,
        ..Default::default()
    };
    let refused = bind(&open)
        .await
        .err()
        .map(|e| e.to_string())
        .unwrap_or_default();
    assert!(refused.contains("without a bearer token"), "{refused}");
    // ... and an empty token is no token.
    let empty = GatewayOptions {
        host: any,
        auth: GatewayAuth::Bearer(vec![String::new()]),
        ..Default::default()
    };
    assert!(bind(&empty).await.is_err());
}

/// Built at run time: nothing key-shaped in the source.
fn token(tag: &str) -> String {
    format!("test-{}-{}", tag, "x".repeat(12))
}

#[tokio::test]
async fn guard_a_bearer_token_is_required_on_every_route_but_health() {
    let (old, new) = (token("old"), token("new"));
    let s = served(|o| o.auth = GatewayAuth::Bearer(vec![old.clone(), new.clone()])).await;
    let sessions = format!("{}/sessions", s.url);
    let send = |auth: Option<String>| {
        let mut r = client().post(&sessions).json(&json!({"message": "hi"}));
        if let Some(a) = auth {
            r = r.header("authorization", a);
        }
        r.send()
    };
    for bad in [
        None,
        Some("Bearer".to_string()),
        Some(format!("Bearer {}", token("other"))),
        Some(format!("Bearer {}", &old[..old.len() - 1])),
        Some(format!("Basic {old}")),
        Some(old.clone()),
    ] {
        let r = send(bad.clone()).await.unwrap();
        assert_eq!(r.status().as_u16(), 401, "{bad:?}");
        assert_eq!(r.headers()["www-authenticate"], "Bearer");
        assert_eq!(r.headers()["agent-protocol-version"], "1");
        let body: Value = r.json().await.unwrap();
        assert_eq!(body["error"]["code"], "unauthorized");
    }
    // Nothing was started by a caller that was refused.
    assert_eq!(s.model.requests().len(), 0);
    // Either token of the rotation is good; the scheme's case does not matter.
    for good in [format!("Bearer {old}"), format!("bearer  {new} ")] {
        assert_eq!(send(Some(good)).await.unwrap().status().as_u16(), 201);
    }
    // Every other route asks too - a session's state and its stream included.
    for path in [
        "/sessions/abc",
        "/sessions/abc/events",
        "/sessions/abc/subagents",
    ] {
        assert_eq!(get(&format!("{}{path}", s.url)).await.0, 401, "{path}");
    }
    assert_eq!(
        post(&format!("{}/sessions/abc/stop", s.url), json!({}))
            .await
            .0,
        401
    );
    // Health is open, and says nothing else.
    assert_eq!(
        get(&format!("{}/healthz", s.url)).await,
        (200, json!({"status": "ok"}))
    );
    assert_eq!(get(&format!("{}/readyz", s.url)).await.0, 200);
}

#[test]
fn guard_the_settings_never_print_a_token() {
    let (old, new) = (token("old"), token("new"));
    let auth = GatewayAuth::Bearer(vec![old.clone(), new.clone()]);
    let options = GatewayOptions {
        auth: auth.clone(),
        ..Default::default()
    };
    for printed in [
        format!("{auth:?}"),
        format!("{auth:#?}"),
        format!("{options:?}"),
        format!("{options:#?}"),
    ] {
        assert!(printed.contains("Bearer"), "{printed}");
        assert!(
            !printed.contains(&old) && !printed.contains(&new),
            "{printed}"
        );
        // Not a part of one either.
        assert!(!printed.contains(&"x".repeat(12)), "{printed}");
    }
}

#[test]
fn guard_every_token_of_a_rotation_is_compared() {
    let tokens = [token("first"), token("middle"), token("last")];
    let check = BearerCheck::new(&tokens);
    for t in &tokens {
        assert!(check.check(Some(&format!("Bearer {t}"))), "{t}");
    }
    assert!(!check.check(Some(&format!("Bearer {}", token("none")))));
    // One byte off anywhere is another token: the first, a middle and the last byte.
    let known = &tokens[0];
    for at in [0, known.len() / 2, known.len() - 1] {
        let mut bytes = known.clone().into_bytes();
        bytes[at] ^= 1;
        let near = String::from_utf8(bytes).unwrap();
        assert!(!check.check(Some(&format!("Bearer {near}"))), "{at}");
        assert!(!constant_time_equal(known.as_bytes(), near.as_bytes()));
    }
    assert!(constant_time_equal(b"", b""));
    assert!(!constant_time_equal(b"", b"a"));
}

#[test]
fn guard_the_token_comparison_is_exact() {
    let known = token("known");
    let check = BearerCheck::new(std::slice::from_ref(&known));
    assert!(check.check(Some(&format!("Bearer {known}"))));
    assert!(!check.check(Some(&format!("Bearer {known}x"))));
    assert!(!check.check(Some(&format!("Bearer {}", &known[1..]))));
    assert!(!check.check(Some("Bearer ")));
    assert!(!check.check(None));
    // No token configured: nothing matches, the empty token included.
    assert!(!BearerCheck::new(&[]).check(Some("Bearer ")));
    assert!(constant_time_equal(b"abc", b"abc"));
    assert!(!constant_time_equal(b"abc", b"abd"));
    assert!(!constant_time_equal(b"abc", b"abcd"));
    assert!(!constant_time_equal(b"bbc", b"abc"));
}

// ── bodies ───────────────────────────────────────────────────────────────

#[tokio::test]
async fn guard_a_body_over_the_limit_is_refused_by_its_declared_length_before_it_is_read() {
    let s = served(|o| o.max_body_bytes = 1024).await;
    // The headers only: the body never comes. The answer does not wait for it.
    let request = b"POST /sessions HTTP/1.1\r\nhost: x\r\ncontent-type: application/json\r\ncontent-length: 10000000\r\n\r\n";
    let started = std::time::Instant::now();
    let answer = raw(&s.url, request, Duration::from_secs(5)).await;
    assert!(answer.starts_with("HTTP/1.1 413"), "{answer}");
    assert!(started.elapsed() < Duration::from_secs(3));
    assert!(answer.contains("body_too_large"), "{answer}");
    assert!(
        answer.to_lowercase().contains("connection: close"),
        "{answer}"
    );
}

#[tokio::test]
async fn guard_a_body_over_the_limit_is_refused_while_it_streams() {
    let s = served(|o| o.max_body_bytes = 1024).await;
    // Chunked: no length to refuse by. 4 KiB of valid JSON in two chunks.
    let half = format!("{:x}\r\n{}\r\n", 2048, " ".repeat(2048));
    let request = format!(
        "POST /sessions HTTP/1.1\r\nhost: x\r\ncontent-type: application/json\r\ntransfer-encoding: chunked\r\n\r\n{half}{half}2\r\n{{}}\r\n0\r\n\r\n"
    );
    let answer = raw(&s.url, request.as_bytes(), Duration::from_secs(5)).await;
    assert!(answer.starts_with("HTTP/1.1 413"), "{answer}");
    assert!(answer.contains("body_too_large"), "{answer}");
    // A body at the limit is read.
    let fits = format!("{{\"message\": \"hi\"{}}}", " ".repeat(1024 - 17));
    assert_eq!(fits.len(), 1024);
    let r = client()
        .post(format!("{}/sessions", s.url))
        .header("content-type", "application/json")
        .body(fits)
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 201);
}

#[tokio::test]
async fn guard_a_body_that_does_not_arrive_is_given_up_on() {
    let s = served(|o| o.body_timeout_ms = 200).await;
    let request = b"POST /sessions HTTP/1.1\r\nhost: x\r\ncontent-type: application/json\r\ncontent-length: 20\r\n\r\n{\"mess";
    let started = std::time::Instant::now();
    let answer = until_closed(&s.url, request, Duration::from_secs(4))
        .await
        .expect("the connection is closed");
    assert!(answer.starts_with("HTTP/1.1 408"), "{answer}");
    assert!(started.elapsed() < Duration::from_secs(3));
    // What the reference gateway's HTTP server answers: the status, the connection closed and
    // no body - the protocol's error codes have none for this, and none is invented.
    let (head, body) = answer.split_once("\r\n\r\n").unwrap();
    assert!(
        head.to_lowercase().contains("connection: close"),
        "{answer}"
    );
    assert_eq!(body, "", "{answer}");
    assert!(!answer.contains("error"), "{answer}");
    // Nothing was started with half a message.
    assert_eq!(s.model.requests().len(), 0);
}

// ── the request's head ───────────────────────────────────────────────────

/// What the server sends on a connection until it closes it (or `wait` is over: then `None`).
async fn until_closed(url: &str, request: &[u8], wait: Duration) -> Option<String> {
    let addr = url.strip_prefix("http://").unwrap();
    let mut socket = tokio::net::TcpStream::connect(addr).await.unwrap();
    socket.write_all(request).await.unwrap();
    let mut out = vec![];
    let closed = tokio::time::timeout(wait, async {
        let mut chunk = [0u8; 4096];
        loop {
            match socket.read(&mut chunk).await {
                Ok(0) | Err(_) => break,
                Ok(n) => out.extend_from_slice(&chunk[..n]),
            }
        }
    })
    .await
    .is_ok();
    closed.then(|| String::from_utf8_lossy(&out).to_string())
}

const HEAD_TIMEOUT: &str = "HTTP/1.1 408 Request Timeout\r\nConnection: close\r\n\r\n";

#[tokio::test]
async fn guard_a_request_head_that_does_not_arrive_is_answered_408_and_the_connection_closed() {
    let s = served(|o| o.head_timeout_ms = 300).await;
    // A slow loris: the request line and a header, and never the empty line that ends them.
    for sent in [
        &b"POST /sessions HTTP/1.1\r\nhost: x\r\ncontent-type: application/json\r\n"[..],
        b"GET /hea",
        // Nothing at all: a connection that is only held open.
        b"",
    ] {
        let started = std::time::Instant::now();
        let answer = until_closed(&s.url, sent, Duration::from_secs(5)).await;
        let took = started.elapsed();
        assert_eq!(
            answer.as_deref(),
            Some(HEAD_TIMEOUT),
            "{:?}",
            String::from_utf8_lossy(sent)
        );
        assert!(
            took >= Duration::from_millis(250) && took < Duration::from_secs(3),
            "{took:?}"
        );
    }
    // No route ran for any of them.
    assert_eq!(s.model.requests().len(), 0);
    // A head that arrives in time is served as ever.
    let whole = b"GET /healthz HTTP/1.1\r\nhost: x\r\n\r\n";
    let answer = raw(&s.url, whole, Duration::from_secs(3)).await;
    assert!(answer.starts_with("HTTP/1.1 200"), "{answer}");
    // A connection that only idles after its answer is closed without a second answer.
    let answer = until_closed(&s.url, whole, Duration::from_secs(5))
        .await
        .expect("an idle connection is closed");
    assert!(answer.starts_with("HTTP/1.1 200"), "{answer}");
    assert_eq!(answer.matches("HTTP/1.1").count(), 1, "{answer}");
    assert!(answer.ends_with("{\"status\":\"ok\"}"), "{answer}");
}

#[tokio::test]
async fn an_open_event_stream_is_not_cut_by_the_head_deadline() {
    let s = served(|o| {
        o.head_timeout_ms = 200;
        o.sse_keep_alive_ms = 100;
    })
    .await;
    let id = one_turn(&s).await;
    let request = format!("GET /sessions/{id}/events HTTP/1.1\r\nhost: x\r\n\r\n");
    // Four deadlines long: the stream is still open.
    let closed = until_closed(&s.url, request.as_bytes(), Duration::from_millis(800)).await;
    assert_eq!(closed, None);
}

#[tokio::test]
async fn guard_a_message_is_bounded_in_length() {
    let s = served(|o| o.message_max_chars = 10).await;
    let sessions = format!("{}/sessions", s.url);
    let (status, body) = post(&sessions, json!({"message": "x".repeat(11)})).await;
    assert_eq!(
        (status, &body["error"]["code"]),
        (413, &json!("message_too_long"))
    );
    // Counted as the other gateways count: UTF-16 units.
    let (status, _) = post(&sessions, json!({"message": "😀".repeat(6)})).await;
    assert_eq!(status, 413);
    assert_eq!(s.model.requests().len(), 0);
    let id = create(&s, &"x".repeat(10)).await;
    let (status, body) = post(
        &format!("{}/sessions/{id}/messages", s.url),
        json!({"text": "y".repeat(11)}),
    )
    .await;
    assert_eq!(
        (status, &body["error"]["code"]),
        (413, &json!("message_too_long"))
    );
}

// ── ids, routes, cursors ─────────────────────────────────────────────────

#[tokio::test]
async fn guard_an_id_in_a_route_is_never_a_path() {
    assert!(is_id("a") && is_id("run_1-B") && is_id(&"x".repeat(64)));
    for bad in [
        "",
        "..",
        "a.b",
        "a/b",
        "a%2Fb",
        "..%2F..%2Fetc%2Fpasswd",
        "a b",
        "é",
        &"x".repeat(65),
    ] {
        assert!(!is_id(bad), "{bad}");
    }
    for path in [
        "/sessions/..",
        "/sessions/..%2F..%2Fetc%2Fpasswd",
        "/sessions/%2e%2e/events",
        "/sessions/a.b",
        "/sessions//events",
        "/sessions/abc/answers/..%2Fx",
        "/sessions/abc/subagents/a.b/events",
        "/sessions/abc/pipelines/p/nodes/n/0/events",
    ] {
        let method = if path.contains("/answers/") {
            "POST"
        } else {
            "GET"
        };
        let refused = match_route(method, path).expect_err(path);
        assert_eq!((refused.status, refused.code), (404, "not_found"), "{path}");
    }
    assert_eq!(
        match_route("GET", "/sessions/abc"),
        Ok(Route::State("abc".into()))
    );
    assert_eq!(match_route("DELETE", "/sessions").unwrap_err().status, 405);
    // Over HTTP: the same answer as a route that does not exist, and no file is ever read.
    let s = served(|_| {}).await;
    for path in [
        "/sessions/..%2F..%2Fetc%2Fpasswd",
        "/sessions/%2e%2e/events",
        "/etc/passwd",
    ] {
        let (status, body) = get(&format!("{}{path}", s.url)).await;
        assert_eq!(
            (status, &body["error"]["code"]),
            (404, &json!("not_found")),
            "{path}"
        );
    }
    // An id a client names for its message is held to the same rule.
    let (status, body) = post(
        &format!("{}/sessions", s.url),
        json!({"message": "hi", "id": "../x"}),
    )
    .await;
    assert_eq!(
        (status, &body["error"]["code"]),
        (400, &json!("invalid_id"))
    );
}

#[tokio::test]
async fn guard_a_cursor_is_three_bounded_integers() {
    assert_eq!(parse_cursor(None), Ok((0, 0, 0)));
    assert_eq!(parse_cursor(Some("  ")), Ok((0, 0, 0)));
    assert_eq!(parse_cursor(Some("1:2147483647:0")), Ok((1, 2147483647, 0)));
    for bad in [
        "1:2",
        "1:2:3:4",
        "a:b:c",
        "-1:0:0",
        "01:0:0",
        "1:2147483648:0",
        "99999999999:0:0",
        "1:2:3 OR 1=1",
        &format!("1:2:{}", "0".repeat(40)),
    ] {
        assert!(parse_cursor(Some(bad)).is_err(), "{bad}");
    }
    let s = served(|_| {}).await;
    let id = create(&s, "hi").await;
    for bad in ["?after=1:2147483648:0", "?after=not-a-cursor"] {
        let (status, body) = get(&format!("{}/sessions/{id}/events{bad}", s.url)).await;
        assert_eq!(
            (status, &body["error"]["code"]),
            (400, &json!("invalid_cursor")),
            "{bad}"
        );
    }
    let r = client()
        .get(format!("{}/sessions/{id}/events", s.url))
        .header("last-event-id", "1:x:0")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 400);
}

// ── the caps ─────────────────────────────────────────────────────────────

#[tokio::test]
async fn guard_the_messages_waiting_in_a_session_are_bounded() {
    let s = served(|o| o.max_queued_messages = 2).await;
    let id = create(&s, "PLEASE-HOLD").await;
    state_when(&s, &id, |v| v["status"] == "running").await;
    let messages = format!("{}/sessions/{id}/messages", s.url);
    for n in 0..4 {
        assert_eq!(
            post(&messages, json!({"text": format!("more {n}")}))
                .await
                .0,
            202
        );
    }
    let view = state_when(&s, &id, |v| v["dropped"] != 0).await;
    assert_eq!(view["queued"].as_array().unwrap().len(), 2);
    assert_eq!(view["dropped"], 2);
}

#[tokio::test]
async fn guard_the_sessions_in_memory_are_bounded() {
    let s = served(|o| o.max_sessions = 2).await;
    let (first, _second) = (
        create(&s, "PLEASE-HOLD").await,
        create(&s, "PLEASE-HOLD").await,
    );
    // Both run: there is no room, and none is made by ending what runs.
    let (status, body) = post(&format!("{}/sessions", s.url), json!({})).await;
    assert_eq!(
        (status, &body["error"]["code"]),
        (503, &json!("unavailable"))
    );
    assert_eq!(get(&format!("{}/sessions/{first}", s.url)).await.0, 200);
    // One of them stops: it makes room for the next.
    assert_eq!(
        post(&format!("{}/sessions/{first}/stop", s.url), json!({}))
            .await
            .0,
        202
    );
    state_when(&s, &first, |v| v["status"] == "idle").await;
    assert_eq!(post(&format!("{}/sessions", s.url), json!({})).await.0, 201);
    assert_eq!(get(&format!("{}/sessions/{first}", s.url)).await.0, 404);
}

#[tokio::test]
async fn guard_the_open_event_streams_are_bounded_and_a_closed_one_frees_its_place() {
    let s = served(|o| o.sse_max_connections = 1).await;
    let id = create(&s, "hi").await;
    let url = format!("{}/sessions/{id}/events", s.url);
    let first = client().get(&url).send().await.unwrap();
    assert_eq!(first.status().as_u16(), 200);
    assert_eq!(s.gateway.open_streams(), 1);
    let second = client().get(&url).send().await.unwrap();
    assert_eq!(second.status().as_u16(), 503);
    assert_eq!(second.headers()["retry-after"], "5");
    let body: Value = second.json().await.unwrap();
    assert_eq!(body["error"]["code"], "too_many_streams");
    // The refused request held no place, and the client that goes away gives its own back.
    assert_eq!(s.gateway.open_streams(), 1);
    drop(first);
    for _ in 0..200 {
        if s.gateway.open_streams() == 0 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(s.gateway.open_streams(), 0);
    assert_eq!(
        client().get(&url).send().await.unwrap().status().as_u16(),
        200
    );
}

#[tokio::test]
async fn an_idle_stream_is_kept_alive_and_ends_when_the_gateway_closes() {
    let s = served(|o| o.sse_keep_alive_ms = 50).await;
    let id = create(&s, "hi").await;
    state_when(&s, &id, |v| v["status"] == "idle").await;
    let response = client()
        .get(format!("{}/sessions/{id}/events", s.url))
        .send()
        .await
        .unwrap();
    assert_eq!(
        response.headers()["content-type"],
        "text/event-stream; charset=utf-8"
    );
    assert_eq!(
        response.headers()["cache-control"],
        "no-store, no-transform"
    );
    let mut stream = response.bytes_stream();
    let mut text = String::new();
    let read = async {
        while let Some(Ok(chunk)) = stream.next().await {
            text.push_str(&String::from_utf8_lossy(&chunk));
            if text.contains(": keep-alive\n\n") {
                s.gateway.close();
            }
        }
    };
    tokio::time::timeout(Duration::from_secs(10), read)
        .await
        .expect("the stream ends when the gateway closes");
    assert!(text.starts_with("retry: 2000\n\n"), "{text}");
    assert!(text.contains(": keep-alive\n\n"));
}

// ── the event log ────────────────────────────────────────────────────────

/// Every frame of the session's stream from `after` up to a turn's end: (cursor, event).
async fn frames(s: &Served, id: &str, after: &str) -> Vec<(String, Value)> {
    let url = format!("{}/sessions/{id}/events?after={after}", s.url);
    let response = client().get(url).send().await.unwrap();
    assert_eq!(response.status().as_u16(), 200);
    let mut stream = response.bytes_stream();
    let (mut text, mut out) = (String::new(), vec![]);
    let read = async {
        while let Some(chunk) = stream.next().await {
            text.push_str(&String::from_utf8_lossy(&chunk.unwrap()));
            while let Some(end) = text.find("\n\n") {
                let frame: String = text.drain(..end + 2).collect();
                for line in frame.lines() {
                    if let Some(data) = line.strip_prefix("data: ") {
                        let frame: Value = serde_json::from_str(data).unwrap();
                        let cursor = frame["cursor"].as_str().unwrap().to_string();
                        out.push((cursor, frame["event"].clone()));
                    }
                }
                if out.last().is_some_and(|f| ended(&f.1)) {
                    return;
                }
            }
        }
    };
    tokio::time::timeout(Duration::from_secs(20), read)
        .await
        .expect("the stream gets there");
    out
}

/// A session whose one turn is over.
async fn one_turn(s: &Served) -> String {
    let id = create(s, "hi").await;
    state_when(s, &id, |v| v["status"] == "idle").await;
    id
}

fn types(frames: &[(String, Value)]) -> Vec<String> {
    frames
        .iter()
        .map(|f| f.1["type"].as_str().unwrap().to_string())
        .collect()
}

#[tokio::test]
async fn guard_a_sessions_event_log_keeps_the_newest_events_only() {
    // The whole turn, for what it is without a bound.
    let open = served(|_| {}).await;
    let id = one_turn(&open).await;
    let whole = frames(&open, &id, "0:0:0").await;
    assert!(whole.len() > 4, "{}", whole.len());
    assert_eq!(whole[0].1["type"], "turn.started");

    let s = served(|o| o.max_session_events = 4).await;
    let id = one_turn(&s).await;
    // A reader from the start gets what is kept: the newest four, in order, and no more.
    let kept = frames(&s, &id, "0:0:0").await;
    assert_eq!(types(&kept), types(&whole[whole.len() - 4..]));
    assert_eq!(kept.last().unwrap().1["type"], "turn.ended");
    // A cursor that fell off the kept window (the turn's first frame) reads the same: every
    // stored frame after it, as a pruned log of the reference gateway is read - no error, no
    // frame of another shape.
    assert_eq!(frames(&s, &id, "1:0:0").await, kept);
    // A cursor inside the window reads exactly what follows it.
    assert_eq!(frames(&s, &id, &kept[1].0).await, kept[2..]);
    // The session itself is whole: the bound is on the stream's log only.
    let (_, view) = get(&format!("{}/sessions/{id}", s.url)).await;
    assert_eq!(view["turns"][0]["status"], "completed");
    assert_eq!(view["history"].as_array().unwrap().len(), 2);
    // The next turn is logged and read like the first.
    post(
        &format!("{}/sessions/{id}/messages", s.url),
        json!({"text": "hi"}),
    )
    .await;
    state_when(&s, &id, |v| v["turn"] == 2 && v["status"] == "idle").await;
    let next = frames(&s, &id, &kept[3].0).await;
    assert_eq!(next.len(), 4);
    assert!(next.iter().all(|f| f.0.starts_with("2:")), "{next:?}");
}

#[tokio::test]
async fn guard_a_sessions_event_log_is_bounded_in_bytes_and_keeps_its_newest_event() {
    let open = served(|_| {}).await;
    let id = one_turn(&open).await;
    let whole = frames(&open, &id, "0:0:0").await;
    let size = |f: &[(String, Value)]| f.iter().map(|f| f.1.to_string().len()).sum::<usize>();
    // Room for the last three events of such a turn, with a little to spare (ids differ).
    let cap = size(&whole[whole.len() - 3..]) + 10;
    assert!(size(&whole) > cap);

    let s = served(|o| o.max_session_event_bytes = cap).await;
    let id = one_turn(&s).await;
    let kept = frames(&s, &id, "0:0:0").await;
    assert!(size(&kept) <= cap, "{} > {cap}", size(&kept));
    assert!(kept.len() < whole.len() && !kept.is_empty());
    assert_eq!(kept.last().unwrap().1["type"], "turn.ended");

    // A bound smaller than one event: the newest event is still served.
    let s = served(|o| o.max_session_event_bytes = 1).await;
    let id = one_turn(&s).await;
    let kept = frames(&s, &id, "0:0:0").await;
    assert_eq!(types(&kept), ["turn.ended"]);
}

// ── answers ───────────────────────────────────────────────────────────────

/// A session whose turn waits for the approval of `write_note`: its id and the item's.
async fn waiting_for_approval(s: &Served) -> (String, String) {
    let id = create(s, "WRITE-THE-NOTE").await;
    let view = state_when(s, &id, |v| v["status"] == "parked").await;
    let request = &view["parked"]["requests"][0];
    assert_eq!(request["kind"], "approval");
    assert_eq!(request["question"]["request"]["toolName"], "write_note");
    assert_eq!(view["parked"]["answered"], json!([]));
    (id, request["requestId"].as_str().unwrap().to_string())
}

#[tokio::test]
async fn guard_an_answer_is_checked_for_its_kind_and_taken_once() {
    let s = served(|_| {}).await;
    let (id, item) = waiting_for_approval(&s).await;
    let answers = format!("{}/sessions/{id}/answers/{item}", s.url);
    for bad in [
        json!({"approved": "yes"}),
        json!({"approved": true, "remember": true}),
        json!({"approved": true, "extra": 1}),
        json!({"output": {"saved": true}}),
        json!({"approved": true, "reason": "x".repeat(2001)}),
        json!({}),
    ] {
        let (status, body) = post(&answers, bad.clone()).await;
        assert_eq!(
            (status, &body["error"]["code"]),
            (400, &json!("invalid_answer")),
            "{bad}"
        );
    }
    assert_eq!(
        s.notes.load(Ordering::SeqCst),
        0,
        "a refused answer decides nothing"
    );
    // (Its own session: `guard_an_answer_sent_to_another_session_decides_nothing`.)
    let (status, body) = post(&answers, json!({"approved": true})).await;
    assert_eq!(
        (status, body),
        (202, json!({"requestId": item, "kind": "approval"}))
    );
    let view = state_when(&s, &id, |v| v["status"] == "idle").await;
    assert_eq!(view["turns"][0]["text"], "the note is saved");
    assert_eq!(s.notes.load(Ordering::SeqCst), 1);
    // Once: a second answer changes nothing.
    let (status, body) = post(&answers, json!({"approved": false})).await;
    assert_eq!(
        (status, &body["error"]["code"]),
        (409, &json!("already_answered"))
    );
    assert_eq!(s.notes.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn guard_an_answer_sent_to_another_session_decides_nothing() {
    let s = served(|_| {}).await;
    let (id, item) = waiting_for_approval(&s).await;
    // An idle session has no such item ...
    let idle = one_turn(&s).await;
    let (status, body) = post(
        &format!("{}/sessions/{idle}/answers/{item}", s.url),
        json!({"approved": true}),
    )
    .await;
    assert_eq!((status, &body["error"]["code"]), (404, &json!("not_found")));
    // ... a session whose turn runs holds the answer for ITS turn (which never asks) ...
    let running = create(&s, "PLEASE-HOLD").await;
    state_when(&s, &running, |v| v["status"] == "running").await;
    let (status, body) = post(
        &format!("{}/sessions/{running}/answers/{item}", s.url),
        json!({"approved": true}),
    )
    .await;
    assert_eq!((status, &body["held"]), (202, &json!(true)), "{body}");
    // ... and one that waits for a person on its own item has no place for it at all.
    let (parked, own) = waiting_for_approval(&s).await;
    assert_ne!(own, item);
    let (status, _) = post(
        &format!("{}/sessions/{parked}/answers/{item}", s.url),
        json!({"approved": true}),
    )
    .await;
    assert_eq!(status, 404);
    // None of the three answered the first session's question: it still waits, unanswered,
    // and its call has not run - nor has the other parked session's.
    tokio::time::sleep(Duration::from_millis(150)).await;
    for (session, request) in [(&id, &item), (&parked, &own)] {
        let (_, view) = get(&format!("{}/sessions/{session}", s.url)).await;
        assert_eq!(view["status"], "parked");
        assert_eq!(view["parked"]["requests"][0]["requestId"], **request);
        assert_eq!(view["parked"]["answered"], json!([]));
    }
    assert_eq!(s.notes.load(Ordering::SeqCst), 0);
    // Sent to its own session, the same answer decides it.
    let (status, _) = post(
        &format!("{}/sessions/{id}/answers/{item}", s.url),
        json!({"approved": true}),
    )
    .await;
    assert_eq!(status, 202);
    state_when(&s, &id, |v| v["status"] == "idle").await;
    assert_eq!(s.notes.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn guard_a_call_the_person_refused_does_not_run() {
    let s = served(|_| {}).await;
    let (id, item) = waiting_for_approval(&s).await;
    let (status, _) = post(
        &format!("{}/sessions/{id}/answers/{item}", s.url),
        json!({"approved": false, "reason": "not now"}),
    )
    .await;
    assert_eq!(status, 202);
    state_when(&s, &id, |v| v["status"] == "idle").await;
    assert_eq!(s.notes.load(Ordering::SeqCst), 0);
    let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    // The run parked (its own resolution says so) and the resumed run took the person's answer.
    let resolved = events
        .iter()
        .rev()
        .find(|e| e["type"] == "tool.approval-resolved")
        .unwrap();
    assert_eq!(
        (&resolved["approved"], &resolved["reason"]),
        (&json!(false), &json!("not now"))
    );
}

#[tokio::test]
async fn guard_a_stopped_turn_s_item_takes_no_answer_and_its_call_never_runs() {
    let s = served(|_| {}).await;
    let (id, item) = waiting_for_approval(&s).await;
    assert_eq!(
        post(&format!("{}/sessions/{id}/stop", s.url), json!({}))
            .await
            .0,
        202
    );
    let view = state_when(&s, &id, |v| v["status"] == "idle").await;
    assert_eq!(view["turns"][0]["status"], "stopped");
    let (status, body) = post(
        &format!("{}/sessions/{id}/answers/{item}", s.url),
        json!({"approved": true}),
    )
    .await;
    assert_eq!((status, &body["error"]["code"]), (404, &json!("not_found")));
    assert_eq!(s.notes.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn an_answer_nothing_asked_for_is_held_only_while_a_turn_runs() {
    let s = served(|_| {}).await;
    let idle = create(&s, "hi").await;
    state_when(&s, &idle, |v| v["status"] == "idle").await;
    let (status, _) = post(
        &format!("{}/sessions/{idle}/answers/some-item", s.url),
        json!({"approved": true}),
    )
    .await;
    assert_eq!(status, 404);
    let running = create(&s, "PLEASE-HOLD").await;
    state_when(&s, &running, |v| v["status"] == "running").await;
    let answers = format!("{}/sessions/{running}/answers/some-item", s.url);
    let (status, body) = post(&answers, json!({"approved": true})).await;
    assert_eq!(
        (status, &body["held"], &body["kind"]),
        (202, &json!(true), &json!("approval"))
    );
    // Held or not, it is an answer of a known shape.
    let (status, body) = post(&answers, json!({"neither": 1})).await;
    assert_eq!(
        (status, &body["error"]["code"]),
        (400, &json!("invalid_answer"))
    );
}

// ── parking: a turn that waits for a person ends its run, and the same run goes on ──

#[tokio::test]
async fn a_parked_turn_resumes_the_same_run_as_its_next_attempt() {
    let s = served(|_| {}).await;
    let (id, item) = waiting_for_approval(&s).await;
    let view = state_when(&s, &id, |v| v["turns"][0]["status"] == "parked").await;
    assert_eq!(view["turns"][0]["runId"], format!("run-{id}-1"));
    let (status, body) = post(
        &format!("{}/sessions/{id}/answers/{item}", s.url),
        json!({"approved": true}),
    )
    .await;
    assert_eq!((status, &body["kind"]), (202, &json!("approval")), "{body}");
    let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    let last = events.last().unwrap();
    assert_eq!(
        (&last["status"], &last["text"], &last["runId"]),
        (
            &json!("completed"),
            &json!("the note is saved"),
            &json!(format!("run-{id}-1"))
        )
    );
    // One run, two attempts: the parked one and its resume.
    let attempts: std::collections::BTreeSet<u64> = events[1..events.len() - 1]
        .iter()
        .map(|e| e["attempt"].as_u64().unwrap())
        .collect();
    assert_eq!(attempts.into_iter().collect::<Vec<_>>(), [1, 2]);
    assert!(events.iter().any(|e| e["type"] == "run.parked"));
    assert_eq!(s.notes.load(Ordering::SeqCst), 1);
    let view = state_when(&s, &id, |v| v["status"] == "idle").await;
    assert_eq!(view["turns"][0]["status"], "completed");
    assert_eq!(view["parked"], Value::Null);
}

#[tokio::test]
async fn an_ask_user_question_parks_and_its_answer_reaches_the_resumed_run() {
    let s = served(|_| {}).await;
    let id = create(&s, "ASK-A-COLOUR").await;
    let view = state_when(&s, &id, |v| v["status"] == "parked").await;
    let request = &view["parked"]["requests"][0];
    assert_eq!(request["kind"], "tool", "{view}");
    let item = request["requestId"].as_str().unwrap();
    // An approval's answer is not this item's.
    let answers = format!("{}/sessions/{id}/answers/{item}", s.url);
    let (status, _) = post(&answers, json!({"approved": true})).await;
    assert_eq!(status, 400);
    // The person's pick, as the question's answer (ask_user checks it against its options).
    let (status, _) = post(&answers, json!({"output": {"choice": ["blue"]}})).await;
    assert_eq!(status, 202);
    let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    let last = events.last().unwrap();
    assert_eq!(last["status"], "completed");
    assert!(
        last["text"].as_str().unwrap().contains("blue"),
        "{}",
        last["text"]
    );
}

// ── a durable store: a gateway opened again goes on ──

#[tokio::test]
async fn a_parked_turn_outlives_a_restart_and_takes_its_answer_after_it() {
    let dir = store_dir("parked");
    let setup = Setup {
        store: Some(dir.clone()),
        ..Setup::default()
    };
    let s = served_with(|_| {}, setup.clone()).await;
    let (id, item) = waiting_for_approval(&s).await;
    let before = events_until(&format!("{}/sessions/{id}/events", s.url), |e| {
        e["type"] == "run.parked"
    })
    .await;
    let s = restarted(s, setup).await;
    let view = state_when(&s, &id, |v| v["status"] == "parked").await;
    assert_eq!(view["parked"]["requests"][0]["requestId"], item);
    // The stream is the one before the restart.
    let replay = events_until(&format!("{}/sessions/{id}/events", s.url), |e| {
        e["type"] == "run.parked"
    })
    .await;
    assert_eq!(replay, before);
    let (status, _) = post(
        &format!("{}/sessions/{id}/answers/{item}", s.url),
        json!({"approved": true}),
    )
    .await;
    assert_eq!(status, 202);
    let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    assert_eq!(events.last().unwrap()["text"], "the note is saved");
    assert_eq!(s.notes.load(Ordering::SeqCst), 1);
    // The conversation went on too: the next turn's history has the first.
    let view = state_when(&s, &id, |v| v["status"] == "idle").await;
    assert_eq!(view["history"][1]["content"], "the note is saved");
    drop(s);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_turn_a_shutdown_interrupts_goes_on_after_the_restart_not_stopped() {
    let dir = store_dir("interrupted");
    let setup = Setup {
        store: Some(dir.clone()),
        ..Setup::default()
    };
    let s = served_with(|_| {}, setup.clone()).await;
    s.hold.store(true, Ordering::SeqCst);
    let id = create(&s, "HOLD-WHILE-SET").await;
    state_when(&s, &id, |v| v["status"] == "running").await;
    // The model has the request: the turn is inside its run.
    for _ in 0..200 {
        if !s.model.requests().is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    let hold = s.hold.clone();
    let s = restarted(s, setup).await;
    hold.store(false, Ordering::SeqCst);
    let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    let last = events.last().unwrap();
    assert_eq!(
        (&last["status"], &last["text"]),
        (&json!("completed"), &json!("hello")),
        "{last}"
    );
    // One turn: not a stopped one and a second.
    assert_eq!(events.iter().filter(|e| ended(e)).count(), 1);
    let view = state_when(&s, &id, |v| v["status"] == "idle").await;
    assert_eq!(view["turn"], 1);
    assert_eq!(view["turns"].as_array().unwrap().len(), 1);
    drop(s);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn guard_a_store_that_cannot_be_written_makes_the_gateway_not_ready() {
    let dir = store_dir("broken");
    let setup = Setup {
        store: Some(dir.clone()),
        ..Setup::default()
    };
    let s = served_with(|_| {}, setup).await;
    let (status, _) = get(&format!("{}/readyz", s.url)).await;
    assert_eq!(status, 200);
    // Nothing more can be written under it.
    std::fs::remove_dir_all(dir.join("sessions")).unwrap();
    std::fs::write(dir.join("sessions"), "not a directory").unwrap();
    let id = create(&s, "hi").await;
    state_when(&s, &id, |v| v["status"] == "idle").await;
    s.gateway.flush().await;
    let (status, body) = get(&format!("{}/readyz", s.url)).await;
    assert_eq!(status, 503, "{body}");
    drop(s);
    let _ = std::fs::remove_dir_all(&dir);
}

// ── static subagents: children on streams of their own ──

async fn researched(s: &Served) -> (String, Value) {
    let id = create(s, "ASK-RESEARCH").await;
    let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    let last = events.last().unwrap().clone();
    assert_eq!(last["status"], "completed", "{last}");
    let (status, body) = get(&format!("{}/sessions/{id}/subagents", s.url)).await;
    assert_eq!(status, 200);
    (id, body["subagents"].clone())
}

#[tokio::test]
async fn a_static_subagent_runs_as_a_child_on_its_own_stream_and_answers_the_call() {
    let s = served_with(
        |_| {},
        Setup {
            research: true,
            ..Setup::default()
        },
    )
    .await;
    let (id, children) = researched(&s).await;
    let children = children.as_array().unwrap();
    assert_eq!(children.len(), 1, "{children:?}");
    let child = &children[0];
    let item = child["itemId"].as_str().unwrap();
    assert_eq!(
        (&child["name"], &child["task"], &child["state"]),
        (
            &json!("research"),
            &json!("look up CHILD-TASK"),
            &json!("answered")
        )
    );
    assert_eq!(
        child["events"],
        format!("/sessions/{id}/subagents/{item}/events")
    );
    // The parent's stream has the markers; the answer was the child's.
    let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    let started = events
        .iter()
        .find(|e| e["type"] == "subagent.started")
        .unwrap();
    assert_eq!(started["itemId"], item);
    assert!(events.iter().any(|e| e["type"] == "subagent.ended"));
    assert!(
        events.last().unwrap()["text"]
            .as_str()
            .unwrap()
            .contains("found it")
    );
    // The child's own stream.
    let own = events_until(
        &format!("{}/sessions/{id}/subagents/{item}/events", s.url),
        ended,
    )
    .await;
    assert_eq!(own[0]["type"], "turn.started");
    assert_eq!(own[0]["input"], "look up CHILD-TASK");
    assert_eq!(
        (&own.last().unwrap()["status"], &own.last().unwrap()["text"]),
        (&json!("completed"), &json!("found it"))
    );
}

#[tokio::test]
async fn guard_a_subagent_s_item_takes_no_client_answer_and_a_stop_ends_its_child() {
    let s = served_with(
        |_| {},
        Setup {
            research: true,
            ..Setup::default()
        },
    )
    .await;
    // The child's model call is held: the turn is parked on a child that runs.
    s.hold.store(true, Ordering::SeqCst);
    let id = create(&s, "ASK-RESEARCH").await;
    let view = state_when(&s, &id, |v| v["status"] == "parked").await;
    let request = &view["parked"]["requests"][0];
    assert_eq!(request["subagent"]["name"], "research", "{view}");
    let item = request["requestId"].as_str().unwrap().to_string();
    let (status, body) = post(
        &format!("{}/sessions/{id}/answers/{item}", s.url),
        json!({"output": "my own answer"}),
    )
    .await;
    assert_eq!(
        (status, &body["error"]["code"]),
        (409, &json!("answered_by_subagent"))
    );
    // A stop gives up on the call: the turn ends stopped, the child with it.
    let (status, _) = post(&format!("{}/sessions/{id}/stop", s.url), json!({})).await;
    assert_eq!(status, 202);
    let view = state_when(&s, &id, |v| v["status"] == "idle").await;
    assert_eq!(view["turns"][0]["status"], "stopped");
    let (_, body) = get(&format!("{}/sessions/{id}/subagents", s.url)).await;
    assert_eq!(body["subagents"][0]["state"], "cancelled");
    let own = events_until(
        &format!("{}/sessions/{id}/subagents/{item}/events", s.url),
        ended,
    )
    .await;
    assert_eq!(own.last().unwrap()["status"], "stopped");
}

#[tokio::test]
async fn guard_a_child_s_stream_is_served_only_for_a_child_of_that_session() {
    let s = served_with(
        |_| {},
        Setup {
            research: true,
            ..Setup::default()
        },
    )
    .await;
    let (_, children) = researched(&s).await;
    let item = children[0]["itemId"].as_str().unwrap();
    // Another session (an ordinary one) has no such child ...
    let other = one_turn(&s).await;
    let (status, _) = get(&format!(
        "{}/sessions/{other}/subagents/{item}/events",
        s.url
    ))
    .await;
    assert_eq!(status, 404);
    // ... and an item that is not a subagent's is no child either.
    let (parked, own) = waiting_for_approval(&s).await;
    let (status, _) = get(&format!(
        "{}/sessions/{parked}/subagents/{own}/events",
        s.url
    ))
    .await;
    assert_eq!(status, 404);
}

#[tokio::test]
async fn guard_the_subagent_calls_of_a_session_are_capped() {
    let s = served_with(
        |o| o.subagents_per_session = 1,
        Setup {
            research: true,
            ..Setup::default()
        },
    )
    .await;
    let (id, _) = researched(&s).await;
    let (status, _) = post(
        &format!("{}/sessions/{id}/messages", s.url),
        json!({"text": "ASK-RESEARCH again"}),
    )
    .await;
    assert_eq!(status, 202);
    let events = events_until(&format!("{}/sessions/{id}/events", s.url), |e| {
        ended(e) && e["turn"] == 2
    })
    .await;
    let last = events.last().unwrap();
    assert!(
        last["text"].as_str().unwrap().contains(
            "refused: this session may start no more subagent calls - carry on without it"
        ),
        "{last}"
    );
    // Refused at the dispatch, as the model called it: no item, no child, no second
    // `subagent.started`.
    let (_, body) = get(&format!("{}/sessions/{id}/subagents", s.url)).await;
    assert_eq!(body["subagents"].as_array().unwrap().len(), 1, "{body}");
    assert_eq!(
        events
            .iter()
            .filter(|e| e["type"] == "subagent.started")
            .count(),
        1
    );
    // Only one child ran.
    let children = s
        .model
        .requests()
        .iter()
        .filter(|r| {
            let t = r.body["messages"].to_string();
            t.contains("CHILD-TASK") && !t.contains("ASK-RESEARCH")
        })
        .count();
    assert_eq!(children, 1);
}

// ── a message's page context ──

#[tokio::test]
async fn guard_the_page_context_is_kept_only_under_its_allowed_keys() {
    let s = served(|o| o.context_keys = vec!["page".into()]).await;
    let (status, body) = post(
        &format!("{}/sessions", s.url),
        json!({"message": "hi", "context": {"page": "PAGE-ONE", "secret": "NEVER-SENT"}}),
    )
    .await;
    assert_eq!(status, 201, "{body}");
    let id = body["sessionId"].as_str().unwrap().to_string();
    state_when(&s, &id, |v| v["status"] == "idle").await;
    let sent: String = s
        .model
        .requests()
        .iter()
        .map(|r| r.body.to_string())
        .collect();
    assert!(sent.contains("PAGE-ONE"));
    assert!(!sent.contains("NEVER-SENT"));
    // Not an object: refused.
    let (status, body) = post(
        &format!("{}/sessions/{id}/messages", s.url),
        json!({"text": "hi", "context": "PAGE-TWO"}),
    )
    .await;
    assert_eq!(
        (status, &body["error"]["code"]),
        (400, &json!("invalid_context"))
    );
}

#[tokio::test]
async fn guard_without_allowed_keys_the_page_context_is_ignored() {
    let s = served(|_| {}).await;
    let (status, body) = post(
        &format!("{}/sessions", s.url),
        json!({"message": "hi", "context": {"page": "PAGE-ONE"}}),
    )
    .await;
    assert_eq!(status, 201);
    let id = body["sessionId"].as_str().unwrap().to_string();
    state_when(&s, &id, |v| v["status"] == "idle").await;
    let sent: String = s
        .model
        .requests()
        .iter()
        .map(|r| r.body.to_string())
        .collect();
    assert!(!sent.contains("PAGE-ONE"));
}

#[tokio::test]
async fn guard_steering_can_be_switched_off() {
    let s = served(|o| o.steer = false).await;
    let id = create(&s, "PLEASE-HOLD").await;
    state_when(&s, &id, |v| v["status"] == "running").await;
    let (status, body) = post(
        &format!("{}/sessions/{id}/messages", s.url),
        json!({"text": "and this", "steer": true}),
    )
    .await;
    assert_eq!(
        (status, &body["error"]["code"]),
        (400, &json!("steer_not_allowed"))
    );
    // Without "steer" it waits for the next turn.
    let (status, _) = post(
        &format!("{}/sessions/{id}/messages", s.url),
        json!({"text": "and this"}),
    )
    .await;
    assert_eq!(status, 202);
}

#[tokio::test]
async fn guard_the_subagent_calls_of_a_round_are_capped() {
    let s = served_with(
        |o| o.subagents_per_round = 0,
        Setup {
            research: true,
            ..Setup::default()
        },
    )
    .await;
    let id = create(&s, "ASK-RESEARCH").await;
    let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    let last = events.last().unwrap();
    assert!(
        last["text"]
            .as_str()
            .unwrap()
            .contains("at most 0 subagent calls in one round"),
        "{last}"
    );
    assert!(!events.iter().any(|e| e["type"] == "subagent.started"));
}

// ── visitor auth ─────────────────────────────────────────────────────────

const VISITOR_SECRET: &str = "a-test-secret-that-is-long-enough-0001";
const OPERATOR: &str = "operator-token-for-the-tests";

fn now_s() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs()
}

fn visitor_token(user: &str, session: Option<&str>, lives: u64) -> String {
    sign_visitor_token(
        VISITOR_SECRET,
        &VisitorClaims {
            user_id: user.into(),
            session_id: session.map(str::to_string),
            expires_at: now_s() + lives,
        },
    )
    .unwrap()
}

fn visitor_auth(change: impl FnOnce(&mut VisitorAuth)) -> GatewayAuth {
    let mut auth = VisitorAuth {
        secret: VISITOR_SECRET.into(),
        operator_tokens: vec![OPERATOR.into()],
        ..VisitorAuth::default()
    };
    change(&mut auth);
    GatewayAuth::Visitor(Box::new(auth))
}

struct Answered {
    status: u16,
    headers: reqwest::header::HeaderMap,
    body: Value,
}

async fn call(method: &str, url: &str, headers: &[(&str, &str)], body: Option<Value>) -> Answered {
    let mut r = client().request(method.parse().unwrap(), url);
    for (k, v) in headers {
        r = r.header(*k, *v);
    }
    if let Some(body) = body {
        r = r.json(&body);
    }
    let r = r.send().await.unwrap();
    let (status, headers) = (r.status().as_u16(), r.headers().clone());
    let body = r.json().await.unwrap_or(Value::Null);
    Answered {
        status,
        headers,
        body,
    }
}

fn bearer(token: &str) -> String {
    format!("Bearer {token}")
}

async fn visitor_session(s: &Served, token: &str, message: &str) -> String {
    let a = call(
        "POST",
        &format!("{}/sessions", s.url),
        &[("authorization", &bearer(token))],
        Some(json!({"message": message})),
    )
    .await;
    assert_eq!(a.status, 201, "{}", a.body);
    a.body["sessionId"].as_str().unwrap().to_string()
}

#[tokio::test]
async fn guard_a_visitor_reaches_only_the_sessions_it_started() {
    let s = served(|o| o.auth = visitor_auth(|_| {})).await;
    let alice = visitor_token("alice", None, 600);
    let bob = visitor_token("bob", None, 600);
    let id = visitor_session(&s, &alice, "hi").await;
    let operators = call(
        "POST",
        &format!("{}/sessions", s.url),
        &[("authorization", &bearer(OPERATOR))],
        Some(json!({"message": "hi"})),
    )
    .await;
    assert_eq!(operators.status, 201);
    let operators = operators.body["sessionId"].as_str().unwrap().to_string();
    // Alice reads hers; Bob gets the same 404 as for a session that is not there.
    let own = call(
        "GET",
        &format!("{}/sessions/{id}", s.url),
        &[("authorization", &bearer(&alice))],
        None,
    )
    .await;
    assert_eq!(own.status, 200);
    let missing = call(
        "GET",
        &format!("{}/sessions/nope", s.url),
        &[("authorization", &bearer(&bob))],
        None,
    )
    .await;
    for path in [
        format!("/sessions/{id}"),
        format!("/sessions/{id}/events"),
        format!("/sessions/{id}/subagents"),
        format!("/sessions/{id}/pipelines"),
    ] {
        let a = call(
            "GET",
            &format!("{}{path}", s.url),
            &[("authorization", &bearer(&bob))],
            None,
        )
        .await;
        assert_eq!(
            (a.status, &a.body["error"]["code"]),
            (404, &missing.body["error"]["code"]),
            "{path}"
        );
    }
    for (path, body) in [
        (
            format!("/sessions/{id}/messages"),
            json!({"text": "mine now"}),
        ),
        (format!("/sessions/{id}/stop"), json!({})),
        (
            format!("/sessions/{id}/answers/x"),
            json!({"approved": true}),
        ),
    ] {
        let a = call(
            "POST",
            &format!("{}{path}", s.url),
            &[("authorization", &bearer(&bob))],
            Some(body),
        )
        .await;
        assert_eq!(a.status, 404, "{path}");
    }
    // An operator's session has no owner: no visitor reaches it.
    let a = call(
        "GET",
        &format!("{}/sessions/{operators}", s.url),
        &[("authorization", &bearer(&alice))],
        None,
    )
    .await;
    assert_eq!(a.status, 404);
    // The operator reaches every session.
    let a = call(
        "GET",
        &format!("{}/sessions/{id}", s.url),
        &[("authorization", &bearer(OPERATOR))],
        None,
    )
    .await;
    assert_eq!(a.status, 200);
    // A bad credential is refused, never taken for another.
    for bad in [
        bearer("not-a-token"),
        bearer(&alice.replacen("alice", "bob", 1)),
        "Basic abc".into(),
    ] {
        let a = call(
            "GET",
            &format!("{}/sessions/{id}", s.url),
            &[("authorization", &bad)],
            None,
        )
        .await;
        assert_eq!(a.status, 401, "{bad}");
    }
    let a = call("GET", &format!("{}/sessions/{id}", s.url), &[], None).await;
    assert_eq!(a.status, 401);
}

#[tokio::test]
async fn guard_a_session_bound_token_reaches_its_session_and_starts_it_once() {
    let s = served(|o| o.auth = visitor_auth(|_| {})).await;
    let bound = visitor_token("alice", Some("chat-1"), 600);
    let id = visitor_session(&s, &bound, "hi").await;
    assert_eq!(id, "chat-1");
    let again = call(
        "POST",
        &format!("{}/sessions", s.url),
        &[("authorization", &bearer(&bound))],
        Some(json!({})),
    )
    .await;
    assert_eq!(
        (again.status, &again.body["error"]["code"]),
        (409, &json!("session_exists"))
    );
    // Another session of the same visitor is out of a bound token's reach.
    let free = visitor_token("alice", None, 600);
    let other = visitor_session(&s, &free, "hi").await;
    let a = call(
        "GET",
        &format!("{}/sessions/{other}", s.url),
        &[("authorization", &bearer(&bound))],
        None,
    )
    .await;
    assert_eq!(a.status, 404);
    // Someone else's token bound to that session id does not reach it.
    let mallory = visitor_token("mallory", Some("chat-1"), 600);
    let a = call(
        "GET",
        &format!("{}/sessions/chat-1", s.url),
        &[("authorization", &bearer(&mallory))],
        None,
    )
    .await;
    assert_eq!(a.status, 404);
}

#[tokio::test]
async fn guard_a_token_in_the_url_only_on_a_stream_bound_and_short_lived() {
    let s = served(|o| o.auth = visitor_auth(|_| {})).await;
    let short = visitor_token("alice", Some("chat-2"), 200);
    let id = visitor_session(&s, &short, "hi").await;
    let stream = |token: &str| format!("{}/sessions/{id}/events?access_token={token}", s.url);
    // Bound and short: the stream opens.
    let r = client().get(stream(&short)).send().await.unwrap();
    assert_eq!(r.status().as_u16(), 200);
    drop(r);
    for refused in [
        visitor_token("alice", Some("chat-2"), 400),
        visitor_token("alice", None, 200),
        OPERATOR.to_string(),
        short.replacen("alice", "bob", 1),
    ] {
        let a = call("GET", &stream(&refused), &[], None).await;
        assert_eq!(a.status, 401, "{refused}");
    }
    // An operator token in a URL is refused before it is checked, and told where it belongs.
    let a = call("GET", &stream(OPERATOR), &[], None).await;
    let message = a.body["error"]["message"].as_str().unwrap_or_default();
    assert!(message.contains("Authorization header"), "{message}");
    // Not a stream: the URL carries no credential.
    let a = call(
        "GET",
        &format!("{}/sessions/{id}?access_token={short}", s.url),
        &[],
        None,
    )
    .await;
    assert_eq!(a.status, 401);
}

#[tokio::test]
async fn guard_a_visitor_answers_only_the_kinds_it_is_allowed() {
    // None by default: refused before anything is looked up.
    let s = served(|o| o.auth = visitor_auth(|_| {})).await;
    let alice = visitor_token("alice", None, 600);
    let id = visitor_session(&s, &alice, "WRITE-THE-NOTE").await;
    let view = operator_state_when(&s, &id, |v| v["status"] == "parked").await;
    let item = view["parked"]["requests"][0]["requestId"]
        .as_str()
        .unwrap()
        .to_string();
    let answers = format!("{}/sessions/{id}/answers/{item}", s.url);
    let a = call(
        "POST",
        &answers,
        &[("authorization", &bearer(&alice))],
        Some(json!({"approved": true})),
    )
    .await;
    assert_eq!(
        (a.status, &a.body["error"]["code"]),
        (403, &json!("answer_not_allowed"))
    );
    let a = call(
        "POST",
        &format!("{}/sessions/{id}/answers/nothing", s.url),
        &[("authorization", &bearer(&alice))],
        Some(json!({"approved": true})),
    )
    .await;
    assert_eq!(a.status, 403);
    assert_eq!(s.notes.load(Ordering::SeqCst), 0);

    // `tool` only: an approval is still the operator's, an `ask_user` answer is the visitor's.
    let s = served(|o| o.auth = visitor_auth(|v| v.answer_kinds = vec![ParkedKind::Tool])).await;
    let id = visitor_session(&s, &alice, "WRITE-THE-NOTE").await;
    let view = operator_state_when(&s, &id, |v| v["status"] == "parked").await;
    let item = view["parked"]["requests"][0]["requestId"]
        .as_str()
        .unwrap()
        .to_string();
    let a = call(
        "POST",
        &format!("{}/sessions/{id}/answers/{item}", s.url),
        &[("authorization", &bearer(&alice))],
        Some(json!({"approved": true})),
    )
    .await;
    assert_eq!(
        (a.status, &a.body["error"]["code"]),
        (403, &json!("answer_not_allowed"))
    );
    let a = call(
        "POST",
        &format!("{}/sessions/{id}/answers/{item}", s.url),
        &[("authorization", &bearer(OPERATOR))],
        Some(json!({"approved": true})),
    )
    .await;
    assert_eq!(a.status, 202);
    operator_state_when(&s, &id, |v| v["status"] == "idle").await;
    let id = visitor_session(&s, &alice, "ASK-A-COLOUR").await;
    let view = operator_state_when(&s, &id, |v| v["status"] == "parked").await;
    let item = view["parked"]["requests"][0]["requestId"]
        .as_str()
        .unwrap()
        .to_string();
    let a = call(
        "POST",
        &format!("{}/sessions/{id}/answers/{item}", s.url),
        &[("authorization", &bearer(&alice))],
        Some(json!({"output": {"choice": ["red"]}})),
    )
    .await;
    assert_eq!(a.status, 202, "{}", a.body);
    // An answer held while a turn runs is checked for its kind too.
    let id = visitor_session(&s, &alice, "PLEASE-HOLD").await;
    operator_state_when(&s, &id, |v| v["status"] == "running").await;
    let a = call(
        "POST",
        &format!("{}/sessions/{id}/answers/early", s.url),
        &[("authorization", &bearer(&alice))],
        Some(json!({"approved": true})),
    )
    .await;
    assert_eq!(a.status, 403);
}

#[tokio::test]
async fn guard_a_visitor_s_message_is_bounded_by_its_own_limit() {
    let s = served(|o| o.auth = visitor_auth(|v| v.message_max_chars = Some(10))).await;
    let alice = visitor_token("alice", None, 600);
    let a = call(
        "POST",
        &format!("{}/sessions", s.url),
        &[("authorization", &bearer(&alice))],
        Some(json!({"message": "x".repeat(11)})),
    )
    .await;
    assert_eq!(
        (a.status, &a.body["error"]["code"]),
        (413, &json!("message_too_long"))
    );
    // The operator's limit is the gateway's.
    let a = call(
        "POST",
        &format!("{}/sessions", s.url),
        &[("authorization", &bearer(OPERATOR))],
        Some(json!({"message": "x".repeat(11)})),
    )
    .await;
    assert_eq!(a.status, 201);
}

/// The session's state as the operator reads it, once `ready` says so.
async fn operator_state_when(s: &Served, id: &str, ready: impl Fn(&Value) -> bool) -> Value {
    for _ in 0..400 {
        let a = call(
            "GET",
            &format!("{}/sessions/{id}", s.url),
            &[("authorization", &bearer(OPERATOR))],
            None,
        )
        .await;
        if ready(&a.body) {
            return a.body;
        }
        tokio::time::sleep(Duration::from_millis(15)).await;
    }
    panic!("the session never got there")
}

fn anonymous() -> GatewayAuth {
    visitor_auth(|v| {
        v.anonymous = Some(AnonymousVisitors::default());
    })
}

fn cookie_of(a: &Answered) -> Option<String> {
    a.headers
        .get("set-cookie")
        .map(|v| v.to_str().unwrap().split(';').next().unwrap().to_string())
}

#[tokio::test]
async fn guard_the_anonymous_cookie_names_a_visitor_on_create_only() {
    let s = served(|o| {
        o.auth = anonymous();
        o.cors_origins = vec!["https://site.example".into()];
    })
    .await;
    // No credential: only a new session names a new visitor.
    let a = call("GET", &format!("{}/sessions/x", s.url), &[], None).await;
    assert_eq!(a.status, 401);
    let a = call(
        "POST",
        &format!("{}/sessions", s.url),
        &[],
        Some(json!({"message": "hi"})),
    )
    .await;
    assert_eq!(a.status, 201);
    let set = a.headers["set-cookie"].to_str().unwrap().to_string();
    assert!(set.starts_with("__Host-swarm-visitor=v1a.anon-"), "{set}");
    assert!(set.contains("HttpOnly") && set.contains("Secure") && set.contains("SameSite=Strict"));
    let cookie = cookie_of(&a).unwrap();
    let id = a.body["sessionId"].as_str().unwrap().to_string();
    // The cookie reaches the session, and is not renewed while it is young.
    let a = call(
        "GET",
        &format!("{}/sessions/{id}", s.url),
        &[("cookie", &cookie)],
        None,
    )
    .await;
    assert_eq!(a.status, 200);
    assert!(a.headers.get("set-cookie").is_none());
    // A listed origin may use it; another site may not; the gateway's own may.
    let a = call(
        "GET",
        &format!("{}/sessions/{id}", s.url),
        &[("cookie", &cookie), ("origin", "https://site.example")],
        None,
    )
    .await;
    assert_eq!(a.status, 200);
    assert_eq!(a.headers["access-control-allow-credentials"], "true");
    assert_eq!(
        a.headers["access-control-allow-origin"],
        "https://site.example"
    );
    let a = call(
        "GET",
        &format!("{}/sessions/{id}", s.url),
        &[("cookie", &cookie), ("origin", "https://evil.example")],
        None,
    )
    .await;
    assert_eq!(
        (a.status, &a.body["error"]["code"]),
        (403, &json!("origin_not_allowed"))
    );
    let own = s.url.clone();
    let a = call(
        "GET",
        &format!("{}/sessions/{id}", s.url),
        &[("cookie", &cookie), ("origin", &own)],
        None,
    )
    .await;
    assert_eq!(a.status, 200);
    // Tampered, or sent twice: no cookie at all.
    let tampered = cookie.replacen("anon-", "anon-x", 1);
    let a = call(
        "GET",
        &format!("{}/sessions/{id}", s.url),
        &[("cookie", &tampered)],
        None,
    )
    .await;
    assert_eq!(a.status, 401);
    let twice = format!("{cookie}; {cookie}");
    let a = call(
        "GET",
        &format!("{}/sessions/{id}", s.url),
        &[("cookie", &twice)],
        None,
    )
    .await;
    assert_eq!(a.status, 401);
    // Another anonymous visitor does not reach it.
    let a = call("POST", &format!("{}/sessions", s.url), &[], Some(json!({}))).await;
    let stranger = cookie_of(&a).unwrap();
    let a = call(
        "GET",
        &format!("{}/sessions/{id}", s.url),
        &[("cookie", &stranger)],
        None,
    )
    .await;
    assert_eq!(a.status, 404);
}

#[tokio::test]
async fn guard_an_old_cookie_is_renewed_but_not_on_a_stream() {
    let s = served(|o| o.auth = anonymous()).await;
    let ttl = 30 * 86_400;
    let old = format!(
        "__Host-swarm-visitor={}",
        sign_anonymous_cookie(VISITOR_SECRET, "anon-old", now_s() + ttl / 2 - 100).unwrap()
    );
    let a = call(
        "POST",
        &format!("{}/sessions", s.url),
        &[("cookie", &old)],
        Some(json!({"message": "hi"})),
    )
    .await;
    assert_eq!(a.status, 201);
    let renewed = cookie_of(&a).expect("renewed");
    assert!(renewed.contains(".anon-old.."), "{renewed}");
    let id = a.body["sessionId"].as_str().unwrap();
    let r = client()
        .get(format!("{}/sessions/{id}/events", s.url))
        .header("cookie", &old)
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 200);
    assert!(r.headers().get("set-cookie").is_none());
}

#[tokio::test]
async fn guard_the_visitors_writes_are_rate_limited() {
    let s = served(|o| {
        o.auth = visitor_auth(|v| {
            v.rate.per_user = Some(RateRule {
                capacity: 2.0,
                refill_per_second: 0.01,
            });
            v.rate.per_ip = Some(RateRule {
                capacity: 3.0,
                refill_per_second: 0.01,
            });
            v.client_ip = Some(Arc::new(|_, peer| peer.map(|p| p.ip().to_string())));
        })
    })
    .await;
    let alice = visitor_token("alice", None, 600);
    let id = visitor_session(&s, &alice, "hi").await;
    let a = call(
        "POST",
        &format!("{}/sessions/{id}/messages", s.url),
        &[("authorization", &bearer(&alice))],
        Some(json!({"text": "again"})),
    )
    .await;
    assert_eq!(a.status, 202);
    let a = call(
        "POST",
        &format!("{}/sessions/{id}/messages", s.url),
        &[("authorization", &bearer(&alice))],
        Some(json!({"text": "and again"})),
    )
    .await;
    assert_eq!(
        (a.status, &a.body["error"]["code"]),
        (429, &json!("rate_limited"))
    );
    assert_eq!(a.headers["retry-after"], "100");
    // Reads are not limited.
    let a = call(
        "GET",
        &format!("{}/sessions/{id}", s.url),
        &[("authorization", &bearer(&alice))],
        None,
    )
    .await;
    assert_eq!(a.status, 200);
    // A new visitor from the same address meets the address' bucket.
    let bob = visitor_token("bob", None, 600);
    visitor_session(&s, &bob, "hi").await;
    let a = call(
        "POST",
        &format!("{}/sessions", s.url),
        &[("authorization", &bearer(&bob))],
        Some(json!({})),
    )
    .await;
    assert_eq!(a.status, 429);
    // The operator is never limited.
    let a = call(
        "POST",
        &format!("{}/sessions", s.url),
        &[("authorization", &bearer(OPERATOR))],
        Some(json!({})),
    )
    .await;
    assert_eq!(a.status, 201);
}

struct FailingLimiter;

#[async_trait::async_trait]
impl RateLimiter for FailingLimiter {
    async fn take(&self, _key: &str, _rule: RateRule) -> dudko_agent::Result<RateDecision> {
        Err(dudko_agent::Error::msg("the limiter's store is down"))
    }
}

#[tokio::test]
async fn guard_a_limiter_that_fails_refuses() {
    let model = Arc::new(serve_with(|_, seen| say(seen, "hello")).await);
    let options = GatewayOptions {
        auth: visitor_auth(|v| {
            v.rate.global = Some(RateRule {
                capacity: 100.0,
                refill_per_second: 1.0,
            })
        }),
        ..GatewayOptions::default()
    };
    let listener = bind(&options).await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let gateway = Gateway::builder(config_of(&model), options)
        .rate_limiter(Arc::new(FailingLimiter))
        .open()
        .await
        .unwrap();
    let shutdown = CancellationToken::new();
    tokio::spawn(serve(gateway, listener, shutdown.clone()));
    let alice = visitor_token("alice", None, 600);
    let a = call(
        "POST",
        &format!("{url}/sessions"),
        &[("authorization", &bearer(&alice))],
        Some(json!({})),
    )
    .await;
    assert_eq!(
        (a.status, &a.body["error"]["code"]),
        (503, &json!("unavailable"))
    );
    assert!(!a.body.to_string().contains("down"));
    shutdown.cancel();
}

#[tokio::test]
async fn guard_visitor_auth_refuses_a_cors_wildcard_and_may_listen_beyond_loopback() {
    let mut options = GatewayOptions {
        auth: visitor_auth(|_| {}),
        cors_origins: vec!["*".into()],
        ..GatewayOptions::default()
    };
    let model = serve_with(|_, seen| say(seen, "hello")).await;
    assert!(
        Gateway::builder(config_of(&model), options.clone())
            .open()
            .await
            .is_err()
    );
    // Every request is authenticated: not held to loopback. Short secrets refuse to bind.
    options.cors_origins = vec![];
    options.host = IpAddr::V4(Ipv4Addr::UNSPECIFIED);
    assert!(bind(&options).await.is_ok());
    options.auth = GatewayAuth::Visitor(Box::new(VisitorAuth {
        secret: "short".into(),
        ..VisitorAuth::default()
    }));
    assert!(bind(&options).await.is_err());
}

// ── the host's hooks: admit, check_context, CORS allow-headers ──────────

#[tokio::test]
async fn guard_admit_is_asked_after_the_credential_and_its_refusal_reaches_the_client() {
    let asked: Arc<std::sync::Mutex<Vec<(AdmitRoute, Option<String>)>>> = Arc::default();
    let seen = asked.clone();
    let admit: AdmitHook = Arc::new(move |a| {
        seen.lock().unwrap().push((a.route, a.session_id.clone()));
        let verdict = match a.headers.get("x-captcha").and_then(|v| v.to_str().ok()) {
            Some("ok") => Ok(()),
            Some("break") => Err(AdmitError::Failed("the budget store is down".into())),
            _ => Err(AdmitError::Refused(HttpError::new(
                403,
                "captcha_required",
                "solve the captcha first",
            ))),
        };
        async move { verdict }.boxed()
    });
    let operator = token("admit");
    let op = operator.clone();
    let s = served_with(
        move |o| o.auth = GatewayAuth::Bearer(vec![op]),
        Setup {
            admit: Some(admit),
            ..Setup::default()
        },
    )
    .await;
    let auth = bearer(&operator);
    let sessions = format!("{}/sessions", s.url);
    // No credential: refused before the hook is asked.
    let a = call("POST", &sessions, &[], Some(json!({"message": "hi"}))).await;
    assert_eq!(a.status, 401);
    assert!(asked.lock().unwrap().is_empty());
    // The hook's refusal reaches the client as it is.
    let a = call(
        "POST",
        &sessions,
        &[("authorization", &auth)],
        Some(json!({"message": "hi"})),
    )
    .await;
    assert_eq!(
        (a.status, &a.body["error"]["code"]),
        (403, &json!("captcha_required"))
    );
    // Anything else that goes wrong refuses as an outage that names nothing.
    let a = call(
        "POST",
        &sessions,
        &[("authorization", &auth), ("x-captcha", "break")],
        Some(json!({"message": "hi"})),
    )
    .await;
    assert_eq!(
        (a.status, &a.body["error"]["code"]),
        (503, &json!("unavailable"))
    );
    assert_eq!(a.headers["retry-after"], "2");
    assert!(!a.body.to_string().contains("down"), "{}", a.body);
    // Nothing was started by a refused write.
    assert!(s.model.requests().is_empty());
    let a = call(
        "POST",
        &sessions,
        &[("authorization", &auth), ("x-captcha", "ok")],
        Some(json!({"message": "hi"})),
    )
    .await;
    assert_eq!(a.status, 201, "{}", a.body);
    let id = a.body["sessionId"].as_str().unwrap().to_string();
    // A read is not a write: not asked.
    let before = asked.lock().unwrap().len();
    let a = call(
        "GET",
        &format!("{sessions}/{id}"),
        &[("authorization", &auth)],
        None,
    )
    .await;
    assert_eq!(a.status, 200);
    assert_eq!(asked.lock().unwrap().len(), before);
    // A message is asked about with its session; refused, it is not taken.
    let a = call(
        "POST",
        &format!("{sessions}/{id}/messages"),
        &[("authorization", &auth)],
        Some(json!({"text": "again"})),
    )
    .await;
    assert_eq!(a.status, 403);
    assert_eq!(
        asked.lock().unwrap().last().unwrap(),
        &(AdmitRoute::Message, Some(id.clone()))
    );
    // An answer is a write too.
    let a = call(
        "POST",
        &format!("{sessions}/{id}/answers/i-1"),
        &[("authorization", &auth)],
        Some(json!({"kind": "approval", "approved": true})),
    )
    .await;
    assert_eq!(a.status, 403, "{}", a.body);
    assert_eq!(asked.lock().unwrap().last().unwrap().0, AdmitRoute::Answer);
}

#[tokio::test]
async fn guard_check_context_only_narrows_and_its_failure_drops_the_context_not_the_message() {
    let check: CheckContextHook = Arc::new(|context, about| {
        let page = context.get("page").and_then(Value::as_str).unwrap_or("");
        if page.contains("BREAK") {
            return Err("cannot check".into());
        }
        let mut out = context.clone();
        // It may drop a value, and tries to add one under a key that is not allowed.
        out.remove("drop");
        out.insert("sneaked".into(), json!("SNEAKED-IN"));
        out.insert(
            "page".into(),
            json!(format!("{page} checked-for-{}", about.session_id.is_some())),
        );
        Ok(Some(out))
    });
    let s = served_with(
        |o| o.context_keys = vec!["page".into(), "drop".into()],
        Setup {
            check_context: Some(check),
            ..Setup::default()
        },
    )
    .await;
    let (status, body) = post(
        &format!("{}/sessions", s.url),
        json!({"message": "hi", "context": {"page": "PAGE-ONE", "drop": "DROPPED-VALUE"}}),
    )
    .await;
    assert_eq!(status, 201, "{body}");
    let id = body["sessionId"].as_str().unwrap().to_string();
    state_when(&s, &id, |v| v["status"] == "idle").await;
    let sent: String = s
        .model
        .requests()
        .iter()
        .map(|r| r.body.to_string())
        .collect();
    assert!(sent.contains("PAGE-ONE checked-for-false"), "{sent}");
    assert!(!sent.contains("DROPPED-VALUE"));
    assert!(!sent.contains("SNEAKED-IN"));
    // A message to a session: the check is told which.
    post(
        &format!("{}/sessions/{id}/messages", s.url),
        json!({"text": "next", "context": {"page": "PAGE-TWO"}}),
    )
    .await;
    state_when(&s, &id, |v| v["turn"] == 2 && v["status"] == "idle").await;
    let last = s.model.requests().last().unwrap().body.to_string();
    assert!(last.contains("PAGE-TWO checked-for-true"), "{last}");
    // A check that fails: the message goes on, without its context.
    let (status, _) = post(
        &format!("{}/sessions/{id}/messages", s.url),
        json!({"text": "third", "context": {"page": "PAGE-BREAK"}}),
    )
    .await;
    assert_eq!(status, 202);
    state_when(&s, &id, |v| v["turn"] == 3 && v["status"] == "idle").await;
    let last = s.model.requests().last().unwrap().body.to_string();
    assert!(last.contains("third"));
    assert!(!last.contains("PAGE-BREAK"), "{last}");
}

#[tokio::test]
async fn guard_cors_allow_headers_are_header_names_and_extend_the_preflight() {
    let model = serve_with(|_, seen| say(seen, "hello")).await;
    for bad in ["X-Captcha", "x captcha", "-x", "x_captcha", ""] {
        let options = GatewayOptions {
            cors_origins: vec!["https://site.example".into()],
            cors_allow_headers: vec![bad.into()],
            ..GatewayOptions::default()
        };
        assert!(
            Gateway::builder(config_of(&model), options)
                .open()
                .await
                .is_err(),
            "{bad:?}"
        );
    }
    let s = served(|o| {
        o.cors_origins = vec!["https://site.example".into()];
        o.cors_allow_headers = vec!["x-captcha".into()];
    })
    .await;
    let a = call(
        "OPTIONS",
        &format!("{}/sessions", s.url),
        &[
            ("origin", "https://site.example"),
            ("access-control-request-method", "POST"),
        ],
        None,
    )
    .await;
    let allowed = a.headers["access-control-allow-headers"].to_str().unwrap();
    assert_eq!(
        allowed,
        "authorization, content-type, last-event-id, x-captcha"
    );
    // Without the option: the protocol's three.
    let s = served(|o| o.cors_origins = vec!["https://site.example".into()]).await;
    let a = call(
        "OPTIONS",
        &format!("{}/sessions", s.url),
        &[
            ("origin", "https://site.example"),
            ("access-control-request-method", "POST"),
        ],
        None,
    )
    .await;
    assert_eq!(
        a.headers["access-control-allow-headers"],
        "authorization, content-type, last-event-id"
    );
}

// ── durability: compaction, a restart's memory ──────────────────────────

#[tokio::test]
async fn guard_a_streams_stored_copy_is_compacted_to_what_is_kept() {
    let dir = store_dir("compact");
    let setup = Setup {
        store: Some(dir.clone()),
        ..Setup::default()
    };
    let s = served_with(|o| o.max_session_events = 4, setup.clone()).await;
    let id = one_turn(&s).await;
    for turn in 2..=24 {
        post(
            &format!("{}/sessions/{id}/messages", s.url),
            json!({"text": "hi"}),
        )
        .await;
        state_when(&s, &id, |v| v["turn"] == turn && v["status"] == "idle").await;
    }
    let kept = frames(&s, &id, "0:0:0").await;
    s.gateway.flush().await;
    let file = dir.join("sessions").join(&id).join("events.jsonl");
    let lines = std::fs::read_to_string(&file).unwrap().lines().count();
    // The turns wrote more than twice the 32 rows a copy may grow to.
    let last: u64 = kept
        .last()
        .unwrap()
        .0
        .split(':')
        .next()
        .unwrap()
        .parse()
        .unwrap();
    assert_eq!(last, 24);
    assert!(lines <= 2 * 32, "{lines} rows in the file");
    // After a restart the stream reads as before: what was kept is its end, nothing is lost.
    let s = restarted(s, setup).await;
    let again = frames(&s, &id, &kept[0].0).await;
    assert_eq!(again, kept[1..]);
    drop(s);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn guard_a_turn_started_again_after_a_restart_tells_the_conversation_its_message_once() {
    // A restart while the planner works: the run's snapshot has no step yet, so the turn starts
    // afresh - and its first attempt had already told the conversation the message.
    let dir = store_dir("memory-once");
    let setup = Setup {
        store: Some(dir.clone()),
        planning: true,
        ..Setup::default()
    };
    let s = served_with(|_| {}, setup.clone()).await;
    s.hold.store(true, Ordering::SeqCst);
    let id = create(&s, "HOLD-WHILE-SET").await;
    for _ in 0..200 {
        if !s.model.requests().is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert!(!s.model.requests().is_empty());
    let hold = s.hold.clone();
    let s = restarted(s, setup).await;
    hold.store(false, Ordering::SeqCst);
    state_when(&s, &id, |v| v["status"] == "idle").await;
    s.gateway.flush().await;
    let memory = std::fs::read_to_string(dir.join("memory").join(format!("{id}.json"))).unwrap();
    let said: Vec<Value> = serde_json::from_str::<Vec<Value>>(&memory)
        .unwrap()
        .into_iter()
        .filter(|m| m["role"] == "user")
        .collect();
    assert_eq!(said.len(), 1, "{memory}");
    drop(s);
    let _ = std::fs::remove_dir_all(&dir);
}

// ── a child that asks the person (CHILD_ASK=park) ─────────────────────

fn child_setup() -> Setup {
    Setup {
        research: true,
        child_asks: true,
        ..Setup::default()
    }
}

/// A session whose `research` child waits for the approval of its `write_note`: the session,
/// the child's item and the item the child waits for.
async fn child_waiting(s: &Served) -> (String, Value) {
    let id = create(s, "DELEGATE-NOTE").await;
    let view = state_when(s, &id, |v| {
        v["parked"]["waiting"]
            .as_array()
            .is_some_and(|w| !w.is_empty())
    })
    .await;
    (id, view["parked"]["waiting"][0].clone())
}

#[tokio::test]
async fn a_child_that_asks_parks_and_the_person_answers_it_through_the_session() {
    let s = served_with(|_| {}, child_setup()).await;
    let (id, waiting) = child_waiting(&s).await;
    assert_eq!(waiting["kind"], "subagent");
    assert_eq!(waiting["name"], "research");
    let item = waiting["itemId"].as_str().unwrap().to_string();
    let asked = waiting["requests"][0]["requestId"]
        .as_str()
        .unwrap()
        .to_string();
    assert_eq!(waiting["requests"][0]["kind"], "approval");
    assert_eq!(
        waiting["events"],
        json!(format!("/sessions/{id}/subagents/{item}/events"))
    );
    // Nothing ran while it waits.
    assert_eq!(s.notes.load(Ordering::SeqCst), 0);
    // The child's own item is not the call's: the call is still the subagent's to answer.
    let (status, body) = post(
        &format!("{}/sessions/{id}/answers/{item}", s.url),
        json!({"output": "made up"}),
    )
    .await;
    assert_eq!(
        (status, &body["error"]["code"]),
        (409, &json!("answered_by_subagent"))
    );
    // The answer of the wrong kind is refused, the right one taken - and names the child.
    let answers = format!("{}/sessions/{id}/answers/{asked}", s.url);
    let (status, _) = post(&answers, json!({"output": "x"})).await;
    assert_eq!(status, 400);
    let (status, body) = post(&answers, json!({"approved": true})).await;
    assert_eq!(status, 202, "{body}");
    assert_eq!(body["kind"], "approval");
    assert_eq!(body["child"]["itemId"], json!(item));
    assert_eq!(waiting["workflowId"], body["child"]["workflowId"]);
    let (status, body) = post(&answers, json!({"approved": true})).await;
    assert_eq!(
        (status, &body["error"]["code"]),
        (409, &json!("already_answered"))
    );
    // The SAME child run goes on and answers the turn.
    let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    let last = events.last().unwrap();
    assert_eq!(last["status"], "completed", "{last}");
    assert!(
        last["text"].as_str().unwrap().contains("child wrote it"),
        "{last}"
    );
    assert_eq!(s.notes.load(Ordering::SeqCst), 1);
    let types: Vec<&str> = events.iter().filter_map(|e| e["type"].as_str()).collect();
    let at = |t: &str| {
        types
            .iter()
            .position(|x| *x == t)
            .unwrap_or_else(|| panic!("{t}: {types:?}"))
    };
    assert!(at("subagent.started") < at("subagent.waiting"));
    assert!(at("subagent.waiting") < at("subagent.resumed"));
    assert!(at("subagent.resumed") < at("subagent.ended"));
    let resumed = &events[at("subagent.resumed")];
    assert_eq!(resumed["answered"], json!([asked]));
    // The child's run was resumed, not started again: one run id in its stream.
    let child = events_until(
        &format!("{}/sessions/{id}/subagents/{item}/events", s.url),
        |e| e["type"] == "turn.ended",
    )
    .await;
    let runs: HashSet<&str> = child.iter().filter_map(|e| e["runId"].as_str()).collect();
    assert_eq!(runs.len(), 1, "{runs:?}");
    assert!(child.iter().any(|e| e["type"] == "run.parked"));
    let view = state_when(&s, &id, |v| v["status"] == "idle").await;
    assert!(view.get("parked").is_none());
}

#[tokio::test]
async fn guard_a_child_s_item_is_answered_only_in_its_session_and_a_refusal_runs_nothing() {
    let s = served_with(|_| {}, child_setup()).await;
    let (id, waiting) = child_waiting(&s).await;
    let asked = waiting["requests"][0]["requestId"]
        .as_str()
        .unwrap()
        .to_string();
    // Another session knows nothing of it.
    let other = create(&s, "hi").await;
    state_when(&s, &other, |v| v["status"] == "idle").await;
    let (status, _) = post(
        &format!("{}/sessions/{other}/answers/{asked}", s.url),
        json!({"approved": true}),
    )
    .await;
    assert_eq!(status, 404);
    // Refused: the child goes on without the call.
    let (status, _) = post(
        &format!("{}/sessions/{id}/answers/{asked}", s.url),
        json!({"approved": false, "reason": "no"}),
    )
    .await;
    assert_eq!(status, 202);
    let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    assert_eq!(events.last().unwrap()["status"], "completed");
    assert_eq!(s.notes.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn guard_a_stop_ends_a_waiting_child_and_its_item_takes_no_answer() {
    let s = served_with(|_| {}, child_setup()).await;
    let (id, waiting) = child_waiting(&s).await;
    let item = waiting["itemId"].as_str().unwrap().to_string();
    let asked = waiting["requests"][0]["requestId"]
        .as_str()
        .unwrap()
        .to_string();
    let (status, _) = post(&format!("{}/sessions/{id}/stop", s.url), json!({})).await;
    assert_eq!(status, 202);
    state_when(&s, &id, |v| v["status"] == "idle").await;
    let (status, _) = post(
        &format!("{}/sessions/{id}/answers/{asked}", s.url),
        json!({"approved": true}),
    )
    .await;
    assert_eq!(status, 404);
    let child = events_until(
        &format!("{}/sessions/{id}/subagents/{item}/events", s.url),
        |e| e["type"] == "turn.ended",
    )
    .await;
    assert_eq!(child.last().unwrap()["status"], "stopped");
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(s.notes.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn guard_with_child_ask_deny_a_child_s_question_is_refused_inside_it() {
    let s = served_with(|o| o.child_ask = ChildAsk::Deny, child_setup()).await;
    let id = create(&s, "DELEGATE-NOTE").await;
    let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    let last = events.last().unwrap();
    assert_eq!(last["status"], "completed");
    // The child went on, refused - it never parked.
    assert!(
        last["text"].as_str().unwrap().contains("child wrote it"),
        "{last}"
    );
    assert!(!events.iter().any(|e| e["type"] == "subagent.waiting"));
    assert_eq!(s.notes.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn a_waiting_child_outlives_a_restart_and_takes_its_answer_after_it() {
    let dir = store_dir("child-waits");
    let setup = Setup {
        store: Some(dir.clone()),
        ..child_setup()
    };
    let s = served_with(|_| {}, setup.clone()).await;
    let (id, waiting) = child_waiting(&s).await;
    let asked = waiting["requests"][0]["requestId"]
        .as_str()
        .unwrap()
        .to_string();
    let s = restarted(s, setup).await;
    let view = state_when(&s, &id, |v| {
        v["parked"]["waiting"]
            .as_array()
            .is_some_and(|w| !w.is_empty())
    })
    .await;
    assert_eq!(
        view["parked"]["waiting"][0]["requests"][0]["requestId"],
        json!(asked)
    );
    let (status, body) = post(
        &format!("{}/sessions/{id}/answers/{asked}", s.url),
        json!({"approved": true}),
    )
    .await;
    assert_eq!(status, 202, "{body}");
    let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    let last = events.last().unwrap();
    assert_eq!(last["status"], "completed", "{last}");
    assert!(
        last["text"].as_str().unwrap().contains("child wrote it"),
        "{last}"
    );
    assert_eq!(s.notes.load(Ordering::SeqCst), 1);
    drop(s);
    let _ = std::fs::remove_dir_all(&dir);
}

// ── pipelines as children ───────────────────────────────────────────────

fn review_setup() -> Setup {
    Setup {
        review: true,
        research: true,
        ..Setup::default()
    }
}

#[tokio::test]
async fn a_pipeline_runs_as_a_child_on_its_own_streams_and_answers_the_call() {
    let s = served_with(|_| {}, review_setup()).await;
    let id = create(&s, "ASK-REVIEW").await;
    let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    let last = events.last().unwrap();
    assert_eq!(last["status"], "completed", "{last}");
    assert!(
        last["text"].as_str().unwrap().contains("POLISHED"),
        "{last}"
    );
    let started = events
        .iter()
        .find(|e| e["type"] == "pipeline.call.started")
        .unwrap();
    let item = started["itemId"].as_str().unwrap().to_string();
    assert_eq!(
        (&started["name"], &started["task"], &started["events"]),
        (
            &json!("review"),
            &json!("REVIEW-TASK"),
            &json!(format!("/sessions/{id}/pipelines/{item}/events"))
        )
    );
    let call_ended = events
        .iter()
        .find(|e| e["type"] == "pipeline.call.ended")
        .unwrap();
    assert_eq!(
        (
            &call_ended["status"],
            &call_ended["text"],
            &call_ended["runs"]
        ),
        (&json!("completed"), &json!("POLISHED"), &json!(2)),
        "{call_ended}"
    );
    // The listing.
    let (status, body) = get(&format!("{}/sessions/{id}/pipelines", s.url)).await;
    assert_eq!(status, 200);
    let listed = &body["pipelines"][0];
    assert_eq!(
        (&listed["itemId"], &listed["name"], &listed["state"]),
        (&json!(item), &json!("review"), &json!("answered"))
    );
    // The call's own stream: the engine's events, a node's with the path of its visit's stream.
    let own = events_until(
        &format!("{}/sessions/{id}/pipelines/{item}/events", s.url),
        |e| e["type"] == "pipeline.finished",
    )
    .await;
    let node = own
        .iter()
        .find(|e| e["type"] == "pipeline.node.started" && e["nodeId"] == "polish")
        .unwrap();
    assert_eq!(
        node["events"],
        format!("/sessions/{id}/pipelines/{item}/nodes/polish/1/events")
    );
    // A visit's own stream: the node's run, its input the draft.
    let visit = events_until(
        &format!("{}{}", s.url, node["events"].as_str().unwrap()),
        ended,
    )
    .await;
    assert_eq!(visit[0]["type"], "turn.started");
    assert!(
        visit[0]["input"].as_str().unwrap().contains("DRAFTED"),
        "{}",
        visit[0]
    );
    assert_eq!(
        (
            &visit.last().unwrap()["status"],
            &visit.last().unwrap()["text"]
        ),
        (&json!("completed"), &json!("POLISHED"))
    );
}

#[tokio::test]
async fn guard_a_pipeline_node_gets_only_the_tools_it_names() {
    let s = served_with(|_| {}, review_setup()).await;
    let id = create(&s, "ASK-REVIEW").await;
    state_when(&s, &id, |v| v["status"] == "idle").await;
    // The worker has write_note, ask_user, research and review: a node has what it names only.
    let draft = node_requests(&s, "You draft.");
    assert!(!draft.is_empty());
    for r in &draft {
        assert_eq!(tool_names(r), Vec::<String>::new());
    }
    let polish = node_requests(&s, "You polish.");
    assert!(!polish.is_empty());
    for r in &polish {
        assert_eq!(tool_names(r), vec!["write_note".to_string()]);
    }
}

#[tokio::test]
async fn guard_a_pipeline_s_item_takes_no_client_answer_and_a_stop_ends_it() {
    let s = served_with(|_| {}, review_setup()).await;
    s.hold.store(true, Ordering::SeqCst);
    let id = create(&s, "ASK-REVIEW").await;
    let view = state_when(&s, &id, |v| v["status"] == "parked").await;
    let request = &view["parked"]["requests"][0];
    assert_eq!(request["pipeline"]["name"], "review", "{view}");
    let item = request["requestId"].as_str().unwrap().to_string();
    let (status, body) = post(
        &format!("{}/sessions/{id}/answers/{item}", s.url),
        json!({"output": "my own answer"}),
    )
    .await;
    assert_eq!(
        (status, &body["error"]["code"]),
        (409, &json!("answered_by_pipeline"))
    );
    // The polish visit runs (its model call held): a stop ends the turn and the visit with it.
    for _ in 0..400 {
        if !node_requests(&s, "You polish.").is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    let (status, _) = post(&format!("{}/sessions/{id}/stop", s.url), json!({})).await;
    assert_eq!(status, 202);
    let view = state_when(&s, &id, |v| v["status"] == "idle").await;
    assert_eq!(view["turns"][0]["status"], "stopped");
    let visit = events_until(
        &format!(
            "{}/sessions/{id}/pipelines/{item}/nodes/polish/1/events",
            s.url
        ),
        ended,
    )
    .await;
    assert_eq!(visit.last().unwrap()["status"], "stopped");
}

#[tokio::test]
async fn guard_a_pipeline_s_streams_are_served_only_for_a_call_of_that_session() {
    let s = served_with(|_| {}, review_setup()).await;
    let id = create(&s, "ASK-REVIEW").await;
    state_when(&s, &id, |v| v["status"] == "idle").await;
    let (_, body) = get(&format!("{}/sessions/{id}/pipelines", s.url)).await;
    let item = body["pipelines"][0]["itemId"].as_str().unwrap().to_string();
    let ok = |path: String| async move { get(&path).await.0 };
    // Its own streams are there ...
    let base = format!("{}/sessions/{id}/pipelines/{item}", s.url);
    let open = client().get(format!("{base}/events")).send().await.unwrap();
    assert_eq!(open.status().as_u16(), 200);
    drop(open);
    // ... a visit that never ran, a node it does not have, are not.
    assert_eq!(ok(format!("{base}/nodes/polish/2/events")).await, 404);
    assert_eq!(ok(format!("{base}/nodes/nothing/1/events")).await, 404);
    // Another session has no such call.
    let other = one_turn(&s).await;
    assert_eq!(
        ok(format!(
            "{}/sessions/{other}/pipelines/{item}/events",
            s.url
        ))
        .await,
        404
    );
    // A subagent's item is no pipeline call, and a pipeline's no subagent child.
    let (rid, children) = researched(&s).await;
    let child = children[0]["itemId"].as_str().unwrap();
    assert_eq!(
        ok(format!("{}/sessions/{rid}/pipelines/{child}/events", s.url)).await,
        404
    );
    assert_eq!(
        ok(format!("{}/sessions/{id}/subagents/{item}/events", s.url)).await,
        404
    );
}

#[tokio::test]
async fn guard_the_pipeline_calls_of_a_session_are_capped() {
    let s = served_with(|o| o.pipelines_per_session = 1, review_setup()).await;
    let id = create(&s, "ASK-REVIEW").await;
    state_when(&s, &id, |v| v["status"] == "idle").await;
    let (status, _) = post(
        &format!("{}/sessions/{id}/messages", s.url),
        json!({"text": "ASK-REVIEW again"}),
    )
    .await;
    assert_eq!(status, 202);
    let view = state_when(&s, &id, |v| v["turn"] == 2 && v["status"] == "idle").await;
    assert!(
        view["turns"][1]["text"]
            .as_str()
            .unwrap()
            .contains("refused: this session may start no more pipeline calls"),
        "{view}"
    );
    let (_, body) = get(&format!("{}/sessions/{id}/pipelines", s.url)).await;
    assert_eq!(body["pipelines"].as_array().unwrap().len(), 1);
    assert_eq!(view["pipelinesStarted"], 1);
}

#[tokio::test]
async fn guard_a_pipeline_names_only_what_the_worker_has() {
    let model = serve_with(|_, seen| say(seen, "hello")).await;
    let build = |p: GatewayPipeline| {
        let mut config = config_of(&model);
        with_note(&mut config, &Arc::new(AtomicU32::new(0)));
        Gateway::builder(config, GatewayOptions::default())
            .subagent(GatewaySubagent::new("research", "R.", config_of(&model)))
            .pipeline(p)
    };
    let graph = |node: Value| json!({"version": 1, "entry": "a", "nodes": [node], "edges": []});
    let refused = async |p: GatewayPipeline| match build(p).open().await {
        Ok(_) => panic!("the pipeline was taken"),
        Err(e) => e.to_string(),
    };
    let one = |node: Value| GatewayPipeline::new("flow", "F.", graph(node));
    assert!(
        refused(one(json!({"id": "a", "skills": ["s"]})))
            .await
            .contains("\"skills\"")
    );
    assert!(
        refused(one(json!({"id": "a", "settings": {"human": true}})))
            .await
            .contains("\"settings\"")
    );
    assert!(
        refused(one(json!({"id": "a", "tools": ["shell"]})))
            .await
            .contains("tool \"shell\"")
    );
    assert!(
        refused(one(json!({"id": "a", "tools": ["docs__search"]})))
            .await
            .contains("tool \"docs__search\"")
    );
    assert!(
        refused(one(json!({"id": "a", "mcpServers": ["docs"]})))
            .await
            .contains("MCP server \"docs\"")
    );
    assert!(
        refused(one(json!({"id": "a", "model": ""})))
            .await
            .contains("\"model\"")
    );
    assert!(
        refused(GatewayPipeline::new(
            "flow",
            "F.",
            json!({"version": 1, "entry": "a.b", "nodes": [{"id": "a.b"}], "edges": []})
        ))
        .await
        .contains("its id must match")
    );
    assert!(
        refused(GatewayPipeline::new(
            "research",
            "R.",
            graph(json!({"id": "a"}))
        ))
        .await
        .contains("already a tool")
    );
    assert!(
        refused(GatewayPipeline::new(
            "write_note",
            "W.",
            graph(json!({"id": "a"}))
        ))
        .await
        .contains("already a tool")
    );
    assert!(
        refused(GatewayPipeline::new(
            "Flow",
            "F.",
            graph(json!({"id": "a"}))
        ))
        .await
        .contains("must match")
    );
    assert!(
        refused(GatewayPipeline::new(
            "flow",
            "F.",
            json!({"version": 1, "entry": "x", "nodes": [], "edges": []})
        ))
        .await
        .contains("not a valid pipeline")
    );
    // What the worker has is taken.
    assert!(
        build(one(
            json!({"id": "a", "tools": ["write_note"], "model": "other-model"})
        ))
        .open()
        .await
        .is_ok()
    );
}

#[tokio::test]
async fn a_pipeline_call_outlives_a_restart_and_its_finished_visits_are_not_run_again() {
    let dir = store_dir("pipeline-restart");
    let setup = Setup {
        store: Some(dir.clone()),
        ..review_setup()
    };
    let s = served_with(|_| {}, setup.clone()).await;
    s.hold.store(true, Ordering::SeqCst);
    let id = create(&s, "ASK-REVIEW").await;
    for _ in 0..400 {
        if !node_requests(&s, "You polish.").is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert_eq!(node_requests(&s, "You draft.").len(), 1);
    let hold = s.hold.clone();
    let s = restarted(s, setup).await;
    hold.store(false, Ordering::SeqCst);
    let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    let last = events.last().unwrap();
    assert_eq!(last["status"], "completed", "{last}");
    assert!(
        last["text"].as_str().unwrap().contains("POLISHED"),
        "{last}"
    );
    // draft answered from its record; polish ran again, after its first attempt's frames.
    assert_eq!(node_requests(&s, "You draft.").len(), 1);
    let (_, body) = get(&format!("{}/sessions/{id}/pipelines", s.url)).await;
    let item = body["pipelines"][0]["itemId"].as_str().unwrap().to_string();
    let visit = events_until(
        &format!(
            "{}/sessions/{id}/pipelines/{item}/nodes/polish/1/events",
            s.url
        ),
        ended,
    )
    .await;
    assert_eq!(
        visit.iter().filter(|e| e["type"] == "turn.started").count(),
        1
    );
    assert_eq!(visit.last().unwrap()["text"], "POLISHED");
    drop(s);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn guard_a_pipeline_visit_a_restart_cut_short_resumes_from_its_own_journal() {
    let dir = store_dir("pipeline-journal");
    let setup = Setup {
        store: Some(dir.clone()),
        ..review_setup()
    };
    let s = served_with(|_| {}, setup.clone()).await;
    s.hold.store(true, Ordering::SeqCst);
    let id = create(&s, "JOURNAL-REVIEW").await;
    // polish asked for its tool, had its result, and waits on the model's next answer.
    let after_tool = |s: &Served| {
        node_requests(s, "You polish.")
            .iter()
            .filter(|r| tool_results(r) > 0)
            .count()
    };
    for _ in 0..400 {
        if after_tool(&s) > 0 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert_eq!(after_tool(&s), 1);
    let first_asks = |s: &Served| {
        node_requests(s, "You polish.")
            .iter()
            .filter(|r| tool_results(r) == 0)
            .count()
    };
    assert_eq!(first_asks(&s), 1);
    let hold = s.hold.clone();
    let s = restarted(s, setup).await;
    hold.store(false, Ordering::SeqCst);
    let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    let last = events.last().unwrap();
    assert_eq!(last["status"], "completed", "{last}");
    assert!(
        last["text"].as_str().unwrap().contains("POLISHED"),
        "{last}"
    );
    // The visit's first reply (the tool call) and its tool's result came from the journal: the
    // model was asked only what came after them.
    assert_eq!(first_asks(&s), 1);
    assert_eq!(after_tool(&s), 2);
    drop(s);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_pipeline_cut_short_by_its_limit_answers_with_its_last_step_and_says_so() {
    let s = served_with(
        |_| {},
        Setup {
            review_max_runs: Some(1),
            ..review_setup()
        },
    )
    .await;
    let id = create(&s, "ASK-REVIEW").await;
    let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    let call_ended = events
        .iter()
        .find(|e| e["type"] == "pipeline.call.ended")
        .unwrap();
    assert_eq!(
        (
            &call_ended["status"],
            &call_ended["text"],
            &call_ended["stoppedBy"]
        ),
        (&json!("completed"), &json!("DRAFTED"), &json!("maxRuns")),
        "{call_ended}"
    );
    assert!(node_requests(&s, "You polish.").is_empty());
    // The parent model read the draft with the note that the pipeline was cut short.
    let last = events.last().unwrap();
    assert!(
        last["text"].as_str().unwrap().contains(
            "was cut short by its maxRuns limit after 1 node runs: this is the output of its last finished step"
        ),
        "{last}"
    );
}

// ── the Orchestrator mode over the gateway ─────────────────────────────

/// The scripted model of an orchestrated turn: the Orchestrator lays out draft -> build, the
/// node "build" answers "the page is built" (or hangs while `hold` is set), any other "drafted".
async fn graph_model(hold: Arc<AtomicBool>) -> common::Server {
    serve_with(move |_, seen| {
        let system = system_of(seen);
        let user = seen.body["messages"].to_string();
        if system.contains("You are the Orchestrator") {
            openai_json(
                &json!({
                    "thought": "Draft, then build.",
                    "entry": "draft",
                    "nodes": [
                        {"id": "draft", "role": "Writes the draft", "instructions": "Write a draft."},
                        {"id": "build", "role": "Builds the page", "instructions": "Build the page."},
                    ],
                    "edges": [{"from": "draft", "to": "build"}],
                })
                .to_string(),
            )
        } else if user.contains("You are the node \\\"build\\\"") && hold.load(Ordering::SeqCst) {
            Reply::hang()
        } else if user.contains("You are the node \\\"build\\\"") {
            say(seen, "the page is built")
        } else {
            say(seen, "drafted")
        }
    })
    .await
}

/// A gateway in the Orchestrator mode on `model`, served on loopback.
async fn graph_gateway(
    model: &common::Server,
    change: impl FnOnce(&mut GatewayOptions),
) -> (String, CancellationToken) {
    let mut config = config_of(model);
    config.mode = AgentMode::Orchestrator;
    let mut options = GatewayOptions::default();
    change(&mut options);
    let listener = bind(&options).await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let gateway = Gateway::new(config, options);
    let shutdown = CancellationToken::new();
    tokio::spawn(serve(gateway.clone(), listener, shutdown.clone()));
    (url, shutdown)
}

#[tokio::test]
async fn an_orchestrated_turn_runs_its_graph_as_a_child_and_each_visit_as_a_child_of_it() {
    let model = serve_with(|_, seen| {
        let system = system_of(seen);
        let user = seen.body["messages"].to_string();
        if system.contains("You are the Orchestrator") {
            openai_json(
                &json!({
                    "thought": "Draft, then build.",
                    "entry": "draft",
                    "nodes": [
                        {"id": "draft", "role": "Writes the draft", "instructions": "Write a draft."},
                        {"id": "build", "role": "Builds the page", "instructions": "Build the page."},
                    ],
                    "edges": [{"from": "draft", "to": "build"}],
                })
                .to_string(),
            )
        } else if user.contains("You are the node \\\"build\\\"") {
            say(seen, "the page is built")
        } else {
            say(seen, "drafted")
        }
    })
    .await;
    let mut config = config_of(&model);
    config.mode = AgentMode::Orchestrator;
    config.synthesize = Synthesize::Auto;
    let options = GatewayOptions::default();
    let listener = bind(&options).await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let gateway = Gateway::new(config, options);
    let shutdown = CancellationToken::new();
    tokio::spawn(serve(gateway.clone(), listener, shutdown.clone()));
    let (status, body) = post(
        &format!("{url}/sessions"),
        json!({"message": "Write a page."}),
    )
    .await;
    assert_eq!(status, 201, "{body}");
    let id = body["sessionId"].as_str().unwrap();
    let events = events_until(&format!("{url}/sessions/{id}/events"), ended).await;
    let kinds: Vec<&str> = events.iter().filter_map(|e| e["type"].as_str()).collect();
    for kind in [
        "orchestrator.graph",
        "pipeline.started",
        "pipeline.node.started",
        "pipeline.finished",
    ] {
        assert!(kinds.contains(&kind), "{kind} in {kinds:?}");
    }
    let last = events.last().unwrap();
    assert_eq!(
        (&last["status"], &last["text"]),
        (&json!("completed"), &json!("the page is built")),
        "{last}"
    );
    // The turn's answer is its graph's (swarm's `graphTurnOutcomeOf`): the graph's workflow id.
    assert_eq!(
        (&last["runId"], &last["attempt"]),
        (&json!(format!("graph-{id}-1")), &json!(1)),
        "{last}"
    );
    // The graph's own events on the session's stream, under its request id; a visit started
    // names its child and that child's stream, as `subagent.started` does.
    for e in events.iter().filter(|e| {
        e["type"]
            .as_str()
            .is_some_and(|k| k.starts_with("pipeline."))
    }) {
        assert_eq!(e["runId"], "graph-1", "{e}");
    }
    let started: Vec<&Value> = events
        .iter()
        .filter(|e| e["type"] == "pipeline.node.started")
        .collect();
    assert_eq!(started.len(), 2, "{started:?}");
    for (e, node) in started.iter().zip(["draft", "build"]) {
        assert_eq!(e["workflowId"], format!("graph-{id}-1.{node}.1"), "{e}");
        assert_eq!(
            e["events"],
            format!("/sessions/{id}/pipelines/graph-1/nodes/{node}/1/events"),
            "{e}"
        );
    }
    // A visit's run is on its own stream only, never on the session's.
    assert!(
        !events
            .iter()
            .any(|e| e["type"] == "subagent.event" && e["nodeId"].is_string()),
        "{events:?}"
    );
    // The graph is not a pipeline call: nothing listed.
    let (_, listed) = get(&format!("{url}/sessions/{id}/pipelines")).await;
    assert_eq!(listed["pipelines"], json!([]));
    // Each visit a child of the graph, on a stream of its own under `graph-<turn>`: its
    // turn.started (the swarm's body), its run, its turn.ended.
    for (node, from, said) in [
        ("draft", json!([]), "drafted"),
        ("build", json!(["draft"]), "the page is built"),
    ] {
        let visit = events_until(
            &format!("{url}/sessions/{id}/pipelines/graph-1/nodes/{node}/1/events"),
            |e| e["type"] == "turn.ended",
        )
        .await;
        let first = &visit[0];
        assert_eq!(
            (
                &first["type"],
                &first["turn"],
                &first["pipeline"],
                &first["nodeId"],
                &first["visit"],
                &first["from"],
                &first["parent"],
                &first["itemId"],
                &first["workflowId"],
                &first["version"],
            ),
            (
                &json!("turn.started"),
                &json!(1),
                &json!("orchestrator"),
                &json!(node),
                &json!(1),
                &from,
                &json!({"sessionId": id, "turn": 1}),
                &json!("graph-1"),
                &json!(format!("graph-{id}-1.{node}.1")),
                &json!(1),
            ),
            "{first}"
        );
        assert!(
            first["input"]
                .as_str()
                .is_some_and(|i| i.contains(&format!("You are the node \"{node}\""))),
            "{first}"
        );
        assert_eq!(visit[1]["type"], "run.start", "{visit:?}");
        assert!(
            visit
                .iter()
                .any(|e| e["type"] == "final" && e["text"] == said)
        );
        let end = visit.last().unwrap();
        assert_eq!(
            (&end["status"], &end["text"]),
            (&json!("completed"), &json!(said)),
            "{end}"
        );
        assert_eq!(
            visit.iter().filter(|e| e["type"] == "turn.started").count(),
            1
        );
    }
    shutdown.cancel();
}

#[tokio::test]
async fn guard_a_stop_of_the_turn_stops_its_graph_and_the_visit_at_work() {
    let hold = Arc::new(AtomicBool::new(true));
    let model = graph_model(hold).await;
    let (url, shutdown) = graph_gateway(&model, |_| {}).await;
    let (_, body) = post(
        &format!("{url}/sessions"),
        json!({"message": "Write a page."}),
    )
    .await;
    let id = body["sessionId"].as_str().unwrap().to_string();
    // build is at work (its model call hangs): its stream is open.
    let visit_url = format!("{url}/sessions/{id}/pipelines/graph-1/nodes/build/1/events");
    for _ in 0..500 {
        let at_work = model.requests().iter().any(|r| {
            r.body["messages"]
                .to_string()
                .contains("You are the node \\\"build\\\"")
        });
        if at_work {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    events_until(&visit_url, |e| e["type"] == "run.start").await;
    let (status, _) = post(&format!("{url}/sessions/{id}/stop"), json!({})).await;
    assert_eq!(status, 202);
    let events = events_until(&format!("{url}/sessions/{id}/events"), ended).await;
    assert_eq!(events.last().unwrap()["status"], "stopped");
    // The stop reached the visit: its stream ends, stopped; the finished one stays completed.
    let visit = events_until(&visit_url, |e| e["type"] == "turn.ended").await;
    assert_eq!(visit.last().unwrap()["status"], "stopped", "{visit:?}");
    let draft = events_until(
        &format!("{url}/sessions/{id}/pipelines/graph-1/nodes/draft/1/events"),
        |e| e["type"] == "turn.ended",
    )
    .await;
    assert_eq!(draft.last().unwrap()["status"], "completed", "{draft:?}");
    shutdown.cancel();
}

#[tokio::test]
async fn guard_a_graph_visit_s_stream_only_for_the_session_s_owner_and_its_bound_token() {
    let model = graph_model(Arc::new(AtomicBool::new(false))).await;
    let (url, shutdown) = graph_gateway(&model, |o| o.auth = visitor_auth(|_| {})).await;
    let alice = visitor_token("alice", None, 600);
    let a = call(
        "POST",
        &format!("{url}/sessions"),
        &[("authorization", &bearer(&alice))],
        Some(json!({"message": "Write a page."})),
    )
    .await;
    assert_eq!(a.status, 201, "{}", a.body);
    let id = a.body["sessionId"].as_str().unwrap().to_string();
    let path = format!("{url}/sessions/{id}/pipelines/graph-1/nodes/draft/1/events");
    // Wait until the visit wrote its stream (as its owner).
    let mut seen = false;
    for _ in 0..500 {
        let a = call(
            "GET",
            &format!("{url}/sessions/{id}"),
            &[("authorization", &bearer(&alice))],
            None,
        )
        .await;
        if a.body["status"] == "idle" && a.body["turns"].as_array().is_some_and(|t| !t.is_empty()) {
            seen = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert!(seen, "the turn did not end");
    let open = |token: String| {
        let path = path.clone();
        async move {
            let r = client()
                .get(&path)
                .header("authorization", bearer(&token))
                .send()
                .await
                .unwrap();
            r.status().as_u16()
        }
    };
    assert_eq!(open(alice.clone()).await, 200);
    // Another visitor, a token bound to another session, the operator's reach aside: 404.
    assert_eq!(open(visitor_token("bob", None, 600)).await, 404);
    assert_eq!(open(visitor_token("alice", Some("chat-9"), 600)).await, 404);
    assert_eq!(open(visitor_token("mallory", Some(&id), 600)).await, 404);
    // A token bound to this session (its owner's) reaches its graph's visits.
    assert_eq!(open(visitor_token("alice", Some(&id), 600)).await, 200);
    assert_eq!(open(OPERATOR.to_string()).await, 200);
    shutdown.cancel();
}

#[tokio::test]
async fn guard_a_graph_visit_a_restart_cut_short_resumes_from_its_own_journal() {
    let hold = Arc::new(AtomicBool::new(true));
    let held = hold.clone();
    let model = Arc::new(
        serve_with(move |_, seen| {
            let user = seen.body["messages"].to_string();
            if system_of(seen).contains("You are the Orchestrator") {
                openai_json(
                    &json!({
                        "thought": "Draft, then build.",
                        "entry": "draft",
                        "nodes": [
                            {"id": "draft", "role": "Drafts", "instructions": "Write a draft."},
                            {"id": "build", "role": "Builds", "instructions": "Build the page.", "tools": ["count"]},
                        ],
                        "edges": [{"from": "draft", "to": "build"}],
                    })
                    .to_string(),
                )
            } else if user.contains("You are the node \\\"build\\\"") && tool_results(seen) == 0 {
                openai_tool_call("count", json!({}))
            } else if user.contains("You are the node \\\"build\\\"") && held.load(Ordering::SeqCst) {
                Reply::hang()
            } else if user.contains("You are the node \\\"build\\\"") {
                say(seen, "the page is built")
            } else {
                say(seen, "drafted")
            }
        })
        .await,
    );
    let counted = Arc::new(AtomicU32::new(0));
    let dir = store_dir("graph-journal");
    let open = |model: &common::Server| {
        let mut config = config_of(model);
        config.mode = AgentMode::Orchestrator;
        let count = counted.clone();
        config.tools.insert(
            "count".into(),
            define_tool(
                "Count once.",
                json!({"type": "object"}),
                move |_input, _ctx| {
                    count.fetch_add(1, Ordering::SeqCst);
                    async { Ok(json!({"counted": true})) }
                },
            )
            .read_only(true),
        );
        Gateway::builder(config, GatewayOptions::default())
            .store(Arc::new(FileGatewayStore::new(&dir).unwrap()))
    };
    let build_asks = |model: &common::Server, after_tool: bool| {
        model
            .requests()
            .iter()
            .filter(|r| {
                r.body["messages"]
                    .to_string()
                    .contains("You are the node \\\"build\\\"")
            })
            .filter(|r| (tool_results(r) > 0) == after_tool)
            .count()
    };
    let gateway = open(&model).open().await.unwrap();
    let options = GatewayOptions::default();
    let listener = bind(&options).await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let shutdown = CancellationToken::new();
    tokio::spawn(serve(gateway.clone(), listener, shutdown.clone()));
    let (status, body) = post(
        &format!("{url}/sessions"),
        json!({"message": "Write a page."}),
    )
    .await;
    assert_eq!(status, 201, "{body}");
    let id = body["sessionId"].as_str().unwrap().to_string();
    for _ in 0..400 {
        if build_asks(&model, true) > 0 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert_eq!(build_asks(&model, true), 1);
    assert_eq!(counted.load(Ordering::SeqCst), 1);
    gateway.close();
    gateway.flush().await;
    shutdown.cancel();
    drop(gateway);
    // The same store after a restart.
    hold.store(false, Ordering::SeqCst);
    let gateway = open(&model).open().await.unwrap();
    let listener = bind(&options).await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let shutdown = CancellationToken::new();
    tokio::spawn(serve(gateway.clone(), listener, shutdown.clone()));
    let events = events_until(&format!("{url}/sessions/{id}/events"), ended).await;
    let last = events.last().unwrap();
    assert_eq!(
        (&last["status"], &last["text"]),
        (&json!("completed"), &json!("the page is built")),
        "{last}"
    );
    // build's first reply and its tool's result came from the turn's journal, under the
    // visit's own place: the tool ran once, the model was asked only what came after.
    assert_eq!(counted.load(Ordering::SeqCst), 1);
    assert_eq!(build_asks(&model, false), 1);
    assert_eq!(build_asks(&model, true), 2);
    // The visit that had finished was not run again; the one cut short is one child, whose
    // stream goes on after the restart and ends once.
    let drafts = model
        .requests()
        .iter()
        .filter(|r| {
            r.body["messages"]
                .to_string()
                .contains("You are the node \\\"draft\\\"")
        })
        .count();
    assert_eq!(drafts, 1);
    let visit = events_until(
        &format!("{url}/sessions/{id}/pipelines/graph-1/nodes/build/1/events"),
        |e| e["type"] == "turn.ended",
    )
    .await;
    let kinds = |k: &str| visit.iter().filter(|e| e["type"] == k).count();
    assert_eq!(
        (kinds("turn.started"), kinds("turn.ended")),
        (1, 1),
        "{visit:?}"
    );
    assert_eq!(visit.last().unwrap()["status"], "completed", "{visit:?}");
    assert_eq!(last["runId"], format!("graph-{id}-1"));
    shutdown.cancel();
    let _ = std::fs::remove_dir_all(&dir);
}

/// How the turn whose node read the message is cut short, after the node mailed.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Cut {
    Restart,
    Fails,
}

/// "also mail Bob" is steered into a turn whose node is at work; the turn is cut short once the
/// node was asked for what comes after its mail (steering on) or its look (off). How often Bob was
/// mailed once the session is idle again, and the turns it had, by status.
async fn mailed_and_turns(steer_nodes: bool, cut: Cut) -> (u32, Vec<String>) {
    let dir = store_dir(&format!("steered-{steer_nodes}-{cut:?}"));
    let runs = dir.clone();
    let broken = Arc::new(AtomicBool::new(true));
    let is_broken = broken.clone();
    let model = Arc::new(
        serve_with(move |_, seen| {
            let messages = seen.body["messages"].to_string();
            if system_of(seen).contains("You are the Orchestrator") {
                return openai_json(
                    &json!({
                        "thought": "t",
                        "entry": "work",
                        "nodes": [{"id": "work", "role": "Works", "instructions": "x", "tools": ["look", "mail"]}],
                        "edges": [],
                    })
                    .to_string(),
                );
            }
            if !messages.contains("You are the node") {
                return say(seen, r#"{"mode": "keep", "reason": "fine"}"#);
            }
            let asked = messages.contains("also mail Bob");
            match tool_results(seen) {
                0 if !asked => openai_tool_call("look", json!({})),
                _ if asked && !messages.contains("mailed-him") => openai_tool_call("mail", json!({})),
                _ if is_broken.load(Ordering::SeqCst) => match cut {
                    Cut::Restart => Reply::hang(),
                    // The disk refuses the journal: the run fails at once, inside the visit.
                    Cut::Fails => {
                        is_broken.store(false, Ordering::SeqCst);
                        for file in std::fs::read_dir(runs.join("runs")).unwrap() {
                            let path = file.unwrap().path();
                            if path.to_string_lossy().ends_with(".journal.jsonl") {
                                std::fs::remove_file(&path).unwrap();
                                std::fs::create_dir(&path).unwrap();
                            }
                        }
                        say(seen, "done")
                    }
                },
                _ => say(seen, "done"),
            }
        })
        .await,
    );
    let (looking, go) = (
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    );
    let mails = Arc::new(AtomicU32::new(0));
    let open = || {
        let mut config = config_of(&model);
        config.mode = AgentMode::Orchestrator;
        config.orchestrator = Some(dudko_agent::OrchestratorConfig {
            steer_nodes: Some(steer_nodes),
            ..Default::default()
        });
        config.tool_approval = Some(ToolApprovalConfig {
            mode: dudko_agent::ToolApprovalMode::Autopilot,
            ..Default::default()
        });
        let (looking, go, mails) = (looking.clone(), go.clone(), mails.clone());
        config.tools.insert(
            "look".into(),
            define_tool("Look.", json!({"type": "object"}), move |_, _| {
                let (looking, go) = (looking.clone(), go.clone());
                async move {
                    looking.store(true, Ordering::SeqCst);
                    while !go.load(Ordering::SeqCst) {
                        tokio::time::sleep(Duration::from_millis(5)).await;
                    }
                    Ok(json!("ok"))
                }
            })
            .read_only(true),
        );
        config.tools.insert(
            "mail".into(),
            define_tool("Mail Bob.", json!({"type": "object"}), move |_, _| {
                mails.fetch_add(1, Ordering::SeqCst);
                async { Ok(json!("mailed-him")) }
            }),
        );
        Gateway::builder(config, GatewayOptions::default())
            .store(Arc::new(FileGatewayStore::new(&dir).unwrap()))
    };
    let until = |what: &'static str, ready: Box<dyn Fn() -> bool + Send + Sync>| async move {
        for _ in 0..1000 {
            if ready() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("never: {what}");
    };
    let options = GatewayOptions::default();
    let mut gateway = open().open().await.unwrap();
    let listener = bind(&options).await.unwrap();
    let mut url = format!("http://{}", listener.local_addr().unwrap());
    let mut shutdown = CancellationToken::new();
    tokio::spawn(serve(gateway.clone(), listener, shutdown.clone()));
    let (status, body) = post(&format!("{url}/sessions"), json!({"message": "Look."})).await;
    assert_eq!(status, 201, "{body}");
    let id = body["sessionId"].as_str().unwrap().to_string();
    let l = looking.clone();
    until("the node looks", Box::new(move || l.load(Ordering::SeqCst))).await;
    let (status, body) = post(
        &format!("{url}/sessions/{id}/messages"),
        json!({"text": "also mail Bob", "steer": true}),
    )
    .await;
    assert_eq!(status, 202, "{body}");
    go.store(true, Ordering::SeqCst);
    if cut == Cut::Restart {
        let m = model.clone();
        let after = if steer_nodes { 2 } else { 1 };
        until(
            "the node's next call",
            Box::new(move || {
                m.requests().iter().any(|r| {
                    r.body["messages"].to_string().contains("You are the node")
                        && tool_results(r) == after
                })
            }),
        )
        .await;
        gateway.close();
        gateway.flush().await;
        shutdown.cancel();
        broken.store(false, Ordering::SeqCst);
        gateway = open().open().await.unwrap();
        let listener = bind(&options).await.unwrap();
        url = format!("http://{}", listener.local_addr().unwrap());
        shutdown = CancellationToken::new();
        tokio::spawn(serve(gateway.clone(), listener, shutdown.clone()));
    }
    let mut turns = vec![];
    for _ in 0..1000 {
        let (_, view) = get(&format!("{url}/sessions/{id}")).await;
        turns = view["turns"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|t| t["status"].as_str().unwrap_or_default().to_string())
            .collect();
        if view["status"] == "idle" && turns.len() > 1 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    shutdown.cancel();
    let _ = std::fs::remove_dir_all(&dir);
    (mails.load(Ordering::SeqCst), turns)
}

/// Pinned, not wanted: the gateway takes a message for delivered when the RUN took it, at the end
/// of the graph's wave. One only a node read is kept - the node was told to leave new work to the
/// editor, which has not heard of it - and is a turn of its own when the turn is cut short before
/// that, so what the node did for it is done again. The README's gateway section says so.
#[tokio::test]
async fn with_steer_nodes_a_read_message_runs_again_as_a_turn_after_a_restart_or_a_failed_turn() {
    for (cut, first) in [(Cut::Restart, "completed"), (Cut::Fails, "failed")] {
        for (steer_nodes, mails) in [(true, 2), (false, 1)] {
            let got = mailed_and_turns(steer_nodes, cut).await;
            let turns = vec![first.to_string(), "completed".to_string()];
            assert_eq!(got, (mails, turns), "{cut:?}, steer_nodes: {steer_nodes}");
        }
    }
}

/// Where the turn is cut short.
#[derive(Clone, Copy, PartialEq, Debug)]
enum At {
    /// The process ends while the graph editor is asked about the message.
    Editor,
    /// The process is killed there: the run wrote no closing record.
    Killed,
    /// The run fails there: its journal cannot be written.
    EditorFails,
    /// The process ends in the node after the editor's decision.
    Decided,
    /// The node of the wave waits for a person's approval.
    Parked,
}

fn copy_dir(from: &PathBuf, to: &PathBuf) {
    std::fs::create_dir_all(to).unwrap();
    for file in std::fs::read_dir(from).unwrap() {
        let path = file.unwrap().path();
        let into = to.join(path.file_name().unwrap());
        if path.is_dir() {
            copy_dir(&path, &into);
        } else {
            std::fs::copy(&path, &into).unwrap();
        }
    }
}

/// "also mail Bob" is steered into a turn whose first node is at work, and the turn is cut short
/// (`At`). The turns the session had once it is idle again, their steered messages, how often the
/// editor was told the message, and how many turns were started for it.
async fn steered_turns(at: At) -> (Vec<(String, usize)>, usize, usize) {
    const BOB: &str = "also mail Bob";
    let mut dir = store_dir(&format!("decided-{at:?}"));
    let mut killed = None;
    let runs = dir.clone();
    let broken = Arc::new(AtomicBool::new(true));
    let is_broken = broken.clone();
    let model = Arc::new(
        serve_with(move |_, seen| {
            let messages = seen.body["messages"].to_string();
            let system = system_of(seen);
            if system.contains("You are the Orchestrator") {
                return openai_json(
                    &json!({
                        "thought": "t",
                        "entry": "work",
                        "nodes": [
                            {"id": "work", "role": "Works", "instructions": "x", "tools": ["look", "mail"]},
                            {"id": "ship", "role": "Ships", "instructions": "x"},
                        ],
                        "edges": [{"from": "work", "to": "ship"}],
                    })
                    .to_string(),
                );
            }
            if system.contains("You are the Graph Editor") {
                if matches!(at, At::Editor | At::Killed) && is_broken.load(Ordering::SeqCst) {
                    return Reply::hang();
                }
                if at == At::EditorFails && is_broken.swap(false, Ordering::SeqCst) {
                    for file in std::fs::read_dir(runs.join("runs")).unwrap() {
                        let path = file.unwrap().path();
                        if path.to_string_lossy().ends_with(".journal.jsonl") {
                            std::fs::remove_file(&path).unwrap();
                            std::fs::create_dir(&path).unwrap();
                        }
                    }
                }
                return openai_json(r#"{"mode": "keep", "reason": "fine"}"#);
            }
            if messages.contains("You are the node \\\"work\\\"") {
                return match tool_results(seen) {
                    0 => openai_tool_call("look", json!({})),
                    1 if at == At::Parked => openai_tool_call("mail", json!({})),
                    _ => say(seen, "done"),
                };
            }
            if at == At::Decided
                && messages.contains("You are the node \\\"ship\\\"")
                && is_broken.load(Ordering::SeqCst)
            {
                return Reply::hang();
            }
            say(seen, "done")
        })
        .await,
    );
    let (looking, go) = (
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    );
    let open = |dir: &PathBuf| {
        let mut config = config_of(&model);
        config.mode = AgentMode::Orchestrator;
        config.tool_approval = Some(ToolApprovalConfig {
            mode: dudko_agent::ToolApprovalMode::AskWrites,
            ..Default::default()
        });
        let (looking, go) = (looking.clone(), go.clone());
        config.tools.insert(
            "look".into(),
            define_tool("Look.", json!({"type": "object"}), move |_, _| {
                let (looking, go) = (looking.clone(), go.clone());
                async move {
                    looking.store(true, Ordering::SeqCst);
                    while !go.load(Ordering::SeqCst) {
                        tokio::time::sleep(Duration::from_millis(5)).await;
                    }
                    Ok(json!("ok"))
                }
            })
            .read_only(true),
        );
        config.tools.insert(
            "mail".into(),
            define_tool("Mail.", json!({"type": "object"}), |_, _| async {
                Ok(json!("sent"))
            }),
        );
        Gateway::builder(config, GatewayOptions::default())
            .store(Arc::new(FileGatewayStore::new(dir).unwrap()))
    };
    let until = |what: &'static str, ready: Box<dyn Fn() -> bool + Send + Sync>| async move {
        for _ in 0..1000 {
            if ready() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("never: {what}");
    };
    let options = GatewayOptions::default();
    let mut gateway = open(&dir).open().await.unwrap();
    let listener = bind(&options).await.unwrap();
    let mut url = format!("http://{}", listener.local_addr().unwrap());
    let mut shutdown = CancellationToken::new();
    tokio::spawn(serve(gateway.clone(), listener, shutdown.clone()));
    let (status, body) = post(&format!("{url}/sessions"), json!({"message": "Look."})).await;
    assert_eq!(status, 201, "{body}");
    let id = body["sessionId"].as_str().unwrap().to_string();
    let l = looking.clone();
    until("the node looks", Box::new(move || l.load(Ordering::SeqCst))).await;
    let steered = json!({"text": BOB, "steer": true});
    let (status, body) = post(&format!("{url}/sessions/{id}/messages"), steered).await;
    assert_eq!(status, 202, "{body}");
    go.store(true, Ordering::SeqCst);
    if matches!(at, At::Editor | At::Killed | At::Decided) {
        let m = model.clone();
        until(
            "the call the process ends in",
            Box::new(move || {
                m.requests().iter().any(|r| match at {
                    At::Editor | At::Killed => system_of(r).contains("You are the Graph Editor"),
                    _ => r.body["messages"]
                        .to_string()
                        .contains("You are the node \\\"ship\\\""),
                })
            }),
        )
        .await;
        if at == At::Killed {
            gateway.flush().await;
            let left = store_dir("decided-left");
            copy_dir(&dir, &left);
            killed = Some(std::mem::replace(&mut dir, left));
        }
        gateway.close();
        gateway.flush().await;
        shutdown.cancel();
        broken.store(false, Ordering::SeqCst);
        gateway = open(&dir).open().await.unwrap();
        let listener = bind(&options).await.unwrap();
        url = format!("http://{}", listener.local_addr().unwrap());
        shutdown = CancellationToken::new();
        tokio::spawn(serve(gateway.clone(), listener, shutdown.clone()));
    }
    let mut turns = vec![];
    let mut idle = 0;
    for _ in 0..1000 {
        let (_, view) = get(&format!("{url}/sessions/{id}")).await;
        // The person says yes, whenever it is asked.
        let asked = view["parked"]["requests"].as_array().cloned();
        for request in asked.into_iter().flatten() {
            let item = request["requestId"].as_str().unwrap();
            let yes = format!("{url}/sessions/{id}/answers/{item}");
            post(&yes, json!({"approved": true})).await;
        }
        turns = view["turns"].as_array().cloned().unwrap_or_default();
        // Idle, and nothing starts any more.
        idle = if view["status"] == "idle" && !turns.is_empty() {
            idle + 1
        } else {
            0
        };
        if idle > 20 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert!(idle > 20, "{turns:?}");
    shutdown.cancel();
    for dir in killed.iter().chain([&dir]) {
        let _ = std::fs::remove_dir_all(dir);
    }
    let told = |stage: &str, words: &str| {
        model
            .requests()
            .iter()
            .filter(|r| {
                system_of(r).contains(stage) && r.body["messages"].to_string().contains(words)
            })
            .count()
    };
    let turns = turns
        .iter()
        .map(|t| {
            let steered = match &t["steered"] {
                Value::Array(all) => all.len(),
                n => n.as_u64().unwrap_or(0) as usize,
            };
            (t["status"].as_str().unwrap().to_string(), steered)
        })
        .collect();
    let editor = told(
        "You are the Graph Editor",
        &format!("the person wrote: {BOB}"),
    );
    (turns, editor, told("You are the Orchestrator", BOB))
}

/// Decided first, then delivered: a message the graph editor did not decide about is not the turn's.
/// It is the session's next turn, once - the run that goes on after the restart does not have it
/// too -, and one it decided about never is.
#[tokio::test]
async fn guard_a_steered_message_is_the_next_turn_until_the_graph_editor_decided_about_it() {
    for (at, first, editor) in [
        (At::Editor, "completed", 1),
        (At::Killed, "completed", 1),
        (At::EditorFails, "failed", 1),
        (At::Parked, "completed", 0),
    ] {
        let turns = vec![(first.to_string(), 0), ("completed".to_string(), 0)];
        assert_eq!(steered_turns(at).await, (turns, editor, 1), "{at:?}");
    }
    let turns = vec![("completed".to_string(), 1)];
    assert_eq!(steered_turns(At::Decided).await, (turns, 1, 0));
}

#[tokio::test]
async fn guard_a_graph_s_visit_stream_is_only_one_its_turn_wrote() {
    let model = serve_with(|_, seen| {
        if system_of(seen).contains("You are the Orchestrator")
            && seen.body["messages"].to_string().contains("OTHER")
        {
            // The other session's graph: nodes of other names.
            openai_json(
                &json!({
                    "thought": "Two others.", "entry": "one",
                    "nodes": [
                        {"id": "one", "role": "One", "instructions": "One."},
                        {"id": "two", "role": "Two", "instructions": "Two."},
                    ],
                    "edges": [{"from": "one", "to": "two"}],
                })
                .to_string(),
            )
        } else if system_of(seen).contains("You are the Orchestrator") {
            openai_json(
                &json!({
                    "thought": "Draft, then check.", "entry": "draft",
                    "nodes": [
                        {"id": "draft", "role": "Drafts", "instructions": "Draft."},
                        {"id": "check", "role": "Checks", "instructions": "Check."},
                    ],
                    "edges": [{"from": "draft", "to": "check"}],
                })
                .to_string(),
            )
        } else {
            say(seen, "drafted")
        }
    })
    .await;
    let mut config = config_of(&model);
    config.mode = AgentMode::Orchestrator;
    let options = GatewayOptions::default();
    let listener = bind(&options).await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let gateway = Gateway::new(config, options);
    let shutdown = CancellationToken::new();
    tokio::spawn(serve(gateway.clone(), listener, shutdown.clone()));
    let (_, body) = post(&format!("{url}/sessions"), json!({"message": "Draft it."})).await;
    let id = body["sessionId"].as_str().unwrap().to_string();
    events_until(&format!("{url}/sessions/{id}/events"), ended).await;
    let route = |path: &str| format!("{url}/sessions/{id}/pipelines/{path}/events");
    let (status, _) = get(&route("graph-1/nodes/draft/1")).await;
    assert_eq!(status, 200);
    // Another node, another visit, another turn, the graph itself, a look-alike: none.
    for path in [
        "graph-1/nodes/build/1",
        "graph-1/nodes/check/2",
        "graph-1/nodes/draft/2",
        "graph-2/nodes/draft/1",
        "graph-01/nodes/draft/1",
        "graph-1",
    ] {
        let (status, _) = get(&route(path)).await;
        assert_eq!(status, 404, "{path}");
    }
    // Nor in another session.
    let (_, other) = post(&format!("{url}/sessions"), json!({"message": "OTHER"})).await;
    let other = other["sessionId"].as_str().unwrap();
    let (status, _) = get(&format!(
        "{url}/sessions/{other}/pipelines/graph-1/nodes/draft/1/events"
    ))
    .await;
    assert_eq!(status, 404);
    shutdown.cancel();
}

// ── retries of a failed turn (TURN_MAX_ATTEMPTS) and the idle timeout (SESSION_IDLE_TIMEOUT_MS) ──

/// A gateway whose planner fails the first `fails` calls with `status`, then plans one step the
/// executor answers "hello". (A run asks its planner twice before it fails: `fails` 2 is one
/// failed run.)
async fn flaky(status: u16, fails: u32, change: impl FnOnce(&mut GatewayOptions)) -> Served {
    let planned = Arc::new(AtomicU32::new(0));
    let model = serve_with(move |_, seen| {
        if system_of(seen).contains("You are the PLANNER") {
            if planned.fetch_add(1, Ordering::SeqCst) < fails {
                return Reply::json(status, json!({"error": {"message": "the planner broke"}}));
            }
            say(
                seen,
                r#"{"thought": "", "steps": [{"description": "answer"}]}"#,
            )
        } else {
            say(seen, "hello")
        }
    })
    .await;
    let setup = Setup {
        planning: true,
        ..Setup::default()
    };
    start(
        Arc::new(model),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicU32::new(0)),
        change,
        setup,
    )
    .await
}

/// The runs a turn's stream shows (its attempts).
fn runs_of(events: &[Value]) -> usize {
    events.iter().filter(|e| e["type"] == "run.start").count()
}

fn planner_calls(s: &Served) -> usize {
    s.model
        .requests()
        .iter()
        .filter(|r| system_of(r).contains("You are the PLANNER"))
        .count()
}

#[tokio::test]
async fn a_failed_turn_is_tried_again_under_its_next_run_id_until_it_succeeds() {
    let s = flaky(400, 4, |o| o.max_turn_attempts = 3).await;
    let id = create(&s, "hi").await;
    let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    let last = events.last().unwrap();
    assert_eq!(last["status"], "completed", "{events:?}");
    assert_eq!(last["text"], "hello");
    // Nothing of the failed runs could be resumed (they died in the planner): each attempt is a
    // fresh run under the turn's next run id, its events after the earlier ones in the stream.
    assert_eq!(last["runId"], format!("run-{id}-1-3"));
    let starts: Vec<&Value> = events.iter().filter(|e| e["type"] == "run.start").collect();
    assert_eq!(starts.len(), 3, "{events:?}");
    assert_eq!(
        starts
            .iter()
            .map(|e| e["runId"].clone())
            .collect::<Vec<_>>(),
        vec![
            json!(format!("run-{id}-1")),
            json!(format!("run-{id}-1-2")),
            json!(format!("run-{id}-1-3"))
        ]
    );
    let view = state_when(&s, &id, |v| v["status"] == "idle").await;
    assert_eq!(view["turns"][0]["status"], "completed");
}

#[tokio::test]
async fn guard_a_turn_is_not_tried_again_past_its_attempts() {
    // The default: one attempt.
    let s = flaky(400, 99, |_| {}).await;
    let id = create(&s, "hi").await;
    let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    assert_eq!(events.last().unwrap()["status"], "failed");
    assert_eq!(runs_of(&events), 1);
    // Two attempts: two, then failed.
    let s = flaky(400, 99, |o| o.max_turn_attempts = 2).await;
    let id = create(&s, "hi").await;
    let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    assert_eq!(events.last().unwrap()["status"], "failed");
    assert_eq!(runs_of(&events), 2);
    let calls = planner_calls(&s);
    tokio::time::sleep(Duration::from_millis(1_500)).await;
    assert_eq!(planner_calls(&s), calls, "nothing after the last attempt");
}

#[tokio::test]
async fn guard_refused_credentials_are_never_tried_again() {
    for status in [401, 403] {
        let s = flaky(status, 99, |o| o.max_turn_attempts = 5).await;
        let id = create(&s, "hi").await;
        let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
        assert_eq!(events.last().unwrap()["status"], "failed", "{status}");
        assert_eq!(runs_of(&events), 1, "{status}");
    }
}

#[tokio::test]
async fn guard_a_stop_while_a_failed_turn_waits_to_be_tried_again_ends_it_stopped() {
    let s = flaky(400, 99, |o| o.max_turn_attempts = 5).await;
    let id = create(&s, "hi").await;
    for _ in 0..200 {
        if planner_calls(&s) >= 2 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    // Inside the first second's wait.
    tokio::time::sleep(Duration::from_millis(300)).await;
    let calls = planner_calls(&s);
    let (status, _) = post(&format!("{}/sessions/{id}/stop", s.url), json!({})).await;
    assert_eq!(status, 202);
    let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    assert_eq!(events.last().unwrap()["status"], "stopped");
    assert_eq!(runs_of(&events), 1);
    tokio::time::sleep(Duration::from_millis(1_500)).await;
    assert_eq!(planner_calls(&s), calls, "no attempt after the stop");
}

#[tokio::test]
async fn guard_max_turn_attempts_is_one_to_a_hundred() {
    let model = serve_with(|_, seen| say(seen, "hello")).await;
    for bad in [0, 101] {
        let options = GatewayOptions {
            max_turn_attempts: bad,
            ..GatewayOptions::default()
        };
        let err = Gateway::builder(config_of(&model), options)
            .open()
            .await
            .err()
            .expect("refused");
        assert!(err.to_string().contains("max_turn_attempts"), "{err}");
    }
}

#[tokio::test]
async fn guard_a_session_with_nothing_to_do_ends_after_its_idle_timeout() {
    let s = served(|o| o.idle_timeout_ms = 400).await;
    let id = create(&s, "hi").await;
    state_when(&s, &id, |v| v["status"] == "idle").await;
    // A message within the timeout keeps it.
    tokio::time::sleep(Duration::from_millis(250)).await;
    let (status, _) = post(
        &format!("{}/sessions/{id}/messages", s.url),
        json!({"text": "again"}),
    )
    .await;
    assert_eq!(status, 202);
    state_when(&s, &id, |v| v["turn"] == 2 && v["status"] == "idle").await;
    tokio::time::sleep(Duration::from_millis(250)).await;
    let (status, _) = get(&format!("{}/sessions/{id}", s.url)).await;
    assert_eq!(status, 200, "not yet idle long enough");
    // Then it ends: a message is refused.
    tokio::time::sleep(Duration::from_millis(500)).await;
    let (status, body) = post(
        &format!("{}/sessions/{id}/messages", s.url),
        json!({"text": "late"}),
    )
    .await;
    assert_eq!(status, 409, "{body}");
    assert_eq!(body["error"]["code"], "session_ended", "{body}");
}

#[tokio::test]
async fn guard_a_session_never_ends_idle_while_its_turn_runs() {
    let s = served(|o| o.idle_timeout_ms = 200).await;
    let id = create(&s, "PLEASE-HOLD").await;
    tokio::time::sleep(Duration::from_millis(700)).await;
    let (status, view) = get(&format!("{}/sessions/{id}", s.url)).await;
    assert_eq!(status, 200);
    assert_eq!(view["status"], "running", "{view}");
}

#[tokio::test]
async fn guard_a_turn_that_waits_for_a_person_ends_stopped_when_its_session_runs_idle() {
    let s = served(|o| o.idle_timeout_ms = 300).await;
    let id = create(&s, "WRITE-THE-NOTE").await;
    let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    assert_eq!(events.last().unwrap()["status"], "stopped", "{events:?}");
    assert_eq!(s.notes.load(Ordering::SeqCst), 0);
    let (status, _) = get(&format!("{}/sessions/{id}", s.url)).await;
    assert_eq!(status, 409);
}

#[tokio::test]
async fn without_an_idle_timeout_a_session_stays() {
    let s = served(|_| {}).await;
    let id = create(&s, "hi").await;
    state_when(&s, &id, |v| v["status"] == "idle").await;
    tokio::time::sleep(Duration::from_millis(400)).await;
    let (status, _) = get(&format!("{}/sessions/{id}", s.url)).await;
    assert_eq!(status, 200);
}

// ── runs and conversations in the storage ports (`GatewayBuilder::storage`) ──

const OPERATOR_OWNER: &str = "gateway:operator";

/// A session's conversation in the storage, as `role: content` lines.
async fn stored(storage: &MemoryStorage, owner: &str, session: &str) -> Vec<String> {
    storage
        .read_session(
            &Owner::new(owner).unwrap(),
            &Id::new(session).unwrap(),
            None,
            PageRequest::first(Limit::MAX),
        )
        .await
        .unwrap()
        .items
        .into_iter()
        .map(|i| {
            format!(
                "{}: {}",
                i.json["role"].as_str().unwrap(),
                i.json["content"].as_str().unwrap()
            )
        })
        .collect()
}

/// A run's status and its journal's length in the storage.
async fn stored_run(storage: &MemoryStorage, owner: &str, run: &str) -> (Option<String>, usize) {
    let (owner, run) = (Owner::new(owner).unwrap(), Id::new(run).unwrap());
    let status = storage
        .get_run(&owner, &run)
        .await
        .unwrap()
        .map(|r| r.status);
    let journal = storage
        .read_journal(&owner, &run, None, PageRequest::first(Limit::MAX))
        .await
        .unwrap()
        .items
        .len();
    (status, journal)
}

fn in_storage(store: Option<PathBuf>) -> (Arc<MemoryStorage>, Setup) {
    let storage = Arc::new(MemoryStorage::new());
    let setup = Setup {
        store,
        storage: Some(storage.clone()),
        ..Setup::default()
    };
    (storage, setup)
}

#[tokio::test]
async fn a_gateway_s_runs_journal_and_conversation_are_kept_in_the_storage() {
    let (storage, setup) = in_storage(None);
    let s = served_with(|_| {}, setup).await;
    let (id, item) = waiting_for_approval(&s).await;
    let run = format!("run-{id}-1");
    let (status, journal) = stored_run(&storage, OPERATOR_OWNER, &run).await;
    assert_eq!(status.as_deref(), Some("waiting"));
    assert!(journal > 0);
    let (status, _) = post(
        &format!("{}/sessions/{id}/answers/{item}", s.url),
        json!({"approved": true}),
    )
    .await;
    assert_eq!(status, 202);
    state_when(&s, &id, |v| v["status"] == "idle").await;
    let (status, after) = stored_run(&storage, OPERATOR_OWNER, &run).await;
    assert_eq!(status.as_deref(), Some("complete"));
    assert!(after > journal);
    let said = stored(&storage, OPERATOR_OWNER, &id).await;
    assert_eq!(said.len(), 2, "{said:?}");
    assert_eq!(said[0], "user: WRITE-THE-NOTE");
    assert!(
        said[1].starts_with("assistant: the note is saved"),
        "{said:?}"
    );
}

#[tokio::test]
async fn a_run_parked_before_the_switch_goes_on_after_it_and_the_old_rows_stay() {
    let dir = store_dir("switch");
    let before = Setup {
        store: Some(dir.clone()),
        ..Setup::default()
    };
    let s = served_with(|_| {}, before).await;
    let (id, item) = waiting_for_approval(&s).await;
    s.gateway.flush().await;
    let run = format!("run-{id}-1");
    let runs = dir.join("runs");
    let old = [
        dir.join("memory").join(format!("{id}.json")),
        runs.join(format!("{run}.json")),
        runs.join(format!("{run}.journal.jsonl")),
    ];
    let kept: Vec<String> = old
        .iter()
        .map(|p| std::fs::read_to_string(p).unwrap())
        .collect();

    let (storage, after) = in_storage(Some(dir.clone()));
    let s = restarted(s, after.clone()).await;
    let view = state_when(&s, &id, |v| v["status"] == "parked").await;
    assert_eq!(view["parked"]["requests"][0]["requestId"], item);
    let (status, _) = post(
        &format!("{}/sessions/{id}/answers/{item}", s.url),
        json!({"approved": true}),
    )
    .await;
    assert_eq!(status, 202);
    let events = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    // The journal of the old store answered the calls already made: the note is written once,
    // after its approval.
    assert_eq!(events.last().unwrap()["text"], "the note is saved");
    assert_eq!(s.notes.load(Ordering::SeqCst), 1);
    state_when(&s, &id, |v| v["status"] == "idle").await;

    // The conversation was copied whole with the first message written after the switch.
    let said = stored(&storage, OPERATOR_OWNER, &id).await;
    assert_eq!(said.len(), 2, "{said:?}");
    assert_eq!(said[0], "user: WRITE-THE-NOTE");
    assert!(
        said[1].starts_with("assistant: the note is saved"),
        "{said:?}"
    );
    let (status, _) = stored_run(&storage, OPERATOR_OWNER, &run).await;
    assert_eq!(status.as_deref(), Some("complete"));
    // The old files are as the old gateway left them.
    for (path, was) in old.iter().zip(&kept) {
        assert_eq!(&std::fs::read_to_string(path).unwrap(), was, "{path:?}");
    }
    drop(s);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn guard_a_visitors_rows_are_under_the_visitors_own_owner() {
    let (storage, mut setup) = in_storage(None);
    setup.research = true;
    let s = served_with(|o| o.auth = visitor_auth(|_| {}), setup).await;
    let alice = visitor_token("alice", None, 600);
    let id = visitor_session(&s, &alice, "ASK-RESEARCH").await;
    let auth = bearer(&alice);
    for _ in 0..500 {
        let view = call(
            "GET",
            &format!("{}/sessions/{id}", s.url),
            &[("authorization", &auth)],
            None,
        )
        .await;
        if view.body["status"] == "idle" {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    let said = stored(&storage, "alice", &id).await;
    assert_eq!(said.len(), 2, "{said:?}");
    let (status, _) = stored_run(&storage, "alice", &format!("run-{id}-1")).await;
    assert_eq!(status.as_deref(), Some("complete"));
    // Nothing of hers is anybody else's: not the operator's, not another visitor's.
    for other in [OPERATOR_OWNER, "bob"] {
        assert!(stored(&storage, other, &id).await.is_empty());
        let (status, journal) = stored_run(&storage, other, &format!("run-{id}-1")).await;
        assert_eq!((status, journal), (None, 0));
    }
    // The child's too: its conversation and its run are the session's owner's.
    let dump = storage.dump(None, None).await.unwrap();
    let runs = dump.runs.unwrap_or_default();
    let said = dump.session_messages.unwrap_or_default();
    let journal = dump.run_journal.unwrap_or_default();
    let owners: HashSet<&str> = runs
        .iter()
        .map(|r| r.owner_id.as_str())
        .chain(said.iter().map(|r| r.owner_id.as_str()))
        .chain(journal.iter().map(|r| r.owner_id.as_str()))
        .collect();
    assert_eq!(owners, HashSet::from(["alice"]));
    assert!(
        runs.iter()
            .any(|r| r.run_id.starts_with(&format!("sub-{id}-")))
    );
    assert!(
        said.iter()
            .any(|r| r.session_id.starts_with(&format!("{id}-")))
    );
}

#[tokio::test]
async fn a_conversation_leaves_the_storage_only_with_a_session_that_is_gone() {
    let one_room = |o: &mut GatewayOptions| o.max_sessions = 1;
    // Without a store the one that makes room is gone, and its conversation with it.
    let (storage, setup) = in_storage(None);
    let s = served_with(one_room, setup).await;
    let first = one_turn(&s).await;
    assert_eq!(stored(&storage, OPERATOR_OWNER, &first).await.len(), 2);
    one_turn(&s).await;
    for _ in 0..200 {
        if stored(&storage, OPERATOR_OWNER, &first).await.is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(15)).await;
    }
    assert!(stored(&storage, OPERATOR_OWNER, &first).await.is_empty());
    drop(s);
    // With a store it only leaves memory: kept, by the process that ran it and by one that only
    // read it from the store.
    for restart in [false, true] {
        let dir = store_dir(&format!("kept-{restart}"));
        let _ = std::fs::remove_dir_all(&dir);
        let (storage, setup) = in_storage(Some(dir.clone()));
        let mut s = served_with(one_room, setup.clone()).await;
        let first = one_turn(&s).await;
        if restart {
            s.gateway.shutdown().await;
            drop(s);
            s = served_with(one_room, setup).await;
        }
        let second = one_turn(&s).await;
        s.gateway.shutdown().await;
        for id in [&first, &second] {
            assert_eq!(
                stored(&storage, OPERATOR_OWNER, id).await.len(),
                2,
                "{restart}"
            );
        }
        drop(s);
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[tokio::test]
async fn guard_the_operator_s_owner_is_never_a_possible_visitor_id() {
    let model = common::serve_with(|_, seen| say(seen, "hello")).await;
    let open = |owner: &str, auth: GatewayAuth| {
        let options = GatewayOptions {
            auth,
            ..GatewayOptions::default()
        };
        Gateway::builder(config_of(&model), options)
            .storage(Arc::new(MemoryStorage::new()), Owner::new(owner).unwrap())
            .open()
    };
    let err = open("alice", visitor_auth(|_| {})).await.err().unwrap();
    assert!(err.to_string().contains("visitor id"), "{err}");
    assert!(open(OPERATOR_OWNER, visitor_auth(|_| {})).await.is_ok());
    // Without visitors there is nobody to be mistaken for.
    assert!(open("alice", GatewayAuth::None).await.is_ok());
}

// ── streams and sessions that leave, a store that mends ──

/// Whether the server closes this stream within `wait`.
async fn closes(response: reqwest::Response, wait: Duration) -> bool {
    assert_eq!(response.status().as_u16(), 200);
    let mut stream = response.bytes_stream();
    tokio::time::timeout(wait, async {
        while let Some(Ok(_)) = stream.next().await {}
    })
    .await
    .is_ok()
}

async fn open_stream(url: &str) -> reqwest::Response {
    client().get(url).send().await.unwrap()
}

#[tokio::test]
async fn a_stream_closes_when_its_session_leaves_memory() {
    let s = served(|o| o.max_sessions = 1).await;
    let first = create(&s, "hi").await;
    state_when(&s, &first, |v| v["status"] == "idle").await;
    let stream = open_stream(&format!("{}/sessions/{first}/events", s.url)).await;
    create(&s, "hi").await;
    assert!(closes(stream, Duration::from_secs(5)).await);
}

/// Reads the stream until it has sent `n` keep-alives; false when the server closes it first.
async fn kept_alive(response: reqwest::Response, n: usize) -> bool {
    assert_eq!(response.status().as_u16(), 200);
    let mut stream = response.bytes_stream();
    let mut text = String::new();
    let read = async {
        while let Some(Ok(chunk)) = stream.next().await {
            text.push_str(&String::from_utf8_lossy(&chunk));
            if text.matches(": keep-alive\n\n").count() >= n {
                return true;
            }
        }
        false
    };
    tokio::time::timeout(Duration::from_secs(10), read)
        .await
        .expect("the stream says nothing and does not end")
}

#[tokio::test]
async fn an_ended_session_s_stream_stays_open_and_is_kept_alive() {
    let s = served(|o| o.sse_keep_alive_ms = 50).await;
    let id = create(&s, "hi").await;
    state_when(&s, &id, |v| v["status"] == "idle").await;
    let url = format!("{}/sessions/{id}/events", s.url);
    let open = open_stream(&url).await;
    let end = post(
        &format!("{}/sessions/{id}/stop", s.url),
        json!({"end": true}),
    )
    .await;
    assert_eq!(end.0, 202);
    assert!(kept_alive(open, 5).await);
    // And one opened later: the replay, then the same.
    assert!(kept_alive(open_stream(&url).await, 3).await);
}

#[tokio::test]
async fn guard_one_visitor_holds_only_a_share_of_the_open_streams() {
    let s = served(|o| {
        o.auth = visitor_auth(|_| {});
        o.sse_max_connections = 8;
    })
    .await;
    let mine = format!("Bearer {}", visitor_token("ada", None, 600));
    let theirs = format!("Bearer {}", visitor_token("bob", None, 600));
    let stream_of = |token: String| {
        let url = s.url.clone();
        async move {
            let made = call(
                "POST",
                &format!("{url}/sessions"),
                &[("authorization", &token)],
                Some(json!({})),
            )
            .await;
            assert_eq!(made.status, 201, "{}", made.body);
            let id = made.body["sessionId"].as_str().unwrap().to_string();
            (format!("{url}/sessions/{id}/events"), token)
        }
    };
    let open = |(url, token): (String, String)| async move {
        client()
            .get(url)
            .header("authorization", token)
            .send()
            .await
            .unwrap()
    };
    let ada = stream_of(mine).await;
    let mut held = vec![];
    for _ in 0..4 {
        let stream = open(ada.clone()).await;
        assert_eq!(stream.status(), 200);
        held.push(stream);
    }
    assert_eq!(open(ada.clone()).await.status(), 503);
    // Another visitor still has theirs.
    let bob = stream_of(theirs).await;
    assert_eq!(open(bob).await.status(), 200);
    // A closed one gives the place back.
    held.pop();
    let mut status = 503;
    for _ in 0..200 {
        status = open(ada.clone()).await.status().as_u16();
        if status == 200 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    assert_eq!(status, 200);
}

#[tokio::test]
async fn what_the_store_did_not_take_is_saved_once_it_can_be() {
    let dir = store_dir("mended");
    let _ = std::fs::remove_dir_all(&dir);
    let setup = Setup {
        store: Some(dir.clone()),
        ..Setup::default()
    };
    let s = served_with(|_| {}, setup.clone()).await;
    let sessions = dir.join("sessions");
    std::fs::remove_dir_all(&sessions).unwrap();
    std::fs::write(&sessions, "not a directory").unwrap();
    let id = create(&s, "hi").await;
    state_when(&s, &id, |v| v["status"] == "idle").await;
    s.gateway.flush().await;
    assert_eq!(get(&format!("{}/readyz", s.url)).await.0, 503);
    let said = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    // Mended: what waited is written, and the gateway is ready again.
    std::fs::remove_file(&sessions).unwrap();
    std::fs::create_dir(&sessions).unwrap();
    let mut ready = 503;
    for _ in 0..600 {
        ready = get(&format!("{}/readyz", s.url)).await.0;
        if ready == 200 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    assert_eq!(ready, 200);
    let s = restarted(s, setup).await;
    let again = events_until(&format!("{}/sessions/{id}/events", s.url), ended).await;
    assert_eq!(again, said);
    let (status, view) = get(&format!("{}/sessions/{id}", s.url)).await;
    assert_eq!(
        (status, &view["turns"][0]["status"]),
        (200, &json!("completed"))
    );
    drop(s);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn room_is_made_by_a_session_nobody_streams_first() {
    let s = served(|o| o.max_sessions = 4).await;
    let idle = |v: &Value| v["status"] == "idle";
    let make = || async {
        tokio::time::sleep(Duration::from_millis(5)).await;
        let id = create(&s, "hi").await;
        state_when(&s, &id, idle).await;
        id
    };
    let status = |id: &str| {
        let url = format!("{}/sessions/{id}", s.url);
        async move { get(&url).await.0 }
    };
    let events = |id: &str| format!("{}/sessions/{id}/events", s.url);
    let end = |id: &str| {
        let url = format!("{}/sessions/{id}/stop", s.url);
        async move { assert_eq!(post(&url, json!({"end": true})).await.0, 202) }
    };
    // In the order they were last active: one streamed, one streamed and ended, one nobody
    // streams, one nobody streams and ended.
    let (old, old_ended, plain, plain_ended) =
        (make().await, make().await, make().await, make().await);
    let _old_stream = open_stream(&events(&old)).await;
    let ended_stream = open_stream(&events(&old_ended)).await;
    end(&old_ended).await;
    end(&plain_ended).await;

    let fifth = make().await;
    assert_eq!(status(&plain_ended).await, 404, "unstreamed and ended");
    assert_eq!(status(&plain).await, 200);
    let sixth = make().await;
    assert_eq!(
        status(&plain).await,
        404,
        "then the longest idle unstreamed"
    );
    assert_eq!(status(&old).await, 200);
    assert_eq!(status(&old_ended).await, 409, "ended, and there");
    // With every one streamed: the ended one, and its stream closes.
    let _fifth_stream = open_stream(&events(&fifth)).await;
    let _sixth_stream = open_stream(&events(&sixth)).await;
    make().await;
    assert_eq!(status(&old_ended).await, 404, "streamed and ended");
    assert_eq!(status(&old).await, 200);
    assert!(closes(ended_stream, Duration::from_secs(5)).await);
}

#[tokio::test]
async fn a_session_that_made_room_is_read_back_from_the_store() {
    let dir = store_dir("room");
    let _ = std::fs::remove_dir_all(&dir);
    let setup = Setup {
        store: Some(dir.clone()),
        ..Setup::default()
    };
    let s = served_with(|o| o.max_sessions = 1, setup.clone()).await;
    let idle = |v: &Value| v["status"] == "idle" && v["turn"] == 1;
    let first = create(&s, "hi").await;
    state_when(&s, &first, idle).await;
    let second = create(&s, "hi").await;
    state_when(&s, &second, idle).await;
    // The first one left memory: it is there, and takes a message.
    let (status, view) = get(&format!("{}/sessions/{first}", s.url)).await;
    assert_eq!(
        (status, &view["turns"][0]["status"]),
        (200, &json!("completed"))
    );
    let url = format!("{}/sessions/{first}/messages", s.url);
    assert_eq!(post(&url, json!({"text": "again"})).await.0, 202);
    let again = state_when(&s, &first, |v| v["turn"] == 2 && v["status"] == "idle").await;
    assert_eq!(again["turns"].as_array().unwrap().len(), 2);
    assert_eq!(get(&format!("{}/sessions/{second}", s.url)).await.0, 200);
    // After a restart with less room than the store has sessions: every one is there.
    s.gateway.shutdown().await;
    s.shutdown.cancel();
    let (model, hold, notes) = (s.model.clone(), s.hold.clone(), s.notes.clone());
    drop(s);
    let s = start(model, hold, notes, |o| o.max_sessions = 1, setup).await;
    for id in [&first, &second, &first] {
        assert_eq!(get(&format!("{}/sessions/{id}", s.url)).await.0, 200);
    }
    drop(s);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn guard_a_session_that_left_memory_is_not_made_anew_by_its_token() {
    let dir = store_dir("bound-room");
    let _ = std::fs::remove_dir_all(&dir);
    let setup = Setup {
        store: Some(dir.clone()),
        ..Setup::default()
    };
    let s = served_with(
        |o| {
            o.auth = visitor_auth(|_| {});
            o.max_sessions = 1;
        },
        setup,
    )
    .await;
    let make = |token: String| {
        let url = format!("{}/sessions", s.url);
        async move { call("POST", &url, &[("authorization", &token)], Some(json!({}))).await }
    };
    let bound = format!("Bearer {}", visitor_token("ada", Some("bound-1"), 600));
    assert_eq!(make(bound.clone()).await.status, 201);
    let other = format!("Bearer {}", visitor_token("bob", None, 600));
    assert_eq!(make(other).await.status, 201);
    let again = make(bound).await;
    assert_eq!(
        (again.status, &again.body["error"]["code"]),
        (409, &json!("session_exists"))
    );
    drop(s);
    let _ = std::fs::remove_dir_all(&dir);
}

// ── the order of the limits, a visitor's thinking ──

/// A bucket of `capacity` that does not refill while a test runs.
fn only(capacity: f64) -> Option<RateRule> {
    Some(RateRule {
        capacity,
        refill_per_second: 0.000_001,
    })
}

/// `POST /sessions` as this visitor.
async fn start_as(s: &Served, user: &str, captcha: bool) -> Answered {
    let token = format!("Bearer {}", visitor_token(user, None, 600));
    let mut headers = vec![("authorization", token.as_str())];
    if captcha {
        headers.push(("x-captcha", "ok"));
    }
    call(
        "POST",
        &format!("{}/sessions", s.url),
        &headers,
        Some(json!({})),
    )
    .await
}

#[tokio::test]
async fn guard_a_request_the_admission_refuses_uses_up_nothing_all_visitors_share() {
    let admit: AdmitHook = Arc::new(|a| {
        let verdict = match a.headers.contains_key("x-captcha") {
            true => Ok(()),
            false => Err(AdmitError::Refused(HttpError::new(
                403,
                "captcha_required",
                "solve the captcha first",
            ))),
        };
        async move { verdict }.boxed()
    });
    let s = served_with(
        |o| o.auth = visitor_auth(|v| v.rate.global = only(1.0)),
        Setup {
            admit: Some(admit),
            ..Setup::default()
        },
    )
    .await;
    for _ in 0..3 {
        assert_eq!(start_as(&s, "ada", false).await.status, 403);
    }
    // The one request everybody shares is still there.
    assert_eq!(start_as(&s, "ada", true).await.status, 201);
    assert_eq!(start_as(&s, "bob", true).await.status, 429);
}

#[tokio::test]
async fn guard_the_caller_s_buckets_come_before_the_admission_the_shared_ones_after() {
    let (asked, counted) = (Arc::new(AtomicU32::new(0)), Arc::new(AtomicU32::new(0)));
    let (a, c) = (asked.clone(), counted.clone());
    let admit: AdmitGiveBackHook = Arc::new(move |_| {
        a.fetch_add(1, Ordering::SeqCst);
        c.fetch_add(1, Ordering::SeqCst);
        let c = c.clone();
        let back: AdmissionGiveBack = async move {
            c.fetch_sub(1, Ordering::SeqCst);
        }
        .boxed();
        async move { Ok(Some(back)) }.boxed()
    });
    let s = served_with(
        |o| {
            o.auth = visitor_auth(|v| {
                v.rate.per_user = only(1.0);
                v.rate.global = only(2.0);
            })
        },
        Setup {
            admit_counting: Some(admit),
            ..Setup::default()
        },
    )
    .await;
    let now = || (asked.load(Ordering::SeqCst), counted.load(Ordering::SeqCst));
    assert_eq!(start_as(&s, "ada", false).await.status, 201);
    // Refused by the caller's own bucket: the admission is not asked.
    assert_eq!(start_as(&s, "ada", false).await.status, 429);
    assert_eq!(now(), (1, 1));
    assert_eq!(start_as(&s, "bob", false).await.status, 201);
    // Admitted, then refused by the bucket all share: what was counted is given back.
    assert_eq!(start_as(&s, "eve", false).await.status, 429);
    assert_eq!(now(), (3, 2));
}

#[tokio::test]
async fn guard_a_visitor_s_thinking_is_ignored_unless_the_operator_allows_it() {
    for allowed in [false, true] {
        let s = served(|o| o.auth = visitor_auth(|v| v.allow_thinking = allowed)).await;
        let visitor = format!("Bearer {}", visitor_token("ada", None, 600));
        let operator = format!("Bearer {OPERATOR}");
        let write = |token: &str, url: String, body: Value| {
            let token = token.to_string();
            async move { call("POST", &url, &[("authorization", &token)], Some(body)).await }
        };
        // What the model was asked with, once it was asked `n` times.
        let effort = |n: usize| {
            let model = s.model.clone();
            async move {
                for _ in 0..400 {
                    if let Some(seen) = model.requests().get(n - 1) {
                        return seen.body["reasoning_effort"].clone();
                    }
                    tokio::time::sleep(Duration::from_millis(15)).await;
                }
                panic!("the model was not asked {n} times")
            }
        };
        let visitors = |level: &str| match allowed {
            true => json!(level),
            false => Value::Null,
        };
        let body = json!({"message": "hi", "thinking": "high"});
        let made = write(&visitor, format!("{}/sessions", s.url), body).await;
        assert_eq!(made.status, 201, "{}", made.body);
        assert_eq!(effort(1).await, visitors("high"));
        let id = made.body["sessionId"].as_str().unwrap();
        let messages = format!("{}/sessions/{id}/messages", s.url);
        let body = json!({"text": "again", "thinking": "low"});
        assert_eq!(write(&visitor, messages.clone(), body).await.status, 202);
        assert_eq!(effort(2).await, visitors("low"));
        // Ignored is ignored: a level there is none of is not a visitor's error either.
        let body = json!({"text": "more", "thinking": "enormous"});
        let status = write(&visitor, messages.clone(), body).await.status;
        assert_eq!(status, if allowed { 400 } else { 202 });
        let asked = if allowed { 2 } else { 3 };
        if !allowed {
            assert_eq!(effort(3).await, Value::Null);
        }
        let body = json!({"text": "me", "thinking": "medium"});
        assert_eq!(write(&operator, messages, body).await.status, 202);
        assert_eq!(effort(asked + 1).await, json!("medium"));
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn guard_a_process_that_ends_after_a_delivery_loses_no_steered_message() {
    steered_support::never_lost(4, |how| {
        let dir = store_dir(&format!("never-lost-{how}"));
        Arc::new(move |config| {
            let dir = dir.clone();
            async move {
                let gateway = Gateway::builder(config, GatewayOptions::default())
                    .store(Arc::new(FileGatewayStore::new(&dir).unwrap()))
                    .open()
                    .await
                    .unwrap();
                let url = steered_support::served(&gateway).await;
                (gateway, url)
            }
            .boxed()
        })
    })
    .await;
}

/// Delivered in a round of a step the run failed in: the record is the step as it began, so the
/// message is not the failed turn's - it is the next turn. Nor is it the next attempt's, which goes
/// on from that record.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn guard_a_message_delivered_in_a_step_that_failed_is_the_next_turn() {
    failed_step(1, "failed").await;
    failed_step(2, "completed").await;
}

async fn failed_step(attempts: u32, first_turn: &str) {
    const BOB: &str = "also mail Bob";
    let dir = store_dir(&format!("failed-step-{attempts}"));
    let (runs, broken) = (dir.join("runs"), AtomicBool::new(false));
    let (asked, sent) = (
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    );
    let (first, steered) = (asked.clone(), sent.clone());
    let model = serve_with(move |_, seen| {
        if !first.swap(true, Ordering::SeqCst) {
            tokio::task::block_in_place(|| {
                while !steered.load(Ordering::SeqCst) {
                    std::thread::sleep(Duration::from_millis(5));
                }
            });
            return openai_tool_call("look", json!({}));
        }
        // The round that has the message: the run's journal cannot be written any more.
        if seen.body["messages"].to_string().contains(BOB) && !broken.swap(true, Ordering::SeqCst) {
            for file in std::fs::read_dir(&runs).unwrap() {
                let path = file.unwrap().path();
                if path.to_string_lossy().ends_with(".journal.jsonl") {
                    let aside = path.with_extension("aside");
                    std::fs::rename(&path, &aside).unwrap();
                    std::fs::create_dir(&path).unwrap();
                    // It can be again before the next attempt (a second later).
                    std::thread::spawn(move || {
                        std::thread::sleep(Duration::from_millis(400));
                        // (The test with one attempt may be over.)
                        let _ = std::fs::remove_dir(&path);
                        let _ = std::fs::rename(&aside, &path);
                    });
                }
            }
        }
        say(seen, "done")
    })
    .await;
    let mut config = config_of(&model);
    config.tools.insert(
        "look".into(),
        define_tool("Look.", json!({"type": "object"}), |_, _| async {
            Ok(json!("ok"))
        })
        .read_only(true),
    );
    let options = GatewayOptions {
        max_turn_attempts: attempts,
        ..Default::default()
    };
    let gateway = Gateway::builder(config, options)
        .store(Arc::new(FileGatewayStore::new(&dir).unwrap()))
        .open()
        .await
        .unwrap();
    let url = steered_support::served(&gateway).await;
    let (_, body) = post(&format!("{url}/sessions"), json!({"message": "Look."})).await;
    let id = body["sessionId"].as_str().unwrap().to_string();
    while !asked.load(Ordering::SeqCst) {
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    let message = json!({"text": BOB, "steer": true});
    let (status, _) = post(&format!("{url}/sessions/{id}/messages"), message).await;
    assert_eq!(status, 202);
    sent.store(true, Ordering::SeqCst);
    let mut view = Value::Null;
    for _ in 0..1000 {
        view = get(&format!("{url}/sessions/{id}")).await.1;
        if view["status"] == "idle" && view["turns"].as_array().is_some_and(|t| t.len() == 2) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    let of = |i: usize| {
        (
            view["turns"][i]["status"].clone(),
            view["turns"][i]["steered"].clone(),
        )
    };
    assert_eq!(of(0), (json!(first_turn), Value::Null), "{view}");
    assert_eq!(of(1), (json!("completed"), Value::Null), "{view}");
    gateway.close();
    let _ = std::fs::remove_dir_all(&dir);
}
