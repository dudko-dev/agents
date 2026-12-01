// What a node's ticked tools add to its agent's config in the in-browser mode, as a pure function
// (tests/node-tools.test.ts): "Generate images" -> `media` (the core's generate_image) on the
// person's image model, writing into the node's image folder of the workspace; "Web search" ->
// `search` (the core's web_search through Gemini grounding, the Google key named in the vault);
// and, for EVERY node, the approval rule that makes `deploy` a question to the person - merged so
// that nothing a node or a mode says can turn it off.
import type { BrowserAgentConfig } from '@dudko.dev/agent-web'
import { DEPLOY_RULES } from './deploy.ts'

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
  /** Answers the deploy question (the person's card). */
  onApproval: NonNullable<NonNullable<BrowserAgentConfig['toolApproval']>['onRequest']>
}

export const configureNode = (
  config: BrowserAgentConfig,
  node: { tools?: string[]; settings?: Record<string, unknown> },
  ctx: NodeToolContext,
): BrowserAgentConfig => {
  const tools = node.tools ?? []
  const out: BrowserAgentConfig = {
    ...config,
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
