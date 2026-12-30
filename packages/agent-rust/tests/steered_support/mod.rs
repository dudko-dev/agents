//! A message steered into a gateway's running turn whose process then ends, killed or closed,
//! in the model call that follows the message's delivery - and the gateway that goes on from
//! the store. Shared by the file store's tests and the shared store's.
#![allow(dead_code)]

use crate::common::{Reply, Seen, Server, openai_json, openai_text, openai_tool_call, serve_with};
use dudko_agent::gateway::{Gateway, GatewayOptions, bind, serve};
use dudko_agent::orchestrator::{GraphEditTrigger, OrchestratorConfig};
use dudko_agent::{
    AgentConfig, AgentMode, Planning, ProviderModelSpec, ReplanAfter, Synthesize, ToolMode,
    define_tool,
};
use futures::StreamExt;
use futures::future::BoxFuture;
use serde_json::{Value, json};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

pub const BOB: &str = "also mail Bob";

/// Where the message is delivered.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Taken {
    /// A step's next tool-calling round.
    Round,
    /// The end of a step.
    Step,
    /// Before the answer, the steps done: said while the replanner thought.
    Final,
    /// Before the answer, a graph done whose editor is not asked about messages.
    GraphFinal,
    /// The same, the graph ended by a node that failed: on a resume it may go on.
    FailedFinal,
    /// The end of a graph's wave with `steer_nodes`: before the editor is asked.
    Wave,
    /// The same, and the first process ends in the node after the editor's answer.
    Weighed,
    /// The graph editor's decision.
    Decision,
}

pub const EVERY: [Taken; 8] = [
    Taken::Round,
    Taken::Step,
    Taken::Final,
    Taken::GraphFinal,
    Taken::FailedFinal,
    Taken::Wave,
    Taken::Weighed,
    Taken::Decision,
];

impl Taken {
    fn graph(self) -> bool {
        !matches!(self, Taken::Round | Taken::Step | Taken::Final)
    }
}

/// Opens a gateway of the store under test: itself and its address.
pub type Open = Arc<dyn Fn(AgentConfig) -> BoxFuture<'static, (Gateway, String)> + Send + Sync>;

/// Serve `gateway` for as long as its runtime lives.
pub async fn served(gateway: &Gateway) -> String {
    let listener = bind(&GatewayOptions::default()).await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(serve(gateway.clone(), listener, CancellationToken::new()));
    url
}

fn config_of(model: &Server, taken: Taken, synthesize: Synthesize) -> AgentConfig {
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", model.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    config.planning = Planning::Off;
    config.replan = taken == Taken::Final;
    config.replan_after = ReplanAfter::Always;
    config.synthesize = synthesize;
    if taken.graph() {
        config.mode = AgentMode::Orchestrator;
        config.orchestrator = Some(OrchestratorConfig {
            steer_nodes: Some(matches!(taken, Taken::Wave | Taken::Weighed)),
            revise_on: matches!(taken, Taken::GraphFinal | Taken::FailedFinal)
                .then(|| vec![GraphEditTrigger::Failure]),
            ..Default::default()
        });
    }
    config.tools.insert(
        "look".into(),
        define_tool("Look.", json!({"type": "object"}), |_, _| async {
            Ok(json!("ok"))
        })
        .read_only(true),
    );
    config
}

async fn until(what: &str, ready: impl Fn() -> bool) {
    for _ in 0..1000 {
        if ready() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("never: {what}");
}

/// What came of it: each turn's status and how many steered messages it took, how the message
/// was delivered to the first process's run, and in how many model calls the second had it.
#[derive(Debug)]
pub struct Came {
    pub turns: Vec<(String, usize)>,
    pub delivered: Vec<String>,
    pub told: usize,
}

pub async fn cut_short(taken: Taken, killed: bool, synthesize: Synthesize, open: Open) -> Came {
    let (working, steered, hangs, second) = (
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
        Arc::new(AtomicBool::new(false)),
    );
    let model = {
        let (working, steered) = (working.clone(), steered.clone());
        let (hangs, second) = (hangs.clone(), second.clone());
        serve_with(move |_, seen: &Seen| {
            let messages = seen.body["messages"].as_array().unwrap();
            let all = seen.body["messages"].to_string();
            let system = messages[0]["content"].to_string();
            let say = |text: &str| {
                if seen.body["stream"] == json!(true) {
                    openai_text(text)
                } else {
                    openai_json(text)
                }
            };
            if system.contains("You are the Orchestrator") {
                let node = |id: &str| json!({"id": id, "role": id, "instructions": "x", "tools": ["look"]});
                return openai_json(
                    &json!({"thought": "t", "entry": "work", "nodes": [node("work"), node("ship")],
                        "edges": [{"from": "work", "to": "ship"}]})
                    .to_string(),
                );
            }
            let editor = system.contains("You are the Graph Editor");
            let node = |id: &str| all.contains(&format!("You are the node \\\"{id}\\\""));
            // The call the message was delivered before: the first process ends in it.
            let after = match taken {
                Taken::Round | Taken::Step | Taken::Final => all.contains(BOB),
                Taken::GraphFinal | Taken::FailedFinal => !editor && !node("work") && !node("ship"),
                Taken::Wave => editor,
                Taken::Weighed | Taken::Decision => node("ship"),
            };
            if after && !second.load(Ordering::SeqCst) {
                hangs.store(true, Ordering::SeqCst);
                return Reply::hang();
            }
            if editor {
                return openai_json(r#"{"mode": "keep", "reason": "fine"}"#);
            }
            let replanner = system.contains("REPLANNER");
            // The first call is answered once the message is there.
            if replanner == (taken == Taken::Final) && !working.swap(true, Ordering::SeqCst) {
                tokio::task::block_in_place(|| {
                    while !steered.load(Ordering::SeqCst) {
                        std::thread::sleep(Duration::from_millis(5));
                    }
                });
                if matches!(taken, Taken::Round | Taken::Wave | Taken::Weighed) {
                    return openai_tool_call("look", json!({}));
                }
            }
            if taken == Taken::FailedFinal && node("work") {
                return Reply::json(401, json!({"error": {"message": "no"}}));
            }
            if replanner {
                return openai_json(r#"{"decision": "continue", "reason": "fine"}"#);
            }
            say("done")
        })
        .await
    };
    let client = reqwest::Client::new();
    // A process of its own: its runtime, dropped with all that runs on it, is a kill.
    let first = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();
    let (gateway, url) = first
        .spawn(open(config_of(&model, taken, synthesize)))
        .await
        .unwrap();
    let post = |url: String, body: Value| {
        let client = client.clone();
        async move {
            let r = client.post(url).json(&body).send().await.unwrap();
            (r.status().as_u16(), r.json::<Value>().await.unwrap())
        }
    };
    let (status, body) = post(format!("{url}/sessions"), json!({"message": "Look."})).await;
    assert_eq!(status, 201, "{body}");
    let id = body["sessionId"].as_str().unwrap().to_string();
    until("the first call", || working.load(Ordering::SeqCst)).await;
    let message = json!({"text": BOB, "steer": true});
    let (status, body) = post(format!("{url}/sessions/{id}/messages"), message).await;
    assert_eq!((status, &body["steer"]), (202, &json!(true)), "{body}");
    // The message is on disk before the run takes it; nothing is waited for after that.
    gateway.flush().await;
    steered.store(true, Ordering::SeqCst);
    until("the call after it", || hangs.load(Ordering::SeqCst)).await;
    let mut events = client
        .get(format!("{url}/sessions/{id}/events"))
        .send()
        .await
        .unwrap();
    let mut text = String::new();
    while let Ok(Ok(Some(chunk))) =
        tokio::time::timeout(Duration::from_millis(300), events.chunk()).await
    {
        text.push_str(&String::from_utf8_lossy(&chunk));
    }
    let delivered = text
        .lines()
        .filter_map(|l| serde_json::from_str::<Value>(l.strip_prefix("data:")?.trim()).ok())
        .map(|frame| frame["event"].clone())
        .filter(|e| e["type"] == "message.delivered")
        .map(|e| e["at"].as_str().unwrap().to_string())
        .collect::<Vec<_>>();
    if !killed {
        gateway.shutdown().await;
        gateway.flush().await;
    }
    first.shutdown_background();
    drop(gateway);
    second.store(true, Ordering::SeqCst);
    let asked = model.requests().len();

    let (gateway, url) = open(config_of(&model, taken, synthesize)).await;
    let (mut idle, mut view) = (0, Value::Null);
    for _ in 0..1500 {
        // (A shared store: a session of a dead process is taken once its lease ran out.)
        if let Ok(r) = client.get(format!("{url}/sessions/{id}")).send().await {
            view = r.json().await.unwrap_or_default();
        }
        let turns = view["turns"].as_array().is_some_and(|t| !t.is_empty());
        idle = if view["status"] == "idle" && turns {
            idle + 1
        } else {
            0
        };
        if idle > 20 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert!(idle > 20, "{taken:?}, killed: {killed}: {view}");
    gateway.shutdown().await;
    let turns = view["turns"].as_array().unwrap().iter().map(|t| {
        let steered = t["steered"].as_array().map_or(0, Vec::len);
        (t["status"].as_str().unwrap().to_string(), steered)
    });
    Came {
        turns: turns.collect(),
        delivered,
        told: model.requests()[asked..]
            .iter()
            .filter(|r| r.body["messages"].to_string().contains(BOB))
            .count(),
    }
}

/// A message is on disk at every moment: in the session's queue, or in a snapshot of the run.
/// So a process that ends right after the delivery loses none - the run goes on with the ones
/// somebody decided about, and any other is the next turn (it may be heard twice, never not at
/// all). `at_once`: cases side by side, each on a store of its own.
pub async fn never_lost(at_once: usize, open: impl Fn(String) -> Open) {
    let mut cases = vec![];
    for taken in EVERY {
        for synthesize in [Synthesize::On, Synthesize::Auto, Synthesize::Off] {
            // (Without a call that writes the answer nothing is delivered to it.)
            let answer = matches!(taken, Taken::Final | Taken::GraphFinal | Taken::FailedFinal);
            if !answer || synthesize == Synthesize::On {
                cases.extend([(taken, synthesize, true), (taken, synthesize, false)]);
            }
        }
    }
    let open = &open;
    let ran = futures::stream::iter(cases).map(|(taken, synthesize, killed)| async move {
        let how = format!("{taken:?}-{synthesize:?}-{killed}").to_lowercase();
        let came = cut_short(taken, killed, synthesize, open(how)).await;
        let at = match taken {
            Taken::Round => "round",
            Taken::Final | Taken::GraphFinal | Taken::FailedFinal => "final",
            Taken::Step | Taken::Wave | Taken::Weighed | Taken::Decision => "step",
        };
        // The run's: what the editor decided about, and what a graph that was over took for its
        // answer - on record once the gateway was closed. (A step's closing record is the run as
        // the step began; a run with no step left starts afresh.)
        let kept = taken == Taken::Decision || (taken == Taken::GraphFinal && !killed);
        let done = |n: usize| ("completed".to_string(), n);
        let turns = if kept {
            vec![done(1)]
        } else {
            vec![done(0), done(0)]
        };
        // Decided about, and no answer to write: nobody is told it again.
        let over = taken == Taken::Decision && synthesize != Synthesize::On;
        let case = format!("{taken:?}, {synthesize:?}, killed: {killed}: {came:?}");
        let right = (came.told > 0 || over) && came.turns == turns && came.delivered == [at];
        (!right).then_some(case)
    });
    let ran: Vec<_> = ran.buffer_unordered(at_once).collect().await;
    let wrong: Vec<_> = ran.into_iter().flatten().collect();
    assert!(wrong.is_empty(), "{wrong:#?}");
}
