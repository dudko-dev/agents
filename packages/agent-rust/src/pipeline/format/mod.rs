//! The pipeline DOCUMENT format (the ui package's `./pipeline-format`): the versioned JSON an
//! editor (Pipeline Studio) writes and a runner reads - `format: "agent-pipeline"`,
//! `schemaVersion: 1`, a stable name, required edge ids, and references to the tools, MCP
//! servers, skills, models and secrets a node may use, by NAME, never a value. A wrapper around
//! the engine's definition (`version: 1`), which stays the source of truth for EXECUTION.
//!
//! - [`validate`]: `validate_pipeline_document` (every issue at once, a JSON Pointer, a stable
//!   code and the TypeScript's sentence each; the bounds; a secret value refused).
//! - [`secrets`]: what a secret value looks like (`secret_kind_of`, linear).
//! - [`agent_settings`]: a node's `settings.agent`.
//! - [`references`]: the names a document references and those a runner cannot resolve.
//! - [`convert`]: document <-> the engine's definition, canonical form, equality.
//! - [`schema`]: the format as a JSON Schema.
//!
//! A document runs as a [`Pipeline`](crate::pipeline::Pipeline): `create_pipeline(&
//! document_to_definition(&doc), ..)`, a node's names looked up by
//! [`node_resolver`](crate::pipeline::node_resolver); a node with `settings.human` is a human
//! step ([`crate::pipeline::human`]).

pub mod agent_settings;
pub mod convert;
pub mod references;
pub mod schema;
pub mod secrets;
pub mod validate;

use serde_json::Value;

pub use agent_settings::{
    NODE_AGENT_SETTINGS_LIMITS, NodeAgentSettingsLimits, PIPELINE_NODE_THINKING,
    PipelineNodeAgentSettings, apply_node_agent_settings, node_agent_settings_of,
    node_agent_settings_problems, with_node_agent_settings,
};
pub use convert::{
    DefinitionToDocumentOptions, canonical_pipeline_document, definition_to_document,
    document_to_definition, empty_pipeline_document, pipeline_documents_equal, pipeline_name_of,
};
pub use references::{
    PipelineReference, PipelineReferenceKind, PipelineResolvable, PipelineResolvers,
    pipeline_references, unresolved_references,
};
pub use schema::{PIPELINE_DOCUMENT_SCHEMA_ID, pipeline_document_json_schema};
pub use secrets::{
    SECRET_NAME_PATTERN, SECRET_SCAN_MAX_CHARS, SecretKind, is_secret_key, is_secret_name,
    looks_like_secret, secret_kind_of,
};
pub use validate::{
    PIPELINE_EDGE_ID_PATTERN, PIPELINE_FORMAT, PIPELINE_FORMAT_LIMITS, PIPELINE_FORMAT_MAX_ISSUES,
    PIPELINE_MODEL_PATTERN, PIPELINE_NAME_PATTERN, PIPELINE_NODE_ID_PATTERN,
    PIPELINE_SCHEMA_VERSION, PIPELINE_SERVER_NAME_PATTERN, PIPELINE_TOOL_NAME_PATTERN,
    PipelineFormatIssue, PipelineFormatIssueCode, PipelineFormatLimits, format_pipeline_issues,
    is_secret_ref, validate_pipeline_document,
};

/// A document that passed [`validate_pipeline_document`] - the only way to get one, so the
/// converters and the references never see an unchecked document.
#[derive(Debug, Clone, PartialEq)]
pub struct PipelineDocument(Value);

impl PipelineDocument {
    /// The document's JSON.
    pub fn as_value(&self) -> &Value {
        &self.0
    }

    /// The document's JSON, taken.
    pub fn into_value(self) -> Value {
        self.0
    }

    /// The pipeline's stable name.
    pub fn name(&self) -> Option<&str> {
        self.0.get("name").and_then(Value::as_str)
    }

    pub(crate) fn nodes(&self) -> &[Value] {
        self.0["nodes"].as_array().map(Vec::as_slice).unwrap_or(&[])
    }

    pub(crate) fn edges(&self) -> &[Value] {
        self.0["edges"].as_array().map(Vec::as_slice).unwrap_or(&[])
    }
}
