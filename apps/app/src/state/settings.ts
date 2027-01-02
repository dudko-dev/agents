import {
  VOICE_APIS,
  VOICE_NAME,
  parseOwnVoices,
  type OwnVoice,
  type VoiceApi,
} from '../voice-clone/own.ts'
import type { ToolApprovalMode } from '@dudko.dev/agent-web'
import type { ThinkingChoice } from '@dudko.dev/agent-web-ui'
import type { VoiceWay } from '@dudko.dev/agent-web-ui/voice-session'
import { isLocale, type Locale } from '../i18n/detect.ts'
import { TIERS } from '../models/families.ts'
import type { RoleModel, RoleModels } from '../models/roles.ts'
import {
  GATEWAY_PROVIDERS,
  REMOVED_PROVIDERS,
  isProviderId,
  serverProvider,
  type ProviderId,
} from '../providers/types.ts'
import {
  MIGRATED_SERVER_ID,
  parseModelUse,
  parseServers,
  setServers,
  type ModelUse,
  type ServerEntry,
} from '../providers/servers.ts'
import {
  DEFAULT_DEVICE_STT,
  DEVICE_EMBEDDING_MODELS,
  DEVICE_STT_MODELS,
  DEVICE_TTS_MODELS,
  DEVICE_CLONE_MODELS,
  DEVICE_IMAGE_MODELS,
  type DeviceModelId,
} from '../device-models/models.ts'
import { SHARED_KEYS, onOtherTabChange, storageKey } from '../storage.ts'
import {
  parseAgentPrefs,
  parseChatThinking,
  parseModelTunings,
  parseRoleTuning,
  tuningOf,
  type AgentPrefs,
  type ModelTuning,
  type ModelTunings,
  type RoleTuning,
} from '../agent/tuning.ts'
import { DEFAULT_EGRESS_ALLOW, isEgressAllow, parseChatSites } from '../agent/egress.ts'
import { parseSiteKeys, type SiteKeyRecord } from '../agent/site-keys.ts'
import { isFrozen } from './other-tabs.ts'
import { portSide } from './side.ts'

/**
 * What a provider can be chosen for. `chat`, `image`, `search`, `transcription` and `speech` are
 * used now, and `embeddings` ("Search by meaning"); the decisions phase reads its own (`decision`), so a person can take images
 * from one provider, search with another, dictate to a third and chat with a fourth.
 */
export const CAPABILITIES = [
  'chat',
  'image',
  'speech',
  'transcription',
  'embeddings',
  'decision',
  'search',
] as const
export type Capability = (typeof CAPABILITIES)[number]

/**
 * When the person asks for a picture (Settings: Images): `ask` - the assistant asks once, with two
 * buttons, whether to generate an image or draw it as SVG (the default); `generate` - it makes one
 * with the image model without asking; `draw` - it draws an SVG without asking. Only with an image
 * model: without one it always draws.
 */
export const PICTURE_CHOICES = ['ask', 'generate', 'draw'] as const
export type PictureChoice = (typeof PICTURE_CHOICES)[number]

/**
 * Who recognises dictation (Settings: Voice): `provider` - the person's connected provider that
 * transcribes (`roles.transcription`, its key; the default); `browser` - the browser's own speech
 * service (Chrome: Google's, Safari: Apple's), a third party the person did not connect: only when
 * they choose it, and the setting says so.
 */
export const DICTATION_ENGINES = ['provider', 'browser'] as const
export type DictationEngine = (typeof DICTATION_ENGINES)[number]

/** Who reads answers aloud: `device` - the browser's own voices (the default); `provider` - its TTS. */
export const READ_ALOUD_ENGINES = ['device', 'provider', 'clone', 'model'] as const
export type ReadAloudEngine = (typeof READ_ALOUD_ENGINES)[number]

/**
 * Who makes the vectors of Search by meaning, and who turns speech into text: `provider` - a
 * connected provider (its key, its cost; the default) - or `device` - a model downloaded to THIS
 * device (`device-models/`): nothing is sent, nothing costs.
 */
export const MODEL_ENGINES = ['provider', 'device'] as const
export type ModelEngine = (typeof MODEL_ENGINES)[number]

/**
 * How the app looks (Settings → App and data → Appearance): `standard` - the site's dark look, as
 * it always was (the default); `glass` - the same palette with translucent frosted surfaces on the
 * app's frame (the header, the composer, the side panels, sheets, dialogs and menus) over a soft
 * static backdrop, the answers on solid surfaces; `paper` and `contrast` - two of the chat's
 * presets (`@dudko.dev/agent-web-ui`'s `CHAT_PRESETS`), light, on the whole app. `ui/appearance.ts`
 * applies it.
 */
export const APPEARANCES = ['standard', 'glass', 'paper', 'contrast'] as const
export type Appearance = (typeof APPEARANCES)[number]

/** The version of the stored settings; `migrateSettings` brings any earlier one up to it. */
export const SETTINGS_VERSION = 5

/**
 * What the user chose that is not a secret: the UI language, the provider for each capability,
 * the consent mode. Kept in localStorage; keys never are.
 */
export interface AppSettings {
  v: typeof SETTINGS_VERSION
  /** 'auto' follows the browser's languages. */
  language: 'auto' | Locale
  /** The provider chosen per capability (`chat`: the one that answers in the chat). */
  roles: Partial<Record<Capability, ProviderId>>
  approvalMode: ToolApprovalMode
  /**
   * Whether the assistant may make images (`generate_image`, with the model of `roles.image` or of
   * the first connected provider that has one). On unless the person turns it off.
   */
  imageGeneration: boolean
  /**
   * Who makes the pictures (Settings → Images): a provider (`roles.image`, or Auto; the default)
   * or `device` - the model of pictures downloaded to this device (`device-models/`, on the
   * graphics chip), chosen by the person. Offered, and used, only while that model is here and
   * WebGPU gives an adapter (`resolveImageProvider`); otherwise the providers decide as before.
   * Added without a version: a record without it reads as `provider`.
   */
  imageEngine: ModelEngine
  /**
   * Which model of pictures on this device (`DEVICE_IMAGE_MODELS`: Janus-Pro, LCM-Dreamshaper).
   * Added without a version: absent = Janus-Pro.
   */
  deviceImageModel?: DeviceModelId
  /**
   * The ONE model that answers in the chat (the composer's menu), of any connected provider.
   * Absent: Auto - the three roles. Since version 4 (versions 2 and 3 kept one id per provider:
   * the chat provider's became this).
   */
  chatModel?: RoleModel
  /**
   * The models the person pinned in the model picker (`ui/ModelPicker.tsx`), at most
   * `PINNED_MAX`, and the ones chosen there last, newest first, at most `RECENT_MAX`. Both added
   * without a version: absent = none.
   */
  pinnedModels?: RoleModel[]
  recentModels?: RoleModel[]
  /**
   * The person's model per role (Settings → Models), each of any connected provider. Absent: the
   * choices kept before version 4 - ids of the chat provider's own listing, in its record of
   * `models-db` (`legacyRoleModels`); the first change here writes them all down.
   */
  roleModels?: RoleModels
  /**
   * "Auto across providers": Auto picks each role from every connected provider. Absent: on
   * when more than one provider is connected (`acrossOn`); with one, nothing changes.
   */
  autoAcross?: boolean
  /**
   * The person's own OpenAI-compatible servers ("Your server"), in the order they were added: each
   * one's id (its provider is `local:<id>`) and the name the person gave it. Their addresses and
   * keys are each one's credential in the vault. Since version 5 (one server, `local`, before).
   */
  servers: ServerEntry[]
  /**
   * Which of the Cloudflare AI Gateway's models are in use (`models/in-use.ts`), as a server's
   * entry keeps its own (`servers[].models`). Absent: nothing chosen.
   */
  modelUse?: Partial<Record<ProviderId, ModelUse>>
  /** The skills switched off (built-in or the person's own), by name. */
  skillsOff: string[]
  /**
   * When the person asks for a picture: ask, always generate, always draw (`PICTURE_CHOICES`).
   * Added without a version: a record without it reads as `ask`, the default - nothing to migrate.
   */
  pictures: PictureChoice
  /**
   * "Search the web" (Settings: Web search): the agent gets `web_search`, run by the provider of
   * `roles.search` (or the chat's, or the first that can). OFF unless the person turns it on: a
   * search sends its query to that provider and may cost money. Added without a version: a
   * record without it reads as off.
   */
  webSearch: boolean
  /**
   * The person's search model, `{ provider, id }`: used while that provider searches and its
   * listing has it, else the app's pick (`models/search.ts`). Absent: the app's pick.
   */
  searchModel?: RoleModel
  // Voice (Settings: Voice) - all added without a version: a record without them reads as below.
  /** The composer's mic. On (it shows only with an engine: a provider that transcribes, or `browser`). */
  dictation: boolean
  /** Who recognises it (`DICTATION_ENGINES`); default `provider`. */
  dictationEngine: DictationEngine
  /** The person's speech-to-text model, `{ provider, id }` (as `searchModel`). */
  transcriptionModel?: RoleModel
  /**
   * Who turns speech into text for dictation (`dictationEngine` `provider`), voice turn by turn
   * and attached audio:
   * the provider (`roles.transcription`; the default) or `device` - the on-device Whisper
   * `deviceSttModel`, chosen by the person once it is downloaded, never switched by itself.
   */
  sttEngine: ModelEngine
  /** The on-device speech-to-text model (`DEVICE_STT_MODELS`); default Whisper base. */
  deviceSttModel: DeviceModelId
  /** A Listen button on each answer. On. */
  readAloud: boolean
  /** Who reads (`READ_ALOUD_ENGINES`); default `device`. */
  readAloudEngine: ReadAloudEngine
  /** The person's text-to-speech model, `{ provider, id }`. */
  speechModel?: RoleModel
  /** The provider's voice (one of its `voices`; another is not used). */
  speechVoice?: string
  /** The device's voice (a `voiceURI`; one the browser no longer has is not used). */
  deviceVoice?: string
  /**
   * The person's own voices on their local server (Settings → Voice, "A voice of your own":
   * `voice-clone/own.ts`) - names and how each was made, never audio. Added without a version:
   * absent = none.
   */
  ownVoices: OwnVoice[]
  /**
   * Which voice API the person's server has (Settings → Voice, "How"; what `make_voice` uses in
   * the chat). Absent: vLLM-Omni's.
   */
  voiceApi: VoiceApi
  /**
   * The person's voices made ON THIS DEVICE (Settings → Voice, "Your voice on this device":
   * Chatterbox, `device-models/`) - names only; each one's clip is kept on this device
   * (`voice-clone/clips.ts`, under `device:<name>`). Added without a version: absent = none.
   */
  deviceVoices: DeviceVoice[]
  /** Which of them reads aloud (`readAloudEngine` `clone`). */
  cloneVoice?: string
  /**
   * The model that makes and reads them (`DEVICE_CLONE_MODELS`: Chatterbox, Chatterbox-Turbo).
   * Added without a version: absent = Chatterbox.
   */
  cloneModel?: DeviceModelId
  /**
   * The model on this device that reads aloud in voices of its own (`readAloudEngine` `model`,
   * `DEVICE_TTS_MODELS`) and which of its voices. Added without a version: absent = none.
   */
  readModel?: DeviceModelId
  readModelVoice?: string
  /**
   * Memory (Settings → Memory): the assistant knows the facts it keeps about the person in every
   * new chat, and can save and forget them (`memory/`). ON unless the person turns it off; off,
   * the agent gets neither the facts nor the tools - and what is kept stays until it is deleted.
   * Added without a version: a record without it reads as on.
   */
  memory: boolean
  /**
   * Helper agents (Settings → Models): the model may start helpers of its own for parts of a task
   * (the core's `spawn_subagent`, `agent/helpers.ts`' `dynamicSubagents`) - on the same models,
   * from this chat's budget, through the same consent. ON unless the person turns it off. Added
   * without a version: a record without it reads as on.
   */
  subagents: boolean
  /**
   * Search over the person's files and chats (Settings → Memory, "Search my files and chats"):
   * `search_files` / `search_chats` over an index kept on this device only (`knowledge/`). ON
   * unless turned off - it is local and free; off, no tool and no index (it is deleted). Added
   * without a version: a record without it reads as on.
   */
  localSearch: boolean
  /**
   * The tools of Settings → Tools (`agent/features.ts`), each ON unless the person
   * turns it off; off, the tool is not given to the agent at all, its built-in skill is not
   * offered and the instruction does not name it. Added without a version: a record without them
   * reads as on - nothing changes for anyone until they switch one off.
   * `runJs`: JavaScript in the sandbox (`run_js`).
   */
  runJs: boolean
  /** SQLite in memory (`run_sql`, `sql_tables`, `sql_load_file`). */
  runSql: boolean
  /**
   * The workspace: the files in this browser - the `fs_*` tools and the tools on its files, the
   * Files panel, attachments kept as files. Off, an attachment still goes to the model in its
   * message, only not kept; the files already there are NOT deleted (on again, all of them are
   * back) - unlike the index of Search my files and chats, which is derived and is deleted.
   */
  workspace: boolean
  /**
   * The web (Settings → Tools; `agent/egress.ts`): `web_fetch` under the core's
   * egress policy. ON unless the person turns it off, from the hosts of `egressAllow` only; off,
   * the model has no way to make a request of its own. The assistant cannot change either value.
   * Added without a version: a record without them reads as on, with the default hosts.
   */
  egress: boolean
  /** The hosts `web_fetch` may read, as the person typed them; empty: any public https host. */
  egressAllow: string
  /**
   * The hosts of `egressAllow` that "Always" in a chat added: Settings → Tools says so by each.
   * Absent: none.
   */
  egressFromChat?: string[] | undefined
  /**
   * The sites with access set up (Settings → Tools; `agent/site-keys.ts`): the host, the header
   * NAMES, whether the assistant may change data there. The values are in the vault. Each is read
   * without being listed in `egressAllow`; only the person sets one up. Added without a version:
   * absent: none ever; `[]`: the last one was deleted.
   */
  siteKeys?: SiteKeyRecord[] | undefined
  /**
   * Questions to the person (Settings → Tools): the core's `ask_user`, one closed question with
   * buttons. ON unless the person turns it off; off, the tool is not given to the agent and no
   * sentence of the instruction names it. Added without a version: a record without it reads as on.
   */
  askUser: boolean
  /**
   * The assistant can change the app's settings (Settings → MCP servers → App settings;
   * `agent/self-settings.ts`): the tools of `@dudko.dev/agent-web/host-settings`, each change asked
   * in the chat. ON unless the person turns it off; off, no tool of it is given to the agent. Added
   * without a version: a record without it reads as on.
   */
  selfSettings: boolean
  /** Which of its tools and actions are off, by name. Added without a version: absent = none. */
  selfSettingsOff: string[]
  /**
   * "Search by meaning" (Settings → Memory, under the index): the text of the indexed files and
   * chats is sent to the provider of `roles.embeddings` with the model of `embeddingModel` - BOTH
   * saved when it is turned on (the ones Settings showed), and only ever changed by the person - to
   * be turned into vectors, kept on this device, and each search's query too. OFF unless the
   * person turns it on: it sends their text and costs money. Only with `localSearch`. Added
   * without a version: a record without it reads as off.
   */
  semanticSearch: boolean
  /**
   * Who makes its vectors - SAVED when it is turned on, like the provider: `provider` (the
   * default: `roles.embeddings` with `embeddingModel`) or `device` (the downloaded
   * multilingual-e5-small, `device-models/`). Its model deleted while on: it turns itself off
   * (`semanticOff` `device`).
   */
  semanticEngine: ModelEngine
  /**
   * The embedding model, `{ provider, id }` (as `searchModel`): while it is off, the person's pick
   * (absent: the app's); while on, the one saved when it was turned on - it never changes by itself.
   */
  embeddingModel?: RoleModel
  /**
   * Which model ON THIS DEVICE embeds (`semanticEngine` `device`; `DEVICE_EMBEDDING_MODELS`), saved
   * at turn-on or at a switch Settings asked first. Added without a version: absent = e5.
   */
  deviceEmbeddingModel?: DeviceModelId
  /**
   * Why "Search by meaning" turned itself off - the provider that made the vectors is no longer
   * connected or can no longer make them (`provider`), the model is gone from its listing
   * (`model`) - and which they were; or no provider was saved for it (`unsaved`: a record from
   * before the provider was saved when it is turned on). For Settings to say so; cleared when it
   * is turned on again.
   */
  semanticOff?: SemanticOff
  /**
   * How the app looks (`APPEARANCES`). Added without a version: a record without it - every
   * record before it - reads as `standard`, today's look; so does anything this version does not
   * know (a newer app's look, a string from a hand-edited backup).
   */
  appearance: Appearance
  /**
   * The Decisions role (Settings → Models): who answers the agent's closed questions - a
   * connected provider's decision model (`{ provider, id }`: a cloud Decisions API, or a model of
   * one of the person's servers read through logprobs), or the classifier on this device.
   * Absent: OFF (the default). Added without a version: a record without it reads as off.
   */
  decisionRole?: DecisionRole
  /**
   * Fine settings per model (`agent/tuning.ts`), keyed by provider and model id: its window,
   * thinking, output cap, the way tools are asked for. Added without a version: absent = Auto for
   * every model (what the app did before). A server's "Context window" of the form moved here
   * (`state/vault.ts` `moveServerWindow`).
   */
  modelTuning?: ModelTunings
  /**
   * The agent's own fine settings (Settings → Models → Advanced): compaction, the summariser, the
   * loop's limits, the token budget. Added without a version: absent = Auto.
   */
  agentPrefs?: AgentPrefs
  /**
   * A thinking level for the Smart and the Balanced role (Settings → Models, the role's card): over
   * the model's fine setting, under the chat's chip. Added without a version: absent = Auto.
   */
  roleTuning?: RoleTuning
  /**
   * The chat's thinking level (the composer's chip, `agent/thinking-levels.ts`): for every role of
   * the next run, over each model's fine setting. Added without a version: absent = 'auto' - each
   * model's fine setting or its provider's default, exactly what the app did before. A level the
   * run's models do not offer is not sent (that run is on 'auto').
   */
  thinking?: Exclude<ThinkingChoice, 'auto'>
  // ── The hands-free voice conversation (Settings → Voice → Conversation; `voice-chat/`) ──
  // All added without a version: a record without them reads as the defaults. None of them is
  // declared to the assistant (`agent/self-settings.ts`): only the person changes them.
  /** Offered in the chat, unless the person turns it off. It starts only by a tap, and asks first. */
  voiceChat: boolean
  /** How it hears and speaks; absent: streaming with a Google key, else the chain. */
  voiceChatWay?: VoiceWay
  /** What the assistant is called, to be addressed by; '' none. Cleaned where it is used. */
  voiceChatName: string
  /** It ends by itself after this long with nobody speaking, and at this length. */
  voiceChatSilenceMinutes: number
  voiceChatMaxMinutes: number
  /** A spoken "yes" also has to say a number heard in the question. */
  voiceChatStrict: boolean
  /** Actions run without questions in a conversation, also ones that cannot be undone. */
  voiceChatAutopilot: boolean
  /** Which warning about that was accepted (`AUTOPILOT_WARNING`), 0 none. */
  voiceChatAutopilotSeenVersion: number
  /** The providers the person agreed to send the sound of a conversation to. */
  voiceChatConsent: ProviderId[]
  /** Several things at once, each a background task; off: the chat's one run at a time. */
  voiceChatTasks: boolean
  /** The tokens all tasks of one conversation may spend together; 0 no limit. */
  voiceChatTaskTokens: number
  /**
   * Voice turn by turn: what the person's voice does to the reading of an answer, the library's
   * `bargeIn`. `'off'` (the microphone is closed while it is read), `'auto'` ("Smart": the voice
   * stops it where it can be told from the reading) or `'confirmed'` ("Always", for headphones).
   * Added without a version: absent = what `voiceTurnsBargeIn` says.
   */
  voiceTurnsBargeInMode: VoiceTurnsBargeInSetting
  /**
   * Whether `voiceTurnsBargeInMode` is "Always": the switch that releases before there were three
   * choices know, and all they can read. Written beside it, here and in a backup, so one of them
   * keeps "Always" and takes "Smart" for off. Never read where the choice is there.
   */
  voiceTurnsBargeIn: boolean
}

export const VOICE_TURNS_BARGE_IN = ['off', 'confirmed'] as const
export type VoiceTurnsBargeInSetting = (typeof VOICE_TURNS_BARGE_IN)[number]

/**
 * A stored or restored choice, checked: `mode`, or where it says nothing, the switch from before
 * there were three choices (`was`). Anything else is off, the closed microphone.
 */
export const voiceTurnsBargeInOf = (mode: unknown, was: unknown): VoiceTurnsBargeInSetting =>
  VOICE_TURNS_BARGE_IN.includes(mode as VoiceTurnsBargeInSetting)
    ? (mode as VoiceTurnsBargeInSetting)
    : // (`'auto'`, which the library still takes, is not offered here: off.)
      was === true && mode !== 'auto'
      ? 'confirmed'
      : 'off'

/** What the two limits of a conversation may be chosen from, in minutes. */
export const VOICE_CHAT_SILENCE_MINUTES = [1, 2, 3, 5, 10] as const
export const VOICE_CHAT_MAX_MINUTES = [5, 10, 15, 30, 60] as const
/**
 * What the tasks' budget may be chosen from. A run of the app is 4 to 10 calls of a model, each
 * with 8-11 thousand tokens of instructions and tools before a word of the chat: 40-100 thousand
 * for something small, 200-300 thousand with a few pages or files read. A million is three big
 * tasks or ten small ones - more than a conversation of half an hour asks for - and stops one that
 * goes round in circles before it costs much.
 */
export const VOICE_CHAT_TASK_TOKENS = [
  250_000, 500_000, 1_000_000, 2_000_000, 5_000_000, 0,
] as const
export const VOICE_CHAT_TASK_TOKENS_STANDARD = 1_000_000
/** The longest name of the assistant kept. */
export const VOICE_CHAT_NAME_CHARS = 40

/** A whole number of minutes within 1..`most`, else `standard`. */
const minutesOf = (value: unknown, most: number, standard: number): number =>
  Number.isInteger(value) && (value as number) >= 1 && (value as number) <= most
    ? (value as number)
    : standard

const taskTokensOf = (value: unknown): number =>
  value === 0 ||
  (Number.isInteger(value) && (value as number) >= 10_000 && (value as number) <= 100_000_000)
    ? (value as number)
    : VOICE_CHAT_TASK_TOKENS_STANDARD

/** `settings.decisionRole`. */
export type DecisionRole = { engine: 'provider'; model: RoleModel } | { engine: 'device' }

/** A stored decision role, checked; anything else is off. */
export const parseDecisionRole = (value: unknown): DecisionRole | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const { engine, model } = value as Record<string, unknown>
  if (engine === 'device') return { engine: 'device' }
  const choice = engine === 'provider' ? parseRoleModel(model) : undefined
  return choice ? { engine: 'provider', model: choice } : undefined
}

export type SemanticOff =
  | { reason: 'provider' | 'model'; provider: ProviderId; model?: string }
  | { reason: 'unsaved' }
  /** The on-device model it ran on is no longer on this device. */
  | { reason: 'device' }

export const DEFAULT_SETTINGS: AppSettings = {
  v: SETTINGS_VERSION,
  language: 'auto',
  roles: {},
  servers: [],
  approvalMode: 'ask-writes',
  imageGeneration: true,
  imageEngine: 'provider',
  skillsOff: [],
  pictures: 'ask',
  webSearch: false,
  dictation: true,
  dictationEngine: 'provider',
  sttEngine: 'provider',
  deviceSttModel: DEFAULT_DEVICE_STT,
  readAloud: true,
  readAloudEngine: 'device',
  ownVoices: [],
  voiceApi: 'vllm',
  deviceVoices: [],
  memory: true,
  subagents: true,
  localSearch: true,
  runJs: true,
  runSql: true,
  workspace: true,
  egress: true,
  egressAllow: DEFAULT_EGRESS_ALLOW,
  askUser: true,
  selfSettings: true,
  selfSettingsOff: [],
  semanticSearch: false,
  semanticEngine: 'provider',
  appearance: 'standard',
  voiceChat: true,
  voiceChatName: '',
  voiceChatSilenceMinutes: 3,
  voiceChatMaxMinutes: 30,
  voiceChatStrict: false,
  voiceChatAutopilot: true,
  voiceChatAutopilotSeenVersion: 0,
  voiceChatConsent: [],
  voiceChatTasks: true,
  voiceChatTaskTokens: VOICE_CHAT_TASK_TOKENS_STANDARD,
  voiceTurnsBargeInMode: 'off',
  voiceTurnsBargeIn: false,
}

const KEY = storageKey(SHARED_KEYS.settings)
/** The consent modes, in the order the chat's switch offers them (Settings → Tools too). */
export const APPROVAL_MODES: readonly ToolApprovalMode[] = [
  'autopilot',
  'ask-writes',
  'ask-all',
  'read-only',
]

/**
 * Any stored settings, as the current version. Version 0 (no `v`) had one `operator`: it becomes
 * `roles.chat`. Version 1 had no model choice: every provider answers with Auto (`chatModel`
 * empty). Version 2 could name a provider the app no longer offers (`REMOVED_PROVIDERS`): every
 * role it held and its model choice are dropped - the chat then goes to another connected
 * provider, or to the start screen. Version 3 kept the composer's one model per provider: the
 * chat provider's becomes `chatModel` (`{ provider, id }`), the others are dropped (only that one
 * was in use); its per-role choices stay where they are, read as the chat provider's
 * (`roleModels` absent). A version from a newer app is read for what this one knows.
 */
export const migrateSettings = (stored: Record<string, unknown>): Record<string, unknown> => {
  let value = stored
  if ((typeof value.v === 'number' ? value.v : 0) === 0) {
    const { operator, ...rest } = value
    value = { ...rest, v: 1, roles: operator !== undefined ? { chat: operator } : {} }
  }
  // A choice left by anything before version 2 was never the person's: dropped.
  if (value.v === 1) value = { ...value, v: 2, chatModel: {} }
  if (value.v === 2) {
    value = {
      ...value,
      v: 3,
      roles: withoutRemoved(value.roles, (role) => role[1]),
      chatModel: withoutRemoved(value.chatModel, (choice) => choice[0]),
    }
  }
  if (value.v === 3) {
    const { chatModel, ...rest } = value
    const chat = (rest.roles as Record<string, unknown> | undefined)?.chat
    const id =
      chatModel && typeof chatModel === 'object' && typeof chat === 'string'
        ? (chatModel as Record<string, unknown>)[chat]
        : undefined
    value = {
      ...rest,
      v: 4,
      ...(typeof id === 'string' && id ? { chatModel: { provider: chat, id } } : {}),
    }
  }
  if (value.v === 4) value = { ...withServerIds(value), v: 5 }
  return value
}

/**
 * Version 5: the one "Local server" (`local`) became the first of the person's servers,
 * `local:main` (`MIGRATED_SERVER_ID`): every place a provider is named - a role, a model choice,
 * why Search by meaning turned off - names it so, and its own voices are that server's. Its name
 * and, when it had "Speech on another server", the second server come with its credential
 * (`state/servers-migrate.ts`: the vault is not read here).
 */
export const withServerIds = (value: Record<string, unknown>): Record<string, unknown> => {
  const moved = serverProvider(MIGRATED_SERVER_ID)
  const provider = (p: unknown) => (p === 'local' ? moved : p)
  const choice = (c: unknown) =>
    c && typeof c === 'object' && !Array.isArray(c)
      ? {
          ...(c as Record<string, unknown>),
          provider: provider((c as Record<string, unknown>).provider),
        }
      : c
  const out: Record<string, unknown> = { ...value }
  if (value.roles && typeof value.roles === 'object' && !Array.isArray(value.roles))
    out.roles = Object.fromEntries(
      Object.entries(value.roles as Record<string, unknown>).map(([k, v]) => [k, provider(v)]),
    )
  if (value.roleModels && typeof value.roleModels === 'object' && !Array.isArray(value.roleModels))
    out.roleModels = Object.fromEntries(
      Object.entries(value.roleModels as Record<string, unknown>).map(([k, v]) => [k, choice(v)]),
    )
  for (const key of [
    'chatModel',
    'searchModel',
    'transcriptionModel',
    'speechModel',
    'embeddingModel',
    'semanticOff',
  ])
    if (key in value) out[key] = choice(value[key])
  if (Array.isArray(value.ownVoices))
    out.ownVoices = value.ownVoices.map((v) =>
      v && typeof v === 'object' && !('server' in v) ? { ...v, server: MIGRATED_SERVER_ID } : v,
    )
  return out
}

/** A stored `{ provider, id }`, checked: a provider the app offers, an id of a sane length. */
/** At most this many pinned models, and this many recent ones (`pinnedModels`, `recentModels`). */
export const PINNED_MAX = 20
export const RECENT_MAX = 5

export const parseRoleModel = (value: unknown): RoleModel | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const { provider, id } = value as Record<string, unknown>
  return isProviderId(provider) && typeof id === 'string' && id.length > 0 && id.length <= 200
    ? { provider, id }
    : undefined
}

const parseSemanticOff = (value: unknown): SemanticOff | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const { reason, provider, model } = value as Record<string, unknown>
  if (reason === 'unsaved' || reason === 'device') return { reason }
  if ((reason !== 'provider' && reason !== 'model') || !isProviderId(provider)) return undefined
  return {
    reason,
    provider,
    ...(typeof model === 'string' && model.length > 0 && model.length <= 200 ? { model } : {}),
  }
}

/** A stored record without the entries that name a removed provider (`provider`: where it is named). */
const withoutRemoved = (
  stored: unknown,
  provider: (entry: [string, unknown]) => unknown,
): Record<string, unknown> =>
  stored && typeof stored === 'object' && !Array.isArray(stored)
    ? Object.fromEntries(
        Object.entries(stored).filter(
          (entry) => !REMOVED_PROVIDERS.includes(provider(entry) as string),
        ),
      )
    : {}

/** The stored choices of models in use, checked: a gateway's only. */
const parseGatewayUse = (value: unknown): AppSettings['modelUse'] => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const out: NonNullable<AppSettings['modelUse']> = {}
  for (const id of GATEWAY_PROVIDERS) {
    const use = parseModelUse((value as Record<string, unknown>)[id])
    if (use) out[id] = use
  }
  return Object.keys(out).length ? out : undefined
}

/** Stored settings, migrated, each field checked: anything unknown falls back to the default. */
export const parseSettings = (raw: string | null): AppSettings => {
  let value: Record<string, unknown> = {}
  try {
    const parsed = raw ? JSON.parse(raw) : {}
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      value = migrateSettings(parsed as Record<string, unknown>)
  } catch {
    /* not JSON */
  }
  const roles: AppSettings['roles'] = {}
  const storedRoles =
    value.roles && typeof value.roles === 'object' ? (value.roles as Record<string, unknown>) : {}
  for (const capability of CAPABILITIES)
    if (isProviderId(storedRoles[capability])) roles[capability] = storedRoles[capability]
  const chatModel = parseRoleModel(value.chatModel)
  const modelList = (v: unknown, max: number): RoleModel[] =>
    Array.isArray(v) ? v.flatMap((m) => parseRoleModel(m) ?? []).slice(0, max) : []
  const pinnedModels = modelList(value.pinnedModels, PINNED_MAX)
  const recentModels = modelList(value.recentModels, RECENT_MAX)
  const searchModel = parseRoleModel(value.searchModel)
  const transcriptionModel = parseRoleModel(value.transcriptionModel)
  const embeddingModel = parseRoleModel(value.embeddingModel)
  const semanticOff = parseSemanticOff(value.semanticOff)
  const speechModel = parseRoleModel(value.speechModel)
  const modelTuning = parseModelTunings(value.modelTuning)
  const agentPrefs = parseAgentPrefs(value.agentPrefs)
  const roleTuning = parseRoleTuning(value.roleTuning)
  const shortText = (v: unknown): string | undefined =>
    typeof v === 'string' && v.length > 0 && v.length <= 300 ? v : undefined
  const speechVoice = shortText(value.speechVoice)
  const deviceVoice = shortText(value.deviceVoice)
  // A record of choices (even an empty one) is the person's since version 4; none: the earlier ones.
  const storedRoles4 =
    value.roleModels && typeof value.roleModels === 'object' && !Array.isArray(value.roleModels)
      ? (value.roleModels as Record<string, unknown>)
      : undefined
  const roleModels: RoleModels | undefined = storedRoles4 ? {} : undefined
  if (storedRoles4 && roleModels)
    for (const tier of TIERS) {
      const choice = parseRoleModel(storedRoles4[tier])
      if (choice) roleModels[tier] = choice
    }
  const modelUse = parseGatewayUse(value.modelUse)
  const egressFromChat = parseChatSites(value.egressFromChat)
  const siteKeys = parseSiteKeys(value.siteKeys)
  const bargeIn = voiceTurnsBargeInOf(value.voiceTurnsBargeInMode, value.voiceTurnsBargeIn)
  return {
    v: SETTINGS_VERSION,
    language:
      value.language === 'auto' || isLocale(value.language)
        ? (value.language as AppSettings['language'])
        : 'auto',
    roles,
    approvalMode: APPROVAL_MODES.includes(value.approvalMode as ToolApprovalMode)
      ? (value.approvalMode as ToolApprovalMode)
      : DEFAULT_SETTINGS.approvalMode,
    imageGeneration: value.imageGeneration !== false,
    // The device only when it was chosen; anything else is a provider, as before.
    imageEngine: value.imageEngine === 'device' ? 'device' : 'provider',
    ...(DEVICE_IMAGE_MODELS.includes(value.deviceImageModel as DeviceModelId)
      ? { deviceImageModel: value.deviceImageModel as DeviceModelId }
      : {}),
    ...(chatModel ? { chatModel } : {}),
    ...(roleModels ? { roleModels } : {}),
    ...(typeof value.autoAcross === 'boolean' ? { autoAcross: value.autoAcross } : {}),
    pictures: PICTURE_CHOICES.includes(value.pictures as PictureChoice)
      ? (value.pictures as PictureChoice)
      : DEFAULT_SETTINGS.pictures,
    // On only when it was turned on: anything else (absent, a string) is off.
    webSearch: value.webSearch === true,
    // Off only when it was turned off: anything else (absent, a string) is on.
    memory: value.memory !== false,
    subagents: value.subagents !== false,
    localSearch: value.localSearch !== false,
    runJs: value.runJs !== false,
    runSql: value.runSql !== false,
    workspace: value.workspace !== false,
    egress: value.egress !== false,
    askUser: value.askUser !== false,
    egressAllow: isEgressAllow(value.egressAllow)
      ? value.egressAllow
      : DEFAULT_SETTINGS.egressAllow,
    ...(egressFromChat.length ? { egressFromChat } : {}),
    ...(siteKeys ? { siteKeys } : {}),
    // On only when it was turned on (it sends the person's text and costs money).
    semanticSearch: value.semanticSearch === true,
    // The device only when it was chosen; anything else is the provider, as before.
    semanticEngine: value.semanticEngine === 'device' ? 'device' : 'provider',
    ...(embeddingModel ? { embeddingModel } : {}),
    ...(DEVICE_EMBEDDING_MODELS.includes(value.deviceEmbeddingModel as DeviceModelId)
      ? { deviceEmbeddingModel: value.deviceEmbeddingModel as DeviceModelId }
      : {}),
    ...(semanticOff ? { semanticOff } : {}),
    ...(searchModel ? { searchModel } : {}),
    ...(pinnedModels.length ? { pinnedModels } : {}),
    ...(recentModels.length ? { recentModels } : {}),
    // Off only when turned off; the browser's dictation or the provider's voice only when chosen.
    dictation: value.dictation !== false,
    dictationEngine: value.dictationEngine === 'browser' ? 'browser' : 'provider',
    sttEngine: value.sttEngine === 'device' ? 'device' : 'provider',
    deviceSttModel: DEVICE_STT_MODELS.includes(value.deviceSttModel as DeviceModelId)
      ? (value.deviceSttModel as DeviceModelId)
      : DEFAULT_DEVICE_STT,
    ...(transcriptionModel ? { transcriptionModel } : {}),
    readAloud: value.readAloud !== false,
    readAloudEngine:
      value.readAloudEngine === 'provider' ||
      value.readAloudEngine === 'clone' ||
      value.readAloudEngine === 'model'
        ? value.readAloudEngine
        : 'device',
    ...(DEVICE_TTS_MODELS.includes(value.readModel as DeviceModelId)
      ? { readModel: value.readModel as DeviceModelId }
      : {}),
    ...(typeof value.readModelVoice === 'string' &&
    /^[A-Za-z0-9_]{1,32}$/.test(value.readModelVoice)
      ? { readModelVoice: value.readModelVoice }
      : {}),
    deviceVoices: parseDeviceVoices(value.deviceVoices),
    ...(typeof value.cloneVoice === 'string' && VOICE_NAME.test(value.cloneVoice)
      ? { cloneVoice: value.cloneVoice }
      : {}),
    ...(DEVICE_CLONE_MODELS.includes(value.cloneModel as DeviceModelId)
      ? { cloneModel: value.cloneModel as DeviceModelId }
      : {}),
    ...(speechModel ? { speechModel } : {}),
    ...(speechVoice ? { speechVoice } : {}),
    ...(deviceVoice ? { deviceVoice } : {}),
    ownVoices: parseOwnVoices(value.ownVoices),
    voiceApi: VOICE_APIS.includes(value.voiceApi as VoiceApi)
      ? (value.voiceApi as VoiceApi)
      : 'vllm',
    servers: parseServers(value.servers),
    ...(modelUse ? { modelUse } : {}),
    appearance: appearanceOf(value.appearance),
    ...(parseDecisionRole(value.decisionRole)
      ? { decisionRole: parseDecisionRole(value.decisionRole) as DecisionRole }
      : {}),
    ...(modelTuning ? { modelTuning } : {}),
    ...(agentPrefs ? { agentPrefs } : {}),
    ...(roleTuning ? { roleTuning } : {}),
    ...(parseChatThinking(value.thinking) ? { thinking: parseChatThinking(value.thinking) } : {}),
    skillsOff: Array.isArray(value.skillsOff)
      ? [...new Set(value.skillsOff.filter((n): n is string => typeof n === 'string'))].slice(
          0,
          200,
        )
      : [],
    selfSettings: value.selfSettings !== false,
    selfSettingsOff: Array.isArray(value.selfSettingsOff)
      ? [...new Set(value.selfSettingsOff.filter((n): n is string => typeof n === 'string'))].slice(
          0,
          50,
        )
      : [],
    voiceChat: value.voiceChat !== false,
    ...(value.voiceChatWay === 'gemini-live' || value.voiceChatWay === 'chain'
      ? { voiceChatWay: value.voiceChatWay }
      : {}),
    voiceChatName:
      typeof value.voiceChatName === 'string'
        ? Array.from(value.voiceChatName.replace(/\s+/g, ' ').trim())
            .slice(0, VOICE_CHAT_NAME_CHARS)
            .join('')
            .trim()
        : '',
    voiceChatSilenceMinutes: minutesOf(value.voiceChatSilenceMinutes, 60, 3),
    voiceChatMaxMinutes: minutesOf(value.voiceChatMaxMinutes, 120, 30),
    voiceChatStrict: value.voiceChatStrict === true,
    voiceChatAutopilot: value.voiceChatAutopilot !== false,
    voiceChatAutopilotSeenVersion: Number.isSafeInteger(value.voiceChatAutopilotSeenVersion)
      ? Math.max(0, value.voiceChatAutopilotSeenVersion as number)
      : 0,
    voiceChatConsent: Array.isArray(value.voiceChatConsent)
      ? [...new Set(value.voiceChatConsent.filter(isProviderId))].slice(0, 40)
      : [],
    voiceChatTasks: value.voiceChatTasks !== false,
    voiceChatTaskTokens: taskTokensOf(value.voiceChatTaskTokens),
    // Open only when it was chosen: on a loudspeaker the assistant can hear itself.
    voiceTurnsBargeInMode: bargeIn,
    voiceTurnsBargeIn: bargeIn === 'confirmed',
  }
}

/** A stored look, checked: one of `APPEARANCES`, anything else `standard`. */
export const appearanceOf = (value: unknown): Appearance =>
  APPEARANCES.includes(value as Appearance) ? (value as Appearance) : 'standard'

const localCopy = (): AppSettings => {
  try {
    return parseSettings(localStorage.getItem(KEY))
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

/**
 * The look and the language as localStorage holds them, whichever store the app is on: without
 * asking for the choice (`side.ts`), so they can come before it. The page is told nothing: after
 * the storage switch's move this copy is old.
 */
export const readLocalLook = (): Pick<AppSettings, 'appearance' | 'language'> => {
  const { appearance, language } = localCopy()
  return { appearance, language }
}

export const readSettings = (): AppSettings => {
  const ports = portSide()
  if (ports) return ports.settings.read()
  const settings = localCopy()
  // The servers' names, wherever a provider's name is shown, are the settings' as read now.
  setServers(settings.servers)
  return settings
}

export const writeSettings = (settings: AppSettings): void => {
  const ports = portSide()
  if (ports) return ports.settings.write(settings)
  // This tab is going away (it wipes the device, or another tab replaced it): nothing comes back.
  if (isFrozen()) return
  try {
    localStorage.setItem(KEY, JSON.stringify(settings))
  } catch {
    /* private mode: the choice lasts for this visit */
  }
}

/** A change of the settings: the fields it sets, or a function of the settings AS STORED. */
export type SettingsPatch = Partial<AppSettings> | ((stored: AppSettings) => Partial<AppSettings>)

/**
 * Change the settings: what is stored NOW is read again and only the patch goes over it - never
 * this tab's copy, which another tab (an installed app window and a browser tab share the
 * storage) may have changed since. Returns what was written.
 */
export const updateSettings = (patch: SettingsPatch): AppSettings => {
  const ports = portSide()
  let next: AppSettings
  if (ports) next = ports.settings.update(patch)
  else {
    const stored = readSettings()
    next = {
      ...stored,
      ...(typeof patch === 'function' ? patch(stored) : patch),
      v: SETTINGS_VERSION,
    }
    writeSettings(next)
  }
  setServers(next.servers)
  for (const listener of written) listener(next)
  return next
}

const written = new Set<(settings: AppSettings) => void>()

/**
 * The settings written in THIS tab by something other than the screen that holds them (a tool of
 * the agent: `make_voice` adds a voice): the app's state follows. Returns the unsubscribe.
 */
export const onSettingsWritten = (listener: (settings: AppSettings) => void): (() => void) => {
  written.add(listener)
  return () => written.delete(listener)
}

/** Written here by no screen (what an old window made stricter): the same listeners are told. */
export const tellSettingsWritten = (settings: AppSettings): void => {
  for (const listener of written) listener(settings)
}

/**
 * Another tab changed the settings: `apply` gets them read again from the storage, migrated and
 * checked as any read is (`parseSettings`) - never the other tab's text as it came.
 */
export const followSettings = (apply: (settings: AppSettings) => void): (() => void) =>
  portSide()?.settings.follow(apply) ?? onOtherTabChange('settings', () => apply(readSettings()))

/** The settings key (the "delete everything" of Settings removes it). */
export const SETTINGS_KEY = KEY

/** A voice made on this device (`deviceVoices`). */
export interface DeviceVoice {
  name: string
  createdAt: number
}

/** At most this many voices on this device (each keeps a clip here). */
export const MAX_DEVICE_VOICES = 5

/** The stored list, checked again when read: a record that does not fit is left out. */
export const parseDeviceVoices = (value: unknown): DeviceVoice[] => {
  if (!Array.isArray(value)) return []
  const out: DeviceVoice[] = []
  for (const raw of value) {
    const v = raw as Record<string, unknown> | null
    if (!v || typeof v.name !== 'string' || !VOICE_NAME.test(v.name)) continue
    if (out.some((o) => o.name === v.name)) continue
    out.push({
      name: v.name,
      createdAt: typeof v.createdAt === 'number' && Number.isFinite(v.createdAt) ? v.createdAt : 0,
    })
    if (out.length >= MAX_DEVICE_VOICES) break
  }
  return out
}

/**
 * A model's fine settings as stored now (`agent/tuning.ts`): its window, thinking, output cap and
 * tool way - empty for Auto. The one reader for whoever needs a model's overrides.
 */
export const modelOverrides = (provider: ProviderId, id: string): ModelTuning =>
  tuningOf(readSettings().modelTuning, provider, id)
