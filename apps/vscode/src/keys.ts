// The providers' API keys, in VS Code's SecretStorage (the OS keychain) - never in a setting, a
// file of the workspace, the webview, an event or a log. One entry per provider.
import { isProvider, type ProviderId } from './providers.ts'

/** What `vscode.SecretStorage` offers (a test double implements it too). */
export interface SecretStore {
  get(key: string): PromiseLike<string | undefined>
  store(key: string, value: string): PromiseLike<void>
  delete(key: string): PromiseLike<void>
}

export const KEY_MAX_CHARS = 4096

/** The secret's name for a provider. */
export const secretNameOf = (provider: ProviderId): string => `dudkoAgent.apiKey.${provider}`

/** A key as typed: trimmed; `undefined` = refused (empty, too long, whitespace inside). */
export const cleanKey = (raw: unknown): string | undefined => {
  if (typeof raw !== 'string') return undefined
  const key = raw.trim()
  if (!key || key.length > KEY_MAX_CHARS || /\s/.test(key)) return undefined
  return key
}

export interface KeyStore {
  get(provider: ProviderId): Promise<string | undefined>
  set(provider: ProviderId, key: string): Promise<void>
  remove(provider: ProviderId): Promise<void>
  has(provider: ProviderId): Promise<boolean>
}

export const createKeyStore = (secrets: SecretStore): KeyStore => ({
  get: async (provider) =>
    isProvider(provider) ? cleanKey(await secrets.get(secretNameOf(provider))) : undefined,
  set: async (provider, raw) => {
    if (!isProvider(provider)) throw new Error('unknown provider')
    const key = cleanKey(raw)
    if (!key) throw new Error('the key is empty or not a single word')
    await secrets.store(secretNameOf(provider), key)
  },
  remove: async (provider) => {
    if (isProvider(provider)) await secrets.delete(secretNameOf(provider))
  },
  has: async (provider) =>
    isProvider(provider) && cleanKey(await secrets.get(secretNameOf(provider))) !== undefined,
})
