// What a node's ticked tools add to its agent's config in the in-browser mode, as a pure function
// (tests/node-tools.test.ts): "Generate images" -> `media` (the core's generate_image) on the
// person's image model, writing into the node's image folder of the workspace; "Web search" ->
// `search` (the core's web_search through Gemini grounding, the Google key named in the vault);
// and, for EVERY node, the approval rule that makes `deploy` a question to the person - merged so
// that nothing a node or a mode says can turn it off.
import type { BrowserAgentConfig } from '@dudko.dev/agent-web'
import { nodeAgentSettingsOf } from '@dudko.dev/agent-web-ui/pipeline-format'
import { DEPLOY_RULES } from './deploy.ts'

/**
 * What a node's agent runs with when its `settings.agent` says nothing. A node of a pipeline
 * writes files - a whole page in ONE tool call - so the core's default output cap (a share of the
 * window: 1,200 tokens at 128k) cut those calls off, and nothing was written. 16,000 fits a page
 * and every hosted model's output limit; the plan's steps get room for a write, a check and a fix.
 * A model ON the device keeps the core's defaults: its window is a few thousand tokens.
 */
export const NODE_AGENT_DEFAULTS = { maxOutputTokens: 16_000, maxSteps: 8 } as const

/**
 * The time limit of one step of a node's agent (the core's `chatTimeoutMs`, which for the executor
 * bounds a WHOLE step: its rounds and its tool calls). The core's 120 s is a hang watchdog for a
 * chat turn; a node's step reads the workspace and then writes a page of thousands of tokens, and a
 * model writing ~100 tokens a second was stopped in the middle of that write - the call never
 * ran, and the node said "written" from its plan. Ten minutes still ends a hang; Stop ends it now.
 */
export const NODE_STEP_TIMEOUT_MS = 600_000

/**
 * A node's agent settings (`settings.agent`) as the core's config: the defaults where unset. The
 * executor applies the same fields and cap (`examples/pipelines/src/agent-settings.ts`): change both.
 */
export const agentSettingsConfig = (
  settings: Record<string, unknown> | undefined,
  onDevice: boolean,
): Partial<BrowserAgentConfig> => {
  const a = nodeAgentSettingsOf(settings)
  const out: Partial<BrowserAgentConfig> = { chatTimeoutMs: NODE_STEP_TIMEOUT_MS }
  // A node that thinks keeps the core's rule (no cap of ours: reasoning counts against it).
  const thinks = a.thinking !== undefined && a.thinking !== 'off'
  const cap =
    a.maxOutputTokens ?? (onDevice || thinks ? undefined : NODE_AGENT_DEFAULTS.maxOutputTokens)
  if (cap !== undefined) out.limits = { perCall: { executor: cap, synthesizer: cap } }
  const steps = a.maxSteps ?? (onDevice ? undefined : NODE_AGENT_DEFAULTS.maxSteps)
  if (steps !== undefined) out.maxStepsPerTask = steps
  // `off` is the core's explicit 'none' (`false` would be "the provider's default": a model that
  // reasons by default would go on reasoning).
  if (a.thinking) out.thinking = a.thinking === 'off' ? 'none' : a.thinking
  if (a.temperature !== undefined) out.temperature = a.temperature
  if (a.planning !== undefined) out.planning = a.planning
  if (a.synthesize !== undefined) out.synthesize = a.synthesize
  return out
}

/**
 * The folder of the workspace a node's generated images are written to: its
 * `settings.imageFolder` (absolute, nothing that climbs out), else /images.
 */
export const imageFolderOf = (settings: Record<string, unknown> | undefined): string => {
  const raw = settings?.imageFolder
  if (typeof raw !== 'string') return '/images'
  const parts = raw.replace(/\\/g, '/').split('/').filter(Boolean)
  if (!parts.length || parts.some((p) => p === '..' || p === '.')) return '/images'
  return `/${parts.join('/')}`
}

export interface NodeToolContext {
  /** The image model, when an image-capable key is saved. */
  imageModel?: NonNullable<BrowserAgentConfig['media']>['imageModel']
  /** The workspace the images go to. */
  files?: NonNullable<BrowserAgentConfig['media']>['files']
  /** Web search through Gemini grounding: the Google key's vault ref and the store. */
  search?: { credentialRef: string; model: string; credentials: BrowserAgentConfig['credentials'] }
  /** The node runs on a model ON this device (a small window): the core's defaults are kept. */
  onDevice?: boolean
  /** Answers the deploy question (the person's card). */
  onApproval: NonNullable<NonNullable<BrowserAgentConfig['toolApproval']>['onRequest']>
  /** The files of the nodes that may run at the same time as this one (`concurrentOutputsOf`). */
  foreignOutputs?: ReadonlyMap<string, string>
}

export const configureNode = (
  config: BrowserAgentConfig,
  node: { tools?: string[]; settings?: Record<string, unknown> },
  ctx: NodeToolContext,
): BrowserAgentConfig => {
  const tools = node.tools ?? []
  const agent = agentSettingsConfig(node.settings, ctx.onDevice === true)
  const out: BrowserAgentConfig = {
    ...config,
    ...agent,
    ...(agent.limits
      ? {
          limits: {
            ...config.limits,
            perCall: { ...config.limits?.perCall, ...agent.limits.perCall },
          },
        }
      : {}),
    toolApproval: {
      ...config.toolApproval,
      mode: config.toolApproval?.mode ?? 'autopilot',
      // Last, so a rule of the base config cannot loosen it.
      rules: { ...config.toolApproval?.rules, ...DEPLOY_RULES },
      onRequest: ctx.onApproval,
      // The person decides in their own time: no bound but the run's own stop.
      timeoutMs: 0,
    },
  }
  // A node that names its thinking means every call of it: per-stage entries of the base config
  // (`stageThinking`, which win over `thinking` in the core) would quietly override it. The
  // executor does the same (`examples/pipelines/src/agent-settings.ts`).
  if (agent.thinking !== undefined) delete out.stageThinking
  if (out.tools && ctx.foreignOutputs?.size) {
    out.tools = guardConcurrentWrites(out.tools, ctx.foreignOutputs)
  }
  if (tools.includes('images') && ctx.imageModel && ctx.files) {
    out.media = {
      imageModel: ctx.imageModel,
      files: ctx.files,
      folder: imageFolderOf(node.settings),
    }
  }
  if (tools.includes('search') && ctx.search) {
    out.search = {
      provider: 'google',
      credentialRef: ctx.search.credentialRef,
      model: ctx.search.model,
    }
    out.credentials = ctx.search.credentials
  }
  return out
}

/** The most files a node may declare it writes (`settings.outputs`). */
export const MAX_NODE_OUTPUTS = 20

/**
 * The files a node must leave in the workspace (`settings.outputs`): absolute paths, normalised,
 * nothing that climbs out, each once, at most MAX_NODE_OUTPUTS. Anything else is dropped - a
 * definition is not trusted, and this only ever adds a check.
 */
export const nodeOutputsOf = (settings: Record<string, unknown> | undefined): string[] => {
  const raw = settings?.outputs
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string' || item.length > 300) continue
    const parts = item.replace(/\\/g, '/').split('/').filter(Boolean)
    if (!parts.length || parts.some((p) => p === '..' || p === '.')) continue
    const path = `/${parts.join('/')}`
    if (!out.includes(path)) out.push(path)
    if (out.length >= MAX_NODE_OUTPUTS) break
  }
  return out
}

/** What the check reads of the workspace: a file's size, or nothing. */
export interface OutputSource {
  read(path: string): Promise<{ size?: number; content?: string } | undefined>
}

/**
 * The core's `checkNode` for the Studio: every file of the node's `settings.outputs` must be in the
 * workspace and not empty. A node's answer is the model's account of its work - "both files
 * written and verified" was said of files that were never written -; this is the fact, and the
 * node is asked again with it (the core's `checkRetries`), then it goes under the node's output
 * for the review to read.
 */
export const checkNodeOutputs = async (
  files: OutputSource,
  node: { settings?: Record<string, unknown> },
): Promise<string[]> => {
  const problems: string[] = []
  for (const path of nodeOutputsOf(node.settings)) {
    const f = await files.read(path).catch(() => undefined)
    const empty = f !== undefined && (f.size === 0 || f.content === '')
    if (f && !empty) continue
    problems.push(
      `"${path}" ${f ? 'is empty' : 'is not in the workspace (fs_list does not list it)'}: write it with fs_write - a long file in parts (the first call writes its beginning, each next one adds a part of at most ~150 lines with append: true) - then fs_list to see it is there.`,
    )
  }
  return problems
}

/**
 * For each node, the files declared (`settings.outputs`) by the OTHER nodes that may run at the
 * same time as it - neither reaches the other along the edges, so the engine can run them in one
 * wave: path -> the owner's name. A file the node declares itself is never in its map (the support
 * desks all append to one replies file they each declare). On a real model a Russian translator,
 * sent back with a finding about the German and Spanish files, rewrote both while their own
 * translators wrote them: the last write won, and the German checker judged the wrong text.
 */
export const concurrentOutputsOf = (definition: {
  nodes: { id: string; name?: string; settings?: Record<string, unknown> }[]
  edges: { from: string; to: string }[]
}): Map<string, Map<string, string>> => {
  const next = new Map<string, string[]>()
  for (const e of definition.edges) next.set(e.from, [...(next.get(e.from) ?? []), e.to])
  const reach = new Map<string, Set<string>>()
  const reaches = (from: string, to: string): boolean => {
    let seen = reach.get(from)
    if (!seen) {
      seen = new Set<string>()
      const queue = [from]
      while (queue.length) {
        for (const n of next.get(queue.pop() as string) ?? []) {
          if (!seen.has(n)) {
            seen.add(n)
            queue.push(n)
          }
        }
      }
      reach.set(from, seen)
    }
    return seen.has(to)
  }
  const out = new Map<string, Map<string, string>>()
  for (const node of definition.nodes) {
    const own = new Set(nodeOutputsOf(node.settings))
    const foreign = new Map<string, string>()
    for (const other of definition.nodes) {
      if (other.id === node.id || reaches(node.id, other.id) || reaches(other.id, node.id)) continue
      for (const path of nodeOutputsOf(other.settings)) {
        if (!own.has(path) && !foreign.has(path)) foreign.set(path, other.name ?? other.id)
      }
    }
    if (foreign.size) out.set(node.id, foreign)
  }
  return out
}

const normalisedPath = (raw: unknown): string =>
  typeof raw === 'string' ? `/${raw.replace(/\\/g, '/').split('/').filter(Boolean).join('/')}` : ''

/**
 * The workspace tools of a node with the writes into another running node's files refused
 * (`concurrentOutputsOf`): `fs_write` and `fs_delete` of such a path fail with a reason the model
 * reads; reading them, and every other file, is as before. The tools keep their own properties
 * (the file binding the runner reads) - only `execute` is wrapped.
 */
export const guardConcurrentWrites = <T extends Record<string, unknown>>(
  tools: T,
  foreign: ReadonlyMap<string, string> | undefined,
): T => {
  if (!foreign?.size) return tools
  const out: Record<string, unknown> = { ...tools }
  for (const [name, t] of Object.entries(tools)) {
    if (!/(^|_)(write|delete)$/.test(name) || !t || typeof t !== 'object') continue
    const execute = (t as { execute?: (input: unknown, options: unknown) => unknown }).execute
    if (typeof execute !== 'function') continue
    const copy = Object.create(
      Object.getPrototypeOf(t) as object,
      Object.getOwnPropertyDescriptors(t),
    ) as { execute: typeof execute }
    copy.execute = async (input: unknown, options: unknown) => {
      const path = normalisedPath((input as { path?: unknown } | undefined)?.path)
      const owner = foreign.get(path)
      if (owner !== undefined) {
        throw new Error(
          `"${path}" is the work of "${owner}", a step that runs at the same time as this one: leave it to that step - write only your own files.`,
        )
      }
      return execute.call(t, input, options)
    }
    out[name] = copy
  }
  return out as T
}
