import { isProviderId, PROVIDERS, type ProviderId } from './providers.ts'

/**
 * What the panel remembers besides the key: the provider and the model id, in
 * `chrome.storage.local` under ONE key. Never the key itself - that is the core's encrypted vault
 * (IndexedDB, a non-extractable AES-GCM key: `VaultCredentialStore`), and only there.
 */

export const SETTINGS_KEY = 'dd-agent/settings'

export interface Settings {
  provider: ProviderId
  model: string
}

export const DEFAULT_SETTINGS: Settings = {
  provider: 'google',
  model: PROVIDERS.google.defaultModel,
}

/** A model id as typed: trimmed, one line, at most 200 characters - else undefined. */
export const cleanModelId = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const id = value.trim()
  if (!id || id.length > 200 || /[\s\u0000-\u001f\u007f]/.test(id)) return undefined
  return id
}

/** Whatever storage held, as settings: anything unknown falls back to the defaults. */
export const parseSettings = (value: unknown): Settings => {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const provider = isProviderId(v.provider) ? v.provider : DEFAULT_SETTINGS.provider
  const model = cleanModelId(v.model) ?? PROVIDERS[provider].defaultModel
  return { provider, model }
}

/** A key as pasted: trimmed; one line of printable characters, at most 512 - else undefined. */
export const cleanApiKey = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const key = value.trim()
  if (!key || key.length > 512 || /[^\x21-\x7e]/.test(key)) return undefined
  return key
}

export const loadSettings = async (): Promise<Settings> =>
  parseSettings((await chrome.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY])

export const saveSettings = async (settings: Settings): Promise<void> => {
  await chrome.storage.local.set({ [SETTINGS_KEY]: parseSettings(settings) })
}
