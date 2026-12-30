//! The gateway on a store several processes share (the `gateway-postgres` feature), against a
//! REAL Postgres (`pg_support`): two gateways on one database - in this process, each with its
//! own connection and holder, and as two `gateway` processes, one of them killed. Every
//! `guard_*` test has a mutation check.
#![cfg(feature = "gateway-postgres")]

mod common;
mod pg_support;
mod steered_support;

use common::{Reply, Seen, openai_json, openai_text, serve_with};
use dudko_agent::gateway::postgres::{
    COMMAND_MAX_BYTES, COMMANDS_PER_SESSION, PostgresGatewayStore,
};
use dudko_agent::gateway::{
    Gateway, GatewayAuth, GatewayOptions, GatewayStore, RateDecision, RateRule, SharedGatewayStore,
    StoredRow, TakenSession, VisitorAuth, VisitorClaims, bind, serve, sign_visitor_token,
};
use dudko_agent::{
    AgentConfig, Planning, ProviderModelSpec, RunLeaseOptions, StoredMessage, Synthesize,
    ToolApprovalConfig, ToolMode, ToolPermission, define_tool,
};
use futures::{FutureExt, StreamExt};
use serde_json::{Value, json};
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

fn say(seen: &Seen, text: &str) -> Reply {
    if seen.body["stream"] == json!(true) {
        openai_text(text)
    } else {
        openai_json(text)
    }
}

/// The model: PLEASE-HOLD never answers; HOLD-ONCE never answers the first time it is asked
/// and answers "after all" after that; anything else is "hello".
async fn model() -> Arc<common::Server> {
    let once = Arc::new(AtomicU32::new(0));
    Arc::new(
        serve_with(move |_, seen| {
            let text = seen.body["messages"].to_string();
            if text.contains("PLEASE-HOLD") {
                Reply::hang()
            } else if text.contains("HOLD-ONCE") {
                if once.fetch_add(1, Ordering::SeqCst) == 0 {
                    Reply::hang()
                } else {
                    say(seen, "after all")
                }
            } else {
                say(seen, "hello")
            }
        })
        .await,
    )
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

struct Node {
    url: String,
    gateway: Gateway,
    shutdown: CancellationToken,
}

impl Drop for Node {
    fn drop(&mut self) {
        self.gateway.close();
        self.shutdown.cancel();
    }
}

/// A gateway on the shared database `db`, with its own connection (its own holder).
async fn node(
    db: &str,
    model: &common::Server,
    ttl_ms: u64,
    change: impl FnOnce(&mut GatewayOptions),
) -> Node {
    node_on(db, config_of(model), ttl_ms, change).await
}

/// `node` with an agent of its own.
async fn node_on(
    db: &str,
    config: AgentConfig,
    ttl_ms: u64,
    change: impl FnOnce(&mut GatewayOptions),
) -> Node {
    let store = Arc::new(
        PostgresGatewayStore::connect_with(db, ttl_ms)
            .await
            .unwrap(),
    );
    let mut options = GatewayOptions::default();
    change(&mut options);
    let listener = bind(&options).await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let gateway = Gateway::builder(config, options)
        .rate_limiter(store.rate_limiter())
        .shared_store(store)
        .open()
        .await
        .unwrap();
    let shutdown = CancellationToken::new();
    tokio::spawn(serve(gateway.clone(), listener, shutdown.clone()));
    Node {
        url,
        gateway,
        shutdown,
    }
}

fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .unwrap()
}

async fn call(method: &str, url: &str, token: Option<&str>, body: Option<Value>) -> (u16, Value) {
    let mut r = client().request(method.parse().unwrap(), url);
    if let Some(token) = token {
        r = r.header("authorization", format!("Bearer {token}"));
    }
    if let Some(body) = body {
        r = r.json(&body);
    }
    let r = r.send().await.unwrap();
    let status = r.status().as_u16();
    (status, r.json().await.unwrap_or(Value::Null))
}

async fn post(url: &str, body: Value) -> (u16, Value) {
    call("POST", url, None, Some(body)).await
}

async fn get(url: &str) -> (u16, Value) {
    call("GET", url, None, None).await
}

async fn create(url: &str, message: &str) -> String {
    let (status, body) = post(&format!("{url}/sessions"), json!({"message": message})).await;
    assert_eq!(status, 201, "{body}");
    body["sessionId"].as_str().unwrap().to_string()
}

async fn state_when(url: &str, id: &str, ready: impl Fn(&Value) -> bool) -> Value {
    let mut last = Value::Null;
    for _ in 0..600 {
        let (_, view) = get(&format!("{url}/sessions/{id}")).await;
        if ready(&view) {
            return view;
        }
        last = view;
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    panic!("the session never got there: {last}")
}

/// A stream's events, read until `done` says so.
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

fn asked(model: &common::Server, marker: &str) -> usize {
    model
        .requests()
        .iter()
        .filter(|r| r.body["messages"].to_string().contains(marker))
        .count()
}

macro_rules! database {
    () => {
        match pg_support::database().await {
            Some(db) => db,
            None => return,
        }
    };
}

// ── across gateways ──────────────────────────────────────────────────────

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_turn_started_on_one_gateway_is_seen_streamed_and_stopped_from_another() {
    let db = database!();
    let model = model().await;
    let a = node(&db, &model, 5_000, |_| {}).await;
    let b = node(&db, &model, 5_000, |_| {}).await;
    let id = create(&a.url, "HOLD-ONCE").await;
    // B holds nothing of it, and still answers for it: the state, the stream.
    state_when(&b.url, &id, |v| v["status"] == "running").await;
    let stream = {
        let url = format!("{}/sessions/{id}/events", b.url);
        tokio::spawn(async move { events_until(&url, ended).await })
    };
    tokio::time::sleep(Duration::from_millis(300)).await;
    let (status, body) = post(&format!("{}/sessions/{id}/stop", b.url), json!({})).await;
    assert_eq!(status, 202, "{body}");
    let events = stream.await.unwrap();
    assert_eq!(events[0]["type"], "turn.started");
    assert_eq!(events.last().unwrap()["type"], "turn.ended");
    let view = state_when(&a.url, &id, |v| v["status"] == "idle").await;
    assert_eq!(view["turns"][0]["status"], "stopped");
    // A message sent to B runs where the session is held - once.
    let (status, body) = post(
        &format!("{}/sessions/{id}/messages", b.url),
        json!({"text": "SECOND-TURN"}),
    )
    .await;
    assert_eq!(status, 202, "{body}");
    assert!(body["messageId"].is_string(), "{body}");
    let view = state_when(&b.url, &id, |v| {
        v["status"] == "idle" && v["turns"].as_array().is_some_and(|t| t.len() == 2)
    })
    .await;
    assert_eq!(view["turns"][1]["status"], "completed", "{view}");
    assert_eq!(asked(&model, "SECOND-TURN"), 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn guard_a_turn_runs_on_exactly_one_gateway() {
    let db = database!();
    let model = model().await;
    let a = node(&db, &model, 5_000, |_| {}).await;
    let b = node(&db, &model, 5_000, |_| {}).await;
    let c = node(&db, &model, 5_000, |_| {}).await;
    let id = create(&a.url, "hi").await;
    state_when(&a.url, &id, |v| v["status"] == "idle").await;
    // The same session written through every gateway at once: each message one turn, each
    // turn asked of the model once.
    let mut sends = vec![];
    for (i, n) in [&a, &b, &c, &b, &c, &a].iter().enumerate() {
        let url = format!("{}/sessions/{id}/messages", n.url);
        sends.push(tokio::spawn(async move {
            post(&url, json!({"text": format!("ONLY-ONCE-{i}")})).await
        }));
    }
    for send in sends {
        let (status, body) = send.await.unwrap();
        assert_eq!(status, 202, "{body}");
    }
    // Messages that wait while a turn runs go into the next turn together.
    let view = state_when(&c.url, &id, |v| {
        v["status"] == "idle"
            && (0..6).all(|i| v["history"].to_string().contains(&format!("ONLY-ONCE-{i}")))
    })
    .await;
    let turns = view["turns"].as_array().unwrap().len();
    // Each turn asked the model once: a request per turn, each message the GOAL of one.
    let newest: Vec<String> = model
        .requests()
        .iter()
        .filter_map(|r| {
            r.body["messages"]
                .as_array()?
                .iter()
                .rev()
                .find(|m| m["role"] == "user")
                .and_then(|m| m["content"].as_str())
                .map(|t| {
                    // The GOAL only: the conversation so far follows it.
                    let goal = t.split("CONVERSATION SO FAR").next().unwrap_or(t);
                    goal.split("There is no separate plan")
                        .next()
                        .unwrap_or(goal)
                        .to_string()
                })
        })
        .collect();
    assert_eq!(newest.len(), turns, "{newest:?}");
    for i in 0..6 {
        let marker = format!("ONLY-ONCE-{i}");
        assert_eq!(
            newest.iter().filter(|t| t.contains(&marker)).count(),
            1,
            "{marker}: {newest:?}"
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_session_a_gateway_let_go_of_is_taken_by_the_next_write() {
    let db = database!();
    let model = model().await;
    let a = node(&db, &model, 5_000, |_| {}).await;
    let b = node(&db, &model, 5_000, |_| {}).await;
    let id = create(&a.url, "hi").await;
    state_when(&a.url, &id, |v| v["status"] == "idle").await;
    a.gateway.shutdown().await;
    let (status, body) = post(
        &format!("{}/sessions/{id}/messages", b.url),
        json!({"text": "AFTER-A"}),
    )
    .await;
    assert_eq!(status, 202, "{body}");
    let view = state_when(&b.url, &id, |v| {
        v["status"] == "idle" && v["turns"].as_array().is_some_and(|t| t.len() == 2)
    })
    .await;
    assert_eq!(view["turns"][1]["status"], "completed");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn guard_an_orchestrated_turn_s_graph_goes_on_in_the_next_holder_without_its_finished_visits()
{
    let db = database!();
    let build_asked = Arc::new(AtomicU32::new(0));
    let asked_build = build_asked.clone();
    let model = Arc::new(
        serve_with(move |_, seen| {
            let user = seen.body["messages"].to_string();
            let system = seen.body["messages"][0]["content"].to_string();
            if system.contains("You are the Orchestrator") {
                openai_json(
                    &json!({
                        "thought": "Draft, then build.",
                        "entry": "draft",
                        "nodes": [
                            {"id": "draft", "role": "Drafts", "instructions": "Write a draft."},
                            {"id": "build", "role": "Builds", "instructions": "Build the page."},
                        ],
                        "edges": [{"from": "draft", "to": "build"}],
                    })
                    .to_string(),
                )
            } else if user.contains("You are the node \\\"build\\\"") {
                // The first holder's visit never answers; the next holder's does.
                if asked_build.fetch_add(1, Ordering::SeqCst) == 0 {
                    Reply::hang()
                } else {
                    say(seen, "the page is built")
                }
            } else {
                say(seen, "drafted")
            }
        })
        .await,
    );
    let orchestrated = || {
        let mut config = config_of(&model);
        config.mode = dudko_agent::AgentMode::Orchestrator;
        config
    };
    let a = node_on(&db, orchestrated(), 2_000, |_| {}).await;
    let b = node_on(&db, orchestrated(), 2_000, |_| {}).await;
    let id = create(&a.url, "Write a page.").await;
    for _ in 0..400 {
        if build_asked.load(Ordering::SeqCst) > 0 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    assert_eq!(build_asked.load(Ordering::SeqCst), 1);
    // A lets the session go with its graph at work; B takes it and the graph goes on.
    a.gateway.shutdown().await;
    let view = state_when(&b.url, &id, |v| {
        v["status"] == "idle" && v["turns"].as_array().is_some_and(|t| !t.is_empty())
    })
    .await;
    assert_eq!(view["turns"][0]["status"], "completed", "{view}");
    let events = events_until(&format!("{}/sessions/{id}/events", b.url), ended).await;
    let last = events.last().unwrap();
    assert_eq!(
        (&last["text"], &last["runId"]),
        (&json!("the page is built"), &json!(format!("graph-{id}-1"))),
        "{last}"
    );
    // The visit that had finished was answered from the record, not run again: one run on
    // its stream, its model asked once.
    assert_eq!(asked(&model, "You are the node \\\"draft\\\""), 1);
    let draft = events_until(
        &format!(
            "{}/sessions/{id}/pipelines/graph-1/nodes/draft/1/events",
            b.url
        ),
        ended,
    )
    .await;
    let runs = draft.iter().filter(|e| e["type"] == "run.start").count();
    assert_eq!(runs, 1, "{draft:?}");
    assert_eq!(build_asked.load(Ordering::SeqCst), 2);
    // The visit cut short is one child: one start, one end, on the next holder's stream.
    let visit = events_until(
        &format!(
            "{}/sessions/{id}/pipelines/graph-1/nodes/build/1/events",
            b.url
        ),
        ended,
    )
    .await;
    let kinds = |k: &str| visit.iter().filter(|e| e["type"] == k).count();
    assert_eq!(
        (kinds("turn.started"), kinds("turn.ended")),
        (1, 1),
        "{visit:?}"
    );
    assert_eq!(visit.last().unwrap()["status"], "completed", "{visit:?}");
}

// ── two processes, one killed ────────────────────────────────────────────

struct Process(std::process::Child, String);

impl Drop for Process {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn free_port() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

#[allow(clippy::zombie_processes)] // `Process`'s `Drop` waits for it.
async fn process(db: &str, model: &common::Server, ttl_ms: u64) -> Process {
    let port = free_port();
    let child = std::process::Command::new(env!("CARGO_BIN_EXE_gateway"))
        .args(["--model", &format!("{}/v1", model.url)])
        .args(["--port", &port.to_string()])
        .args(["--lease-ttl-ms", &ttl_ms.to_string()])
        .env("GATEWAY_POSTGRES_URL", db)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .unwrap();
    let url = format!("http://127.0.0.1:{port}");
    for _ in 0..400 {
        if let Ok(r) = client().get(format!("{url}/readyz")).send().await
            && r.status().is_success()
        {
            return Process(child, url);
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    panic!("the gateway process did not start")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_killed_gateway_s_turn_goes_on_in_another_process_once_its_leases_run_out() {
    let db = database!();
    let model = model().await;
    let mut a = process(&db, &model, 2_000).await;
    let b = process(&db, &model, 2_000).await;
    let id = create(&a.1, "HOLD-ONCE").await;
    state_when(&b.1, &id, |v| v["status"] == "running").await;
    for _ in 0..400 {
        if asked(&model, "HOLD-ONCE") > 0 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    assert_eq!(asked(&model, "HOLD-ONCE"), 1);
    // While A lives, B does not run the turn: the model is asked once.
    tokio::time::sleep(Duration::from_millis(3_000)).await;
    assert_eq!(asked(&model, "HOLD-ONCE"), 1, "a turn ran twice");
    // A dies without a word; once its leases run out B takes the session and its run.
    a.0.kill().unwrap();
    a.0.wait().unwrap();
    let view = state_when(&b.1, &id, |v| v["status"] == "idle").await;
    assert_eq!(view["turns"][0]["status"], "completed", "{view}");
    assert_eq!(asked(&model, "HOLD-ONCE"), 2);
    let events = events_until(&format!("{}/sessions/{id}/events", b.1), ended).await;
    assert!(
        events.iter().any(|e| e.to_string().contains("after all")),
        "{events:?}"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn guard_a_session_taken_over_after_a_delivery_loses_no_steered_message() {
    let db = database!();
    // One after another: the gateways of one database take each other's sessions.
    steered_support::never_lost(1, |_| {
        let db = db.clone();
        Arc::new(move |config| {
            let db = db.clone();
            async move {
                let store = PostgresGatewayStore::connect_with(&db, 1_000)
                    .await
                    .unwrap();
                let gateway = Gateway::builder(config, GatewayOptions::default())
                    .shared_store(Arc::new(store))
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

// ── visitors across gateways ─────────────────────────────────────────────

const SECRET: &str = "a-visitor-secret-of-at-least-32-chars!!";

fn visitor_token(user: &str, session: Option<&str>) -> String {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs();
    sign_visitor_token(
        SECRET,
        &VisitorClaims {
            user_id: user.into(),
            session_id: session.map(str::to_string),
            expires_at: now + 600,
        },
    )
    .unwrap()
}

fn visitors(options: &mut GatewayOptions) {
    options.auth = GatewayAuth::Visitor(Box::new(VisitorAuth {
        secret: SECRET.into(),
        operator_tokens: vec!["the-operator-token-0123456789".into()],
        ..VisitorAuth::default()
    }));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn guard_a_session_is_only_its_owner_s_on_every_gateway() {
    let db = database!();
    let model = model().await;
    let a = node(&db, &model, 5_000, visitors).await;
    let b = node(&db, &model, 5_000, visitors).await;
    let owner = visitor_token("alice", None);
    let other = visitor_token("mallory", None);
    let (status, body) = call(
        "POST",
        &format!("{}/sessions", a.url),
        Some(&owner),
        Some(json!({"message": "hi"})),
    )
    .await;
    assert_eq!(status, 201, "{body}");
    let id = body["sessionId"].as_str().unwrap().to_string();
    let (status, _) = call(
        "GET",
        &format!("{}/sessions/{id}", b.url),
        Some(&owner),
        None,
    )
    .await;
    assert_eq!(status, 200);
    for (method, path, body) in [
        ("GET", format!("/sessions/{id}"), None),
        ("GET", format!("/sessions/{id}/events"), None),
        ("GET", format!("/sessions/{id}/subagents"), None),
        ("GET", format!("/sessions/{id}/pipelines"), None),
        (
            "POST",
            format!("/sessions/{id}/messages"),
            Some(json!({"text": "MALLORY-WAS-HERE"})),
        ),
        ("POST", format!("/sessions/{id}/stop"), Some(json!({}))),
    ] {
        let (status, answer) = call(method, &format!("{}{path}", b.url), Some(&other), body).await;
        assert_eq!(status, 404, "{method} {path}: {answer}");
    }
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(asked(&model, "MALLORY-WAS-HERE"), 0);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn guard_a_bound_token_reaches_only_its_session_on_every_gateway() {
    let db = database!();
    let model = model().await;
    let a = node(&db, &model, 5_000, visitors).await;
    let b = node(&db, &model, 5_000, visitors).await;
    let owner = visitor_token("alice", None);
    let mut ids = vec![];
    for _ in 0..2 {
        let (status, body) = call(
            "POST",
            &format!("{}/sessions", a.url),
            Some(&owner),
            Some(json!({"message": "hi"})),
        )
        .await;
        assert_eq!(status, 201, "{body}");
        ids.push(body["sessionId"].as_str().unwrap().to_string());
    }
    let bound = visitor_token("alice", Some(&ids[0]));
    let (status, _) = call(
        "GET",
        &format!("{}/sessions/{}", b.url, ids[0]),
        Some(&bound),
        None,
    )
    .await;
    assert_eq!(status, 200);
    let (status, _) = call(
        "GET",
        &format!("{}/sessions/{}", b.url, ids[1]),
        Some(&bound),
        None,
    )
    .await;
    assert_eq!(status, 404);
}

/// A model that writes a note (asked, see [`noting`]) and then says so.
async fn note_model() -> Arc<common::Server> {
    Arc::new(
        serve_with(|_, seen| {
            let answered = seen.body["messages"]
                .as_array()
                .is_some_and(|m| m.iter().any(|m| m["role"] == "tool"));
            if answered {
                say(seen, "the note is saved")
            } else {
                common::openai_tool_call("write_note", json!({"text": "buy milk"}))
            }
        })
        .await,
    )
}

/// `config_of` with `write_note`, asked every time, counted in `notes`.
fn noting(model: &common::Server, notes: &Arc<AtomicU32>) -> AgentConfig {
    let mut config = config_of(model);
    let count = notes.clone();
    config.tools.insert(
        "write_note".into(),
        define_tool(
            "Write a note.",
            json!({"type": "object"}),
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
    config
}

/// A session parked on `a`'s approval, which `a` then lets go of; returns its id and the item.
async fn parked_and_let_go(a: &Node) -> (String, String) {
    let id = create(&a.url, "write it").await;
    let view = state_when(&a.url, &id, |v| v["status"] == "parked").await;
    let item = view["parked"]["requests"][0]["requestId"]
        .as_str()
        .unwrap()
        .to_string();
    a.gateway.shutdown().await;
    (id, item)
}

// One thread: what the take-over spawns runs only after the write that brought the session here
// has been applied, which is the order that once ran a turn twice.
#[tokio::test]
async fn guard_an_answer_to_a_session_taken_over_resumes_its_turn_once() {
    let db = database!();
    let model = note_model().await;
    let notes = Arc::new(AtomicU32::new(0));
    let a = node_on(&db, noting(&model, &notes), 5_000, |_| {}).await;
    let b = node_on(&db, noting(&model, &notes), 5_000, |_| {}).await;
    let (id, item) = parked_and_let_go(&a).await;
    let (status, body) = post(
        &format!("{}/sessions/{id}/answers/{item}", b.url),
        json!({"approved": true}),
    )
    .await;
    assert_eq!(status, 202, "{body}");
    state_when(&b.url, &id, |v| v["status"] == "idle").await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(notes.load(Ordering::SeqCst), 1);
    // The turn that parked, and its one resume.
    assert_eq!(model.requests().len(), 2);
}

#[tokio::test]
async fn guard_a_message_to_a_session_taken_over_starts_its_turn_once() {
    let db = database!();
    let model = model().await;
    let a = node(&db, &model, 5_000, |_| {}).await;
    let b = node(&db, &model, 5_000, |_| {}).await;
    let id = create(&a.url, "hi").await;
    state_when(&a.url, &id, |v| v["status"] == "idle").await;
    a.gateway.shutdown().await;
    let (status, body) = post(
        &format!("{}/sessions/{id}/messages", b.url),
        json!({"text": "AFTER-A"}),
    )
    .await;
    assert_eq!(status, 202, "{body}");
    state_when(&b.url, &id, |v| {
        v["status"] == "idle" && v["turns"].as_array().is_some_and(|t| t.len() == 2)
    })
    .await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(asked(&model, "AFTER-A"), 1);
}

// ── the store itself ─────────────────────────────────────────────────────

async fn store(db: &str, ttl_ms: u64) -> PostgresGatewayStore {
    PostgresGatewayStore::connect_with(db, ttl_ms)
        .await
        .unwrap()
}

fn row(n: u32, text: &str) -> StoredRow {
    StoredRow {
        stream: None,
        cursor: (1, 0, n),
        event: json!({"type": "note", "text": text}).to_string(),
    }
}

#[tokio::test]
async fn guard_a_session_is_held_by_one_process_at_a_time() {
    let db = database!();
    let (a, b) = (store(&db, 60_000).await, store(&db, 60_000).await);
    assert!(a.create_session("s1", None, &json!({})).await.unwrap());
    assert!(!b.create_session("s1", None, &json!({})).await.unwrap());
    assert!(a.holds("s1"));
    assert!(matches!(
        b.take_session("s1").await.unwrap(),
        TakenSession::Held
    ));
    assert!(!b.holds("s1"));
    assert!(matches!(
        b.take_session("nobody").await.unwrap(),
        TakenSession::Missing
    ));
    a.release_session("s1").await.unwrap();
    assert!(!a.holds("s1"));
    assert!(matches!(
        b.take_session("s1").await.unwrap(),
        TakenSession::Taken(_)
    ));
    assert!(matches!(
        a.take_session("s1").await.unwrap(),
        TakenSession::Held
    ));
}

#[tokio::test]
async fn guard_a_process_that_lost_a_session_writes_nothing_more_to_it() {
    let db = database!();
    let (a, b) = (store(&db, 1_000).await, store(&db, 1_000).await);
    // Three sessions, one for each kind of write A tries after it lost them (a refused write
    // makes A forget the session, so each is tried first on a session of its own).
    for id in ["s1", "s2", "s3"] {
        assert!(a.create_session(id, None, &json!({"n": 1})).await.unwrap());
        a.append_event(id, &row(1, "first")).await.unwrap();
    }
    // A stops renewing; its leases run out and B takes the sessions.
    tokio::time::sleep(Duration::from_millis(1_300)).await;
    for id in ["s1", "s2", "s3"] {
        assert!(matches!(
            b.take_session(id).await.unwrap(),
            TakenSession::Taken(_)
        ));
    }
    assert!(a.save_session("s1", &json!({"n": 2})).await.is_err());
    assert!(a.append_event("s2", &row(2, "late")).await.is_err());
    assert!(a.remove_session("s3").await.is_err());
    for id in ["s1", "s2", "s3"] {
        assert!(!a.holds(id));
        let record = b.read_session(id).await.unwrap().unwrap();
        assert_eq!(record.state, json!({"n": 1}), "{id}");
        let rows = b.read_rows(id, None, (0, 0, 0), 10).await.unwrap();
        assert_eq!(rows.len(), 1, "{id}");
    }
    assert_eq!(a.renew_sessions().await.unwrap(), Vec::<String>::new());
    // B's writes go through.
    b.save_session("s1", &json!({"n": 3})).await.unwrap();
    b.append_event("s1", &row(2, "b")).await.unwrap();
}

#[tokio::test]
async fn guard_a_lease_a_renew_finds_taken_is_reported_lost() {
    let db = database!();
    let (a, b) = (store(&db, 1_000).await, store(&db, 1_000).await);
    assert!(a.create_session("s1", None, &json!({})).await.unwrap());
    assert!(a.create_session("s2", None, &json!({})).await.unwrap());
    tokio::time::sleep(Duration::from_millis(1_300)).await;
    assert!(matches!(
        b.take_session("s1").await.unwrap(),
        TakenSession::Taken(_)
    ));
    assert_eq!(a.renew_sessions().await.unwrap(), vec!["s1".to_string()]);
    assert!(a.holds("s2"));
    assert!(matches!(
        b.take_session("s2").await.unwrap(),
        TakenSession::Held
    ));
}

#[tokio::test]
async fn guard_a_run_lease_is_held_by_one_process_and_runs_out() {
    let db = database!();
    let (a, b) = (store(&db, 2_000).await, store(&db, 2_000).await);
    let (la, lb) = (a.run_lease(), b.run_lease());
    assert_eq!(la.ttl_ms(), Some(1_000));
    let (oa, ob) = (
        RunLeaseOptions {
            owner: la.owner().unwrap(),
            ttl_ms: la.ttl_ms().unwrap(),
        },
        RunLeaseOptions {
            owner: lb.owner().unwrap(),
            ttl_ms: lb.ttl_ms().unwrap(),
        },
    );
    assert_ne!(oa.owner, ob.owner);
    assert!(la.acquire("run-1", &oa).await.unwrap());
    assert!(!lb.acquire("run-1", &ob).await.unwrap());
    assert!(!lb.renew("run-1", &ob).await.unwrap());
    assert!(la.renew("run-1", &oa).await.unwrap());
    // A crashed holder: nobody renews, and the lease runs out.
    tokio::time::sleep(Duration::from_millis(1_300)).await;
    assert!(lb.acquire("run-1", &ob).await.unwrap());
    assert!(!la.renew("run-1", &oa).await.unwrap());
    // A release by one who does not hold it leaves the lease.
    la.release("run-1", &oa.owner).await.unwrap();
    assert!(!la.acquire("run-1", &oa).await.unwrap());
}

#[tokio::test]
async fn guard_a_command_is_bounded_in_size() {
    let db = database!();
    let (a, b) = (store(&db, 60_000).await, store(&db, 60_000).await);
    assert!(a.create_session("s1", None, &json!({})).await.unwrap());
    let big = json!({"kind": "message", "text": "x".repeat(COMMAND_MAX_BYTES)});
    assert!(b.send_command("s1", &big, 5_000).await.is_err());
    let small = json!({"kind": "message", "text": "x"});
    assert!(b.send_command("s1", &small, 5_000).await.is_ok());
}

#[tokio::test]
async fn guard_the_commands_waiting_for_a_session_are_bounded() {
    let db = database!();
    let (a, b) = (store(&db, 60_000).await, store(&db, 60_000).await);
    assert!(a.create_session("s1", None, &json!({})).await.unwrap());
    let body = json!({"kind": "stop"});
    for _ in 0..COMMANDS_PER_SESSION {
        b.send_command("s1", &body, 60_000).await.unwrap();
    }
    assert!(b.send_command("s1", &body, 60_000).await.is_err());
}

#[tokio::test]
async fn guard_a_command_is_taken_only_by_the_session_s_holder() {
    let db = database!();
    let (a, b) = (store(&db, 60_000).await, store(&db, 60_000).await);
    assert!(a.create_session("s1", None, &json!({})).await.unwrap());
    assert!(b.create_session("s2", None, &json!({})).await.unwrap());
    let to_s1 = b
        .send_command("s1", &json!({"kind": "stop"}), 60_000)
        .await
        .unwrap();
    // B names a session it does not hold: nothing.
    let taken = b
        .take_commands(&["s1".into(), "s2".into()], 10)
        .await
        .unwrap();
    assert!(taken.is_empty(), "{taken:?}");
    let taken = a
        .take_commands(&["s1".into(), "s2".into()], 10)
        .await
        .unwrap();
    assert_eq!(taken.len(), 1);
    assert_eq!(taken[0].id, to_s1);
    assert_eq!(taken[0].session_id, "s1");
    // Taken once.
    assert!(
        a.take_commands(&["s1".into()], 10)
            .await
            .unwrap()
            .is_empty()
    );
    a.answer_command(&to_s1, &json!({"ok": true}))
        .await
        .unwrap();
    assert_eq!(
        b.command_reply(&to_s1).await.unwrap(),
        Some(json!({"ok": true}))
    );
    assert_eq!(b.command_reply(&to_s1).await.unwrap(), None);
}

#[tokio::test]
async fn guard_a_session_s_rows_are_read_only_under_its_own_id() {
    let db = database!();
    let a = store(&db, 60_000).await;
    assert!(
        a.create_session("s1", Some("alice"), &json!({}))
            .await
            .unwrap()
    );
    assert!(
        a.create_session("s2", Some("bob"), &json!({}))
            .await
            .unwrap()
    );
    a.append_event("s1", &row(1, "alice's secret"))
        .await
        .unwrap();
    a.append_event("s2", &row(1, "bob's")).await.unwrap();
    let rows = a.read_rows("s2", None, (0, 0, 0), 100).await.unwrap();
    assert_eq!(rows.len(), 1);
    assert!(!rows[0].event.contains("alice"));
    // A stream name is never a pattern, and only a stream's name: refused, or nothing.
    for stream in ["%", "_", "s1", "../s1"] {
        let rows = a.read_rows("s2", Some(stream), (0, 0, 0), 100).await;
        assert!(rows.is_err() || rows.unwrap().is_empty(), "{stream}");
    }
    for session in ["s%", "s_", "%"] {
        let rows = a.read_rows(session, None, (0, 0, 0), 100).await;
        assert!(rows.is_err() || rows.unwrap().is_empty(), "{session}");
        let record = a.read_session(session).await;
        assert!(record.is_err() || record.unwrap().is_none(), "{session}");
    }
    let record = a.read_session("s2").await.unwrap().unwrap();
    assert_eq!(record.owner.as_deref(), Some("bob"));
}

#[tokio::test]
async fn guard_the_store_s_errors_and_debug_carry_no_secret() {
    let db = database!();
    // A connection string with a password and a server that refuses it, one that cannot be
    // reached, one that is not a connection string at all.
    let port = free_port();
    let password = "hunter2-PASSWORD-VALUE";
    let urls = [
        db.replace("postgres@", &format!("nobody:{password}@"))
            .replace("/t_", "/missing_t_"),
        format!("postgres://user:{password}@127.0.0.1:{port}/db?connect_timeout=2"),
        format!("not a url {password}"),
    ];
    for url in urls {
        let err = PostgresGatewayStore::connect(&url).await.unwrap_err();
        let text = format!("{err} {err:?}");
        assert!(!text.contains(password), "{text}");
        assert!(!text.contains("nobody"), "{text}");
        assert!(!text.contains(&port.to_string()), "{text}");
    }
    let a = store(&db, 60_000).await;
    let debug = format!("{a:?}");
    assert!(!debug.contains("postgres://"), "{debug}");
    assert!(!debug.contains("127.0.0.1"), "{debug}");
    // A database error says its code, not the values it was given.
    assert!(a.create_session("s1", None, &json!({})).await.unwrap());
    let err = a
        .append_event(
            "s1",
            &StoredRow {
                stream: None,
                cursor: (1, 0, 1),
                event: "VALUE-\u{0}-WITH-A-NUL".into(),
            },
        )
        .await
        .unwrap_err()
        .to_string();
    assert!(!err.contains("VALUE"), "{err}");
}

#[tokio::test]
async fn guard_the_lease_s_life_is_bounded() {
    let db = database!();
    for ttl in [0, 999, 600_001] {
        assert!(
            PostgresGatewayStore::connect_with(&db, ttl).await.is_err(),
            "{ttl}"
        );
    }
}

#[tokio::test]
async fn the_rate_buckets_are_shared_by_every_process() {
    let db = database!();
    let (a, b) = (store(&db, 60_000).await, store(&db, 60_000).await);
    let (ra, rb) = (a.rate_limiter(), b.rate_limiter());
    let rule = RateRule {
        capacity: 2.0,
        refill_per_second: 0.01,
    };
    assert_eq!(ra.take("ip:1", rule).await.unwrap(), RateDecision::Ok);
    assert_eq!(rb.take("ip:1", rule).await.unwrap(), RateDecision::Ok);
    assert!(matches!(
        ra.take("ip:1", rule).await.unwrap(),
        RateDecision::Wait { .. }
    ));
    assert_eq!(rb.take("ip:2", rule).await.unwrap(), RateDecision::Ok);
}

// ── runs and conversations in the storage ports, shared by the processes ──

#[cfg(feature = "storage-postgres")]
mod storage {
    use super::*;
    use dudko_agent::storage::postgres::{FsByteStore, PostgresOptions, PostgresStorage};
    use dudko_agent::storage::{
        Id, Limit, Owner, PageRequest, RunPort, SessionPort, StorageBackend,
    };
    use tokio_postgres::NoTls;

    /// A database of its own for the storage ports: its owner (the maintenance connection) and
    /// the application's role. Returns their URLs.
    async fn storage_database(server: &str) -> (String, String) {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let tag = format!(
            "{}_{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::SeqCst)
        );
        let (name, owner, app) = (
            format!("gs_{tag}"),
            format!("gm_{tag}"),
            format!("ga_{tag}"),
        );
        let password = uuid::Uuid::new_v4().simple().to_string();
        let (client, connection) = tokio_postgres::connect(server, NoTls).await.unwrap();
        tokio::spawn(connection);
        for statement in [
            format!("CREATE ROLE {owner} LOGIN PASSWORD '{password}' NOSUPERUSER NOBYPASSRLS"),
            format!("CREATE ROLE {app} LOGIN PASSWORD '{password}' NOSUPERUSER NOBYPASSRLS"),
            format!(
                "CREATE DATABASE {name} OWNER {owner} ENCODING 'UTF8' LC_COLLATE 'C' \
                 LC_CTYPE 'C' TEMPLATE template0"
            ),
        ] {
            client.batch_execute(&statement).await.unwrap();
        }
        let (scheme, rest) = server.split_once("://").expect("a URL");
        let (place, query) = rest.split_once('?').unwrap_or((rest, ""));
        let authority = place.split('/').next().unwrap_or(place);
        let host = authority.rsplit_once('@').map_or(authority, |(_, h)| h);
        let query = match query {
            "" => String::new(),
            query => format!("?{query}"),
        };
        let url = |user: &str| format!("{scheme}://{user}:{password}@{host}/{name}{query}");
        (url(&app), url(&owner))
    }

    async fn rows(db: &str, table: &str) -> i64 {
        let (client, connection) = tokio_postgres::connect(db, NoTls).await.unwrap();
        tokio::spawn(connection);
        let count = format!("SELECT count(*) FROM {table}");
        client.query_one(&count, &[]).await.unwrap().get(0)
    }

    /// A gateway on the shared database `db` that keeps runs and conversations in `storage`.
    async fn node_with(
        db: &str,
        config: AgentConfig,
        storage: Arc<dyn StorageBackend>,
        operator: &Owner,
    ) -> Node {
        let store = Arc::new(PostgresGatewayStore::connect_with(db, 5_000).await.unwrap());
        let options = GatewayOptions::default();
        let listener = bind(&options).await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let gateway = Gateway::builder(config, options)
            .shared_store(store)
            .storage(storage, operator.clone())
            .open()
            .await
            .unwrap();
        let shutdown = CancellationToken::new();
        tokio::spawn(serve(gateway.clone(), listener, shutdown.clone()));
        Node {
            url,
            gateway,
            shutdown,
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_turn_parked_on_one_gateway_goes_on_on_another_from_the_shared_storage() {
        let db = database!();
        let server = pg_support::database().await.unwrap();
        let (app, maintenance) = storage_database(&server).await;
        let bytes = std::env::temp_dir().join(format!("agent-rust-gs-{}", std::process::id()));
        let storage = async || {
            let options = PostgresOptions::new(Arc::new(FsByteStore::new(&bytes)));
            Arc::new(
                PostgresStorage::open(&app, &maintenance, options)
                    .await
                    .unwrap(),
            )
        };
        let model = note_model().await;
        let notes = Arc::new(AtomicU32::new(0));
        let operator = Owner::new("gateway:operator").unwrap();
        // Two processes: a storage and a gateway of their own each.
        let (first, second) = (storage().await, storage().await);
        let a = node_with(&db, noting(&model, &notes), first, &operator).await;
        let b = node_with(&db, noting(&model, &notes), second.clone(), &operator).await;
        let (id, item) = parked_and_let_go(&a).await;
        let (status, body) = post(
            &format!("{}/sessions/{id}/answers/{item}", b.url),
            json!({"approved": true}),
        )
        .await;
        assert_eq!(status, 202, "{body}");
        state_when(&b.url, &id, |v| v["status"] == "idle").await;
        b.gateway.flush().await;
        assert_eq!(notes.load(Ordering::SeqCst), 1);

        let run = Id::new(format!("run-{id}-1")).unwrap();
        let kept = second.get_run(&operator, &run).await.unwrap().unwrap();
        assert_eq!(kept.status, "complete");
        let said = second
            .read_session(
                &operator,
                &Id::new(&id).unwrap(),
                None,
                PageRequest::first(Limit::MAX),
            )
            .await
            .unwrap();
        assert_eq!(said.items.len(), 2);
        // Nothing went into the gateway store's own tables for them.
        for table in [
            "agent_gateway_runs",
            "agent_gateway_journal",
            "agent_gateway_memory",
        ] {
            assert_eq!(rows(&db, table).await, 0, "{table}");
        }
        let _ = std::fs::remove_dir_all(&bytes);
    }
}

// ── a take that fails, ended streams, what a notification wakes ─────────

/// A session one gateway made and let go of, and another gateway to take it.
async fn let_go(db: &str, model: &common::Server) -> (String, Node) {
    let a = node(db, model, 30_000, |_| {}).await;
    let id = create(&a.url, "hi").await;
    state_when(&a.url, &id, |v| v["status"] == "idle").await;
    a.gateway.shutdown().await;
    (id, node(db, model, 30_000, |_| {}).await)
}

/// A client of the test database, to make its tables fail or wait.
async fn database_client(db: &str) -> tokio_postgres::Client {
    let (client, connection) = tokio_postgres::connect(db, tokio_postgres::NoTls)
        .await
        .unwrap();
    tokio::spawn(connection);
    client
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn guard_a_take_that_fails_gives_the_session_up() {
    let db = database!();
    let model = model().await;
    let (id, b) = let_go(&db, &model).await;
    let admin = database_client(&db).await;
    let url = format!("{}/sessions/{id}/messages", b.url);
    // The session's streams cannot be read: the take fails after the lease is taken.
    admin
        .batch_execute("ALTER TABLE agent_gateway_events RENAME TO away")
        .await
        .unwrap();
    assert_eq!(post(&url, json!({"text": "again"})).await.0, 503);
    admin
        .batch_execute("ALTER TABLE away RENAME TO agent_gateway_events")
        .await
        .unwrap();
    // Nothing is held that is not served: the next write takes it.
    let (status, body) = post(&url, json!({"text": "again"})).await;
    assert_eq!(status, 202, "{body}");
    state_when(&b.url, &id, |v| v["turn"] == 2 && v["status"] == "idle").await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn guard_a_request_dropped_while_a_session_is_taken_leaves_it_served() {
    let db = database!();
    let model = model().await;
    let (id, b) = let_go(&db, &model).await;
    let mut admin = database_client(&db).await;
    let url = format!("{}/sessions/{id}/messages", b.url);
    // The take waits on the session's streams, and its request goes away meanwhile.
    let lock = admin.transaction().await.unwrap();
    lock.batch_execute("LOCK TABLE agent_gateway_events IN ACCESS EXCLUSIVE MODE")
        .await
        .unwrap();
    let dropped = client()
        .post(&url)
        .timeout(Duration::from_millis(500))
        .json(&json!({"text": "gone"}))
        .send()
        .await;
    assert!(dropped.is_err(), "{dropped:?}");
    tokio::time::sleep(Duration::from_millis(200)).await;
    lock.commit().await.unwrap();
    let (status, body) = post(&url, json!({"text": "again"})).await;
    assert_eq!(status, 202, "{body}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_ended_session_s_stream_stays_open_on_a_gateway_that_does_not_hold_it() {
    let db = database!();
    let model = model().await;
    let a = node(&db, &model, 30_000, |_| {}).await;
    let b = node(&db, &model, 30_000, |o| o.sse_keep_alive_ms = 100).await;
    let id = create(&a.url, "hi").await;
    state_when(&a.url, &id, |v| v["status"] == "idle").await;
    let response = client()
        .get(format!("{}/sessions/{id}/events", b.url))
        .send()
        .await
        .unwrap();
    let mut stream = response.bytes_stream();
    let end = post(
        &format!("{}/sessions/{id}/stop", a.url),
        json!({"end": true}),
    )
    .await;
    assert_eq!(end.0, 202);
    // The end is in the store: the other gateway answers for an ended session.
    let view = format!("{}/sessions/{id}", b.url);
    for _ in 0..200 {
        if get(&view).await.0 == 409 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    assert_eq!(get(&view).await.0, 409);
    let mut text = String::new();
    let open = tokio::time::timeout(Duration::from_secs(10), async {
        while let Some(Ok(chunk)) = stream.next().await {
            text.push_str(&String::from_utf8_lossy(&chunk));
            if text.matches(": keep-alive\n\n").count() >= 8 {
                return true;
            }
        }
        false
    })
    .await;
    assert_eq!(open, Ok(true), "{text}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_notification_wakes_only_what_it_names() {
    let db = database!();
    let (a, b) = (store(&db, 60_000).await, store(&db, 60_000).await);
    assert!(a.create_session("one", None, &json!({})).await.unwrap());
    // Listening: the first connect wakes everything.
    tokio::time::sleep(Duration::from_millis(500)).await;
    let mut one = b.session_changes("one");
    let mut two = b.session_changes("two");
    let mut commands = b.command_changes();
    a.append_event("one", &row(0, "x")).await.unwrap();
    let woken = tokio::time::timeout(Duration::from_secs(5), one.changed()).await;
    assert!(woken.is_ok());
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(!two.has_changed().unwrap(), "another session's stream woke");
    assert!(
        !commands.has_changed().unwrap(),
        "the command loop woke on an event"
    );
    // A gateway of the version before names no session: everything wakes.
    let admin = database_client(&db).await;
    one.borrow_and_update();
    admin
        .batch_execute("NOTIFY agent_gateway, 'e'")
        .await
        .unwrap();
    for receiver in [&mut one, &mut two, &mut commands] {
        let woken = tokio::time::timeout(Duration::from_secs(5), receiver.changed()).await;
        assert!(woken.is_ok());
    }
}

#[tokio::test]
async fn a_removed_session_takes_its_children_s_conversations_along() {
    let db = database!();
    let store = store(&db, 60_000).await;
    assert!(store.create_session("s1", None, &json!({})).await.unwrap());
    // A session of its own that reads like a child's id of `s1`.
    assert!(
        store
            .create_session("s1-other", None, &json!({}))
            .await
            .unwrap()
    );
    let child = StoredRow {
        stream: Some("p_1".into()),
        ..row(0, "x")
    };
    store.append_event("s1", &child).await.unwrap();
    let other = StoredRow {
        stream: Some("other".into()),
        ..row(0, "x")
    };
    store.append_event("s1", &other).await.unwrap();
    let memory = store.memory();
    for id in ["s1", "s1-p_1", "s1-other"] {
        memory
            .append(id, StoredMessage::new("user", "said"))
            .await
            .unwrap();
    }
    store.remove_session("s1").await.unwrap();
    assert_eq!(memory.load("s1").await.unwrap().len(), 0);
    assert_eq!(memory.load("s1-p_1").await.unwrap().len(), 0);
    assert_eq!(memory.load("s1-other").await.unwrap().len(), 1);
}
