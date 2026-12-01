// What a document names and an executor must resolve before it runs: tools, MCP servers, skills,
// models and secrets - by NAME only. `pipelineReferences` lists them with where each is named;
// `unresolvedReferences` says which ones an executor cannot resolve (an issue each, so a refusal
// can point at the node). An executor refuses a run while any reference is unresolved.
import { isSecretRef } from './validate.js'
import type { PipelineDocument, PipelineFormatIssue, PipelineJsonValue } from './types.js'

export type PipelineReferenceKind = 'tool' | 'mcpServer' | 'skill' | 'model' | 'secret'

export interface PipelineReference {
  kind: PipelineReferenceKind
  name: string
  /** JSON Pointer of where it is named. */
  path: string
  nodeId: string
}

const secretRefsIn = (
  value: PipelineJsonValue | undefined,
  path: string,
  out: { name: string; path: string }[],
): void => {
  if (isSecretRef(value)) {
    out.push({ name: value.$secret, path })
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => secretRefsIn(v, `${path}/${i}`, out))
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      secretRefsIn(v, `${path}/${k.replace(/~/g, '~0').replace(/\//g, '~1')}`, out)
    }
  }
}

/** Every name a (valid) document references, in document order. */
export const pipelineReferences = (doc: PipelineDocument): PipelineReference[] => {
  const out: PipelineReference[] = []
  doc.nodes.forEach((n, i) => {
    const at = `/nodes/${i}`
    if (n.model !== undefined)
      out.push({ kind: 'model', name: n.model, path: `${at}/model`, nodeId: n.id })
    const lists: [PipelineReferenceKind, string[] | undefined, string][] = [
      ['tool', n.tools, 'tools'],
      ['mcpServer', n.mcpServers, 'mcpServers'],
      ['skill', n.skills, 'skills'],
      ['secret', n.secrets, 'secrets'],
    ]
    for (const [kind, names, key] of lists) {
      names?.forEach((name, j) => out.push({ kind, name, path: `${at}/${key}/${j}`, nodeId: n.id }))
    }
    const refs: { name: string; path: string }[] = []
    if (n.settings) secretRefsIn(n.settings, `${at}/settings`, refs)
    for (const r of refs) out.push({ kind: 'secret', ...r, nodeId: n.id })
  })
  return out
}

/** What an executor can resolve: a list of names, or a predicate. Absent = nothing. */
export type PipelineResolvable = Iterable<string> | ((name: string) => boolean)

export interface PipelineResolvers {
  tools?: PipelineResolvable
  mcpServers?: PipelineResolvable
  skills?: PipelineResolvable
  models?: PipelineResolvable
  secrets?: PipelineResolvable
}

const KEY: Record<PipelineReferenceKind, keyof PipelineResolvers> = {
  tool: 'tools',
  mcpServer: 'mcpServers',
  skill: 'skills',
  model: 'models',
  secret: 'secrets',
}

const WORD: Record<PipelineReferenceKind, string> = {
  tool: 'tool',
  mcpServer: 'MCP server',
  skill: 'skill',
  model: 'model',
  secret: 'secret',
}

const asPredicate = (r: PipelineResolvable | undefined): ((name: string) => boolean) => {
  if (!r) return () => false
  if (typeof r === 'function') return r
  const set = new Set(r)
  return (name) => set.has(name)
}

/**
 * The references `resolvers` cannot resolve, an issue each (`unresolved_reference`). A kind the
 * resolvers do not mention resolves NOTHING: an executor states what it has.
 */
export const unresolvedReferences = (
  doc: PipelineDocument,
  resolvers: PipelineResolvers,
): PipelineFormatIssue[] => {
  const has = Object.fromEntries(
    (Object.keys(KEY) as PipelineReferenceKind[]).map((k) => [k, asPredicate(resolvers[KEY[k]])]),
  ) as Record<PipelineReferenceKind, (name: string) => boolean>
  return pipelineReferences(doc)
    .filter((r) => !has[r.kind](r.name))
    .map((r) => ({
      path: r.path,
      code: 'unresolved_reference' as const,
      message: `node "${r.nodeId}": ${WORD[r.kind]} "${r.name}" is not available on this executor`,
    }))
}
