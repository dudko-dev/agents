//! Human steps (`settings.human`): the run pauses at the node until a person answers through the
//! run's `PipelineControl` (approve / reject with a note, or a short form), or the step's timeout
//! comes to its outcome. The cases of the pipelines executor's `tests/human.test.ts`, on the
//! crate's engine with host runners. Every guard has a test named `guard_*` here.

use async_trait::async_trait;
use dudko_agent::pipeline::HumanOutcome;
use dudko_agent::pipeline::{
    HumanAnswerError, HumanStepRecord, PipelineControl, PipelineError, PipelineNodeContext,
    PipelineNodeInput, PipelineNodeOutput, PipelineNodeRunner, PipelineOptions, PipelineResult,
    PipelineRunOptions, check_human_answer, create_pipeline, create_pipeline_control,
    human_outcome_of, human_spec_of,
};
use dudko_agent::{AgentEvent, NodeTag};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

/// Every node answers `<id> done`; what reached each node is kept (the texts it came from).
#[derive(Default)]
struct Nodes {
    inputs: Mutex<HashMap<String, String>>,
    ran: Mutex<Vec<String>>,
}

#[async_trait]
impl PipelineNodeRunner for Nodes {
    async fn run_node(
        &self,
        node: &Value,
        input: PipelineNodeInput,
        _ctx: PipelineNodeContext,
    ) -> dudko_agent::Result<PipelineNodeOutput> {
        let id = node["id"].as_str().unwrap().to_string();
        let from: Vec<String> = input.from.iter().map(|f| f.text.clone()).collect();
        self.inputs
            .lock()
            .unwrap()
            .insert(id.clone(), from.join("\n"));
        self.ran.lock().unwrap().push(id.clone());
        Ok(PipelineNodeOutput {
            text: format!("{id} done"),
            ..Default::default()
        })
    }
}

fn human(over: Value) -> Value {
    let mut h = json!({
        "kind": "approval",
        "prompt": "Publish this draft?",
        "timeoutMinutes": 60,
        "onTimeout": "reject",
    });
    for (k, v) in over.as_object().unwrap() {
        h[k] = v.clone();
    }
    h
}

fn definition(over: Value, routes: bool) -> Value {
    let mut review = json!({"id": "review", "settings": {"human": human(over)}});
    if routes {
        review["routes"] = json!([{"label": "approve"}, {"label": "reject"}]);
    }
    let edges = if routes {
        json!([
            {"from": "write", "to": "review"},
            {"from": "review", "to": "publish", "when": {"kind": "route", "label": "approve"}},
            {"from": "review", "to": "redo", "when": {"kind": "route", "label": "reject"}},
        ])
    } else {
        json!([{"from": "write", "to": "review"}, {"from": "review", "to": "publish"}])
    };
    json!({
        "version": 1,
        "entry": "write",
        "nodes": [
            {"id": "write", "instructions": "NODE=write"},
            review,
            {"id": "publish", "instructions": "NODE=publish"},
            {"id": "redo", "instructions": "NODE=redo"},
        ],
        "edges": edges,
    })
}

type Events = Arc<Mutex<Vec<Value>>>;

struct Run {
    nodes: Arc<Nodes>,
    control: PipelineControl,
    events: Events,
    cancel: CancellationToken,
    done: tokio::task::JoinHandle<Result<PipelineResult, PipelineError>>,
}

fn start(def: Value, control: Option<PipelineControl>) -> Run {
    let nodes = Arc::new(Nodes::default());
    let pipeline = create_pipeline(
        &def,
        PipelineOptions {
            run_node: Some(nodes.clone()),
            ..Default::default()
        },
    )
    .expect("a valid pipeline");
    let events: Events = Arc::default();
    let log = events.clone();
    let cancel = CancellationToken::new();
    let handle = control.clone().unwrap_or_default();
    let options = PipelineRunOptions {
        cancel: Some(cancel.clone()),
        on_event: Some(Arc::new(move |e: &AgentEvent, tag: Option<&NodeTag>| {
            let mut v = serde_json::to_value(e).unwrap();
            if let Some(tag) = tag {
                v["_node"] = json!(tag.node_id);
            }
            log.lock().unwrap().push(v);
        })),
        control,
        ..Default::default()
    };
    let done = tokio::spawn(async move { pipeline.run("write a post", options).await });
    Run {
        nodes,
        control: handle,
        events,
        cancel,
        done,
    }
}

fn started(def: Value) -> Run {
    start(def, Some(create_pipeline_control()))
}

/// Until the run's step waits (real time, a few ms at a time).
async fn waiting(run: &Run) {
    for _ in 0..2000 {
        if !run.control.waiting().is_empty() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(2)).await;
    }
    panic!("the step never waited");
}

fn of_type(events: &Events, t: &str) -> Vec<Value> {
    events
        .lock()
        .unwrap()
        .iter()
        .filter(|e| e["type"] == t)
        .cloned()
        .collect()
}

fn input_of(nodes: &Nodes, node: &str) -> String {
    nodes.inputs.lock().unwrap()[node].clone()
}

fn node_error(r: Result<PipelineResult, PipelineError>) -> (String, u32, String) {
    match r {
        Err(PipelineError::Node {
            node_id,
            visit,
            message,
        }) => (node_id, visit, message),
        Err(e) => panic!("not a node's failure: {e}"),
        Ok(r) => panic!("the run did not fail: {}", r.text),
    }
}

#[tokio::test]
async fn the_run_parks_at_the_step_and_the_view_says_what_the_person_sees() {
    let run = started(definition(json!({}), true));
    waiting(&run).await;
    let views = run.control.waiting();
    assert_eq!(views.len(), 1);
    let v = &views[0];
    assert_eq!((v.node_id.as_str(), v.visit), ("review", 1));
    assert_eq!(v.spec.prompt, "Publish this draft?");
    assert_eq!(v.routes, ["approve", "reject"]);
    // What the person is shown: what reached the step.
    assert!(v.context.contains("write done"), "{}", v.context);
    assert_eq!(v.deadline - v.asked_at, 60 * 60_000);
    let view = serde_json::to_value(v).unwrap();
    for key in [
        "nodeId", "visit", "spec", "routes", "context", "askedAt", "deadline",
    ] {
        assert!(view.get(key).is_some(), "{key}");
    }
    assert_eq!(view["spec"]["timeoutMinutes"], 60);
    // The event, as the executor's: node, visit, kind, prompt, deadline.
    let waits = of_type(&run.events, "human.waiting");
    assert_eq!(waits.len(), 1);
    assert_eq!(
        waits[0],
        json!({"type": "human.waiting", "nodeId": "review", "visit": 1, "kind": "approval",
            "prompt": "Publish this draft?", "deadline": v.deadline, "_node": "review"})
    );
    run.cancel.cancel();
    let _ = run.done.await;
}

#[tokio::test]
async fn approve_with_a_note_goes_the_approve_route_with_the_note_under_the_output() {
    let run = started(definition(json!({}), true));
    waiting(&run).await;
    let answer = run
        .control
        .answer(
            "review",
            1,
            &json!({"decision": "approve", "note": "Ship it, fix the title."}),
        )
        .unwrap();
    assert_eq!(answer.decision, "approve");
    // Taken once: a second answer while the step finishes is a conflict.
    assert_eq!(
        run.control
            .answer("review", 1, &json!({"decision": "reject"}))
            .unwrap_err()
            .code(),
        "conflict"
    );
    assert!(
        run.control.waiting().is_empty(),
        "an answered step is not listed"
    );
    let result = run.done.await.unwrap().unwrap();
    assert_eq!(result.text, "publish done");
    let publish = input_of(&run.nodes, "publish");
    assert!(publish.contains("A person approved this step"), "{publish}");
    assert!(
        publish.contains(
            "A note from the person running the pipeline, for this step:\nShip it, fix the title."
        ),
        "{publish}"
    );
    assert!(publish.contains("write done"));
    assert_eq!(
        of_type(&run.events, "human.answered"),
        [
            json!({"type": "human.answered", "nodeId": "review", "visit": 1, "decision": "approve",
            "_node": "review"})
        ]
    );
    // The step is over: nothing waits, an answer finds nothing.
    let late = run
        .control
        .answer("review", 1, &json!({"decision": "reject"}))
        .unwrap_err();
    assert_eq!(
        late,
        HumanAnswerError::NotFound("no such human step waiting".into())
    );
    assert!(of_type(&run.events, "human.timeout").is_empty());
}

#[tokio::test]
async fn reject_goes_the_reject_route_and_without_one_the_step_fails() {
    let run = started(definition(json!({}), true));
    waiting(&run).await;
    run.control
        .answer(
            "review",
            1,
            &json!({"decision": "reject", "note": "too long"}),
        )
        .unwrap();
    let result = run.done.await.unwrap().unwrap();
    assert_eq!(result.text, "redo done");
    let redo = input_of(&run.nodes, "redo");
    assert!(redo.contains("A person rejected this step"), "{redo}");
    assert!(redo.contains("too long"));

    let run = started(definition(json!({}), false));
    waiting(&run).await;
    run.control
        .answer("review", 1, &json!({"decision": "reject", "note": "no"}))
        .unwrap();
    let (node, visit, message) = node_error(run.done.await.unwrap());
    assert_eq!((node.as_str(), visit), ("review", 1));
    assert!(message.contains("rejected by a person: no"), "{message}");
    assert!(
        !run.nodes
            .ran
            .lock()
            .unwrap()
            .contains(&"publish".to_string())
    );
}

#[tokio::test(start_paused = true)]
async fn the_timeout_comes_to_the_steps_outcome_reject_approve_fail() {
    // reject (the reject route), with the event.
    let run = started(definition(json!({}), true));
    let result = run.done.await.unwrap().unwrap();
    assert_eq!(result.text, "redo done");
    assert!(input_of(&run.nodes, "redo").contains("No answer within 60 min: rejected"));
    assert_eq!(
        of_type(&run.events, "human.timeout"),
        [json!({"type": "human.timeout", "nodeId": "review", "visit": 1, "_node": "review"})]
    );
    assert!(of_type(&run.events, "human.answered").is_empty());
    // approve
    let run = started(definition(json!({"onTimeout": "approve"}), true));
    assert_eq!(run.done.await.unwrap().unwrap().text, "publish done");
    // fail: the run fails at the step
    let run = started(definition(json!({"onTimeout": "fail"}), true));
    let (node, _, message) = node_error(run.done.await.unwrap());
    assert_eq!(node, "review");
    assert!(message.contains("no answer within 60 min"), "{message}");
}

#[tokio::test(start_paused = true)]
async fn guard_the_step_waits_until_its_deadline_and_no_sooner() {
    let run = started(definition(json!({"timeoutMinutes": 5}), true));
    tokio::time::sleep(Duration::from_secs(5 * 60 - 1)).await;
    assert!(!run.done.is_finished(), "timed out before its deadline");
    assert_eq!(run.control.waiting().len(), 1);
    tokio::time::sleep(Duration::from_secs(2)).await;
    assert_eq!(run.done.await.unwrap().unwrap().text, "redo done");
}

#[tokio::test]
async fn guard_a_cancel_ends_the_wait_and_the_step_with_it() {
    let run = started(definition(json!({}), true));
    waiting(&run).await;
    run.cancel.cancel();
    let result = tokio::time::timeout(Duration::from_secs(5), run.done)
        .await
        .expect("the cancel ended the wait")
        .unwrap()
        .unwrap();
    assert_eq!(result.stopped_by.as_deref(), Some("aborted"));
    assert!(run.control.waiting().is_empty());
    assert_eq!(
        run.control
            .answer("review", 1, &json!({"decision": "approve"}))
            .unwrap_err()
            .code(),
        "not_found"
    );
    assert!(
        !run.nodes
            .ran
            .lock()
            .unwrap()
            .contains(&"publish".to_string())
    );
}

#[tokio::test]
async fn guard_an_answer_is_checked_against_the_form() {
    let form = json!({
        "kind": "form",
        "prompt": "Fill in the release",
        "fields": [
            {"id": "title", "label": "Title", "type": "text", "required": true, "maxLength": 40},
            {"id": "channel", "label": "Channel", "type": "select", "options": ["blog", "news"]},
            {"id": "urgent", "label": "Urgent", "type": "checkbox"},
        ],
    });
    let run = started(definition(form, true));
    waiting(&run).await;
    let cases = [
        (json!({"decision": "approve"}), "values.title is required"),
        (
            json!({"decision": "approve", "values": {"title": "x".repeat(41)}}),
            "title",
        ),
        (
            json!({"decision": "approve", "values": {"title": "ok", "channel": "tv"}}),
            "one of blog, news",
        ),
        (
            json!({"decision": "approve", "values": {"title": "ok", "urgent": "yes"}}),
            "true or false",
        ),
        (
            json!({"decision": "approve", "values": {"title": "ok", "other": 1}}),
            "not a field",
        ),
        (json!({"decision": "maybe"}), "decision"),
        (
            json!({"decision": "approve", "values": {"title": "ok"}, "note": "n".repeat(4001)}),
            "note",
        ),
        (
            json!({"decision": "approve", "values": {"title": "ok"}, "extra": 1}),
            "not a field of an answer",
        ),
        (json!("approve"), "send { \"decision\""),
    ];
    for (body, why) in cases {
        let e = run.control.answer("review", 1, &body).unwrap_err();
        assert_eq!(e.code(), "invalid", "{body}");
        assert!(e.to_string().contains(why), "{body}: {e}");
    }
    // A refused answer leaves the step waiting, no event said.
    assert_eq!(run.control.waiting().len(), 1);
    assert!(of_type(&run.events, "human.answered").is_empty());
    // An answer for another node or visit finds nothing.
    for (node, visit) in [("write", 1), ("review", 2)] {
        assert_eq!(
            run.control
                .answer(node, visit, &json!({"decision": "approve"}))
                .unwrap_err()
                .code(),
            "not_found"
        );
    }
    run.control
        .answer(
            "review",
            1,
            &json!({"decision": "approve", "values": {"title": "Launch", "channel": "news", "urgent": true}}),
        )
        .unwrap();
    assert_eq!(run.done.await.unwrap().unwrap().text, "publish done");
    let publish = input_of(&run.nodes, "publish");
    assert!(
        publish.contains("- Title: Launch\n- Channel: news\n- Urgent: true"),
        "{publish}"
    );
}

#[tokio::test]
async fn guard_a_step_that_is_not_valid_is_refused_before_any_run() {
    let cases = [
        (json!({"kind": "vote"}), "kind"),
        (json!({"prompt": ""}), "prompt"),
        (json!({"timeoutMinutes": 0}), "timeoutMinutes"),
        (json!({"timeoutMinutes": 43_201}), "timeoutMinutes"),
        (json!({"onTimeout": "retry"}), "onTimeout"),
        (json!({"kind": "form"}), "at least one field"),
        (json!({"fields": [{"id": "a", "label": "A"}]}), "no fields"),
        (
            json!({"kind": "form", "fields": [{"id": "A", "label": "A"}]}),
            "id",
        ),
        (
            json!({"kind": "form", "fields": [{"id": "a", "label": "A", "type": "select"}]}),
            "options",
        ),
        (json!({"extra": true}), "not a field of a human step"),
    ];
    for (over, why) in cases {
        let nodes = Arc::new(Nodes::default());
        let e = create_pipeline(
            &definition(over.clone(), true),
            PipelineOptions {
                run_node: Some(nodes),
                ..Default::default()
            },
        )
        .err()
        .unwrap_or_else(|| panic!("{over} was taken"));
        assert!(matches!(e, dudko_agent::Error::Config(_)), "{over}: {e}");
        assert!(e.to_string().contains(why), "{over}: {e}");
    }
    // A human step runs no agent; its routes are approve / reject only.
    let h = human(json!({}));
    let problem =
        human_spec_of(&json!({"id": "h", "settings": {"human": h}, "tools": ["word_count"]}))
            .unwrap_err();
    assert!(problem.contains("runs no agent"), "{problem}");
    let problem = human_spec_of(
        &json!({"id": "h", "settings": {"human": h}, "routes": [{"label": "maybe"}]}),
    )
    .unwrap_err();
    assert!(
        problem.contains("approve") && problem.contains("reject"),
        "{problem}"
    );
    // The defaults: a day, rejected.
    let spec = human_spec_of(
        &json!({"id": "h", "settings": {"human": {"kind": "approval", "prompt": "Go?"}}}),
    )
    .unwrap();
    assert_eq!(
        (spec.timeout_minutes, spec.on_timeout.as_str()),
        (1440, "reject")
    );
}

#[tokio::test]
async fn guard_a_run_without_a_control_fails_at_the_step() {
    let run = start(definition(json!({}), true), None);
    let (node, visit, message) = node_error(run.done.await.unwrap());
    assert_eq!((node.as_str(), visit), ("review", 1));
    assert!(
        message.contains("is a human step, but this run has no way to ask a person"),
        "{message}"
    );
    assert!(of_type(&run.events, "human.waiting").is_empty());
}

#[tokio::test]
async fn guard_a_human_step_never_reaches_the_nodes_runner() {
    let run = started(definition(json!({}), true));
    waiting(&run).await;
    assert_eq!(*run.nodes.ran.lock().unwrap(), ["write"]);
    run.control
        .answer("review", 1, &json!({"decision": "approve"}))
        .unwrap();
    run.done.await.unwrap().unwrap();
    assert_eq!(*run.nodes.ran.lock().unwrap(), ["write", "publish"]);
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64
}

#[tokio::test]
async fn a_restored_step_keeps_its_deadline_and_takes_an_answer_that_came_meanwhile() {
    // Its deadline, not a new one.
    let control = create_pipeline_control();
    let deadline = now_ms() + 30 * 60_000;
    control.restore(HumanStepRecord {
        node_id: "review".into(),
        visit: 1,
        deadline,
        answer: None,
    });
    let run = start(definition(json!({}), true), Some(control));
    waiting(&run).await;
    assert_eq!(run.control.waiting()[0].deadline, deadline);
    assert_eq!(
        of_type(&run.events, "human.waiting")[0]["deadline"],
        deadline
    );
    run.control
        .answer("review", 1, &json!({"decision": "approve"}))
        .unwrap();
    assert_eq!(run.done.await.unwrap().unwrap().text, "publish done");

    // An answer that came while nothing ran: used, nothing asked.
    let control = create_pipeline_control();
    control.restore(HumanStepRecord {
        node_id: "review".into(),
        visit: 1,
        deadline,
        answer: Some(json!({"decision": "reject", "note": "later"})),
    });
    let run = start(definition(json!({}), true), Some(control));
    assert_eq!(run.done.await.unwrap().unwrap().text, "redo done");
    assert!(input_of(&run.nodes, "redo").contains("later"));
    assert!(of_type(&run.events, "human.waiting").is_empty());
}

#[tokio::test]
async fn guard_a_restored_deadline_past_times_out_at_once() {
    let control = create_pipeline_control();
    control.restore(HumanStepRecord {
        node_id: "review".into(),
        visit: 1,
        deadline: now_ms() - 1,
        answer: None,
    });
    let run = start(
        definition(json!({"onTimeout": "approve"}), true),
        Some(control),
    );
    let result = tokio::time::timeout(Duration::from_secs(5), run.done)
        .await
        .expect("timed out at once")
        .unwrap()
        .unwrap();
    assert_eq!(result.text, "publish done");
    assert_eq!(of_type(&run.events, "human.timeout").len(), 1);
}

#[tokio::test]
async fn guard_a_restored_answer_is_checked_like_a_live_one() {
    let control = create_pipeline_control();
    // One for another visit is not this one's (given first: found first by a node alone).
    control.restore(HumanStepRecord {
        node_id: "review".into(),
        visit: 2,
        deadline: now_ms() + 60 * 60_000,
        answer: Some(json!({"decision": "approve"})),
    });
    control.restore(HumanStepRecord {
        node_id: "review".into(),
        visit: 1,
        deadline: now_ms() + 60 * 60_000,
        answer: Some(json!({"decision": "maybe"})),
    });
    let run = start(definition(json!({}), true), Some(control));
    waiting(&run).await;
    assert_eq!(of_type(&run.events, "human.waiting").len(), 1);
    run.control
        .answer("review", 1, &json!({"decision": "reject"}))
        .unwrap();
    assert_eq!(run.done.await.unwrap().unwrap().text, "redo done");
}

#[test]
fn the_outcome_text_cleans_the_note_and_says_the_defaults_on_a_timeout() {
    let spec = human_spec_of(&json!({"id": "h", "settings": {"human": human(json!({
        "kind": "form",
        "onTimeout": "approve",
        "fields": [{"id": "n", "label": "N", "type": "number", "default": 3}],
    }))}}))
    .unwrap();
    let a = check_human_answer(
        &spec,
        &json!({"decision": "approve", "values": {"n": 1}, "note": "ok\u{0007} then"}),
    )
    .unwrap();
    assert_eq!(a.note.as_deref(), Some("ok then"));
    let routes = ["approve".to_string(), "reject".to_string()];
    match human_outcome_of(&spec, &routes, "ctx", None) {
        HumanOutcome::Done { text, route } => {
            assert_eq!(route.as_deref(), Some("approve"));
            assert!(text.contains("- N: 3"), "{text}");
        }
        other => panic!("{other:?}"),
    }
    match human_outcome_of(&spec, &routes, "ctx", Some(&a)) {
        HumanOutcome::Done { text, .. } => assert!(text.contains("- N: 1"), "{text}"),
        other => panic!("{other:?}"),
    }
}
