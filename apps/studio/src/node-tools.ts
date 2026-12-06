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
