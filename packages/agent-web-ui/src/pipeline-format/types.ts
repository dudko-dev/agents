// The pipeline DEFINITION format: the versioned JSON document an editor writes and an executor
// reads (`examples/pipelines`, `apps/studio`). It is a wrapper around the engine's definition
// (`PipelineDefinition` of both cores, which stays the source of truth for EXECUTION) with what a
// stored, shared, runnable document needs on top of it: its format and schema version, a stable
// name, required edge ids, and references to the secrets a node may use - by NAME, never a value.
//
// No imports: the same module runs in the browser (the editor), in a Worker (the executor) and in
// Node. The engine types are mirrored here structurally (`EnginePipelineDefinition`, ...), held to
// the core's by `engine-types-check.ts` (a compile-time check, both directions).

/** What `format` says: this JSON is a pipeline definition document. */
export const PIPELINE_FORMAT = 'agent-pipeline'

/** The schema version this module reads and writes. A newer one is refused, never guessed at. */
export const PIPELINE_SCHEMA_VERSION = 1

/** Every JSON value a document may hold (`settings` is free-form, but JSON). */
export type PipelineJsonValue =
  string | number | boolean | null | PipelineJsonValue[] | { [key: string]: PipelineJsonValue }

/** An edge's condition - data, not code: decided by the engine on the source node's answer. */
export type PipelineDocumentCondition =
  | { kind: 'always' }
  | { kind: 'contains'; text: string; caseSensitive?: boolean }
  | { kind: 'matches'; pattern: string; flags?: string }
  | { kind: 'route'; label: string }
  | { kind: 'otherwise' }

export interface PipelineDocumentRoute {
  label: string
  description?: string
}

export interface PipelineDocumentNode {
  /** Unique; names the node's runs, streams and routes: `^[A-Za-z0-9_-]{1,64}$`. */
  id: string
  name?: string
  /** This node's role, added to its agent's system prompt. Never a secret. */
  instructions?: string
  /** A model id the executor resolves (its own provider). */
  model?: string
  /** Tool names the executor resolves (a native tool, or `<server>__<tool>` of an MCP server). */
  tools?: string[]
  /** MCP server names the executor resolves. */
  mcpServers?: string[]
  /** Skill names the executor resolves. */
  skills?: string[]
  /** Names of the secrets this node may use - the executor's secrets store resolves them. */
  secrets?: string[]
  routes?: PipelineDocumentRoute[]
  join?: 'all' | 'any'
  /**
   * Passed to the executor untouched. A secret is referenced as `{ "$secret": "NAME" }`; a value
   * that looks like a key or a token is refused.
   */
  settings?: Record<string, PipelineJsonValue>
  /** For editors; the runner ignores it. */
  position?: { x: number; y: number }
}

export interface PipelineDocumentEdge {
  /** Required here (the engine would number edges without one - an id that moves on an edit). */
  id: string
  from: string
  to: string
  /** Absent = always. */
  when?: PipelineDocumentCondition
}

export interface PipelineDocument {
  /** Optional, for editors that validate JSON against a schema. */
  $schema?: string
  format: typeof PIPELINE_FORMAT
  schemaVersion: typeof PIPELINE_SCHEMA_VERSION
  /** A stable name: `^[a-z][a-z0-9_-]{0,63}$`. */
  name: string
  /** What a person reads (the engine's `name`). */
  title?: string
  description?: string
  /** The id of the node that receives the request. */
  entry: string
  limits?: { maxNodeVisits?: number; maxRuns?: number; onLimit?: 'continue' | 'stop' }
  nodes: PipelineDocumentNode[]
  edges: PipelineDocumentEdge[]
}

// ── The engine's definition, mirrored (see engine-types-check.ts) ────────────

export interface EnginePipelineNode {
  id: string
  name?: string
  instructions?: string
  model?: string
  skills?: string[]
  tools?: string[]
  mcpServers?: string[]
  routes?: PipelineDocumentRoute[]
  join?: 'all' | 'any'
  settings?: Record<string, unknown>
  position?: { x: number; y: number }
}

export interface EnginePipelineEdge {
  id?: string
  from: string
  to: string
  when?: PipelineDocumentCondition
}

export interface EnginePipelineDefinition {
  version: 1
  name?: string
  entry: string
  nodes: EnginePipelineNode[]
  edges: EnginePipelineEdge[]
  limits?: { maxNodeVisits?: number; maxRuns?: number; onLimit?: 'continue' | 'stop' }
}

// ── Issues ───────────────────────────────────────────────────────────────────

/** One problem of a document: where (a JSON Pointer), what (a stable code) and why (a sentence). */
export interface PipelineFormatIssue {
  /** JSON Pointer into the document (`/nodes/2/tools/0`); `` for the document itself. */
  path: string
  code: PipelineFormatIssueCode
  message: string
}

export type PipelineFormatIssueCode =
  | 'not_an_object'
  | 'format'
  | 'schema_version'
  | 'required'
  | 'type'
  | 'unknown_property'
  | 'pattern'
  | 'too_long'
  | 'too_many'
  | 'range'
  | 'enum'
  | 'duplicate'
  | 'unknown_node'
  | 'unknown_route'
  | 'secret_value'
  | 'unresolved_reference'
