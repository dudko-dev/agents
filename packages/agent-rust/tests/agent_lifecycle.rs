//! An agent's life between runs (the Node core's `agent.ts`): a server's changed tool list is
//! re-listed only while no run is going, a run keeps the tools it started with, `reconnect`
//! only between runs, `close` refuses new runs and keeps to its budget. Against the REAL test
//! MCP server (`packages/test-servers`) and a scripted model on loopback.

mod common;
mod mcp_support;

use common::{Reply, Seen, openai_json, openai_text, openai_tool_call, serve_with, system_of};
use dudko_agent::mcp::*;
use dudko_agent::{
    Agent, AgentConfig, CloseOptions, ProviderModelSpec, RunOptions, ToolMode, create_agent,
    define_tool,
};
use indexmap::IndexMap;
use mcp_support::{LocalMcp, call_tool};
use serde_json::json;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::Notify;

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

/// A model whose executor calls `hold` once, then finishes.
async fn model() -> common::Server {
    serve_with(move |_, seen| {
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            say(
                seen,
                &json!({"thought": "ok", "steps": [{"description": "Hold"}]}).to_string(),
            )
        } else if system.contains("You are the EXECUTOR") {
            if tool_results(seen) == 0 {
                openai_tool_call("hold", json!({}))
            } else {
                say(seen, "done")
            }
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "finish", "reason": "done"}"#)
        } else {
            say(seen, "the final answer")
        }
    })
    .await
}

struct Held {
    /// Woken when the run is inside `hold`.
    entered: Arc<Notify>,
    /// Lets `hold` return.
    release: Arc<Notify>,
}

async fn new_agent(
    server: &common::Server,
    mcp: &LocalMcp,
) -> (Agent, Held, Arc<Mutex<Vec<String>>>) {
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    let (entered, release) = (Arc::new(Notify::new()), Arc::new(Notify::new()));
    let (e, r) = (entered.clone(), release.clone());
    config.tools.insert(
        "hold".into(),
        define_tool("Hold", json!({"type": "object"}), move |_, _| {
            let (e, r) = (e.clone(), r.clone());
            async move {
                e.notify_one();
                r.notified().await;
                Ok(json!("held"))
            }
        })
        .read_only(true),
    );
    let warnings: Arc<Mutex<Vec<String>>> = Arc::default();
    let sink = warnings.clone();
    config.on_warning = Some(Arc::new(move |m: &str| sink.lock().unwrap().push(m.into())));
    let mut cfg = McpHttpServerConfig::new(mcp.url());
    cfg.protocol = McpProtocolMode::Legacy;
    config.mcp_servers = IndexMap::from([("local".to_string(), cfg.into())]);
    let agent = create_agent(config).await.unwrap();
    (agent, Held { entered, release }, warnings)
}

fn has(agent: &Agent, tool: &str) -> bool {
    agent.tool_names().iter().any(|n| n == tool)
}

async fn until(what: impl Fn() -> bool) -> bool {
    let deadline = Instant::now() + Duration::from_secs(10);
    while Instant::now() < deadline {
        if what() {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    false
}

fn start(agent: &Agent) -> tokio::task::JoinHandle<dudko_agent::Result<dudko_agent::RunResult>> {
    let agent = agent.clone();
    tokio::spawn(async move { agent.run("Hold.", RunOptions::default()).await })
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_a_changed_tool_list_is_taken_between_runs_never_under_one() {
    let mcp = LocalMcp::start(json!({}));
    let server = model().await;
    let (agent, held, _) = new_agent(&server, &mcp).await;
    assert!(!has(&agent, "local__extra"));
    // Between runs: taken at once.
    mcp.send(json!({"cmd": "addTool", "name": "extra"}));
    assert!(until(|| has(&agent, "local__extra")).await, "re-listed");
    // Under a run: waits for its end.
    let run = start(&agent);
    held.entered.notified().await;
    assert_eq!(agent.active_runs(), 1);
    mcp.send(json!({"cmd": "addTool", "name": "later"}));
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert!(!has(&agent, "local__later"), "never under a run");
    held.release.notify_one();
    run.await.unwrap().unwrap();
    assert!(
        until(|| has(&agent, "local__later")).await,
        "taken after the run"
    );
    assert_eq!(agent.active_runs(), 0);
    // A removed tool goes too.
    mcp.send(json!({"cmd": "removeTool", "name": "extra"}));
    assert!(until(|| !has(&agent, "local__extra")).await);
    agent.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_reconnect_only_between_runs_the_new_connection_in_place_before_the_old_closes() {
    let mcp = LocalMcp::start(json!({}));
    let server = model().await;
    let (agent, held, _) = new_agent(&server, &mcp).await;
    let before = agent.mcp().unwrap();
    let run = start(&agent);
    held.entered.notified().await;
    let err = agent.reconnect().await.unwrap_err().to_string();
    assert!(
        err.contains("Cannot reconnect with 1 active run(s)"),
        "{err}"
    );
    assert!(
        Arc::ptr_eq(&before, &agent.mcp().unwrap()),
        "nothing changed"
    );
    held.release.notify_one();
    run.await.unwrap().unwrap();
    agent
        .approval()
        .set_mode(dudko_agent::tools::approval::ToolApprovalMode::ReadOnly);
    let spent = agent.usage();
    agent.reconnect().await.unwrap();
    let after = agent.mcp().unwrap();
    assert!(!Arc::ptr_eq(&before, &after));
    assert!(after.results()[0].connected);
    assert!(has(&agent, "local__echo"));
    // What the agent carries is kept.
    assert_eq!(
        agent.approval().mode(),
        dudko_agent::tools::approval::ToolApprovalMode::ReadOnly
    );
    assert_eq!(agent.usage(), spent);
    // The new connection answers.
    assert_eq!(
        call_tool(&after, "local__echo", json!({"text": "hi"}))
            .await
            .unwrap(),
        json!("echo:hi")
    );
    // The old one was closed: its tools are gone.
    assert!(before.tools().is_empty());
    agent.close().await;
    let err = agent.reconnect().await.unwrap_err().to_string();
    assert!(err.contains("Agent is closed"), "{err}");
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_close_refuses_new_runs_waits_for_runs_when_asked_within_its_budget() {
    let mcp = LocalMcp::start(json!({}));
    let server = model().await;
    // Waits: the run ends first, nothing said.
    let (agent, held, warnings) = new_agent(&server, &mcp).await;
    let run = start(&agent);
    held.entered.notified().await;
    let release = held.release.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(300)).await;
        release.notify_one();
    });
    let closing = agent.close_with(CloseOptions {
        wait_for_runs: true,
        timeout_ms: 10_000,
    });
    closing.await;
    assert_eq!(agent.active_runs(), 0);
    assert!(run.await.unwrap().is_ok());
    let said = warnings.lock().unwrap().join("\n");
    assert!(!said.contains("active run"), "{said}");
    let err = agent
        .run("Again.", RunOptions::default())
        .await
        .unwrap_err()
        .to_string();
    assert!(err.contains("Agent is closed"), "{err}");

    // Does not wait: closed at once, said.
    let (agent, held, warnings) = new_agent(&server, &mcp).await;
    let run = start(&agent);
    held.entered.notified().await;
    agent.close().await;
    let said = warnings.lock().unwrap().join("\n");
    assert!(
        said.contains("[agent] close called with 1 active run(s); they will fail mid-flight"),
        "{said}"
    );
    held.release.notify_one();
    let _ = run.await.unwrap();

    // The budget covers the wait: a run that never ends does not hold close up.
    let (agent, held, warnings) = new_agent(&server, &mcp).await;
    let run = start(&agent);
    held.entered.notified().await;
    let began = Instant::now();
    agent
        .close_with(CloseOptions {
            wait_for_runs: true,
            timeout_ms: 300,
        })
        .await;
    assert!(
        began.elapsed() < Duration::from_secs(3),
        "{:?}",
        began.elapsed()
    );
    assert!(
        warnings
            .lock()
            .unwrap()
            .join("\n")
            .contains("close called with 1 active run(s)")
    );
    held.release.notify_one();
    let _ = run.await.unwrap();
}

/// An agent over the hand-written stdio server (`tests/helpers/stdio_mcp.mjs`), whose re-lists
/// and restarts can be made slow.
async fn stdio_agent(
    server: &common::Server,
    env: Vec<(String, String)>,
) -> (Agent, Arc<Mutex<Vec<String>>>) {
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    let helper = format!("{}/tests/helpers/stdio_mcp.mjs", env!("CARGO_MANIFEST_DIR"));
    let mut cfg = McpStdioServerConfig::new("node", [helper]);
    cfg.env = Some(env);
    cfg.stderr = McpStdioStderr::Discard;
    config.mcp_servers = IndexMap::from([("io".to_string(), cfg.into())]);
    let warnings: Arc<Mutex<Vec<String>>> = Arc::default();
    let sink = warnings.clone();
    config.on_warning = Some(Arc::new(move |m: &str| sink.lock().unwrap().push(m.into())));
    (create_agent(config).await.unwrap(), warnings)
}

fn plain_model_reply(seen: &Seen) -> Reply {
    let system = system_of(seen);
    if system.contains("You are the PLANNER") {
        say(
            seen,
            &json!({"thought": "ok", "steps": [{"description": "Answer"}]}).to_string(),
        )
    } else if system.contains("You are the REPLANNER") {
        say(seen, r#"{"decision": "finish", "reason": "done"}"#)
    } else {
        say(seen, "the answer")
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_a_run_waits_for_a_refresh_in_flight_a_reconnect_refuses_runs_and_a_second_one() {
    let server = serve_with(|_, seen| plain_model_reply(seen)).await;
    let dir = std::path::PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("agent_lifecycle");
    std::fs::create_dir_all(&dir).unwrap();
    let starts = dir.join(format!("starts-{}", std::process::id()));
    let _ = std::fs::remove_file(&starts);
    let env = vec![
        ("STDIO_STARTS".into(), starts.display().to_string()),
        ("STDIO_SLOW_LIST_MS".into(), "1500".into()),
        ("STDIO_SLOW_RESTART_MS".into(), "1500".into()),
    ];
    let (agent, _) = stdio_agent(&server, env).await;
    assert!(agent.tool_names().iter().any(|n| n == "io__notify"));

    // A refresh in flight (the server takes 1.5 s to list again): a run starts after it.
    let mcp = agent.mcp().unwrap();
    call_tool(&mcp, "io__notify", json!({})).await.unwrap();
    tokio::time::sleep(Duration::from_millis(200)).await;
    let started = Instant::now();
    agent.run("Hi.", RunOptions::default()).await.unwrap();
    assert!(
        started.elapsed() >= Duration::from_millis(1000),
        "the run waited for the refresh: {:?}",
        started.elapsed()
    );

    // A reconnect that takes its time (the new process answers late): no run, no second one.
    let reconnecting = {
        let agent = agent.clone();
        tokio::spawn(async move { agent.reconnect().await })
    };
    tokio::time::sleep(Duration::from_millis(300)).await;
    let refused = agent.run("Hi.", RunOptions::default()).await.unwrap_err();
    assert!(
        refused
            .to_string()
            .contains("Agent is reconnecting; retry shortly"),
        "{refused}"
    );
    let twice = agent.reconnect().await.unwrap_err();
    assert!(
        twice.to_string().contains("Already reconnecting"),
        "{twice}"
    );
    reconnecting.await.unwrap().unwrap();
    agent.run("Hi.", RunOptions::default()).await.unwrap();
    agent.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_close_abandons_a_teardown_past_its_budget() {
    let server = serve_with(|_, seen| plain_model_reply(seen)).await;
    // A server that ignores its stdin closing and SIGTERM: its end takes two graces and a kill.
    let (agent, warnings) = stdio_agent(&server, vec![("STDIO_STUBBORN".into(), "1".into())]).await;
    let started = Instant::now();
    agent
        .close_with(CloseOptions {
            wait_for_runs: false,
            timeout_ms: 500,
        })
        .await;
    assert!(
        started.elapsed() < Duration::from_millis(2000),
        "{:?}",
        started.elapsed()
    );
    assert!(
        warnings
            .lock()
            .unwrap()
            .iter()
            .any(|w| w.contains("MCP teardown exceeded")),
        "{:?}",
        warnings.lock().unwrap()
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_a_reconnect_with_every_server_down_keeps_the_tools_it_had() {
    let server = serve_with(|_, seen| plain_model_reply(seen)).await;
    let (one, two) = (LocalMcp::start(json!({})), LocalMcp::start(json!({})));
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    let warnings: Arc<Mutex<Vec<String>>> = Arc::default();
    let sink = warnings.clone();
    config.on_warning = Some(Arc::new(move |m: &str| sink.lock().unwrap().push(m.into())));
    config.mcp_servers = [("one", &one), ("two", &two)]
        .into_iter()
        .map(|(name, mcp)| {
            let mut cfg = McpHttpServerConfig::new(mcp.url());
            cfg.protocol = McpProtocolMode::Legacy;
            (name.to_string(), cfg.into())
        })
        .collect();
    let agent = create_agent(config).await.unwrap();
    assert!(has(&agent, "one__echo") && has(&agent, "two__echo"));

    // One of the two is gone: the rest is taken, and the loss is said by name.
    drop(two);
    warnings.lock().unwrap().clear();
    agent.reconnect().await.unwrap();
    assert!(has(&agent, "one__echo") && !has(&agent, "two__echo"));
    let said = warnings.lock().unwrap().join("\n");
    assert!(
        said.contains("reconnected without 1 of 2 server(s)") && said.contains("two"),
        "{said}"
    );

    // Both gone: an error, and the agent is as it was.
    let before = agent.mcp().unwrap();
    drop(one);
    let err = agent.reconnect().await.unwrap_err().to_string();
    assert!(
        err.contains("All 2 configured MCP server(s) failed to connect"),
        "{err}"
    );
    assert!(Arc::ptr_eq(&before, &agent.mcp().unwrap()));
    assert!(has(&agent, "one__echo"), "{:?}", agent.tool_names());
    agent.run("Hi.", RunOptions::default()).await.unwrap();
    agent.close().await;
}
