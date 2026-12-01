// The converters between the three shapes of one pipeline:
//
//   the editor  <->  the document (stored, versioned)  ->  the engine (what runs)
//
// The editor (the React package's `PipelineEditor`) edits the ENGINE's definition, so editor and
// engine share a shape; the document wraps it. `documentToDefinition` is what an executor runs
// (then the core's `preparePipeline` / `validatePipeline`); `definitionToDocument` is what an
// editor saves, carrying over from the document it loaded what the engine has no field for (the
// name, the description, each node's secret names). Both copy only the fields they know: nothing
// else of an input reaches the output. No imports but this entry's own types.
import {
  PIPELINE_FORMAT,
  PIPELINE_SCHEMA_VERSION,
  type EnginePipelineDefinition,
  type EnginePipelineEdge,
  type EnginePipelineNode,
  type PipelineDocument,
  type PipelineDocumentEdge,
  type PipelineDocumentNode,
  type PipelineJsonValue,
} from './types.js'

const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T))

// Copy `keys` of `from` that are present (not undefined), cloned.
const pick = <T extends object, K extends keyof T>(from: T, keys: readonly K[]): Pick<T, K> => {
  const out = {} as Pick<T, K>
  for (const k of keys) {
    if (from[k] !== undefined) out[k] = clone(from[k])
  }
  return out
}

const SHARED_NODE_KEYS = [
  'id',
  'name',
  'instructions',
  'model',
  'tools',
  'mcpServers',
  'skills',
  'routes',
  'join',
  'settings',
  'position',
] as const

/** The engine's definition of a (valid) document: what an executor runs. */
export const documentToDefinition = (doc: PipelineDocument): EnginePipelineDefinition => ({
  version: 1,
  name: doc.title ?? doc.name,
  entry: doc.entry,
  nodes: doc.nodes.map((n): EnginePipelineNode => pick(n, SHARED_NODE_KEYS) as EnginePipelineNode),
  edges: doc.edges.map((e): EnginePipelineEdge => pick(e, ['id', 'from', 'to', 'when'])),
  ...(doc.limits ? { limits: clone(doc.limits) } : {}),
})

export interface DefinitionToDocumentOptions {
  /** The pipeline's stable name (`^[a-z][a-z0-9_-]{0,63}$`); default: `base.name`. */
  name?: string
  description?: string
  /** The document the editor loaded: its name, description and the nodes' secrets carry over. */
  base?: PipelineDocument
}

/** A free text as a pipeline name: `Research & review` -> `research-review`. */
export const pipelineNameOf = (text: string): string => {
  const slug = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[^a-z]+/, '')
    .replace(/-+/g, '-')
    .replace(/-$/, '')
    .slice(0, 64)
    .replace(/-$/, '')
  return slug || 'pipeline'
}

/**
 * The document of an editor's definition. Edge ids the definition lacks are given as the engine
 * gives them (`e<index>`); each node keeps the `secrets` its namesake had in `base`.
 */
export const definitionToDocument = (
  def: EnginePipelineDefinition,
  options: DefinitionToDocumentOptions = {},
): PipelineDocument => {
  const base = options.base
  const name = options.name ?? base?.name ?? pipelineNameOf(def.name ?? 'pipeline')
  const secretsOf = new Map(
    (base?.nodes ?? []).filter((n) => n.secrets).map((n) => [n.id, n.secrets as string[]]),
  )
  const description = options.description ?? base?.description
  const title = def.name !== undefined && def.name !== name ? def.name : undefined
  const doc: PipelineDocument = {
    ...(base?.$schema !== undefined ? { $schema: base.$schema } : {}),
    format: PIPELINE_FORMAT,
    schemaVersion: PIPELINE_SCHEMA_VERSION,
    name,
    ...(title !== undefined ? { title } : {}),
    ...(description !== undefined ? { description } : {}),
    entry: def.entry,
    ...(def.limits ? { limits: clone(def.limits) } : {}),
    nodes: def.nodes.map((n): PipelineDocumentNode => {
      const node = pick(n, SHARED_NODE_KEYS) as PipelineDocumentNode
      if (n.settings !== undefined)
        node.settings = clone(n.settings) as Record<string, PipelineJsonValue>
      const secrets = secretsOf.get(n.id)
      return secrets ? { ...node, secrets: [...secrets] } : node
    }),
    edges: def.edges.map((e, i): PipelineDocumentEdge => ({
      ...pick(e, ['from', 'to', 'when']),
      id: e.id ?? `e${i}`,
    })),
  }
  // Key order as the format lists them (an exported file reads the same each time).
  doc.edges = doc.edges.map((e) => ({
    id: e.id,
    from: e.from,
    to: e.to,
    ...(e.when ? { when: e.when } : {}),
  }))
  return doc
}

/** A new, empty-but-valid document: one node. */
export const emptyPipelineDocument = (name = 'pipeline'): PipelineDocument => ({
  format: PIPELINE_FORMAT,
  schemaVersion: PIPELINE_SCHEMA_VERSION,
  name,
  entry: 'start',
  nodes: [{ id: 'start', name: 'Start', instructions: '', position: { x: 0, y: 0 } }],
  edges: [],
})
