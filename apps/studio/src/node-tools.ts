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
 * A node's agent settings (`settings.agent`) as the core's config: the defaults where unset. The
 * executor applies the same fields and cap (`examples/pipelines/src/agent-settings.ts`): change both.
 */
export const agentSettingsConfig = (
  settings: Record<string, unknown> | undefined,
  onDevice: boolean,
): Partial<BrowserAgentConfig> => {
  const a = nodeAgentSettingsOf(settings)
  const out: Partial<BrowserAgentConfig> = {}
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
