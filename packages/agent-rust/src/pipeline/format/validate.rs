//! The validator of a pipeline document (the ui package's `pipeline-format/validate.ts`): every
//! problem at once, each with a JSON Pointer, a stable code and a sentence a person can act on.
//! It checks the FORMAT (shapes, names, bounds, unknown properties), the graph's references (the
//! entry, the edges' ends, route conditions against the source's routes, unique ids) and that no
//! string holds a secret value. The engine's own rules are `validate_pipeline`, run on
//! `document_to_definition(&document)`.
//!
//! Untrusted input: every value is checked for its type before it is read, lengths (UTF-16 code
//! units, as `String.length`) and counts are bounded, nothing is evaluated.

use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

use regex::Regex;
use serde::Serialize;
use serde_json::{Map, Value};

use super::PipelineDocument;
use super::agent_settings::{node_agent_settings_problems, whole_number};
use super::secrets::{SECRET_NAME, SECRET_NAME_PATTERN, is_secret_key, secret_kind_of};
use crate::util::len16;

/// What `format` says: this JSON is a pipeline definition document.
pub const PIPELINE_FORMAT: &str = "agent-pipeline";

/// The schema version this module reads and writes. A newer one is refused, never guessed at.
pub const PIPELINE_SCHEMA_VERSION: u32 = 1;

/// The bounds of a document (`PIPELINE_FORMAT_LIMITS`; the engine's own where it has one).
pub struct PipelineFormatLimits {
    pub max_nodes: usize,
    pub max_edges: usize,
    pub max_routes: usize,
    pub max_names_per_list: usize,
    pub max_secrets_per_node: usize,
    pub max_node_visits: u32,
    pub max_runs: u32,
    pub title_chars: usize,
    pub description_chars: usize,
    pub instructions_chars: usize,
    pub route_label_chars: usize,
    pub condition_text_chars: usize,
    pub settings_chars: usize,
    pub settings_depth: usize,
}

pub const PIPELINE_FORMAT_LIMITS: PipelineFormatLimits = PipelineFormatLimits {
    max_nodes: 200,
    max_edges: 1000,
    max_routes: 20,
    max_names_per_list: 100,
    max_secrets_per_node: 50,
    max_node_visits: 100,
    max_runs: 1000,
    title_chars: 200,
    description_chars: 2000,
    instructions_chars: 20_000,
    route_label_chars: 100,
    condition_text_chars: 500,
    settings_chars: 20_000,
    settings_depth: 8,
};

/// At most this many issues are collected: a broken document can produce thousands.
pub const PIPELINE_FORMAT_MAX_ISSUES: usize = 500;

pub const PIPELINE_NAME_PATTERN: &str = "^[a-z][a-z0-9_-]{0,63}$";
pub const PIPELINE_NODE_ID_PATTERN: &str = "^[A-Za-z0-9_-]{1,64}$";
pub const PIPELINE_EDGE_ID_PATTERN: &str = "^[A-Za-z0-9_.-]{1,64}$";
pub const PIPELINE_TOOL_NAME_PATTERN: &str = "^[A-Za-z0-9_.-]{1,128}$";
pub const PIPELINE_SERVER_NAME_PATTERN: &str = "^[A-Za-z0-9_-]{1,64}$";
pub const PIPELINE_MODEL_PATTERN: &str = "^[A-Za-z0-9._:/@-]{1,200}$";

fn re(p: &str) -> Regex {
    Regex::new(p).expect("a format pattern compiles")
}

static NAME: LazyLock<Regex> = LazyLock::new(|| re(PIPELINE_NAME_PATTERN));
static NODE_ID: LazyLock<Regex> = LazyLock::new(|| re(PIPELINE_NODE_ID_PATTERN));
static EDGE_ID: LazyLock<Regex> = LazyLock::new(|| re(PIPELINE_EDGE_ID_PATTERN));
static TOOL_NAME: LazyLock<Regex> = LazyLock::new(|| re(PIPELINE_TOOL_NAME_PATTERN));
static SERVER_NAME: LazyLock<Regex> = LazyLock::new(|| re(PIPELINE_SERVER_NAME_PATTERN));
static MODEL: LazyLock<Regex> = LazyLock::new(|| re(PIPELINE_MODEL_PATTERN));
static FLAGS: LazyLock<Regex> = LazyLock::new(|| re("^[imsu]{0,4}$"));

/// The stable code of an issue (`PipelineFormatIssueCode`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PipelineFormatIssueCode {
    NotAnObject,
    Format,
    SchemaVersion,
    Required,
    Type,
    UnknownProperty,
    Pattern,
    TooLong,
    TooMany,
    Range,
    Enum,
    Duplicate,
    UnknownNode,
    UnknownRoute,
    SecretValue,
    UnresolvedReference,
}

impl PipelineFormatIssueCode {
    /// The code as the TypeScript says it: `not_an_object`, `secret_value`, ...
    pub fn as_str(self) -> &'static str {
        use PipelineFormatIssueCode::*;
        match self {
            NotAnObject => "not_an_object",
            Format => "format",
            SchemaVersion => "schema_version",
            Required => "required",
            Type => "type",
            UnknownProperty => "unknown_property",
            Pattern => "pattern",
            TooLong => "too_long",
            TooMany => "too_many",
            Range => "range",
            Enum => "enum",
            Duplicate => "duplicate",
            UnknownNode => "unknown_node",
            UnknownRoute => "unknown_route",
            SecretValue => "secret_value",
            UnresolvedReference => "unresolved_reference",
        }
    }
}

/// One problem of a document: where (a JSON Pointer, `""` for the document itself), what (a
/// stable code) and why (a sentence) - `PipelineFormatIssue`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PipelineFormatIssue {
    pub path: String,
    pub code: PipelineFormatIssueCode,
    pub message: String,
}

use PipelineFormatIssueCode as C;

/// JSON Pointer escaping (RFC 6901).
pub(crate) fn seg(key: &str) -> String {
    format!("/{}", key.replace('~', "~0").replace('/', "~1"))
}

fn kind_of_value(v: Option<&Value>) -> &'static str {
    match v {
        None => "a undefined",
        Some(Value::Null) => "null",
        Some(Value::Array(_)) => "an array",
        Some(Value::String(_)) => "a string",
        Some(Value::Number(_)) => "a number",
        Some(Value::Bool(_)) => "a boolean",
        Some(Value::Object(_)) => "a object",
    }
}

/// `{ "$secret": "NAME" }` - a reference to a secret of the executor's store (`isSecretRef`).
pub fn is_secret_ref(v: &Value) -> bool {
    v.as_object()
        .is_some_and(|o| o.len() == 1 && o.get("$secret").is_some_and(Value::is_string))
}

#[derive(Default)]
struct StringRule<'a> {
    max: Option<usize>,
    min: usize,
    pattern: Option<(&'a Regex, &'a str)>,
}

#[derive(Default)]
struct Collector {
    issues: Vec<PipelineFormatIssue>,
}

impl Collector {
    fn add(&mut self, path: &str, code: C, message: impl Into<String>) {
        if self.issues.len() < PIPELINE_FORMAT_MAX_ISSUES {
            self.issues.push(PipelineFormatIssue {
                path: path.to_string(),
                code,
                message: message.into(),
            });
        }
    }

    // A string, present: its type, length and (optionally) pattern, and no secret in it.
    fn string<'v>(&mut self, path: &str, v: Option<&'v Value>, o: StringRule) -> Option<&'v str> {
        let Some(s) = v.and_then(Value::as_str) else {
            self.add(
                path,
                C::Type,
                format!("must be a string, not {}", kind_of_value(v)),
            );
            return None;
        };
        let n = len16(s);
        if n < o.min {
            self.add(path, C::Required, "must not be empty");
            return None;
        }
        if let Some(max) = o.max
            && n > max
        {
            self.add(
                path,
                C::TooLong,
                format!("must be at most {max} characters (it has {n})"),
            );
            return None;
        }
        if let Some((re, text)) = o.pattern
            && !re.is_match(s)
        {
            self.add(path, C::Pattern, format!("must match {text}"));
            return None;
        }
        self.secret(path, s);
        Some(s)
    }

    fn secret(&mut self, path: &str, v: &str) {
        if let Some(kind) = secret_kind_of(v) {
            self.add(
                path,
                C::SecretValue,
                format!(
                    "looks like it holds {}: never put a secret value in a definition - store it in the executor and reference it by name (a node’s \"secrets\", or {{ \"$secret\": \"NAME\" }} in its settings)",
                    kind.words()
                ),
            );
        }
    }

    fn known(&mut self, path: &str, v: &Map<String, Value>, allowed: &[&str]) {
        for key in v.keys() {
            if !allowed.contains(&key.as_str()) {
                self.add(
                    &format!("{path}{}", seg(key)),
                    C::UnknownProperty,
                    format!("\"{key}\" is not a property here"),
                );
            }
        }
    }

    fn int(&mut self, path: &str, v: &Value, min: u32, max: u32) {
        match whole_number(v) {
            None => self.add(
                path,
                C::Type,
                format!("must be an integer, not {}", kind_of_value(Some(v))),
            ),
            Some(n) if n < min as f64 || n > max as f64 => {
                self.add(path, C::Range, format!("must be between {min} and {max}"))
            }
            Some(_) => {}
        }
    }

    fn names(&mut self, path: &str, v: &Value, max: usize, pattern: (&Regex, &str), what: &str) {
        let Some(list) = v.as_array() else {
            self.add(
                path,
                C::Type,
                format!("must be an array of {what}, not {}", kind_of_value(Some(v))),
            );
            return;
        };
        if list.len() > max {
            self.add(path, C::TooMany, format!("at most {max} {what}"));
            return;
        }
        let mut seen = HashSet::new();
        for (i, name) in list.iter().enumerate() {
            let p = format!("{path}{}", seg(&i.to_string()));
            let rule = StringRule {
                pattern: Some(pattern),
                ..Default::default()
            };
            if let Some(name) = self.string(&p, Some(name), rule) {
                if seen.contains(name) {
                    self.add(&p, C::Duplicate, format!("\"{name}\" is listed twice"));
                }
                seen.insert(name.to_string());
            }
        }
    }
}

const ROOT_KEYS: [&str; 10] = [
    "$schema",
    "format",
    "schemaVersion",
    "name",
    "title",
    "description",
    "entry",
    "limits",
    "nodes",
    "edges",
];
const NODE_KEYS: [&str; 12] = [
    "id",
    "name",
    "instructions",
    "model",
    "tools",
    "mcpServers",
    "skills",
    "secrets",
    "routes",
    "join",
    "settings",
    "position",
];
const EDGE_KEYS: [&str; 4] = ["id", "from", "to", "when"];

/// `String(regex)` in JavaScript: how a pattern is named in a message.
fn slashed(p: &str) -> String {
    format!("/{p}/")
}

fn check_settings(c: &mut Collector, path: &str, v: &Value) {
    let Some(o) = v.as_object() else {
        c.add(
            path,
            C::Type,
            format!("must be an object, not {}", kind_of_value(Some(v))),
        );
        return;
    };
    let size = serde_json::to_string(v).map(|s| len16(&s)).unwrap_or(0);
    let l = &PIPELINE_FORMAT_LIMITS;
    if size > l.settings_chars {
        c.add(
            path,
            C::TooLong,
            format!("must be at most {} characters of JSON", l.settings_chars),
        );
        return;
    }
    fn walk(c: &mut Collector, p: &str, value: &Value, depth: usize, key: Option<&str>) {
        let max_depth = PIPELINE_FORMAT_LIMITS.settings_depth;
        if depth > max_depth {
            c.add(
                p,
                C::TooMany,
                format!("nested deeper than {max_depth} levels"),
            );
            return;
        }
        if is_secret_ref(value) {
            let name = value["$secret"].as_str().unwrap_or_default();
            if !SECRET_NAME.is_match(name) {
                c.add(
                    &format!("{p}/$secret"),
                    C::Pattern,
                    format!(
                        "a secret's name must match {}",
                        slashed(SECRET_NAME_PATTERN)
                    ),
                );
            }
            return;
        }
        match value {
            Value::Object(o) if o.contains_key("$secret") => {
                c.add(
                    p,
                    C::Type,
                    "a secret reference is exactly { \"$secret\": \"NAME\" }",
                );
            }
            Value::String(s) => {
                if let Some(key) = key
                    && is_secret_key(key)
                    && !s.is_empty()
                {
                    c.add(
                        p,
                        C::SecretValue,
                        format!(
                            "\"{key}\" names a secret: give {{ \"$secret\": \"NAME\" }} here, never the value"
                        ),
                    );
                    return;
                }
                c.secret(p, s);
            }
            Value::Array(list) => {
                for (i, x) in list.iter().enumerate() {
                    walk(c, &format!("{p}{}", seg(&i.to_string())), x, depth + 1, key);
                }
            }
            Value::Object(o) => {
                for (k, x) in o {
                    let at = format!("{p}{}", seg(k));
                    c.secret(&at, k);
                    walk(c, &at, x, depth + 1, Some(k));
                }
            }
            // JSON numbers are finite; booleans and null are fine.
            _ => {}
        }
    }
    for (k, x) in o {
        let at = format!("{path}{}", seg(k));
        c.secret(&at, k);
        walk(c, &at, x, 1, Some(k));
    }
    // `agent`: the node's agent settings, a shape of their own.
    for (key, message) in node_agent_settings_problems(o.get("agent")) {
        let code = if key.is_empty() {
            C::Type
        } else if message.starts_with("is not") {
            C::UnknownProperty
        } else if key == "thinking" {
            C::Enum
        } else if key == "planning" || key == "synthesize" {
            C::Type
        } else {
            C::Range
        };
        let at = if key.is_empty() {
            format!("{path}/agent")
        } else {
            format!("{path}/agent{}", seg(&key))
        };
        c.add(&at, code, message);
    }
}

fn check_condition(
    c: &mut Collector,
    path: &str,
    v: &Value,
    routes_of_source: Option<&HashSet<String>>,
    route_order: Option<&Vec<String>>,
) {
    let Some(o) = v.as_object() else {
        c.add(
            path,
            C::Type,
            format!("must be an object, not {}", kind_of_value(Some(v))),
        );
        return;
    };
    let l = &PIPELINE_FORMAT_LIMITS;
    match o.get("kind").and_then(Value::as_str) {
        Some("always") | Some("otherwise") => c.known(path, o, &["kind"]),
        Some("contains") => {
            c.known(path, o, &["kind", "text", "caseSensitive"]);
            c.string(
                &format!("{path}/text"),
                o.get("text"),
                StringRule {
                    min: 1,
                    max: Some(l.condition_text_chars),
                    ..Default::default()
                },
            );
            if o.get("caseSensitive").is_some_and(|b| !b.is_boolean()) {
                c.add(
                    &format!("{path}/caseSensitive"),
                    C::Type,
                    "must be true or false",
                );
            }
        }
        Some("matches") => {
            c.known(path, o, &["kind", "pattern", "flags"]);
            c.string(
                &format!("{path}/pattern"),
                o.get("pattern"),
                StringRule {
                    min: 1,
                    max: Some(l.condition_text_chars),
                    ..Default::default()
                },
            );
            if o.contains_key("flags") {
                let at = format!("{path}/flags");
                let rule = StringRule {
                    max: Some(4),
                    pattern: Some((&FLAGS, "up to one each of i, m, s, u")),
                    ..Default::default()
                };
                if let Some(flags) = c.string(&at, o.get("flags"), rule) {
                    let unique: HashSet<char> = flags.chars().collect();
                    if unique.len() != flags.chars().count() {
                        c.add(&at, C::Pattern, "must match up to one each of i, m, s, u");
                    }
                }
            }
        }
        Some("route") => {
            c.known(path, o, &["kind", "label"]);
            let at = format!("{path}/label");
            let rule = StringRule {
                min: 1,
                max: Some(l.route_label_chars),
                ..Default::default()
            };
            if let Some(label) = c.string(&at, o.get("label"), rule)
                && let Some(routes) = routes_of_source
                && !routes.contains(label)
            {
                let list = route_order
                    .map(|r| r.join(", "))
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "none".into());
                c.add(
                    &at,
                    C::UnknownRoute,
                    format!("the source node has no route \"{label}\" (its routes: {list})"),
                );
            }
        }
        _ => c.add(
            &format!("{path}/kind"),
            C::Enum,
            "must be one of always, contains, matches, route, otherwise",
        ),
    }
}

/// Check a pipeline document (`validatePipelineDocument`): the document, typed, or every issue
/// found (at most [`PIPELINE_FORMAT_MAX_ISSUES`]), in document order.
pub fn validate_pipeline_document(
    input: &Value,
) -> Result<PipelineDocument, Vec<PipelineFormatIssue>> {
    let mut c = Collector::default();
    let l = &PIPELINE_FORMAT_LIMITS;
    let Some(d) = input.as_object() else {
        c.add(
            "",
            C::NotAnObject,
            format!(
                "a pipeline document is a JSON object, not {}",
                kind_of_value(Some(input))
            ),
        );
        return Err(c.issues);
    };
    if d.get("format").and_then(Value::as_str) != Some(PIPELINE_FORMAT) {
        c.add(
            "/format",
            C::Format,
            format!("must be \"{PIPELINE_FORMAT}\""),
        );
    }
    let version = d.get("schemaVersion");
    if version.and_then(Value::as_f64) != Some(PIPELINE_SCHEMA_VERSION as f64) {
        let newer = version
            .and_then(Value::as_f64)
            .filter(|v| *v > PIPELINE_SCHEMA_VERSION as f64);
        c.add(
            "/schemaVersion",
            C::SchemaVersion,
            match newer {
                Some(_) => format!(
                    "schema version {} is newer than this reader knows ({PIPELINE_SCHEMA_VERSION}): update the editor or the executor",
                    js_number(version.unwrap())
                ),
                None => format!("must be {PIPELINE_SCHEMA_VERSION}"),
            },
        );
    }
    // Wrong format or version: the rest is not this format; say only that.
    if !c.issues.is_empty() {
        return Err(c.issues);
    }
    c.known("", d, &ROOT_KEYS);
    if d.contains_key("$schema") {
        c.string(
            "/$schema",
            d.get("$schema"),
            StringRule {
                max: Some(500),
                ..Default::default()
            },
        );
    }
    if !d.contains_key("name") {
        c.add("/name", C::Required, "a pipeline needs a name");
    } else {
        c.string(
            "/name",
            d.get("name"),
            StringRule {
                pattern: Some((
                    &NAME,
                    "lowercase letters, digits, \"_\" and \"-\", starting with a letter (at most 64)",
                )),
                ..Default::default()
            },
        );
    }
    if d.contains_key("title") {
        c.string(
            "/title",
            d.get("title"),
            StringRule {
                max: Some(l.title_chars),
                ..Default::default()
            },
        );
    }
    if d.contains_key("description") {
        c.string(
            "/description",
            d.get("description"),
            StringRule {
                max: Some(l.description_chars),
                ..Default::default()
            },
        );
    }
    if let Some(limits) = d.get("limits") {
        match limits.as_object() {
            None => c.add("/limits", C::Type, "must be an object"),
            Some(lim) => {
                c.known("/limits", lim, &["maxNodeVisits", "maxRuns", "onLimit"]);
                if let Some(v) = lim.get("maxNodeVisits") {
                    c.int("/limits/maxNodeVisits", v, 1, l.max_node_visits);
                }
                if let Some(v) = lim.get("maxRuns") {
                    c.int("/limits/maxRuns", v, 1, l.max_runs);
                }
                if let Some(v) = lim.get("onLimit")
                    && v.as_str() != Some("continue")
                    && v.as_str() != Some("stop")
                {
                    c.add(
                        "/limits/onLimit",
                        C::Enum,
                        "must be \"continue\" or \"stop\"",
                    );
                }
            }
        }
    }

    // Nodes.
    let mut routes: HashMap<String, (HashSet<String>, Vec<String>)> = HashMap::new();
    let mut node_ids: HashSet<String> = HashSet::new();
    let nodes = d.get("nodes");
    match nodes.and_then(Value::as_array) {
        None => c.add(
            "/nodes",
            if nodes.is_none() {
                C::Required
            } else {
                C::Type
            },
            "must be an array of nodes",
        ),
        Some(list) if list.is_empty() => {
            c.add("/nodes", C::Required, "a pipeline needs at least one node")
        }
        Some(list) if list.len() > l.max_nodes => c.add(
            "/nodes",
            C::TooMany,
            format!("at most {} nodes", l.max_nodes),
        ),
        Some(list) => {
            for (i, n) in list.iter().enumerate() {
                check_node(&mut c, i, n, &mut node_ids, &mut routes);
            }
        }
    }

    match d.get("entry") {
        None => c.add("/entry", C::Required, "a pipeline needs an entry node"),
        Some(entry) => {
            let rule = StringRule {
                min: 1,
                max: Some(64),
                ..Default::default()
            };
            if let Some(entry) = c.string("/entry", Some(entry), rule)
                && nodes.is_some_and(Value::is_array)
                && !node_ids.is_empty()
                && !node_ids.contains(entry)
            {
                c.add(
                    "/entry",
                    C::UnknownNode,
                    format!("there is no node \"{entry}\""),
                );
            }
        }
    }

    // Edges.
    let edges = d.get("edges");
    match edges.and_then(Value::as_array) {
        None => c.add(
            "/edges",
            if edges.is_none() {
                C::Required
            } else {
                C::Type
            },
            "must be an array of edges",
        ),
        Some(list) if list.len() > l.max_edges => c.add(
            "/edges",
            C::TooMany,
            format!("at most {} edges", l.max_edges),
        ),
        Some(list) => {
            let mut edge_ids = HashSet::new();
            for (i, e) in list.iter().enumerate() {
                let p = format!("/edges{}", seg(&i.to_string()));
                let Some(e) = e.as_object() else {
                    c.add(
                        &p,
                        C::Type,
                        format!("an edge is an object, not {}", kind_of_value(Some(e))),
                    );
                    continue;
                };
                c.known(&p, e, &EDGE_KEYS);
                if !e.contains_key("id") {
                    c.add(&format!("{p}/id"), C::Required, "an edge needs an id");
                } else {
                    let rule = StringRule {
                        pattern: Some((
                            &EDGE_ID,
                            "letters, digits, \".\", \"_\" and \"-\" (1 to 64)",
                        )),
                        ..Default::default()
                    };
                    if let Some(id) = c.string(&format!("{p}/id"), e.get("id"), rule) {
                        if edge_ids.contains(id) {
                            c.add(
                                &format!("{p}/id"),
                                C::Duplicate,
                                format!("edge id \"{id}\" is used twice"),
                            );
                        }
                        edge_ids.insert(id.to_string());
                    }
                }
                for end in ["from", "to"] {
                    let at = format!("{p}/{end}");
                    if !e.contains_key(end) {
                        c.add(&at, C::Required, format!("an edge needs \"{end}\""));
                        continue;
                    }
                    let rule = StringRule {
                        min: 1,
                        max: Some(64),
                        ..Default::default()
                    };
                    if let Some(id) = c.string(&at, e.get(end), rule)
                        && !node_ids.is_empty()
                        && !node_ids.contains(id)
                    {
                        c.add(&at, C::UnknownNode, format!("there is no node \"{id}\""));
                    }
                }
                if let Some(when) = e.get("when") {
                    let source = e
                        .get("from")
                        .and_then(Value::as_str)
                        .filter(|s| node_ids.contains(*s));
                    let empty = (HashSet::new(), vec![]);
                    let of = source.map(|s| routes.get(s).unwrap_or(&empty));
                    check_condition(
                        &mut c,
                        &format!("{p}/when"),
                        when,
                        of.map(|(set, _)| set),
                        of.map(|(_, order)| order),
                    );
                }
            }
        }
    }

    if c.issues.is_empty() {
        Ok(PipelineDocument(input.clone()))
    } else {
        Err(c.issues)
    }
}

fn check_node(
    c: &mut Collector,
    i: usize,
    n: &Value,
    node_ids: &mut HashSet<String>,
    routes: &mut HashMap<String, (HashSet<String>, Vec<String>)>,
) {
    let l = &PIPELINE_FORMAT_LIMITS;
    let p = format!("/nodes{}", seg(&i.to_string()));
    let Some(n) = n.as_object() else {
        c.add(
            &p,
            C::Type,
            format!("a node is an object, not {}", kind_of_value(Some(n))),
        );
        return;
    };
    c.known(&p, n, &NODE_KEYS);
    let rule = |max: usize| StringRule {
        max: Some(max),
        ..Default::default()
    };
    if !n.contains_key("id") {
        c.add(&format!("{p}/id"), C::Required, "a node needs an id");
    } else {
        let r = StringRule {
            pattern: Some((&NODE_ID, "letters, digits, \"_\" and \"-\" (1 to 64)")),
            ..Default::default()
        };
        if let Some(id) = c.string(&format!("{p}/id"), n.get("id"), r) {
            if node_ids.contains(id) {
                c.add(
                    &format!("{p}/id"),
                    C::Duplicate,
                    format!("node id \"{id}\" is used twice"),
                );
            }
            node_ids.insert(id.to_string());
        }
    }
    if n.contains_key("name") {
        c.string(&format!("{p}/name"), n.get("name"), rule(l.title_chars));
    }
    if n.contains_key("instructions") {
        c.string(
            &format!("{p}/instructions"),
            n.get("instructions"),
            rule(l.instructions_chars),
        );
    }
    if n.contains_key("model") {
        let r = StringRule {
            pattern: Some((&MODEL, "a model id")),
            ..Default::default()
        };
        c.string(&format!("{p}/model"), n.get("model"), r);
    }
    let tool = slashed(PIPELINE_TOOL_NAME_PATTERN);
    let server = slashed(PIPELINE_SERVER_NAME_PATTERN);
    let secret = slashed(SECRET_NAME_PATTERN);
    if let Some(v) = n.get("tools") {
        c.names(
            &format!("{p}/tools"),
            v,
            l.max_names_per_list,
            (&TOOL_NAME, &tool),
            "tool names",
        );
    }
    if let Some(v) = n.get("mcpServers") {
        c.names(
            &format!("{p}/mcpServers"),
            v,
            l.max_names_per_list,
            (&SERVER_NAME, &server),
            "MCP server names",
        );
    }
    if let Some(v) = n.get("skills") {
        c.names(
            &format!("{p}/skills"),
            v,
            l.max_names_per_list,
            (&TOOL_NAME, &tool),
            "skill names",
        );
    }
    if let Some(v) = n.get("secrets") {
        c.names(
            &format!("{p}/secrets"),
            v,
            l.max_secrets_per_node,
            (&SECRET_NAME, &secret),
            "secret names",
        );
    }
    if let Some(r) = n.get("routes") {
        match r.as_array() {
            None => c.add(
                &format!("{p}/routes"),
                C::Type,
                "must be an array of routes",
            ),
            Some(list) if list.len() > l.max_routes => c.add(
                &format!("{p}/routes"),
                C::TooMany,
                format!("at most {} routes", l.max_routes),
            ),
            Some(list) => {
                let mut labels = HashSet::new();
                let mut order = vec![];
                for (j, r) in list.iter().enumerate() {
                    let rp = format!("{p}/routes{}", seg(&j.to_string()));
                    let Some(r) = r.as_object() else {
                        c.add(&rp, C::Type, "a route is an object { label, description? }");
                        continue;
                    };
                    c.known(&rp, r, &["label", "description"]);
                    let lr = StringRule {
                        min: 1,
                        max: Some(l.route_label_chars),
                        ..Default::default()
                    };
                    if let Some(label) = c.string(&format!("{rp}/label"), r.get("label"), lr) {
                        if labels.contains(label) {
                            c.add(
                                &format!("{rp}/label"),
                                C::Duplicate,
                                format!("route \"{label}\" twice"),
                            );
                        }
                        if labels.insert(label.to_string()) {
                            order.push(label.to_string());
                        }
                    }
                    if r.contains_key("description") {
                        c.string(
                            &format!("{rp}/description"),
                            r.get("description"),
                            rule(l.description_chars),
                        );
                    }
                }
                if let Some(id) = n.get("id").and_then(Value::as_str) {
                    routes.insert(id.to_string(), (labels, order));
                }
            }
        }
    }
    if let Some(j) = n.get("join")
        && j.as_str() != Some("all")
        && j.as_str() != Some("any")
    {
        c.add(&format!("{p}/join"), C::Enum, "must be \"all\" or \"any\"");
    }
    if let Some(s) = n.get("settings") {
        check_settings(c, &format!("{p}/settings"), s);
    }
    if let Some(pos) = n.get("position") {
        let ok = pos.as_object().filter(|o| {
            o.get("x").is_some_and(Value::is_number) && o.get("y").is_some_and(Value::is_number)
        });
        match ok {
            None => c.add(
                &format!("{p}/position"),
                C::Type,
                "must be { x, y } with finite numbers",
            ),
            Some(o) => c.known(&format!("{p}/position"), o, &["x", "y"]),
        }
    }
}

/// A JSON number as JavaScript prints it (`2`, not `2.0`).
pub(crate) fn js_number(v: &Value) -> String {
    match v.as_f64() {
        Some(n) if n.is_finite() && n.fract() == 0.0 && n.abs() < 1e21 => format!("{}", n as i64),
        Some(n) => format!("{n}"),
        None => v.to_string(),
    }
}

/// One line per issue: `/nodes/0/id: must match ...` (`formatPipelineIssues`).
pub fn format_pipeline_issues(issues: &[PipelineFormatIssue]) -> String {
    issues
        .iter()
        .map(|i| {
            format!(
                "{}: {}",
                if i.path.is_empty() {
                    "(document)"
                } else {
                    &i.path
                },
                i.message
            )
        })
        .collect::<Vec<_>>()
        .join("\n")
}
