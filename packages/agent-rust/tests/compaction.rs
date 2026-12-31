//! A summary that comes back empty (a model that thinks, cut off by the summary's cap) or does
//! not come back at all, and the room compaction leaves for the answer (the web core's
//! `compaction-fallback.test.ts`, the Dart port's `compaction_test.dart`).

use async_trait::async_trait;
use dudko_agent::agent::{RunPersistence, RunSnapshot};
use dudko_agent::config::{compaction_threshold_tokens, resolve_config};
use dudko_agent::llm::model::{
    CallOptions, ContentPart, FinishReason, LanguageModel, PartStream, StreamPart,
};
use dudko_agent::memory::compaction_shared::*;
use dudko_agent::memory::compress::{
    CompressNotice, CompressOptions, compact_steps, compress_history,
};
use dudko_agent::providers::registry::ModelRef;
use dudko_agent::thinking::{Stage, ThinkingConfig};
use dudko_agent::{
    Agent, AgentConfig, AgentEvent, CompactionConfig, ContextStore, DecisionAnswer, DecisionModel,
    Error, FunctionDecisionModel, MemoryStore, PerCallLimits, ProviderModelSpec, ReplanAfter,
    Result, RunOptions, StoredMessage, TokenLimits, ToolMode, Usage, WhenThinking, create_agent,
};
use futures::StreamExt;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use tokio_util::sync::CancellationToken;

/// One scripted reply.
#[derive(Debug, Clone, Default)]
struct Said {
    text: String,
    cut: bool,
    reasoning: u64,
    thought: &'static str,
}

fn say(text: impl Into<String>) -> Said {
    Said {
        text: text.into(),
        ..Default::default()
    }
}

fn cut(reasoning: u64) -> Said {
    Said {
        text: String::new(),
        cut: true,
        reasoning,
        ..Default::default()
    }
}

fn down() -> Result<Said> {
    Err(Error::msg("the summariser is down"))
}

type Answer = Box<dyn Fn(&CallOptions) -> Result<Said> + Send + Sync>;

/// A model that answers from a script and keeps what it was asked.
struct Scripted {
    provider: String,
    model_id: String,
    answer: Answer,
    calls: Mutex<Vec<CallOptions>>,
    /// Every reply hangs.
    slow: bool,
}

impl Scripted {
    fn new(
        provider: &str,
        model_id: &str,
        answer: impl Fn(&CallOptions) -> Result<Said> + Send + Sync + 'static,
    ) -> Arc<Self> {
        Arc::new(Scripted {
            provider: provider.into(),
            model_id: model_id.into(),
            answer: Box::new(answer),
            calls: Mutex::default(),
            slow: false,
        })
    }

    fn calls(&self) -> Vec<CallOptions> {
        self.calls.lock().unwrap().clone()
    }

    fn summaries(&self) -> Vec<CallOptions> {
        self.calls().into_iter().filter(is_summary).collect()
    }
}

#[async_trait]
impl LanguageModel for Scripted {
    fn provider(&self) -> &str {
        &self.provider
    }
    fn model_id(&self) -> &str {
        &self.model_id
    }
    async fn do_stream(&self, options: CallOptions) -> Result<PartStream> {
        self.calls.lock().unwrap().push(options.clone());
        if self.slow {
            tokio::time::sleep(std::time::Duration::from_secs(5)).await;
        }
        let said = (self.answer)(&options)?;
        let usage = Usage {
            input_tokens: 10,
            output_tokens: 5 + said.reasoning,
            total_tokens: 15 + said.reasoning,
            reasoning_tokens: said.reasoning,
            ..Default::default()
        };
        let finish_reason = if said.cut {
            FinishReason::Length
        } else {
            FinishReason::Stop
        };
        let parts = vec![
            StreamPart::ReasoningDelta(said.thought.into()),
            StreamPart::TextDelta(said.text),
            StreamPart::Finish {
                finish_reason,
                usage,
            },
        ];
        Ok(futures::stream::iter(parts.into_iter().map(Ok)).boxed())
    }
}

fn prompt_of(o: &CallOptions) -> String {
    o.messages
        .iter()
        .flat_map(|m| &m.content)
        .filter_map(|p| match p {
            ContentPart::Text(t) => Some(t.as_str()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn system_of(o: &CallOptions) -> &str {
    o.system.as_deref().unwrap_or("")
}

fn is_summary(o: &CallOptions) -> bool {
    system_of(o).starts_with("Summarize the following conversation")
        || system_of(o).starts_with("Summarize these completed agent steps")
}

fn stage_is(o: &CallOptions, stage: &str) -> bool {
    if stage == "step" {
        !is_summary(o)
            && !["PLANNER", "REPLANNER", "SYNTHESIZER"]
                .iter()
                .any(|s| system_of(o).contains(&format!("You are the {s}")))
    } else {
        system_of(o).contains(&format!("You are the {stage}"))
    }
}

const GEMINI: (&str, &str) = ("google.generative-ai", "gemini-2.5-flash");

// As the API answers: unless thinking is switched off, the thoughts count against the cap, and a
// capped summary comes back empty, cut off.
fn thinks(o: &CallOptions) -> Result<Said> {
    match o.max_output_tokens {
        Some(cap) if o.reasoning.as_deref() != Some("none") => Ok(cut(u64::from(cap))),
        _ => Ok(say("the summary")),
    }
}

fn plan(steps: usize) -> String {
    let steps: Vec<Value> = (1..=steps)
        .map(|i| json!({"description": format!("Step {i}")}))
        .collect();
    json!({"thought": "ok", "steps": steps}).to_string()
}

struct Script {
    summary: Box<dyn Fn(&CallOptions) -> Result<Said> + Send + Sync>,
    steps: usize,
    step_text: String,
    answer: String,
    provider: &'static str,
    model_id: &'static str,
}

fn script(summary: impl Fn(&CallOptions) -> Result<Said> + Send + Sync + 'static) -> Script {
    Script {
        summary: Box::new(summary),
        steps: 1,
        step_text: "ok".into(),
        answer: "Done.".into(),
        provider: "scripted",
        model_id: "scripted-1",
    }
}

/// The stages of a run, scripted; the summaries by `summary`.
fn run_model(s: Script) -> Arc<Scripted> {
    let (provider, model_id) = (s.provider, s.model_id);
    Scripted::new(provider, model_id, move |o| {
        if is_summary(o) {
            return (s.summary)(o);
        }
        let system = system_of(o);
        Ok(if system.contains("You are the PLANNER") {
            say(plan(s.steps))
        } else if system.contains("You are the REPLANNER") {
            say(r#"{"mode":"continue","reason":"on"}"#)
        } else if system.contains("You are the SYNTHESIZER") {
            say(s.answer.clone())
        } else {
            say(s.step_text.clone())
        })
    })
}

fn message(role: &str, content: impl Into<String>) -> StoredMessage {
    StoredMessage::new(role, content)
}

fn transcript(n: usize, chars: usize) -> Vec<StoredMessage> {
    (0..n)
        .map(|i| {
            let role = if i % 2 == 1 { "assistant" } else { "user" };
            message(role, format!("message {i} {}", "x".repeat(chars)))
        })
        .collect()
}

async fn stored(messages: &[StoredMessage]) -> Arc<MemoryStore> {
    let memory = Arc::new(MemoryStore::new());
    for m in messages {
        memory.append("default", m.clone()).await.unwrap();
    }
    memory
}

async fn contents(memory: &MemoryStore) -> Vec<String> {
    memory
        .load("default")
        .await
        .unwrap()
        .into_iter()
        .map(|m| m.content)
        .collect()
}

fn window(tokens: u64) -> CompactionConfig {
    CompactionConfig {
        context_window_tokens: Some(tokens),
        keep_recent_steps: Some(1),
        ..Default::default()
    }
}

fn config(model: &Arc<Scripted>, window_tokens: u64) -> AgentConfig {
    let mut c = AgentConfig::new(ModelRef::Model(model.clone() as Arc<dyn LanguageModel>));
    c.tool_mode = ToolMode::Native;
    c.compaction = Some(window(window_tokens));
    c
}

async fn run_with(agent: &Agent, thinking: Option<&str>) -> Vec<AgentEvent> {
    let events: Arc<Mutex<Vec<AgentEvent>>> = Arc::default();
    let seen = events.clone();
    let options = RunOptions {
        on_event: Some(Arc::new(move |e| {
            seen.lock().unwrap().push(e.event.clone())
        })),
        thinking: thinking.map(ThinkingConfig::level),
        ..Default::default()
    };
    let result = agent.run("hello", options).await.unwrap();
    assert!(!result.stopped && !result.failed_final, "{result:?}");
    events.lock().unwrap().clone()
}

/// One run: the compactions it announced, as (scope, fallback).
async fn run(agent: &Agent, thinking: Option<&str>) -> Vec<(String, bool)> {
    run_with(agent, thinking)
        .await
        .into_iter()
        .filter_map(|e| match e {
            AgentEvent::ContextCompacted {
                scope, fallback, ..
            } => Some((scope, fallback)),
            _ => None,
        })
        .collect()
}

fn scopes(of: &[(&str, bool)]) -> Vec<(String, bool)> {
    of.iter().map(|(s, f)| (s.to_string(), *f)).collect()
}

fn folding(threshold: u64, keep: usize) -> CompressOptions {
    CompressOptions {
        threshold_tokens: Some(threshold),
        keep_recent: Some(keep),
        ..Default::default()
    }
}

fn counter() -> (Arc<AtomicUsize>, CompressNotice) {
    let count = Arc::new(AtomicUsize::new(0));
    let seen = count.clone();
    let notice = CompressNotice::new(move || {
        seen.fetch_add(1, Ordering::SeqCst);
    });
    (count, notice)
}

// ── the shared rules ─────────────────────────────────────────────────────────

#[test]
fn takes_no_thinking_is_for_the_providers_that_map_none() {
    let at = |provider: &str| Scripted::new(provider, "m", |_| Ok(say("")));
    for p in [
        "anthropic.messages",
        "openai.chat",
        "google.generative-ai",
        "amazon-bedrock",
        "xai.chat",
        "deepseek.chat",
    ] {
        assert!(takes_no_thinking(&*at(p)), "{p}");
    }
    for p in [
        "my-server.chat",
        "openai-compatible.chat",
        "on-device.llama",
        "openaiish.chat",
    ] {
        assert!(!takes_no_thinking(&*at(p)), "{p}");
    }
}

#[test]
fn summary_text_drops_inline_thoughts_finished_or_cut_off() {
    assert_eq!(summary_text("  the facts  "), "the facts");
    assert_eq!(summary_text("<think>hm</think>the facts"), "the facts");
    assert_eq!(
        summary_text("<thinking>a\nb</thinking>\nthe facts"),
        "the facts"
    );
    assert_eq!(summary_text("<think>Okay, let me"), "");
    assert_eq!(
        summary_text("thoughts with no opener</think>the facts"),
        "the facts"
    );
}

struct Tried {
    written: Written,
    calls: Vec<(Option<u32>, bool)>,
    reasoned: usize,
}

/// What `write_summary` asked for, over answers from a script (`None`: the call fails).
async fn tried(
    provider: &str,
    limits: SummaryLimits,
    answers: Vec<Option<Said>>,
    stop_after: usize,
    final_failures: bool,
) -> Tried {
    let model = Scripted::new(provider, "m", |_| Ok(say("")));
    let calls: Mutex<Vec<(Option<u32>, bool)>> = Mutex::default();
    let asked = AtomicUsize::new(0);
    let mut reasoned = 0;
    let written = write_summary(
        &*model,
        limits,
        |c| {
            let mut calls = calls.lock().unwrap();
            calls.push((c.max_tokens, c.no_thinking));
            let answer = answers
                .get(calls.len() - 1)
                .cloned()
                .unwrap_or_else(|| Some(say("")));
            async move {
                let said = answer.ok_or_else(|| Error::msg("400"))?;
                Ok(SummaryAnswer {
                    text: said.text,
                    cut: said.cut,
                    reasoned: said.reasoning > 0,
                })
            }
        },
        || asked.fetch_add(1, Ordering::SeqCst) >= stop_after,
        |_| final_failures,
        || reasoned += 1,
    )
    .await;
    Tried {
        written,
        calls: calls.into_inner().unwrap(),
        reasoned,
    }
}

fn limits(reasons: bool, host: u32, default: u32, thinking: u32) -> SummaryLimits {
    SummaryLimits {
        reasons,
        summary_max_tokens: Some(host),
        default_max_tokens: Some(default),
        thinking_max_tokens: Some(thinking),
    }
}

const NEVER: usize = usize::MAX;

#[tokio::test]
async fn write_summary_caps_a_model_that_does_not_reason_and_not_one_that_does() {
    let gemini = "google.generative-ai";
    let plain = tried(
        gemini,
        limits(false, 0, 600, 0),
        vec![Some(say("S"))],
        NEVER,
        false,
    )
    .await;
    assert_eq!(plain.written.text.as_deref(), Some("S"));
    assert_eq!(plain.calls, [(Some(600), false)]);
    let quiet = tried(
        gemini,
        limits(true, 0, 600, 0),
        vec![Some(say("S"))],
        NEVER,
        false,
    )
    .await;
    assert_eq!(quiet.calls, [(None, true)]);
    let local = tried(
        "srv.chat",
        limits(true, 0, 600, 0),
        vec![Some(say("S"))],
        NEVER,
        false,
    )
    .await;
    assert_eq!(local.calls, [(None, false)]);
    let ceiling = tried(
        gemini,
        limits(true, 0, 600, 4096),
        vec![Some(say("S"))],
        NEVER,
        false,
    )
    .await;
    assert_eq!(ceiling.calls, [(Some(4096), true)]);
}

#[tokio::test]
async fn write_summary_tries_an_empty_answer_once_more_without_the_cap_that_cut_it() {
    let gemini = "google.generative-ai";
    let s = tried(
        gemini,
        limits(false, 0, 600, 0),
        vec![Some(cut(600)), Some(say("S"))],
        NEVER,
        false,
    )
    .await;
    assert_eq!(s.written.text.as_deref(), Some("S"));
    assert_eq!(s.calls, [(Some(600), false), (None, true)]);
    assert_eq!(s.reasoned, 1);
    let empty = tried(
        gemini,
        limits(false, 0, 600, 0),
        vec![Some(cut(0)), Some(cut(0)), Some(say("late"))],
        NEVER,
        false,
    )
    .await;
    assert_eq!(empty.written, Written::default());
    assert_eq!(empty.calls, [(Some(600), false), (None, true)]);
    assert_eq!(empty.reasoned, 2);
}

#[tokio::test]
async fn write_summary_never_lifts_the_hosts_cap() {
    let gemini = "google.generative-ai";
    let capped = tried(
        gemini,
        limits(false, 300, 0, 0),
        vec![Some(say(""))],
        NEVER,
        false,
    )
    .await;
    assert_eq!(capped.written, Written::default());
    assert_eq!(capped.calls, [(Some(300), false)]);
    let thinking = tried(
        gemini,
        limits(false, 300, 0, 0),
        vec![Some(cut(300)), Some(say("S"))],
        NEVER,
        false,
    )
    .await;
    assert_eq!(thinking.written.text.as_deref(), Some("S"));
    assert_eq!(thinking.calls, [(Some(300), false), (Some(300), true)]);
    let both = tried(
        "srv.chat",
        limits(false, 4000, 1024, 0),
        vec![Some(cut(0)), Some(say("S"))],
        NEVER,
        false,
    )
    .await;
    assert_eq!(both.calls, [(Some(1024), false), (Some(4000), false)]);
}

#[tokio::test]
async fn write_summary_retries_a_failure_without_the_default_cap_and_none() {
    let gemini = "google.generative-ai";
    let s = tried(
        gemini,
        limits(true, 0, 600, 0),
        vec![None, Some(say("S"))],
        NEVER,
        false,
    )
    .await;
    assert_eq!(s.written.text.as_deref(), Some("S"));
    assert_eq!(s.calls, [(None, true), (None, false)]);
    let twice = tried(
        gemini,
        limits(false, 0, 600, 0),
        vec![None, None, Some(say("late"))],
        NEVER,
        false,
    )
    .await;
    assert_eq!(twice.written, Written::default());
    assert_eq!(twice.calls, [(Some(600), false), (None, false)]);
}

#[tokio::test]
async fn write_summary_does_not_repeat_a_refused_call_and_a_stop_is_not_a_failure() {
    let gemini = "google.generative-ai";
    let none = limits(false, 0, 600, 0);
    let refused = tried(gemini, none, vec![None, Some(say("S"))], NEVER, true).await;
    assert_eq!(refused.written, Written::default());
    assert_eq!(refused.calls.len(), 1);
    let stopped = Written {
        text: None,
        stopped: true,
    };
    let before = tried(gemini, none, vec![Some(say("S"))], 0, false).await;
    assert_eq!(before.written, stopped);
    assert!(before.calls.is_empty());
    let during = tried(gemini, none, vec![None], 1, false).await;
    assert_eq!(during.written, stopped);
    // Also where the failure would not be tried again.
    let final_one = tried(gemini, none, vec![None], 1, true).await;
    assert_eq!(final_one.written, stopped);
}

#[test]
fn fallback_summary_says_what_it_is_and_keeps_the_first_request_names_and_latest_lines() {
    let mut lines =
        vec!["user: build the report from data/sales-2026.csv for bob@example.com".to_string()];
    lines.extend((0..40).map(|i| format!("assistant: working on part {i} {}", "x".repeat(200))));
    lines.push(
        "assistant: wrote out/report.md (see https://example.com/r/1, ticket ABC-12)\n[done: fs_write ok]"
            .into(),
    );
    lines.push("user: now shorten the summary".into());
    let out = fallback_summary(&lines, Some(&lines[0]["user: ".len()..]), None, None);
    assert!(out.starts_with(&format!("{FALLBACK_SUMMARY_NOTE}\n")));
    assert!(out.contains("First request: build the report from data/sales-2026.csv"));
    let names = out.split("Names, paths and links: ").nth(1).unwrap();
    let names = names.lines().next().unwrap();
    for name in [
        "data/sales-2026.csv",
        "bob@example.com",
        "out/report.md",
        "https://example.com/r/1",
        "ABC-12",
    ] {
        assert!(names.contains(name), "{name}: {names}");
    }
    assert!(out.ends_with("user: now shorten the summary"));
    assert!(!out.contains("[done:"));
    assert!(out.len() <= 4000);
}

#[test]
fn fallback_summary_follows_the_room_between_a_floor_and_a_ceiling() {
    let lines: Vec<String> = (0..200)
        .map(|i| format!("assistant: line {i} {}", "y".repeat(300)))
        .collect();
    let size = |room| {
        fallback_summary(&lines, None, None, Some(room))
            .encode_utf16()
            .count()
    };
    assert!((400..=800).contains(&size(1)), "{}", size(1));
    assert!((1500..=2000).contains(&size(2000)), "{}", size(2000));
    assert!(
        (3200..=4000).contains(&size(1_000_000)),
        "{}",
        size(1_000_000)
    );
    let one = fallback_summary(&[format!("user: {}", "z".repeat(50_000))], None, None, None);
    assert!(one.ends_with('…'));
    let names: Vec<String> = (0..80).map(|i| format!("out/report-{i}.md")).collect();
    let crowded = fallback_summary(
        &[names.join(" "), format!("user: {}", "z".repeat(5000))],
        None,
        Some(&format!("kept {}", "w".repeat(5000))),
        Some(1),
    );
    assert!(
        crowded.contains("The latest of them:\nuser: zzz"),
        "{crowded}"
    );
}

#[test]
fn fallback_summary_keeps_an_earlier_summary_and_says_its_note_once() {
    let earlier = fallback_summary(
        &["user: find the invoice 42".into()],
        Some("find the invoice 42"),
        None,
        None,
    );
    let out = fallback_summary(
        &["user: and the next".into()],
        Some("and the next"),
        Some(&earlier),
        None,
    );
    assert_eq!(out.matches(FALLBACK_SUMMARY_NOTE).count(), 1);
    let before = out
        .lines()
        .find(|l| l.starts_with("Before these: "))
        .unwrap();
    assert!(before.contains("First request: find the invoice 42"));
    assert!(!out.contains("\nFirst request: and the next"));
}

#[test]
fn thinking_tokens_and_the_threshold_with_a_reserve() {
    let levels = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
    let tokens: Vec<u32> = levels
        .iter()
        .map(|l| thinking_tokens(Some(l), None))
        .collect();
    assert_eq!(tokens, [0, 1024, 2048, 8192, 16384, 24576, 32768]);
    assert_eq!(thinking_tokens(None, None), 8192);
    assert_eq!(thinking_tokens(Some("high"), Some(5000)), 5000);
    assert_eq!(thinking_tokens(Some("none"), Some(5000)), 0);
    assert_eq!(threshold_with_reserve(108_800, 128_000, 8000), 108_800);
    assert_eq!(threshold_with_reserve(6963, 8192, 2048), 6144);
    assert_eq!(threshold_with_reserve(6963, 8192, 40_000), 4096);
    assert_eq!(threshold_with_reserve(3481, 4096, 10), 3072);
    assert_eq!(threshold_with_reserve(850, 1000, 10), 500);
    assert_eq!(threshold_with_reserve(2000, 8192, 2048), 2000);
}

#[test]
fn the_reserve_applies_only_where_a_fold_can_get_under_it() {
    // What stays fits, and more is folded than the summary may take.
    assert_eq!(reachable_threshold(4096, 6963, 3000, 900, 256), 4096);
    assert_eq!(reachable_threshold(4096, 6963, 4096, 900, 256), 4096);
    // What stays is over it already, or the summary would be no smaller than what it replaces.
    assert_eq!(reachable_threshold(4096, 6963, 4097, 900, 256), 6963);
    assert_eq!(reachable_threshold(4096, 6963, 3000, 256, 256), 6963);
}

#[test]
fn a_summary_may_take_its_cap_else_the_windows_share() {
    let of = |cap: Option<u32>| {
        let mut c = AgentConfig::new(ProviderModelSpec::new("openai", "m"));
        c.compaction = Some(CompactionConfig {
            summary_max_tokens: cap,
            ..Default::default()
        });
        resolve_config(&c).unwrap().compaction_budget
    };
    assert_eq!(of(Some(300)), 300);
    assert!(of(None) > 0);
    assert_eq!(of(Some(0)), of(None));
}

// ── compress_history and compact_steps ───────────────────────────────────────

#[tokio::test]
async fn a_thinking_model_writes_the_summaries_and_they_are_not_lost_to_the_cap() {
    let m = Scripted::new(GEMINI.0, GEMINI.1, thinks);
    let (out, _) = compress_history(transcript(8, 2000), &*m, &folding(10, 2)).await;
    assert_eq!(out.len(), 3);
    let calls = m.calls();
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].reasoning.as_deref(), Some("none"));
    assert_eq!(calls[0].max_output_tokens, None);
    let done: Vec<String> = (0..6)
        .map(|i| format!("step {i} {}", "y".repeat(500)))
        .collect();
    let (steps, _) = compact_steps(done, &*m, 10, &folding(10, 2)).await;
    assert_eq!(steps.len(), 3);
}

#[tokio::test]
async fn an_empty_answer_with_reasoning_tokens_shows_a_model_that_thinks() {
    let m = Scripted::new("openai.chat", "m", |o| {
        Ok(if o.reasoning.as_deref() == Some("none") {
            say("the summary")
        } else {
            Said {
                reasoning: 100,
                ..Default::default()
            }
        })
    });
    let (seen, on_reasoned) = counter();
    let options = CompressOptions {
        on_reasoned: Some(on_reasoned),
        ..folding(10, 2)
    };
    let (out, usage) = compress_history(transcript(8, 2000), &*m, &options).await;
    let asked: Vec<Option<String>> = m.calls().into_iter().map(|c| c.reasoning).collect();
    assert_eq!(asked, [None, Some("none".to_string())]);
    assert_eq!(seen.load(Ordering::SeqCst), 1);
    assert!(out[0].content.contains("the summary"));
    // Both calls are paid for.
    assert_eq!(usage.unwrap().input_tokens, 20);
}

#[tokio::test]
async fn an_empty_answer_cut_off_or_with_thoughts_alone_shows_a_model_that_thinks() {
    let thoughts = Said {
        thought: "hm",
        ..Default::default()
    };
    for first in [cut(0), thoughts] {
        let m = Scripted::new("openai.chat", "m", move |o| {
            Ok(if o.reasoning.as_deref() == Some("none") {
                say("the summary")
            } else {
                first.clone()
            })
        });
        let (seen, on_reasoned) = counter();
        let options = CompressOptions {
            on_reasoned: Some(on_reasoned),
            default_max_tokens: Some(600),
            ..folding(10, 2)
        };
        let (out, _) = compress_history(transcript(8, 2000), &*m, &options).await;
        let asked: Vec<(Option<u32>, Option<String>)> = m
            .calls()
            .into_iter()
            .map(|c| (c.max_output_tokens, c.reasoning))
            .collect();
        assert_eq!(asked, [(Some(600), None), (None, Some("none".into()))]);
        assert_eq!(seen.load(Ordering::SeqCst), 1);
        assert!(out[0].content.contains("the summary"));
    }
}

#[tokio::test]
async fn without_a_summary_the_older_part_is_shortened_and_says_so() {
    let m = Scripted::new("scripted", "m", |_| down());
    let history = vec![
        StoredMessage {
            role: "user".into(),
            content: "compare data/a.csv and data/b.csv".into(),
            ts: Some(7),
        },
        message(
            "assistant",
            format!("Done. {}\n[done: fs_read data/a.csv ok]", "x".repeat(5000)),
        ),
        message("user", format!("and {}", "y".repeat(5000))),
        message("assistant", "recent answer"),
        message("user", "recent question"),
    ];
    let (failed, on_summary_failed) = counter();
    let (fell, on_fallback) = counter();
    let options = CompressOptions {
        on_summary_failed: Some(on_summary_failed),
        on_fallback: Some(on_fallback),
        ..folding(1000, 2)
    };
    let (out, _) = compress_history(history, &*m, &options).await;
    assert_eq!(failed.load(Ordering::SeqCst), 1);
    assert_eq!(fell.load(Ordering::SeqCst), 1);
    assert_eq!(m.calls().len(), 2);
    assert_eq!(out.len(), 3);
    assert_eq!((out[0].role.as_str(), out[0].ts), ("system", Some(7)));
    assert!(
        out[0]
            .content
            .starts_with("Summary of earlier conversation:\n(")
    );
    assert!(
        out[0]
            .content
            .contains("First request: compare data/a.csv and data/b.csv")
    );
    assert!(out[0].content.ends_with("\n[done: fs_read data/a.csv ok]"));
    let mut more = out.clone();
    more.extend(transcript(4, 3000));
    let (again, _) = compress_history(more, &*m, &options).await;
    assert_eq!(again[0].content.matches(FALLBACK_SUMMARY_NOTE).count(), 1);
    let before = again[0]
        .content
        .lines()
        .find(|l| l.starts_with("Before these: "))
        .unwrap();
    assert!(before.contains("compare data/a.csv"), "{before}");
}

#[tokio::test]
async fn a_forced_call_a_stop_and_the_chars_threshold_fold_nothing() {
    let history = transcript(8, 2000);
    let m = Scripted::new("scripted", "m", |_| down());
    let forced = CompressOptions {
        force: true,
        keep_recent: Some(2),
        ..Default::default()
    };
    assert_eq!(
        compress_history(history.clone(), &*m, &forced).await.0,
        history
    );
    let chars = CompressOptions {
        max_chars: Some(10),
        keep_recent: Some(2),
        ..Default::default()
    };
    assert_eq!(
        compress_history(history.clone(), &*m, &chars).await.0,
        history
    );

    let stop = CancellationToken::new();
    let cancel = stop.clone();
    let stopping = Scripted::new("scripted", "m", move |_| {
        cancel.cancel();
        down()
    });
    let (failures, on_summary_failed) = counter();
    let options = CompressOptions {
        cancel: stop,
        on_summary_failed: Some(on_summary_failed),
        ..folding(10, 2)
    };
    let (out, _) = compress_history(history.clone(), &*stopping, &options).await;
    assert_eq!(out, history);
    assert_eq!(stopping.calls().len(), 1);
    assert_eq!(failures.load(Ordering::SeqCst), 0);
    let done: Vec<String> = history.iter().map(|m| m.content.clone()).collect();
    assert_eq!(
        compact_steps(done.clone(), &*stopping, 10, &options)
            .await
            .0,
        done
    );

    // Steps so small that a fallback would only grow them stay, and so does such a transcript.
    let small: Vec<String> = ["a", "b", "c", "d", "e", "f"].map(String::from).to_vec();
    let two = folding(1, 2);
    assert_eq!(compact_steps(small.clone(), &*m, 1, &two).await.0, small);
    let tiny = transcript(6, 4);
    assert_eq!(compress_history(tiny.clone(), &*m, &two).await.0, tiny);
    // A forced fold of the steps says nothing was done.
    assert_eq!(compact_steps(done.clone(), &*m, 10, &forced).await.0, done);
}

#[tokio::test]
async fn the_older_steps_are_shortened_without_a_summary() {
    let done: Vec<String> = (0..6)
        .map(|i| format!("step {i} wrote out/{i}.md {}", "y".repeat(900)))
        .collect();
    let m = Scripted::new("scripted", "m", |_| down());
    let options = folding(100, 2);
    let (out, _) = compact_steps(done.clone(), &*m, 100, &options).await;
    assert_eq!(out.len(), 3);
    assert!(out[0].starts_with(&format!(
        "Summary of 4 earlier step(s): {FALLBACK_SUMMARY_NOTE}"
    )));
    assert!(out[0].contains("out/0.md"));
    let mut more = out;
    more.extend(done);
    let (again, _) = compact_steps(more, &*m, 100, &options).await;
    assert_eq!(again[0].matches(FALLBACK_SUMMARY_NOTE).count(), 1);
    let before = again[0]
        .lines()
        .find(|l| l.starts_with("Before these: "))
        .unwrap();
    assert!(before.contains("out/0.md"), "{before}");
}

#[tokio::test]
async fn a_summary_out_of_time_is_not_asked_for_again_and_a_given_cap_stays() {
    let slow = Arc::new(Scripted {
        provider: "scripted".into(),
        model_id: "m".into(),
        answer: Box::new(|_| Ok(say("S"))),
        calls: Mutex::default(),
        slow: true,
    });
    let options = CompressOptions {
        timeout_ms: Some(20),
        ..folding(10, 2)
    };
    compress_history(transcript(8, 2000), &*slow, &options).await;
    assert_eq!(slow.calls().len(), 1);
    let m = Scripted::new("scripted", "m", |_| Ok(say("S")));
    let capped = CompressOptions {
        summary_max_tokens: Some(700),
        ..folding(10, 2)
    };
    compress_history(transcript(8, 2000), &*m, &capped).await;
    assert_eq!(m.calls()[0].max_output_tokens, Some(700));
    let skip = CompressOptions {
        skip_model: true,
        ..folding(10, 2)
    };
    compress_history(transcript(8, 2000), &*m, &skip).await;
    assert_eq!(m.calls().len(), 1);
}

#[tokio::test]
async fn a_call_the_host_refused_is_not_made_again() {
    let m = Scripted::new("scripted", "m", |_| {
        Err(Error::ModelCallRefused("over budget".into()))
    });
    compress_history(transcript(8, 2000), &*m, &folding(10, 2)).await;
    assert_eq!(m.calls().len(), 1);
}

// ── the agent ────────────────────────────────────────────────────────────────

#[tokio::test]
async fn on_the_wire_no_thinking_and_no_default_cap_for_a_model_that_reasons() {
    async fn sent(
        provider: &'static str,
        model_id: &'static str,
        summary_max_tokens: Option<u32>,
        ceiling: bool,
    ) -> (Option<u32>, Option<String>) {
        let mut s = script(|_| Ok(say("the summary")));
        s.provider = provider;
        s.model_id = model_id;
        let m = run_model(s);
        let mut c = config(&m, 8000);
        c.compaction = Some(CompactionConfig {
            summary_max_tokens,
            ..window(8000)
        });
        if ceiling {
            c.limits = Some(TokenLimits {
                when_thinking: WhenThinking::Ceiling,
                ..Default::default()
            });
        }
        c.memory = Some(stored(&transcript(8, 3000)).await);
        let agent = create_agent(c).await.unwrap();
        run(&agent, None).await;
        let first = m.summaries().remove(0);
        (first.max_output_tokens, first.reasoning)
    }
    let none = Some("none".to_string());
    assert_eq!(sent("scripted", "s", None, false).await, (Some(256), None));
    // The host's cap, not the window's share, also where it is the larger one.
    assert_eq!(
        sent("scripted", "s", Some(700), false).await,
        (Some(700), None)
    );
    assert_eq!(
        sent(GEMINI.0, GEMINI.1, None, false).await,
        (None, none.clone())
    );
    assert_eq!(
        sent("openai.chat", "gpt-4o-mini", None, false).await,
        (Some(256), None)
    );
    assert_eq!(
        sent("srv.chat", "gpt-oss-20b", None, false).await,
        (None, None)
    );
    assert_eq!(
        sent(GEMINI.0, GEMINI.1, Some(700), false).await,
        (Some(700), none.clone())
    );
    assert_eq!(
        sent(GEMINI.0, GEMINI.1, None, true).await,
        (Some(4000), none)
    );
}

#[tokio::test]
async fn a_model_seen_to_reason_is_not_capped_again() {
    let caps: Arc<Mutex<Vec<Option<u32>>>> = Arc::default();
    let seen = caps.clone();
    let mut s = script(move |o| {
        seen.lock().unwrap().push(o.max_output_tokens);
        Ok(match o.max_output_tokens {
            Some(cap) => cut(u64::from(cap)),
            None => say("the summary"),
        })
    });
    s.provider = "srv.chat";
    s.model_id = "unknown-thinker";
    let m = run_model(s);
    let memory = Arc::new(MemoryStore::new());
    let mut c = config(&m, 10_000);
    c.memory = Some(memory.clone());
    let agent = create_agent(c).await.unwrap();
    memory
        .replace("default", transcript(8, 3000))
        .await
        .unwrap();
    run(&agent, None).await;
    assert_eq!(*caps.lock().unwrap(), [Some(256), None]);
    memory
        .replace("default", transcript(8, 3000))
        .await
        .unwrap();
    run(&agent, None).await;
    assert_eq!(*caps.lock().unwrap(), [Some(256), None, None]);
}

#[tokio::test]
async fn the_summaries_get_no_cap_once_the_synthesizer_was_seen_to_think() {
    let m = Scripted::new("srv.chat", "m", |o| {
        Ok(if is_summary(o) {
            say("the summary")
        } else if system_of(o).contains("You are the PLANNER") {
            say(plan(1))
        } else if system_of(o).contains("You are the SYNTHESIZER") {
            Said {
                text: "Done.".into(),
                reasoning: 10,
                ..Default::default()
            }
        } else {
            say("ok")
        })
    });
    let memory = Arc::new(MemoryStore::new());
    let mut c = config(&m, 10_000);
    c.memory = Some(memory.clone());
    let agent = create_agent(c).await.unwrap();
    run(&agent, None).await;
    memory
        .replace("default", transcript(8, 3000))
        .await
        .unwrap();
    run(&agent, None).await;
    let caps: Vec<Option<u32>> = m.summaries().iter().map(|o| o.max_output_tokens).collect();
    assert_eq!(caps.first(), Some(&None), "{caps:?}");
}

#[tokio::test]
async fn without_a_summary_the_memory_stays_whole_and_the_next_run_summarises_it() {
    let seed = transcript(8, 3000);
    let memory = stored(&seed).await;
    let failing = Arc::new(AtomicBool::new(true));
    let now = failing.clone();
    let m = run_model(script(move |_| {
        if now.load(Ordering::SeqCst) {
            down()
        } else {
            Ok(say("the summary"))
        }
    }));
    let mut c = config(&m, 12_000);
    c.memory = Some(memory.clone());
    let agent = create_agent(c).await.unwrap();
    assert_eq!(run(&agent, None).await, scopes(&[("history", true)]));
    // What the run sends is shortened; the call and its retry, none after the run.
    let planner = m
        .calls()
        .into_iter()
        .find(|o| system_of(o).contains("You are the PLANNER"))
        .unwrap();
    assert!(prompt_of(&planner).contains(FALLBACK_SUMMARY_NOTE));
    assert_eq!(m.summaries().len(), 2);
    let kept = contents(&memory).await;
    let first: Vec<String> = seed.iter().map(|x| x.content.clone()).collect();
    assert_eq!(kept[..seed.len()], first[..]);
    assert!(!kept.iter().any(|x| x.contains(FALLBACK_SUMMARY_NOTE)));

    failing.store(false, Ordering::SeqCst);
    run(&agent, None).await;
    let asked = prompt_of(&m.summaries()[2]);
    // The original messages, not a shortened copy.
    assert!(asked.contains(&format!("message 2 {}", "x".repeat(3000))));
    assert!(!asked.contains(FALLBACK_SUMMARY_NOTE));
    let after = contents(&memory).await;
    assert!(after[0].contains("the summary"));
    assert!(after.len() < kept.len());
}

struct Checkpoints(Mutex<Vec<String>>);

#[async_trait]
impl RunPersistence for Checkpoints {
    async fn on_step_complete(&self, snapshot: &RunSnapshot) -> Result<()> {
        *self.0.lock().unwrap() = snapshot.done.clone();
        Ok(())
    }
    async fn load_run(&self, _run_id: &str) -> Result<Option<RunSnapshot>> {
        Ok(None)
    }
}

#[tokio::test]
async fn the_step_log_is_tried_once_a_run_then_shortened_for_the_calls_alone() {
    let mut s = script(|_| down());
    s.steps = 6;
    s.step_text = "y".repeat(2000);
    let m = run_model(s);
    let questions: Arc<Mutex<Vec<String>>> = Arc::default();
    let asked = questions.clone();
    // Never sure, so that the replanner is asked too.
    let unsure: Arc<dyn DecisionModel> = Arc::new(FunctionDecisionModel::new(None, move |q, _| {
        asked
            .lock()
            .unwrap()
            .push(format!("{}\n{}", q.prompt, q.context.unwrap_or_default()));
        async {
            Ok(DecisionAnswer {
                choice: json!("continue"),
                confidence: json!(0),
                usage: None,
            })
        }
    }));
    let checkpoints = Arc::new(Checkpoints(Mutex::default()));
    let mut c = config(&m, 10_000);
    c.system_prompt = Some("p".repeat(16_000));
    c.replan_after = ReplanAfter::Always;
    c.persistence = Some(checkpoints.clone());
    c.decision_model = Some(unsure);
    let agent = create_agent(c).await.unwrap();
    let events = run(&agent, None).await;
    assert_eq!(m.summaries().len(), 2);
    assert!(events.len() >= 2, "{events:?}");
    assert!(events.iter().all(|(s, f)| s == "trace" && *f));
    // The later steps, what is asked about them and the answer are sent the shortened log.
    for stage in ["step", "REPLANNER", "SYNTHESIZER"] {
        let last = m.calls().into_iter().rfind(|o| stage_is(o, stage)).unwrap();
        assert!(prompt_of(&last).contains(FALLBACK_SUMMARY_NOTE), "{stage}");
    }
    let last = questions.lock().unwrap().last().cloned().unwrap();
    assert!(last.contains(FALLBACK_SUMMARY_NOTE), "the decision model");
    // The checkpoint keeps every step as it was.
    let kept = checkpoints.0.lock().unwrap().clone();
    assert_eq!(kept.len(), 6);
    assert!(!kept.join("\n").contains(FALLBACK_SUMMARY_NOTE));
}

#[tokio::test]
async fn no_paid_call_for_a_large_fixed_prompt_in_a_small_window() {
    // 8k window, ~3 500 tokens of fixed prompt, medium thinking, 8 steps: what a fold of the
    // step log keeps is more than the room for the answer leaves.
    let mut s = script(|_| Ok(say("the summary")));
    s.steps = 8;
    s.step_text = "word ".repeat(120);
    let m = run_model(s);
    let mut c = config(&m, 8192);
    c.compaction = Some(CompactionConfig {
        context_window_tokens: Some(8192),
        ..Default::default()
    });
    c.system_prompt = Some("p".repeat(5000));
    c.thinking = Some(ThinkingConfig::level("medium"));
    let agent = create_agent(c).await.unwrap();
    run(&agent, None).await;
    assert_eq!(m.summaries().len(), 0);
}

#[tokio::test]
async fn no_paid_call_for_a_step_log_with_no_room_for_its_summary_and_new_steps() {
    // ~3 600 tokens of fixed prompt: the newest step fits under the 4 096 that the room for the
    // answer leaves, a summary and as many new steps beside it do not.
    let mut s = script(|_| Ok(say("the summary")));
    s.steps = 6;
    s.step_text = "y".repeat(300);
    let m = run_model(s);
    let mut c = config(&m, 8192);
    c.system_prompt = Some("p".repeat(5250));
    let agent = create_agent(c).await.unwrap();
    run(&agent, Some("high")).await;
    assert_eq!(m.summaries().len(), 0);
}

// Whether a run of high thinking in an 8k window compacts its history before the plan.
async fn folds_before_the_plan(seed: Vec<StoredMessage>) -> bool {
    let m = run_model(script(|_| Ok(say("the summary"))));
    let mut c = config(&m, 8192);
    c.memory = Some(stored(&seed).await);
    let agent = create_agent(c).await.unwrap();
    let events = run_with(&agent, Some("high")).await;
    events
        .iter()
        .take_while(|e| !matches!(e, AgentEvent::PlanCreated { .. }))
        .any(|e| matches!(e, AgentEvent::ContextCompacted { .. }))
}

#[tokio::test]
async fn no_paid_call_for_recent_messages_that_fill_the_room_or_too_little_to_fold() {
    // The four recent messages are over the threshold on their own.
    assert!(!folds_before_the_plan(transcript(6, 1800)).await);
    // ...and here what could be folded is less than a summary may take.
    let mut little = transcript(2, 200);
    little.extend(transcript(4, 1400));
    assert!(!folds_before_the_plan(little).await);
    assert!(
        folds_before_the_plan(transcript(8, 1400)).await,
        "a fold that gets under"
    );
}

#[tokio::test]
async fn after_the_run_without_a_summary_the_transcript_is_left_whole() {
    let memory = stored(&transcript(8, 3000)).await;
    let mut s = script(|_| down());
    s.answer = "z".repeat(20_000);
    let m = run_model(s);
    let mut c = config(&m, 12_000);
    c.memory = Some(memory.clone());
    let agent = create_agent(c).await.unwrap();
    assert_eq!(run(&agent, None).await, scopes(&[("history", true)]));
    // Both before planning, none after the run.
    assert_eq!(m.summaries().len(), 2);
    assert_eq!(contents(&memory).await.len(), 10);
}

#[tokio::test]
async fn after_the_run_a_summariser_that_fails_there_leaves_the_transcript_whole() {
    let memory = stored(&transcript(8, 1000)).await;
    let mut s = script(|_| down());
    s.answer = "z".repeat(20_000);
    let m = run_model(s);
    let mut c = config(&m, 8192);
    c.memory = Some(memory.clone());
    let agent = create_agent(c).await.unwrap();
    assert_eq!(run(&agent, None).await, scopes(&[]));
    // The call and its retry, both after the run.
    assert_eq!(m.summaries().len(), 2);
    assert_eq!(contents(&memory).await.len(), 10);
}

#[tokio::test]
async fn after_the_run_nothing_is_folded_for_the_room_of_the_next_answer() {
    let memory = stored(&transcript(8, 500)).await;
    let mut s = script(|_| Ok(say("the summary")));
    s.answer = "z".repeat(3000);
    let m = run_model(s);
    let mut c = config(&m, 8192);
    c.memory = Some(memory);
    let agent = create_agent(c).await.unwrap();
    assert_eq!(run(&agent, Some("high")).await, scopes(&[]));
}

#[tokio::test]
async fn the_room_for_the_answer_follows_the_runs_thinking_and_covers_the_step_log() {
    async fn ran(
        seed: Vec<StoredMessage>,
        thinking: Option<&str>,
        steps: usize,
        system: Option<usize>,
        compaction: Option<CompactionConfig>,
    ) -> Vec<(String, bool)> {
        let mut s = script(|_| Ok(say("the summary")));
        s.steps = steps;
        s.step_text = if steps > 1 {
            "y".repeat(500)
        } else {
            "ok".into()
        };
        let m = run_model(s);
        let mut c = config(&m, 8192);
        if compaction.is_some() {
            c.compaction = compaction;
        }
        c.memory = Some(stored(&seed).await);
        c.system_prompt = system.map(|n| "p".repeat(n));
        let agent = create_agent(c).await.unwrap();
        run(&agent, thinking).await
    }
    let seed = transcript(8, 1400);
    assert_eq!(ran(seed.clone(), None, 1, None, None).await, scopes(&[]));
    let asked = ran(seed, Some("high"), 1, None, None).await;
    assert_eq!(asked[0].0, "history");
    // The step log, folded only because room is kept for the answer. (A small summary cap: a
    // fold must have room to get under.)
    let small = CompactionConfig {
        summary_max_tokens: Some(100),
        ..window(8192)
    };
    assert_eq!(
        ran(vec![], None, 6, Some(4500), Some(small)).await,
        scopes(&[])
    );
    let folded = ran(vec![], Some("high"), 6, Some(4500), Some(small)).await;
    assert_eq!(folded[0].0, "trace");
}

#[test]
fn compaction_threshold_tokens_are_the_numbers_of_the_web_core() {
    #[derive(Default)]
    struct At {
        thinking: Option<ThinkingConfig>,
        stage_thinking: HashMap<Stage, Option<ThinkingConfig>>,
        limits: Option<TokenLimits>,
        threshold_tokens: Option<u64>,
        threshold_ratio: Option<f64>,
    }
    fn at(window: u64, a: At) -> u64 {
        let mut c = AgentConfig::new(ProviderModelSpec::new("openai-compatible", "m"));
        c.thinking = a.thinking;
        c.stage_thinking = a.stage_thinking;
        c.limits = a.limits;
        c.compaction = Some(CompactionConfig {
            context_window_tokens: Some(window),
            threshold_tokens: a.threshold_tokens,
            threshold_ratio: a.threshold_ratio,
            ..Default::default()
        });
        compaction_threshold_tokens(&c, None)
    }
    let level = |l: &str| At {
        thinking: Some(ThinkingConfig::level(l)),
        ..Default::default()
    };
    let per_call = |p: PerCallLimits| At {
        limits: Some(TokenLimits {
            per_call: Some(p),
            ..Default::default()
        }),
        ..Default::default()
    };
    let windows = [8192, 16384, 32768, 128_000, 200_000, 1_000_000];
    let of = |l: Option<&str>| windows.map(|w| at(w, l.map_or_else(At::default, level)));
    assert_eq!(of(None), [6963, 13926, 27852, 108_800, 170_000, 850_000]);
    assert_eq!(
        of(Some("medium")),
        [4096, 8192, 23808, 108_800, 170_000, 850_000]
    );
    assert_eq!(
        of(Some("max")),
        [4096, 8192, 16384, 92232, 162_544, 850_000]
    );
    let executor = PerCallLimits {
        executor: Some(8000),
        ..Default::default()
    };
    assert_eq!(at(8192, per_call(executor)), 4096);
    let synthesizer = PerCallLimits {
        synthesizer: Some(8000),
        ..Default::default()
    };
    assert_eq!(at(32768, per_call(synthesizer)), 24768);
    assert_eq!(at(4096, At::default()), 3072);
    let budget = At {
        thinking: Some(ThinkingConfig {
            level: Some("high".into()),
            budget_tokens: Some(2000),
            ..Default::default()
        }),
        ..Default::default()
    };
    assert_eq!(at(32768, budget), 27852);
    assert_eq!(at(8192, level("none")), 6963);
    let synthesizer_thinks = At {
        stage_thinking: HashMap::from([(Stage::Synthesizer, Some(ThinkingConfig::level("high")))]),
        ..Default::default()
    };
    assert_eq!(at(8192, synthesizer_thinks), 4096);
    let ceiling = At {
        limits: Some(TokenLimits {
            when_thinking: WhenThinking::Ceiling,
            ..Default::default()
        }),
        ..level("max")
    };
    assert_eq!(at(128_000, ceiling), 108_800);
    let given = At {
        threshold_tokens: Some(7000),
        ..level("max")
    };
    assert_eq!(at(8192, given), 7000);
    let half = At {
        threshold_ratio: Some(0.5),
        ..Default::default()
    };
    assert_eq!(at(32768, half), 16384);
    let c = AgentConfig::new(ProviderModelSpec::new("openai", "m"));
    assert_eq!(compaction_threshold_tokens(&c, Some(8192)), 6963);
}

#[tokio::test]
async fn the_agent_shows_the_threshold_its_runs_use() {
    let shown = |provider: &'static str, model_id: &'static str, thinking: Option<&'static str>| async move {
        let m = Scripted::new(provider, model_id, |_| Ok(say("x")));
        let mut c = config(&m, 8192);
        c.thinking = thinking.map(ThinkingConfig::level);
        create_agent(c).await.unwrap().compaction_threshold_tokens()
    };
    assert_eq!(shown("scripted", "s", None).await, 6963);
    assert_eq!(shown(GEMINI.0, GEMINI.1, None).await, 4096);
    assert_eq!(shown("scripted", "s", Some("high")).await, 4096);
}

#[test]
fn a_fallback_is_written_on_the_event_only_when_there_was_no_summary() {
    let event = |fallback| AgentEvent::ContextCompacted {
        scope: "trace".into(),
        before_tokens: 2,
        after_tokens: 1,
        fallback,
    };
    let plain = serde_json::to_value(event(false)).unwrap();
    assert_eq!(plain.get("fallback"), None);
    let fallen = serde_json::to_value(event(true)).unwrap();
    assert_eq!(fallen["fallback"], json!(true));
}
