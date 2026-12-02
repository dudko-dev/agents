// The quick start in the chat (the host's half): what the chat shows of the setup (`SetupState`:
// which providers have a key, the models in use, the panel's switches - never a key), and what its
// buttons do - a key saved (checked against the provider's listing first, then kept in
// SecretStorage), a model picked from the provider's own listing (`models.ts`), a switch written.
// No `vscode` here: the settings and the keys come in as functions (`extension.ts` passes VS
// Code's), so it is tested in Node (`tests/setup.test.ts`).
//
// What it writes: the person's USER settings only (`dudkoAgent.model.*`, the panel's switches),
// never a workspace's; the key only to SecretStorage. The webview never keeps the key: it sends
// it once and clears the field.
import { cleanKey, type KeyStore } from './keys.ts'
import { ListingError, chatModels, pickDefaultModel, type ListedModel } from './models.ts'
import { SettingsError, checkBaseUrl } from './providers.ts'
import {
  MODEL_ID,
  PREF_KEYS,
  PROVIDERS,
  ROLE_SETTING,
  isProvider,
  keyOptional,
  prefValueOf,
  type ModelRole,
  type ProviderId,
  type RoleModel,
  type SetupState,
} from './setup-names.ts'

export interface SetupDeps {
  /** A setting's value now (`dudkoAgent.<key>`). */
  read: (key: string) => unknown
  /** Write a setting to the person's user settings (`undefined`: back to its default). */
  write: (key: string, value: unknown) => Promise<void>
  keys: KeyStore
  /** The provider's listing (`models.ts`'s `listModels`). */
  list: (provider: ProviderId, key: string | undefined, baseURL?: string) => Promise<ListedModel[]>
  /** Settings or keys changed: the next turn builds a new agent. */
  changed: () => void
  now?: () => number
}

export type SetupResult = { ok: true } | { ok: false; error: string }

/** A listing is read again after this (ms). */
export const LISTING_TTL_MS = 10 * 60 * 1000

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

export const createSetup = (deps: SetupDeps) => {
  const now = deps.now ?? Date.now
  const listings = new Map<ProviderId, { at: number; models: ListedModel[] }>()

  const baseUrlOf = (provider: ProviderId): string | undefined =>
    str(deps.read('model.provider')) === provider || provider === 'openai-compatible'
      ? str(deps.read('model.baseUrl')) || undefined
      : undefined

  /** The provider's chat models (cached), read with its key. */
  const models = async (provider: ProviderId, fresh = false): Promise<ListedModel[]> => {
    const cached = listings.get(provider)
    if (!fresh && cached && now() - cached.at < LISTING_TTL_MS) return cached.models
    const key = await deps.keys.get(provider)
    if (!key && !keyOptional(provider)) throw new ListingError('no key is saved for it')
    const list = chatModels(provider, await deps.list(provider, key, baseUrlOf(provider)))
    listings.set(provider, { at: now(), models: list })
    return list
  }

  const roleOf = (role: ModelRole): RoleModel | undefined => {
    const prefix = ROLE_SETTING[role]
    const provider = str(deps.read(`${prefix}.provider`))
    const model = str(deps.read(`${prefix}.id`))
    if (role === 'main') return isProvider(provider) && model ? { provider, model } : undefined
    if (!provider && !model) return undefined
    const main = str(deps.read('model.provider'))
    const p = provider || main
    return isProvider(p) && model ? { provider: p, model } : undefined
  }

  /** No model set but a key: the default of the listing, kept in the settings. */
  const autoModel = async (provider: ProviderId): Promise<string | undefined> => {
    try {
      const picked = pickDefaultModel(provider, await models(provider))
      if (!picked) return undefined
      if (str(deps.read('model.provider')) === provider && !str(deps.read('model.id'))) {
        await deps.write('model.id', picked.id)
      }
      return picked.id
    } catch {
      return undefined
    }
  }

  const state = async (): Promise<SetupState> => {
    const keys = {} as Record<ProviderId, boolean>
    for (const p of PROVIDERS) keys[p] = await deps.keys.has(p)
    const provider = str(deps.read('model.provider'))
    let main = roleOf('main')
    const hasKey = isProvider(provider) && (keys[provider] || keyOptional(provider))
    if (hasKey && !main && isProvider(provider)) {
      const id = await autoModel(provider)
      if (id) main = { provider, model: id }
    }
    const prefs: Record<string, boolean | string> = {}
    for (const k of PREF_KEYS) {
      const v = deps.read(k)
      if (typeof v === 'boolean' || typeof v === 'string') prefs[k] = v
    }
    const planner = roleOf('planner')
    const synthesizer = roleOf('synthesizer')
    const baseUrl = str(deps.read('model.baseUrl'))
    const missing = !isProvider(provider)
      ? 'provider'
      : !hasKey
        ? 'key'
        : !main
          ? 'model'
          : undefined
    return {
      keys,
      ...(main ? { main } : {}),
      ...(planner ? { planner } : {}),
      ...(synthesizer ? { synthesizer } : {}),
      ...(baseUrl ? { baseUrl } : {}),
      ready: !missing,
      ...(missing ? { missing } : {}),
      prefs,
    }
  }

  /**
   * A key pasted in the setup card: checked against the provider's listing BEFORE it is kept (a
   * key the provider refuses is never saved), then saved, the provider made the chat's, and - when
   * it had none of this provider - its default model picked.
   */
  const saveKey = async (
    provider: ProviderId,
    rawKey: string,
    rawBaseUrl?: string,
  ): Promise<SetupResult> => {
    const key = rawKey.trim() ? cleanKey(rawKey) : undefined
    if (!key && !keyOptional(provider)) {
      return { ok: false, error: 'Paste the key: one word, no spaces.' }
    }
    let baseUrl: string | undefined
    try {
      baseUrl = checkBaseUrl(rawBaseUrl ?? '', 'The server address')
    } catch (err) {
      return { ok: false, error: (err as SettingsError).message }
    }
    if (provider === 'openai-compatible' && !baseUrl) {
      return {
        ok: false,
        error: "The server's address is needed (https://…/v1, or http://localhost…).",
      }
    }
    let list: ListedModel[]
    try {
      list = chatModels(provider, await deps.list(provider, key, baseUrl))
    } catch (err) {
      return {
        ok: false,
        error: `The key was not saved: ${err instanceof Error ? err.message : String(err)}`,
      }
    }
    if (key) await deps.keys.set(provider, key)
    else await deps.keys.remove(provider)
    listings.set(provider, { at: now(), models: list })
    const before = str(deps.read('model.provider'))
    const keep = before === provider ? str(deps.read('model.id')) : ''
    const stillListed = keep && list.some((m) => m.id === keep)
    await deps.write('model.provider', provider)
    await deps.write('model.baseUrl', provider === 'openai-compatible' ? baseUrl : undefined)
    if (!stillListed) {
      const picked = pickDefaultModel(provider, list)
      await deps.write('model.id', picked?.id ?? '')
    }
    deps.changed()
    return { ok: true }
  }

  const removeKey = async (provider: ProviderId): Promise<void> => {
    await deps.keys.remove(provider)
    listings.delete(provider)
    deps.changed()
  }

  /** A role's model (the chip). `''` for the planner / the answer: the main model again. */
  const setModel = async (
    role: ModelRole,
    provider: ProviderId,
    model: string,
  ): Promise<SetupResult> => {
    const prefix = ROLE_SETTING[role]
    if (role !== 'main' && model === '') {
      await deps.write(`${prefix}.provider`, undefined)
      await deps.write(`${prefix}.id`, undefined)
      deps.changed()
      return { ok: true }
    }
    if (!MODEL_ID.test(model)) return { ok: false, error: 'not a model id' }
    if (!keyOptional(provider) && !(await deps.keys.has(provider))) {
      return { ok: false, error: 'no key is saved for that provider' }
    }
    const main = str(deps.read('model.provider'))
    await deps.write(
      `${prefix}.provider`,
      role === 'main' || provider !== main ? provider : undefined,
    )
    await deps.write(`${prefix}.id`, model)
    deps.changed()
    return { ok: true }
  }

  /** One of the panel's switches (`PREF_GROUPS`), and nothing else. */
  const setPref = async (key: string, value: unknown): Promise<SetupResult> => {
    const v = prefValueOf(key, value)
    if (v === undefined) return { ok: false, error: 'not a setting of the panel' }
    await deps.write(key, v)
    deps.changed()
    return { ok: true }
  }

  return { state, saveKey, removeKey, models, setModel, setPref, autoModel }
}

export type Setup = ReturnType<typeof createSetup>
