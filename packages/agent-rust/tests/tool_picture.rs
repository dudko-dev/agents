//! A picture a tool returns (the AI SDK's `toModelOutput`, `AgentTool::to_model_output`): what
//! the model is shown of a result, the output cap on it, and the call journal's record of it -
//! a resumed run shows the model the recorded parts and never asks the hook again. Against a
//! scripted OpenAI-compatible endpoint on loopback (its tool message is the parts as JSON text;
//! the Anthropic and Gemini shapes are pinned in `tests/providers.rs`).

mod common;

use common::{Reply, Seen, openai_json, openai_text, openai_tool_call, serve_with, system_of};
use dudko_agent::llm::model::{ToolContentPart, ToolResultOutput};
use dudko_agent::{
    AgentConfig, CompactionConfig, EventEnvelope, MemoryRunStore, ModelOutputArgs, Planning,
    ProviderModelSpec, RunOptions, RunPersistence, Synthesize, ToolMode, create_agent, define_tool,
};
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

const PNG_B64: &str = "iVBORw0KGgo=";

fn say(seen: &Seen, text: &str) -> Reply {
    if seen.body["stream"] == json!(true) {
        openai_text(text)
    } else {
        openai_json(text)
    }
}

/// The tool messages of a request, as the parts each carries (the JSON text parsed back).
fn tool_messages(seen: &Seen) -> Vec<Value> {
    seen.body["messages"]
        .as_array()
        .map(|m| {
            m.iter()
                .filter(|m| m["role"] == "tool")
                .map(|m| {
                    let text = m["content"].as_str().unwrap_or("");
                    serde_json::from_str(text).unwrap_or(Value::String(text.into()))
                })
                .collect()
        })
        .unwrap_or_default()
}

struct Script {
    server: common::Server,
    hang: Arc<AtomicBool>,
    /// The tool messages of every executor request the model got.
    live: Arc<Mutex<Vec<Vec<Value>>>>,
    shots: Arc<AtomicU32>,
    hooks: Arc<AtomicU32>,
}

async fn script() -> Script {
    let hang = Arc::new(AtomicBool::new(false));
    let live: Arc<Mutex<Vec<Vec<Value>>>> = Arc::default();
    let (h, l) = (hang.clone(), live.clone());
    let server = serve_with(move |_, seen| {
        if !system_of(seen).contains("You are the EXECUTOR") {
            return say(seen, "the final answer");
        }
        let tools = tool_messages(seen);
        let results = tools.len();
        l.lock().unwrap().push(tools);
        if results == 0 {
            openai_tool_call("screenshot", json!({"page": "home"}))
        } else if h.load(Ordering::SeqCst) {
            Reply::hang()
        } else {
            say(seen, "it shows a cat")
        }
    })
    .await;
    Script {
        server,
        hang,
        live,
        shots: Arc::default(),
        hooks: Arc::default(),
    }
}

impl Script {
    fn config(&self, store: Option<Arc<dyn RunPersistence>>, cap: Option<usize>) -> AgentConfig {
        let mut config = AgentConfig::new(
            ProviderModelSpec::new("openai-compatible", "test-model")
                .base_url(format!("{}/v1", self.server.url))
                .api_key("test"),
        );
        config.tool_mode = ToolMode::Native;
        config.planning = Planning::Off;
        config.synthesize = Synthesize::Off;
        config.replan = false;
        config.persistence = store;
        config.compaction = cap.map(|c| CompactionConfig {
            max_tool_output_chars: Some(c),
            ..Default::default()
        });
        let (shots, hooks) = (self.shots.clone(), self.hooks.clone());
        config.tools.insert(
            "screenshot".into(),
            define_tool(
                "Take a screenshot of a page.",
                json!({"type": "object", "properties": {"page": {"type": "string"}}}),
                move |_input, _ctx| {
                    shots.fetch_add(1, Ordering::SeqCst);
                    async { Ok(json!({"png": PNG_B64, "caption": "The page as it looks now."})) }
                },
            )
            .to_model_output(move |args: ModelOutputArgs| {
                hooks.fetch_add(1, Ordering::SeqCst);
                async move {
                    ToolResultOutput::content(vec![
                        ToolContentPart::Text(format!(
                            "{} ({} of {})",
                            args.output["caption"].as_str().unwrap_or(""),
                            args.tool_call_id,
                            args.input["page"].as_str().unwrap_or("")
                        )),
                        ToolContentPart::image(
                            args.output["png"].as_str().unwrap_or(""),
                            "image/png",
                        ),
                    ])
                }
            }),
        );
        config
    }

    async fn run(
        &self,
        config: AgentConfig,
        options: RunOptions,
    ) -> (dudko_agent::RunResult, Vec<Value>) {
        let agent = create_agent(config).await.unwrap();
        let events: Arc<Mutex<Vec<Value>>> = Arc::default();
        let log = events.clone();
        let result = tokio::time::timeout(
            Duration::from_secs(20),
            agent.run(
                "what does the home page look like?",
                RunOptions {
                    on_event: Some(Arc::new(move |e: &EventEnvelope| {
                        log.lock().unwrap().push(serde_json::to_value(e).unwrap())
                    })),
                    ..options
                },
            ),
        )
        .await
        .expect("the run ends")
        .unwrap();
        let events = events.lock().unwrap().clone();
        (result, events)
    }
}

fn shown_parts() -> Value {
    json!([
        {"type": "text", "text": "The page as it looks now. (call_1 of home)"},
        {"type": "file", "mediaType": "image/png", "data": {"type": "data", "data": PNG_B64}},
    ])
}

#[tokio::test]
async fn the_model_is_shown_what_to_model_output_makes_of_the_result() {
    let s = script().await;
    let (result, events) = s.run(s.config(None, None), RunOptions::default()).await;
    assert_eq!(result.final_text, "it shows a cat");
    let live = s.live.lock().unwrap().clone();
    assert_eq!(live[1], [shown_parts()]);
    assert_eq!(s.hooks.load(Ordering::SeqCst), 1);
    // The event carries the tool's own result, not the picture made of it.
    let done: Vec<&Value> = events
        .iter()
        .filter(|e| e["type"] == "step.tool-result")
        .collect();
    assert_eq!(done.len(), 1, "{events:?}");
    assert_eq!(done[0]["output"]["png"], PNG_B64);
}

#[tokio::test]
async fn guard_the_output_cap_clips_the_text_parts_of_a_picture_and_keeps_the_picture() {
    let s = script().await;
    s.run(s.config(None, Some(10)), RunOptions::default()).await;
    let live = s.live.lock().unwrap().clone();
    let parts = &live[1][0];
    let text = parts[0]["text"].as_str().unwrap();
    assert!(text.starts_with("The page a"), "{text}");
    assert!(!text.contains("call_1 of home"), "{text}");
    assert_eq!(parts[1], shown_parts()[1]);
}

#[tokio::test]
async fn guard_the_journal_records_what_the_model_saw_and_a_resume_shows_it_without_the_hook() {
    let s = script().await;
    let store = Arc::new(MemoryRunStore::with_journal());
    // Stop the run while the model holds the request that carries the picture.
    s.hang.store(true, Ordering::SeqCst);
    let cancel = CancellationToken::new();
    let (stopper, live) = (cancel.clone(), s.live.clone());
    tokio::spawn(async move {
        while live.lock().unwrap().len() < 2 {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        stopper.cancel();
    });
    let (stopped, _) = s
        .run(
            s.config(Some(store.clone()), None),
            RunOptions {
                cancel: Some(cancel),
                run_id: Some("run-P".into()),
                ..Default::default()
            },
        )
        .await;
    assert!(stopped.stopped);
    s.hang.store(false, Ordering::SeqCst);
    s.live.lock().unwrap().clear();
    let entries = store.run_journal().unwrap().entries("run-P");
    let tool = entries.iter().find(|e| e["kind"] == "tool").unwrap();
    assert_eq!(
        tool["model"],
        json!({"type": "content", "value": shown_parts()})
    );
    assert_eq!(
        (
            s.shots.load(Ordering::SeqCst),
            s.hooks.load(Ordering::SeqCst)
        ),
        (1, 1)
    );

    let (resumed, events) = s
        .run(
            s.config(Some(store.clone()), None),
            RunOptions {
                resume_from_run_id: Some("run-P".into()),
                ..Default::default()
            },
        )
        .await;
    assert_eq!(resumed.final_text, "it shows a cat");
    // Neither the tool nor its hook ran again; the model saw the recorded parts.
    assert_eq!(
        (
            s.shots.load(Ordering::SeqCst),
            s.hooks.load(Ordering::SeqCst)
        ),
        (1, 1)
    );
    let live = s.live.lock().unwrap().clone();
    assert_eq!(live.last().unwrap(), &vec![shown_parts()]);
    assert!(events.iter().all(|e| e["type"] != "journal.diverged"));
}

#[test]
fn a_picture_in_a_tool_result_counts_as_one_picture_never_its_bytes() {
    use dudko_agent::llm::context_editing::{MEDIA_PART_TOKENS, estimate_messages};
    use dudko_agent::llm::model::{ContentPart, ModelMessage, Role};
    let message = |parts: Vec<ToolContentPart>| ModelMessage {
        role: Role::Tool,
        content: vec![ContentPart::ToolResult {
            tool_call_id: "c".into(),
            tool_name: "t".into(),
            output: ToolResultOutput::content(parts),
        }],
    };
    let text = estimate_messages(&[message(vec![ToolContentPart::Text("hi".into())])]);
    let small = estimate_messages(&[message(vec![
        ToolContentPart::Text("hi".into()),
        ToolContentPart::image("AAAA", "image/png"),
    ])]);
    let big = estimate_messages(&[message(vec![
        ToolContentPart::Text("hi".into()),
        ToolContentPart::image("A".repeat(400_000), "image/png"),
    ])]);
    assert_eq!(small, big, "the bytes are never counted");
    assert!(small >= text + MEDIA_PART_TOKENS);
}
