import type { BrowserAgentConfig, IDynamicSubagentsConfig } from '@dudko.dev/agent-web'
import { toolRunContextOf } from '@dudko.dev/agent-web'
import type { Tool } from 'ai'
import { DEFAULT_WINDOW } from '../models/families.ts'
import { COMPACT_WINDOW } from './instructions.ts'
import { acrossPicks, providerPicks, type ProviderListing } from '../models/rank.ts'
import {
  isServerProvider,
  kindOf,
  serverIdOf,
  type ModelInfo,
  type ProviderId,
  type ProviderKind,
} from '../providers/types.ts'

/**
 * Helpers on other providers' models, on the agent's request: the core's subagent tool
 * (`createSubagentTool`) with one PROFILE per model the agent may hand a task to - `deep` (the
 * strongest model of all the connected providers), `fast` (the cheapest capable one) and one per
 * provider (`claude`, `gemini`, `gpt`, ...: its smart model). The agent picks one by name and its
 * description; the person can ask for one ("ask Claude to review this"). Mounted only with more
 * than one provider connected: with one there is no other model to ask.
 *
 * Bounded, conservatively (`HELPER_LIMITS`): a helper cannot start helpers (its config has no
 * subagent tool and no `subagents`), at most `perRun` of them per answer, `maxConcurrent` at
 * once, each with a small loop, a token budget and a time limit; its tokens are charged to the
 * run. Its only tools are the run's own, given as the subagent tool's HOST tools: every call goes
 * through the run's consent gate (the person's mode and rules) - so its own gate lets everything
 * through to that one. It works on the same workspace. Each helper's model is built with its own
 * provider's key (`agent/build.ts`), like the roles'.
 */

/** The tool's name (in the run's tool set). */
export const HELPER_TOOL = 'ask_model'

export const HELPER_LIMITS = {
  /** Helpers one answer may start (refused after that, in words the agent reads). */
  perRun: 4,
  /** Running at once; more wait. */
  maxConcurrent: 2,
  /** One helper's time (not counting a person's answer to a consent card). */
  timeoutMs: 180_000,
  /** The text handed back to the agent. */
  outputMaxChars: 8_000,
  /** The helper's own loop. */
  maxIterations: 4,
  maxPlanSteps: 4,
  maxRevisions: 1,
  maxToolCalls: 12,
  /** Input + output tokens of one helper. */
  maxTotalTokens: 200_000,
} as const

/** The short name a provider's profile has: what a person and the agent call its models. */
export const PROVIDER_HANDLE: Record<ProviderKind, string> = {
  google: 'gemini',
  anthropic: 'claude',
  openai: 'gpt',
  openrouter: 'openrouter',
  deepseek: 'deepseek',
  qwen: 'qwen',
  kimi: 'kimi',
  'cloudflare-gateway': 'cloudflare',
  local: 'local',
  webllm: 'device',
}

/**
 * A provider's handle: the kind's, and for each of the person's servers `local-<its id>` - two
 * servers never share one (the profile's description names the server by the person's name).
 */
export const handleOf = (provider: ProviderId): string =>
  isServerProvider(provider)
    ? `${PROVIDER_HANDLE.local}-${serverIdOf(provider)}`
    : PROVIDER_HANDLE[kindOf(provider)]

/** The vendor's own name for its models, in a profile's description. */
const VENDOR: Record<ProviderKind, string> = {
  google: 'Gemini',
  anthropic: 'Claude',
  openai: 'GPT',
  openrouter: 'OpenRouter',
  deepseek: 'DeepSeek',
  qwen: 'Qwen',
  kimi: 'Kimi',
  'cloudflare-gateway': 'Cloudflare',
  local: "the person's own server",
  webllm: 'a model on this device',
}

/** One model the agent may hand a task to. */
export interface HelperProfile {
  name: string
  provider: ProviderId
  model: ModelInfo
  /** For the agent: when to pick it (English, like the core's own tool texts). */
  description: string
}

/**
 * The profiles, from the connected providers' listings (more than one, each able to drive the
 * agent; else none). Pure: the same listings give the same profiles. `label` is a provider's name.
 */
export const helperProfiles = (
  listings: readonly ProviderListing[],
  label: (provider: ProviderId) => string,
): HelperProfile[] => {
  const own = listings
    .map((l) => ({ provider: l.provider, picks: providerPicks(l.provider, l.models) }))
    .filter((p) => p.picks)
  if (own.length < 2) return []
  const across = acrossPicks(listings)
  if (!across) return []
  const vendorOf = (provider: ProviderId) =>
    isServerProvider(provider) ? `${VENDOR.local} "${label(provider)}"` : VENDOR[kindOf(provider)]
  const on = (provider: ProviderId, model: ModelInfo) => `${model.label} (${label(provider)})`
  const out: HelperProfile[] = [
    {
      name: 'deep',
      provider: across.smart.provider,
      model: across.smart.model,
      description: `The strongest model available: ${on(across.smart.provider, across.smart.model)}. For a hard problem, a careful review or a second opinion on something that matters.`,
    },
    {
      name: 'fast',
      provider: across.cheap.provider,
      model: across.cheap.model,
      description: `The cheapest capable model: ${on(across.cheap.provider, across.cheap.model)}. For a quick lookup, a summary or a simple sub-task.`,
    },
  ]
  for (const { provider, picks } of own) {
    const model = picks!.smart.model
    out.push({
      name: handleOf(provider),
      provider,
      model,
      description: `${on(provider, model)}. When the person asks for ${vendorOf(provider)} (e.g. "ask ${vendorOf(provider)} to check this"), or for an independent opinion from another vendor's model.`,
    })
  }
  return out
}

/** What the agent reads about the tool (the profiles are listed after it by the core). */
export const helperDescription = (perRun: number): string =>
  `Hand one self-contained task to another model and get its answer back: a second opinion, a review, a sub-task for a stronger or a cheaper model, or the model the person names. The helper sees only the task you write - put everything it needs in it - and the person's files. At most ${perRun} per answer; use it when another model really helps, not for every step.`
export const HELPER_DESCRIPTION = helperDescription(HELPER_LIMITS.perRun)

/** The helper's system instruction: run-stable, like the agent's own. */
export const HELPER_INSTRUCTION = [
  'You are a helper: another assistant handed you one task, and only that task is what you know.',
  'Do it, and answer with the result itself - complete and plain, for that assistant to use - in the language of the task.',
  "The person's files are there to read (fs_list, fs_read); write one (fs_write) only when the task asks for it: the person is asked first.",
].join(' ')

/**
 * A helper's config: the model of its profile, nothing of its own beyond the loop - no tools (the
 * run's come as host tools, through the run's gate), no sandbox, media, skills, memory, subagents
 * or questions to the person. Its own gate is `autopilot` BECAUSE it has no tool of its own:
 * every tool it can call asks the run's gate inside the call (`createSubagentTool`'s host tools).
 */
export const helperConfig = (
  model: BrowserAgentConfig['model'],
  window: number | undefined,
  /** The model has no native tool calls (a local server's): its loop uses the prompted JSON. */
  prompted = false,
): BrowserAgentConfig => ({
  model,
  ...(prompted ? { toolMode: 'prompted' as const } : {}),
  systemPrompt: HELPER_INSTRUCTION,
  tools: {},
  toolApproval: { mode: 'autopilot' },
  maxIterations: HELPER_LIMITS.maxIterations,
  maxPlanSteps: HELPER_LIMITS.maxPlanSteps,
  maxRevisions: HELPER_LIMITS.maxRevisions,
  maxToolCalls: HELPER_LIMITS.maxToolCalls,
  limits: { maxTotalTokens: HELPER_LIMITS.maxTotalTokens },
  compaction: { auto: true, contextWindowTokens: window ?? DEFAULT_WINDOW },
  clientName: 'agent.dudko.dev/app',
})

/**
 * Helpers the MODEL starts itself (the core's `subagents.dynamic`: its `spawn_subagent` tool), in
 * an ordinary chat, with any number of providers - Settings → Models, "Helper agents"
 * (`settings.subagents`, on unless turned off). A helper runs on the run's own models, with a
 * share of what is left of the run's budget, its tools a subset of the run's (read-only unless the
 * model names more), every call through the run's consent gate (the core's). Conservative for a
 * browser tab - every helper shares the page's thread and the person's keys:
 * - `maxDepth` 1: a helper never starts one of its own (nor `ask_model`: `limitPerRun` refuses it).
 * - `maxChildren` 4: as many as `ask_model` may start per answer (`HELPER_LIMITS.perRun`) - a
 *   chat answer, not a batch job; the core's 8 is for a server.
 * - `maxConcurrent` 2: as `ask_model`'s; two streams at once on one key stay under the providers'
 *   per-minute limits of a free tier, and the tab stays responsive.
 * - `defaultTools` 'read-only': a helper the model gives no tools reads, never writes.
 * - `budgetShare`, `minTokens`, `timeoutMs`: the core's defaults (half of what is left, 2,000
 *   tokens, five minutes) - nothing here asks for other numbers.
 */
export const DYNAMIC_HELPER_LIMITS = {
  maxDepth: 1,
  maxChildren: 4,
  maxConcurrent: 2,
  defaultTools: 'read-only',
} as const satisfies IDynamicSubagentsConfig

/**
 * The run's `subagents`: dynamic helpers when the person has them on (`settings.subagents`) and
 * the run's window is larger than `COMPACT_WINDOW` - a small window (a model on this device, a
 * small server's) gets the compact instruction, and a helper's task, its prompt and its answer
 * would not fit beside it. Otherwise nothing: no `spawn_subagent`, no HELPERS section.
 */
export const dynamicSubagents = (
  on: boolean,
  window: number | undefined,
): Pick<BrowserAgentConfig, 'subagents'> =>
  on && !(window !== undefined && window <= COMPACT_WINDOW)
    ? { subagents: { dynamic: { ...DYNAMIC_HELPER_LIMITS } } }
    : {}

/** The refusal of `ask_model` inside a helper the model started: helpers do not nest. */
export const NO_HELPER_IN_HELPER = `${HELPER_TOOL}: a helper cannot ask another model - answer with what you have, and the assistant that started you can ask one.`

/** The refusal past the per-answer cap: a tool error the agent reads and goes on without. */
export const helpersUsedUp = (max: number): string =>
  `${HELPER_TOOL}: ${max} helpers were already asked in this answer - that is the limit. Carry on with what you have.`

/**
 * The subagent tool, with at most `max` delegations per run (the core bounds how many run AT
 * ONCE, not how many a run starts). Counted per run by the run's id (`toolRunContextOf`); a call
 * past the cap throws before anything starts. A call from inside a helper the model started
 * (`subagents.dynamic`: the context's `subagent`) is refused too - that helper's run has an id of
 * its own, so it would count afresh, and helpers do not nest. The tool is otherwise as given.
 */
export const limitPerRun = <T extends Tool>(tool: T, max: number): T => {
  const execute = (tool as { execute?: (input: unknown, options: unknown) => unknown }).execute
  if (typeof execute !== 'function') return tool
  // The last runs' counts (a run's id is not reused); a few are kept, the oldest go.
  const counts = new Map<string, number>()
  const copy = Object.defineProperties({}, Object.getOwnPropertyDescriptors(tool)) as T
  Object.defineProperty(copy, 'execute', {
    value: async (input: unknown, options: unknown) => {
      const context = toolRunContextOf(options)
      if (context?.subagent) throw new Error(NO_HELPER_IN_HELPER)
      const run = context?.runId ?? ''
      const used = counts.get(run) ?? 0
      if (used >= max) throw new Error(helpersUsedUp(max))
      counts.delete(run)
      counts.set(run, used + 1)
      while (counts.size > 16) counts.delete(counts.keys().next().value!)
      return execute.call(tool, input, options)
    },
    enumerable: true,
    writable: true,
    configurable: true,
  })
  return copy
}
