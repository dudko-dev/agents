// Which settings are permissions - what the agent may do or spend, or what leaves the device,
// without the person acting each time - and which of two values of one is the stricter. EVERY
// field of `AppSettings` is named here (the type and a test fail for one that is not): null is
// not a permission.
import { egressHosts } from '../agent/egress.ts'
import type { SiteKeyRecord } from '../agent/site-keys.ts'
import { BOUNDS, type AgentPrefs, type ModelTunings } from '../agent/tuning.ts'
import type { AppSettings } from '../state/settings.ts'

/** `chosen` where it is strictly stricter than `stored`, else `stored` itself. */
export type Tighten<T> = (stored: T, chosen: T) => T

/** A switch: off is the stricter. */
const off = <T extends boolean | undefined>(stored: T, chosen: T): T =>
  chosen === false ? chosen : stored

/** A switch whose on is the stricter. */
const on = <T extends boolean>(stored: T, chosen: T): T => (chosen === true ? chosen : stored)

/** A number of which the lower is the stricter. */
const lower = <T extends number>(stored: T, chosen: T): T => (chosen < stored ? chosen : stored)

/** A budget: the lower is the stricter, and 0 is none at all. */
const budget: Tighten<number> = (stored, chosen) =>
  chosen > 0 && (stored === 0 || chosen < stored) ? chosen : stored

/** A list of what is agreed to: the fewer, the stricter. */
const fewer = <T>(stored: T[], chosen: T[]): T[] => {
  const kept = stored.filter((one) => chosen.includes(one))
  return kept.length === stored.length ? stored : kept
}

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

/**
 * The hosts `web_fetch` reads: an empty list is ANY public host, the loosest. Of two lists the
 * stricter names fewer hosts, so what both name is kept. With no host in common the stored list
 * stays: no text says "no host".
 */
const readHosts: Tighten<string> = (stored, chosen) => {
  const now = egressHosts(stored.toLowerCase())
  const next = egressHosts(chosen.toLowerCase())
  if (next.length === 0) return stored
  if (now.length === 0) return chosen
  const both = now.filter((host) => next.includes(host))
  return both.length === 0 || both.length === now.length ? stored : both.join(', ')
}

/**
 * The sites with access set up: a site fewer, or one no longer written to, is the stricter. A
 * window that does not know the field chose nothing.
 */
const fewerSites: Tighten<SiteKeyRecord[] | undefined> = (stored, chosen) => {
  if (!stored || !chosen) return stored
  let changed = false
  const kept = stored.flatMap((site) => {
    const now = chosen.find((one) => one.host === site.host)
    if (now && (now.write || !site.write)) return [site]
    changed = true
    if (!now) return []
    const { write: _write, ...read } = site
    return [read]
  })
  return changed ? kept : stored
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
  egress: off,
  egressAllow: readHosts,
  // Which of them a chat added: a mark, no permission.
  egressFromChat: null,
  siteKeys: fewerSites,
  selfSettings: off,
  selfSettingsOff: (stored, chosen) => {
    const more = chosen.filter((name) => !stored.includes(name))
    return more.length === 0 ? stored : [...stored, ...more]
  },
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
  // A conversation by voice sends sound out for as long as it goes: off, shorter, fewer agreed
  // providers, a harder yes and no actions of its own are each the stricter.
  voiceChat: off,
  voiceChatSilenceMinutes: lower,
  voiceChatMaxMinutes: lower,
  voiceChatStrict: on,
  voiceChatAutopilot: off,
  voiceChatAutopilotSeenVersion: lower,
  voiceChatConsent: fewer,
  // Several runs at once spend more than one.
  voiceChatTasks: off,
  voiceChatTaskTokens: budget,
  // A microphone that stays open over a reading hears more: `'auto'` only what it takes for the
  // person's.
  voiceTurnsBargeInMode: inOrder('confirmed', 'auto', 'off'),
  voiceTurnsBargeIn: off,
  // More switched off is stricter.
  skillsOff: (stored, chosen) => {
    const more = chosen.filter((name) => !stored.includes(name))
    return more.length === 0 ? stored : [...stored, ...more]
  },

  // The person acts each time (the mic, a voice mode, Listen), or it is no permission at all.
  askUser: null,
  v: null,
  language: null,
  roles: null,
  chatModel: null,
  pinnedModels: null,
  recentModels: null,
  roleModels: null,
  servers: null,
  modelUse: null,
  searchModel: null,
  dictation: null,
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
  voiceChatWay: null,
  voiceChatName: null,
  roleTuning: null,
}

/** The output caps of the models whose cap differs between the two, as `after` has them. */
const changedCaps = (before: ModelTunings, after: ModelTunings): ModelTunings => {
  const out: ModelTunings = {}
  for (const model of Object.keys({ ...before, ...after }))
    if (before[model]?.outputCap !== after[model]?.outputCap && after[model])
      out[model] = after[model]
  return out
}

/** `current`, its budgets as `after` has them where they differ between `before` and `after`. */
const changedBudgets = (
  current: AgentPrefs | undefined,
  before: AgentPrefs | undefined,
  after: AgentPrefs | undefined,
): AgentPrefs => {
  const out: AgentPrefs = { ...current }
  for (const field of BUDGETS) {
    if (limit(before, field) === limit(after, field)) continue
    const value = after?.[field]
    if (value === undefined) delete out[field]
    else out[field] = value
  }
  return out
}

/** What `after` chose for `key` that `before` had not, to judge against `current`. */
const chosenSince = (
  key: keyof AppSettings,
  current: AppSettings,
  before: AppSettings,
  after: AppSettings,
): unknown => {
  if (key === 'agentPrefs')
    return changedBudgets(current.agentPrefs, before.agentPrefs, after.agentPrefs)
  if (key === 'modelTuning') return changedCaps(before.modelTuning ?? {}, after.modelTuning ?? {})
  if (key === 'skillsOff' || key === 'selfSettingsOff')
    return after[key].filter((name) => !before[key].includes(name))
  return JSON.stringify(before[key]) === JSON.stringify(after[key]) ? current[key] : after[key]
}

/**
 * The fields of `current` to write for what a window of the release before changed, from `before`
 * to `after`: only what that makes STRICTER than it is now. What that window did not change is not
 * read at all - a permission the person has loosened since is theirs.
 */
export const takenOver = (
  current: AppSettings,
  before: AppSettings,
  after: AppSettings,
): Partial<AppSettings> => {
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(STRICTER) as (keyof AppSettings)[]) {
    const tighten = STRICTER[key] as Tighten<unknown> | null
    if (!tighten) continue
    const next = tighten(current[key], chosenSince(key, current, before, after))
    if (next !== current[key]) out[key] = next
  }
  return out as Partial<AppSettings>
}
