//! The pipeline definition (`pipeline/engine.ts`, its pure half): the JSON shape (`version: 1`),
//! its validation, the edge conditions, and the texts a node and its router read.
//!
//! The definition is plain JSON (`serde_json::Value`), exactly the TypeScript shape - a
//! definition may come from someone else, so it is read as untrusted data and validated
//! ([`validate_pipeline`]). The same rules, limits and texts as the other cores' engines.

use std::collections::{HashMap, HashSet};

use serde::Serialize;
use serde_json::{Map, Value};

use super::limits::PipelineLimits;
use super::matcher::{Matcher, PatternError, compile_matcher};
use crate::util::{len16, take16};

/// An output that activated a visit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeSource {
    pub node_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub text: String,
}

/// A route that can no longer go anywhere: where it leads has used all its visits.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ClosedRoute {
    pub label: String,
    /// The titles of the nodes it leads to.
    pub to: Vec<String>,
}

/// A node's input (`PipelineNodeInput`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PipelineNodeInput {
    /// The original input of the run.
    pub request: String,
    /// The outputs that activated this visit.
    pub from: Vec<NodeSource>,
    /// 1 for the first visit of this node.
    pub visit: u32,
    pub max_visits: Option<u32>,
    pub closed_routes: Option<Vec<ClosedRoute>>,
}

/// One problem of a definition (`PipelineIssue`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PipelineIssue {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub node_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub edge_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub edge_index: Option<usize>,
}

impl PipelineIssue {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        PipelineIssue {
            code: code.into(),
            message: message.into(),
            node_id: None,
            edge_id: None,
            edge_index: None,
        }
    }
    pub fn node(mut self, node_id: &str) -> Self {
        self.node_id = Some(node_id.into());
        self
    }
    fn edge(mut self, edge_id: &str, index: usize) -> Self {
        self.edge_id = Some(edge_id.into());
        self.edge_index = Some(index);
        self
    }
}

/// What [`validate_pipeline`] found: errors refuse the definition, warnings describe it.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct PipelineValidation {
    pub errors: Vec<PipelineIssue>,
    pub warnings: Vec<PipelineIssue>,
}

impl PipelineValidation {
    pub fn ok(&self) -> bool {
        self.errors.is_empty()
    }
}

// ── Conditions ───────────────────────────────────────────────────────────────

const CONDITION_KINDS: [&str; 5] = ["always", "contains", "matches", "route", "otherwise"];

pub(crate) fn str_of<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    v.get(key).and_then(Value::as_str)
}

/// A `matches` condition's matcher, compiled.
pub(crate) fn matcher_of(when: &Value) -> Result<Matcher, PatternError> {
    let Some(pattern) = str_of(when, "pattern") else {
        return Err(PatternError("the pattern is empty".into()));
    };
    let flags = match when.get("flags") {
        None | Some(Value::Null) => "",
        Some(Value::String(s)) => s.as_str(),
        Some(_) => return Err(PatternError("flags must be a string".into())),
    };
    compile_matcher(pattern, flags)
}

/// Does a condition hold for a node's output? `otherwise` is not decided here (false). An invalid
/// pattern is an error - validate first. `matcher`: the condition's pattern, compiled before.
pub fn test_pipeline_condition(
    when: Option<&Value>,
    text: &str,
    route: Option<&str>,
    matcher: Option<&Matcher>,
) -> Result<bool, PatternError> {
    let Some(when) = when.filter(|w| !w.is_null()) else {
        return Ok(true);
    };
    Ok(match str_of(when, "kind") {
        Some("always") => true,
        Some("contains") => {
            let text = take16(text, PipelineLimits::CONDITION_INPUT_CHARS);
            let want = when
                .get("text")
                .map(crate::util::value_text)
                .unwrap_or_default();
            if when.get("caseSensitive") == Some(&Value::Bool(true)) {
                text.contains(&want)
            } else {
                text.to_lowercase().contains(&want.to_lowercase())
            }
        }
        Some("matches") => match matcher {
            Some(m) => m.test(text),
            None => matcher_of(when)?.test(text),
        },
        Some("route") => route.is_some() && route == str_of(when, "label"),
        _ => false,
    })
}

// ── Validation ───────────────────────────────────────────────────────────────

fn is_id(v: Option<&Value>) -> bool {
    v.and_then(Value::as_str)
        .is_some_and(|s| !s.trim().is_empty())
}

pub(crate) fn edge_id_of(edge: &Value, index: usize) -> String {
    match edge.get("id") {
        Some(Value::String(id)) if !id.trim().is_empty() => id.clone(),
        _ => format!("e{index}"),
    }
}

/// A copy of a definition in which every edge has an id (`e0`, `e1`, ... for the ones that had
/// none).
pub fn normalize_pipeline(definition: &Value) -> Value {
    let mut def = definition.clone();
    if let Some(edges) = def.get_mut("edges").and_then(Value::as_array_mut) {
        for (index, edge) in edges.iter_mut().enumerate() {
            let id = edge_id_of(edge, index);
            if let Some(edge) = edge.as_object_mut() {
                edge.insert("id".into(), Value::String(id));
            }
        }
    }
    def
}

/// A whole number from 1 to `max`.
pub(crate) fn whole_in_range(v: &Value, max: u32) -> Option<u32> {
    let n = match v {
        Value::Number(n) => n.as_u64().or_else(|| {
            n.as_f64()
                .filter(|f| f.fract() == 0.0 && *f >= 0.0)
                .map(|f| f as u64)
        }),
        _ => None,
    }?;
    (n >= 1 && n <= u64::from(max)).then_some(n as u32)
}

fn js(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) => "undefined".into(),
        Some(v) => v.to_string(),
    }
}

fn present<'a>(map: &'a Map<String, Value>, key: &str) -> Option<&'a Value> {
    map.get(key).filter(|v| !v.is_null())
}

/// Check a definition. Pure: nothing is run, and a pattern is compiled but never executed.
pub fn validate_pipeline(definition: &Value) -> PipelineValidation {
    let mut errors: Vec<PipelineIssue> = Vec::new();
    let mut warnings: Vec<PipelineIssue> = Vec::new();
    macro_rules! done {
        () => {
            return PipelineValidation { errors, warnings }
        };
    }

    let Some(def) = definition.as_object() else {
        errors.push(PipelineIssue::new(
            "definition",
            "a pipeline definition must be an object",
        ));
        done!();
    };
    if def.get("version").and_then(Value::as_f64) != Some(1.0) {
        errors.push(PipelineIssue::new(
            "version",
            format!(
                "unsupported pipeline version {} (expected 1)",
                js(def.get("version"))
            ),
        ));
    }
    let nodes = def.get("nodes").and_then(Value::as_array);
    let edges = def.get("edges").and_then(Value::as_array);
    if nodes.is_none_or(|n| n.is_empty()) {
        errors.push(PipelineIssue::new(
            "nodes",
            "a pipeline needs at least one node",
        ));
    }
    if edges.is_none() {
        errors.push(PipelineIssue::new("edges", "`edges` must be an array"));
    }
    if nodes.is_some_and(|n| n.len() > PipelineLimits::MAX_NODES) {
        errors.push(PipelineIssue::new(
            "nodes",
            format!("more than {} nodes", PipelineLimits::MAX_NODES),
        ));
    }
    if edges.is_some_and(|e| e.len() > PipelineLimits::MAX_EDGES) {
        errors.push(PipelineIssue::new(
            "edges",
            format!("more than {} edges", PipelineLimits::MAX_EDGES),
        ));
    }

    let mut ids: Vec<String> = Vec::new();
    let mut routes_of: HashMap<String, Vec<String>> = HashMap::new();
    for (index, node) in nodes.into_iter().flatten().enumerate() {
        let Some(node) = node.as_object().filter(|n| is_id(n.get("id"))) else {
            errors.push(PipelineIssue::new(
                "node.id",
                format!("node #{} has no id", index + 1),
            ));
            continue;
        };
        let node_id = node["id"].as_str().unwrap_or_default().to_string();
        if ids.contains(&node_id) {
            errors.push(
                PipelineIssue::new("node.duplicate", format!("duplicate node id \"{node_id}\""))
                    .node(&node_id),
            );
            continue;
        }
        ids.push(node_id.clone());
        if let Some(join) = present(node, "join")
            && join != "all"
            && join != "any"
        {
            errors.push(
                PipelineIssue::new(
                    "node.join",
                    format!("node \"{node_id}\": join must be \"all\" or \"any\""),
                )
                .node(&node_id),
            );
        }
        let mut labels: Vec<String> = Vec::new();
        if let Some(routes) = present(node, "routes") {
            match routes
                .as_array()
                .filter(|r| r.len() <= PipelineLimits::MAX_ROUTES)
            {
                None => errors.push(
                    PipelineIssue::new(
                        "node.routes",
                        format!(
                            "node \"{node_id}\": routes must be a list of at most {}",
                            PipelineLimits::MAX_ROUTES
                        ),
                    )
                    .node(&node_id),
                ),
                Some(routes) => {
                    for route in routes {
                        let label = route.get("label");
                        if !route.is_object() || !is_id(label) {
                            errors.push(
                                PipelineIssue::new(
                                    "node.routes",
                                    format!("node \"{node_id}\": a route has no label"),
                                )
                                .node(&node_id),
                            );
                            continue;
                        }
                        let label = label.and_then(Value::as_str).unwrap_or_default();
                        if labels.iter().any(|l| l == label) {
                            errors.push(
                                PipelineIssue::new(
                                    "node.routes",
                                    format!("node \"{node_id}\": duplicate route \"{label}\""),
                                )
                                .node(&node_id),
                            );
                        } else {
                            labels.push(label.to_string());
                        }
                    }
                }
            }
        }
        routes_of.insert(node_id, labels);
    }

    let entry = def.get("entry");
    let entry_id = entry.and_then(Value::as_str).filter(|_| is_id(entry));
    match entry_id {
        None => errors.push(PipelineIssue::new(
            "entry",
            "the pipeline has no entry node",
        )),
        Some(entry) if !ids.iter().any(|id| id == entry) => errors.push(PipelineIssue::new(
            "entry",
            format!("the entry node \"{entry}\" does not exist"),
        )),
        _ => {}
    }

    let mut out: HashMap<String, Vec<String>> = HashMap::new();
    let mut edge_ids: HashSet<String> = HashSet::new();
    let mut otherwise: HashSet<String> = HashSet::new();
    let mut routed: HashSet<String> = HashSet::new();
    for (index, edge_value) in edges.into_iter().flatten().enumerate() {
        let edge_id = edge_id_of(edge_value, index);
        let label = format!("edge \"{edge_id}\"");
        let issue =
            |code: &str, message: String| PipelineIssue::new(code, message).edge(&edge_id, index);
        let Some(edge) = edge_value.as_object() else {
            errors.push(issue("edge", format!("{label} is not an object")));
            continue;
        };
        if present(edge, "id").is_some() && !is_id(edge.get("id")) {
            errors.push(issue("edge.id", format!("{label} has an empty id")));
        }
        if edge_ids.contains(&edge_id) {
            errors.push(issue(
                "edge.duplicate",
                format!("duplicate edge id \"{edge_id}\""),
            ));
        }
        edge_ids.insert(edge_id.clone());
        let (from, to) = (edge.get("from"), edge.get("to"));
        let from = from
            .and_then(Value::as_str)
            .filter(|s| is_id(from) && ids.iter().any(|id| id == s));
        let to = to
            .and_then(Value::as_str)
            .filter(|s| is_id(to) && ids.iter().any(|id| id == s));
        if from.is_none() {
            errors.push(issue(
                "edge.from",
                format!("{label} starts at an unknown node {}", js(edge.get("from"))),
            ));
        }
        if to.is_none() {
            errors.push(issue(
                "edge.to",
                format!("{label} leads to an unknown node {}", js(edge.get("to"))),
            ));
        }
        if let (Some(from), Some(to)) = (from, to) {
            out.entry(from.to_string())
                .or_default()
                .push(to.to_string());
        }

        let Some(when) = present(edge, "when") else {
            continue;
        };
        let kind = str_of(when, "kind").filter(|k| when.is_object() && CONDITION_KINDS.contains(k));
        let Some(kind) = kind else {
            errors.push(issue(
                "edge.when",
                format!("{label} has an unknown condition"),
            ));
            continue;
        };
        match kind {
            "contains" => {
                if str_of(when, "text").is_none_or(str::is_empty) {
                    errors.push(issue(
                        "edge.when",
                        format!("{label}: \"contains\" needs a text"),
                    ));
                }
            }
            "matches" => {
                if let Err(err) = matcher_of(when) {
                    errors.push(issue("edge.pattern", format!("{label}: {err}")));
                }
            }
            "route" => {
                if let Some(from) = from {
                    routed.insert(from.to_string());
                }
                let route = str_of(when, "label").filter(|_| is_id(when.get("label")));
                match (route, from) {
                    (None, _) => errors.push(issue(
                        "edge.route",
                        format!("{label}: \"route\" needs a label"),
                    )),
                    (Some(route), Some(from))
                        if !routes_of
                            .get(from)
                            .is_some_and(|l| l.iter().any(|x| x == route)) =>
                    {
                        errors.push(
                            issue(
                                "edge.route",
                                format!("{label}: node \"{from}\" has no route \"{route}\""),
                            )
                            .node(from),
                        )
                    }
                    _ => {}
                }
            }
            "otherwise" => {
                if let Some(from) = from {
                    if otherwise.contains(from) {
                        errors.push(
                            issue(
                                "edge.otherwise",
                                format!("node \"{from}\" has more than one \"otherwise\" edge"),
                            )
                            .node(from),
                        );
                    }
                    otherwise.insert(from.to_string());
                }
            }
            _ => {}
        }
    }

    if let Some(limits) = present(def, "limits") {
        match limits.as_object() {
            None => errors.push(PipelineIssue::new("limits", "`limits` must be an object")),
            Some(limits) => {
                if present(limits, "maxNodeVisits").is_some_and(|v| {
                    whole_in_range(v, PipelineLimits::MAX_NODE_VISITS_CEILING).is_none()
                }) {
                    errors.push(PipelineIssue::new(
                        "limits",
                        format!(
                            "limits.maxNodeVisits must be a whole number from 1 to {}",
                            PipelineLimits::MAX_NODE_VISITS_CEILING
                        ),
                    ));
                }
                if present(limits, "maxRuns")
                    .is_some_and(|v| whole_in_range(v, PipelineLimits::MAX_RUNS_CEILING).is_none())
                {
                    errors.push(PipelineIssue::new(
                        "limits",
                        format!(
                            "limits.maxRuns must be a whole number from 1 to {}",
                            PipelineLimits::MAX_RUNS_CEILING
                        ),
                    ));
                }
                if present(limits, "onLimit").is_some_and(|v| v != "continue" && v != "stop") {
                    errors.push(PipelineIssue::new(
                        "limits",
                        "limits.onLimit must be \"continue\" or \"stop\"",
                    ));
                }
            }
        }
    }

    // Warnings describe a graph that is at least well-formed.
    let Some(entry) = entry_id.filter(|_| errors.is_empty()) else {
        done!();
    };

    let mut reached: HashSet<&str> = HashSet::from([entry]);
    let mut queue = vec![entry];
    while let Some(at) = queue.pop() {
        for to in out.get(at).into_iter().flatten() {
            if reached.insert(to) {
                queue.push(to);
            }
        }
    }
    for node_id in &ids {
        if !reached.contains(node_id.as_str()) {
            warnings.push(
                PipelineIssue::new(
                    "unreachable",
                    format!("node \"{node_id}\" cannot be reached from the entry node"),
                )
                .node(node_id),
            );
        }
        if routes_of.get(node_id).is_some_and(|l| !l.is_empty()) && !routed.contains(node_id) {
            warnings.push(
                PipelineIssue::new(
                    "routes.unused",
                    format!("node \"{node_id}\" has routes but no edge with a \"route\" condition"),
                )
                .node(node_id),
            );
        }
    }

    // A cycle is allowed (the caps bound it); say so once, naming one.
    fn find_cycle(
        node_id: &str,
        out: &HashMap<String, Vec<String>>,
        state: &mut HashMap<String, bool>,
        path: &mut Vec<String>,
    ) -> Option<Vec<String>> {
        state.insert(node_id.to_string(), true);
        path.push(node_id.to_string());
        for to in out.get(node_id).into_iter().flatten() {
            match state.get(to) {
                Some(true) => {
                    let at = path.iter().position(|p| p == to).unwrap_or(0);
                    let mut cycle = path[at..].to_vec();
                    cycle.push(to.clone());
                    return Some(cycle);
                }
                None => {
                    if let Some(found) = find_cycle(to, out, state, path) {
                        return Some(found);
                    }
                }
                Some(false) => {}
            }
        }
        path.pop();
        state.insert(node_id.to_string(), false);
        None
    }
    if let Some(cycle) = find_cycle(entry, &out, &mut HashMap::new(), &mut Vec::new()) {
        warnings.push(
            PipelineIssue::new(
                "cycle",
                format!(
                    "the pipeline has a loop ({}); limits.maxNodeVisits and limits.maxRuns bound it",
                    cycle.join(" → ")
                ),
            )
            .node(&cycle[0]),
        );
    }
    done!();
}

// ── What a node is told, and how it picks a route ────────────────────────────

pub(crate) fn title_of(node_id: &str, name: Option<&str>) -> String {
    match name {
        Some(name) if !name.is_empty() => name.to_string(),
        _ => node_id.to_string(),
    }
}

/// The node's input as the plain text its agent reads (`renderPipelineNodeInput`).
pub fn render_pipeline_node_input(input: &PipelineNodeInput) -> String {
    let limits = render_pipeline_visit_limits(
        input.visit,
        input.max_visits,
        input.closed_routes.as_deref(),
    );
    if input.from.is_empty() && input.visit <= 1 && limits.is_empty() {
        return input.request.clone();
    }
    let mut parts = vec![format!("Request:\n{}", input.request)];
    for source in &input.from {
        parts.push(format!(
            "Output of \"{}\":\n{}",
            title_of(&source.node_id, source.name.as_deref()),
            source.text
        ));
    }
    if !limits.is_empty() {
        parts.push(limits);
    }
    parts.join("\n\n")
}

/// Where a visit stands against the run's limits, in words (`renderPipelineVisitLimits`).
pub fn render_pipeline_visit_limits(
    visit: u32,
    max_visits: Option<u32>,
    closed_routes: Option<&[ClosedRoute]>,
) -> String {
    let mut lines = Vec::new();
    if visit > 1 {
        lines.push(match max_visits {
            None => format!("(This is visit {visit} of this step.)"),
            Some(max) if visit >= max => format!(
                "(This is visit {visit} of this step, of at most {max}: its LAST visit in this run.)"
            ),
            Some(max) => format!("(This is visit {visit} of this step, of at most {max}.)"),
        });
    }
    let closed = closed_routes.unwrap_or_default();
    if !closed.is_empty() {
        let list: Vec<String> = closed
            .iter()
            .map(|r| {
                if r.to.is_empty() {
                    format!("\"{}\"", r.label)
                } else {
                    format!("\"{}\" (to {})", r.label, r.to.join(", "))
                }
            })
            .collect();
        lines.push(format!(
            "(Closed routes - where they lead has used all its visits, so taking one stops that way at the limit and the steps after it do not run: {}.)",
            list.join("; ")
        ));
    }
    lines.join("\n")
}

pub const PIPELINE_CHECK_MAX_PROBLEMS: usize = 20;
pub const PIPELINE_CHECK_MAX_PROBLEM_CHARS: usize = 500;

fn one_line(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The problems a `check_node` returned, made safe to put in a prompt.
pub fn normalize_pipeline_problems(problems: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    for p in problems {
        let line = one_line(p);
        let line = take16(&line, PIPELINE_CHECK_MAX_PROBLEM_CHARS);
        if !line.is_empty() {
            out.push(line.to_string());
        }
        if out.len() >= PIPELINE_CHECK_MAX_PROBLEMS {
            break;
        }
    }
    out
}

fn bullets(problems: &[String]) -> String {
    problems
        .iter()
        .map(|p| format!("- {p}"))
        .collect::<Vec<_>>()
        .join("\n")
}

pub fn render_pipeline_check_request(request: &str, problems: &[String]) -> String {
    format!(
        "{request}\n\nYour previous answer to this step was CHECKED, and the work is not done - whatever that answer said:\n{}\nDo exactly this work now with your tools (a long file in several smaller writes), check that it is really there, then answer again.",
        bullets(problems)
    )
}

pub fn with_pipeline_check_note(text: &str, problems: &[String]) -> String {
    if problems.is_empty() {
        return text.to_string();
    }
    format!(
        "{text}\n\n[Checked after this step - NOT done, whatever is said above:\n{}]",
        bullets(problems)
    )
}

const ROUTER_HEAD_CHARS: usize = 2000;
const ROUTER_TAIL_CHARS: usize = 6000;

/// The last `n` UTF-16 code units of `s`, never splitting a character.
fn tail16(s: &str, n: usize) -> &str {
    let mut units = 0;
    for (i, c) in s.char_indices().rev() {
        units += c.len_utf16();
        if units > n {
            return &s[i + c.len_utf8()..];
        }
    }
    s
}

pub(crate) fn labels_of(node: &Value) -> Vec<String> {
    node.get("routes")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|r| str_of(r, "label").map(str::to_string))
        .collect()
}

/// The prompt of the small call that picks a route (`renderPipelineRoutePrompt`).
pub fn render_pipeline_route_prompt(
    node: &Value,
    text: &str,
    input: Option<&PipelineNodeInput>,
) -> String {
    let routes: Vec<String> = node
        .get("routes")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|r| r.is_object())
        .map(|r| {
            let label = r
                .get("label")
                .map(crate::util::value_text)
                .unwrap_or_default();
            match str_of(r, "description").filter(|d| !d.is_empty()) {
                Some(description) => format!("- {label}: {description}"),
                None => format!("- {label}"),
            }
        })
        .collect();
    let answer = if len16(text) > ROUTER_HEAD_CHARS + ROUTER_TAIL_CHARS {
        format!(
            "{}\n[...]\n{}",
            take16(text, ROUTER_HEAD_CHARS),
            tail16(text, ROUTER_TAIL_CHARS)
        )
    } else {
        text.to_string()
    };
    let id = node
        .get("id")
        .map(crate::util::value_text)
        .unwrap_or_default();
    let mut parts = vec![format!("Step: {}", title_of(&id, str_of(node, "name")))];
    if let Some(instructions) = str_of(node, "instructions").filter(|s| !s.is_empty()) {
        parts.push(format!("Its role:\n{instructions}"));
    }
    parts.push(format!("Routes:\n{}", routes.join("\n")));
    if let Some(input) = input {
        parts.push(render_pipeline_visit_limits(
            input.visit,
            input.max_visits,
            input.closed_routes.as_deref(),
        ));
    }
    parts.push(format!("The step's answer:\n{answer}"));
    parts.push("Which route? Answer with one label from the list.".into());
    parts.retain(|s| !s.is_empty());
    parts.join("\n\n")
}

/// The label a router's answer names, or `None` (`matchPipelineRoute`).
pub fn match_pipeline_route(node: &Value, answer: &Value) -> Option<String> {
    let mut value = answer.clone();
    if let Value::String(s) = &value {
        let text = s.trim();
        value = if text.starts_with('{') {
            serde_json::from_str(text).unwrap_or_else(|_| Value::String(text.to_string()))
        } else {
            Value::String(text.to_string())
        };
    }
    if value.is_object() {
        value = value.get("route").cloned().unwrap_or(Value::Null);
    }
    let wanted = value
        .as_str()?
        .trim()
        .trim_start_matches(['"', '\'', '`'])
        .trim_end_matches(['"', '\'', '`', '.'])
        .to_lowercase();
    labels_of(node)
        .into_iter()
        .find(|label| label.to_lowercase() == wanted)
}

/// The reason a router's structured answer gives for its route (`pipelineRouteReason`).
pub fn pipeline_route_reason(answer: &Value) -> Option<String> {
    let parsed;
    let value = match answer {
        Value::String(s) => {
            let text = s.trim();
            if !text.starts_with('{') {
                return None;
            }
            parsed = serde_json::from_str::<Value>(text).ok()?;
            &parsed
        }
        other => other,
    };
    let reason = one_line(str_of(value, "reason")?);
    if reason.is_empty() {
        return None;
    }
    Some(take16(&reason, PipelineLimits::MAX_ROUTE_REASON_CHARS).to_string())
}
