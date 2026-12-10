// A node's agent settings: `settings.agent` of a pipeline node - how the node's agent runs, set in
// an editor and applied by whoever builds the node's agent (Pipeline Studio in the page, an
// executor on a server). Plain data, checked here; imports nothing.
//
//   { "settings": { "agent": { "maxOutputTokens": 16000, "maxSteps": 8, "thinking": "low" } } }
//
// - `maxOutputTokens`: the output cap of ONE model call of the node's steps and of its answer
//   (the core's `limits.perCall.executor` / `.synthesizer`); 0 = no cap of ours. A file the node
//   writes goes into one tool call, so this bounds the largest file it can write at once.
// - `maxSteps`: model rounds (tool calls and their results) within one step of its plan (the
//   core's `maxStepsPerTask`).
// - `thinking`: `off` | `low` | `medium` | `high` | `xhigh` | `max` (the core's `thinking`; `off` =
//   its 'none'). `xhigh` and `max` were added within schema version 1: a widened enum, every
//   document valid before is valid still (an executor older than them refuses them as `enum`).
// - `temperature`: 0-2.
// - `planning`: `false` = the node's agent runs without a planner (the cores' `planning: false`):
//   one step that is the whole task, with every tool the node has - one model call fewer, for a
//   node whose work is a single step. `true` = a plan first, whatever the runner's default is.
// - `synthesize`: `false` = no separate final answer (the cores' `synthesize: false`): what the
//   node's steps said is its output - one model call fewer. `true` = an answer written after the
//   steps, whatever the runner's default is.
// Absent = the runner's defaults. A value of the wrong kind or out of range is refused by the
// format's validator and left out by `nodeAgentSettingsOf`.

export type PipelineNodeThinking = 'off' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export interface PipelineNodeAgentSettings {
  maxOutputTokens?: number
  maxSteps?: number
  thinking?: PipelineNodeThinking
  temperature?: number
  planning?: boolean
  synthesize?: boolean
}

/** The bounds of `settings.agent`. */
export const NODE_AGENT_SETTINGS_LIMITS = {
  maxOutputTokens: 1_000_000,
  maxSteps: 64,
  temperature: 2,
} as const

export const PIPELINE_NODE_THINKING: readonly PipelineNodeThinking[] = [
  'off',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
]

const KEYS = [
  'maxOutputTokens',
  'maxSteps',
  'thinking',
  'temperature',
  'planning',
  'synthesize',
] as const

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const wholeIn = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max

/**
 * What is wrong with a node's `settings.agent`, each as `[key, message]` (key '' for the object
 * itself); empty when it is fine or absent.
 */
export const nodeAgentSettingsProblems = (value: unknown): [string, string][] => {
  if (value === undefined) return []
  if (!isRecord(value)) return [['', 'must be an object']]
  const out: [string, string][] = []
  for (const key of Object.keys(value)) {
    if (!(KEYS as readonly string[]).includes(key)) {
      out.push([key, `is not an agent setting (known: ${KEYS.join(', ')})`])
    }
  }
  const L = NODE_AGENT_SETTINGS_LIMITS
  if ('maxOutputTokens' in value && !wholeIn(value.maxOutputTokens, 0, L.maxOutputTokens)) {
    out.push(['maxOutputTokens', `must be a whole number from 0 (no cap) to ${L.maxOutputTokens}`])
  }
  if ('maxSteps' in value && !wholeIn(value.maxSteps, 1, L.maxSteps)) {
    out.push(['maxSteps', `must be a whole number from 1 to ${L.maxSteps}`])
  }
  if (
    'thinking' in value &&
    !PIPELINE_NODE_THINKING.includes(value.thinking as PipelineNodeThinking)
  ) {
    out.push(['thinking', `must be one of ${PIPELINE_NODE_THINKING.join(', ')}`])
  }
  if (
    'temperature' in value &&
    !(
      typeof value.temperature === 'number' &&
      Number.isFinite(value.temperature) &&
      value.temperature >= 0 &&
      value.temperature <= L.temperature
    )
  ) {
    out.push(['temperature', `must be a number from 0 to ${L.temperature}`])
  }
  for (const key of ['planning', 'synthesize'] as const) {
    if (key in value && typeof value[key] !== 'boolean') out.push([key, 'must be true or false'])
  }
  return out
}

/** A node's agent settings from its `settings`: only the valid fields (never throws). */
export const nodeAgentSettingsOf = (settings: unknown): PipelineNodeAgentSettings => {
  if (!isRecord(settings) || !isRecord(settings.agent)) return {}
  const a = settings.agent
  const bad = new Set(nodeAgentSettingsProblems(a).map(([k]) => k))
  const out: PipelineNodeAgentSettings = {}
  if (typeof a.maxOutputTokens === 'number' && !bad.has('maxOutputTokens'))
    out.maxOutputTokens = a.maxOutputTokens
  if (typeof a.maxSteps === 'number' && !bad.has('maxSteps')) out.maxSteps = a.maxSteps
  if (typeof a.thinking === 'string' && !bad.has('thinking'))
    out.thinking = a.thinking as PipelineNodeThinking
  if (typeof a.temperature === 'number' && !bad.has('temperature')) out.temperature = a.temperature
  if (typeof a.planning === 'boolean') out.planning = a.planning
  if (typeof a.synthesize === 'boolean') out.synthesize = a.synthesize
  return out
}

/**
 * A node's `settings` with its agent settings replaced (an empty one removes `agent`, and an
 * empty `settings` is `undefined`). The other keys are kept as they are.
 */
export const withNodeAgentSettings = <T>(
  settings: Record<string, T> | undefined,
  agent: PipelineNodeAgentSettings,
): Record<string, T> | undefined => {
  const rest: Record<string, T> = { ...(settings ?? {}) }
  delete rest.agent
  const clean: Record<string, unknown> = {}
  for (const key of KEYS) if (agent[key] !== undefined) clean[key] = agent[key]
  if (Object.keys(clean).length) rest.agent = clean as T
  return Object.keys(rest).length ? rest : undefined
}
