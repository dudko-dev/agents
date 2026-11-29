import type { ToolApprovalMode } from '@dudko.dev/agent-web'
import { isLocale, type Locale } from '../i18n/detect.ts'
import { REMOVED_PROVIDERS, isProviderId, type ProviderId } from '../providers/types.ts'
import { storageKey } from '../storage.ts'

/**
 * What a provider can be chosen for. `chat` and `image` are used now; each later phase reads its
 * own (`speech`, `transcription`, `embeddings`, `decision`, `search`), so a person can take images
 * from one provider and chat with another.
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

/** The version of the stored settings; `migrateSettings` brings any earlier one up to it. */
export const SETTINGS_VERSION = 3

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
   * The ONE model that answers in the chat, per provider (the composer's menu). No entry: Auto -
   * the three tiers. Since version 2.
   */
  chatModel: Partial<Record<ProviderId, string>>
  /** The skills switched off (built-in or the person's own), by name. */
  skillsOff: string[]
  /**
   * When the person asks for a picture: ask, always generate, always draw (`PICTURE_CHOICES`).
   * Added without a version: a record without it reads as `ask`, the default - nothing to migrate.
   */
  pictures: PictureChoice
}

export const DEFAULT_SETTINGS: AppSettings = {
  v: SETTINGS_VERSION,
  language: 'auto',
  roles: {},
  approvalMode: 'ask-writes',
  imageGeneration: true,
  chatModel: {},
  skillsOff: [],
  pictures: 'ask',
}

const KEY = storageKey('settings')
const MODES: ToolApprovalMode[] = ['autopilot', 'ask-writes', 'ask-all', 'read-only']

/**
 * Any stored settings, as the current version. Version 0 (no `v`) had one `operator`: it becomes
 * `roles.chat`. Version 1 had no model choice: every provider answers with Auto (`chatModel`
 * empty). Version 2 could name a provider the app no longer offers (`REMOVED_PROVIDERS`): every
 * role it held and its model choice are dropped - the chat then goes to another connected
 * provider, or to the start screen. A version from a newer app is read for what this one knows.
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
  return value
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
  const chatModel: AppSettings['chatModel'] = {}
  const storedModels =
    value.chatModel && typeof value.chatModel === 'object' && !Array.isArray(value.chatModel)
      ? (value.chatModel as Record<string, unknown>)
      : {}
  for (const [provider, id] of Object.entries(storedModels))
    if (isProviderId(provider) && typeof id === 'string' && id && id.length <= 200)
      chatModel[provider] = id
  return {
    v: SETTINGS_VERSION,
    language:
      value.language === 'auto' || isLocale(value.language)
        ? (value.language as AppSettings['language'])
        : 'auto',
    roles,
    approvalMode: MODES.includes(value.approvalMode as ToolApprovalMode)
      ? (value.approvalMode as ToolApprovalMode)
      : DEFAULT_SETTINGS.approvalMode,
    imageGeneration: value.imageGeneration !== false,
    chatModel,
    pictures: PICTURE_CHOICES.includes(value.pictures as PictureChoice)
      ? (value.pictures as PictureChoice)
      : DEFAULT_SETTINGS.pictures,
    skillsOff: Array.isArray(value.skillsOff)
      ? [...new Set(value.skillsOff.filter((n): n is string => typeof n === 'string'))].slice(
          0,
          200,
        )
      : [],
  }
}

export const readSettings = (): AppSettings => {
  try {
    return parseSettings(localStorage.getItem(KEY))
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export const writeSettings = (settings: AppSettings): void => {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings))
  } catch {
    /* private mode: the choice lasts for this visit */
  }
}

/** The settings key (the "delete everything" of Settings removes it). */
export const SETTINGS_KEY = KEY
