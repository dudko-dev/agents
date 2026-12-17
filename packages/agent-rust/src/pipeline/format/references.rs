//! What a document names and a runner must resolve before it runs (the ui package's
//! `pipeline-format/references.ts`): tools, MCP servers, skills, models and secrets - by NAME
//! only. `pipeline_references` lists them with where each is named; `unresolved_references` says
//! which ones a runner cannot resolve (an issue each). A runner refuses a run while any reference
//! is unresolved.

use std::collections::HashSet;

use serde::Serialize;
use serde_json::Value;

use super::PipelineDocument;
use super::validate::{PipelineFormatIssue, PipelineFormatIssueCode, is_secret_ref, seg};

/// What a reference names (`PipelineReferenceKind`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PipelineReferenceKind {
    Tool,
    McpServer,
    Skill,
    Model,
    Secret,
}

impl PipelineReferenceKind {
    /// `tool` | `mcpServer` | `skill` | `model` | `secret`
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Tool => "tool",
            Self::McpServer => "mcpServer",
            Self::Skill => "skill",
            Self::Model => "model",
            Self::Secret => "secret",
        }
    }

    fn word(self) -> &'static str {
        match self {
            Self::McpServer => "MCP server",
            other => other.as_str(),
        }
    }
}

/// One name a document references (`PipelineReference`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PipelineReference {
    pub kind: PipelineReferenceKind,
    pub name: String,
    /// JSON Pointer of where it is named.
    pub path: String,
    pub node_id: String,
}

fn secret_refs_in(value: &Value, path: &str, out: &mut Vec<(String, String)>) {
    if is_secret_ref(value) {
        out.push((
            value["$secret"].as_str().unwrap_or_default().to_string(),
            path.to_string(),
        ));
    } else if let Some(list) = value.as_array() {
        for (i, v) in list.iter().enumerate() {
            secret_refs_in(v, &format!("{path}/{i}"), out);
        }
    } else if let Some(o) = value.as_object() {
        for (k, v) in o {
            secret_refs_in(v, &format!("{path}{}", seg(k)), out);
        }
    }
}

/// Every name a (valid) document references, in document order (`pipelineReferences`).
pub fn pipeline_references(doc: &PipelineDocument) -> Vec<PipelineReference> {
    let mut out = vec![];
    for (i, n) in doc.nodes().iter().enumerate() {
        let at = format!("/nodes/{i}");
        let node_id = n["id"].as_str().unwrap_or_default().to_string();
        let push = |out: &mut Vec<PipelineReference>, kind, name: &str, path: String| {
            out.push(PipelineReference {
                kind,
                name: name.to_string(),
                path,
                node_id: node_id.clone(),
            })
        };
        if let Some(model) = n.get("model").and_then(Value::as_str) {
            push(
                &mut out,
                PipelineReferenceKind::Model,
                model,
                format!("{at}/model"),
            );
        }
        for (kind, key) in [
            (PipelineReferenceKind::Tool, "tools"),
            (PipelineReferenceKind::McpServer, "mcpServers"),
            (PipelineReferenceKind::Skill, "skills"),
            (PipelineReferenceKind::Secret, "secrets"),
        ] {
            for (j, name) in n
                .get(key)
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .enumerate()
            {
                push(
                    &mut out,
                    kind,
                    name.as_str().unwrap_or_default(),
                    format!("{at}/{key}/{j}"),
                );
            }
        }
        if let Some(settings) = n.get("settings") {
            let mut refs = vec![];
            secret_refs_in(settings, &format!("{at}/settings"), &mut refs);
            for (name, path) in refs {
                push(&mut out, PipelineReferenceKind::Secret, &name, path);
            }
        }
    }
    out
}

/// What a runner can resolve: a list of names, or a predicate (`PipelineResolvable`).
pub enum PipelineResolvable {
    Names(HashSet<String>),
    Predicate(Box<dyn Fn(&str) -> bool + Send + Sync>),
}

impl PipelineResolvable {
    /// These names.
    pub fn names<I: IntoIterator<Item = S>, S: Into<String>>(names: I) -> Self {
        Self::Names(names.into_iter().map(Into::into).collect())
    }

    fn has(&self, name: &str) -> bool {
        match self {
            Self::Names(set) => set.contains(name),
            Self::Predicate(f) => f(name),
        }
    }
}

/// What a runner can resolve, per kind (`PipelineResolvers`). A kind left `None` resolves
/// NOTHING: a runner states what it has.
#[derive(Default)]
pub struct PipelineResolvers {
    pub tools: Option<PipelineResolvable>,
    pub mcp_servers: Option<PipelineResolvable>,
    pub skills: Option<PipelineResolvable>,
    pub models: Option<PipelineResolvable>,
    pub secrets: Option<PipelineResolvable>,
}

/// The references `resolvers` cannot resolve, an issue each (`unresolved_reference`) -
/// `unresolvedReferences`.
pub fn unresolved_references(
    doc: &PipelineDocument,
    resolvers: &PipelineResolvers,
) -> Vec<PipelineFormatIssue> {
    pipeline_references(doc)
        .into_iter()
        .filter(|r| {
            let of = match r.kind {
                PipelineReferenceKind::Tool => &resolvers.tools,
                PipelineReferenceKind::McpServer => &resolvers.mcp_servers,
                PipelineReferenceKind::Skill => &resolvers.skills,
                PipelineReferenceKind::Model => &resolvers.models,
                PipelineReferenceKind::Secret => &resolvers.secrets,
            };
            !of.as_ref().is_some_and(|r2| r2.has(&r.name))
        })
        .map(|r| PipelineFormatIssue {
            message: format!(
                "node \"{}\": {} \"{}\" is not available on this executor",
                r.node_id,
                r.kind.word(),
                r.name
            ),
            path: r.path,
            code: PipelineFormatIssueCode::UnresolvedReference,
        })
        .collect()
}
