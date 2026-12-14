//! The pipeline engine through stub runners: no agent, no model - the cases of the Dart port's
//! `pipeline_engine_test.dart` (scheduling, joins, loops, conditions, caps, failures, aborts,
//! the reviser, validation, the non-backtracking matcher). A definition is untrusted input: the
//! caps, the `otherwise` rule, the condition input bound and the validation guards each have a
//! test here and a mutation check.

use async_trait::async_trait;
use dudko_agent::events::AgentEvent;
use dudko_agent::pipeline::{
    NodeSource, OnAbort, PendingNode, PipelineError, PipelineNodeContext, PipelineNodeInput,
    PipelineNodeOutput, PipelineNodeRunner, PipelineResult, PipelineReviser, PipelineRevision,
    PipelineRevisionView, PipelineRunSettings, PipelineStart, compile_matcher,
    match_pipeline_route, normalize_pipeline, pipeline_route_reason, prepare_pipeline,
    render_pipeline_node_input, render_pipeline_route_prompt, run_pipeline_graph,
    test_pipeline_condition, validate_pipeline,
};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio_util::sync::CancellationToken;

fn nodes(ids: &[&str]) -> Vec<Value> {
    ids.iter().map(|id| json!({"id": id})).collect()
}

fn edge(from: &str, to: &str) -> Value {
    json!({"from": from, "to": to})
}

fn edge_when(from: &str, to: &str, when: Value) -> Value {
    json!({"from": from, "to": to, "when": when})
}

fn graph(entry: &str, nodes: Vec<Value>, edges: Vec<Value>) -> Value {
    json!({"version": 1, "entry": entry, "nodes": nodes, "edges": edges})
}

fn limited(mut g: Value, limits: Value) -> Value {
    g["limits"] = limits;
    g
}

type Answer =
    Arc<dyn Fn(&PipelineNodeInput) -> dudko_agent::Result<PipelineNodeOutput> + Send + Sync>;

#[derive(Default)]
struct Stub {
    answers: HashMap<String, Answer>,
    delays: HashMap<String, u64>,
    calls: Mutex<Vec<(String, PipelineNodeInput)>>,
}

#[async_trait]
impl PipelineNodeRunner for Stub {
    async fn run_node(
        &self,
        node: &Value,
        input: PipelineNodeInput,
        ctx: PipelineNodeContext,
    ) -> dudko_agent::Result<PipelineNodeOutput> {
        let id = node["id"].as_str().unwrap().to_string();
        self.calls.lock().unwrap().push((id.clone(), input.clone()));
        if let Some(ms) = self.delays.get(&id) {
            tokio::time::sleep(Duration::from_millis(*ms)).await;
        }
        if ctx.cancel.is_cancelled() {
            return Err(dudko_agent::Error::msg("aborted"));
        }
        match self.answers.get(&id) {
            Some(f) => f(&input),
            None => Ok(PipelineNodeOutput {
                text: format!("{id} output"),
                ..Default::default()
            }),
        }
    }
}

struct Stubbed {
    definition: Value,
    stub: Arc<Stub>,
    events: Arc<Mutex<Vec<Value>>>,
}

fn fixed(out: PipelineNodeOutput) -> Answer {
    Arc::new(move |_| Ok(out.clone()))
}

fn routed(text: &str, route: &str) -> Answer {
    fixed(PipelineNodeOutput {
        text: text.into(),
        route: Some(route.into()),
        ..Default::default()
    })
}

fn failed(why: &str) -> Answer {
    fixed(PipelineNodeOutput {
        failed: Some(why.into()),
        ..Default::default()
    })
}

impl Stubbed {
    fn new(definition: Value) -> Self {
        Stubbed {
            definition,
            stub: Arc::default(),
            events: Arc::default(),
        }
    }

    fn answer(mut self, id: &str, answer: Answer) -> Self {
        Arc::get_mut(&mut self.stub)
            .unwrap()
            .answers
            .insert(id.into(), answer);
        self
    }

    fn delay(mut self, id: &str, ms: u64) -> Self {
        Arc::get_mut(&mut self.stub)
            .unwrap()
            .delays
            .insert(id.into(), ms);
        self
    }

    fn order(&self) -> Vec<String> {
        self.stub
            .calls
            .lock()
            .unwrap()
            .iter()
            .map(|c| c.0.clone())
            .collect()
    }

    fn calls(&self) -> Vec<(String, PipelineNodeInput)> {
        self.stub.calls.lock().unwrap().clone()
    }

    fn events(&self, kind: &str) -> Vec<Value> {
        self.events
            .lock()
            .unwrap()
            .iter()
            .filter(|e| e["type"] == kind)
            .cloned()
            .collect()
    }

    async fn run_with(
        &self,
        mut settings: PipelineRunSettings,
    ) -> Result<PipelineResult, PipelineError> {
        let events = self.events.clone();
        settings.input = "the request".into();
        settings.on_event = Some(Arc::new(move |event: &AgentEvent, _| {
            events
                .lock()
                .unwrap()
                .push(serde_json::to_value(event).unwrap());
        }));
        run_pipeline_graph(
            Arc::new(prepare_pipeline(&self.definition)?),
            self.stub.clone(),
            settings,
        )
        .await
    }

    async fn run(&self) -> PipelineResult {
        self.run_with(PipelineRunSettings::default()).await.unwrap()
    }
}

// ── scheduling ───────────────────────────────────────────────────────────────

#[tokio::test]
async fn a_linear_chain_passes_each_output_to_the_next_node() {
    let p = Stubbed::new(graph(
        "a",
        nodes(&["a", "b", "c"]),
        vec![edge("a", "b"), edge("b", "c")],
    ));
    let r = p.run().await;
    assert_eq!(p.order(), ["a", "b", "c"]);
    assert_eq!(p.calls()[1].1.from[0].text, "a output");
    assert_eq!(r.text, "c output");
    assert_eq!(r.runs, 3);
    assert_eq!(r.stopped_by, None);
    let kinds: Vec<String> = p
        .events
        .lock()
        .unwrap()
        .iter()
        .map(|e| e["type"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(kinds.first().unwrap(), "pipeline.started");
    assert_eq!(kinds.last().unwrap(), "pipeline.finished");
    assert_eq!(p.events("pipeline.edge").len(), 2);
}

fn diamond(join: Option<&str>) -> Value {
    let mut list = nodes(&["a", "b", "c", "d"]);
    list.push(match join {
        Some(j) => json!({"id": "j", "join": j}),
        None => json!({"id": "j"}),
    });
    graph(
        "a",
        list,
        vec![
            edge("a", "b"),
            edge("a", "c"),
            edge("c", "d"),
            edge("b", "j"),
            edge("d", "j"),
        ],
    )
}

#[tokio::test]
async fn join_all_waits_for_the_longer_branch_and_runs_once_with_both() {
    let p = Stubbed::new(diamond(None));
    p.run().await;
    let joins: Vec<_> = p.calls().into_iter().filter(|c| c.0 == "j").collect();
    assert_eq!(joins.len(), 1);
    let from: Vec<&str> = joins[0].1.from.iter().map(|f| f.node_id.as_str()).collect();
    assert_eq!(from, ["b", "d"]);
}

#[tokio::test]
async fn join_any_runs_the_node_for_every_arrival() {
    let p = Stubbed::new(diamond(Some("any")));
    p.run().await;
    assert_eq!(p.order().iter().filter(|id| *id == "j").count(), 2);
}

#[tokio::test]
async fn a_cycle_of_mutual_waiting_resolves() {
    let p = Stubbed::new(limited(
        graph(
            "a",
            nodes(&["a", "b", "c"]),
            vec![
                edge("a", "b"),
                edge("a", "c"),
                edge("b", "c"),
                edge("c", "b"),
            ],
        ),
        json!({"maxNodeVisits": 1}),
    ));
    let r = p.run().await;
    let mut order = p.order();
    order.sort();
    assert_eq!(order, ["a", "b", "c"]);
    assert_eq!(r.runs, 3);
    assert_eq!(r.stopped_by.as_deref(), Some("maxNodeVisits"));
}

#[tokio::test]
async fn several_terminal_nodes_are_joined_under_their_names() {
    let p = Stubbed::new(graph(
        "a",
        vec![
            json!({"id": "a"}),
            json!({"id": "b", "name": "Bee"}),
            json!({"id": "c"}),
        ],
        vec![edge("a", "b"), edge("a", "c")],
    ));
    let r = p.run().await;
    assert!(r.text.contains("Bee") && r.text.contains("b output") && r.text.contains("c output"));
}

#[tokio::test]
async fn two_edges_to_the_same_node_carry_the_output_once() {
    let p = Stubbed::new(graph(
        "a",
        nodes(&["a", "b"]),
        vec![
            edge("a", "b"),
            edge_when("a", "b", json!({"kind": "always"})),
        ],
    ));
    p.run().await;
    let last = p.calls().pop().unwrap().1;
    assert_eq!(last.from.len(), 1);
}

#[tokio::test]
async fn a_run_may_start_at_a_node_handed_the_outputs_it_got_before() {
    let p = Stubbed::new(graph(
        "a",
        nodes(&["a", "b", "c"]),
        vec![edge("a", "b"), edge("b", "c")],
    ));
    let r = p
        .run_with(PipelineRunSettings {
            start: Some(PipelineStart {
                node_id: "b".into(),
                from: vec![NodeSource {
                    node_id: "a".into(),
                    name: None,
                    text: "kept".into(),
                }],
            }),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(p.order(), ["b", "c"]);
    assert_eq!(p.calls()[0].1.from[0].text, "kept");
    assert_eq!(r.text, "c output");
}

// ── conditions ───────────────────────────────────────────────────────────────

#[tokio::test]
async fn contains_matches_route_otherwise() {
    let mut list = vec![json!({"id": "a", "routes": [{"label": "yes"}, {"label": "no"}]})];
    list.extend(nodes(&["c", "m", "r", "o", "n"]));
    let p = Stubbed::new(graph(
        "a",
        list,
        vec![
            edge_when("a", "c", json!({"kind": "contains", "text": "HELLO"})),
            edge_when(
                "a",
                "m",
                json!({"kind": "matches", "pattern": r"^h\w+o$", "flags": "i"}),
            ),
            edge_when("a", "r", json!({"kind": "route", "label": "yes"})),
            edge_when("a", "n", json!({"kind": "route", "label": "no"})),
            edge_when("a", "o", json!({"kind": "otherwise"})),
        ],
    ))
    .answer(
        "a",
        fixed(PipelineNodeOutput {
            text: "Hello".into(),
            route: Some("yes".into()),
            reason: Some("  because  ".into()),
            ..Default::default()
        }),
    );
    let r = p.run().await;
    let mut order = p.order();
    order.sort();
    assert_eq!(order, ["a", "c", "m", "r"]);
    let finished = &p.events("pipeline.node.finished")[0];
    assert_eq!(finished["route"], "yes");
    assert_eq!(finished["reason"], "because");
    assert_eq!(r.outputs["a"][0]["route"], "yes");
}

#[tokio::test]
async fn otherwise_fires_only_when_no_other_edge_did_and_an_unknown_label_is_no_route() {
    let mut list = vec![json!({"id": "a", "routes": [{"label": "yes"}]})];
    list.extend(nodes(&["r", "o"]));
    let p = Stubbed::new(graph(
        "a",
        list,
        vec![
            edge_when("a", "r", json!({"kind": "route", "label": "yes"})),
            edge_when("a", "o", json!({"kind": "otherwise"})),
        ],
    ))
    .answer(
        "a",
        fixed(PipelineNodeOutput {
            text: "x".into(),
            route: Some("Yes!".into()),
            reason: Some("r".into()),
            ..Default::default()
        }),
    );
    p.run().await;
    assert_eq!(p.order(), ["a", "o"]);
    let finished = &p.events("pipeline.node.finished")[0];
    assert!(finished.get("route").is_none());
    assert!(finished.get("reason").is_none());
}

#[test]
fn conditions_look_at_a_bounded_prefix_of_the_output() {
    let long = format!("{}needle", "x".repeat(50_000));
    let contains = json!({"kind": "contains", "text": "needle"});
    assert!(!test_pipeline_condition(Some(&contains), &long, None, None).unwrap());
    let near = format!("{}needle", "x".repeat(49_000));
    assert!(test_pipeline_condition(Some(&contains), &near, None, None).unwrap());
    let m = compile_matcher("needle", "").unwrap();
    assert!(!m.test(&long));
    assert!(m.test(&near));
}

#[test]
fn the_matcher_agrees_with_a_regex_engine_on_the_supported_syntax() {
    let cases: &[(&str, &str, &[&str], &[&str])] = &[
        (r"^h\w+o$", "i", &["Hello", "HALLO"], &["hell", "oh hello!"]),
        (r"a|b", "", &["xa", "b"], &["c"]),
        (r"\bcat\b", "", &["a cat sat"], &["concat"]),
        (r"[^0-9]+$", "", &["abc"], &["123"]),
        (r"^(ab){2,3}$", "", &["abab", "ababab"], &["ab", "abababab"]),
        (r"^a.c$", "s", &["a\nc"], &[]),
        (r"^a.c$", "", &["abc"], &["a\nc"]),
        (r"^b$", "m", &["a\nb\nc"], &[]),
        (r"colou?r", "", &["color", "colour"], &["colr"]),
        (r"\d{3}-\d{2}", "", &["tel 123-45"], &["12-345"]),
    ];
    for (pattern, flags, yes, no) in cases {
        let m = compile_matcher(pattern, flags).unwrap();
        for text in *yes {
            assert!(m.test(text), "/{pattern}/{flags} should match {text:?}");
        }
        for text in *no {
            assert!(
                !m.test(text),
                "/{pattern}/{flags} should not match {text:?}"
            );
        }
    }
}

#[test]
fn a_catastrophic_pattern_runs_in_bounded_time() {
    let m = compile_matcher("^(a+)+$", "").unwrap();
    let started = Instant::now();
    assert!(!m.test(&format!("{}!", "a".repeat(5000))));
    assert!(started.elapsed() < Duration::from_secs(5));
}

#[test]
fn the_matcher_refuses_what_it_cannot_bound() {
    for (pattern, flags, part) in [
        ("", "", "the pattern is empty"),
        (r"(\w)\1", "", ""),
        ("(?=x)", "", ""),
        ("x", "g", "is not allowed"),
        ("x", "ii", "a flag is repeated"),
        ("a{2000}", "", ""),
        ("(?:){2000}", "", "a repeat count above 1000"),
        ("(a{100}){100}", "", "too complex"),
    ] {
        let err = compile_matcher(pattern, flags).expect_err(pattern);
        assert!(err.to_string().contains(part), "{pattern}: {err}");
    }
    assert!(compile_matcher(&"a".repeat(501), "").is_err());
    assert!(compile_matcher(&"a".repeat(500), "").is_ok());
}

// ── caps ─────────────────────────────────────────────────────────────────────

fn review_loop(limits: Option<Value>) -> Value {
    let mut list = vec![json!({"id": "r", "routes": [{"label": "again"}, {"label": "done"}]})];
    list.extend(nodes(&["w", "end"]));
    let g = graph(
        "w",
        list,
        vec![
            edge("w", "r"),
            edge_when("r", "w", json!({"kind": "route", "label": "again"})),
            edge_when("r", "end", json!({"kind": "route", "label": "done"})),
        ],
    );
    match limits {
        Some(l) => limited(g, l),
        None => g,
    }
}

#[tokio::test]
async fn a_loop_that_never_ends_is_stopped_by_max_node_visits_and_reported() {
    let p = Stubbed::new(review_loop(None)).answer("r", routed("no", "again"));
    let r = p.run().await;
    assert_eq!(p.order(), ["w", "r", "w", "r", "w", "r"]);
    assert_eq!(r.stopped_by.as_deref(), Some("maxNodeVisits"));
    let skipped = p.events("pipeline.node.skipped");
    assert_eq!(
        skipped,
        [
            json!({"type": "pipeline.node.skipped", "nodeId": "w", "from": ["r"], "reason": "maxNodeVisits"})
        ]
    );
    // The last visit knows it is the last, and that "again" is closed.
    let last = p.calls().pop().unwrap().1;
    assert_eq!(last.visit, 3);
    assert_eq!(last.max_visits, Some(3));
    let closed = last.closed_routes.clone().unwrap();
    assert_eq!(closed.len(), 1);
    assert_eq!(
        (closed[0].label.as_str(), closed[0].to.clone()),
        ("again", vec!["w".to_string()])
    );
    assert!(
        render_pipeline_node_input(&last)
            .contains("(This is visit 3 of this step, of at most 3: its LAST visit in this run.)")
    );
}

#[tokio::test]
async fn max_runs_stops_the_whole_pipeline_at_exactly_that_many_runs() {
    let p = Stubbed::new(review_loop(Some(
        json!({"maxRuns": 4, "maxNodeVisits": 10}),
    )))
    .answer("r", routed("no", "again"));
    let r = p.run().await;
    assert_eq!(r.runs, 4);
    assert_eq!(p.calls().len(), 4);
    assert_eq!(r.stopped_by.as_deref(), Some("maxRuns"));
}

#[tokio::test]
async fn on_limit_stop_ends_the_run_at_the_first_refused_activation() {
    let p = Stubbed::new(limited(
        graph(
            "a",
            nodes(&["a", "b", "c"]),
            vec![edge("a", "b"), edge("a", "c")],
        ),
        json!({"maxRuns": 1, "onLimit": "stop"}),
    ));
    let r = p.run().await;
    assert_eq!(p.order(), ["a"]);
    assert_eq!(r.stopped_by.as_deref(), Some("maxRuns"));
    assert_eq!(p.events("pipeline.node.skipped").len(), 2);
}

#[tokio::test]
async fn on_limit_stop_or_continue_a_refused_loop_ends_the_run_or_the_rest_goes_on() {
    let def = |on_limit: &str| {
        limited(
            graph(
                "a",
                nodes(&["a", "x", "y", "z", "w"]),
                vec![
                    edge("a", "x"),
                    edge("a", "y"),
                    edge("x", "x"),
                    edge("y", "z"),
                    edge("z", "w"),
                ],
            ),
            json!({"maxNodeVisits": 2, "onLimit": on_limit}),
        )
    };
    let stop = Stubbed::new(def("stop"));
    stop.run().await;
    assert!(!stop.order().contains(&"w".to_string()));
    let go = Stubbed::new(def("continue"));
    go.run().await;
    assert!(go.order().contains(&"w".to_string()));
}

// ── failures and aborts ──────────────────────────────────────────────────────

#[tokio::test]
async fn a_node_that_fails_fails_the_run_with_its_node_and_visit() {
    let p = Stubbed::new(graph("a", nodes(&["a", "b"]), vec![edge("a", "b")]))
        .answer("a", Arc::new(|_| Err(dudko_agent::Error::msg("boom"))));
    let err = p
        .run_with(PipelineRunSettings::default())
        .await
        .unwrap_err();
    match &err {
        PipelineError::Node {
            node_id,
            visit,
            message,
        } => {
            assert_eq!((node_id.as_str(), *visit), ("a", 1));
            assert!(message.contains("boom"));
        }
        other => panic!("{other}"),
    }
    assert_eq!(
        err.to_string(),
        "Pipeline node \"a\" failed (visit 1): boom"
    );
    assert_eq!(p.events("pipeline.node.failed").len(), 1);
    assert_eq!(p.order(), ["a"]);
}

#[tokio::test]
async fn an_abort_settles_at_once_rejects_by_default_resolves_on_request() {
    for on_abort in [OnAbort::Reject, OnAbort::Resolve] {
        let p = Stubbed::new(graph("a", nodes(&["a", "b"]), vec![edge("a", "b")])).delay("a", 2000);
        let cancel = CancellationToken::new();
        let stop = cancel.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(50)).await;
            stop.cancel();
        });
        let started = Instant::now();
        let done = p
            .run_with(PipelineRunSettings {
                cancel: Some(cancel),
                on_abort,
                ..Default::default()
            })
            .await;
        match on_abort {
            OnAbort::Reject => assert!(matches!(done, Err(PipelineError::Aborted))),
            OnAbort::Resolve => assert_eq!(done.unwrap().stopped_by.as_deref(), Some("aborted")),
        }
        assert!(started.elapsed() < Duration::from_millis(1500));
        assert_eq!(
            p.events.lock().unwrap().last().unwrap(),
            &json!({"type": "pipeline.finished", "stoppedBy": "aborted", "runs": 1})
        );
        assert_eq!(p.order(), ["a"]);
    }
}

#[tokio::test]
async fn a_run_cancelled_before_it_starts_runs_no_node() {
    let p = Stubbed::new(graph("a", nodes(&["a"]), vec![]));
    let cancel = CancellationToken::new();
    cancel.cancel();
    let done = p
        .run_with(PipelineRunSettings {
            cancel: Some(cancel),
            ..Default::default()
        })
        .await;
    assert!(matches!(done, Err(PipelineError::Aborted)));
    assert!(p.order().is_empty());
}

#[tokio::test]
async fn a_visit_that_says_it_failed_fails_the_run_without_a_reviser() {
    let p = Stubbed::new(graph("a", nodes(&["a", "b"]), vec![edge("a", "b")]))
        .answer("a", failed("no file"));
    let err = p
        .run_with(PipelineRunSettings::default())
        .await
        .unwrap_err();
    assert!(matches!(err, PipelineError::Node { .. }));
    assert_eq!(p.order(), ["a"]);
}

// ── the reviser ──────────────────────────────────────────────────────────────

struct Reviser<F>(F, Mutex<Vec<PipelineRevisionView>>);

#[async_trait]
impl<F> PipelineReviser for Reviser<F>
where
    F: Fn(&PipelineRevisionView) -> Option<PipelineRevision> + Send + Sync,
{
    async fn revise(
        &self,
        view: PipelineRevisionView,
    ) -> dudko_agent::Result<Option<PipelineRevision>> {
        let out = (self.0)(&view);
        self.1.lock().unwrap().push(view);
        Ok(out)
    }
}

#[tokio::test]
async fn a_failed_visit_asks_the_reviser_finish_ends_the_run_no_revision_fails_it() {
    let def = || graph("a", nodes(&["a", "b"]), vec![edge("a", "b")]);
    let p = Stubbed::new(def()).answer("a", failed("no file"));
    let keep = Arc::new(Reviser(|_: &PipelineRevisionView| None, Mutex::default()));
    let err = p
        .run_with(PipelineRunSettings {
            revise: Some(keep.clone()),
            ..Default::default()
        })
        .await
        .unwrap_err();
    assert!(matches!(err, PipelineError::Node { .. }));
    {
        let views = keep.1.lock().unwrap();
        assert_eq!(views.len(), 1);
        assert_eq!(views[0].failed[0].error, "no file");
    }
    let finished = &p.events("pipeline.node.finished")[0];
    assert_eq!(finished["failed"], "no file");

    let q = Stubbed::new(def()).answer("a", failed("no file"));
    let finish = Arc::new(Reviser(
        |_: &PipelineRevisionView| {
            Some(PipelineRevision {
                finish: true,
                ..Default::default()
            })
        },
        Mutex::default(),
    ));
    let r = q
        .run_with(PipelineRunSettings {
            revise: Some(finish),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(q.order(), ["a"]);
    assert_eq!(r.runs, 1);
}

#[tokio::test]
async fn a_new_definition_and_an_enqueue_from_a_finished_visit() {
    let p = Stubbed::new(graph("a", nodes(&["a"]), vec![]));
    let reviser = Arc::new(Reviser(
        |view: &PipelineRevisionView| {
            (view.version == 1).then(|| PipelineRevision {
                definition: Some(graph("a", nodes(&["a", "fix"]), vec![edge("a", "fix")])),
                enqueue: vec![PendingNode {
                    node_id: "fix".into(),
                    from: vec!["a".into()],
                }],
                finish: false,
                reason: Some("add a fixer".into()),
            })
        },
        Mutex::default(),
    ));
    let r = p
        .run_with(PipelineRunSettings {
            revise: Some(reviser.clone()),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(p.order(), ["a", "fix"]);
    assert_eq!(r.text, "fix output");
    assert_eq!(p.events("pipeline.revised")[0]["version"], 2);
    assert!(reviser.1.lock().unwrap().len() >= 2);
}

#[tokio::test]
async fn a_revision_with_a_definition_that_does_not_validate_fails_the_run() {
    let p = Stubbed::new(graph("a", nodes(&["a"]), vec![]));
    let reviser = Arc::new(Reviser(
        |_: &PipelineRevisionView| {
            Some(PipelineRevision {
                definition: Some(graph("zz", nodes(&["a"]), vec![])),
                ..Default::default()
            })
        },
        Mutex::default(),
    ));
    let done = p
        .run_with(PipelineRunSettings {
            revise: Some(reviser),
            ..Default::default()
        })
        .await;
    assert!(done.is_err());
}

// ── validation ───────────────────────────────────────────────────────────────

fn codes(def: &Value) -> Vec<String> {
    validate_pipeline(def)
        .errors
        .into_iter()
        .map(|e| e.code)
        .collect()
}

#[test]
fn a_well_formed_definition_has_no_errors_and_no_warnings() {
    let v = validate_pipeline(&graph("a", nodes(&["a", "b"]), vec![edge("a", "b")]));
    assert!(v.ok());
    assert!(v.warnings.is_empty());
}

#[test]
fn errors_each_with_its_code() {
    let ab = |when: Value| graph("a", nodes(&["a", "b"]), vec![edge_when("a", "b", when)]);
    assert_eq!(codes(&json!("x")), ["definition"]);
    assert_eq!(
        codes(&json!({"version": 2, "entry": "a", "nodes": nodes(&["a"]), "edges": []})),
        ["version"]
    );
    let none = codes(&graph("a", vec![], vec![]));
    assert!(none.contains(&"nodes".to_string()) && none.contains(&"entry".to_string()));
    assert_eq!(codes(&graph("z", nodes(&["a"]), vec![])), ["entry"]);
    assert_eq!(
        codes(&graph("a", nodes(&["a", "a"]), vec![])),
        ["node.duplicate"]
    );
    assert_eq!(
        codes(&graph("a", vec![json!({"id": ""})], vec![]))
            .first()
            .unwrap(),
        "node.id"
    );
    assert_eq!(
        codes(&graph(
            "a",
            vec![json!({"id": "a", "join": "some"})],
            vec![]
        )),
        ["node.join"]
    );
    assert_eq!(
        codes(&graph(
            "a",
            vec![json!({"id": "a", "routes": [{"label": "x"}, {"label": "x"}]})],
            vec![]
        )),
        ["node.routes"]
    );
    assert_eq!(
        codes(&graph("a", nodes(&["a"]), vec![edge("a", "zz")])),
        ["edge.to"]
    );
    assert_eq!(
        codes(&graph("a", nodes(&["a"]), vec![edge("zz", "a")])),
        ["edge.from"]
    );
    assert_eq!(
        codes(&graph(
            "a",
            nodes(&["a", "b"]),
            vec![
                json!({"id": "x", "from": "a", "to": "b"}),
                json!({"id": "x", "from": "b", "to": "a"})
            ]
        )),
        ["edge.duplicate"]
    );
    assert_eq!(codes(&ab(json!({"kind": "sometimes"}))), ["edge.when"]);
    assert_eq!(
        codes(&ab(json!({"kind": "route", "label": "nope"}))),
        ["edge.route"]
    );
    assert_eq!(
        codes(&graph(
            "a",
            nodes(&["a", "b"]),
            vec![
                edge_when("a", "b", json!({"kind": "otherwise"})),
                edge_when("a", "b", json!({"kind": "otherwise"})),
            ]
        )),
        ["edge.otherwise"]
    );
    for pattern in [r"(\w)\1", "(?=x)", "a{2000}", "(a{100}){100}"] {
        assert_eq!(
            codes(&ab(json!({"kind": "matches", "pattern": pattern}))),
            ["edge.pattern"]
        );
    }
    assert_eq!(
        codes(&ab(
            json!({"kind": "matches", "pattern": "x", "flags": "g"})
        )),
        ["edge.pattern"]
    );
    let limits = |l: Value| codes(&limited(graph("a", nodes(&["a"]), vec![]), l));
    assert_eq!(limits(json!({"maxNodeVisits": 0})), ["limits"]);
    assert_eq!(limits(json!({"maxNodeVisits": 101})), ["limits"]);
    assert_eq!(limits(json!({"maxRuns": 1001})), ["limits"]);
    assert_eq!(limits(json!({"maxRuns": 1.5})), ["limits"]);
    assert_eq!(limits(json!({"onLimit": "halt"})), ["limits"]);
    assert!(limits(json!({"maxNodeVisits": 100, "maxRuns": 1000, "onLimit": "stop"})).is_empty());
    let many: Vec<Value> = (0..1001).map(|_| edge("a", "a")).collect();
    assert!(codes(&graph("a", nodes(&["a"]), many)).contains(&"edges".to_string()));
    let crowd: Vec<Value> = (0..201).map(|i| json!({"id": format!("n{i}")})).collect();
    assert!(codes(&graph("n0", crowd, vec![])).contains(&"nodes".to_string()));
    let routes: Vec<Value> = (0..21).map(|i| json!({"label": format!("r{i}")})).collect();
    assert_eq!(
        codes(&graph(
            "a",
            vec![json!({"id": "a", "routes": routes})],
            vec![]
        )),
        ["node.routes"]
    );
}

#[test]
fn the_messages_are_the_other_cores() {
    let v = validate_pipeline(&graph("z", nodes(&["a"]), vec![]));
    assert_eq!(v.errors[0].message, "the entry node \"z\" does not exist");
    let err = prepare_pipeline(&graph("z", nodes(&["a"]), vec![])).unwrap_err();
    assert!(matches!(err, PipelineError::Validation(_)));
    assert_eq!(
        err.to_string(),
        "Invalid pipeline: the entry node \"z\" does not exist"
    );
}

#[test]
fn warnings_unreachable_unused_routes_a_loop() {
    let mut list = vec![json!({"id": "a", "routes": [{"label": "x"}]})];
    list.extend(nodes(&["b", "lost"]));
    let v = validate_pipeline(&graph("a", list, vec![edge("a", "b"), edge("b", "a")]));
    let warned: Vec<&str> = v.warnings.iter().map(|w| w.code.as_str()).collect();
    assert_eq!(warned, ["routes.unused", "unreachable", "cycle"]);
}

#[test]
fn every_edge_has_an_id_its_own_or_its_position() {
    let n = normalize_pipeline(&graph(
        "a",
        nodes(&["a", "b"]),
        vec![
            edge("a", "b"),
            json!({"id": "mine", "from": "b", "to": "a"}),
        ],
    ));
    let ids: Vec<&str> = n["edges"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, ["e0", "mine"]);
}

#[test]
fn the_route_call_the_prompt_the_label_the_reason() {
    let node = json!({
        "id": "review",
        "name": "Reviewer",
        "instructions": "Check the work.",
        "routes": [{"label": "approve", "description": "it is done"}, {"label": "revise"}],
    });
    let prompt = render_pipeline_route_prompt(&node, "Verdict: approve", None);
    assert!(prompt.contains("- approve: it is done"));
    assert!(prompt.contains("- revise"));
    assert!(prompt.contains("The step's answer:\nVerdict: approve"));
    assert!(prompt.ends_with("Which route? Answer with one label from the list."));
    assert_eq!(
        match_pipeline_route(&node, &json!({"route": "Approve"})).as_deref(),
        Some("approve")
    );
    assert_eq!(
        match_pipeline_route(&node, &json!("\"revise\".")).as_deref(),
        Some("revise")
    );
    assert_eq!(
        match_pipeline_route(&node, &json!("{\"route\":\"revise\"}")).as_deref(),
        Some("revise")
    );
    assert_eq!(match_pipeline_route(&node, &json!("maybe")), None);
    assert_eq!(
        pipeline_route_reason(&json!({"route": "approve", "reason": "  all\n good "})).as_deref(),
        Some("all good")
    );
    assert_eq!(
        pipeline_route_reason(&json!({"reason": &"x".repeat(600)}))
            .unwrap()
            .len(),
        500
    );
    assert_eq!(pipeline_route_reason(&json!("approve")), None);
}
