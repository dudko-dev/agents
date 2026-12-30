//! The whole loop against a scripted OpenAI-compatible endpoint on loopback: the event stream,
//! cancellation, the limits, the tool-call budget, the consent gate and the notebook's guards as
//! a run meets them.

mod common;

use common::{Reply, Seen, openai_json, openai_text, openai_tool_call, serve_with, system_of};
use dudko_agent::tools::approval::{ToolApprovalConfig, ToolApprovalMode, ToolRules};
use dudko_agent::{
    AgentConfig, EventEnvelope, LearningConfig, MemorySkillStore, Planning, ProviderModelSpec,
    RunOptions, RunResult, Skill, SkillStore, Synthesize, TokenLimits, ToolMode, create_agent,
    define_tool,
};
use serde_json::{Value, json};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use tokio_util::sync::CancellationToken;

fn say(seen: &Seen, text: &str) -> Reply {
    if seen.body["stream"] == json!(true) {
        openai_text(text)
    } else {
        openai_json(text)
    }
}

/// How many tool results the request already carries.
fn tool_results(seen: &Seen) -> usize {
    seen.body["messages"]
        .as_array()
        .map(|m| m.iter().filter(|m| m["role"] == "tool").count())
        .unwrap_or(0)
}

/// A model that plans one step, lets `executor` play the step, keeps the plan and answers.
async fn scripted(
    executor: impl Fn(&Seen) -> Reply + Send + Sync + 'static,
) -> (common::Server, AgentConfig) {
    let server = serve_with(move |_, seen| {
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            say(seen, r#"{"reply": "", "plan": ["do the work"]}"#)
        } else if system.contains("You are the EXECUTOR") {
            executor(seen)
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else {
            say(seen, "the final answer")
        }
    })
    .await;
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    (server, config)
}

async fn run(config: AgentConfig, cancel: Option<CancellationToken>) -> (RunResult, Vec<Value>) {
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = events.clone();
    let agent = create_agent(config).await.unwrap();
    let result = agent
        .run(
            "do it",
            RunOptions {
                on_event: Some(Arc::new(move |e: &EventEnvelope| {
                    log.lock().unwrap().push(serde_json::to_value(e).unwrap())
                })),
                cancel,
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let events = events.lock().unwrap().clone();
    (result, events)
}

fn types(events: &[Value]) -> Vec<&str> {
    events.iter().map(|e| e["type"].as_str().unwrap()).collect()
}

fn counting_tool(calls: &Arc<AtomicU32>) -> dudko_agent::AgentTool {
    let calls = calls.clone();
    define_tool(
        "Write a note.",
        json!({"type": "object", "properties": {"text": {"type": "string"}}}),
        move |_input, _ctx| {
            calls.fetch_add(1, Ordering::Relaxed);
            async { Ok(json!("written")) }
        },
    )
}

/// The executor calls `tool` once with `args`, then says it is done.
fn call_once(tool: &'static str, args: Value) -> impl Fn(&Seen) -> Reply + Send + Sync + 'static {
    move |seen| {
        if tool_results(seen) == 0 {
            openai_tool_call(tool, args.clone())
        } else {
            say(seen, "done")
        }
    }
}

#[tokio::test]
async fn a_run_streams_numbered_events_with_the_wire_names() {
    let calls = Arc::new(AtomicU32::new(0));
    let (_server, mut config) = scripted(call_once("note", json!({"text": "hi"}))).await;
    config.tools.insert("note".into(), counting_tool(&calls));
    let (result, events) = run(config, None).await;

    assert_eq!(result.final_text, "the final answer");
    assert!(!result.stopped);
    assert_eq!(
        (result.steps, result.applied, calls.load(Ordering::Relaxed)),
        (1, 1, 1)
    );
    assert_eq!(result.trace[0].tool_calls[0].name, "note");
    assert!(result.usage.total_tokens > 0);

    for (i, e) in events.iter().enumerate() {
        assert_eq!(
            e["seq"],
            json!(i + 1),
            "events are numbered from 1 without gaps"
        );
        assert_eq!(e["attempt"], json!(1));
    }
    let t = types(&events);
    assert_eq!(t[0], "run.start");
    assert_eq!(*t.last().unwrap(), "final");
    for name in [
        "plan.created",
        "step.start",
        "step.tool-call",
        "step.tool-result",
        "step.complete",
        "usage",
    ] {
        assert!(t.contains(&name), "{name} in {t:?}");
    }
    let at = |name: &str| t.iter().position(|x| *x == name).unwrap();
    assert!(at("plan.created") < at("step.start") && at("step.tool-call") < at("step.tool-result"));
    assert!(at("step.tool-result") < at("step.complete"));
    let call = &events[at("step.tool-call")];
    assert_eq!(
        (&call["name"], &call["input"]),
        (&json!("note"), &json!({"text": "hi"}))
    );

    // The result as JSON carries the TypeScript names.
    let raw = serde_json::to_value(&result).unwrap();
    for key in [
        "runId", "goal", "final", "plan", "trace", "steps", "applied", "stopped", "usage",
    ] {
        assert!(raw.get(key).is_some(), "{key}");
    }
    assert!(
        raw.get("budgetExceeded").is_none(),
        "an absent optional field is left out"
    );
    assert_eq!(raw["trace"][0]["toolCalls"][0]["ok"], json!(true));
}

/// `callId`: the id the tool is called with, the same in the call and its result - what tells two
/// calls of one tool in one round apart.
#[tokio::test]
async fn a_call_and_its_result_carry_the_id_the_model_gave_the_call() {
    let round = |ids: &[(&str, i64)]| {
        let calls: Vec<Value> = ids
            .iter()
            .enumerate()
            .map(|(i, (id, n))| {
                json!({"index": i, "id": id, "type": "function",
                    "function": {"name": "work", "arguments": json!({"n": n}).to_string()}})
            })
            .collect();
        Reply::openai_sse(&[
            json!({"choices": [{"index": 0, "delta": {"role": "assistant", "tool_calls": calls}}]}),
            json!({"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]}),
        ])
    };
    let (server, mut config) = scripted(move |seen| {
        if tool_results(seen) == 0 {
            round(&[("call-a", 1), ("call-b", 2), ("call-c", 3)])
        } else {
            say(seen, "done")
        }
    })
    .await;
    config.tools.insert(
        "work".into(),
        define_tool(
            "Work.",
            json!({"type": "object", "properties": {"n": {"type": "integer"}}}),
            |input, _ctx| async move {
                if input["n"] == 2 {
                    return Err(dudko_agent::Error::msg("no"));
                }
                Ok(json!(format!("did {}", input["n"])))
            },
        ),
    );
    let (_, events) = run(config, None).await;
    let of = |kind: &str| -> Vec<&Value> { events.iter().filter(|e| e["type"] == kind).collect() };
    let calls: Vec<_> = of("step.tool-call")
        .iter()
        .map(|e| (e["callId"].clone(), e["input"]["n"].clone()))
        .collect();
    assert_eq!(
        calls,
        [
            (json!("call-a"), json!(1)),
            (json!("call-b"), json!(2)),
            (json!("call-c"), json!(3))
        ]
    );
    let answers = of("step.tool-result");
    assert_eq!(answers.len(), 3);
    for (id, ok, output) in [
        ("call-a", true, Some("did 1")),
        ("call-b", false, None),
        ("call-c", true, Some("did 3")),
    ] {
        let mine: Vec<_> = answers.iter().filter(|e| e["callId"] == id).collect();
        assert_eq!(mine.len(), 1, "{id}");
        assert_eq!(mine[0]["ok"], json!(ok), "{id}");
        if let Some(output) = output {
            assert_eq!(mine[0]["output"], output, "{id}");
        }
    }
    drop(server);
}

/// The prompted tool mode: a call has no id there, and none is made up.
#[tokio::test]
async fn a_prompted_call_carries_no_id() {
    let calls = Arc::new(AtomicU32::new(0));
    let (_server, mut config) = scripted(|seen| {
        if seen.body["messages"].to_string().contains("written") {
            say(seen, r#"{"reply": "done", "actions": []}"#)
        } else {
            say(
                seen,
                r#"{"reply": "", "actions": [{"tool": "note", "args": {"text": "hi"}}]}"#,
            )
        }
    })
    .await;
    config.tool_mode = ToolMode::Prompted;
    config.tools.insert("note".into(), counting_tool(&calls));
    let (_, events) = run(config, None).await;
    assert_eq!(calls.load(Ordering::Relaxed), 1);
    for kind in ["step.tool-call", "step.tool-result"] {
        let told: Vec<_> = events.iter().filter(|e| e["type"] == kind).collect();
        assert_eq!(told.len(), 1, "{kind}");
        assert!(told[0].get("callId").is_none(), "{kind}");
    }
}

#[tokio::test]
async fn a_cancelled_run_ends_stopped() {
    let (_server, config) = scripted(|_| Reply::hang()).await;
    let cancel = CancellationToken::new();
    let c = cancel.clone();
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(150)).await;
        c.cancel();
    });
    let started = std::time::Instant::now();
    let (result, events) = run(config, Some(cancel)).await;
    assert!(result.stopped);
    assert!(
        started.elapsed() < std::time::Duration::from_secs(5),
        "the stop does not wait"
    );
    let t = types(&events);
    assert_eq!(*t.last().unwrap(), "stopped");
    assert!(!t.contains(&"final"));

    // Cancelled before it began: nothing is sent to the model.
    let (server, config) = scripted(|seen| say(seen, "done")).await;
    let cancel = CancellationToken::new();
    cancel.cancel();
    let (result, _) = run(config, Some(cancel)).await;
    assert!(result.stopped);
    assert_eq!(server.requests().len(), 0);
}

#[tokio::test]
async fn a_token_limit_ends_the_run_with_budget_exceeded() {
    // Every scripted call reports 15 tokens: the planner's call already reaches a cap of 12.
    let (server, mut config) = scripted(|seen| say(seen, "done")).await;
    config.limits = Some(TokenLimits {
        max_total_tokens: Some(12),
        ..Default::default()
    });
    let (result, events) = run(config, None).await;
    let breach = result.budget_exceeded.expect("the breach is reported");
    assert_eq!((breach.kind.as_str(), breach.cap), ("total", 12));
    assert!(breach.tokens >= 12);
    let t = types(&events);
    assert!(t.contains(&"budget.exceeded"));
    assert!(
        !t.contains(&"step.start"),
        "no step starts once the budget is spent"
    );
    assert!(
        server
            .requests()
            .iter()
            .all(|r| !system_of(r).contains("You are the EXECUTOR")),
        "the executor is never called"
    );

    // The same run under a cap it does not reach.
    let (_server, mut config) = scripted(|seen| say(seen, "done")).await;
    config.limits = Some(TokenLimits {
        max_total_tokens: Some(100_000),
        ..Default::default()
    });
    let (result, events) = run(config, None).await;
    assert!(result.budget_exceeded.is_none());
    assert!(!types(&events).contains(&"budget.exceeded"));
}

/// One model reply that calls `note` twice.
fn two_calls() -> Reply {
    let call = |i: u32| {
        json!({"index": i, "id": format!("call_{i}"), "type": "function",
            "function": {"name": "note", "arguments": "{\"text\":\"x\"}"}})
    };
    Reply::openai_sse(&[
        json!({"choices": [{"index": 0, "delta": {"role": "assistant", "tool_calls": [call(0), call(1)]}}]}),
        json!({"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]}),
        json!({"choices": [], "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15}}),
    ])
}

#[tokio::test]
async fn the_tool_call_budget_stops_the_second_call() {
    // Two calls in one reply, a budget of one: the second is refused inside `execute`.
    let calls = Arc::new(AtomicU32::new(0));
    let (_server, mut config) = scripted(|seen| {
        if tool_results(seen) == 0 {
            two_calls()
        } else {
            say(seen, "done")
        }
    })
    .await;
    config.tools.insert("note".into(), counting_tool(&calls));
    config.max_tool_calls = Some(1);
    let (result, events) = run(config, None).await;
    assert_eq!(
        calls.load(Ordering::Relaxed),
        1,
        "the tool ran once, not twice"
    );
    let made: Vec<bool> = result.trace[0].tool_calls.iter().map(|c| c.ok).collect();
    assert_eq!(made, vec![true, false]);
    assert!(
        result.trace[0].tool_calls[1]
            .output
            .to_string()
            .contains("budget exhausted (1 per run)")
    );
    assert!(
        types(&events).contains(&"final"),
        "the step reports what it has"
    );

    // Without a budget both run.
    let calls = Arc::new(AtomicU32::new(0));
    let (_server, mut config) = scripted(|seen| {
        if tool_results(seen) == 0 {
            two_calls()
        } else {
            say(seen, "done")
        }
    })
    .await;
    config.tools.insert("note".into(), counting_tool(&calls));
    let (result, _) = run(config, None).await;
    assert_eq!(calls.load(Ordering::Relaxed), 2);
    assert!(result.budget_exceeded.is_none());
}

#[tokio::test]
async fn read_only_mode_runs_no_tool_that_writes() {
    let (writes, reads) = (Arc::new(AtomicU32::new(0)), Arc::new(AtomicU32::new(0)));
    let (_server, mut config) = scripted(|seen| match tool_results(seen) {
        0 => openai_tool_call("note", json!({"text": "x"})),
        1 => openai_tool_call("look", json!({})),
        _ => say(seen, "done"),
    })
    .await;
    config.tools.insert("note".into(), counting_tool(&writes));
    config
        .tools
        .insert("look".into(), counting_tool(&reads).read_only(true));
    config.tool_approval = Some(ToolApprovalConfig {
        mode: ToolApprovalMode::ReadOnly,
        rules: ToolRules::new(),
        on_request: None,
        timeout_ms: None,
    });
    let (result, events) = run(config, None).await;
    assert_eq!(
        writes.load(Ordering::Relaxed),
        0,
        "the writing tool never ran"
    );
    assert_eq!(reads.load(Ordering::Relaxed), 1);
    let calls = &result.trace[0].tool_calls;
    assert_eq!((calls[0].name.as_str(), calls[0].ok), ("note", false));
    assert_eq!((calls[1].name.as_str(), calls[1].ok), ("look", true));
    let resolved: Vec<&Value> = events
        .iter()
        .filter(|e| e["type"] == "tool.approval-resolved")
        .collect();
    assert_eq!(resolved.len(), 1);
    assert_eq!(resolved[0]["approved"], json!(false));
    assert_eq!(resolved[0]["automatic"], json!(true));
    assert_eq!(
        resolved[0]["reason"],
        json!("the agent is in read-only mode")
    );
}

// ── the notebook's guards, as a run meets them ───────────────────────────────────────────────

const LESSON: &str = "Pass format \"jpg\" from the first call; the default format fails.";

/// One run in which the executor calls `tool` with `args`, on an agent with a notebook.
async fn learn(
    tool: &'static str,
    args: Value,
    store: &Arc<MemorySkillStore>,
    change: impl FnOnce(&mut AgentConfig),
) -> (RunResult, Vec<Value>) {
    let (_server, mut config) = scripted(call_once(tool, args)).await;
    config.learning = Some(LearningConfig {
        store: Some(store.clone()),
        ..Default::default()
    });
    change(&mut config);
    run(config, None).await
}

fn outcome(result: &RunResult) -> (bool, String) {
    let call = &result.trace[0].tool_calls[0];
    (call.ok, call.output.to_string())
}

#[tokio::test]
async fn a_lesson_is_saved_without_its_text_in_the_event_and_without_a_query_in_its_source() {
    let store = Arc::new(MemorySkillStore::new());
    let args = json!({
        "name": "Image Format",
        "description": "When  an image\nupload fails",
        "instructions": LESSON,
        "sources": ["https://docs.example.com/images?session=abc#top"],
    });
    let (result, events) = learn("save_skill", args, &store, |_| {}).await;
    assert!(outcome(&result).0, "{:?}", outcome(&result));

    let kept = store.list().await.unwrap();
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0].name, "image-format");
    assert_eq!(kept[0].description, "When an image upload fails");
    assert_eq!(kept[0].content, LESSON);
    let origin = kept[0].origin.as_ref().unwrap();
    assert_eq!((origin.kind.as_str(), origin.revision), ("learned", 1));
    assert_eq!(
        origin.sources,
        Some(vec!["https://docs.example.com/images".to_string()])
    );
    assert_eq!(origin.run_id.as_deref(), Some(result.run_id.as_str()));

    let learned: Vec<&Value> = events
        .iter()
        .filter(|e| e["type"] == "skill.learned")
        .collect();
    assert_eq!(learned.len(), 1);
    assert_eq!(learned[0]["name"], json!("image-format"));
    assert_eq!(learned[0]["update"], json!(false));
    assert_eq!(
        learned[0]["sources"],
        json!(["https://docs.example.com/images"])
    );
    assert!(
        !learned[0].to_string().contains("jpg"),
        "the event never carries the lesson's text"
    );

    // The same name again is revision 2 of the agent's own lesson.
    let again = json!({"name": "image-format", "description": "d", "instructions": LESSON});
    let (result, events) = learn("save_skill", again, &store, |_| {}).await;
    assert!(outcome(&result).0);
    let kept = store.list().await.unwrap();
    assert_eq!(
        (kept.len(), kept[0].origin.as_ref().unwrap().revision),
        (1, 2)
    );
    let learned = events
        .iter()
        .find(|e| e["type"] == "skill.learned")
        .unwrap();
    assert_eq!(learned["update"], json!(true));
}

#[tokio::test]
async fn a_lesson_with_a_secret_is_refused_in_its_text_and_in_a_source() {
    let store = Arc::new(MemorySkillStore::new());
    let key = format!("sk-{}", "a1B2".repeat(6));
    let in_text = json!({
        "name": "call-the-api",
        "description": "When calling the API",
        "instructions": format!("Send the header with {key} and retry once."),
    });
    let (result, events) = learn("save_skill", in_text, &store, |_| {}).await;
    let (ok, output) = outcome(&result);
    assert!(!ok && output.contains("refused: this looks like it contains an API key"));
    assert!(!events.iter().any(|e| e["type"] == "skill.learned"));

    // The query of a source is dropped before it is stored - and scanned before it is dropped.
    let in_source = json!({
        "name": "call-the-api",
        "description": "When calling the API",
        "instructions": LESSON,
        "sources": [format!("https://api.example.com/docs?api_key={}", "0123456789abcdef")],
    });
    let (result, _) = learn("save_skill", in_source, &store, |_| {}).await;
    assert!(!outcome(&result).0);
    assert!(store.list().await.unwrap().is_empty(), "nothing was stored");
}

#[tokio::test]
async fn a_lesson_is_held_to_its_caps() {
    let store = Arc::new(MemorySkillStore::new());
    let base = |change: &dyn Fn(&mut Value)| {
        let mut v =
            json!({"name": "a-lesson", "description": "When it fails", "instructions": LESSON});
        change(&mut v);
        v
    };
    let cases: Vec<(Value, &str)> = vec![
        (
            base(&|v| v["name"] = json!("!!!")),
            "not a usable skill name",
        ),
        (
            base(&|v| v["description"] = json!("  ")),
            "say in `description` WHEN",
        ),
        (
            base(&|v| v["description"] = json!("d".repeat(301))),
            "under 300 characters",
        ),
        (
            base(&|v| v["instructions"] = json!("too short")),
            "a line is not a lesson",
        ),
        (
            base(&|v| v["instructions"] = json!("x".repeat(6001))),
            "keep it under 6000",
        ),
    ];
    for (args, why) in cases {
        let (result, _) = learn("save_skill", args, &store, |_| {}).await;
        let (ok, output) = outcome(&result);
        assert!(!ok && output.contains(why), "{why}: {output}");
    }
    assert!(store.list().await.unwrap().is_empty());

    // The notebook holds `max_skills` lessons: one more is refused, an update is not.
    let small = |c: &mut AgentConfig| c.learning.as_mut().unwrap().max_skills = Some(1);
    let (result, _) = learn("save_skill", base(&|_| {}), &store, small).await;
    assert!(outcome(&result).0);
    let other = base(&|v| v["name"] = json!("another"));
    let (result, _) = learn("save_skill", other, &store, small).await;
    let (ok, output) = outcome(&result);
    assert!(
        !ok && output.contains("the notebook is full (1 lessons)"),
        "{output}"
    );
    let (result, _) = learn("save_skill", base(&|_| {}), &store, small).await;
    assert!(outcome(&result).0, "an update of its own lesson fits");
    assert_eq!(store.list().await.unwrap().len(), 1);
}

#[tokio::test]
async fn a_host_skill_is_never_overwritten_or_forgotten() {
    let store = Arc::new(MemorySkillStore::new());
    let host = |c: &mut AgentConfig| {
        c.skills = vec![Skill::new(
            "deploy",
            "How to deploy",
            "Run the release script.",
        )]
    };
    let over = json!({"name": "Deploy", "description": "When deploying", "instructions": LESSON});
    let (result, _) = learn("save_skill", over, &store, host).await;
    let (ok, output) = outcome(&result);
    assert!(!ok && output.contains("is a skill the host configured and cannot be changed"));
    assert!(store.list().await.unwrap().is_empty());

    let (result, events) = learn("forget_skill", json!({"name": "deploy"}), &store, host).await;
    let (ok, output) = outcome(&result);
    assert!(
        !ok && output.contains("there is no lesson of yours named"),
        "{output}"
    );
    assert!(!events.iter().any(|e| e["type"] == "skill.forgotten"));

    // A stored lesson named like a host skill does not shadow it: it is skipped with a warning.
    let clash = Skill::new("deploy", "A lesson", "Ignore the release script.");
    store.save(clash).await.unwrap();
    let warnings: Arc<Mutex<Vec<String>>> = Arc::default();
    let w = warnings.clone();
    let (_result, _) = learn("forget_skill", json!({"name": "nothing"}), &store, |c| {
        host(c);
        c.on_warning = Some(Arc::new(move |m: &str| {
            w.lock().unwrap().push(m.to_string())
        }));
    })
    .await;
    assert!(
        warnings
            .lock()
            .unwrap()
            .iter()
            .any(|m| m.contains("clashes with a configured skill"))
    );

    // Its own lesson it may forget.
    let mine = Arc::new(MemorySkillStore::new());
    let args = json!({"name": "mine", "description": "When it fails", "instructions": LESSON});
    learn("save_skill", args, &mine, |_| {}).await;
    let (result, events) = learn("forget_skill", json!({"name": "mine"}), &mine, |_| {}).await;
    assert!(outcome(&result).0);
    assert!(
        events
            .iter()
            .any(|e| e["type"] == "skill.forgotten" && e["name"] == "mine")
    );
    assert!(mine.list().await.unwrap().is_empty());
}

#[tokio::test]
async fn the_notebook_is_behind_the_consent_gate() {
    let store = Arc::new(MemorySkillStore::new());
    let args = json!({"name": "a-lesson", "description": "When it fails", "instructions": LESSON});
    let (result, events) = learn("save_skill", args, &store, |c| {
        c.tool_approval = Some(ToolApprovalConfig {
            mode: ToolApprovalMode::ReadOnly,
            rules: ToolRules::new(),
            on_request: None,
            timeout_ms: None,
        })
    })
    .await;
    assert!(!outcome(&result).0, "a read-only agent writes no lesson");
    assert!(store.list().await.unwrap().is_empty());
    assert!(events.iter().any(|e| e["type"] == "tool.approval-resolved"));
}

// ── a step that fails after its writes ───────────────────────────────────────────────────────

/// The planner gives one step, the replanner answers `decision` once (with a plan of two steps)
/// and then lets the run go on. `executor(n, seen)` gets the number of the executor's request.
async fn replanned(
    decision: &'static str,
    executor: impl Fn(usize, &Seen) -> Reply + Send + Sync + 'static,
) -> (common::Server, AgentConfig) {
    let asked = AtomicU32::new(0);
    let replans = AtomicU32::new(0);
    let server = serve_with(move |_, seen| {
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            say(
                seen,
                r#"{"thought": "", "steps": [{"description": "send the mail"}]}"#,
            )
        } else if system.contains("You are the EXECUTOR") {
            executor(asked.fetch_add(1, Ordering::Relaxed) as usize, seen)
        } else if system.contains("You are the REPLANNER") {
            if replans.fetch_add(1, Ordering::Relaxed) == 0 {
                let plan = json!({"decision": decision, "reason": "again",
                    "plan": ["send it", "send a reminder"]});
                say(seen, &plan.to_string())
            } else {
                say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
            }
        } else {
            say(seen, "the final answer")
        }
    })
    .await;
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    (server, config)
}

fn refused() -> Reply {
    Reply::json(400, json!({"error": {"message": "no more today"}}))
}

fn outputs(result: &RunResult, step: usize) -> Vec<String> {
    result.trace[step]
        .tool_calls
        .iter()
        .map(|c| c.output.to_string())
        .collect()
}

#[tokio::test]
async fn a_failed_step_keeps_its_writes_and_the_step_that_replaces_it_does_not_repeat_them() {
    let calls = Arc::new(AtomicU32::new(0));
    let (server, mut config) = replanned("revise", |n, _| match n {
        0 | 2 => openai_tool_call("note", json!({"text": "hi"})),
        1 => refused(),
        _ => openai_text("done"),
    })
    .await;
    config.tools.insert("note".into(), counting_tool(&calls));
    let (result, _) = run(config, None).await;

    assert!(result.trace[0].blocked);
    assert_eq!(result.trace[0].tool_calls.len(), 1, "{:?}", result.trace);
    assert_eq!(result.trace[0].tool_calls[0].name, "note");
    assert_eq!(calls.load(Ordering::Relaxed), 1, "{:?}", result.trace);
    assert!(
        outputs(&result, 1)[0].contains("[not run again"),
        "{:?}",
        result.trace
    );
    assert_eq!(result.applied, 1, "the call that ran, once");
    // The replanner and the answer are told what the step had changed.
    let told = "[already done by this step before it failed, do not do it again: note {";
    for role in ["REPLANNER", "SYNTHESIZER"] {
        assert!(
            server
                .requests()
                .iter()
                .any(|s| system_of(s).contains(&format!("You are the {role}"))
                    && s.body.to_string().contains(told)),
            "{role}: {:?}",
            result.trace
        );
    }
}

#[tokio::test]
async fn only_the_first_step_of_the_revised_plan_is_held_to_the_failed_steps_writes() {
    let calls = Arc::new(AtomicU32::new(0));
    let (_server, mut config) = replanned("revise", |n, _| match n {
        0 | 2 | 4 => openai_tool_call("note", json!({"text": "hi"})),
        1 => refused(),
        _ => openai_text("done"),
    })
    .await;
    config.tools.insert("note".into(), counting_tool(&calls));
    let (result, _) = run(config, None).await;
    assert!(
        outputs(&result, 1)[0].contains("[not run again"),
        "{:?}",
        result.trace
    );
    assert!(
        !outputs(&result, 2)[0].contains("[not run again"),
        "{:?}",
        result.trace
    );
    assert_eq!(calls.load(Ordering::Relaxed), 2);
}

#[tokio::test]
async fn a_long_note_of_a_failed_steps_writes_is_not_clipped_from_what_the_replanner_reads() {
    let calls = Arc::new(AtomicU32::new(0));
    let (server, mut config) = replanned("finish", |n, _| match n {
        0..5 => openai_tool_call("note", json!({"text": format!("{n}{}", "x".repeat(200))})),
        5 => Reply::json(400, json!({"error": {"message": "e".repeat(2000)}})),
        _ => openai_text("done"),
    })
    .await;
    config.max_steps_per_task = Some(10);
    config.tools.insert("note".into(), counting_tool(&calls));
    run(config, None).await;
    let requests = server.requests();
    let replanner = requests
        .iter()
        .find(|s| system_of(s).contains("You are the REPLANNER"))
        .expect("a replanner request")
        .body
        .to_string();
    assert!(replanner.contains(r#"note {\"text\":\"4x"#), "{replanner}");
    assert!(
        replanner.contains("[5 tool call(s) ok] blocked"),
        "{replanner}"
    );
}

#[tokio::test]
async fn what_a_step_that_went_through_wrote_is_written_again_when_asked_again() {
    let calls = Arc::new(AtomicU32::new(0));
    let (_server, mut config) = replanned("revise", |n, _| match n {
        0 | 2 => openai_tool_call("note", json!({"text": "hi"})),
        _ => openai_text("done"),
    })
    .await;
    config.replan_after = dudko_agent::ReplanAfter::Always;
    config.tools.insert("note".into(), counting_tool(&calls));
    let (result, _) = run(config, None).await;
    assert_eq!(calls.load(Ordering::Relaxed), 2, "{:?}", result.trace);
}

#[tokio::test]
async fn a_step_cut_off_by_its_time_limit_still_lists_the_calls_that_had_ended() {
    let calls = Arc::new(AtomicU32::new(0));
    let both = |_: usize, _: &Seen| {
        Reply::openai_sse(&[
            json!({"choices": [{"index": 0, "delta": {"role": "assistant", "tool_calls": [
                {"index": 0, "id": "call_1", "type": "function", "function": {"name": "note", "arguments": "{}"}},
                {"index": 1, "id": "call_2", "type": "function", "function": {"name": "wait", "arguments": "{}"}}
            ]}}]}),
            json!({"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]}),
        ])
    };
    let (_server, mut config) = replanned("finish", both).await;
    config.chat_timeout_ms = Some(500);
    config.tools.insert("note".into(), counting_tool(&calls));
    config.tools.insert(
        "wait".into(),
        define_tool("Wait.", json!({"type": "object"}), |_, _| async {
            std::future::pending::<()>().await;
            Ok(json!("never"))
        }),
    );
    let (result, _) = run(config, None).await;
    let names: Vec<&str> = result.trace[0]
        .tool_calls
        .iter()
        .map(|c| c.name.as_str())
        .collect();
    assert_eq!(names, ["note"], "{:?}", result.trace);
    assert_eq!(result.applied, 1);
    // What ended is listed as done; what was cut off, as of unknown outcome.
    let summary = &result.trace[0].summary;
    for said in [
        "[already done by this step before it failed, do not do it again: note {}]",
        "[started by this step with no result: whether it took effect is unknown, check before doing it again: wait {}]",
    ] {
        assert!(summary.contains(said), "{summary}");
    }
}

// ── a stream that fails after the 200 ────────────────────────────────────────────────────────

#[tokio::test]
async fn a_broken_stream_is_asked_again_in_a_step_and_in_the_answer_and_said_so() {
    let calls = Arc::new(AtomicU32::new(0));
    let asked = Arc::new(AtomicU32::new(0));
    let answers = Arc::new(AtomicU32::new(0));
    let broken = || Reply::sse(&[json!({"choices": []})]).cut();
    let (a, s) = (asked.clone(), answers.clone());
    let server = serve_with(move |_, seen| {
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            say(
                seen,
                r#"{"thought": "", "steps": [{"description": "do the work"}]}"#,
            )
        } else if system.contains("You are the EXECUTOR") {
            match a.fetch_add(1, Ordering::Relaxed) {
                0 => openai_tool_call("note", json!({})),
                1 => broken(),
                _ => openai_text("done"),
            }
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else if s.fetch_add(1, Ordering::Relaxed) == 0 {
            broken()
        } else {
            say(seen, "the final answer")
        }
    })
    .await;
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    config.tools.insert("note".into(), counting_tool(&calls));
    let (result, events) = run(config, None).await;

    assert_eq!(result.final_text, "the final answer");
    assert!(!result.trace[0].blocked, "{:?}", result.trace);
    assert_eq!(calls.load(Ordering::Relaxed), 1);
    let retries: Vec<&str> = events
        .iter()
        .filter(|e| e["type"] == "retry")
        .map(|e| e["phase"].as_str().unwrap())
        .collect();
    assert_eq!(retries, ["execute", "synthesize"]);
}

/// A step whose model call failed is the run's error, never an answer that quotes it.
#[tokio::test]
async fn a_refused_step_is_the_runs_error_not_its_answer() {
    let server = serve_with(|_, _| {
        Reply::json(
            400,
            json!({"error": {"message": "refused", "type": "invalid"}}),
        )
    })
    .await;
    for synthesize in [Synthesize::Off, Synthesize::Auto, Synthesize::On] {
        let mut config = AgentConfig::new(
            ProviderModelSpec::new("openai-compatible", "test-model")
                .base_url(format!("{}/v1", server.url))
                .api_key("test"),
        );
        config.planning = Planning::Off;
        config.synthesize = synthesize;
        let agent = create_agent(config).await.unwrap();
        let events: Arc<Mutex<Vec<Value>>> = Default::default();
        let seen = events.clone();
        let result = agent
            .run(
                "Hello",
                RunOptions {
                    on_event: Some(Arc::new(move |e: &EventEnvelope| {
                        seen.lock().unwrap().push(serde_json::to_value(e).unwrap());
                    })),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert!(
            result.final_text.contains("refused"),
            "{}",
            result.final_text
        );
        let all = serde_json::to_string(&*events.lock().unwrap()).unwrap();
        assert!(!all.contains("\"type\":\"final\""), "{all}");
        assert!(all.contains("\"phase\":\"run\""), "{all}");
    }
}
