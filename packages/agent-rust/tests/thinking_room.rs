//! A thinking model on a server whose own limit is small (some answer 256 tokens when asked for
//! no limit) and that returns its reasoning as text, with no count of reasoning tokens: the call
//! made again, and the step that was cut off before it wrote a word (the web core's
//! `budgets.test.ts` / `direct-answer.test.ts`, the Dart port's `thinking_room_test.dart`). Over
//! real sockets.

mod common;

use common::{Reply, Seen, serve_with, system_of};
use dudko_agent::config::{output_cap_notice, stage_output_cap};
use dudko_agent::subagent::DynamicSubagentsConfig;
use dudko_agent::thinking::{Stage, ThinkingConfig};
use dudko_agent::{
    AgentConfig, AgentMode, CompactionConfig, EventEnvelope, MemoryRunStore, PerCallLimits,
    Planning, ProviderModelSpec, RunOptions, RunResult, Synthesize, TokenLimits, ToolMode,
    WhenThinking, create_agent, defer_result, define_tool,
};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};

/// One scripted reply: its text, the reasoning a server returns as text, a tool call, and
/// whether the output limit cut it off. The usage counts no reasoning tokens.
#[derive(Default, Clone, Copy)]
struct Said {
    text: &'static str,
    reasoning: &'static str,
    tool: Option<&'static str>,
    /// The tool call's arguments (`{}` when empty).
    args: &'static str,
    cut: bool,
}

const SILENT: Said = Said {
    text: "",
    reasoning: "",
    tool: None,
    args: "",
    cut: true,
};

fn text(text: &'static str) -> Said {
    Said {
        text,
        ..Default::default()
    }
}

fn reply(seen: &Seen, said: Said) -> Reply {
    let finish = match (said.cut, said.tool) {
        (true, _) => "length",
        (false, Some(_)) => "tool_calls",
        _ => "stop",
    };
    let usage = json!({"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15});
    let mut message = json!({"role": "assistant", "content": said.text});
    if !said.reasoning.is_empty() {
        message["reasoning_content"] = json!(said.reasoning);
    }
    if let Some(name) = said.tool {
        message["tool_calls"] = json!([{"index": 0, "id": "call_1", "type": "function",
            "function": {"name": name, "arguments": if said.args.is_empty() { "{}" } else { said.args }}}]);
    }
    if seen.body["stream"] == json!(true) {
        Reply::openai_sse(&[
            json!({"choices": [{"index": 0, "delta": message}]}),
            json!({"choices": [{"index": 0, "delta": {}, "finish_reason": finish}]}),
            json!({"choices": [], "usage": usage}),
        ])
    } else {
        Reply::json(
            200,
            json!({"choices": [{"index": 0, "message": message, "finish_reason": finish}],
                "usage": usage}),
        )
    }
}

fn stage_of(seen: &Seen) -> &'static str {
    let system = system_of(seen);
    if system.contains("You are the PLANNER") {
        "planner"
    } else if system.contains("You are the EXECUTOR") {
        "executor"
    } else if system.contains("You are the REPLANNER") {
        "replanner"
    } else {
        "synthesizer"
    }
}

/// The cap a request carries (`Null`: none was sent).
fn cap_of(seen: &Seen) -> Value {
    seen.body["max_tokens"].clone()
}

fn tool_results(seen: &Seen) -> usize {
    seen.body["messages"]
        .as_array()
        .map(|m| m.iter().filter(|m| m["role"] == "tool").count())
        .unwrap_or(0)
}

fn caps(server: &common::Server, stage: &str) -> Vec<Value> {
    server
        .requests()
        .iter()
        .filter(|r| stage_of(r) == stage)
        .map(cap_of)
        .collect()
}

fn stages(server: &common::Server) -> Vec<&'static str> {
    server.requests().iter().map(stage_of).collect()
}

async fn serve(
    pick: impl Fn(&Seen) -> Said + Send + Sync + 'static,
) -> (common::Server, AgentConfig) {
    let server = serve_with(move |_, seen| reply(seen, pick(seen))).await;
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    (server, config)
}

/// A run without a planner: one step, whose own words are the answer.
fn one_step(config: &mut AgentConfig) {
    config.planning = Planning::Off;
    config.synthesize = Synthesize::Auto;
}

fn lookup() -> dudko_agent::AgentTool {
    define_tool(
        "Look something up.",
        json!({"type": "object", "properties": {}}),
        |_input, _ctx| async { Ok(json!("sunny")) },
    )
    .read_only(true)
}

async fn run(agent: &dudko_agent::Agent, goal: &str) -> (RunResult, Vec<Value>) {
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = events.clone();
    let result = agent
        .run(
            goal,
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
    (result, events)
}

fn of_type<'a>(events: &'a [Value], name: &str) -> Vec<&'a Value> {
    events.iter().filter(|e| e["type"] == name).collect()
}

const NO_PLAN: &str = r#"{"thought": "ok", "steps": []}"#;

// ── a call counts as reasoning ───────────────────────────────────────────────────────────────

#[tokio::test]
async fn a_plan_cut_off_with_its_reasoning_returned_as_text_is_made_again() {
    let (server, config) = serve(|seen| match stage_of(seen) {
        "planner" if !cap_of(seen).is_null() => Said {
            text: r#"{"thought": "I w"#,
            reasoning: "Let me think.",
            cut: true,
            ..Default::default()
        },
        "planner" => text(NO_PLAN),
        _ => text("Done."),
    })
    .await;
    let agent = create_agent(config).await.unwrap();
    let (result, events) = run(&agent, "hello").await;
    assert_eq!(result.final_text, "Done.");
    assert_eq!(caps(&server, "planner"), [json!(800), Value::Null]);
    assert_eq!(of_type(&events, "retry").len(), 1);
}

#[tokio::test]
async fn a_plan_cut_off_before_a_word_is_made_again() {
    let (server, config) = serve(|seen| match stage_of(seen) {
        "planner" if !cap_of(seen).is_null() => SILENT,
        "planner" => text(NO_PLAN),
        _ => text("Done."),
    })
    .await;
    let agent = create_agent(config).await.unwrap();
    let (result, _) = run(&agent, "hello").await;
    assert_eq!(result.final_text, "Done.");
    assert_eq!(caps(&server, "planner"), [json!(800), Value::Null]);
}

#[tokio::test]
async fn an_answer_that_never_began_is_asked_for_again_without_the_cap() {
    let (server, config) = serve(|seen| match stage_of(seen) {
        "planner" => text(NO_PLAN),
        _ if !cap_of(seen).is_null() => SILENT,
        _ => text("Hello."),
    })
    .await;
    let agent = create_agent(config).await.unwrap();
    let (result, _) = run(&agent, "hello").await;
    assert_eq!(result.final_text, "Hello.");
    assert_eq!(caps(&server, "synthesizer"), [json!(3000), Value::Null]);
}

/// The web core's rule: a call seen to reason marks its stage, cut off or not.
#[tokio::test]
async fn a_stage_seen_to_reason_has_no_default_cap_from_then_on() {
    let (server, config) = serve(|seen| match stage_of(seen) {
        "planner" => text(NO_PLAN),
        _ => Said {
            text: "Done.",
            reasoning: "Let me think.",
            ..Default::default()
        },
    })
    .await;
    let agent = create_agent(config).await.unwrap();
    run(&agent, "hello").await;
    run(&agent, "again").await;
    assert_eq!(caps(&server, "synthesizer"), [json!(3000), Value::Null]);
    assert_eq!(caps(&server, "planner"), [json!(800), json!(800)]);
}

// ── a step the default cap cut off before it wrote a word ────────────────────────────────────

async fn a_silent_step_is_made_again(mode: ToolMode) {
    let (server, mut config) = serve(|seen| {
        if cap_of(seen).is_null() {
            text("I can search and write.")
        } else {
            SILENT
        }
    })
    .await;
    one_step(&mut config);
    config.tool_mode = mode;
    config.tools.insert("lookup".into(), lookup());
    let agent = create_agent(config).await.unwrap();
    let (result, events) = run(&agent, "What can you do?").await;
    assert_eq!(result.final_text, "I can search and write.");
    assert_eq!(stages(&server), ["executor", "executor"]);
    let seen = caps(&server, "executor");
    assert!(!seen[0].is_null(), "the first call had the default cap");
    assert!(seen[1].is_null(), "the repeat has none");
    let retries = of_type(&events, "retry");
    assert_eq!(retries.len(), 1);
    assert_eq!(retries[0]["phase"], "execute");
    let why = retries[0]["error"].as_str().unwrap();
    assert!(
        why.starts_with("[executor] the model's output was cut off at 1200 tokens"),
        "{why}"
    );
    assert!(
        why.contains("before it wrote anything: repeating the step without the default cap"),
        "{why}"
    );
    // Both calls are counted.
    assert_eq!(result.usage.total_tokens, 30);
    // The stage stays uncapped for this agent: the next run is one call.
    let (next, _) = run(&agent, "And?").await;
    assert_eq!(next.final_text, "I can search and write.");
    assert_eq!(server.requests().len(), 3);
}

#[tokio::test]
async fn a_step_cut_off_before_it_wrote_anything_is_made_again() {
    a_silent_step_is_made_again(ToolMode::Native).await;
}

#[tokio::test]
async fn a_prompted_step_cut_off_before_it_wrote_anything_is_made_again() {
    a_silent_step_is_made_again(ToolMode::Prompted).await;
}

async fn a_step_cut_off_again_is_the_runs_error(limits: Option<TokenLimits>, calls: usize) {
    let (server, mut config) = serve(|_| SILENT).await;
    one_step(&mut config);
    config.limits = limits;
    let agent = create_agent(config).await.unwrap();
    let (result, events) = run(&agent, "What can you do?").await;
    let answer = result.final_text.as_str();
    assert!(
        answer.starts_with("[executor] the model's output was cut off"),
        "{answer}"
    );
    assert!(!answer.contains("Step produced no output"), "{answer}");
    assert!(!answer.contains("check what is really there"), "{answer}");
    assert!(of_type(&events, "final").is_empty());
    let errors = of_type(&events, "error");
    assert_eq!(errors.iter().filter(|e| e["phase"] == "run").count(), 1);
    assert_eq!(caps(&server, "executor").len(), calls);
}

#[tokio::test]
async fn a_step_cut_off_again_under_the_default_cap_is_the_runs_error() {
    a_step_cut_off_again_is_the_runs_error(None, 2).await;
}

#[tokio::test]
async fn a_step_cut_off_at_the_hosts_cap_is_not_repeated_and_is_the_runs_error() {
    let limits = TokenLimits {
        per_call: Some(PerCallLimits {
            executor: Some(64),
            ..Default::default()
        }),
        ..Default::default()
    };
    a_step_cut_off_again_is_the_runs_error(Some(limits), 1).await;
}

#[tokio::test]
async fn a_step_cut_off_after_a_tool_call_still_answers_with_what_happened() {
    let (_server, mut config) = serve(|seen| match stage_of(seen) {
        "replanner" => text(r#"{"decision": "finish", "reason": "done"}"#),
        "executor" if tool_results(seen) == 0 => Said {
            tool: Some("lookup"),
            ..Default::default()
        },
        "executor" => SILENT,
        _ => text("The lookup ran; the rest was cut off."),
    })
    .await;
    one_step(&mut config);
    config.tools.insert("lookup".into(), lookup());
    let agent = create_agent(config).await.unwrap();
    let (result, events) = run(&agent, "Look it up").await;
    assert_eq!(of_type(&events, "final").len(), 1);
    assert_eq!(result.final_text, "The lookup ran; the rest was cut off.");
    // The tool ran once: a step that did something is not made again.
    assert_eq!(result.trace[0].tool_calls.len(), 1);
    assert!(of_type(&events, "retry").is_empty());
}

/// The core's note of a cut-off step is for the model: it is not a word of the step.
#[tokio::test]
async fn the_note_of_a_cut_off_step_is_not_quoted_in_the_answer() {
    let (_server, mut config) = serve(|seen| match stage_of(seen) {
        "executor" => Said {
            text: "The first half",
            cut: true,
            ..Default::default()
        },
        "replanner" => text(r#"{"decision": "finish", "reason": "done"}"#),
        _ => text(""),
    })
    .await;
    one_step(&mut config);
    config.synthesize = Synthesize::Off;
    let agent = create_agent(config).await.unwrap();
    let (result, _) = run(&agent, "Write it").await;
    assert_eq!(result.final_text, "The first half");
}

// ── limits.when_thinking ─────────────────────────────────────────────────────────────────────

fn ceiling() -> TokenLimits {
    TokenLimits {
        when_thinking: WhenThinking::Ceiling,
        ..Default::default()
    }
}

#[test]
fn under_ceiling_a_stage_that_thinks_gets_its_largest_default_cap() {
    let mut config = AgentConfig::new(ProviderModelSpec::new("openai-compatible", "m"));
    config.thinking = Some(ThinkingConfig::level("high"));
    let none = HashSet::new();
    let at = |c: &AgentConfig, stage, window| stage_output_cap(c, stage, window, &none).tokens;
    let cap = |c: &AgentConfig, stage| at(c, stage, 128_000);
    // The default: nothing is sent, the provider's own limit applies.
    assert_eq!(cap(&config, Stage::Planner), None);
    config.limits = Some(ceiling());
    assert_eq!(cap(&config, Stage::Planner), Some(2000));
    assert_eq!(cap(&config, Stage::Executor), Some(8192));
    assert_eq!(cap(&config, Stage::Replanner), Some(1500));
    assert_eq!(cap(&config, Stage::Synthesizer), Some(8192));
    // Never more than half the window: a server refuses a request that cannot fit.
    assert_eq!(at(&config, Stage::Executor, 8192), Some(4096));
    assert_eq!(at(&config, Stage::Planner, 8192), Some(2000));
    assert_eq!(at(&config, Stage::Executor, 4096), Some(2048));
    let capped = stage_output_cap(&config, Stage::Planner, 128_000, &none);
    assert_eq!(
        output_cap_notice(capped, Stage::Planner, 128_000, Some("length")).unwrap(),
        "[planner] the model's output was cut off at 2000 tokens, the cap for a stage that thinks (limits.whenThinking); set limits.perCall.planner to raise it"
    );
    // What the host set still wins.
    config.limits = Some(TokenLimits {
        per_call: Some(PerCallLimits {
            planner: Some(700),
            ..Default::default()
        }),
        ..ceiling()
    });
    assert_eq!(cap(&config, Stage::Planner), Some(700));
}

#[tokio::test]
async fn a_stage_that_thinks_sends_no_cap_or_under_ceiling_its_largest() {
    for limits in [None, Some(ceiling())] {
        let (server, mut config) = serve(|seen| match stage_of(seen) {
            "planner" => text(r#"{"thought": "ok", "steps": [{"description": "Do it"}]}"#),
            _ => text("ok"),
        })
        .await;
        config.thinking = Some(ThinkingConfig::level("high"));
        config.limits = limits;
        let agent = create_agent(config).await.unwrap();
        run(&agent, "do it now please").await;
        let sent = [
            caps(&server, "planner"),
            caps(&server, "executor"),
            caps(&server, "synthesizer"),
        ]
        .concat();
        if limits.is_some() {
            assert_eq!(sent, [json!(2000), json!(8192), json!(8192)]);
        } else {
            assert_eq!(sent, [Value::Null, Value::Null, Value::Null]);
        }
    }
}

#[tokio::test]
async fn a_plan_cut_off_on_a_server_that_counts_no_reasoning_is_made_again_with_the_ceiling() {
    let (server, mut config) = serve(|seen| match stage_of(seen) {
        "planner" if cap_of(seen) == json!(256) => SILENT,
        "planner" => text(NO_PLAN),
        _ => text("Done."),
    })
    .await;
    config.compaction = Some(CompactionConfig {
        context_window_tokens: Some(4096),
        ..Default::default()
    });
    config.limits = Some(ceiling());
    let agent = create_agent(config).await.unwrap();
    let (result, _) = run(&agent, "hello").await;
    assert_eq!(result.final_text, "Done.");
    assert_eq!(caps(&server, "planner"), [json!(256), json!(2000)]);
}

/// A request of the helper: it was told the sub-task, and nothing of the run's own request.
fn is_helper(seen: &Seen) -> bool {
    let messages = seen.body["messages"].to_string();
    messages.contains("SUBTASK") && !messages.contains("Find the number")
}

#[tokio::test]
async fn a_helper_the_model_starts_keeps_when_thinking() {
    let (server, mut config) = serve(|seen| {
        if is_helper(seen) {
            text("found 42")
        } else if tool_results(seen) == 0 {
            Said {
                tool: Some("spawn_subagent"),
                args: r#"{"task": "SUBTASK: find it"}"#,
                ..Default::default()
            }
        } else {
            text("It is 42.")
        }
    })
    .await;
    config.thinking = Some(ThinkingConfig::level("high"));
    config.limits = Some(ceiling());
    config.planning = Planning::Off;
    config.synthesize = Synthesize::Off;
    config.subagents = Some(DynamicSubagentsConfig::default());
    let agent = create_agent(config).await.unwrap();
    run(&agent, "Find the number").await;
    let helper: Vec<Value> = server
        .requests()
        .iter()
        .filter(|r| is_helper(r))
        .map(cap_of)
        .collect();
    assert!(!helper.is_empty(), "the helper ran");
    assert!(helper.iter().all(|c| *c == json!(8192)), "{helper:?}");
}

#[tokio::test]
async fn an_orchestrator_nodes_agent_keeps_when_thinking() {
    let (server, mut config) = serve(|seen| {
        if system_of(seen).contains("You are the Orchestrator") {
            text(
                r#"{"thought": "t", "entry": "a", "nodes": [{"id": "a", "role": "A", "instructions": "x"}], "edges": []}"#,
            )
        } else {
            text("a done.")
        }
    })
    .await;
    config.thinking = Some(ThinkingConfig::level("high"));
    config.limits = Some(ceiling());
    config.mode = AgentMode::Orchestrator;
    config.synthesize = Synthesize::Auto;
    let agent = create_agent(config).await.unwrap();
    let (result, _) = run(&agent, "Do it").await;
    assert_eq!(result.final_text, "a done.");
    let node: Vec<Value> = server
        .requests()
        .iter()
        .filter(|r| system_of(r).contains("You are the EXECUTOR"))
        .map(cap_of)
        .collect();
    assert_eq!(node, [json!(8192)]);
}

// ── a resume (persistence.journal) ───────────────────────────────────────────────────────────

/// A step that was made again is made again when the run is resumed, by the same agent too,
/// which has learnt meanwhile that the stage reasons: the replayed calls are the ones on record,
/// and what the person answered is not lost.
#[tokio::test]
async fn a_resume_makes_a_repeated_step_again() {
    let (server, mut config) = serve(|seen| {
        if !cap_of(seen).is_null() {
            SILENT
        } else if tool_results(seen) == 0 {
            Said {
                tool: Some("wait_for_bob"),
                ..Default::default()
            }
        } else {
            text("Step done.")
        }
    })
    .await;
    one_step(&mut config);
    config.replan = false;
    config.persistence = Some(Arc::new(MemoryRunStore::with_journal()));
    config.tools.insert(
        "wait_for_bob".into(),
        define_tool(
            "Ask Bob.",
            json!({"type": "object", "properties": {}}),
            |_input, _ctx| async { Err(defer_result(None)) },
        ),
    );
    let agent = create_agent(config).await.unwrap();
    let parked = agent
        .run(
            "go",
            RunOptions {
                run_id: Some("r".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let id = parked.parked.expect("the run parked").items[0]
        .id()
        .to_string();
    assert_eq!(server.requests().len(), 2, "the step was made again");
    let resumed = agent
        .run(
            "",
            RunOptions {
                resume_from_run_id: Some("r".into()),
                answers: Some(HashMap::from([(id, json!({"output": "yes"}))])),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert!(resumed.parked.is_none());
    assert_eq!(resumed.final_text, "Step done.");
    assert_eq!(resumed.trace[0].tool_calls.len(), 1);
    // Only what had not been asked before is asked now.
    assert_eq!(server.requests().len(), 3);
}
