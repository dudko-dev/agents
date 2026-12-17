//! The format as a JSON Schema (draft 2020-12; the ui package's `pipeline-format/schema.ts`): for
//! editors, other languages and tools that check JSON against a schema. It describes the SHAPE;
//! `validate_pipeline_document` is the full check (references between nodes and edges, routes,
//! secret values), which a schema cannot express.

use serde_json::{Value, json};

use super::agent_settings::{NODE_AGENT_SETTINGS_LIMITS, PIPELINE_NODE_THINKING};
use super::secrets::SECRET_NAME_PATTERN;
use super::validate::{
    PIPELINE_EDGE_ID_PATTERN, PIPELINE_FORMAT, PIPELINE_FORMAT_LIMITS as L, PIPELINE_MODEL_PATTERN,
    PIPELINE_NAME_PATTERN, PIPELINE_NODE_ID_PATTERN, PIPELINE_SCHEMA_VERSION,
    PIPELINE_SERVER_NAME_PATTERN, PIPELINE_TOOL_NAME_PATTERN,
};

/// `$id` of the schema: a name, not a URL to fetch (`PIPELINE_DOCUMENT_SCHEMA_ID`).
pub const PIPELINE_DOCUMENT_SCHEMA_ID: &str = "urn:dudko-dev:agent-pipeline:1";

fn names(pattern: &str, max: usize) -> Value {
    json!({
        "type": "array",
        "maxItems": max,
        "uniqueItems": true,
        "items": {"type": "string", "pattern": pattern},
    })
}

/// The JSON Schema of a document (`pipelineDocumentJsonSchema`).
pub fn pipeline_document_json_schema() -> Value {
    let a = &NODE_AGENT_SETTINGS_LIMITS;
    json!({
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "$id": PIPELINE_DOCUMENT_SCHEMA_ID,
        "title": "Pipeline definition",
        "description": "A pipeline of agents: nodes, edges with conditions as data, and references to tools, MCP servers, skills, models and secrets by name. Never a secret value.",
        "type": "object",
        "additionalProperties": false,
        "required": ["format", "schemaVersion", "name", "entry", "nodes", "edges"],
        "properties": {
            "$schema": {"type": "string", "maxLength": 500},
            "format": {"const": PIPELINE_FORMAT},
            "schemaVersion": {"const": PIPELINE_SCHEMA_VERSION},
            "name": {"type": "string", "pattern": PIPELINE_NAME_PATTERN},
            "title": {"type": "string", "maxLength": L.title_chars},
            "description": {"type": "string", "maxLength": L.description_chars},
            "entry": {"type": "string", "minLength": 1, "maxLength": 64},
            "limits": {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                    "maxNodeVisits": {"type": "integer", "minimum": 1, "maximum": L.max_node_visits},
                    "maxRuns": {"type": "integer", "minimum": 1, "maximum": L.max_runs},
                    "onLimit": {"enum": ["continue", "stop"]},
                },
            },
            "nodes": {"type": "array", "minItems": 1, "maxItems": L.max_nodes, "items": {"$ref": "#/$defs/node"}},
            "edges": {"type": "array", "maxItems": L.max_edges, "items": {"$ref": "#/$defs/edge"}},
        },
        "$defs": {
            "node": {
                "type": "object",
                "additionalProperties": false,
                "required": ["id"],
                "properties": {
                    "id": {"type": "string", "pattern": PIPELINE_NODE_ID_PATTERN},
                    "name": {"type": "string", "maxLength": L.title_chars},
                    "instructions": {"type": "string", "maxLength": L.instructions_chars},
                    "model": {"type": "string", "pattern": PIPELINE_MODEL_PATTERN},
                    "tools": names(PIPELINE_TOOL_NAME_PATTERN, L.max_names_per_list),
                    "mcpServers": names(PIPELINE_SERVER_NAME_PATTERN, L.max_names_per_list),
                    "skills": names(PIPELINE_TOOL_NAME_PATTERN, L.max_names_per_list),
                    "secrets": names(SECRET_NAME_PATTERN, L.max_secrets_per_node),
                    "routes": {"type": "array", "maxItems": L.max_routes, "items": {"$ref": "#/$defs/route"}},
                    "join": {"enum": ["all", "any"]},
                    "settings": {
                        "type": "object",
                        "properties": {
                            "agent": {
                                "description": "How the node's agent runs (agent-settings.ts): absent fields are the runner's defaults.",
                                "type": "object",
                                "properties": {
                                    "maxOutputTokens": {"type": "integer", "minimum": 0, "maximum": a.max_output_tokens},
                                    "maxSteps": {"type": "integer", "minimum": 1, "maximum": a.max_steps},
                                    "thinking": {"enum": PIPELINE_NODE_THINKING},
                                    "temperature": {"type": "number", "minimum": 0, "maximum": a.temperature as u32},
                                    "planning": {"type": "boolean"},
                                    "synthesize": {"type": "boolean"},
                                },
                                "additionalProperties": false,
                            },
                        },
                    },
                    "position": {
                        "type": "object",
                        "additionalProperties": false,
                        "required": ["x", "y"],
                        "properties": {"x": {"type": "number"}, "y": {"type": "number"}},
                    },
                },
            },
            "route": {
                "type": "object",
                "additionalProperties": false,
                "required": ["label"],
                "properties": {
                    "label": {"type": "string", "minLength": 1, "maxLength": L.route_label_chars},
                    "description": {"type": "string", "maxLength": L.description_chars},
                },
            },
            "edge": {
                "type": "object",
                "additionalProperties": false,
                "required": ["id", "from", "to"],
                "properties": {
                    "id": {"type": "string", "pattern": PIPELINE_EDGE_ID_PATTERN},
                    "from": {"type": "string", "minLength": 1, "maxLength": 64},
                    "to": {"type": "string", "minLength": 1, "maxLength": 64},
                    "when": {"$ref": "#/$defs/condition"},
                },
            },
            "condition": {
                "oneOf": [
                    {"type": "object", "additionalProperties": false, "required": ["kind"], "properties": {"kind": {"const": "always"}}},
                    {"type": "object", "additionalProperties": false, "required": ["kind"], "properties": {"kind": {"const": "otherwise"}}},
                    {
                        "type": "object",
                        "additionalProperties": false,
                        "required": ["kind", "text"],
                        "properties": {
                            "kind": {"const": "contains"},
                            "text": {"type": "string", "minLength": 1, "maxLength": L.condition_text_chars},
                            "caseSensitive": {"type": "boolean"},
                        },
                    },
                    {
                        "type": "object",
                        "additionalProperties": false,
                        "required": ["kind", "pattern"],
                        "properties": {
                            "kind": {"const": "matches"},
                            "pattern": {"type": "string", "minLength": 1, "maxLength": L.condition_text_chars},
                            "flags": {"type": "string", "pattern": "^[imsu]{0,4}$"},
                        },
                    },
                    {
                        "type": "object",
                        "additionalProperties": false,
                        "required": ["kind", "label"],
                        "properties": {
                            "kind": {"const": "route"},
                            "label": {"type": "string", "minLength": 1, "maxLength": L.route_label_chars},
                        },
                    },
                ],
            },
        },
    })
}
