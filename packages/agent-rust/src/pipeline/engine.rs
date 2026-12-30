//! The pipeline engine's scheduler (`pipeline/engine.ts`): a validated definition compiled to a
//! plan, and a run of it in waves. Pure - no agent, no I/O: a node is run by the
//! [`PipelineNodeRunner`] the run is handed. DETERMINISTIC, as the TypeScript engine by contract:
//! no clock, no randomness, no timers; a run depends only on the definition, the input and the
//! runner's answers in the order they arrive (and on when the run is cancelled).

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use indexmap::IndexMap;
use serde_json::{Value, json};
use tokio_util::sync::CancellationToken;

use super::definition::{
    ClosedRoute, NodeSource, PipelineIssue, PipelineNodeInput, labels_of, matcher_of,
    normalize_pipeline, str_of, test_pipeline_condition, title_of, validate_pipeline,
    whole_in_range,
};
use super::limits::PipelineLimits;
use super::matcher::Matcher;
use crate::events::{AgentEvent, NodeTag};
use crate::loop_types::Usage;
use crate::util::take16;

// ── What a run hands out ─────────────────────────────────────────────────────

/// What a node's runner answers with (`PipelineNodeOutput`).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PipelineNodeOutput {
    pub text: String,
    pub usage: Option<Usage>,
    /// One of the node's route labels; anything else is no route.
    pub route: Option<String>,
    pub reason: Option<String>,
    /// The visit failed, said as a result (with a reviser only; else it fails the run).
    pub failed: Option<String>,
}

/// What a node's runner is given besides the node and its input.
#[derive(Clone)]
pub struct PipelineNodeContext {
    /// Cancelled when the run stops: by its caller, or because another node failed.
    pub cancel: CancellationToken,
    /// The definition the run is on (a revision replaces it).
    pub pipeline: Arc<Value>,
    /// Forward one of the node's own events; the run adds `nodeId` and `visit`.
    pub emit: Arc<dyn Fn(AgentEvent) + Send + Sync>,
}

/// Runs one visit of a node.
#[async_trait]
pub trait PipelineNodeRunner: Send + Sync {
    async fn run_node(
        &self,
        node: &Value,
        input: PipelineNodeInput,
        ctx: PipelineNodeContext,
    ) -> crate::Result<PipelineNodeOutput>;
}

#[async_trait]
impl<F, Fut> PipelineNodeRunner for F
where
    F: Fn(Value, PipelineNodeInput, PipelineNodeContext) -> Fut + Send + Sync,
    Fut: Future<Output = crate::Result<PipelineNodeOutput>> + Send,
{
    async fn run_node(
        &self,
        node: &Value,
        input: PipelineNodeInput,
        ctx: PipelineNodeContext,
    ) -> crate::Result<PipelineNodeOutput> {
        self(node.clone(), input, ctx).await
    }
}

/// What a run of a pipeline ends with (`PipelineResult`).
#[derive(Debug, Clone, PartialEq)]
pub struct PipelineResult {
    /// The answer of the last node that activated nothing (several: each under its title).
    pub text: String,
    /// Every node's answers, by node id: `{ visit, text, route?, reason? }`.
    pub outputs: IndexMap<String, Vec<Value>>,
    /// What happened, in order: `node`, `edge`, `dropped` and `revised` entries.
    pub trace: Vec<Value>,
    pub usage: Usage,
    /// `maxRuns` | `maxNodeVisits` | `aborted`
    pub stopped_by: Option<String>,
    pub runs: u32,
}

/// Why a pipeline did not run to its end.
#[derive(Debug, Clone, thiserror::Error)]
pub enum PipelineError {
    /// The definition is refused.
    #[error("Invalid pipeline: {}", .0.iter().map(|e| e.message.as_str()).collect::<Vec<_>>().join("; "))]
    Validation(Vec<PipelineIssue>),
    /// A node failed and nothing revised the graph.
    #[error("Pipeline node \"{node_id}\" failed (visit {visit}): {message}")]
    Node {
        node_id: String,
        visit: u32,
        message: String,
    },
    /// The run was cancelled (with [`OnAbort::Reject`]).
    #[error("Aborted")]
    Aborted,
    /// The reviser failed.
    #[error("{0}")]
    Reviser(crate::Error),
}

// ── The plan ─────────────────────────────────────────────────────────────────

/// An edge of a prepared pipeline.
#[derive(Debug, Clone)]
pub struct PlannedPipelineEdge {
    pub id: String,
    pub from: String,
    pub to: String,
    /// The edge's condition as the definition has it.
    pub when: Option<Value>,
    matcher: Option<Matcher>,
}

impl PlannedPipelineEdge {
    fn kind(&self) -> Option<&str> {
        self.when.as_ref().and_then(|w| str_of(w, "kind"))
    }
}

/// A validated definition, ready to run (`PipelinePlan`).
pub struct PipelinePlan {
    /// The normalised copy (every edge has an id).
    pub definition: Arc<Value>,
    pub nodes: IndexMap<String, Value>,
    pub outgoing: HashMap<String, Vec<PlannedPipelineEdge>>,
    pub max_node_visits: u32,
    pub max_runs: u32,
    /// `limits.onLimit` is `"stop"`: the first cap ends the run.
    pub stop_on_limit: bool,
    closure: Mutex<HashMap<String, Arc<HashSet<String>>>>,
}

impl std::fmt::Debug for PipelinePlan {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PipelinePlan")
            .field("nodes", &self.nodes.keys().collect::<Vec<_>>())
            .field("max_node_visits", &self.max_node_visits)
            .field("max_runs", &self.max_runs)
            .finish()
    }
}

impl PipelinePlan {
    fn edges(&self, from: &str) -> &[PlannedPipelineEdge] {
        self.outgoing
            .get(from)
            .map(Vec::as_slice)
            .unwrap_or_default()
    }

    /// Can `from` reach `to` along the edges (conditions aside)?
    pub fn reaches(&self, from: &str, to: &str) -> bool {
        let mut closure = self.closure.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(seen) = closure.get(from) {
            return seen.contains(to);
        }
        let mut seen = HashSet::new();
        let mut queue = vec![from.to_string()];
        while let Some(at) = queue.pop() {
            for edge in self.edges(&at) {
                if seen.insert(edge.to.clone()) {
                    queue.push(edge.to.clone());
                }
            }
        }
        let hit = seen.contains(to);
        closure.insert(from.to_string(), Arc::new(seen));
        hit
    }

    fn entry(&self) -> &str {
        str_of(&self.definition, "entry").unwrap_or_default()
    }
}

/// Validate and compile a definition (`preparePipeline`).
pub fn prepare_pipeline(definition: &Value) -> Result<PipelinePlan, PipelineError> {
    let errors = validate_pipeline(definition).errors;
    if !errors.is_empty() {
        return Err(PipelineError::Validation(errors));
    }
    let def = normalize_pipeline(definition);
    let mut nodes = IndexMap::new();
    let mut outgoing: HashMap<String, Vec<PlannedPipelineEdge>> = HashMap::new();
    for node in def["nodes"].as_array().into_iter().flatten() {
        let id = str_of(node, "id").unwrap_or_default().to_string();
        outgoing.insert(id.clone(), Vec::new());
        nodes.insert(id, node.clone());
    }
    for edge in def["edges"].as_array().into_iter().flatten() {
        let when = edge.get("when").filter(|w| !w.is_null()).cloned();
        let matcher = match &when {
            Some(w) if str_of(w, "kind") == Some("matches") => {
                Some(matcher_of(w).map_err(|e| {
                    PipelineError::Validation(vec![PipelineIssue::new("edge.pattern", e.0)])
                })?)
            }
            _ => None,
        };
        let from = str_of(edge, "from").unwrap_or_default().to_string();
        if let Some(list) = outgoing.get_mut(&from) {
            list.push(PlannedPipelineEdge {
                id: str_of(edge, "id").unwrap_or_default().to_string(),
                from,
                to: str_of(edge, "to").unwrap_or_default().to_string(),
                when,
                matcher,
            });
        }
    }
    let limits = def.get("limits");
    let limit = |key: &str, ceiling: u32, default: u32| {
        limits
            .and_then(|l| l.get(key))
            .and_then(|v| whole_in_range(v, ceiling))
            .unwrap_or(default)
    };
    Ok(PipelinePlan {
        max_node_visits: limit(
            "maxNodeVisits",
            PipelineLimits::MAX_NODE_VISITS_CEILING,
            PipelineLimits::MAX_NODE_VISITS,
        ),
        max_runs: limit(
            "maxRuns",
            PipelineLimits::MAX_RUNS_CEILING,
            PipelineLimits::MAX_RUNS,
        ),
        stop_on_limit: limits.and_then(|l| str_of(l, "onLimit")) == Some("stop"),
        definition: Arc::new(def),
        nodes,
        outgoing,
        closure: Mutex::new(HashMap::new()),
    })
}

// What `from` reaches in ONE pass of every loop: along the edges, but never along a loop's way
// back - an edge whose target dominates its source (the loop's head).
struct PassReach {
    dom: HashMap<String, HashSet<String>>,
    closure: HashMap<String, HashSet<String>>,
}

impl PassReach {
    fn new(plan: &PipelinePlan) -> Self {
        let entry = plan.entry().to_string();
        let mut order = vec![entry.clone()];
        let mut preds: HashMap<String, Vec<String>> = HashMap::from([(entry.clone(), vec![])]);
        let mut i = 0;
        while i < order.len() {
            let at = order[i].clone();
            for edge in plan.edges(&at) {
                if !preds.contains_key(&edge.to) {
                    preds.insert(edge.to.clone(), vec![]);
                    order.push(edge.to.clone());
                }
                if let Some(list) = preds.get_mut(&edge.to) {
                    list.push(at.clone());
                }
            }
            i += 1;
        }
        let all: HashSet<String> = order.iter().cloned().collect();
        let mut dom: HashMap<String, HashSet<String>> = order
            .iter()
            .map(|id| {
                let set = if *id == entry {
                    HashSet::from([entry.clone()])
                } else {
                    all.clone()
                };
                (id.clone(), set)
            })
            .collect();
        let mut changed = true;
        while changed {
            changed = false;
            for node_id in &order {
                if *node_id == entry {
                    continue;
                }
                let sets: Vec<&HashSet<String>> =
                    preds[node_id].iter().filter_map(|p| dom.get(p)).collect();
                let mut next = HashSet::from([node_id.clone()]);
                if let Some((first, rest)) = sets.split_first() {
                    for d in first.iter() {
                        if rest.iter().all(|set| set.contains(d)) {
                            next.insert(d.clone());
                        }
                    }
                }
                if next.len() < dom[node_id].len() {
                    dom.insert(node_id.clone(), next);
                    changed = true;
                }
            }
        }
        PassReach {
            dom,
            closure: HashMap::new(),
        }
    }

    fn reaches(&mut self, plan: &PipelinePlan, from: &str, to: &str) -> bool {
        if !self.closure.contains_key(from) {
            let mut found: HashSet<String> = HashSet::new();
            let mut queue = vec![from.to_string()];
            while let Some(at) = queue.pop() {
                for edge in plan.edges(&at) {
                    let back = self.dom.get(&at).is_some_and(|d| d.contains(&edge.to));
                    if back || found.contains(&edge.to) {
                        continue;
                    }
                    found.insert(edge.to.clone());
                    queue.push(edge.to.clone());
                }
            }
            self.closure.insert(from.to_string(), found);
        }
        self.closure[from].contains(to)
    }
}

// ── Revisions ────────────────────────────────────────────────────────────────

/// A node waiting to start, and the nodes whose outputs activated it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PendingNode {
    pub node_id: String,
    pub from: Vec<String>,
}

/// A visit that failed in the wave before a boundary.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FailedVisit {
    pub node_id: String,
    pub visit: u32,
    pub error: String,
}

/// What the reviser sees at a boundary (`PipelineRevisionView`). Copies.
#[derive(Debug, Clone)]
pub struct PipelineRevisionView {
    pub version: u32,
    pub definition: Value,
    pub wave: u32,
    pub visits: HashMap<String, u32>,
    pub runs: u32,
    pub pending: Vec<PendingNode>,
    pub failed: Vec<FailedVisit>,
    pub trace: Vec<Value>,
}

/// A revision at a boundary (`PipelineRevision`).
#[derive(Debug, Clone, Default)]
pub struct PipelineRevision {
    /// The new definition (validated like the first).
    pub definition: Option<Value>,
    /// Nodes to start, each from nodes that have answered.
    pub enqueue: Vec<PendingNode>,
    /// End the run here: what is pending is dropped.
    pub finish: bool,
    pub reason: Option<String>,
}

/// Asked between waves: keep the graph (`None`), change it, start nodes, or finish.
#[async_trait]
pub trait PipelineReviser: Send + Sync {
    async fn revise(&self, view: PipelineRevisionView) -> crate::Result<Option<PipelineRevision>>;
}

/// What a cancelled run does.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum OnAbort {
    /// The run fails with [`PipelineError::Aborted`].
    #[default]
    Reject,
    /// The run ends with what it has and `stopped_by: "aborted"`.
    Resolve,
}

/// Where a run starts, when not at the entry node.
#[derive(Debug, Clone, Default)]
pub struct PipelineStart {
    pub node_id: String,
    /// The outputs the node is handed, as if those nodes had just answered.
    pub from: Vec<NodeSource>,
}

/// The options of [`run_pipeline_graph`].
#[derive(Clone, Default)]
pub struct PipelineRunSettings {
    /// The request every node gets.
    pub input: String,
    pub cancel: Option<CancellationToken>,
    /// The `pipeline.*` events (no tag) and the nodes' own (tagged with the node and its visit).
    pub on_event: Option<Arc<dyn Fn(&AgentEvent, Option<&NodeTag>) + Send + Sync>>,
    pub on_abort: OnAbort,
    pub start: Option<PipelineStart>,
    pub revise: Option<Arc<dyn PipelineReviser>>,
}

// ── The scheduler ────────────────────────────────────────────────────────────

struct VisitRecord {
    node_id: String,
    name: Option<String>,
    text: String,
    wave: i64,
    live: i64,
}

struct Activation {
    source: NodeSource,
    record: usize,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Halted {
    Aborted,
    Failed,
}

#[derive(Default)]
struct State {
    visits: HashMap<String, u32>,
    usage: Usage,
    outputs: IndexMap<String, Vec<Value>>,
    trace: Vec<Value>,
    records: Vec<VisitRecord>,
    terminals: Vec<usize>,
    capped: HashSet<&'static str>,
    last_record: HashMap<String, (usize, NodeSource)>,
    failed_now: Vec<FailedVisit>,
    runs: u32,
    wave: u32,
    // Activated nodes that have not started, in the order they were first activated.
    pending: IndexMap<String, Vec<Activation>>,
    halted: Option<Halted>,
    halt_error: Option<PipelineError>,
}

struct Shared {
    state: Mutex<State>,
    stopper: CancellationToken,
    on_event: Option<Arc<dyn Fn(&AgentEvent, Option<&NodeTag>) + Send + Sync>>,
    run_node: Arc<dyn PipelineNodeRunner>,
    input: String,
    revising: bool,
}

impl Shared {
    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn emit(&self, event: AgentEvent) {
        if let Some(on_event) = &self.on_event {
            on_event(&event, None);
        }
    }
    fn halt(&self, state: &mut State, halted: Halted, error: PipelineError) {
        state.halted = Some(halted);
        state.halt_error = Some(error);
        self.stopper.cancel();
    }
    fn fail(&self, state: &mut State, node_id: &str, visit: u32, message: String) {
        self.emit(AgentEvent::PipelineNodeFailed {
            node_id: node_id.to_string(),
            visit,
            error: message.clone(),
        });
        let error = PipelineError::Node {
            node_id: node_id.to_string(),
            visit,
            message,
        };
        self.halt(state, Halted::Failed, error);
    }
    fn drop_node(
        &self,
        state: &mut State,
        node_id: &str,
        activations: Vec<Activation>,
        reason: &'static str,
    ) {
        if reason != "removed" {
            state.capped.insert(reason);
        }
        let from: Vec<String> = activations
            .iter()
            .map(|a| a.source.node_id.clone())
            .collect();
        state
            .trace
            .push(json!({"type": "dropped", "nodeId": node_id, "from": from, "reason": reason}));
        self.emit(AgentEvent::PipelineNodeSkipped {
            node_id: node_id.to_string(),
            from,
            reason: reason.to_string(),
        });
        for a in activations {
            let record = &mut state.records[a.record];
            record.live -= 1;
            // The start node's handed-in outputs are not visits of this run: never terminal.
            if record.live == 0 && record.wave >= 0 {
                state.terminals.push(a.record);
            }
        }
    }
}

fn name_of(node: &Value) -> Option<String> {
    str_of(node, "name").map(str::to_string)
}

fn closed_routes_of(plan: &PipelinePlan, state: &State, node: &Value) -> Option<Vec<ClosedRoute>> {
    let full = |id: &str| {
        state.visits.get(id).copied().unwrap_or(0) >= plan.max_node_visits
            || state.runs >= plan.max_runs
    };
    let id = str_of(node, "id").unwrap_or_default();
    let mut closed = Vec::new();
    for label in labels_of(node) {
        let to: Vec<&str> = plan
            .edges(id)
            .iter()
            .filter(|e| {
                e.kind() == Some("route")
                    && e.when.as_ref().and_then(|w| str_of(w, "label")) == Some(label.as_str())
            })
            .map(|e| e.to.as_str())
            .collect();
        if !to.is_empty() && to.iter().all(|t| full(t)) {
            let mut titles: Vec<String> = Vec::new();
            let mut seen: Vec<&str> = Vec::new();
            for t in to {
                if seen.contains(&t) {
                    continue;
                }
                seen.push(t);
                titles.push(title_of(
                    t,
                    plan.nodes.get(t).and_then(|n| str_of(n, "name")),
                ));
            }
            closed.push(ClosedRoute { label, to: titles });
        }
    }
    (!closed.is_empty()).then_some(closed)
}

// The visit's start, done at once when it is scheduled: the counts decide the caps of the next
// node of the same wave.
struct Started {
    node_id: String,
    number: u32,
    from: Vec<String>,
    input: PipelineNodeInput,
}

fn start_visit(
    shared: &Shared,
    plan: &PipelinePlan,
    state: &mut State,
    node_id: &str,
    activations: &[Activation],
) -> Started {
    let number = state.visits.get(node_id).copied().unwrap_or(0) + 1;
    state.visits.insert(node_id.to_string(), number);
    state.runs += 1;
    let from: Vec<String> = activations
        .iter()
        .map(|a| a.source.node_id.clone())
        .collect();
    shared.emit(AgentEvent::PipelineNodeStarted {
        node_id: node_id.to_string(),
        visit: number,
        from: from.clone(),
    });
    let input = PipelineNodeInput {
        request: shared.input.clone(),
        from: activations.iter().map(|a| a.source.clone()).collect(),
        visit: number,
        max_visits: Some(plan.max_node_visits),
        closed_routes: closed_routes_of(plan, state, &plan.nodes[node_id]),
    };
    Started {
        node_id: node_id.to_string(),
        number,
        from,
        input,
    }
}

async fn visit(shared: &Shared, plan: &PipelinePlan, started: Started) {
    let Started {
        node_id,
        number,
        from,
        input,
    } = started;
    let node = &plan.nodes[&node_id];
    let tag = NodeTag {
        node_id: node_id.clone(),
        visit: number,
    };
    let forward = {
        let on_event = shared.on_event.clone();
        let stopper = shared.stopper.clone();
        Arc::new(move |event: AgentEvent| {
            if let Some(on_event) = &on_event
                && !stopper.is_cancelled()
            {
                on_event(&event, Some(&tag));
            }
        })
    };
    let ctx = PipelineNodeContext {
        cancel: shared.stopper.clone(),
        pipeline: plan.definition.clone(),
        emit: forward,
    };
    let answer = shared.run_node.run_node(node, input, ctx).await;
    let mut guard = shared.lock();
    let state = &mut *guard;
    if state.halted.is_some() {
        return;
    }
    let output = match answer {
        Ok(output) => output,
        // It waits for an answer from outside: no visit of the record. The rest of its wave ends,
        // and the reviser parks the run at the boundary.
        Err(crate::error::Error::RunParked) if shared.revising => return,
        Err(err) => {
            shared.fail(state, &node_id, number, err.to_string());
            return;
        }
    };

    let text = output.text;
    let failed_with = output
        .failed
        .as_deref()
        .filter(|f| !f.is_empty())
        .map(|f| take16(f, 2000).to_string());
    let wave = state.wave;
    if let Some(failed_with) = failed_with {
        if !shared.revising {
            shared.fail(state, &node_id, number, failed_with);
            return;
        }
        if let Some(usage) = &output.usage {
            state.usage.add(usage);
        }
        let mut entry = json!({
            "type": "node", "nodeId": node_id, "visit": number, "wave": wave, "from": from,
            "text": text,
        });
        if let Some(usage) = &output.usage {
            entry["usage"] = json!(usage);
        }
        entry["failed"] = json!(failed_with);
        state.trace.push(entry);
        shared.emit(AgentEvent::PipelineNodeFinished {
            node_id: node_id.clone(),
            visit: number,
            text: text.clone(),
            route: None,
            reason: None,
            usage: output.usage,
            failed: Some(failed_with.clone()),
        });
        state.failed_now.push(FailedVisit {
            node_id: node_id.clone(),
            visit: number,
            error: failed_with.clone(),
        });
        let source = NodeSource {
            node_id: node_id.clone(),
            name: name_of(node),
            text: if text.is_empty() {
                format!("[failed] {failed_with}")
            } else {
                text.clone()
            },
        };
        state.records.push(VisitRecord {
            node_id: node_id.clone(),
            name: name_of(node),
            text,
            wave: i64::from(wave),
            live: 0,
        });
        state
            .last_record
            .insert(node_id, (state.records.len() - 1, source));
        return;
    }

    let route = output.route.filter(|r| labels_of(node).contains(r));
    let reason = output
        .reason
        .as_deref()
        .map(str::trim)
        .filter(|r| route.is_some() && !r.is_empty())
        .map(|r| take16(r, PipelineLimits::MAX_ROUTE_REASON_CHARS).to_string());
    if let Some(usage) = &output.usage {
        state.usage.add(usage);
    }
    let mut answer = json!({"visit": number, "text": text});
    let mut entry = json!({
        "type": "node", "nodeId": node_id, "visit": number, "wave": wave, "from": from,
        "text": text,
    });
    if let Some(route) = &route {
        answer["route"] = json!(route);
        entry["route"] = json!(route);
    }
    if let Some(reason) = &reason {
        answer["reason"] = json!(reason);
        entry["reason"] = json!(reason);
    }
    if let Some(usage) = &output.usage {
        entry["usage"] = json!(usage);
    }
    state
        .outputs
        .entry(node_id.clone())
        .or_default()
        .push(answer);
    state.trace.push(entry);
    shared.emit(AgentEvent::PipelineNodeFinished {
        node_id: node_id.clone(),
        visit: number,
        text: text.clone(),
        route: route.clone(),
        reason,
        usage: output.usage,
        failed: None,
    });

    // Every edge whose condition holds fires; `otherwise` only when none of the others did.
    let edges = plan.edges(&node_id);
    let fired: Vec<bool> = edges
        .iter()
        .map(|e| {
            test_pipeline_condition(e.when.as_ref(), &text, route.as_deref(), e.matcher.as_ref())
                .unwrap_or(false)
        })
        .collect();
    let any_fired = fired.iter().any(|f| *f);
    let source = NodeSource {
        node_id: node_id.clone(),
        name: name_of(node),
        text: text.clone(),
    };
    state.records.push(VisitRecord {
        node_id: node_id.clone(),
        name: name_of(node),
        text,
        wave: i64::from(wave),
        live: 0,
    });
    let record = state.records.len() - 1;
    state
        .last_record
        .insert(node_id.clone(), (record, source.clone()));
    let mut targets: Vec<&str> = Vec::new();
    for (index, edge) in edges.iter().enumerate() {
        let fires = if edge.kind() == Some("otherwise") {
            !any_fired
        } else {
            fired[index]
        };
        state.trace.push(json!({
            "type": "edge", "from": node_id, "to": edge.to, "edgeId": edge.id, "visit": number,
            "fired": fires,
        }));
        shared.emit(AgentEvent::PipelineEdge {
            from: node_id.clone(),
            to: edge.to.clone(),
            edge_id: edge.id.clone(),
            visit: number,
            fired: fires,
        });
        // Two edges to the same node carry the output once.
        if !fires || targets.contains(&edge.to.as_str()) {
            continue;
        }
        targets.push(&edge.to);
        state
            .pending
            .entry(edge.to.clone())
            .or_default()
            .push(Activation {
                source: source.clone(),
                record,
            });
    }
    state.records[record].live = targets.len() as i64;
    // Terminal: it ran and activated nothing.
    if targets.is_empty() {
        state.terminals.push(record);
    }
}

fn result_of(state: &mut State, stopped_by: Option<&str>) -> PipelineResult {
    let last_wave = state
        .terminals
        .iter()
        .map(|t| state.records[*t].wave)
        .max()
        .unwrap_or(-1);
    let last: Vec<&VisitRecord> = state
        .terminals
        .iter()
        .map(|t| &state.records[*t])
        .filter(|t| t.wave == last_wave)
        .collect();
    let text = if last.len() == 1 {
        last[0].text.clone()
    } else {
        last.iter()
            .map(|t| {
                format!(
                    "## {}\n\n{}",
                    title_of(&t.node_id, t.name.as_deref()),
                    t.text
                )
            })
            .collect::<Vec<_>>()
            .join("\n\n")
    };
    PipelineResult {
        text,
        outputs: std::mem::take(&mut state.outputs),
        trace: std::mem::take(&mut state.trace),
        usage: state.usage,
        stopped_by: stopped_by.map(str::to_string),
        runs: state.runs,
    }
}

// join 'all': wait while another pending node can still reach this one through the graph.
fn deferred(
    plan: &PipelinePlan,
    node_id: &str,
    all: &[String],
    reaches: &mut dyn FnMut(&str, &str) -> bool,
) -> bool {
    let join = plan
        .nodes
        .get(node_id)
        .and_then(|n| str_of(n, "join"))
        .unwrap_or("all");
    join == "all"
        && all
            .iter()
            .any(|other| other != node_id && reaches(other, node_id))
}

/// Run a prepared pipeline once, with `run_node` running every node (`runPipelineGraph`).
pub async fn run_pipeline_graph(
    prepared: Arc<PipelinePlan>,
    run_node: Arc<dyn PipelineNodeRunner>,
    settings: PipelineRunSettings,
) -> Result<PipelineResult, PipelineError> {
    let mut plan = prepared;
    let mut version: u32 = 1;
    let signal = settings.cancel.clone().unwrap_or_default();
    let revise = settings.revise.clone();
    let shared = Shared {
        state: Mutex::new(State::default()),
        stopper: CancellationToken::new(),
        on_event: settings.on_event.clone(),
        run_node,
        input: settings.input.clone(),
        revising: revise.is_some(),
    };

    let start_at = match &settings.start {
        Some(start) => start.node_id.clone(),
        None => plan.entry().to_string(),
    };
    if !plan.nodes.contains_key(&start_at) {
        return Err(PipelineError::Validation(vec![
            PipelineIssue::new(
                "start",
                format!("there is no node \"{start_at}\" to start at"),
            )
            .node(&start_at),
        ]));
    }
    {
        let mut state = shared.lock();
        let mut start_from = Vec::new();
        for source in settings.start.iter().flat_map(|s| s.from.iter()) {
            state.records.push(VisitRecord {
                node_id: source.node_id.clone(),
                name: None,
                text: String::new(),
                wave: -1,
                live: 1,
            });
            start_from.push(Activation {
                source: source.clone(),
                record: state.records.len() - 1,
            });
        }
        state.pending.insert(start_at, start_from);
    }

    let on_outer_abort = || {
        let mut state = shared.lock();
        if state.halted.is_none() {
            shared.halt(&mut state, Halted::Aborted, PipelineError::Aborted);
        }
    };

    let name = str_of(&plan.definition, "name")
        .filter(|n| !n.is_empty())
        .map(str::to_string);
    shared.emit(AgentEvent::PipelineStarted { pipeline: name });

    let mut in_pass: Option<PassReach> = None;
    let mut settled = false;
    let outcome: Result<(), PipelineError> = async {
        loop {
            if signal.is_cancelled() {
                on_outer_abort();
            }
            if shared.lock().halted.is_some() {
                break;
            }
            if let Some(reviser) = revise.as_ref().filter(|_| settled) {
                settled = false;
                // ── A boundary: the wave is over, nothing is running ──
                let (failed, view) = {
                    let mut state = shared.lock();
                    let failed = std::mem::take(&mut state.failed_now);
                    let view = PipelineRevisionView {
                        version,
                        definition: (*plan.definition).clone(),
                        wave: state.wave,
                        visits: state.visits.clone(),
                        runs: state.runs,
                        pending: state
                            .pending
                            .iter()
                            .map(|(id, acts)| PendingNode {
                                node_id: id.clone(),
                                from: acts.iter().map(|a| a.source.node_id.clone()).collect(),
                            })
                            .collect(),
                        failed: failed.clone(),
                        trace: state.trace.clone(),
                    };
                    (failed, view)
                };
                let revision = tokio::select! {
                    biased;
                    _ = signal.cancelled() => {
                        on_outer_abort();
                        break;
                    }
                    r = reviser.revise(view) => r.map_err(PipelineError::Reviser)?,
                };
                let mut guard = shared.lock();
                let state = &mut *guard;
                if state.halted.is_some() {
                    break;
                }
                let revision = revision
                    .filter(|r| r.definition.is_some() || !r.enqueue.is_empty() || r.finish);
                match revision {
                    None => {
                        if let Some(first) = failed.first() {
                            shared.fail(state, &first.node_id, first.visit, first.error.clone());
                            break;
                        }
                    }
                    Some(revision) => {
                        let reason = revision
                            .reason
                            .as_deref()
                            .map(str::trim)
                            .filter(|r| !r.is_empty())
                            .map(|r| take16(r, PipelineLimits::MAX_ROUTE_REASON_CHARS).to_string());
                        if let Some(definition) = &revision.definition {
                            plan = Arc::new(prepare_pipeline(definition)?);
                            in_pass = None;
                            version += 1;
                            let mut entry =
                                json!({"type": "revised", "version": version, "wave": state.wave});
                            if let Some(reason) = &reason {
                                entry["reason"] = json!(reason);
                            }
                            state.trace.push(entry);
                            shared.emit(AgentEvent::PipelineRevised {
                                version,
                                definition: (*plan.definition).clone(),
                                reason,
                            });
                            let gone: Vec<String> = state
                                .pending
                                .keys()
                                .filter(|id| !plan.nodes.contains_key(*id))
                                .cloned()
                                .collect();
                            for node_id in gone {
                                if let Some(acts) = state.pending.shift_remove(&node_id) {
                                    shared.drop_node(state, &node_id, acts, "removed");
                                }
                            }
                        }
                        if revision.finish {
                            let all: Vec<String> = state.pending.keys().cloned().collect();
                            for node_id in all {
                                if let Some(acts) = state.pending.shift_remove(&node_id) {
                                    shared.drop_node(state, &node_id, acts, "removed");
                                }
                            }
                        } else {
                            for item in &revision.enqueue {
                                if !plan.nodes.contains_key(&item.node_id) {
                                    continue;
                                }
                                for from_id in &item.from {
                                    let Some((record, source)) =
                                        state.last_record.get(from_id).cloned()
                                    else {
                                        continue;
                                    };
                                    state.terminals.retain(|t| *t != record);
                                    let waiting =
                                        state.pending.get(&item.node_id).is_some_and(|w| {
                                            w.iter().any(|a| a.source.node_id == *from_id)
                                        });
                                    if waiting {
                                        if state.records[record].live == 0 {
                                            state.terminals.push(record);
                                        }
                                        continue;
                                    }
                                    state.records[record].live += 1;
                                    state
                                        .pending
                                        .entry(item.node_id.clone())
                                        .or_default()
                                        .push(Activation { source, record });
                                }
                            }
                        }
                    }
                }
            }

            let starting = {
                let mut guard = shared.lock();
                let state = &mut *guard;
                if state.pending.is_empty() {
                    break;
                }
                let waiting: Vec<String> = state.pending.keys().cloned().collect();
                let mut ready: Vec<String> = waiting
                    .iter()
                    .filter(|id| !deferred(&plan, id, &waiting, &mut |a, b| plan.reaches(a, b)))
                    .cloned()
                    .collect();
                if ready.is_empty() {
                    let pass = in_pass.get_or_insert_with(|| PassReach::new(&plan));
                    ready = waiting
                        .iter()
                        .filter(|id| {
                            !deferred(&plan, id, &waiting, &mut |a, b| pass.reaches(&plan, a, b))
                        })
                        .cloned()
                        .collect();
                }
                if ready.is_empty() {
                    ready = waiting;
                }
                let cap_of = |state: &State, node_id: &str| -> Option<&'static str> {
                    if state.visits.get(node_id).copied().unwrap_or(0) >= plan.max_node_visits {
                        Some("maxNodeVisits")
                    } else if state.runs >= plan.max_runs {
                        Some("maxRuns")
                    } else {
                        None
                    }
                };
                let cause = if plan.stop_on_limit {
                    ready.iter().find_map(|id| cap_of(state, id))
                } else {
                    None
                };
                if let Some(cause) = cause {
                    let all: Vec<String> = state.pending.keys().cloned().collect();
                    for node_id in all {
                        let reason = cap_of(state, &node_id).unwrap_or(cause);
                        if let Some(acts) = state.pending.shift_remove(&node_id) {
                            shared.drop_node(state, &node_id, acts, reason);
                        }
                    }
                    break;
                }
                let mut starting = Vec::new();
                for node_id in &ready {
                    let Some(activations) = state.pending.shift_remove(node_id) else {
                        continue;
                    };
                    match cap_of(state, node_id) {
                        Some(reason) => shared.drop_node(state, node_id, activations, reason),
                        None => {
                            let started = start_visit(&shared, &plan, state, node_id, &activations);
                            starting.push(visit(&shared, &plan, started));
                        }
                    }
                }
                starting
            };
            if starting.is_empty() {
                continue;
            }
            tokio::select! {
                biased;
                _ = futures::future::join_all(starting) => {}
                _ = shared.stopper.cancelled() => {}
                _ = signal.cancelled() => on_outer_abort(),
            }
            shared.lock().wave += 1;
            settled = true;
        }
        Ok(())
    }
    .await;
    outcome?;

    let mut state = shared.lock();
    match state.halt_error.take() {
        Some(PipelineError::Aborted) => {
            shared.emit(AgentEvent::PipelineFinished {
                stopped_by: Some("aborted".into()),
                runs: state.runs,
            });
            match settings.on_abort {
                OnAbort::Reject => Err(PipelineError::Aborted),
                OnAbort::Resolve => Ok(result_of(&mut state, Some("aborted"))),
            }
        }
        Some(error) => Err(error),
        None => {
            let stopped_by = ["maxRuns", "maxNodeVisits"]
                .into_iter()
                .find(|c| state.capped.contains(c));
            shared.emit(AgentEvent::PipelineFinished {
                stopped_by: stopped_by.map(str::to_string),
                runs: state.runs,
            });
            Ok(result_of(&mut state, stopped_by))
        }
    }
}
