// Which settings are permissions - what the agent may do or spend, or what leaves the device,
// without the person acting each time - and which of two values of one is the stricter. EVERY
// field of `AppSettings` is named here (the type and a test fail for one that is not): null is
// not a permission.
import { BOUNDS, type AgentPrefs, type ModelTunings } from '../agent/tuning.ts'
import type { AppSettings } from '../state/settings.ts'

/** `chosen` where it is strictly stricter than `stored`, else `stored` itself. */
export type Tighten<T> = (stored: T, chosen: T) => T

/** A switch: off is the stricter. */
const off = <T extends boolean | undefined>(stored: T, chosen: T): T =>
  chosen === false ? chosen : stored

/** One of a list, the loosest first. */
const inOrder =
  <T>(...loosestFirst: T[]): Tighten<T> =>
  (stored, chosen) =>
    loosestFirst.indexOf(chosen) > loosestFirst.indexOf(stored) ? chosen : stored

/** The limits of `AgentPrefs` the person sets on what an answer may spend: lower is stricter. */
const BUDGETS = [
  'maxPlanSteps',
  'maxToolCalls',
  'maxIterations',
  'helpersPerRun',
  'maxTotalTokens',
] as const

/**
 * What a budget comes to. Unset is `BOUNDS`' `auto`: the number the core or the app uses then, or
 * 0 where there is no cap at all (tool calls, tokens). A 0 that is SET (helpers) is none.
 */
const limit = (prefs: AgentPrefs | undefined, field: (typeof BUDGETS)[number]): number =>
  prefs?.[field] ?? (BOUNDS[field].auto || Infinity)

/** Budget by budget; the other preferences are no permission and stay as stored. */
const budgets: Tighten<AgentPrefs | undefined> = (stored, chosen) => {
  const less = BUDGETS.filter((field) => limit(chosen, field) < limit(stored, field))
  if (less.length === 0) return stored
  const out: AgentPrefs = { ...stored }
  for (const field of less) {
    const value = chosen?.[field]
    if (value === undefined) delete out[field]
    else out[field] = value
  }
  return Object.keys(out).length ? out : undefined
}

/**
 * The output cap of one call, model by model: a lower number is stricter. Against unset neither
 * is: unset is the core's own share of the window - lower or higher than a number - and no cap at
 * all only for a stage that thinks.
 */
const outputCaps: Tighten<ModelTunings | undefined> = (stored, chosen) => {
  const less = Object.entries(chosen ?? {}).filter(([model, tuning]) => {
    const now = stored?.[model]?.outputCap
    return now !== undefined && tuning.outputCap !== undefined && tuning.outputCap < now
  })
  if (less.length === 0) return stored
  const out: ModelTunings = { ...stored }
  for (const [model, tuning] of less) out[model] = { ...out[model], outputCap: tuning.outputCap }
  return out
}

/** The fields that hold several limits, each stricter or not by itself. */
export const BUDGETED: ReadonlySet<keyof AppSettings> = new Set(['agentPrefs', 'modelTuning'])

/** Where a model runs: on the device, nothing leaves it. */
const engine = inOrder<'provider' | 'device'>('provider', 'device')

/** Who answers the closed questions: a provider (they are sent), the device, nobody. */
const rank = (role: AppSettings['decisionRole']) =>
  role === undefined ? 2 : role.engine === 'device' ? 1 : 0

export const STRICTER: { [K in keyof AppSettings]-?: Tighten<AppSettings[K]> | null } = {
  approvalMode: inOrder('autopilot', 'ask-writes', 'ask-all', 'read-only'),
  webSearch: off,
  imageGeneration: off,
  memory: off,
  subagents: off,
  localSearch: off,
  runJs: off,
  runSql: off,
  workspace: off,
  semanticSearch: off,
  autoAcross: off,
  semanticEngine: engine,
  imageEngine: engine,
  sttEngine: engine,
  // Of the voices only `provider` sends the answer's text out.
  readAloudEngine: (stored, chosen) =>
    stored === 'provider' && chosen !== 'provider' ? chosen : stored,
  decisionRole: (stored, chosen) => (rank(chosen) > rank(stored) ? chosen : stored),
  pictures: inOrder('generate', 'ask', 'draw'),
  // The browser's maker is a party the person did not connect; `provider` is one they did, or
  // the device (`sttEngine`).
  dictationEngine: inOrder('browser', 'provider'),
  agentPrefs: budgets,
  modelTuning: outputCaps,
  // More switched off is stricter.
  skillsOff: (stored, chosen) => {
    const more = chosen.filter((name) => !stored.includes(name))
    return more.length === 0 ? stored : [...stored, ...more]
  },

  // The person acts each time (the mic, a voice message, Listen), or it is no permission at all.
  v: null,
  language: null,
  roles: null,
  chatModel: null,
  pinnedModels: null,
  recentModels: null,
  roleModels: null,
  servers: null,
  searchModel: null,
  dictation: null,
  voiceMessages: null,
  transcriptionModel: null,
  deviceSttModel: null,
  readAloud: null,
  speechModel: null,
  speechVoice: null,
  deviceVoice: null,
  ownVoices: null,
  voiceApi: null,
  deviceVoices: null,
  cloneVoice: null,
  cloneModel: null,
  readModel: null,
  readModelVoice: null,
  embeddingModel: null,
  deviceEmbeddingModel: null,
  deviceImageModel: null,
  semanticOff: null,
  appearance: null,
  thinking: null,
}
