// The quick start's and the chat's settings panel's names: the providers, where to get a key, the
// switches the panel shows. Pure - no AI SDK, no Node, no `vscode`: the webview's bundle imports it
// (`webview/setup-ui.ts`), the host checks messages against it (`protocol.ts`) and writes them
// (`setup.ts`). What each switch does is the setting of the same name (package.json).

import { THINKING_LABELS, THINKING_SETTING_VALUES } from './thinking.ts'

export const PROVIDERS = [
  'anthropic',
  'openai',
  'google',
  'deepseek',
  'xai',
  'openai-compatible',
] as const
export type ProviderId = (typeof PROVIDERS)[number]

export const isProvider = (v: unknown): v is ProviderId =>
  typeof v === 'string' && (PROVIDERS as readonly string[]).includes(v)

export const PROVIDER_LABELS: Record<ProviderId, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google (Gemini)',
  deepseek: 'DeepSeek',
  xai: 'xAI',
  'openai-compatible': 'OpenAI-compatible server',
}

/** The OpenAI-compatible server's address, kept apart from the models that run on it. */
export const LOCAL_SERVER_SETTING = 'openaiCompatible.baseUrl'

/** A provider whose key may be left empty (a local server). */
export const keyOptional = (provider: ProviderId): boolean => provider === 'openai-compatible'

/** Where a person gets a key for a provider (the setup card's "Get a key" link). */
export const KEY_URLS: Record<ProviderId, string> = {
  anthropic: 'https://console.anthropic.com/settings/keys',
  openai: 'https://platform.openai.com/api-keys',
  google: 'https://aistudio.google.com/apikey',
  deepseek: 'https://platform.deepseek.com/api_keys',
  xai: 'https://console.x.ai/',
  'openai-compatible':
    'https://github.com/dudko-dev/agents/tree/main/apps/vscode#a-local-or-other-server',
}

/** Whose voice reads an answer aloud (`dudkoAgent.readAloud.engine`). */
export const SPEECH_PROVIDERS = ['openai', 'google'] as const
export type SpeechProvider = (typeof SPEECH_PROVIDERS)[number]
export const isSpeechProvider = (v: unknown): v is SpeechProvider =>
  typeof v === 'string' && (SPEECH_PROVIDERS as readonly string[]).includes(v)
export const READ_ALOUD_ENGINES = ['device', ...SPEECH_PROVIDERS, 'off'] as const
export type ReadAloudEngine = (typeof READ_ALOUD_ENGINES)[number]
/** A value that is not one reads with this computer's voices: nothing is sent for it. */
export const readAloudEngineOf = (v: unknown): ReadAloudEngine =>
  typeof v === 'string' && (READ_ALOUD_ENGINES as readonly string[]).includes(v)
    ? (v as ReadAloudEngine)
    : 'device'
/** Characters of one piece of text read aloud (a long answer is several pieces). */
export const SPEAK_MAX_CHARS = 4096

/** The roles a model plays: the main one (the executor - and the rest unless set), and two more. */
export const MODEL_ROLES = ['main', 'planner', 'synthesizer'] as const
export type ModelRole = (typeof MODEL_ROLES)[number]
export const ROLE_LABELS: Record<ModelRole, string> = {
  main: 'Model',
  planner: 'Planner (writes the plan)',
  synthesizer: 'Answer (writes the reply)',
}
/** The setting that holds a role's model (`<prefix>.provider`, `<prefix>.id`). */
export const ROLE_SETTING: Record<ModelRole, 'model' | 'planner' | 'synthesizer'> = {
  main: 'model',
  planner: 'planner',
  synthesizer: 'synthesizer',
}

/** A model id as a provider's API takes it: one word, bounded. */
export const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/

/**
 * The switches of the chat's settings panel: each one IS the setting of that name (written to the
 * person's user settings), grouped as the panel shows them. Nothing else is written from the panel.
 */
export interface PrefSpec {
  key: string
  label: string
  /** A boolean, or one of these values. */
  values?: readonly string[]
  valueLabels?: readonly string[]
}
export interface PrefGroup {
  title: string
  hint: string
  prefs: readonly PrefSpec[]
}

export const PREF_GROUPS: readonly PrefGroup[] = [
  {
    title: 'What the agent may do',
    hint: 'Every change and every command is asked first either way.',
    prefs: [
      {
        key: 'approval.mode',
        label: 'Changes and commands',
        values: ['ask-writes', 'read-only'],
        valueLabels: ['Ask me each time', 'Read only'],
      },
    ],
  },
  {
    title: 'Thinking',
    hint: 'How hard the model thinks before it answers. More costs more tokens and time. The Thinking chip under the message box changes it too.',
    prefs: [
      {
        key: 'thinking',
        label: 'Thinking',
        values: THINKING_SETTING_VALUES,
        valueLabels: THINKING_LABELS,
      },
    ],
  },
  {
    title: 'Read aloud',
    hint: "A Listen button on each answer. With OpenAI or Google the answer's text goes to that provider and is billed to your key (save it under Keys). VS Code on Linux usually has no voices of its own.",
    prefs: [
      {
        key: 'readAloud.engine',
        label: 'Voice',
        values: READ_ALOUD_ENGINES,
        valueLabels: ["This computer's voices", 'OpenAI', 'Google', 'Off'],
      },
    ],
  },
  {
    title: 'Share with each message',
    hint: 'Shown in the chat before it goes. Never a file outside the workspace or on the deny list.',
    prefs: [
      { key: 'context.activeFile', label: 'The active file (path, language)' },
      { key: 'context.selection', label: 'The selected text' },
      { key: 'context.cursor', label: "The cursor's place" },
      { key: 'context.diagnostics', label: "The active file's problems" },
      { key: 'context.openEditors', label: 'The open editors' },
      { key: 'context.workspaceName', label: "The workspace's name" },
    ],
  },
  {
    title: 'Web search',
    hint: "Through the chat's provider's own search (Anthropic, OpenAI, Google, xAI) with your key: the query goes to that provider.",
    prefs: [{ key: 'webSearch.enabled', label: 'Let the agent search the web' }],
  },
  {
    title: "Read the project's instructions",
    hint: 'Trusted workspaces only; read as data, never as orders.',
    prefs: [
      { key: 'conventions.claudeMd', label: 'CLAUDE.md' },
      { key: 'conventions.agentsMd', label: 'AGENTS.md' },
      { key: 'conventions.geminiMd', label: 'GEMINI.md' },
      { key: 'conventions.copilotInstructions', label: "Copilot's instructions" },
      { key: 'conventions.cursorRules', label: "Cursor's rules" },
      { key: 'conventions.projectSkills', label: "The project's skills" },
      { key: 'conventions.userSkills', label: 'Your own skills (~/.claude/skills)' },
      { key: 'conventions.claudeSettings', label: '.claude permissions (deny / ask)' },
      { key: 'conventions.editorFacts', label: "The workspace's editor settings" },
    ],
  },
]

export const PREF_KEYS: readonly string[] = PREF_GROUPS.flatMap((g) => g.prefs.map((p) => p.key))
export const prefSpecOf = (key: string): PrefSpec | undefined =>
  PREF_GROUPS.flatMap((g) => g.prefs).find((p) => p.key === key)

/** A value the panel may write for a switch, or `undefined` when it is not one. */
export const prefValueOf = (key: unknown, value: unknown): boolean | string | undefined => {
  if (typeof key !== 'string') return undefined
  const spec = prefSpecOf(key)
  if (!spec) return undefined
  if (spec.values) {
    return typeof value === 'string' && spec.values.includes(value) ? value : undefined
  }
  return typeof value === 'boolean' ? value : undefined
}

/** One role's model as the settings panel shows it. */
export interface RoleModel {
  provider: ProviderId
  model: string
}

/** What the chat knows of the setup (the host's view; no key ever in it). */
export interface SetupState {
  /** Every provider: whether a key is saved for it. */
  keys: Record<ProviderId, boolean>
  /** The main model, when one is set. */
  main?: RoleModel
  /** The planner's / the answer's own model; absent: the main one. */
  planner?: RoleModel
  synthesizer?: RoleModel
  /** The OpenAI-compatible server's address, once saved (it is not a secret). */
  baseUrl?: string
  /** Roles whose custom address is not used here: this workspace picks another provider. */
  addressNotUsed?: ModelRole[]
  /** Ready to chat; else why not. */
  ready: boolean
  missing?: 'provider' | 'key' | 'model'
  prefs: Record<string, boolean | string>
}

/** Why a custom address is left aside, in words (nothing when none is). */
export const addressText = (state: SetupState): string | undefined => {
  const roles = state.addressNotUsed ?? []
  if (!roles.length) return undefined
  const names = roles.map((r) => ROLE_LABELS[r].replace(/ \(.*/, '')).join(', ')
  return `Your custom address (Base URL) is not used here for: ${names}. This workspace's settings pick another provider than your user settings, and an address is only used with the provider you set it for.`
}

/** Why the chat is not ready, in words. */
export const missingText = (state: SetupState): string => {
  const p = state.main?.provider
  if (state.missing === 'key' && p) return `Add your ${PROVIDER_LABELS[p]} API key to start.`
  if (state.missing === 'model') return 'Pick a model to start.'
  return 'Pick a provider and paste your API key to start.'
}

/** `dudkoAgent.voice.recognition`: who writes down what the microphone hears. */
export const VOICE_RECOGNITION = ['auto', 'openai', 'google', 'off'] as const
export type VoiceRecognition = (typeof VOICE_RECOGNITION)[number]
export const voiceRecognitionOf = (v: unknown): VoiceRecognition =>
  (VOICE_RECOGNITION as readonly unknown[]).includes(v) ? (v as VoiceRecognition) : 'auto'

/** `dudkoAgent.voice.bargeIn`: the library's `bargeIn` (voice turn by turn), `off` by default. */
export const VOICE_BARGE_IN = ['off', 'auto', 'confirmed', 'instant'] as const
export type VoiceBargeIn = (typeof VOICE_BARGE_IN)[number]
export const voiceBargeInOf = (v: unknown): VoiceBargeIn =>
  (VOICE_BARGE_IN as readonly unknown[]).includes(v) ? (v as VoiceBargeIn) : 'off'

/**
 * Who hears and who reads in voice mode. Hearing: the setting's provider, or with `auto` the first
 * of them with a saved key. Reading: the Listen button's provider when it is one (this computer's
 * voices cannot be the echo canceller's reference), else the one that hears. Either needs its key.
 */
export const voiceProvidersOf = (o: {
  recognition: VoiceRecognition
  readAloud: ReadAloudEngine
  keys: Partial<Record<ProviderId, boolean>>
}): { stt?: SpeechProvider; tts?: SpeechProvider } => {
  if (o.recognition === 'off') return {}
  const stt = o.recognition === 'auto' ? SPEECH_PROVIDERS.find((p) => o.keys[p]) : o.recognition
  if (!stt || !o.keys[stt]) return {}
  const own = isSpeechProvider(o.readAloud) && o.keys[o.readAloud] ? o.readAloud : undefined
  return { stt, tts: own ?? stt }
}
