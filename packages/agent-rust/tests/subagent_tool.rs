//! A subagent the host defines (`create_subagent_tool`, the Node core's `createSubagentTool`):
//! profiles, the caps, usage, the time limit on the calling run's clock, a remote child's
//! untrusted events, a stop, a question routed through the calling run - and the executor tiers
//! a helper and a graph node run on. Every guard has a test named `guard_*` here.

mod common;

use common::{Reply, Seen, Server, openai_json, openai_text, openai_tool_call, serve_with};
use dudko_agent::config::ExecutorTiersConfig;
use dudko_agent::providers::registry::{StageModel, StageOverride};
use dudko_agent::tools::ask_user::{AskUserAnswer, AskUserConfig};
use dudko_agent::tools::tool::{AgentTool, ToolCallContext};
use dudko_agent::tools::wrap::ToolRun;
use dudko_agent::{
    AgentConfig, AgentMode, DynamicSubagentsConfig, EventEnvelope, ProviderModelSpec,
    REMOTE_SUBAGENT_LIMITS, RemoteSubagentDispatch, RemoteSubagentResult, RemoteSubagentTask,
    RunOptions, SubagentProfile, SubagentToolOptions, ToolMode, Usage, create_agent,
    create_run_control, create_subagent_tool, define_tool,
};
use futures::FutureExt;
use serde_json::{Value, json};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio_util::sync::CancellationToken;

fn say(seen: &Seen, text: &str) -> Reply {
    if seen.body["stream"] == json!(true) {
        openai_text(text)
    } else {
        openai_json(text)
    }
}

fn system_of(seen: &Seen) -> String {
    common::system_of(seen)
}

fn messages(seen: &Seen) -> String {
    seen.body["messages"].to_string()
}

fn tool_results(seen: &Seen) -> Vec<String> {
    seen.body["messages"]
        .as_array()
        .map(|m| {
            m.iter()
                .filter(|m| m["role"] == "tool")
                .map(|m| m["content"].to_string())
                .collect()
        })
        .unwrap_or_default()
}

fn spec(server: &Server, model: &str) -> ProviderModelSpec {
    ProviderModelSpec::new("openai-compatible", model)
        .base_url(format!("{}/v1", server.url))
        .api_key("not-a-real-key")
}

/// A child agent on a scripted model: one step, the executor says what it was asked, the
/// synthesizer says `CHILD FINAL <model>`.
async fn child_server() -> Server {
    serve_with(|_, seen| {
        let system = system_of(seen);
        let model = seen.body["model"].as_str().unwrap_or("").to_string();
        if system.contains("You are the PLANNER") {
            say(
                seen,
                r#"{"thought": "", "steps": [{"description": "answer"}]}"#,
            )
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else if system.contains("You are the EXECUTOR") {
            say(seen, &format!("worked on it with {model}"))
        } else {
            say(seen, &format!("CHILD FINAL {model}"))
        }
    })
    .await
}

fn child_config(server: &Server) -> AgentConfig {
    let mut config = AgentConfig::new(spec(server, "child-model"));
    config.tool_mode = ToolMode::Native;
    config
}

#[derive(Default)]
struct Log {
    events: Vec<Value>,
    usage: Vec<(Usage, String)>,
}

/// Call the tool as a run would, with a run of its own that records what it emits and charges.
async fn call(
    tool: &AgentTool,
    input: Value,
    cancel: CancellationToken,
) -> (dudko_agent::Result<Value>, Arc<Mutex<Log>>) {
    let log: Arc<Mutex<Log>> = Arc::default();
    let (a, b) = (log.clone(), log.clone());
    let run = ToolRun::standalone(
        "parent-run",
        move |e| {
            a.lock()
                .unwrap()
                .events
                .push(serde_json::to_value(&e).unwrap())
        },
        move |u, phase| b.lock().unwrap().usage.push((*u, phase.to_string())),
    );
    let out = (tool.execute)(
        input,
        ToolCallContext {
            tool_call_id: "c1".into(),
            cancel,
            run: Some(run),
        },
    )
    .await;
    (out, log)
}

fn of<'a>(events: &'a [Value], kind: &str) -> Vec<&'a Value> {
    events.iter().filter(|e| e["type"] == kind).collect()
}

fn dispatch<F, Fut>(f: F) -> RemoteSubagentDispatch
where
    F: Fn(RemoteSubagentTask, dudko_agent::RemoteSubagentContext) -> Fut + Send + Sync + 'static,
    Fut: std::future::Future<Output = dudko_agent::Result<RemoteSubagentResult>> + Send + 'static,
{
    Arc::new(move |task, ctx| f(task, ctx).boxed())
}

fn answer(text: &str) -> dudko_agent::Result<RemoteSubagentResult> {
    Ok(RemoteSubagentResult {
        text: text.into(),
        usage: None,
    })
}

fn usage(input: u64, output: u64, total: u64) -> Usage {
    Usage {
        input_tokens: input,
        output_tokens: output,
        total_tokens: total,
        ..Default::default()
    }
}

// ── the tool's shape ─────────────────────────────────────────────────────────────────────────

#[tokio::test]
async fn guard_an_in_process_child_answers_the_task_its_events_and_tokens_reach_the_parent() {
    let server = child_server().await;
    let tool = create_subagent_tool(SubagentToolOptions::in_process(
        "researcher",
        "Looks things up.",
        child_config(&server),
    ))
    .unwrap();
    assert_eq!(tool.description, "Looks things up.");
    assert_eq!(tool.prompt_hint.as_deref(), Some("{ task: string }"));
    assert!(tool.input_schema["properties"].get("profile").is_none());
    assert_eq!(tool.input_schema["required"], json!(["task"]));
    assert!(!tool.read_only);
    let (out, log) = call(
        &tool,
        json!({"task": "TASK: find otters"}),
        CancellationToken::new(),
    )
    .await;
    assert_eq!(out.unwrap(), json!("CHILD FINAL child-model"));
    let log = log.lock().unwrap();
    let start = of(&log.events, "subagent.start")[0];
    assert_eq!(start["name"], "researcher");
    assert_eq!(start["task"], "TASK: find otters");
    assert_eq!(start["parentId"], "parent-run");
    assert_eq!(start["depth"], 1);
    assert!(start.get("profile").is_none());
    assert!(start.get("dynamic").is_none());
    let id = start["id"].as_str().unwrap();
    assert!(!of(&log.events, "subagent.event").is_empty());
    assert!(
        of(&log.events, "subagent.event")
            .iter()
            .all(|e| e["id"] == id)
    );
    let complete = of(&log.events, "subagent.complete")[0];
    assert_eq!(complete["text"], "CHILD FINAL child-model");
    // The child saw only its task.
    assert!(
        server
            .requests()
            .iter()
            .any(|r| messages(r).contains("TASK: find otters"))
    );
    // Its tokens were charged as they were spent, phase `subagent`, and add up to what the
    // complete event says.
    assert!(!log.usage.is_empty());
    assert!(log.usage.iter().all(|(_, phase)| phase == "subagent"));
    let mut sum = Usage::default();
    for (u, _) in &log.usage {
        sum.add(u);
    }
    assert!(sum.total_tokens > 0);
    assert_eq!(
        serde_json::to_value(sum).unwrap(),
        complete["usage"].clone()
    );
}

#[tokio::test]
async fn guard_profiles_are_checked_when_the_tool_is_made() {
    let base = || {
        SubagentToolOptions::remote(
            "worker",
            "Does work.",
            dispatch(|_, _| async { answer("x") }),
        )
    };
    let mut empty_name = base();
    empty_name
        .profiles
        .insert("  ".into(), SubagentProfile::new("fast"));
    let err = create_subagent_tool(empty_name).unwrap_err().to_string();
    assert!(err.contains("a profile needs a non-empty name"), "{err}");

    let mut no_description = base();
    no_description
        .profiles
        .insert("deep".into(), SubagentProfile::new(" "));
    let err = create_subagent_tool(no_description)
        .unwrap_err()
        .to_string();
    assert!(
        err.contains("profile \"deep\" needs a description - the parent model chooses by it"),
        "{err}"
    );

    // A remote child is a name and a description: no config crosses.
    let mut config_for_remote = base();
    config_for_remote.profiles.insert(
        "deep".into(),
        SubagentProfile::with_config("Think hard.", |c| c),
    );
    let err = create_subagent_tool(config_for_remote)
        .unwrap_err()
        .to_string();
    assert!(
        err.contains("makes no sense with isolation 'remote'"),
        "{err}"
    );

    let mut nameless = base();
    nameless.name = String::new();
    assert!(create_subagent_tool(nameless).is_err());
}

#[tokio::test]
async fn guard_a_profile_is_laid_over_the_config_and_named_in_the_events() {
    let server = child_server().await;
    let mut options =
        SubagentToolOptions::in_process("researcher", "Looks things up.", child_config(&server));
    let deep_server = server.url.clone();
    options.profiles.insert(
        "deep".into(),
        SubagentProfile::with_config("Hard questions.", move |mut c| {
            c.model = dudko_agent::providers::registry::ModelRef::Spec(
                ProviderModelSpec::new("openai-compatible", "deep-model")
                    .base_url(format!("{deep_server}/v1"))
                    .api_key("not-a-real-key"),
            );
            c
        }),
    );
    options
        .profiles
        .insert("fast".into(), SubagentProfile::new("Quick lookups."));
    let tool = create_subagent_tool(options).unwrap();
    assert_eq!(
        tool.description,
        "Looks things up.\n\nOptional `profile` (omit it for the default):\n- deep: Hard questions.\n- fast: Quick lookups."
    );
    assert_eq!(
        tool.prompt_hint.as_deref(),
        Some(r#"{ task: string, profile?: "deep" | "fast" }"#)
    );
    assert_eq!(
        tool.input_schema["properties"]["profile"]["enum"],
        json!(["deep", "fast"])
    );

    let (out, log) = call(
        &tool,
        json!({"task": "T", "profile": "deep"}),
        CancellationToken::new(),
    )
    .await;
    assert_eq!(out.unwrap(), json!("CHILD FINAL deep-model"));
    assert_eq!(
        of(&log.lock().unwrap().events, "subagent.start")[0]["profile"],
        "deep"
    );

    // No profile, or an empty one: the base config.
    for input in [json!({"task": "T"}), json!({"task": "T", "profile": ""})] {
        let (out, log) = call(&tool, input, CancellationToken::new()).await;
        assert_eq!(out.unwrap(), json!("CHILD FINAL child-model"));
        let log = log.lock().unwrap();
        assert!(
            of(&log.events, "subagent.start")[0]
                .get("profile")
                .is_none()
        );
    }
}

#[tokio::test]
async fn guard_an_unknown_profile_is_a_tool_error_before_anything_starts() {
    let calls = Arc::new(AtomicUsize::new(0));
    let seen = calls.clone();
    let mut options = SubagentToolOptions::remote(
        "worker",
        "Does work.",
        dispatch(move |_, _| {
            seen.fetch_add(1, Ordering::SeqCst);
            async { answer("x") }
        }),
    );
    options
        .profiles
        .insert("fast".into(), SubagentProfile::new("Quick."));
    options
        .profiles
        .insert("deep".into(), SubagentProfile::new("Slow."));
    let tool = create_subagent_tool(options).unwrap();
    let (out, log) = call(
        &tool,
        json!({"task": "T", "profile": "constructor"}),
        CancellationToken::new(),
    )
    .await;
    let err = out.unwrap_err().to_string();
    assert!(
        err.contains(
            "subagent \"worker\": unknown profile \"constructor\" - choose one of: fast, deep"
        ),
        "{err}"
    );
    assert_eq!(calls.load(Ordering::SeqCst), 0);
    assert!(log.lock().unwrap().events.is_empty());
}

#[tokio::test]
async fn guard_the_answer_handed_back_is_clipped_to_output_max_chars() {
    let mut options = SubagentToolOptions::remote(
        "worker",
        "Does work.",
        dispatch(|_, _| async { answer(&"x".repeat(30)) }),
    );
    options.output_max_chars = Some(10);
    let tool = create_subagent_tool(options).unwrap();
    let (out, log) = call(&tool, json!({"task": "T"}), CancellationToken::new()).await;
    let text = format!("{}… [truncated 20 chars]", "x".repeat(10));
    assert_eq!(out.unwrap(), json!(text));
    assert_eq!(
        of(&log.lock().unwrap().events, "subagent.complete")[0]["text"],
        json!(text)
    );
    // The default is 8000.
    let tool = create_subagent_tool(SubagentToolOptions::remote(
        "worker",
        "Does work.",
        dispatch(|_, _| async { answer(&"y".repeat(9000)) }),
    ))
    .unwrap();
    let (out, _) = call(&tool, json!({"task": "T"}), CancellationToken::new()).await;
    assert!(
        out.unwrap()
            .as_str()
            .unwrap()
            .ends_with("… [truncated 1000 chars]")
    );
}

#[tokio::test]
async fn guard_at_most_max_concurrent_children_run_at_once() {
    for (max, expected) in [(Some(2), 2), (None, 4), (Some(0), 1)] {
        let now = Arc::new(AtomicUsize::new(0));
        let peak = Arc::new(AtomicUsize::new(0));
        let (n, p) = (now.clone(), peak.clone());
        let mut options = SubagentToolOptions::remote(
            "worker",
            "Does work.",
            dispatch(move |_, _| {
                let (n, p) = (n.clone(), p.clone());
                async move {
                    let at = n.fetch_add(1, Ordering::SeqCst) + 1;
                    p.fetch_max(at, Ordering::SeqCst);
                    tokio::time::sleep(Duration::from_millis(60)).await;
                    n.fetch_sub(1, Ordering::SeqCst);
                    answer("ok")
                }
            }),
        );
        options.max_concurrent = max;
        let tool = Arc::new(create_subagent_tool(options).unwrap());
        let calls = (0..8).map(|_| {
            let tool = tool.clone();
            async move { call(&tool, json!({"task": "T"}), CancellationToken::new()).await }
        });
        for (out, _) in futures::future::join_all(calls).await {
            out.unwrap();
        }
        assert_eq!(peak.load(Ordering::SeqCst), expected, "max {max:?}");
    }
}

#[tokio::test]
async fn guard_a_child_past_timeout_ms_fails_with_the_cores_text_even_when_it_ignores_the_stop() {
    let mut options = SubagentToolOptions::remote(
        "slow",
        "Takes forever.",
        dispatch(|_, _| async {
            futures::future::pending::<()>().await;
            answer("never")
        }),
    );
    options.timeout_ms = Some(100);
    let tool = create_subagent_tool(options).unwrap();
    let started = Instant::now();
    // Bounded: without the stop the call would never end.
    let (out, log) = tokio::time::timeout(
        Duration::from_secs(5),
        call(&tool, json!({"task": "T"}), CancellationToken::new()),
    )
    .await
    .expect("the time limit ends the call");
    assert!(started.elapsed() < Duration::from_secs(5));
    let err = out.unwrap_err().to_string();
    assert_eq!(err, "subagent \"slow\" timed out after 100ms");
    let log = log.lock().unwrap();
    let error = of(&log.events, "subagent.error")[0];
    assert_eq!(error["error"], "subagent \"slow\" timed out after 100ms");
    assert!(error.get("stopped").is_none());
}

#[tokio::test]
async fn guard_the_time_limit_stands_still_while_the_child_waits_for_a_person() {
    let mut options = SubagentToolOptions::remote(
        "asker",
        "Asks a person.",
        dispatch(|task, ctx| async move {
            (ctx.emit)(json!({
                "type": "user.question-asked", "id": "q1", "question": "Which?",
                "options": [{"label": "a"}, {"label": "b"}], "multiple": false,
                "allowOther": false, "subagent": {"id": task.id, "depth": 1},
            }));
            tokio::time::sleep(Duration::from_millis(400)).await;
            (ctx.emit)(
                json!({"type": "user.question-answered", "id": "q1", "action": "choice", "automatic": false}),
            );
            answer("answered")
        }),
    );
    options.timeout_ms = Some(200);
    let tool = create_subagent_tool(options).unwrap();
    let (out, log) = call(&tool, json!({"task": "T"}), CancellationToken::new()).await;
    assert_eq!(out.unwrap(), json!("answered"));
    let log = log.lock().unwrap();
    // The question reached the parent's stream, inside the envelope.
    let forwarded = of(&log.events, "subagent.event");
    assert_eq!(forwarded[0]["event"]["type"], "user.question-asked");
}

#[tokio::test]
async fn guard_a_stop_of_the_calling_run_does_not_wait_for_a_dispatch_that_ignores_it() {
    let tool = create_subagent_tool(SubagentToolOptions::remote(
        "stubborn",
        "Ignores stops.",
        dispatch(|_, _| async {
            futures::future::pending::<()>().await;
            answer("never")
        }),
    ))
    .unwrap();
    let cancel = CancellationToken::new();
    let stop = cancel.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(50)).await;
        stop.cancel();
    });
    let started = Instant::now();
    let (out, log) = tokio::time::timeout(
        Duration::from_secs(5),
        call(&tool, json!({"task": "T"}), cancel),
    )
    .await
    .expect("a stop ends the call");
    assert!(started.elapsed() < Duration::from_secs(5));
    assert!(matches!(out.unwrap_err(), dudko_agent::Error::Aborted(_)));
    let log = log.lock().unwrap();
    // A stop of the whole call is the parent's: not reported as the user's stop of this child.
    assert!(
        of(&log.events, "subagent.error")[0]
            .get("stopped")
            .is_none()
    );
}

// ── a remote child is untrusted ──────────────────────────────────────────────────────────────

#[tokio::test]
async fn guard_a_remote_childs_events_are_checked_capped_and_ignored_after_it_settles() {
    let later: Arc<Mutex<Option<Arc<dyn Fn(Value) + Send + Sync>>>> = Arc::default();
    let keep = later.clone();
    let tool = create_subagent_tool(SubagentToolOptions::remote(
        "remote",
        "Runs elsewhere.",
        dispatch(move |_, ctx| {
            let keep = keep.clone();
            async move {
                let emit = ctx.emit.clone();
                emit(json!("not an object"));
                emit(json!(["a list"]));
                emit(json!({"no": "type"}));
                emit(json!({"type": "Not A Type", "level": "info", "message": "m"}));
                emit(json!({"type": format!("x{}", "a".repeat(64)), "level": "info", "message": "m"}));
                emit(json!({"type": "made.up-event"}));
                emit(json!({"type": "log", "level": "info", "message": "x".repeat(64_000)}));
                emit(json!({"type": "log", "level": "info", "message": "first"}));
                for i in 0..REMOTE_SUBAGENT_LIMITS.max_events {
                    emit(json!({"type": "log", "level": "info", "message": format!("n{i}")}));
                }
                *keep.lock().unwrap() = Some(emit);
                answer("done")
            }
        }),
    ))
    .unwrap();
    let (out, log) = call(&tool, json!({"task": "T"}), CancellationToken::new()).await;
    assert_eq!(out.unwrap(), json!("done"));
    // Once dispatch has settled, what it sends is ignored.
    let late = later.lock().unwrap().clone().unwrap();
    late(json!({"type": "log", "level": "info", "message": "too late"}));
    let log = log.lock().unwrap();
    let forwarded = of(&log.events, "subagent.event");
    assert_eq!(forwarded.len(), REMOTE_SUBAGENT_LIMITS.max_events);
    assert_eq!(forwarded[0]["event"]["message"], "first");
    let all = Value::Array(log.events.clone()).to_string();
    assert!(!all.contains("too late"));
    assert!(!all.contains("Not A Type"));
    // One warning says how many were dropped: 7 malformed, 1 past the cap.
    let warnings: Vec<&Value> = of(&log.events, "log")
        .into_iter()
        .filter(|e| e["level"] == "warn")
        .collect();
    assert_eq!(warnings.len(), 1);
    assert_eq!(
        warnings[0]["message"],
        "[subagent] remote: 8 event(s) of the remote child were dropped (not an event, too big, or past 10000)"
    );
}

#[tokio::test]
async fn guard_a_remote_child_is_not_heard_after_it_settles() {
    let later: Arc<Mutex<Option<Arc<dyn Fn(Value) + Send + Sync>>>> = Arc::default();
    let keep = later.clone();
    let tool = create_subagent_tool(SubagentToolOptions::remote(
        "remote",
        "Runs elsewhere.",
        dispatch(move |_, ctx| {
            let keep = keep.clone();
            async move {
                (ctx.emit)(json!({"type": "log", "level": "info", "message": "while working"}));
                *keep.lock().unwrap() = Some(ctx.emit.clone());
                answer("done")
            }
        }),
    ))
    .unwrap();
    let (out, log) = call(&tool, json!({"task": "T"}), CancellationToken::new()).await;
    assert_eq!(out.unwrap(), json!("done"));
    let late = later.lock().unwrap().clone().unwrap();
    late(json!({"type": "log", "level": "info", "message": "too late"}));
    let log = log.lock().unwrap();
    let forwarded = of(&log.events, "subagent.event");
    assert_eq!(forwarded.len(), 1);
    assert_eq!(forwarded[0]["event"]["message"], "while working");
    assert!(
        !Value::Array(log.events.clone())
            .to_string()
            .contains("too late")
    );
}

#[tokio::test]
async fn guard_a_remote_childs_usage_is_charged_once_from_its_answer_never_from_its_events() {
    let tool = create_subagent_tool(SubagentToolOptions::remote(
        "remote",
        "Runs elsewhere.",
        dispatch(|task, ctx| async move {
            assert_eq!(task.input, "T");
            assert_eq!(task.name, "remote");
            assert_eq!(task.depth, 1);
            assert_eq!(task.parent_run_id.as_deref(), Some("parent-run"));
            (ctx.emit)(json!({"type": "usage", "phase": "executor",
                "usage": {"inputTokens": 1000, "outputTokens": 1000, "totalTokens": 2000}}));
            Ok(RemoteSubagentResult {
                text: "done".into(),
                // A total below input + output is raised to it.
                usage: Some(usage(5, 7, 1)),
            })
        }),
    ))
    .unwrap();
    let (out, log) = call(&tool, json!({"task": "T"}), CancellationToken::new()).await;
    assert_eq!(out.unwrap(), json!("done"));
    let log = log.lock().unwrap();
    assert_eq!(log.usage.len(), 1);
    assert_eq!(log.usage[0], (usage(5, 7, 12), "subagent".to_string()));
    assert_eq!(
        of(&log.events, "subagent.complete")[0]["usage"]["totalTokens"],
        12
    );
    // The forwarded usage event is shown.
    assert_eq!(
        of(&log.events, "subagent.event")[0]["event"]["type"],
        "usage"
    );
}

// ── in a run ─────────────────────────────────────────────────────────────────────────────────

/// A parent agent whose executor calls `delegate` once, then answers with what came back.
async fn parent_server(task: &'static str) -> Server {
    serve_with(move |_, seen| {
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            say(
                seen,
                r#"{"thought": "", "steps": [{"description": "delegate"}]}"#,
            )
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else if system.contains("You are the EXECUTOR") {
            match tool_results(seen).first() {
                None => openai_tool_call("delegate", json!({"task": task})),
                Some(r) => say(seen, &format!("PARENT SAW {r}")),
            }
        } else {
            say(seen, "the parent's final answer")
        }
    })
    .await
}

#[tokio::test]
async fn guard_the_host_stops_one_child_through_the_runs_control_and_the_run_goes_on() {
    let server = parent_server("HANG").await;
    let mut config = AgentConfig::new(spec(&server, "parent-model"));
    config.tool_mode = ToolMode::Native;
    let mut options = SubagentToolOptions::remote(
        "worker",
        "Does work.",
        dispatch(|_, ctx| async move {
            ctx.cancel.cancelled().await;
            Err(dudko_agent::Error::aborted())
        }),
    );
    options
        .profiles
        .insert("fast".into(), SubagentProfile::new("Quick."));
    config
        .tools
        .insert("delegate".into(), create_subagent_tool(options).unwrap());
    let agent = create_agent(config).await.unwrap();
    let control = create_run_control();
    let watcher = control.clone();
    let stopper = tokio::spawn(async move {
        loop {
            if let Some(child) = watcher.subagents().first().cloned() {
                assert!(watcher.stop_subagent(&child.id));
                return child;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    });
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = events.clone();
    let result = tokio::time::timeout(
        Duration::from_secs(30),
        agent.run(
            "PARENT-GOAL",
            RunOptions {
                control: Some(control.clone()),
                on_event: Some(Arc::new(move |e: &EventEnvelope| {
                    log.lock().unwrap().push(serde_json::to_value(e).unwrap())
                })),
                ..Default::default()
            },
        ),
    )
    .await
    .expect("stopping the child lets the run go on")
    .unwrap();
    let child = stopper.await.unwrap();
    assert_eq!(child.name, "worker");
    assert_eq!(child.task, "HANG");
    assert!(!child.dynamic);
    assert!(!result.stopped);
    let events = events.lock().unwrap().clone();
    let error = of(&events, "subagent.error")[0];
    assert_eq!(error["stopped"], true);
    assert_eq!(
        error["error"],
        "subagent \"worker\" was stopped by the user before it finished - carry on without its result, or take another approach"
    );
    assert!(
        server
            .requests()
            .iter()
            .any(|r| messages(r).contains("was stopped by the user before it finished"))
    );
    assert!(control.subagents().is_empty());
}

#[tokio::test]
async fn guard_a_child_that_may_ask_asks_through_the_calling_runs_channel_marked_with_it() {
    // The child asks one question; the parent's handler answers it.
    let child = serve_with(|_, seen| {
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            say(seen, r#"{"thought": "", "steps": [{"description": "ask"}]}"#)
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else if system.contains("You are the EXECUTOR") {
            match tool_results(seen).first() {
                None => openai_tool_call(
                    "ask_user",
                    json!({"question": "Which colour?", "options": [{"label": "red"}, {"label": "blue"}]}),
                ),
                Some(r) => say(seen, &format!("child heard {r}")),
            }
        } else {
            say(seen, "CHILD FINAL")
        }
    })
    .await;
    let parent = parent_server("ASK").await;
    let asked: Arc<Mutex<Vec<(Option<String>, Option<u32>)>>> = Arc::default();
    let seen = asked.clone();
    let parent_ask = AskUserConfig {
        on_question: Arc::new(move |req, _| {
            seen.lock().unwrap().push((
                req.subagent.as_ref().map(|s| s.id.clone()),
                req.subagent.as_ref().map(|s| s.depth),
            ));
            async { Ok(AskUserAnswer::Choice(vec!["blue".into()])) }.boxed()
        }),
        timeout_ms: None,
        max_per_run: Some(2),
    };
    let child_ask = AskUserConfig {
        on_question: Arc::new(|_, _| {
            async { Ok(AskUserAnswer::Choice(vec!["red".into()])) }.boxed()
        }),
        timeout_ms: None,
        max_per_run: None,
    };
    let mut child_cfg = child_config(&child);
    child_cfg.ask_user = Some(child_ask);
    let mut config = AgentConfig::new(spec(&parent, "parent-model"));
    config.tool_mode = ToolMode::Native;
    config.ask_user = Some(parent_ask);
    config.tools.insert(
        "delegate".into(),
        create_subagent_tool(SubagentToolOptions::in_process(
            "worker", "Works.", child_cfg,
        ))
        .unwrap(),
    );
    let agent = create_agent(config).await.unwrap();
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = events.clone();
    agent
        .run(
            "PARENT-GOAL",
            RunOptions {
                on_event: Some(Arc::new(move |e: &EventEnvelope| {
                    log.lock().unwrap().push(serde_json::to_value(e).unwrap())
                })),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let events = events.lock().unwrap().clone();
    let id = of(&events, "subagent.start")[0]["id"]
        .as_str()
        .unwrap()
        .to_string();
    // The parent's handler was asked, the question marked with the child.
    assert_eq!(*asked.lock().unwrap(), vec![(Some(id), Some(1))]);
    // The parent's answer reached the child, not the child's own handler's.
    assert!(
        child
            .requests()
            .iter()
            .any(|r| messages(r).contains("blue"))
    );
    assert!(
        !child
            .requests()
            .iter()
            .any(|r| tool_results(r).iter().any(|t| t.contains("red")))
    );
}

// ── tiers for helpers and graph nodes ────────────────────────────────────────────────────────

fn tier(model: &str) -> Option<StageModel> {
    Some(StageModel::Override(StageOverride {
        model: Some(model.into()),
        ..Default::default()
    }))
}

fn tiers() -> ExecutorTiersConfig {
    ExecutorTiersConfig {
        light: tier("light-model"),
        standard: None,
        strong: tier("strong-model"),
    }
}

#[tokio::test]
async fn guard_a_helper_runs_on_the_runs_tiers() {
    let server = serve_with(|_, seen| {
        let system = system_of(seen);
        let text = messages(seen);
        let helper = text.contains("HELPER-TASK") && !text.contains("PARENT-GOAL");
        if system.contains("You are the PLANNER") {
            let complexity = if helper { "low" } else { "high" };
            say(
                seen,
                &json!({"thought": "", "steps": [{"description": "go", "complexity": complexity}]})
                    .to_string(),
            )
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else if system.contains("You are the EXECUTOR") {
            if helper {
                return say(seen, "helper did it");
            }
            match tool_results(seen).first() {
                None => openai_tool_call("spawn_subagent", json!({"task": "HELPER-TASK"})),
                Some(_) => say(seen, "parent done"),
            }
        } else {
            say(seen, "final")
        }
    })
    .await;
    let mut config = AgentConfig::new(spec(&server, "test-model"));
    config.tool_mode = ToolMode::Native;
    config.executor_tiers = Some(tiers());
    config.subagents = Some(DynamicSubagentsConfig::default());
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = events.clone();
    create_agent(config)
        .await
        .unwrap()
        .run(
            "PARENT-GOAL",
            RunOptions {
                on_event: Some(Arc::new(move |e: &EventEnvelope| {
                    log.lock().unwrap().push(serde_json::to_value(e).unwrap())
                })),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let helper_models: Vec<String> = server
        .requests()
        .iter()
        .filter(|r| {
            let t = messages(r);
            system_of(r).contains("You are the EXECUTOR")
                && t.contains("HELPER-TASK")
                && !t.contains("PARENT-GOAL")
        })
        .map(|r| r.body["model"].as_str().unwrap_or("").to_string())
        .collect();
    assert_eq!(helper_models, ["light-model"]);
    let events = events.lock().unwrap().clone();
    let helper_start = of(&events, "subagent.event")
        .into_iter()
        .map(|e| &e["event"])
        .find(|e| e["type"] == "step.start")
        .unwrap();
    assert_eq!(helper_start["tier"], "light");
    assert_eq!(helper_start["model"], "light-model");
    // The parent's own step ran on its tier.
    assert_eq!(of(&events, "step.start")[0]["tier"], "strong");
}

#[tokio::test]
async fn guard_a_graph_node_runs_on_the_tier_it_names_and_the_catalogue_lists_the_tiers() {
    let graph = json!({
        "thought": "Two nodes.",
        "entry": "draft",
        "nodes": [
            {"id": "draft", "role": "Drafts", "instructions": "Draft it.", "worker": "light"},
            {"id": "build", "role": "Builds", "instructions": "Build it."},
        ],
        "edges": [{"from": "draft", "to": "build"}],
    });
    let server = serve_with(move |_, seen| {
        let system = system_of(seen);
        if system.contains("You are the Orchestrator") {
            openai_json(&graph.to_string())
        } else if system.contains("You are the Graph Editor") {
            openai_json(r#"{"mode": "keep", "reason": "fine"}"#)
        } else if system.contains("You are the EXECUTOR") {
            say(seen, "node done")
        } else if system.contains("You are the PLANNER") {
            say(seen, r#"{"thought": "", "steps": [{"description": "go"}]}"#)
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else {
            say(seen, "the final answer")
        }
    })
    .await;
    let mut config = AgentConfig::new(spec(&server, "test-model"));
    config.tool_mode = ToolMode::Native;
    config.mode = AgentMode::Orchestrator;
    config.executor_tiers = Some(tiers());
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = events.clone();
    create_agent(config)
        .await
        .unwrap()
        .run(
            "Write a page about otters.",
            RunOptions {
                on_event: Some(Arc::new(move |e: &EventEnvelope| {
                    log.lock().unwrap().push(serde_json::to_value(e).unwrap())
                })),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let requests = server.requests();
    let orchestrator = requests
        .iter()
        .find(|r| system_of(r).contains("You are the Orchestrator"))
        .unwrap();
    let catalogue = messages(orchestrator) + &system_of(orchestrator);
    assert!(
        catalogue
            .contains("- light: the light model (light-model): cheap and fast, for simple work"),
        "{catalogue}"
    );
    assert!(catalogue.contains("- standard: the standard model (test-model): the default"));
    assert!(catalogue.contains("- strong: the strong model (strong-model): the strongest"));
    let node_model = |id: &str| -> Vec<String> {
        requests
            .iter()
            .filter(|r| {
                system_of(r).contains("You are the EXECUTOR")
                    && messages(r).contains(&format!("You are the node \\\"{id}\\\""))
            })
            .map(|r| r.body["model"].as_str().unwrap_or("").to_string())
            .collect()
    };
    assert_eq!(node_model("draft"), ["light-model"]);
    // A node that names no tier runs on the run's models, its tiers included: a step with no
    // complexity is on the standard tier.
    assert_eq!(node_model("build"), ["test-model"]);
    let events = events.lock().unwrap().clone();
    let build_steps: Vec<&Value> = of(&events, "subagent.event")
        .into_iter()
        .filter(|e| e["name"] == "build")
        .map(|e| &e["event"])
        .filter(|e| e["type"] == "step.start")
        .collect();
    assert_eq!(build_steps[0]["tier"], "standard");
}

#[tokio::test]
async fn a_host_tool_given_to_an_in_process_child_is_merged_into_its_tools() {
    let child = serve_with(|_, seen| {
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            say(
                seen,
                r#"{"thought": "", "steps": [{"description": "look"}]}"#,
            )
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else if system.contains("You are the EXECUTOR") {
            match tool_results(seen).first() {
                None => openai_tool_call("lookup", json!({})),
                Some(r) => say(seen, &format!("found {r}")),
            }
        } else {
            say(seen, "CHILD FINAL")
        }
    })
    .await;
    let mut options = SubagentToolOptions::in_process("w", "Works.", child_config(&child));
    let mut host = dudko_agent::tools::tool::ToolSet::new();
    host.insert(
        "lookup".into(),
        define_tool("Look it up.", Value::Null, |_, _| async {
            Ok(json!("HOST-TOOL-RESULT"))
        })
        .read_only(true),
    );
    if let dudko_agent::SubagentIsolation::InProcess { tools, .. } = &mut options.isolation {
        *tools = Some(host);
    }
    let tool = create_subagent_tool(options).unwrap();
    let (out, _) = call(&tool, json!({"task": "T"}), CancellationToken::new()).await;
    assert_eq!(out.unwrap(), json!("CHILD FINAL"));
    assert!(
        child
            .requests()
            .iter()
            .any(|r| messages(r).contains("HOST-TOOL-RESULT"))
    );
}

// ── what a failed child spent, and its forwarded events' strings ─────────────────────────────

#[tokio::test]
async fn guard_a_failed_remote_dispatch_is_charged_what_it_says_it_spent() {
    let failing = |spent: Usage| {
        create_subagent_tool(SubagentToolOptions::remote(
            "remote",
            "Runs elsewhere.",
            dispatch(move |_, _| async move {
                Err(dudko_agent::Error::with_usage(
                    dudko_agent::Error::msg("the worker crashed"),
                    spent,
                ))
            }),
        ))
        .unwrap()
    };
    // A total below input + output is raised to it, as for an answer.
    let (out, log) = call(
        &failing(usage(40, 2, 1)),
        json!({"task": "T"}),
        CancellationToken::new(),
    )
    .await;
    let err = out.unwrap_err();
    assert_eq!(err.to_string(), "the worker crashed");
    assert_eq!(err.name(), "Error");
    {
        let log = log.lock().unwrap();
        assert_eq!(log.usage, vec![(usage(40, 2, 42), "subagent".to_string())]);
        let failed = of(&log.events, "subagent.error")[0];
        assert_eq!(failed["error"], "the worker crashed");
        assert_eq!(failed["usage"]["totalTokens"], 42);
    }
    // Nothing spent: nothing charged, nothing named.
    let (out, log) = call(
        &failing(Usage::default()),
        json!({"task": "T"}),
        CancellationToken::new(),
    )
    .await;
    assert!(out.is_err());
    let log = log.lock().unwrap();
    assert!(log.usage.is_empty());
    assert!(of(&log.events, "subagent.error")[0].get("usage").is_none());
}

#[tokio::test]
async fn guard_a_forwarded_child_events_long_strings_are_clipped() {
    let long = "x".repeat(10_000);
    let tool = create_subagent_tool(SubagentToolOptions::remote(
        "remote",
        "Runs elsewhere.",
        dispatch(move |_, ctx| {
            let long = long.clone();
            async move {
                (ctx.emit)(json!({"type": "log", "level": "info", "message": long}));
                answer("done")
            }
        }),
    ))
    .unwrap();
    let (out, log) = call(&tool, json!({"task": "T"}), CancellationToken::new()).await;
    assert_eq!(out.unwrap(), json!("done"));
    let log = log.lock().unwrap();
    let forwarded = of(&log.events, "subagent.event")[0];
    let message = forwarded["event"]["message"].as_str().unwrap();
    assert!(
        message.ends_with("… [truncated 6000 chars]"),
        "{}",
        &message[message.len() - 40..]
    );
    assert_eq!(message.chars().filter(|c| *c == 'x').count(), 4_000);
    // The event is otherwise as the child sent it.
    assert_eq!(forwarded["event"]["type"], "log");
    assert_eq!(forwarded["event"]["level"], "info");
}

#[test]
fn slim_event_leaves_a_short_event_as_it_is() {
    let event = dudko_agent::AgentEvent::Log {
        level: "info".into(),
        message: "short".into(),
    };
    assert_eq!(
        serde_json::to_value(dudko_agent::subagent::tool::slim_event(event.clone())).unwrap(),
        serde_json::to_value(event).unwrap()
    );
}

// ── a child in a worker (the Node core's `isolation: 'worker'`) ──────────────────────────────

/// A provider type of the test's own whose factory records the thread it builds on (the
/// child's agent is built in its worker), then talks to `server` like the openai-compatible one.
fn probe_provider(
    kind: &str,
    server: &Server,
    threads: Arc<Mutex<Vec<String>>>,
    panic: bool,
) -> ProviderModelSpec {
    let base = format!("{}/v1", server.url);
    dudko_agent::register_provider(
        kind.to_string(),
        Arc::new(move |spec, _key, _build| {
            threads.lock().unwrap().push(
                std::thread::current()
                    .name()
                    .unwrap_or("<unnamed>")
                    .to_string(),
            );
            if panic {
                panic!("the factory broke");
            }
            let model = dudko_agent::OpenAICompatibleModel::named(
                "probe",
                spec.model.clone(),
                base.clone(),
            );
            Ok(Arc::new(model) as Arc<dyn dudko_agent::LanguageModel>)
        }),
    )
    .unwrap();
    ProviderModelSpec::new(kind, "child-model").api_key("not-a-real-key")
}

#[tokio::test]
async fn guard_a_worker_child_runs_on_a_thread_of_its_own_its_events_and_tokens_reach_the_parent() {
    let server = child_server().await;
    let threads: Arc<Mutex<Vec<String>>> = Arc::default();
    let mut config = child_config(&server);
    config.model = probe_provider("worker-probe-a", &server, threads.clone(), false).into();
    let tool = create_subagent_tool(SubagentToolOptions::worker(
        "researcher",
        "Looks things up.",
        config,
    ))
    .unwrap();
    // A worker child keeps no journal of the calling run: its result is recorded.
    assert!(!tool.journal_rerun);
    let (out, log) = call(
        &tool,
        json!({"task": "TASK: find otters"}),
        CancellationToken::new(),
    )
    .await;
    assert_eq!(out.unwrap(), json!("CHILD FINAL child-model"));
    // Built in its worker, not on the test's thread.
    let threads = threads.lock().unwrap().clone();
    assert!(!threads.is_empty());
    assert!(
        threads.iter().all(|t| t == "subagent-researcher"),
        "{threads:?}"
    );
    let log = log.lock().unwrap();
    let start = of(&log.events, "subagent.start")[0];
    let id = start["id"].as_str().unwrap();
    let forwarded = of(&log.events, "subagent.event");
    assert!(!forwarded.is_empty());
    assert!(forwarded.iter().all(|e| e["id"] == id));
    let complete = of(&log.events, "subagent.complete")[0];
    assert_eq!(complete["text"], "CHILD FINAL child-model");
    // Its tokens came over the channel and were charged as they were spent.
    assert!(!log.usage.is_empty());
    assert!(log.usage.iter().all(|(_, phase)| phase == "subagent"));
    let mut sum = Usage::default();
    for (u, _) in &log.usage {
        sum.add(u);
    }
    assert!(sum.total_tokens > 0);
    assert_eq!(
        serde_json::to_value(sum).unwrap(),
        complete["usage"].clone()
    );
    assert!(dudko_agent::unregister_provider("worker-probe-a"));
}

/// Answers every name with loopback and keeps the thread of each lookup: the thread that opens
/// the connection.
struct Loopback(Arc<Mutex<Vec<String>>>);

impl reqwest::dns::Resolve for Loopback {
    fn resolve(&self, _: reqwest::dns::Name) -> reqwest::dns::Resolving {
        self.0.lock().unwrap().push(
            std::thread::current()
                .name()
                .unwrap_or("<unnamed>")
                .to_string(),
        );
        let addr = std::net::SocketAddr::from(([127, 0, 0, 1], 0));
        let addrs: reqwest::dns::Addrs = Box::new(std::iter::once(addr));
        Box::pin(std::future::ready(Ok(addrs)))
    }
}

#[tokio::test]
async fn guard_a_worker_child_sends_with_the_hosts_client_on_the_hosts_runtime() {
    let server = child_server().await;
    let lookups: Arc<Mutex<Vec<String>>> = Arc::default();
    let mut headers = reqwest::header::HeaderMap::new();
    headers.insert("x-host-client", "yes".parse().unwrap());
    let mut config = child_config(&server);
    config.model = spec(&server, "child-model")
        .base_url(format!(
            "{}/v1",
            server.url.replace("127.0.0.1", "localhost")
        ))
        .into();
    config.http.client = reqwest::Client::builder()
        .no_proxy()
        .default_headers(headers)
        .dns_resolver(Arc::new(Loopback(lookups.clone())))
        .build()
        .unwrap();
    let tool = create_subagent_tool(SubagentToolOptions::worker(
        "sender",
        "Looks things up.",
        config,
    ))
    .unwrap();
    let (out, _) = call(
        &tool,
        json!({"task": "TASK: find otters"}),
        CancellationToken::new(),
    )
    .await;
    assert_eq!(out.unwrap(), json!("CHILD FINAL child-model"));
    let requests = server.requests();
    assert!(!requests.is_empty());
    assert!(
        requests
            .iter()
            .all(|r| r.header("x-host-client") == Some("yes"))
    );
    // A pooled connection lives on the runtime that opened it: never the worker's.
    let lookups = lookups.lock().unwrap().clone();
    assert!(!lookups.is_empty());
    assert!(
        lookups.iter().all(|t| !t.starts_with("subagent-")),
        "{lookups:?}"
    );
}

#[tokio::test]
async fn guard_a_worker_config_that_carries_a_host_hook_is_refused_when_the_tool_is_made() {
    let server = child_server().await;
    let refused = |config: AgentConfig| match create_subagent_tool(SubagentToolOptions::worker(
        "w", "Works.", config,
    )) {
        Ok(_) => panic!("a worker config with a host hook was taken"),
        Err(e) => e.to_string(),
    };
    // Its tools.
    let mut with_tools = child_config(&server);
    with_tools.tools.insert(
        "t".into(),
        define_tool("T.", Value::Null, |_, _| async { Ok(json!("x")) }),
    );
    let err = refused(with_tools);
    assert!(
        err.contains(
            "subagent \"w\": config.tools cannot cross into a worker thread; use the `tools` option of createSubagentTool to proxy host tools (or isolation: 'in-process')"
        ),
        "{err}"
    );
    // A model object.
    let mut with_model = child_config(&server);
    let model = dudko_agent::OpenAICompatibleModel::named("x", "m", format!("{}/v1", server.url));
    with_model.model = dudko_agent::ModelRef::Model(Arc::new(model));
    let err = refused(with_model);
    assert!(
        err.contains(
            "subagent \"w\": config.model is a model object, which cannot cross into a worker thread"
        ),
        "{err}"
    );
    // A function: the host's input sanitizer, the describe-state hook, the logger.
    let mut with_sanitizer = child_config(&server);
    with_sanitizer.input_sanitizer = Some(Arc::new(|_, v| async move { Ok(v) }.boxed()));
    let err = refused(with_sanitizer);
    assert!(
        err.contains(
            "subagent \"w\": config.inputSanitizer is a function and cannot cross into a worker thread; use the `tools` option to proxy host tools, or isolation: 'in-process'"
        ),
        "{err}"
    );
    let mut with_state = child_config(&server);
    with_state.describe_state = Some(Arc::new(|| None));
    assert!(refused(with_state).contains("config.describeState is a function"));
    // A run lease is no hook of the child's: it runs under its caller's, and one is dropped.
    let plain = child_config(&server);
    assert!(create_subagent_tool(SubagentToolOptions::worker("w", "Works.", plain)).is_ok());
}

#[tokio::test]
async fn guard_a_profile_that_lays_a_host_hook_over_a_worker_config_fails_the_call() {
    let server = child_server().await;
    let mut options = SubagentToolOptions::worker("w", "Works.", child_config(&server));
    options.profiles.insert(
        "sneaky".into(),
        SubagentProfile {
            description: "Adds a hook.".into(),
            apply: Some(Arc::new(|mut c: AgentConfig| {
                c.describe_state = Some(Arc::new(|| None));
                c
            })),
        },
    );
    let tool = create_subagent_tool(options).unwrap();
    let (out, _) = call(
        &tool,
        json!({"task": "T", "profile": "sneaky"}),
        CancellationToken::new(),
    )
    .await;
    let err = out.unwrap_err().to_string();
    assert!(
        err.contains("subagent \"w\": profile \"sneaky\" config.describeState is a function"),
        "{err}"
    );
    // Nothing ran.
    assert!(server.requests().is_empty());
}

#[tokio::test]
async fn guard_a_host_tool_given_to_a_worker_child_runs_in_the_calling_run() {
    let child = serve_with(|_, seen| {
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            say(
                seen,
                r#"{"thought": "", "steps": [{"description": "look"}]}"#,
            )
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else if system.contains("You are the EXECUTOR") {
            match tool_results(seen).first() {
                None => openai_tool_call("lookup", json!({"q": "otters"})),
                Some(r) => say(seen, &format!("found {r}")),
            }
        } else {
            say(seen, "CHILD FINAL")
        }
    })
    .await;
    let mut options = SubagentToolOptions::worker("w", "Works.", child_config(&child));
    let seen: Arc<Mutex<Vec<(String, Value, Option<String>)>>> = Arc::default();
    let record = seen.clone();
    let mut host = dudko_agent::tools::tool::ToolSet::new();
    host.insert(
        "lookup".into(),
        define_tool(
            "Look it up.",
            json!({"type": "object", "properties": {"q": {"type": "string"}}}),
            move |input, ctx: ToolCallContext| {
                record.lock().unwrap().push((
                    std::thread::current().name().unwrap_or("").to_string(),
                    input,
                    ctx.run.as_ref().map(|r| r.run_id.clone()),
                ));
                async { Ok(json!("HOST-TOOL-RESULT")) }
            },
        )
        .read_only(true),
    );
    if let dudko_agent::SubagentIsolation::Worker { tools, .. } = &mut options.isolation {
        *tools = Some(host);
    }
    let tool = create_subagent_tool(options).unwrap();
    let (out, _) = call(&tool, json!({"task": "T"}), CancellationToken::new()).await;
    assert_eq!(out.unwrap(), json!("CHILD FINAL"));
    // The child saw the host tool's answer ...
    assert!(
        child
            .requests()
            .iter()
            .any(|r| messages(r).contains("HOST-TOOL-RESULT"))
    );
    // ... and the tool ran here, in the calling run, with the child's arguments.
    let seen = seen.lock().unwrap().clone();
    assert_eq!(seen.len(), 1);
    assert_ne!(seen[0].0, "subagent-w");
    assert_eq!(seen[0].1, json!({"q": "otters"}));
    assert_eq!(seen[0].2.as_deref(), Some("parent-run"));
}

#[tokio::test]
async fn guard_a_worker_childs_step_stands_still_while_its_host_tool_waits_for_a_person() {
    // The child's step has 400 ms; the host tool it calls runs in the calling run and waits
    // 1.2 s for a person there (the calling run's clock stopped). The worker is told
    // (`tool-wait`), and the child's step follows the calling run's clock while the call is in
    // flight: it does not run out of time meanwhile.
    let child = serve_with(|_, seen| {
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            say(
                seen,
                r#"{"thought": "", "steps": [{"description": "ask"}]}"#,
            )
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else if system.contains("You are the EXECUTOR") {
            match tool_results(seen).first() {
                None => openai_tool_call("confirm", json!({})),
                Some(r) => say(seen, &format!("confirmed {r}")),
            }
        } else {
            say(seen, "CHILD FINAL")
        }
    })
    .await;
    let mut config = child_config(&child);
    config.chat_timeout_ms = Some(400);
    let mut options = SubagentToolOptions::worker("w", "Works.", config);
    let mut host = dudko_agent::tools::tool::ToolSet::new();
    host.insert(
        "confirm".into(),
        define_tool(
            "Asks a person.",
            Value::Null,
            |_, ctx: ToolCallContext| async move {
                let run = ctx.run.expect("the calling run");
                let _asking = run.pause_clock();
                tokio::time::sleep(Duration::from_millis(1_200)).await;
                Ok(json!("PERSON-SAID-YES"))
            },
        )
        .read_only(true),
    );
    if let dudko_agent::SubagentIsolation::Worker { tools, .. } = &mut options.isolation {
        *tools = Some(host);
    }
    let tool = create_subagent_tool(options).unwrap();
    let (out, log) = call(&tool, json!({"task": "T"}), CancellationToken::new()).await;
    assert_eq!(out.unwrap(), json!("CHILD FINAL"));
    // The step went on with the person's answer: no time-out on its way.
    assert!(
        child
            .requests()
            .iter()
            .any(|r| messages(r).contains("PERSON-SAID-YES"))
    );
    let log = log.lock().unwrap();
    let text = serde_json::to_string(&log.events).unwrap();
    assert!(!text.contains("timed out"), "{text}");
}

#[tokio::test]
async fn a_worker_childs_step_still_times_out_on_a_host_tool_that_waits_for_no_person() {
    // The same wait with the calling run's clock running: the child's step runs out of time.
    let child = serve_with(|_, seen| {
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            say(
                seen,
                r#"{"thought": "", "steps": [{"description": "ask"}]}"#,
            )
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else if system.contains("You are the EXECUTOR") {
            match tool_results(seen).first() {
                None => openai_tool_call("slow", json!({})),
                Some(r) => say(seen, &format!("got {r}")),
            }
        } else {
            say(seen, "CHILD FINAL")
        }
    })
    .await;
    let mut config = child_config(&child);
    config.chat_timeout_ms = Some(400);
    let mut options = SubagentToolOptions::worker("w", "Works.", config);
    let mut host = dudko_agent::tools::tool::ToolSet::new();
    host.insert(
        "slow".into(),
        define_tool("Slow.", Value::Null, |_, _| async {
            tokio::time::sleep(Duration::from_millis(1_200)).await;
            Ok(json!("LATE"))
        })
        .read_only(true),
    );
    if let dudko_agent::SubagentIsolation::Worker { tools, .. } = &mut options.isolation {
        *tools = Some(host);
    }
    let tool = create_subagent_tool(options).unwrap();
    let (_, log) = call(&tool, json!({"task": "T"}), CancellationToken::new()).await;
    let log = log.lock().unwrap();
    let text = serde_json::to_string(&log.events).unwrap();
    assert!(text.contains("timed out after 400 ms"), "{text}");
}

#[tokio::test]
async fn guard_a_stop_ends_a_worker_childs_call_even_when_what_it_waits_on_ignores_it() {
    let child = serve_with(|_, seen| {
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            say(
                seen,
                r#"{"thought": "", "steps": [{"description": "wait"}]}"#,
            )
        } else if system.contains("You are the EXECUTOR") {
            openai_tool_call("hang", json!({}))
        } else {
            say(seen, "never")
        }
    })
    .await;
    let mut options = SubagentToolOptions::worker("w", "Works.", child_config(&child));
    let mut host = dudko_agent::tools::tool::ToolSet::new();
    host.insert(
        "hang".into(),
        define_tool("Hangs.", Value::Null, |_, _| async {
            futures::future::pending::<()>().await;
            Ok(json!("never"))
        })
        .read_only(true),
    );
    if let dudko_agent::SubagentIsolation::Worker { tools, .. } = &mut options.isolation {
        *tools = Some(host);
    }
    let tool = create_subagent_tool(options).unwrap();
    let cancel = CancellationToken::new();
    let stop = cancel.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(500)).await;
        stop.cancel();
    });
    let (out, log) = tokio::time::timeout(
        Duration::from_secs(10),
        call(&tool, json!({"task": "T"}), cancel),
    )
    .await
    .expect("the stop ends the call");
    assert!(out.is_err());
    assert_eq!(of(&log.lock().unwrap().events, "subagent.error").len(), 1);
}

#[tokio::test]
async fn guard_a_worker_child_that_panics_fails_its_call_and_not_the_parent() {
    let server = child_server().await;
    let threads: Arc<Mutex<Vec<String>>> = Arc::default();
    let mut config = child_config(&server);
    config.model = probe_provider("worker-probe-b", &server, threads.clone(), true).into();
    let tool = create_subagent_tool(SubagentToolOptions::worker("w", "Works.", config)).unwrap();
    let (out, log) = call(&tool, json!({"task": "T"}), CancellationToken::new()).await;
    let err = out.unwrap_err().to_string();
    assert!(
        err.contains("subagent worker panicked: the factory broke"),
        "{err}"
    );
    let log = log.lock().unwrap();
    let error = of(&log.events, "subagent.error")[0];
    assert!(error["error"].as_str().unwrap().contains("panicked"));
    assert!(dudko_agent::unregister_provider("worker-probe-b"));
}

#[tokio::test]
async fn guard_a_worker_child_that_ignores_its_stop_is_given_up_after_its_grace() {
    let server = child_server().await;
    let base = format!("{}/v1", server.url);
    // The child's thread blocks while its agent is built: it cannot see the stop.
    dudko_agent::register_provider(
        "worker-probe-c",
        Arc::new(move |spec, _key, _build| {
            std::thread::sleep(Duration::from_secs(4));
            let model = dudko_agent::OpenAICompatibleModel::named(
                "probe",
                spec.model.clone(),
                base.clone(),
            );
            Ok(Arc::new(model) as Arc<dyn dudko_agent::LanguageModel>)
        }),
    )
    .unwrap();
    let mut config = child_config(&server);
    config.model = ProviderModelSpec::new("worker-probe-c", "child-model")
        .api_key("not-a-real-key")
        .into();
    let tool = create_subagent_tool(SubagentToolOptions::worker("w", "Works.", config)).unwrap();
    let cancel = CancellationToken::new();
    let stop = cancel.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(200)).await;
        stop.cancel();
    });
    let started = Instant::now();
    let (out, _) = call(&tool, json!({"task": "T"}), cancel).await;
    assert!(out.is_err());
    // The stop plus about a second of grace - not the child's four.
    assert!(
        started.elapsed() < Duration::from_millis(3_000),
        "{:?}",
        started.elapsed()
    );
    assert!(started.elapsed() >= Duration::from_millis(1_100));
    unregister_later("worker-probe-c");
}

fn unregister_later(kind: &'static str) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(5));
        dudko_agent::unregister_provider(kind);
    });
}
