//! The decision model (`config.decision_model`, the cores' `decision.ts`): a closed question
//! asked before the replanner and the triage. Whatever it does wrong - an answer that is not an
//! option, a confidence out of range or too low, an error, a timeout - the ordinary model call
//! runs exactly as without it; only a stop of the run stops it.

mod common;

use common::{Reply, Seen, openai_json, openai_text, serve_with, system_of};
use dudko_agent::decision::*;
use dudko_agent::{
    AgentConfig, AgentEvent, EventEnvelope, Planning, ProviderModelSpec, ReplanAfter, RunOptions,
    RunResult, ToolMode, create_agent,
};
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio_util::sync::CancellationToken;

fn question() -> DecisionQuestion {
    DecisionQuestion {
        id: "replan".into(),
        prompt: "What next?".into(),
        options: vec![
            DecisionOption::new("continue", None),
            DecisionOption::new("finish", Some("done")),
        ],
        context: Some("the context".into()),
    }
}

fn answering(choice: Value, confidence: Value) -> FunctionDecisionModel {
    FunctionDecisionModel::new(Some("tiny"), move |_, _| {
        let (choice, confidence) = (choice.clone(), confidence.clone());
        async move {
            Ok(DecisionAnswer {
                choice,
                confidence,
                usage: Some(DecisionUsage {
                    input_tokens: Some(12),
                    output_tokens: Some(1),
                }),
            })
        }
    })
}

async fn ask(model: &FunctionDecisionModel, config: Option<&DecisionConfig>) -> DecisionOutcome {
    ask_decision_model(model, &question(), config, None)
        .await
        .unwrap()
}

#[tokio::test]
async fn a_confident_answer_that_is_an_option_is_accepted() {
    let o = ask(&answering(json!("finish"), json!(0.9)), None).await;
    assert!(o.accepted);
    assert_eq!(
        (o.choice.as_deref(), o.confidence, o.threshold),
        (Some("finish"), Some(0.9), 0.8)
    );
    assert_eq!(o.reason, None);
    // Exactly at the threshold is enough.
    let o = ask(&answering(json!("finish"), json!(0.8)), None).await;
    assert!(o.accepted);
}

#[tokio::test]
async fn guard_an_answer_below_the_threshold_is_not_used() {
    let o = ask(&answering(json!("finish"), json!(0.79)), None).await;
    assert!(!o.accepted);
    assert_eq!(o.reason.as_deref(), Some("low-confidence"));
    assert_eq!(o.choice.as_deref(), Some("finish"));
    // The host's own threshold.
    let strict = DecisionConfig {
        confidence_threshold: Some(0.95),
        ..Default::default()
    };
    let o = ask(&answering(json!("finish"), json!(0.9)), Some(&strict)).await;
    assert_eq!((o.accepted, o.threshold), (false, 0.95));
    let loose = DecisionConfig {
        confidence_threshold: Some(0.5),
        ..Default::default()
    };
    assert!(
        ask(&answering(json!("finish"), json!(0.6)), Some(&loose))
            .await
            .accepted
    );
}

#[tokio::test]
async fn guard_an_answer_that_is_not_one_of_the_options_is_not_used() {
    for (choice, shown) in [
        (json!("revise"), "\"revise\""),
        (json!("FINISH"), "\"FINISH\""),
        (json!(1), "1"),
        (Value::Null, "undefined"),
    ] {
        let o = ask(&answering(choice, json!(1.0)), None).await;
        assert!(!o.accepted);
        assert_eq!(o.reason.as_deref(), Some("invalid-choice"));
        assert_eq!(
            o.error.as_deref(),
            Some(format!("not one of the options: {shown}").as_str())
        );
        assert_eq!(o.choice, None);
    }
}

#[tokio::test]
async fn guard_a_confidence_out_of_range_or_not_a_number_is_not_used() {
    for confidence in [json!(1.01), json!(-0.1), json!("0.9"), Value::Null] {
        let o = ask(&answering(json!("finish"), confidence.clone()), None).await;
        assert!(!o.accepted, "{confidence}");
        assert_eq!(o.reason.as_deref(), Some("invalid-confidence"));
        assert_eq!(o.confidence, None);
    }
}

#[tokio::test]
async fn guard_an_error_is_not_used_and_its_message_is_clipped() {
    let model = FunctionDecisionModel::new(None, |_, _| async {
        Err::<DecisionAnswer, _>(dudko_agent::Error::msg("x".repeat(500)))
    });
    let o = ask(&model, None).await;
    assert!(!o.accepted);
    assert_eq!(o.reason.as_deref(), Some("error"));
    let error = o.error.unwrap();
    assert_eq!(error.chars().count(), 301);
    assert!(error.ends_with('…'));
}

#[tokio::test]
async fn guard_a_slow_answer_is_not_waited_for_past_the_time_limit() {
    let cancelled = Arc::new(AtomicBool::new(false));
    let seen = cancelled.clone();
    // A model that ignores its token: the race ends at the deadline all the same.
    let model = FunctionDecisionModel::new(None, move |_, token: CancellationToken| {
        let seen = seen.clone();
        async move {
            tokio::spawn(async move {
                token.cancelled().await;
                seen.store(true, Ordering::SeqCst);
            });
            std::future::pending::<()>().await;
            unreachable!()
        }
    });
    let config = DecisionConfig {
        timeout_ms: Some(100),
        ..Default::default()
    };
    let started = Instant::now();
    let o = ask(&model, Some(&config)).await;
    assert!(started.elapsed() < Duration::from_millis(2000));
    assert!(!o.accepted);
    assert_eq!(o.reason.as_deref(), Some("timeout"));
    assert_eq!(o.error.as_deref(), Some("no answer within 100 ms"));
    // The call's own token is cancelled when the race is over.
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert!(cancelled.load(Ordering::SeqCst));
}

#[tokio::test]
async fn a_time_limit_of_zero_waits_for_the_answer() {
    let model = FunctionDecisionModel::new(None, |_, _| async {
        tokio::time::sleep(Duration::from_millis(150)).await;
        Ok(DecisionAnswer {
            choice: json!("continue"),
            confidence: json!(0.99),
            usage: None,
        })
    });
    let config = DecisionConfig {
        timeout_ms: Some(0),
        ..Default::default()
    };
    assert!(ask(&model, Some(&config)).await.accepted);
}

#[tokio::test]
async fn a_stop_of_the_run_is_an_error_not_a_fallback() {
    let model = FunctionDecisionModel::new(None, |_, _| async {
        std::future::pending::<()>().await;
        unreachable!()
    });
    let stop = CancellationToken::new();
    let stopper = stop.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(50)).await;
        stopper.cancel();
    });
    let err = ask_decision_model(&model, &question(), None, Some(&stop))
        .await
        .unwrap_err();
    assert!(err.is_abort(), "{err}");
    // Already stopped: the model is not asked.
    let asked = Arc::new(AtomicBool::new(false));
    let flag = asked.clone();
    let model = FunctionDecisionModel::new(None, move |_, _| {
        flag.store(true, Ordering::SeqCst);
        async { unreachable!() }
    });
    assert!(
        ask_decision_model(&model, &question(), None, Some(&stop))
            .await
            .is_err()
    );
    assert!(!asked.load(Ordering::SeqCst));
}

#[test]
fn what_a_question_cost_is_the_tokens_reported_and_one_call() {
    let mut o = DecisionOutcome {
        accepted: true,
        choice: Some("finish".into()),
        confidence: Some(0.9),
        threshold: 0.8,
        reason: None,
        error: None,
        duration_ms: 3,
        usage: Some(DecisionUsage {
            input_tokens: Some(12),
            output_tokens: Some(1),
        }),
    };
    let u = decision_usage_of(&o);
    assert_eq!(
        (
            u.input_tokens,
            u.output_tokens,
            u.total_tokens,
            u.decision_calls
        ),
        (12, 1, 13, Some(1))
    );
    // Nothing reported: nothing estimated.
    o.usage = None;
    let u = decision_usage_of(&o);
    assert_eq!((u.total_tokens, u.decision_calls), (0, Some(1)));
}

#[test]
fn the_decision_event_has_the_wire_shape() {
    let o = DecisionOutcome {
        accepted: false,
        choice: Some("finish".into()),
        confidence: Some(0.5),
        threshold: 0.8,
        reason: Some("low-confidence".into()),
        error: None,
        duration_ms: 7,
        usage: None,
    };
    let model = answering(json!("finish"), json!(0.5));
    let e = serde_json::to_value(decision_event_of("replan", &o, Some(&model))).unwrap();
    assert_eq!(
        e,
        json!({"type": "decision", "point": "replan", "accepted": false, "choice": "finish",
               "confidence": 0.5, "threshold": 0.8, "reason": "low-confidence",
               "durationMs": 7, "model": "tiny"})
    );
    let quiet = FunctionDecisionModel::new(None, |_, _| async { unreachable!() });
    let e = serde_json::to_value(decision_event_of(
        "triage",
        &o.not_accepted("timeout"),
        Some(&quiet),
    ))
    .unwrap();
    assert!(e.get("model").is_none() && e.get("error").is_none());
    assert_eq!(e["reason"], "timeout");
}

// ── whole runs ──

fn say(seen: &Seen, text: &str) -> Reply {
    if seen.body["stream"] == json!(true) {
        openai_text(text)
    } else {
        openai_json(text)
    }
}

struct Counts {
    planner: AtomicU32,
    executor: AtomicU32,
    replanner: AtomicU32,
    triage: AtomicU32,
}

/// A model that plans two steps (or, when triage asks, answers "plan"), and keeps the plan.
async fn scripted() -> (common::Server, AgentConfig, Arc<Counts>) {
    let counts = Arc::new(Counts {
        planner: AtomicU32::new(0),
        executor: AtomicU32::new(0),
        replanner: AtomicU32::new(0),
        triage: AtomicU32::new(0),
    });
    let c = counts.clone();
    let server = serve_with(move |_, seen| {
        let system = system_of(seen);
        if system.contains("You are the Triage") {
            c.triage.fetch_add(1, Ordering::SeqCst);
            say(seen, r#"{"route": "plan", "reason": "two parts"}"#)
        } else if system.contains("You are the PLANNER") {
            c.planner.fetch_add(1, Ordering::SeqCst);
            say(seen, r#"{"reply": "", "plan": ["one", "two"]}"#)
        } else if system.contains("You are the EXECUTOR") {
            c.executor.fetch_add(1, Ordering::SeqCst);
            say(seen, "done")
        } else if system.contains("You are the REPLANNER") {
            c.replanner.fetch_add(1, Ordering::SeqCst);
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
    config.replan_after = ReplanAfter::Always;
    (server, config, counts)
}

/// A decision model that answers `choice` with `confidence` and records the questions.
fn decider(
    choice: &'static str,
    confidence: f64,
) -> (Arc<dyn DecisionModel>, Arc<Mutex<Vec<DecisionQuestion>>>) {
    let asked: Arc<Mutex<Vec<DecisionQuestion>>> = Arc::default();
    let log = asked.clone();
    let model = FunctionDecisionModel::new(Some("tiny"), move |q, _| {
        log.lock().unwrap().push(q.clone());
        async move {
            Ok(DecisionAnswer {
                choice: json!(choice),
                confidence: json!(confidence),
                usage: Some(DecisionUsage {
                    input_tokens: Some(10),
                    output_tokens: Some(1),
                }),
            })
        }
    });
    (Arc::new(model), asked)
}

async fn run(config: AgentConfig) -> (RunResult, Vec<Value>) {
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
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let events = events.lock().unwrap().clone();
    (result, events)
}

fn of_type<'a>(events: &'a [Value], kind: &str) -> Vec<&'a Value> {
    events.iter().filter(|e| e["type"] == kind).collect()
}

#[tokio::test]
async fn a_confident_finish_ends_the_plan_without_the_replanner() {
    let (_server, mut config, counts) = scripted().await;
    let (model, asked) = decider("finish", 0.95);
    config.decision_model = Some(model);
    let (result, events) = run(config).await;
    assert_eq!(counts.replanner.load(Ordering::SeqCst), 0);
    assert_eq!(
        counts.executor.load(Ordering::SeqCst),
        1,
        "step two never ran"
    );
    assert_eq!(result.final_text, "the final answer");
    let q = &asked.lock().unwrap()[0];
    assert_eq!(q.id, "replan");
    let ids: Vec<&str> = q.options.iter().map(|o| o.id.as_str()).collect();
    assert_eq!(ids, ["continue", "finish", "revise"]);
    assert!(q.context.as_deref().unwrap().contains("do it"));
    let d = of_type(&events, "decision");
    assert_eq!(d.len(), 1);
    assert_eq!(
        (&d[0]["point"], &d[0]["accepted"], &d[0]["model"]),
        (&json!("replan"), &json!(true), &json!("tiny"))
    );
    let r = of_type(&events, "replan.decision");
    assert_eq!(
        (&r[0]["mode"], &r[0]["cause"], &r[0]["confidence"]),
        (&json!("finish"), &json!("decision-model"), &json!(0.95))
    );
    assert_eq!(
        r[0]["reason"],
        json!("decision model: finish (confidence 0.95)")
    );
    // Its cost: one decision call, its tokens, under the phase `decision`.
    assert_eq!(result.usage.decision_calls, Some(1));
    let usage = of_type(&events, "usage");
    assert!(
        usage
            .iter()
            .any(|u| u["phase"] == "decision" && u["usage"]["decisionCalls"] == 1)
    );
}

#[tokio::test]
async fn a_confident_continue_runs_the_next_step_without_the_replanner() {
    let (_server, mut config, counts) = scripted().await;
    config.decision_model = Some(decider("continue", 0.9).0);
    let (result, _) = run(config).await;
    assert_eq!(counts.replanner.load(Ordering::SeqCst), 0);
    assert_eq!(counts.executor.load(Ordering::SeqCst), 2);
    assert_eq!(result.usage.decision_calls, Some(2));
}

#[tokio::test]
async fn guard_revise_or_a_low_confidence_leaves_it_to_the_replanner() {
    for (choice, confidence, reason) in [
        ("revise", 0.99, "needs-model"),
        ("finish", 0.5, "low-confidence"),
    ] {
        let (_server, mut config, counts) = scripted().await;
        config.decision_model = Some(decider(choice, confidence).0);
        let (_, events) = run(config).await;
        assert_eq!(counts.replanner.load(Ordering::SeqCst), 2, "{choice}");
        assert_eq!(counts.executor.load(Ordering::SeqCst), 2, "{choice}");
        let d = of_type(&events, "decision");
        assert_eq!(d[0]["accepted"], false);
        assert_eq!(d[0]["reason"], reason);
        let r = of_type(&events, "replan.decision");
        assert_eq!(r[0]["cause"], "llm-decision");
        assert!(r[0].get("confidence").is_none());
    }
}

#[tokio::test]
async fn guard_a_question_switched_off_is_never_asked() {
    let (_server, mut config, counts) = scripted().await;
    let (model, asked) = decider("finish", 0.99);
    config.decision_model = Some(model);
    config.decision = Some(DecisionConfig {
        replan: Some(false),
        ..Default::default()
    });
    let (result, events) = run(config).await;
    assert!(asked.lock().unwrap().is_empty());
    assert!(of_type(&events, "decision").is_empty());
    assert_eq!(counts.replanner.load(Ordering::SeqCst), 2);
    assert_eq!(result.usage.decision_calls, None);
}

#[tokio::test]
async fn triage_by_a_confident_decision_model_asks_no_language_model() {
    let (_server, mut config, counts) = scripted().await;
    config.planning = Planning::Auto;
    let (model, asked) = decider("direct", 0.9);
    config.decision_model = Some(model);
    config.decision = Some(DecisionConfig {
        replan: Some(false),
        ..Default::default()
    });
    let (result, events) = run(config).await;
    assert_eq!(counts.triage.load(Ordering::SeqCst), 0);
    assert_eq!(counts.planner.load(Ordering::SeqCst), 0, "direct: no plan");
    let q = &asked.lock().unwrap()[0];
    assert_eq!(q.id, "triage");
    let ids: Vec<&str> = q.options.iter().map(|o| o.id.as_str()).collect();
    assert_eq!(ids, ["direct", "plan"], "no graph outside mode auto");
    assert!(
        q.context
            .as_deref()
            .unwrap()
            .contains("The request:\ndo it")
    );
    let t = of_type(&events, "triage.decided");
    assert_eq!(
        (&t[0]["by"], &t[0]["planning"]),
        (&json!("decision-model"), &json!(false))
    );
    assert_eq!(result.usage.decision_calls, Some(1));
}

#[tokio::test]
async fn guard_triage_falls_back_to_the_language_model_on_any_doubt() {
    // Not an option here (no graph outside mode auto), and too unsure.
    for (choice, confidence) in [("graph", 0.99), ("direct", 0.3)] {
        let (_server, mut config, counts) = scripted().await;
        config.planning = Planning::Auto;
        config.decision_model = Some(decider(choice, confidence).0);
        config.decision = Some(DecisionConfig {
            replan: Some(false),
            ..Default::default()
        });
        let (_, events) = run(config).await;
        assert_eq!(counts.triage.load(Ordering::SeqCst), 1, "{choice}");
        let t = of_type(&events, "triage.decided");
        assert_eq!(t[0]["by"], "model", "{choice}");
        assert_eq!(of_type(&events, "decision")[0]["accepted"], false);
    }
    // Switched off: not asked at all.
    let (_server, mut config, counts) = scripted().await;
    config.planning = Planning::Auto;
    let (model, asked) = decider("direct", 0.99);
    config.decision_model = Some(model);
    config.decision = Some(DecisionConfig {
        triage: Some(false),
        replan: Some(false),
        ..Default::default()
    });
    run(config).await;
    assert!(asked.lock().unwrap().is_empty());
    assert_eq!(counts.triage.load(Ordering::SeqCst), 1);
}

#[test]
fn the_replan_event_carries_the_confidence_only_when_set() {
    let e = AgentEvent::ReplanDecision {
        mode: "finish".into(),
        reason: "r".into(),
        by_user: false,
        cause: Some("decision-model".into()),
        failed: false,
        confidence: Some(0.9),
    };
    assert_eq!(serde_json::to_value(&e).unwrap()["confidence"], json!(0.9));
}

// ── decision_model_from_api (the Node core's decisionModelFromAiSdk) ──

/// A Decisions API's model object: it keeps the calls and answers what it was given.
struct FakeApi {
    calls: Mutex<Vec<DecisionApiCall>>,
    answer: Option<DecisionApiAnswer>,
}

#[async_trait::async_trait]
impl DecisionApiModel for FakeApi {
    fn provider(&self) -> &str {
        "mock"
    }
    fn model_id(&self) -> &str {
        "adapted-llm"
    }
    async fn do_decide(
        &self,
        call: DecisionApiCall,
        _cancel: CancellationToken,
    ) -> dudko_agent::Result<DecisionApiResult> {
        self.calls.lock().unwrap().push(call);
        match &self.answer {
            None => Err(dudko_agent::Error::msg("the API is down")),
            Some(a) => Ok(DecisionApiResult {
                answers: vec![("decision".into(), a.clone())],
                usage: Some(DecisionUsage {
                    input_tokens: Some(9),
                    output_tokens: Some(0),
                }),
            }),
        }
    }
}

fn api(answer: Option<DecisionApiAnswer>) -> Arc<FakeApi> {
    Arc::new(FakeApi {
        calls: Mutex::default(),
        answer,
    })
}

fn route_question(context: Option<&str>) -> DecisionQuestion {
    DecisionQuestion {
        id: "route".into(),
        prompt: "Which?".into(),
        options: vec![
            DecisionOption::new("approve", Some("The work is done.")),
            DecisionOption::new("revise", None),
        ],
        context: context.map(str::to_string),
    }
}

#[tokio::test]
async fn an_api_model_is_asked_one_question_and_its_probability_is_the_confidence() {
    let fake = api(Some(DecisionApiAnswer {
        choice: "approve".into(),
        probabilities: vec![("approve".into(), 0.97), ("revise".into(), 0.03)],
    }));
    let model = decision_model_from_api(fake.clone(), ApiDecisionOptions::default());
    assert_eq!(model.name().as_deref(), Some("mock:adapted-llm"));
    let outcome = ask_decision_model(&*model, &route_question(Some("the draft")), None, None)
        .await
        .unwrap();
    assert!(outcome.accepted, "{outcome:?}");
    assert_eq!(outcome.choice.as_deref(), Some("approve"));
    assert_eq!(outcome.confidence, Some(0.97));
    assert_eq!(outcome.usage.unwrap().input_tokens, Some(9));
    let calls = fake.calls.lock().unwrap().clone();
    assert_eq!(
        calls,
        [DecisionApiCall {
            state: "the draft".into(),
            questions: vec![(
                "decision".into(),
                DecisionApiQuestion {
                    instructions: "Which?".into(),
                    criteria: vec![
                        ("approve".into(), "The work is done.".into()),
                        // An option without a description is described by its id.
                        ("revise".into(), "revise".into()),
                    ],
                },
            )],
        }]
    );
}

#[tokio::test]
async fn an_api_model_without_a_distribution_gets_confidence_zero_and_is_never_used() {
    let fake = api(Some(DecisionApiAnswer {
        choice: "approve".into(),
        probabilities: vec![],
    }));
    let model = decision_model_from_api(
        fake.clone(),
        ApiDecisionOptions {
            name: Some("router".into()),
        },
    );
    assert_eq!(model.name().as_deref(), Some("router"));
    // No context: the question is its own subject.
    let q = route_question(None);
    let answer = model.decide(&q, CancellationToken::new()).await.unwrap();
    assert_eq!(
        (answer.choice, answer.confidence),
        (json!("approve"), json!(0.0))
    );
    assert_eq!(fake.calls.lock().unwrap()[0].state, "Which?");
    let outcome = ask_decision_model(&*model, &q, None, None).await.unwrap();
    assert!(!outcome.accepted);
    assert_eq!(outcome.reason.as_deref(), Some("low-confidence"));
}

#[tokio::test]
async fn an_api_model_that_fails_or_picks_no_option_falls_back() {
    let model = decision_model_from_api(api(None), ApiDecisionOptions::default());
    let outcome = ask_decision_model(&*model, &route_question(Some("x")), None, None)
        .await
        .unwrap();
    assert_eq!(outcome.reason.as_deref(), Some("error"));
    let model = decision_model_from_api(
        api(Some(DecisionApiAnswer {
            choice: "publish-anyway".into(),
            probabilities: vec![("publish-anyway".into(), 0.99)],
        })),
        ApiDecisionOptions::default(),
    );
    let outcome = ask_decision_model(&*model, &route_question(Some("x")), None, None)
        .await
        .unwrap();
    assert!(!outcome.accepted);
    assert_eq!(outcome.reason.as_deref(), Some("invalid-choice"));
}
