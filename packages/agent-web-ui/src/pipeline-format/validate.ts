// The validator of a pipeline document: every problem at once, each with a JSON Pointer, a stable
// code and a sentence a person can act on. It checks the FORMAT (shapes, names, bounds, unknown
// properties), the graph's references (the entry, the edges' ends, route conditions against the
// source's routes, unique ids) and that no string holds a secret value. The engine's own rules
// (cycles, the `otherwise` rule, a pattern's program size, ...) are the core's `validatePipeline`,
// run on `documentToDefinition(document)` - the executor and the editor run both.
//
// Untrusted input: every value is checked for its type before it is read, lengths and counts are
// bounded, nothing is evaluated. No imports but this entry's own modules.
import { nodeAgentSettingsProblems } from './agent-settings.js'
import { isSecretKey, SECRET_NAME, secretKindOf, type SecretKind } from './secrets.js'
import {
  PIPELINE_FORMAT,
  PIPELINE_SCHEMA_VERSION,
  type PipelineDocument,
  type PipelineFormatIssue,
  type PipelineFormatIssueCode,
} from './types.js'

/** The bounds of a document (the engine's own where it has one). */
export const PIPELINE_FORMAT_LIMITS = {
  maxNodes: 200,
  maxEdges: 1000,
  maxRoutes: 20,
  maxNamesPerList: 100,
  maxSecretsPerNode: 50,
  maxNodeVisits: 100,
  maxRuns: 1000,
  titleChars: 200,
  descriptionChars: 2000,
  instructionsChars: 20_000,
  routeLabelChars: 100,
  conditionTextChars: 500,
  settingsChars: 20_000,
  settingsDepth: 8,
} as const

export const PIPELINE_NAME_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/
export const PIPELINE_NODE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
export const PIPELINE_EDGE_ID_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/
export const PIPELINE_TOOL_NAME_PATTERN = /^[A-Za-z0-9_.-]{1,128}$/
export const PIPELINE_SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
export const PIPELINE_MODEL_PATTERN = /^[A-Za-z0-9._:/@-]{1,200}$/

export type PipelineDocumentValidation =
  | { ok: true; document: PipelineDocument; errors: [] }
  | { ok: false; errors: PipelineFormatIssue[] }

const SECRET_WORDS: Record<SecretKind, string> = {
  'api-key': 'an API key',
  'private-key': 'a private key',
  jwt: 'a signed token (JWT)',
  credential: 'a bearer or basic credential',
  assignment: 'a secret assigned to a name (key=value)',
  'random-token': 'a random token',
}

// JSON Pointer escaping (RFC 6901).
const seg = (key: string | number): string =>
  `/${String(key).replace(/~/g, '~0').replace(/\//g, '~1')}`

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const kindOfValue = (v: unknown): string =>
  v === null ? 'null' : Array.isArray(v) ? 'an array' : `a ${typeof v}`

class Collector {
  readonly issues: PipelineFormatIssue[] = []
  add(path: string, code: PipelineFormatIssueCode, message: string): void {
    // A broken document can produce thousands; the first few hundred say enough.
    if (this.issues.length < 500) this.issues.push({ path, code, message })
  }
  // A string, present: its type, length and (optionally) pattern, and no secret in it.
  string(
    path: string,
    v: unknown,
    o: { max?: number; pattern?: RegExp; patternText?: string; min?: number } = {},
  ): v is string {
    if (typeof v !== 'string') {
      this.add(path, 'type', `must be a string, not ${kindOfValue(v)}`)
      return false
    }
    const min = o.min ?? 0
    if (v.length < min) {
      this.add(path, 'required', 'must not be empty')
      return false
    }
    if (o.max !== undefined && v.length > o.max) {
      this.add(path, 'too_long', `must be at most ${o.max} characters (it has ${v.length})`)
      return false
    }
    if (o.pattern && !o.pattern.test(v)) {
      this.add(path, 'pattern', `must match ${o.patternText ?? String(o.pattern)}`)
      return false
    }
    this.secret(path, v)
    return true
  }
  secret(path: string, v: string): void {
    const kind = secretKindOf(v)
    if (kind) {
      this.add(
        path,
        'secret_value',
        `looks like it holds ${SECRET_WORDS[kind]}: never put a secret value in a definition - ` +
          'store it in the executor and reference it by name (a node’s "secrets", or ' +
          '{ "$secret": "NAME" } in its settings)',
      )
    }
  }
  known(path: string, v: Record<string, unknown>, allowed: readonly string[]): void {
    for (const key of Object.keys(v)) {
      if (!allowed.includes(key)) {
        this.add(`${path}${seg(key)}`, 'unknown_property', `"${key}" is not a property here`)
      }
    }
  }
  int(path: string, v: unknown, min: number, max: number): void {
    if (typeof v !== 'number' || !Number.isInteger(v)) {
      this.add(path, 'type', `must be an integer, not ${kindOfValue(v)}`)
    } else if (v < min || v > max) {
      this.add(path, 'range', `must be between ${min} and ${max}`)
    }
  }
  names(
    path: string,
    v: unknown,
    max: number,
    pattern: RegExp,
    what: string,
  ): string[] | undefined {
    if (!Array.isArray(v)) {
      this.add(path, 'type', `must be an array of ${what}, not ${kindOfValue(v)}`)
      return undefined
    }
    if (v.length > max) {
      this.add(path, 'too_many', `at most ${max} ${what}`)
      return undefined
    }
    const seen = new Set<string>()
    v.forEach((name, i) => {
      if (this.string(`${path}${seg(i)}`, name, { pattern, patternText: String(pattern) })) {
        if (seen.has(name)) this.add(`${path}${seg(i)}`, 'duplicate', `"${name}" is listed twice`)
        seen.add(name)
      }
    })
    return v.filter((n): n is string => typeof n === 'string')
  }
}

const ROOT_KEYS = [
  '$schema',
  'format',
  'schemaVersion',
  'name',
  'title',
  'description',
  'entry',
  'limits',
  'nodes',
  'edges',
] as const
const NODE_KEYS = [
  'id',
  'name',
  'instructions',
  'model',
  'tools',
  'mcpServers',
  'skills',
  'secrets',
  'routes',
  'join',
  'settings',
  'position',
] as const
const EDGE_KEYS = ['id', 'from', 'to', 'when'] as const

/** `{ "$secret": "NAME" }` - a reference to a secret of the executor's store. */
export const isSecretRef = (v: unknown): v is { $secret: string } =>
  isObject(v) && Object.keys(v).length === 1 && typeof v.$secret === 'string'

const checkSettings = (c: Collector, path: string, v: unknown): void => {
  if (!isObject(v)) {
    c.add(path, 'type', `must be an object, not ${kindOfValue(v)}`)
    return
  }
  let size = 0
  try {
    size = JSON.stringify(v).length
  } catch {
    c.add(path, 'type', 'must be plain JSON')
    return
  }
  if (size > PIPELINE_FORMAT_LIMITS.settingsChars) {
    c.add(
      path,
      'too_long',
      `must be at most ${PIPELINE_FORMAT_LIMITS.settingsChars} characters of JSON`,
    )
    return
  }
  const walk = (p: string, value: unknown, depth: number, key: string | undefined): void => {
    if (depth > PIPELINE_FORMAT_LIMITS.settingsDepth) {
      c.add(p, 'too_many', `nested deeper than ${PIPELINE_FORMAT_LIMITS.settingsDepth} levels`)
      return
    }
    if (isSecretRef(value)) {
      if (!SECRET_NAME.test(value.$secret)) {
        c.add(`${p}/$secret`, 'pattern', `a secret's name must match ${String(SECRET_NAME)}`)
      }
      return
    }
    if (isObject(value) && '$secret' in value) {
      c.add(p, 'type', 'a secret reference is exactly { "$secret": "NAME" }')
      return
    }
    if (typeof value === 'string') {
      if (key !== undefined && isSecretKey(key) && value.length > 0) {
        c.add(
          p,
          'secret_value',
          `"${key}" names a secret: give { "$secret": "NAME" } here, never the value`,
        )
        return
      }
      c.secret(p, value)
    } else if (typeof value === 'number') {
      if (!Number.isFinite(value)) c.add(p, 'type', 'must be a finite number')
    } else if (Array.isArray(value)) {
      value.forEach((x, i) => walk(`${p}${seg(i)}`, x, depth + 1, key))
    } else if (isObject(value)) {
      for (const [k, x] of Object.entries(value)) {
        c.secret(`${p}${seg(k)}`, k)
        walk(`${p}${seg(k)}`, x, depth + 1, k)
      }
    } else if (typeof value !== 'boolean' && value !== null) {
      c.add(p, 'type', `must be JSON, not ${kindOfValue(value)}`)
    }
  }
  for (const [k, x] of Object.entries(v)) {
    c.secret(`${path}${seg(k)}`, k)
    walk(`${path}${seg(k)}`, x, 1, k)
  }
  // `agent`: the node's agent settings (agent-settings.ts), a shape of their own.
  for (const [key, message] of nodeAgentSettingsProblems(v.agent)) {
    const code =
      key === ''
        ? 'type'
        : message.startsWith('is not')
          ? 'unknown_property'
          : key === 'thinking'
            ? 'enum'
            : key === 'planning' || key === 'synthesize'
              ? 'type'
              : 'range'
    c.add(`${path}/agent${key === '' ? '' : seg(key)}`, code, message)
  }
}

const checkCondition = (
  c: Collector,
  path: string,
  v: unknown,
  routesOfSource: Set<string> | undefined,
): void => {
  if (!isObject(v)) {
    c.add(path, 'type', `must be an object, not ${kindOfValue(v)}`)
    return
  }
  const kind = v.kind
  switch (kind) {
    case 'always':
    case 'otherwise':
      c.known(path, v, ['kind'])
      return
    case 'contains':
      c.known(path, v, ['kind', 'text', 'caseSensitive'])
      c.string(`${path}/text`, v.text, { min: 1, max: PIPELINE_FORMAT_LIMITS.conditionTextChars })
      if (v.caseSensitive !== undefined && typeof v.caseSensitive !== 'boolean') {
        c.add(`${path}/caseSensitive`, 'type', 'must be true or false')
      }
      return
    case 'matches':
      c.known(path, v, ['kind', 'pattern', 'flags'])
      c.string(`${path}/pattern`, v.pattern, {
        min: 1,
        max: PIPELINE_FORMAT_LIMITS.conditionTextChars,
      })
      if (v.flags !== undefined) {
        c.string(`${path}/flags`, v.flags, {
          max: 4,
          pattern: /^[imsu]{0,4}$/,
          patternText: 'up to one each of i, m, s, u',
        }) &&
          new Set(v.flags).size !== v.flags.length &&
          c.add(`${path}/flags`, 'pattern', 'must match up to one each of i, m, s, u')
      }
      return
    case 'route':
      c.known(path, v, ['kind', 'label'])
      if (
        c.string(`${path}/label`, v.label, { min: 1, max: PIPELINE_FORMAT_LIMITS.routeLabelChars })
      ) {
        if (routesOfSource && !routesOfSource.has(v.label)) {
          c.add(
            `${path}/label`,
            'unknown_route',
            `the source node has no route "${v.label}" (its routes: ${[...routesOfSource].join(', ') || 'none'})`,
          )
        }
      }
      return
    default:
      c.add(`${path}/kind`, 'enum', 'must be one of always, contains, matches, route, otherwise')
  }
}

/**
 * Check a pipeline document. `ok: true` hands back the same object, typed; otherwise every issue
 * found (at most 500), in document order.
 */
export const validatePipelineDocument = (input: unknown): PipelineDocumentValidation => {
  const c = new Collector()
  const L = PIPELINE_FORMAT_LIMITS
  if (!isObject(input)) {
    c.add('', 'not_an_object', `a pipeline document is a JSON object, not ${kindOfValue(input)}`)
    return { ok: false, errors: c.issues }
  }
  const d = input
  if (d.format !== PIPELINE_FORMAT) {
    c.add('/format', 'format', `must be "${PIPELINE_FORMAT}"`)
  }
  if (d.schemaVersion !== PIPELINE_SCHEMA_VERSION) {
    c.add(
      '/schemaVersion',
      'schema_version',
      typeof d.schemaVersion === 'number' && d.schemaVersion > PIPELINE_SCHEMA_VERSION
        ? `schema version ${d.schemaVersion} is newer than this reader knows (${PIPELINE_SCHEMA_VERSION}): update the editor or the executor`
        : `must be ${PIPELINE_SCHEMA_VERSION}`,
    )
  }
  // Wrong format or version: the rest is not this format; say only that.
  if (c.issues.length) return { ok: false, errors: c.issues }
  c.known('', d, ROOT_KEYS)
  if (d.$schema !== undefined) c.string('/$schema', d.$schema, { max: 500 })
  if (d.name === undefined) c.add('/name', 'required', 'a pipeline needs a name')
  else
    c.string('/name', d.name, {
      pattern: PIPELINE_NAME_PATTERN,
      patternText: 'lowercase letters, digits, "_" and "-", starting with a letter (at most 64)',
    })
  if (d.title !== undefined) c.string('/title', d.title, { max: L.titleChars })
  if (d.description !== undefined)
    c.string('/description', d.description, { max: L.descriptionChars })
  if (d.limits !== undefined) {
    if (!isObject(d.limits)) c.add('/limits', 'type', 'must be an object')
    else {
      c.known('/limits', d.limits, ['maxNodeVisits', 'maxRuns', 'onLimit'])
      if (d.limits.maxNodeVisits !== undefined)
        c.int('/limits/maxNodeVisits', d.limits.maxNodeVisits, 1, L.maxNodeVisits)
      if (d.limits.maxRuns !== undefined) c.int('/limits/maxRuns', d.limits.maxRuns, 1, L.maxRuns)
      if (
        d.limits.onLimit !== undefined &&
        d.limits.onLimit !== 'continue' &&
        d.limits.onLimit !== 'stop'
      )
        c.add('/limits/onLimit', 'enum', 'must be "continue" or "stop"')
    }
  }

  // Nodes.
  const routes = new Map<string, Set<string>>()
  const nodeIds = new Set<string>()
  if (!Array.isArray(d.nodes)) {
    c.add('/nodes', d.nodes === undefined ? 'required' : 'type', 'must be an array of nodes')
  } else if (d.nodes.length === 0) {
    c.add('/nodes', 'required', 'a pipeline needs at least one node')
  } else if (d.nodes.length > L.maxNodes) {
    c.add('/nodes', 'too_many', `at most ${L.maxNodes} nodes`)
  } else {
    d.nodes.forEach((n, i) => {
      const p = `/nodes${seg(i)}`
      if (!isObject(n)) {
        c.add(p, 'type', `a node is an object, not ${kindOfValue(n)}`)
        return
      }
      c.known(p, n, NODE_KEYS)
      if (n.id === undefined) c.add(`${p}/id`, 'required', 'a node needs an id')
      else if (
        c.string(`${p}/id`, n.id, {
          pattern: PIPELINE_NODE_ID_PATTERN,
          patternText: 'letters, digits, "_" and "-" (1 to 64)',
        })
      ) {
        if (nodeIds.has(n.id)) c.add(`${p}/id`, 'duplicate', `node id "${n.id}" is used twice`)
        nodeIds.add(n.id)
      }
      if (n.name !== undefined) c.string(`${p}/name`, n.name, { max: L.titleChars })
      if (n.instructions !== undefined)
        c.string(`${p}/instructions`, n.instructions, { max: L.instructionsChars })
      if (n.model !== undefined)
        c.string(`${p}/model`, n.model, {
          pattern: PIPELINE_MODEL_PATTERN,
          patternText: 'a model id',
        })
      if (n.tools !== undefined)
        c.names(`${p}/tools`, n.tools, L.maxNamesPerList, PIPELINE_TOOL_NAME_PATTERN, 'tool names')
      if (n.mcpServers !== undefined)
        c.names(
          `${p}/mcpServers`,
          n.mcpServers,
          L.maxNamesPerList,
          PIPELINE_SERVER_NAME_PATTERN,
          'MCP server names',
        )
      if (n.skills !== undefined)
        c.names(
          `${p}/skills`,
          n.skills,
          L.maxNamesPerList,
          PIPELINE_TOOL_NAME_PATTERN,
          'skill names',
        )
      if (n.secrets !== undefined)
        c.names(`${p}/secrets`, n.secrets, L.maxSecretsPerNode, SECRET_NAME, 'secret names')
      if (n.routes !== undefined) {
        if (!Array.isArray(n.routes)) c.add(`${p}/routes`, 'type', 'must be an array of routes')
        else if (n.routes.length > L.maxRoutes)
          c.add(`${p}/routes`, 'too_many', `at most ${L.maxRoutes} routes`)
        else {
          const labels = new Set<string>()
          n.routes.forEach((r, j) => {
            const rp = `${p}/routes${seg(j)}`
            if (!isObject(r)) {
              c.add(rp, 'type', 'a route is an object { label, description? }')
              return
            }
            c.known(rp, r, ['label', 'description'])
            if (c.string(`${rp}/label`, r.label, { min: 1, max: L.routeLabelChars })) {
              if (labels.has(r.label)) c.add(`${rp}/label`, 'duplicate', `route "${r.label}" twice`)
              labels.add(r.label)
            }
            if (r.description !== undefined)
              c.string(`${rp}/description`, r.description, { max: L.descriptionChars })
          })
          if (typeof n.id === 'string') routes.set(n.id, labels)
        }
      }
      if (n.join !== undefined && n.join !== 'all' && n.join !== 'any')
        c.add(`${p}/join`, 'enum', 'must be "all" or "any"')
      if (n.settings !== undefined) checkSettings(c, `${p}/settings`, n.settings)
      if (n.position !== undefined) {
        const pos = n.position
        if (
          !isObject(pos) ||
          typeof pos.x !== 'number' ||
          typeof pos.y !== 'number' ||
          !Number.isFinite(pos.x) ||
          !Number.isFinite(pos.y)
        ) {
          c.add(`${p}/position`, 'type', 'must be { x, y } with finite numbers')
        } else c.known(`${p}/position`, pos, ['x', 'y'])
      }
    })
  }

  if (d.entry === undefined) c.add('/entry', 'required', 'a pipeline needs an entry node')
  else if (c.string('/entry', d.entry, { min: 1, max: 64 }) && Array.isArray(d.nodes)) {
    if (nodeIds.size && !nodeIds.has(d.entry))
      c.add('/entry', 'unknown_node', `there is no node "${d.entry}"`)
  }

  // Edges.
  if (!Array.isArray(d.edges)) {
    c.add('/edges', d.edges === undefined ? 'required' : 'type', 'must be an array of edges')
  } else if (d.edges.length > L.maxEdges) {
    c.add('/edges', 'too_many', `at most ${L.maxEdges} edges`)
  } else {
    const edgeIds = new Set<string>()
    d.edges.forEach((e, i) => {
      const p = `/edges${seg(i)}`
      if (!isObject(e)) {
        c.add(p, 'type', `an edge is an object, not ${kindOfValue(e)}`)
        return
      }
      c.known(p, e, EDGE_KEYS)
      if (e.id === undefined) c.add(`${p}/id`, 'required', 'an edge needs an id')
      else if (
        c.string(`${p}/id`, e.id, {
          pattern: PIPELINE_EDGE_ID_PATTERN,
          patternText: 'letters, digits, ".", "_" and "-" (1 to 64)',
        })
      ) {
        if (edgeIds.has(e.id)) c.add(`${p}/id`, 'duplicate', `edge id "${e.id}" is used twice`)
        edgeIds.add(e.id)
      }
      for (const end of ['from', 'to'] as const) {
        if (e[end] === undefined) c.add(`${p}/${end}`, 'required', `an edge needs "${end}"`)
        else if (c.string(`${p}/${end}`, e[end], { min: 1, max: 64 }) && nodeIds.size) {
          if (!nodeIds.has(e[end] as string))
            c.add(`${p}/${end}`, 'unknown_node', `there is no node "${e[end] as string}"`)
        }
      }
      if (e.when !== undefined) {
        const source = typeof e.from === 'string' ? e.from : undefined
        checkCondition(
          c,
          `${p}/when`,
          e.when,
          source && nodeIds.has(source) ? (routes.get(source) ?? new Set()) : undefined,
        )
      }
    })
  }

  return c.issues.length
    ? { ok: false, errors: c.issues }
    : { ok: true, document: input as unknown as PipelineDocument, errors: [] }
}

/** One line per issue: `/nodes/0/id: must match ...`. */
export const formatPipelineIssues = (issues: readonly PipelineFormatIssue[]): string =>
  issues.map((i) => `${i.path || '(document)'}: ${i.message}`).join('\n')
