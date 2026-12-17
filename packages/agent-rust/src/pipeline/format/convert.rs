//! The converters between the three shapes of one pipeline (the ui package's
//! `pipeline-format/convert.ts`):
//!
//! ```text
//!   an editor  <->  the document (stored, versioned)  ->  the engine (what runs)
//! ```
//!
//! `document_to_definition` is what a runner runs (then `create_pipeline` /
//! `validate_pipeline`); `definition_to_document` is what an editor saves, carrying over from the
//! document it loaded what the engine has no field for (the name, the description, each node's
//! secret names). Both copy only the fields they know: nothing else of an input reaches the
//! output.

use serde_json::{Map, Value, json};

use super::PipelineDocument;
use super::validate::{PIPELINE_FORMAT, PIPELINE_SCHEMA_VERSION};

const SHARED_NODE_KEYS: [&str; 11] = [
    "id",
    "name",
    "instructions",
    "model",
    "tools",
    "mcpServers",
    "skills",
    "routes",
    "join",
    "settings",
    "position",
];

// Copy `keys` of `from` that are present, in the order of `keys` (JSON `null` counts as present,
// as JavaScript's `!== undefined`).
fn pick(from: &Value, keys: &[&str]) -> Map<String, Value> {
    let mut out = Map::new();
    for k in keys {
        if let Some(v) = from.get(*k) {
            out.insert((*k).to_string(), v.clone());
        }
    }
    out
}

/// The engine's definition of a (valid) document: what a runner runs (`documentToDefinition`).
pub fn document_to_definition(doc: &PipelineDocument) -> Value {
    let d = doc.as_value();
    let mut def = Map::new();
    def.insert("version".into(), json!(1));
    def.insert(
        "name".into(),
        d.get("title")
            .or_else(|| d.get("name"))
            .cloned()
            .unwrap_or(Value::Null),
    );
    def.insert("entry".into(), d["entry"].clone());
    def.insert(
        "nodes".into(),
        Value::Array(
            doc.nodes()
                .iter()
                .map(|n| Value::Object(pick(n, &SHARED_NODE_KEYS)))
                .collect(),
        ),
    );
    def.insert(
        "edges".into(),
        Value::Array(
            doc.edges()
                .iter()
                .map(|e| Value::Object(pick(e, &["id", "from", "to", "when"])))
                .collect(),
        ),
    );
    if let Some(limits) = d.get("limits") {
        def.insert("limits".into(), limits.clone());
    }
    Value::Object(def)
}

/// The options of [`definition_to_document`] (`DefinitionToDocumentOptions`).
#[derive(Debug, Clone, Default)]
pub struct DefinitionToDocumentOptions<'a> {
    /// The pipeline's stable name (`^[a-z][a-z0-9_-]{0,63}$`); default: `base`'s name.
    pub name: Option<String>,
    pub description: Option<String>,
    /// The document the editor loaded: its name, description and the nodes' secrets carry over.
    pub base: Option<&'a PipelineDocument>,
}

/// A free text as a pipeline name: `Research & review` -> `research-review` (`pipelineNameOf`).
pub fn pipeline_name_of(text: &str) -> String {
    let lower = text.to_lowercase();
    let nfkd = icu_normalizer::DecomposingNormalizerBorrowed::new_nfkd().normalize(&lower);
    // [^a-z0-9_-]+ -> "-"
    let mut slug = String::new();
    let mut in_other = false;
    for ch in nfkd.chars() {
        if ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '_' || ch == '-' {
            slug.push(ch);
            in_other = false;
        } else if !in_other {
            slug.push('-');
            in_other = true;
        }
    }
    // ^[^a-z]+ -> ""
    let slug = slug.trim_start_matches(|c: char| !c.is_ascii_lowercase());
    // -+ -> "-"
    let mut squashed = String::new();
    for ch in slug.chars() {
        if ch == '-' && squashed.ends_with('-') {
            continue;
        }
        squashed.push(ch);
    }
    let one_dash = |s: &str| s.strip_suffix('-').unwrap_or(s).to_string();
    let cut: String = one_dash(&squashed).chars().take(64).collect();
    let slug = one_dash(&cut);
    if slug.is_empty() {
        "pipeline".into()
    } else {
        slug
    }
}

/// The document of an editor's definition (`definitionToDocument`). Edge ids the definition lacks
/// are given as the engine gives them (`e<index>`); each node keeps the `secrets` its namesake had
/// in `base`.
pub fn definition_to_document(def: &Value, options: DefinitionToDocumentOptions) -> Value {
    let base = options.base.map(PipelineDocument::as_value);
    let def_name = def.get("name").and_then(Value::as_str);
    let name = options
        .name
        .clone()
        .or_else(|| base.and_then(|b| b["name"].as_str()).map(str::to_string))
        .unwrap_or_else(|| pipeline_name_of(def_name.unwrap_or("pipeline")));
    let secrets_of = |id: &str| -> Option<Value> {
        base?["nodes"]
            .as_array()?
            .iter()
            .find(|n| n["id"].as_str() == Some(id) && n.get("secrets").is_some())
            .map(|n| n["secrets"].clone())
    };
    let description = options
        .description
        .clone()
        .map(Value::String)
        .or_else(|| base.and_then(|b| b.get("description")).cloned());
    let mut doc = Map::new();
    if let Some(schema) = base.and_then(|b| b.get("$schema")) {
        doc.insert("$schema".into(), schema.clone());
    }
    doc.insert("format".into(), json!(PIPELINE_FORMAT));
    doc.insert("schemaVersion".into(), json!(PIPELINE_SCHEMA_VERSION));
    doc.insert("name".into(), json!(name));
    if let Some(title) = def
        .get("name")
        .filter(|t| t.as_str() != Some(name.as_str()))
    {
        doc.insert("title".into(), title.clone());
    }
    if let Some(description) = description {
        doc.insert("description".into(), description);
    }
    doc.insert(
        "entry".into(),
        def.get("entry").cloned().unwrap_or(Value::Null),
    );
    if let Some(limits) = def.get("limits") {
        doc.insert("limits".into(), limits.clone());
    }
    let nodes: Vec<Value> = def
        .get("nodes")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|n| {
            let mut node = pick(n, &SHARED_NODE_KEYS);
            if let Some(secrets) = n["id"].as_str().and_then(secrets_of) {
                node.insert("secrets".into(), secrets);
            }
            Value::Object(node)
        })
        .collect();
    doc.insert("nodes".into(), Value::Array(nodes));
    let edges: Vec<Value> = def
        .get("edges")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .enumerate()
        .map(|(i, e)| {
            let mut edge = Map::new();
            edge.insert(
                "id".into(),
                e.get("id")
                    .filter(|id| !id.is_null())
                    .cloned()
                    .unwrap_or_else(|| json!(format!("e{i}"))),
            );
            for end in ["from", "to"] {
                if let Some(v) = e.get(end) {
                    edge.insert(end.into(), v.clone());
                }
            }
            if let Some(when) = e.get("when").filter(|w| !w.is_null()) {
                edge.insert("when".into(), when.clone());
            }
            Value::Object(edge)
        })
        .collect();
    doc.insert("edges".into(), Value::Array(edges));
    Value::Object(doc)
}

// JSON with every object's keys sorted: two values that differ only in key order are one string.
fn stable_json(v: &Value) -> String {
    match v {
        Value::Array(list) => format!(
            "[{}]",
            list.iter().map(stable_json).collect::<Vec<_>>().join(",")
        ),
        Value::Object(o) => {
            let mut keys: Vec<&String> = o.keys().collect();
            keys.sort();
            format!(
                "{{{}}}",
                keys.iter()
                    .map(|k| format!("{}:{}", Value::String((*k).clone()), stable_json(&o[*k])))
                    .collect::<Vec<_>>()
                    .join(",")
            )
        }
        other => other.to_string(),
    }
}

/// A (valid) document as an editor would save it back: through the engine's definition and
/// back, with itself as the base (`canonicalPipelineDocument`). What the format does not tell
/// apart is made the same - the order of keys, a `title` equal to the `name`, an edge's default
/// id.
pub fn canonical_pipeline_document(doc: &PipelineDocument) -> Value {
    definition_to_document(
        &document_to_definition(doc),
        DefinitionToDocumentOptions {
            name: doc.name().map(str::to_string),
            base: Some(doc),
            ..Default::default()
        },
    )
}

/// Whether two (valid) documents are the same pipeline: equal once both are canonical and their
/// keys sorted (`pipelineDocumentsEqual`) - an editor's "unsaved changes" check.
pub fn pipeline_documents_equal(a: &PipelineDocument, b: &PipelineDocument) -> bool {
    stable_json(&canonical_pipeline_document(a)) == stable_json(&canonical_pipeline_document(b))
}

/// A new, empty-but-valid document: one node (`emptyPipelineDocument`).
pub fn empty_pipeline_document(name: &str) -> Value {
    json!({
        "format": PIPELINE_FORMAT,
        "schemaVersion": PIPELINE_SCHEMA_VERSION,
        "name": name,
        "entry": "start",
        "nodes": [{"id": "start", "name": "Start", "instructions": "", "position": {"x": 0, "y": 0}}],
        "edges": [],
    })
}
