//! Attachments, executor tiers and escalation, context editing, prompt caching, the provider
//! registry, provider options and the logger - against a scripted endpoint on loopback. A test
//! named `guard_*` holds a guard: break the guard and it fails.

mod common;

use base64::Engine;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use common::{Reply, Seen, openai_json, openai_text, openai_tool_call, serve_with, system_of};
use dudko_agent::attachments::{
    AgentInputs, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENT_URL_BYTES, MAX_RUN_ATTACHMENTS, RunFile,
    accepts, attachment_parts, is_allowed_media_type,
};
use dudko_agent::config::{ExecutorTiersConfig, PromptCacheOptions, log_passes};
use dudko_agent::llm::context_editing::{ToolResultClearer, ToolResultClearing};
use dudko_agent::llm::model::{
    CallOptions, ContentPart, LanguageModel, ModelMessage, OutputKind, Role, ToolResultOutput,
};
use dudko_agent::loop_types::ToolCall;
use dudko_agent::providers::registry::{StageModel, StageOverride};
use dudko_agent::thinking::{ThinkingConfig, is_manual_thinking, stage_emits_thoughts};
use dudko_agent::tiers::{
    AttemptOutcome, EscalationConfig, ModelTier, StepWrites, escalation_reason_of,
    is_escalatable_error, next_stronger_tier, pick_tier, resolve_escalation,
};
use dudko_agent::{
    AgentConfig, AnthropicModel, CompactionConfig, Error, EventEnvelope, GoogleModel,
    MemoryRunStore, MemoryStore, OpenAICompatibleModel, ProviderModelSpec, RunOptions, RunResult,
    Stage, TaskUndoOptions, ToolMode, create_agent, create_undo_desk, define_tool, provider_types,
    register_provider, unregister_provider,
};
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 1, 2, 3, 4];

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

/// A model that plans `plan` (native steps), lets `executor` play each step and answers.
async fn scripted(
    plan: Value,
    executor: impl Fn(&Seen) -> Reply + Send + Sync + 'static,
) -> (common::Server, AgentConfig) {
    let server = serve_with(move |_, seen| match stage_of(seen) {
        "planner" => say(seen, &plan.to_string()),
        "executor" => executor(seen),
        "replanner" => say(seen, r#"{"decision": "continue", "reason": "fine"}"#),
        _ => say(seen, "the final answer"),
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

fn one_step() -> Value {
    json!({"thought": "", "steps": [{"description": "do the work"}]})
}

async fn run_with(config: AgentConfig, options: RunOptions) -> (RunResult, Vec<Value>) {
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
                ..options
            },
        )
        .await
        .unwrap();
    let events = events.lock().unwrap().clone();
    (result, events)
}

fn of_type<'a>(events: &'a [Value], ty: &str) -> Vec<&'a Value> {
    events.iter().filter(|e| e["type"] == ty).collect()
}

fn invalid(files: &[RunFile]) -> String {
    match attachment_parts(files) {
        Err(Error::InvalidAttachment(m)) => m,
        other => panic!("expected InvalidAttachment, got {other:?}"),
    }
}

fn png() -> RunFile {
    RunFile::bytes(PNG, "image/png")
}

// ── attachments: the guards ──────────────────────────────────────────────────────────────────

#[test]
fn guard_attachments_count_cap() {
    let at = vec![png(); MAX_RUN_ATTACHMENTS];
    assert_eq!(attachment_parts(&at).unwrap().len(), MAX_RUN_ATTACHMENTS);
    let over = vec![png(); MAX_RUN_ATTACHMENTS + 1];
    assert!(invalid(&over).contains("at most 20"));
}

#[test]
fn guard_attachments_size_cap_per_file() {
    let fits = RunFile::bytes(vec![7u8; MAX_ATTACHMENT_BYTES], "image/png");
    assert!(attachment_parts(&[fits]).is_ok());
    let over = RunFile::bytes(vec![7u8; MAX_ATTACHMENT_BYTES + 1], "image/png");
    assert!(invalid(&[over]).contains("at most"));
    // The same file as base64 and as a data URL: judged on what it decodes to.
    let encoded = STANDARD.encode(vec![7u8; MAX_ATTACHMENT_BYTES + 1]);
    let as_base64 = RunFile::text(encoded.clone()).media_type("image/png");
    assert!(invalid(&[as_base64]).contains("at most"));
    let as_data_url = RunFile::text(format!("data:image/png;base64,{encoded}"));
    assert!(invalid(&[as_data_url]).contains("at most"));
    // Nothing to send is refused too.
    assert!(invalid(&[RunFile::bytes(Vec::<u8>::new(), "image/png")]).contains("empty"));
}

#[test]
fn guard_attachments_total_size_cap() {
    let big = || RunFile::bytes(vec![1u8; 15 * 1024 * 1024], "application/pdf");
    assert!(attachment_parts(&[big(), big()]).is_ok());
    assert!(invalid(&[big(), big(), big()]).contains("together"));
}

#[test]
fn guard_attachments_media_types_allowed() {
    for ok in [
        "image/png",
        "image/jpeg",
        "image/gif",
        "image/webp",
        "application/pdf",
        "application/json",
        "text/plain",
        "text/csv",
    ] {
        assert!(is_allowed_media_type(ok), "{ok}");
        assert!(attachment_parts(&[RunFile::bytes(PNG, ok)]).is_ok(), "{ok}");
    }
    for bad in [
        "image/svg+xml",
        "application/zip",
        "application/x-msdownload",
        "application/octet-stream",
        "video/mp4",
        "image/png\r\nx-injected: 1",
        "text/",
        "/png",
        "",
    ] {
        assert!(!is_allowed_media_type(bad), "{bad:?}");
    }
    let m = invalid(&[RunFile::bytes(PNG, "application/zip")]);
    assert!(m.contains("is not one this agent sends"), "{m}");
    // A parameter is dropped, the case folded: the type is what is judged.
    let parts = attachment_parts(&[RunFile::bytes(PNG, "Text/Plain; charset=utf-8")]).unwrap();
    assert!(
        matches!(&parts[0], ContentPart::File { media_type, .. } if media_type == "text/plain")
    );
    // No type at all: refused, never guessed.
    let m = invalid(&[RunFile::text(STANDARD.encode(PNG))]);
    assert!(m.contains("media type is not known"), "{m}");
}

#[test]
fn guard_attachments_base64_is_decoded_strictly() {
    let good = STANDARD.encode(PNG);
    let file = |data: String| RunFile::text(data).media_type("image/png");
    let parts = attachment_parts(&[file(good.clone())]).unwrap();
    assert!(matches!(&parts[0], ContentPart::File { data: Some(d), url: None, .. } if *d == good));
    let parts =
        attachment_parts(&[RunFile::text(format!("data:image/png;base64,{good}"))]).unwrap();
    assert!(
        matches!(&parts[0], ContentPart::File { data: Some(d), media_type, .. } if *d == good && media_type == "image/png")
    );
    let unpadded = good.trim_end_matches('=').to_string();
    assert_ne!(unpadded, good, "the fixture needs padding");
    for bad in [
        format!("{good}\n"),
        format!(" {good}"),
        unpadded,
        URL_SAFE_NO_PAD.encode([0xfb, 0xff, 0xfe, 0xfd]),
        "not base64 at all!".to_string(),
        format!("{good}===="),
        format!("data:image/png;base64,{good} trailing"),
    ] {
        let m = invalid(&[file(bad.clone())]);
        assert!(m.contains("not valid base64"), "{bad:?}: {m}");
    }
}

#[test]
fn guard_attachment_url_rules() {
    let url = |u: &str| RunFile::text(u).media_type("image/png");
    let parts = attachment_parts(&[url("https://example.com/a.png")]).unwrap();
    assert!(
        matches!(&parts[0], ContentPart::File { data: None, url: Some(u), .. } if u == "https://example.com/a.png")
    );
    let m = invalid(&[url("https://user:secret@example.com/a.png")]);
    assert!(m.contains("credentials"), "{m}");
    assert!(!m.contains("secret"), "the URL is not echoed: {m}");
    let long = format!(
        "https://example.com/{}.png",
        "a".repeat(MAX_ATTACHMENT_URL_BYTES)
    );
    assert!(invalid(&[url(&long)]).contains("longer than"));
    // Anything that is not http(s) is not a URL here: it is read as base64, and refused.
    for bad in [
        "file:///etc/passwd",
        "ftp://example.com/a.png",
        "javascript:alert(1)",
    ] {
        assert!(attachment_parts(&[url(bad)]).is_err(), "{bad}");
    }
}

#[test]
fn a_run_file_never_prints_its_content() {
    let secret = "c2VjcmV0LWNvbnRlbnQ=";
    let shown = format!(
        "{:?}",
        RunFile::text(secret).media_type("text/plain").name("n.txt")
    );
    assert!(!shown.contains(secret), "{shown}");
    assert!(shown.contains("n.txt"));
}

/// A loopback server that records every request made to it.
async fn recorder() -> common::Server {
    serve_with(|_, _| Reply::json(200, json!({"ok": true}))).await
}

#[tokio::test]
async fn guard_attachment_url_is_passed_on_never_fetched() {
    let files = recorder().await;
    let (server, config) = scripted(one_step(), |seen| say(seen, "done")).await;
    let link = format!("{}/picture.png", files.url);
    let (result, _) = run_with(
        config,
        RunOptions {
            images: vec![RunFile::text(link.clone())],
            ..Default::default()
        },
    )
    .await;
    assert_eq!(result.final_text, "the final answer");
    // The model was handed the URL ...
    let seen = server.requests();
    let executor = seen.iter().find(|s| stage_of(s) == "executor").unwrap();
    assert_eq!(
        executor.body["messages"][1]["content"][1],
        json!({"type": "image_url", "image_url": {"url": link}})
    );
    // ... and nothing here asked for it.
    assert_eq!(
        files.requests().len(),
        0,
        "the attachment's URL was fetched"
    );
}

#[tokio::test]
async fn guard_invalid_attachment_spends_nothing() {
    let (server, config) = scripted(one_step(), |seen| say(seen, "done")).await;
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = events.clone();
    let agent = create_agent(config).await.unwrap();
    let outcome = agent
        .run(
            "do it",
            RunOptions {
                on_event: Some(Arc::new(move |e: &EventEnvelope| {
                    log.lock().unwrap().push(serde_json::to_value(e).unwrap())
                })),
                files: vec![RunFile::bytes(PNG, "application/x-msdownload").name("run.exe")],
                ..Default::default()
            },
        )
        .await;
    let err = outcome.unwrap_err();
    assert_eq!(err.name(), "InvalidAttachmentError");
    assert!(err.to_string().contains("\"run.exe\""), "{err}");
    assert_eq!(server.requests().len(), 0, "a model was called");
    assert!(events.lock().unwrap().is_empty(), "an event was emitted");
}

#[tokio::test]
async fn guard_a_model_that_takes_no_pictures_is_not_called() {
    let (server, mut config) = scripted(one_step(), |seen| say(seen, "done")).await;
    config.inputs = Some(AgentInputs {
        images: Some(false),
        ..Default::default()
    });
    let (result, events) = run_with(
        config,
        RunOptions {
            images: vec![png()],
            ..Default::default()
        },
    )
    .await;
    assert_eq!(server.requests().len(), 0, "a token was spent");
    assert!(
        result.final_text.contains("can't take images"),
        "{}",
        result.final_text
    );
    let errors = of_type(&events, "error");
    assert_eq!(errors.len(), 1);
    assert_eq!(errors[0]["phase"], "run");
    assert!(of_type(&events, "plan.created").is_empty());
}

#[test]
fn what_a_model_accepts() {
    let vision = OpenAICompatibleModel::named("openai", "gpt-4o", "http://127.0.0.1:1/v1");
    let old = OpenAICompatibleModel::named("openai", "gpt-3.5-turbo", "http://127.0.0.1:1/v1");
    let unknown = OpenAICompatibleModel::named("my-server", "some-model", "http://127.0.0.1:1/v1");
    use dudko_agent::attachments::AttachmentKind::{File, Image, Pdf};
    assert_eq!(accepts(Image, None, None, &vision, false), Some(true));
    assert_eq!(accepts(Image, None, None, &old, false), Some(false));
    assert_eq!(accepts(Image, None, None, &unknown, false), None);
    // The text-only prompted path: a picture only for a model known to read it, never a PDF.
    assert_eq!(accepts(Image, None, None, &unknown, true), Some(false));
    assert_eq!(accepts(Pdf, None, None, &vision, true), Some(false));
    assert_eq!(accepts(File, None, None, &vision, true), Some(false));
    assert_eq!(accepts(File, None, None, &vision, false), None);
    // The host's word wins: `inputs`, then `vision`.
    let no = AgentInputs {
        images: Some(false),
        ..Default::default()
    };
    assert_eq!(
        accepts(Image, Some(&no), Some(true), &vision, false),
        Some(false)
    );
    assert_eq!(accepts(Image, None, Some(true), &old, false), Some(true));
}

// ── attachments: the run ─────────────────────────────────────────────────────────────────────

#[tokio::test]
async fn attachments_reach_the_planner_the_executor_and_the_synthesizer() {
    let (server, mut config) = scripted(one_step(), |seen| say(seen, "[[BLOCKER]] cannot")).await;
    config.replan = true;
    let (_, _) = run_with(
        config,
        RunOptions {
            images: vec![png().name("shot.png")],
            files: vec![RunFile::bytes(b"%PDF-1.7".to_vec(), "application/pdf").name("a.pdf")],
            ..Default::default()
        },
    )
    .await;
    let seen = server.requests();
    let image = json!({"type": "image_url", "image_url": {
        "url": format!("data:image/png;base64,{}", STANDARD.encode(PNG))
    }});
    let pdf = json!({"type": "file", "file": {
        "filename": "a.pdf",
        "file_data": format!("data:application/pdf;base64,{}", STANDARD.encode(b"%PDF-1.7")),
    }});
    for stage in ["planner", "executor", "synthesizer"] {
        let request = seen.iter().find(|s| stage_of(s) == stage).unwrap();
        let content = &request.body["messages"][1]["content"];
        assert_eq!(content[1], image, "{stage}");
        assert_eq!(content[2], pdf, "{stage}");
    }
    // The replanner decides on text alone.
    let replanner = seen.iter().find(|s| stage_of(s) == "replanner").unwrap();
    assert!(replanner.body["messages"][1]["content"].is_string());
}

#[test]
fn attachments_in_the_three_providers_requests() {
    let parts = attachment_parts(&[
        png(),
        RunFile::bytes(b"%PDF-1.7".to_vec(), "application/pdf").name("a.pdf"),
        RunFile::text("https://example.com/b.png"),
    ])
    .unwrap();
    let mut message = ModelMessage::user("look");
    message.content.extend(parts);
    let options = CallOptions {
        messages: vec![message],
        ..Default::default()
    };
    let (png64, pdf64) = (STANDARD.encode(PNG), STANDARD.encode(b"%PDF-1.7"));
    let body = AnthropicModel::new("claude-sonnet-4-5").request_body(&options, false);
    assert_eq!(
        body["messages"][0]["content"],
        json!([
            {"type": "text", "text": "look"},
            {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": png64}},
            {"type": "document", "source": {"type": "base64", "media_type": "application/pdf", "data": pdf64}},
            {"type": "image", "source": {"type": "url", "url": "https://example.com/b.png"}},
        ])
    );
    let body = GoogleModel::new("gemini-2.5-flash").request_body(&options);
    assert_eq!(
        body["contents"][0]["parts"],
        json!([
            {"text": "look"},
            {"inlineData": {"mimeType": "image/png", "data": png64}},
            {"inlineData": {"mimeType": "application/pdf", "data": pdf64}},
            {"fileData": {"mimeType": "image/png", "fileUri": "https://example.com/b.png"}},
        ])
    );
}

#[tokio::test]
async fn a_providers_refusal_of_a_picture_ends_the_run_with_a_clear_error() {
    let server = serve_with(|_, _| {
        Reply::json(
            400,
            json!({"error": {"message": "image input is not supported by this model"}}),
        )
    })
    .await;
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "some-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    config.planning = dudko_agent::Planning::Off;
    let (result, events) = run_with(
        config,
        RunOptions {
            images: vec![png()],
            ..Default::default()
        },
    )
    .await;
    assert!(
        result.final_text.contains("can't take images"),
        "{}",
        result.final_text
    );
    assert!(
        result.final_text.contains("the provider said"),
        "{}",
        result.final_text
    );
    // The run ended there: not a blocked step with an answer written around it.
    assert!(of_type(&events, "step.complete").is_empty());
    assert_eq!(of_type(&events, "error")[0]["phase"], "run");
}

#[tokio::test]
async fn memory_keeps_a_mark_and_a_later_message_is_told_nothing_is_attached() {
    let (server, mut config) = scripted(one_step(), |seen| say(seen, "done")).await;
    let memory = Arc::new(MemoryStore::new());
    config.memory = Some(memory.clone());
    let store = Arc::new(MemoryRunStore::new());
    config.persistence = Some(store.clone());
    let agent = create_agent(config).await.unwrap();
    let first = agent
        .run(
            "what is in the picture?",
            RunOptions {
                images: vec![png().name("shot[1].png"), png()],
                ..Default::default()
            },
        )
        .await
        .unwrap();
    use dudko_agent::ContextStore;
    let stored = memory.load("default").await.unwrap();
    assert_eq!(
        stored[0].content,
        "what is in the picture?\n[attached: shot 1 .png, image 2]"
    );
    // The checkpoint says how many files the run carried - never the files.
    let snapshot = store.get(&first.run_id).unwrap();
    assert_eq!(snapshot["attachments"], 2);
    assert!(!snapshot.to_string().contains(&STANDARD.encode(PNG)));
    let before = server.requests().len();
    agent
        .run("and its size?", RunOptions::default())
        .await
        .unwrap();
    let seen = server.requests();
    for stage in ["planner", "executor", "synthesizer"] {
        let request = seen[before..]
            .iter()
            .find(|s| stage_of(s) == stage)
            .unwrap();
        let prompt = request.body["messages"][1]["content"].as_str().unwrap();
        assert!(
            prompt.contains("GOAL: and its size?\nNOTE: nothing is attached to THIS message."),
            "{stage}: {prompt}"
        );
    }
    // The first run, which carried files, was told no such thing.
    let prompt = seen[0].body["messages"][1]["content"][0]["text"]
        .as_str()
        .unwrap();
    assert!(!prompt.contains("nothing is attached"));
}

// ── tiers: the pure rules ────────────────────────────────────────────────────────────────────

#[test]
fn a_step_is_routed_by_its_complexity() {
    use ModelTier::{Light, Standard, Strong};
    let all = [Light, Standard, Strong];
    assert_eq!(pick_tier(Some("low"), &all), Some((Light, "planned")));
    assert_eq!(pick_tier(Some("medium"), &all), Some((Standard, "planned")));
    assert_eq!(pick_tier(Some("high"), &all), Some((Strong, "planned")));
    assert_eq!(pick_tier(None, &all), Some((Standard, "default")));
    assert_eq!(
        pick_tier(Some("enormous"), &all),
        Some((Standard, "default"))
    );
    // A tier that is not configured: the nearest one, the stronger on a tie.
    assert_eq!(
        pick_tier(Some("high"), &[Light, Standard]),
        Some((Standard, "fallback"))
    );
    assert_eq!(
        pick_tier(Some("medium"), &[Light, Strong]),
        Some((Strong, "fallback"))
    );
    assert_eq!(pick_tier(Some("low"), &[]), None);
    assert_eq!(next_stronger_tier(Light, &all), Some(Standard));
    assert_eq!(next_stronger_tier(Light, &[Light, Strong]), Some(Strong));
    assert_eq!(next_stronger_tier(Strong, &all), None);
}

fn call(name: &str, ok: bool, output: Value) -> ToolCall {
    ToolCall {
        name: name.into(),
        input: json!({}),
        output,
        ok,
    }
}

fn outcome(tool_calls: Vec<ToolCall>, blocked: bool) -> AttemptOutcome {
    AttemptOutcome {
        tool_calls,
        blocked,
        empty: false,
        cut: false,
        stopped: false,
    }
}

#[test]
fn guard_escalation_never_answers_a_refusal_or_a_budget() {
    assert_eq!(
        escalation_reason_of(&outcome(vec![], true)),
        Some("blocked")
    );
    // The person said no: a stronger model is not a second opinion on that.
    let denied = call("write", false, json!("Tool call denied by the user."));
    assert_eq!(escalation_reason_of(&outcome(vec![denied], true)), None);
    // The run's limits are not the model's weakness.
    let stopped = AttemptOutcome {
        stopped: true,
        ..outcome(vec![], true)
    };
    assert_eq!(escalation_reason_of(&stopped), None);
    let over = call(
        "write",
        false,
        json!({"name": "ToolBudgetError", "message": "spent"}),
    );
    assert_eq!(escalation_reason_of(&outcome(vec![over], true)), None);
    // A key, a quota or a stop is not fixed by another model either.
    for status in [401u16, 403, 429] {
        let err = Error::Api {
            message: "no".into(),
            status: Some(status),
            body: None,
            url: "http://127.0.0.1/".into(),
        };
        assert!(!is_escalatable_error(&err), "{status}");
    }
    assert!(!is_escalatable_error(&Error::aborted()));
    assert!(!is_escalatable_error(&Error::Timeout("t".into())));
    let server = Error::Api {
        message: "boom".into(),
        status: Some(500),
        body: None,
        url: "http://127.0.0.1/".into(),
    };
    assert!(is_escalatable_error(&server));
}

#[test]
fn guard_escalation_is_off_without_tiers_and_capped() {
    let on = resolve_escalation(None, true);
    assert!(on.enabled);
    assert_eq!((on.max_per_step, on.max_per_run), (1, 3));
    assert!(!resolve_escalation(None, false).enabled);
    let off = EscalationConfig {
        enabled: Some(false),
        ..Default::default()
    };
    assert!(!resolve_escalation(Some(&off), true).enabled);
    let zero = EscalationConfig {
        max_per_run: Some(0),
        ..Default::default()
    };
    assert!(!resolve_escalation(Some(&zero), true).enabled);
}

#[test]
fn guard_step_writes_replay_only_an_earlier_attempts_call() {
    let mut writes = StepWrites::default();
    let input = json!({"b": 2, "a": 1});
    writes.record("write", &input, &json!({"saved": true}));
    // Within the attempt that made it, the call runs again as asked.
    assert_eq!(writes.replayed("write", &input), None);
    writes.attempt += 1;
    // Key order aside, the same call is the same call.
    assert_eq!(
        writes.replayed("write", &json!({"a": 1, "b": 2})),
        Some(json!({"saved": true}))
    );
    assert_eq!(writes.replayed("write", &json!({"a": 1, "b": 3})), None);
    assert_eq!(writes.replayed("other", &input), None);
}

// ── tiers: the run ───────────────────────────────────────────────────────────────────────────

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

fn model_of(seen: &Seen) -> String {
    seen.body["model"].as_str().unwrap_or("").to_string()
}

#[tokio::test]
async fn steps_run_on_the_tier_the_planner_marked() {
    let plan = json!({"thought": "", "steps": [
        {"description": "look it up", "complexity": "low"},
        {"description": "think hard", "complexity": "high"},
        {"description": "write it"},
    ]});
    let (server, mut config) = scripted(plan, |seen| say(seen, "done")).await;
    config.executor_tiers = Some(tiers());
    let (result, events) = run_with(config, RunOptions::default()).await;
    let starts: Vec<(Value, Value, Value)> = of_type(&events, "step.start")
        .iter()
        .map(|e| {
            (
                e["tier"].clone(),
                e["model"].clone(),
                e["tierReason"].clone(),
            )
        })
        .collect();
    assert_eq!(
        starts,
        vec![
            (json!("light"), json!("light-model"), json!("planned")),
            (json!("strong"), json!("strong-model"), json!("planned")),
            (json!("standard"), json!("test-model"), json!("default")),
        ]
    );
    let seen = server.requests();
    let models: Vec<String> = seen
        .iter()
        .filter(|s| stage_of(s) == "executor")
        .map(model_of)
        .collect();
    assert_eq!(models, ["light-model", "strong-model", "test-model"]);
    // The planner was asked for a complexity, in its schema and in its prompt.
    let planner = seen.iter().find(|s| stage_of(s) == "planner").unwrap();
    assert!(system_of(planner).contains("complexity"));
    assert!(
        planner
            .body
            .to_string()
            .contains(r#""enum":["low","medium","high"]"#)
    );
    assert_eq!(result.trace[0].tier, Some(ModelTier::Light));
    assert_eq!(result.trace[0].model.as_deref(), Some("light-model"));
    assert!(result.trace[0].escalations.is_none());
    assert!(of_type(&events, "step.escalated").is_empty());
}

#[tokio::test]
async fn without_tiers_a_step_names_none() {
    let (server, config) = scripted(one_step(), |seen| say(seen, "done")).await;
    let (result, events) = run_with(config, RunOptions::default()).await;
    let start = of_type(&events, "step.start")[0];
    for key in ["tier", "model", "tierReason"] {
        assert!(start.get(key).is_none(), "{key}");
    }
    assert!(result.trace[0].tier.is_none());
    let planner = &server.requests()[0];
    assert!(!planner.body.to_string().contains("complexity"));
}

fn write_tool(calls: &Arc<AtomicU32>) -> dudko_agent::AgentTool {
    let calls = calls.clone();
    define_tool(
        "Write a note.",
        json!({"type": "object", "properties": {"text": {"type": "string"}}}),
        move |_input, _ctx| {
            let n = calls.fetch_add(1, Ordering::SeqCst) + 1;
            Box::pin(async move { Ok(json!({"saved": n})) })
        },
    )
}

/// The light model writes a note and gives up; the next tier is asked to carry on.
async fn escalating(
    calls: &Arc<AtomicU32>,
    stronger: impl Fn(&Seen) -> Reply + Send + Sync + 'static,
) -> (common::Server, AgentConfig) {
    let plan = json!({"thought": "", "steps": [{"description": "save it", "complexity": "low"}]});
    let (server, mut config) = scripted(plan, move |seen| {
        if model_of(seen) != "light-model" {
            return stronger(seen);
        }
        match tool_results(seen) {
            0 => openai_tool_call("write", json!({"text": "hello"})),
            _ => say(seen, "[[BLOCKER]] I cannot finish this"),
        }
    })
    .await;
    config.executor_tiers = Some(tiers());
    config.replan = false;
    config.tools.insert("write".into(), write_tool(calls));
    (server, config)
}

#[tokio::test]
async fn a_blocked_step_goes_on_on_the_next_tier() {
    let calls = Arc::new(AtomicU32::new(0));
    let (server, mut config) = escalating(&calls, |seen| say(seen, "finished")).await;
    let store = Arc::new(MemoryRunStore::new());
    config.persistence = Some(store.clone());
    let lines: Arc<Mutex<Vec<(String, String)>>> = Arc::default();
    let sink = lines.clone();
    config.log_level = Some("info".into());
    config.logger = Some(Arc::new(move |level: &str, message: &str| {
        sink.lock().unwrap().push((level.into(), message.into()))
    }));
    let (result, events) = run_with(config, RunOptions::default()).await;
    let escalated = of_type(&events, "step.escalated");
    assert_eq!(escalated.len(), 1);
    let e = escalated[0];
    assert_eq!(
        (&e["from"], &e["to"], &e["model"], &e["reason"]),
        (
            &json!("light"),
            &json!("standard"),
            &json!("test-model"),
            &json!("blocked")
        )
    );
    assert_eq!(e["step"]["description"], "save it");
    let step = &result.trace[0];
    assert!(!step.blocked);
    assert_eq!(step.summary, "finished");
    assert_eq!(step.tier, Some(ModelTier::Standard));
    assert_eq!(step.model.as_deref(), Some("test-model"));
    let made = serde_json::to_value(step.escalations.as_ref().unwrap()).unwrap();
    assert_eq!(
        made,
        json!([{"from": "light", "to": "standard", "reason": "blocked"}])
    );
    // The first attempt's call is part of the step.
    assert_eq!(step.tool_calls.len(), 1);
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    // The stronger model is told what happened, in the user prompt (the system prompt is the
    // same run-stable text for both).
    let seen = server.requests();
    let attempts: Vec<&Seen> = seen.iter().filter(|s| stage_of(s) == "executor").collect();
    let second = attempts.last().unwrap();
    assert_eq!(model_of(second), "test-model");
    let prompt = second.body["messages"][1]["content"].as_str().unwrap();
    assert!(prompt.contains("EARLIER ATTEMPT AT THIS STEP"), "{prompt}");
    assert!(
        prompt.contains(r#"- write {"text":"hello"} -> ok"#),
        "{prompt}"
    );
    assert_eq!(system_of(attempts[0]), system_of(second));
    // The checkpoint counts it; the logger heard of it.
    assert_eq!(store.get(&result.run_id).unwrap()["escalations"], 1);
    let lines = lines.lock().unwrap();
    assert!(
        lines
            .iter()
            .any(|(l, m)| l == "info" && m == "step 1 escalated light → standard (blocked)"),
        "{lines:?}"
    );
    assert_eq!(of_type(&events, "log").len(), 1);
}

/// The write one tier made and the next one was given the result of is one call, on a task's
/// undo journal too - also when a resume answers both from the run's call journal.
#[tokio::test]
async fn guard_a_write_replayed_across_tiers_is_counted_once_on_the_undo_journal() {
    let calls = Arc::new(AtomicU32::new(0));
    let hang = Arc::new(AtomicBool::new(true));
    let (held, waiting) = (hang.clone(), Arc::new(AtomicBool::new(false)));
    let reached = waiting.clone();
    let (_server, mut config) = escalating(&calls, move |seen| match tool_results(seen) {
        0 => openai_tool_call("write", json!({"text": "hello"})),
        _ if held.load(Ordering::SeqCst) => {
            reached.store(true, Ordering::SeqCst);
            Reply::hang()
        }
        _ => say(seen, "finished"),
    })
    .await;
    config.persistence = Some(Arc::new(MemoryRunStore::with_journal()));
    let desk = create_undo_desk(TaskUndoOptions::default()).unwrap();
    let cancel = tokio_util::sync::CancellationToken::new();
    let stopper = cancel.clone();
    let first = run_with(
        config.clone(),
        RunOptions {
            run_id: Some("run-T".into()),
            cancel: Some(cancel),
            undo: Some(desk.open("first")),
            ..Default::default()
        },
    );
    let stop = async {
        while !waiting.load(Ordering::SeqCst) {
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
        stopper.cancel();
    };
    let ((stopped, _), ()) = tokio::join!(first, stop);
    assert!(stopped.stopped);
    hang.store(false, Ordering::SeqCst);
    let live = desk.undo("first", None, None).await.unwrap();
    assert_eq!(live.irreversible[0].calls, 1);
    run_with(
        config,
        RunOptions {
            resume_from_run_id: Some("run-T".into()),
            undo: Some(desk.open("later")),
            ..Default::default()
        },
    )
    .await;
    let replayed = desk.undo("later", None, None).await.unwrap();
    assert_eq!(replayed.irreversible[0].calls, 1);
    assert_eq!(calls.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn guard_a_write_of_an_earlier_attempt_is_not_made_again() {
    let calls = Arc::new(AtomicU32::new(0));
    // The stronger model does not listen: it makes the very same call again.
    let (server, config) = escalating(&calls, |seen| match tool_results(seen) {
        0 => openai_tool_call("write", json!({"text": "hello"})),
        _ => say(seen, "finished"),
    })
    .await;
    let (result, events) = run_with(config, RunOptions::default()).await;
    assert_eq!(of_type(&events, "step.escalated").len(), 1);
    assert_eq!(calls.load(Ordering::SeqCst), 1, "the write ran twice");
    let step = &result.trace[0];
    assert_eq!(step.tool_calls.len(), 2);
    assert_eq!(step.tool_calls[0].output, json!({"saved": 1}));
    let again = step.tool_calls[1].output.as_str().unwrap();
    assert!(again.starts_with("[not run again:"), "{again}");
    assert!(again.contains(r#"{"saved":1}"#), "{again}");
    // One change was applied, not two.
    assert_eq!(result.applied, 1);
    // The model was shown the earlier result.
    let last = server
        .requests()
        .into_iter()
        .rfind(|s| stage_of(s) == "executor")
        .unwrap();
    assert!(last.body.to_string().contains("not run again"));
}

#[tokio::test]
async fn guard_escalation_stops_at_its_caps() {
    let calls = Arc::new(AtomicU32::new(0));
    // Nobody can do it: light, then standard - and no third attempt on strong (1 per step).
    let (server, config) = escalating(&calls, |seen| say(seen, "[[BLOCKER]] still cannot")).await;
    let (result, events) = run_with(config, RunOptions::default()).await;
    assert_eq!(of_type(&events, "step.escalated").len(), 1);
    assert!(result.trace[0].blocked);
    assert_eq!(result.trace[0].tier, Some(ModelTier::Standard));
    let models: Vec<String> = server
        .requests()
        .iter()
        .filter(|s| stage_of(s) == "executor")
        .map(model_of)
        .collect();
    assert!(!models.contains(&"strong-model".to_string()), "{models:?}");

    // Switched off: the step stays where the planner put it.
    let calls = Arc::new(AtomicU32::new(0));
    let (_server, mut config) = escalating(&calls, |seen| say(seen, "finished")).await;
    config.escalation = Some(EscalationConfig {
        enabled: Some(false),
        ..Default::default()
    });
    let (result, events) = run_with(config, RunOptions::default()).await;
    assert!(of_type(&events, "step.escalated").is_empty());
    assert!(result.trace[0].blocked);
    assert_eq!(result.trace[0].tier, Some(ModelTier::Light));
}

// ── context editing ──────────────────────────────────────────────────────────────────────────

fn round(id: &str, output: &str) -> Vec<ModelMessage> {
    vec![
        ModelMessage {
            role: Role::Assistant,
            content: vec![ContentPart::ToolCall {
                tool_call_id: id.into(),
                tool_name: "read".into(),
                input: json!({"id": id}),
                signature: None,
            }],
        },
        ModelMessage {
            role: Role::Tool,
            content: vec![ContentPart::ToolResult {
                tool_call_id: id.into(),
                tool_name: "read".into(),
                output: ToolResultOutput {
                    kind: OutputKind::Text,
                    value: json!(output),
                },
            }],
        },
    ]
}

fn result_texts(messages: &[ModelMessage]) -> Vec<String> {
    messages
        .iter()
        .flat_map(|m| &m.content)
        .filter_map(|p| match p {
            ContentPart::ToolResult { output, .. } => Some(output.text()),
            _ => None,
        })
        .collect()
}

#[test]
fn stale_tool_results_become_stubs_and_stay_stubs() {
    let big = "x".repeat(4000);
    let mut messages = vec![ModelMessage::user("go")];
    for id in ["a", "b", "c", "d", "e"] {
        messages.extend(round(id, &big));
    }
    // Under the trigger nothing changes.
    let mut idle = ToolResultClearer::new(ToolResultClearing {
        trigger_tokens: 1_000_000,
        keep: Some(2),
    });
    let (same, info) = idle.edit(&messages);
    assert_eq!(same, messages);
    assert!(info.is_none());

    let mut clearer = ToolResultClearer::new(ToolResultClearing {
        trigger_tokens: 100,
        keep: Some(2),
    });
    let (edited, info) = clearer.edit(&messages);
    let info = info.unwrap();
    assert_eq!(info.cleared, 3);
    assert!(info.after_tokens < info.before_tokens);
    let texts = result_texts(&edited);
    let stub = "[read result cleared to save context — call the tool again if you still need it]";
    assert_eq!(texts, [stub, stub, stub, big.as_str(), big.as_str()]);
    // The calls stay: the model knows what it did. The input is not touched.
    assert_eq!(edited.len(), messages.len());
    assert_eq!(result_texts(&messages)[0], big);
    // Sticky: the next round clears one more and never brings one back.
    messages.extend(round("f", &big));
    let (edited, info) = clearer.edit(&messages);
    assert_eq!(info.unwrap().cleared, 1);
    assert_eq!(
        result_texts(&edited).iter().filter(|t| *t == stub).count(),
        4
    );
}

#[tokio::test]
async fn a_steps_old_tool_results_are_cleared_past_the_threshold() {
    let big = "y".repeat(3000);
    let payload = big.clone();
    let read = define_tool(
        "Read a page.",
        json!({"type": "object", "properties": {"n": {"type": "number"}}}),
        move |_input, _ctx| {
            let payload = payload.clone();
            Box::pin(async move { Ok(json!(payload)) })
        },
    );
    let script = |seen: &Seen| match tool_results(seen) {
        n if n < 4 => openai_tool_call("read", json!({"n": n})),
        _ => say(seen, "done"),
    };
    let (server, mut config) = scripted(one_step(), script).await;
    config.tools.insert("read".into(), read.clone());
    config.max_steps_per_task = Some(8);
    config.compaction = Some(CompactionConfig {
        clear_tool_results_after_tokens: Some(1500),
        keep_tool_results: Some(2),
        ..Default::default()
    });
    let (result, events) = run_with(config, RunOptions::default()).await;
    assert_eq!(result.trace[0].tool_calls.len(), 4);
    let compacted: Vec<&Value> = of_type(&events, "context.compacted")
        .into_iter()
        .filter(|e| e["scope"] == "tool-results")
        .collect();
    assert!(!compacted.is_empty());
    assert!(compacted[0]["afterTokens"].as_u64() < compacted[0]["beforeTokens"].as_u64());
    let last = server
        .requests()
        .into_iter()
        .rfind(|s| stage_of(s) == "executor")
        .unwrap();
    let results: Vec<String> = last.body["messages"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|m| m["role"] == "tool")
        .map(|m| m["content"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(results.len(), 4);
    assert!(
        results[0].starts_with("[read result cleared"),
        "{}",
        results[0]
    );
    assert_eq!(results[2], big);
    assert_eq!(results[3], big);
    // The step's record keeps every result as the tool gave it.
    assert_eq!(result.trace[0].tool_calls[0].output, json!(big));

    // 0 = never.
    let (server, mut config) = scripted(one_step(), script).await;
    config.tools.insert("read".into(), read);
    config.max_steps_per_task = Some(8);
    config.compaction = Some(CompactionConfig {
        clear_tool_results_after_tokens: Some(0),
        ..Default::default()
    });
    let (_, events) = run_with(config, RunOptions::default()).await;
    assert!(of_type(&events, "context.compacted").is_empty());
    assert!(
        !server
            .requests()
            .iter()
            .any(|s| s.body.to_string().contains("result cleared"))
    );
}

// ── prompt caching ───────────────────────────────────────────────────────────────────────────

#[test]
fn anthropic_rolls_a_breakpoint_over_the_newest_message() {
    let model = AnthropicModel::new("claude-sonnet-4-5");
    let mut messages = vec![ModelMessage::user("go")];
    messages.extend(round("a", "one"));
    messages.extend(round("b", "two"));
    let mut options = CallOptions {
        system: Some("be brief".into()),
        cache_system: true,
        cache_last_message: true,
        messages,
        ..Default::default()
    };
    let body = model.request_body(&options, true);
    let ephemeral = json!({"type": "ephemeral"});
    assert_eq!(body["system"][0]["cache_control"], ephemeral);
    let sent = body["messages"].as_array().unwrap();
    let last = sent.last().unwrap()["content"].as_array().unwrap();
    assert_eq!(last.last().unwrap()["cache_control"], ephemeral);
    // Two breakpoints in the request: the system prompt and the newest block.
    assert_eq!(body.to_string().matches("cache_control").count(), 2);
    // A lifetime, when one is asked for.
    options.provider_options = Map::from_iter([(
        "anthropic".to_string(),
        json!({"cacheControl": {"type": "ephemeral", "ttl": "1h"}}),
    )]);
    let body = model.request_body(&options, true);
    let hour = json!({"type": "ephemeral", "ttl": "1h"});
    assert_eq!(body["system"][0]["cache_control"], hour);
    assert_eq!(
        body["messages"].as_array().unwrap().last().unwrap()["content"][0]["cache_control"],
        hour
    );
    assert!(body.get("cacheControl").is_none());
    // Off: none.
    options.cache_system = false;
    options.cache_last_message = false;
    assert!(
        !model
            .request_body(&options, true)
            .to_string()
            .contains("cache_control")
    );
}

async fn cache_keys(
    provider: &str,
    configure: impl FnOnce(&mut AgentConfig),
) -> Vec<(String, Value)> {
    let (server, mut config) = scripted(one_step(), |seen| say(seen, "done")).await;
    config.model = ProviderModelSpec::new(provider, "test-model")
        .base_url(format!("{}/v1", server.url))
        .api_key("test")
        .into();
    config.client_name = Some("acme".into());
    configure(&mut config);
    run_with(config, RunOptions::default()).await;
    server
        .requests()
        .iter()
        .map(|s| (stage_of(s).to_string(), s.body["prompt_cache_key"].clone()))
        .collect()
}

#[tokio::test]
async fn openai_gets_a_prompt_cache_key_per_stage() {
    let keys = cache_keys("openai", |_| {}).await;
    assert!(keys.len() >= 3);
    for (stage, key) in &keys {
        assert_eq!(key, &json!(format!("acme:{stage}")), "{stage}");
    }
    let keys = cache_keys("openai", |c| {
        c.prompt_cache = Some(PromptCacheOptions {
            key: Some("tenant-7".into()),
            ttl: None,
        })
    })
    .await;
    assert!(keys.iter().all(|(_, k)| k == "tenant-7"), "{keys:?}");
    // Off with prompt caching; and never sent to an endpoint that is not OpenAI's own.
    let keys = cache_keys("openai", |c| c.prompt_caching = Some(false)).await;
    assert!(keys.iter().all(|(_, k)| k.is_null()), "{keys:?}");
    let keys = cache_keys("openai-compatible", |_| {}).await;
    assert!(keys.iter().all(|(_, k)| k.is_null()), "{keys:?}");
}

// ── the provider registry, provider options, the logger ──────────────────────────────────────

#[tokio::test]
async fn a_host_registers_a_provider_of_its_own() {
    let (server, mut config) = scripted(one_step(), |seen| say(seen, "done")).await;
    let base = format!("{}/v1", server.url);
    let built: Arc<Mutex<Vec<(String, Option<String>, String)>>> = Arc::default();
    let log = built.clone();
    register_provider(
        "acme-cloud",
        Arc::new(move |spec, key, build| {
            log.lock().unwrap().push((
                spec.model.clone(),
                key.clone(),
                build.client_name.to_string(),
            ));
            let model =
                OpenAICompatibleModel::named("acme-cloud", spec.model.clone(), base.clone());
            Ok(Arc::new(model) as Arc<dyn LanguageModel>)
        }),
    )
    .unwrap();
    assert!(provider_types().contains(&"acme-cloud".to_string()));
    config.model = ProviderModelSpec::new("acme-cloud", "acme-1")
        .api_key("k")
        .into();
    config.client_name = Some("host".into());
    let (result, _) = run_with(config, RunOptions::default()).await;
    assert_eq!(result.final_text, "the final answer");
    assert_eq!(server.requests()[0].body["model"], "acme-1");
    let built = built.lock().unwrap().clone();
    assert_eq!(
        built[0],
        (
            "acme-1".to_string(),
            Some("k".to_string()),
            "host".to_string()
        )
    );
    assert!(unregister_provider("acme-cloud"));
    assert!(!unregister_provider("acme-cloud"));
    let gone = create_agent(AgentConfig::new(ProviderModelSpec::new(
        "acme-cloud",
        "acme-1",
    )))
    .await;
    let message = gone.unwrap_err().to_string();
    assert!(message.contains("acme-cloud"), "{message}");
}

#[test]
fn guard_a_built_in_provider_type_cannot_be_replaced() {
    for ty in ["openai", "anthropic", "google", "openai-compatible", ""] {
        let refused = register_provider(
            ty,
            Arc::new(|_, _, _| Err(Error::Config("never built".into()))),
        );
        let message = refused.unwrap_err().to_string();
        assert!(message.contains("cannot be replaced"), "{ty:?}: {message}");
    }
    assert!(!provider_types().iter().any(String::is_empty));
}

#[tokio::test]
async fn a_specs_provider_options_reach_the_request_under_the_calls_own() {
    let (server, mut config) = scripted(one_step(), |seen| say(seen, "done")).await;
    let options = |v: Value| v.as_object().unwrap().clone();
    config.model = ProviderModelSpec::new("openai-compatible", "test-model")
        .base_url(format!("{}/v1", server.url))
        .api_key("test")
        .provider_options(options(json!({"openai": {"top_p": 0.5, "user": "u-1"}})))
        .into();
    config.planner = Some(StageModel::Override(StageOverride {
        provider_options: Some(options(json!({"openai": {"top_p": 0.9}}))),
        ..Default::default()
    }));
    run_with(config, RunOptions::default()).await;
    let seen = server.requests();
    let planner = seen.iter().find(|s| stage_of(s) == "planner").unwrap();
    assert_eq!(planner.body["top_p"], 0.9);
    // A stage's own options replace the spec's, as its headers do.
    assert!(planner.body.get("user").is_none());
    let executor = seen.iter().find(|s| stage_of(s) == "executor").unwrap();
    assert_eq!(executor.body["top_p"], 0.5);
    assert_eq!(executor.body["user"], "u-1");
}

#[test]
fn the_logger_hears_what_its_level_lets_through() {
    assert!(log_passes(None, "warn"));
    assert!(log_passes(None, "error"));
    assert!(!log_passes(None, "info"));
    assert!(log_passes(Some("debug"), "info"));
    assert!(!log_passes(Some("silent"), "error"));
    assert!(!log_passes(Some("error"), "warn"));
    // An unknown level is the default; an unknown line is dropped.
    assert!(log_passes(Some("loud"), "warn"));
    assert!(!log_passes(Some("debug"), "shout"));
}

#[tokio::test]
async fn warnings_reach_the_logger_beside_on_warning() {
    // A planner whose native output is not a plan: the salvage is a warning.
    let plan = json!({"reply": "", "plan": ["do the work"]});
    let heard = |level: Option<&str>| {
        let plan = plan.clone();
        let level = level.map(str::to_string);
        async move {
            let (_server, mut config) = scripted(plan, |seen| say(seen, "done")).await;
            let lines: Arc<Mutex<Vec<(String, String)>>> = Arc::default();
            let (sink, warned) = (lines.clone(), Arc::new(AtomicU32::new(0)));
            let count = warned.clone();
            config.logger = Some(Arc::new(move |l: &str, m: &str| {
                sink.lock().unwrap().push((l.into(), m.into()))
            }));
            config.on_warning = Some(Arc::new(move |_m: &str| {
                count.fetch_add(1, Ordering::SeqCst);
            }));
            config.log_level = level;
            run_with(config, RunOptions::default()).await;
            let lines = lines.lock().unwrap().clone();
            (lines, warned.load(Ordering::SeqCst))
        }
    };
    let (lines, warned) = heard(None).await;
    assert!(warned >= 1);
    assert!(!lines.is_empty() && lines.len() as u32 <= warned);
    assert!(lines.iter().all(|(l, _)| l == "warn"));
    assert!(
        lines[0]
            .1
            .contains("planner: native structured output failed"),
        "{lines:?}"
    );
    let (lines, warned) = heard(Some("silent")).await;
    assert!(lines.is_empty());
    assert!(warned >= 1, "on_warning is its own channel");
}

// ── thinking ─────────────────────────────────────────────────────────────────────────────────

#[test]
fn a_stage_that_asks_for_no_thoughts_streams_none() {
    let quiet = ThinkingConfig {
        level: Some("high".into()),
        include_thoughts: Some(false),
        ..Default::default()
    };
    let loud = ThinkingConfig::level("high");
    let none = HashMap::new();
    assert!(stage_emits_thoughts(Stage::Executor, None, &none));
    assert!(stage_emits_thoughts(Stage::Executor, Some(&loud), &none));
    assert!(!stage_emits_thoughts(Stage::Executor, Some(&quiet), &none));
    // A stage's own entry wins, either way.
    let own = HashMap::from([(Stage::Synthesizer, Some(loud.clone()))]);
    assert!(stage_emits_thoughts(Stage::Synthesizer, Some(&quiet), &own));
    assert!(!stage_emits_thoughts(Stage::Executor, Some(&quiet), &own));
    let off = HashMap::from([(Stage::Executor, None)]);
    assert!(stage_emits_thoughts(Stage::Executor, Some(&quiet), &off));
}

#[test]
fn manual_thinking_is_told_apart() {
    let claude = AnthropicModel::new("claude-sonnet-4-5");
    let gpt = OpenAICompatibleModel::named("openai", "gpt-5", "http://127.0.0.1:1/v1");
    let none = Map::new();
    assert!(!is_manual_thinking(&claude, None, &none));
    assert!(!is_manual_thinking(&claude, Some("none"), &none));
    // This crate's Anthropic provider turns a level into a budget: manual thinking.
    assert!(is_manual_thinking(&claude, Some("high"), &none));
    assert!(!is_manual_thinking(&gpt, Some("high"), &none));
    let budget = Map::from_iter([(
        "anthropic".to_string(),
        json!({"thinking": {"type": "enabled", "budgetTokens": 2048}}),
    )]);
    assert!(is_manual_thinking(&gpt, None, &budget));
}

// ── a model's own window, and a tier's ───────────────────────────────────────────────────────

/// A model that says its own window (a local server the host built it for).
struct Windowed(OpenAICompatibleModel, u64);

#[async_trait::async_trait]
impl LanguageModel for Windowed {
    fn provider(&self) -> &str {
        self.0.provider()
    }
    fn model_id(&self) -> &str {
        self.0.model_id()
    }
    fn context_window_tokens(&self) -> Option<u64> {
        Some(self.1)
    }
    async fn do_stream(
        &self,
        options: CallOptions,
    ) -> dudko_agent::Result<dudko_agent::llm::model::PartStream> {
        self.0.do_stream(options).await
    }
}

#[test]
fn guard_fit_compaction_to_window_caps_the_window_and_everything_sized_from_it() {
    use dudko_agent::context_window::fit_compaction_to_window;
    use dudko_agent::memory::compress::resolve_compaction;
    let configured = CompactionConfig {
        context_window_tokens: Some(8000),
        threshold_tokens: Some(6000),
        ..Default::default()
    };
    let fitted = fit_compaction_to_window(
        resolve_compaction(Some(&configured)),
        Some(&configured),
        Some(4096),
    );
    assert_eq!(fitted.context_window_tokens, 4096);
    // A threshold set for a larger window comes down to 95% of the model's real one ...
    assert_eq!(fitted.threshold_tokens, 3891);
    // ... and an unset one is the default share (85%) of it.
    let bare = fit_compaction_to_window(resolve_compaction(None), None, Some(4096));
    assert_eq!(bare.threshold_tokens, 3481);
    assert_eq!(fitted.clear_tool_results_after_tokens, 1024);
    assert_eq!(fitted.max_tool_output_chars, 4096);
    assert_eq!(fitted.keep_tool_results, 1);
    // A larger model window does not raise what the host chose.
    let roomy = fit_compaction_to_window(
        resolve_compaction(Some(&configured)),
        Some(&configured),
        Some(32768),
    );
    assert_eq!(roomy.context_window_tokens, 8000);
    // No known model window: the configuration stands as it is.
    let cloud = resolve_compaction(Some(&configured));
    assert_eq!(
        fit_compaction_to_window(cloud, Some(&configured), None),
        cloud
    );
    // "Never" stays never.
    let never = CompactionConfig {
        clear_tool_results_after_tokens: Some(0),
        max_tool_output_chars: Some(0),
        ..Default::default()
    };
    let kept = fit_compaction_to_window(resolve_compaction(Some(&never)), Some(&never), Some(4096));
    assert_eq!(kept.clear_tool_results_after_tokens, 0);
    assert_eq!(kept.max_tool_output_chars, 0);
    // The ratio follows the window of the model that is really there.
    let ratio = CompactionConfig {
        threshold_ratio: Some(0.9),
        ..Default::default()
    };
    assert_eq!(
        fit_compaction_to_window(resolve_compaction(Some(&ratio)), Some(&ratio), Some(4096))
            .threshold_tokens,
        3686
    );
}

#[test]
fn guard_a_tiers_window_is_its_own_never_past_the_stated_never_below_the_runs() {
    use dudko_agent::context_window::tier_window;
    // Its own window, bounded by the one the host stated.
    assert_eq!(tier_window(16_384, Some(16_384), Some(64_000)), 16_384);
    assert_eq!(tier_window(16_384, Some(200_000), Some(64_000)), 64_000);
    assert_eq!(tier_window(16_384, Some(32_768), None), 32_768);
    // A model that does not know its window writes into the stated one, else the run's.
    assert_eq!(tier_window(16_384, None, Some(64_000)), 64_000);
    assert_eq!(tier_window(16_384, None, None), 16_384);
    // Never less than the run's: the step's prompt was sized for that one.
    assert_eq!(tier_window(16_384, Some(4_096), Some(64_000)), 16_384);
}

#[tokio::test]
async fn guard_each_tier_writes_into_its_own_window_and_the_smallest_bounds_the_run() {
    let plan = json!({"thought": "", "steps": [
        {"description": "look it up", "complexity": "low"},
        {"description": "write it"},
    ]});
    let (server, mut config) = scripted(plan, |seen| say(seen, "done")).await;
    let light = Windowed(
        OpenAICompatibleModel::named("local", "light-model", format!("{}/v1", server.url)),
        16_384,
    );
    config.executor_tiers = Some(ExecutorTiersConfig {
        light: Some(StageModel::Full(dudko_agent::ModelRef::Model(Arc::new(
            light,
        )))),
        standard: None,
        strong: None,
    });
    config.compaction = Some(CompactionConfig {
        context_window_tokens: Some(64_000),
        ..Default::default()
    });
    let (_, events) = run_with(config, RunOptions::default()).await;
    assert!(!events.iter().any(|e| e["type"] == "error"), "{events:?}");
    let caps: Vec<(String, String, Value)> = server
        .requests()
        .iter()
        .map(|s| {
            (
                stage_of(s).to_string(),
                model_of(s),
                s.body["max_tokens"].clone(),
            )
        })
        .collect();
    let cap = |stage: &str, model: &str| {
        caps.iter()
            .find(|(s, m, _)| s == stage && m == model)
            .map(|(_, _, c)| c.clone())
            .unwrap_or_else(|| panic!("no {stage} call on {model}: {caps:?}"))
    };
    // The run fits the smallest window in play (16384): the planner's and the synthesizer's
    // shares of it.
    assert_eq!(cap("planner", "test-model"), json!(256));
    assert_eq!(cap("synthesizer", "test-model"), json!(512));
    // The light tier writes into its own 16384 tokens (3/320 of it, at least 384) ...
    assert_eq!(cap("executor", "light-model"), json!(384));
    // ... the standard tier, which does not know its window, into the 64000 the host stated.
    assert_eq!(cap("executor", "test-model"), json!(600));
}

// ── attachments: an S3 location ───────────────────────────────────────────────────────────────

#[test]
fn guard_an_s3_location_is_a_bucket_and_a_key_and_nothing_else() {
    let parts = attachment_parts(&[
        RunFile::text("s3://my-bucket/photos/cat.png"),
        RunFile::text("s3://my-bucket/report.pdf"),
    ])
    .unwrap();
    for (part, mt) in parts.iter().zip(["image/png", "application/pdf"]) {
        match part {
            ContentPart::File {
                data: None,
                url: Some(url),
                media_type,
                ..
            } => {
                assert!(url.starts_with("s3://my-bucket/"), "{url}");
                assert_eq!(media_type, mt);
            }
            other => panic!("{other:?}"),
        }
    }
    for bad in [
        "s3://my-bucket",
        "s3://my-bucket/",
        "s3://my-bucket/a.png?versionId=1",
        "s3://my-bucket/a.png#x",
        "s3://my-bucket:9000/a.png",
        "s3://user:pass@my-bucket/a.png",
        "s3:///a.png",
    ] {
        let m = invalid(&[RunFile::text(bad).media_type("image/png")]);
        assert!(
            m.contains("s3://") || m.contains("credentials"),
            "{bad}: {m}"
        );
    }
}

#[tokio::test]
async fn guard_an_s3_attachment_is_refused_unless_every_model_is_bedrock() {
    let (server, config) = scripted(one_step(), |seen| say(seen, "done")).await;
    let (result, events) = run_with(
        config,
        RunOptions {
            images: vec![RunFile::text("s3://my-bucket/cat.png")],
            ..Default::default()
        },
    )
    .await;
    assert_eq!(server.requests().len(), 0, "a token was spent");
    assert!(
        result
            .final_text
            .contains("an s3:// location is read by Amazon Bedrock only"),
        "{}",
        result.final_text
    );
    assert!(of_type(&events, "plan.created").is_empty());
    // An http(s) picture is not affected by the rule.
    let (server, config) = scripted(one_step(), |seen| say(seen, "done")).await;
    let (result, _) = run_with(
        config,
        RunOptions {
            images: vec![RunFile::text("https://example.com/cat.png")],
            ..Default::default()
        },
    )
    .await;
    assert!(!server.requests().is_empty());
    assert!(
        !result.final_text.contains("s3://"),
        "{}",
        result.final_text
    );
}
