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
  MODEL_ROLES,
  PREF_KEYS,
  PROVIDERS,
  PROVIDER_LABELS,
  LOCAL_SERVER_SETTING,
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
  /** The same as the person's user settings give it (`read` when nothing else sets it). */
  userRead?: (key: string) => unknown
  /** The roles whose custom address is not used here (`ownAddresses` in `providers.ts`). */
  withheld?: () => readonly ModelRole[]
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
  const userRead = deps.userRead ?? deps.read

  /** A role's custom address, where it may be used: a key is only ever sent where it was set for. */
  const addressOf = (role: ModelRole): string =>
    deps.withheld?.().includes(role) ? '' : str(deps.read(`${ROLE_SETTING[role]}.baseUrl`))

  /** The provider an address in the user settings was set for. */
  const ownProvider = (role: ModelRole): string =>
    str(userRead(`${ROLE_SETTING[role]}.provider`)) || str(userRead('model.provider'))

  /**
   * The OpenAI-compatible server's address: its own setting (written by the setup card), else the
   * model's when the model is that server's (a setup from before the setting existed).
   */
  const localServer = (): string | undefined =>
    str(deps.read(LOCAL_SERVER_SETTING)) ||
    (str(deps.read('model.provider')) === 'openai-compatible' ? addressOf('main') : '') ||
    undefined

  /**
   * Where the key for `provider` is used, as the person's USER settings say it - a workspace's
   * never decide where a key goes. Every place that can name an address for it counts: the three
   * roles and the code index (a decision model of OpenAI's or Google's takes none). `undefined`:
   * all at the provider's own address. More than one address: a `SettingsError`, nothing sent.
   */
  const keyAddressOf = (provider: ProviderId): string | undefined => {
    const user = (key: string): string => str(userRead(key))
    const main = user('model.provider')
    const used = new Set<string>()
    const use = (address: string, setting: string): void =>
      void used.add(checkBaseUrl(address, `dudkoAgent.${setting}`) ?? '')
    for (const role of MODEL_ROLES) {
      if (ownProvider(role) !== provider) continue
      const own = user(`${ROLE_SETTING[role]}.baseUrl`)
      // A role on the model's provider without an address of its own takes the model's.
      if (own) use(own, `${ROLE_SETTING[role]}.baseUrl`)
      else use(provider === main ? user('model.baseUrl') : '', 'model.baseUrl')
    }
    // The code index: its own address. Without one it goes where the model does; for a provider
    // that is not the model's, to that provider's own, when the index is on.
    if ((user('codeIndex.provider') || main) === provider) {
      const own = user('codeIndex.baseUrl')
      if (own) use(own, 'codeIndex.baseUrl')
      else if (provider !== main && userRead('codeIndex.enabled') === true) used.add('')
    }
    if (used.size > 1) {
      throw new SettingsError(
        `Nothing was sent: your settings use the ${PROVIDER_LABELS[provider]} key at more than one address. Give every place that uses ${PROVIDER_LABELS[provider]} the same base URL.`,
      )
    }
    return [...used][0] || undefined
  }

  /**
   * The address a provider's listing is read from: the server's; for the chat's provider, the one
   * the chat sends its key to; for another, where the person's settings use that key.
   */
  const baseUrlOf = (provider: ProviderId): string | undefined =>
    provider === 'openai-compatible'
      ? localServer()
      : str(deps.read('model.provider')) === provider
        ? addressOf('main') || undefined
        : keyAddressOf(provider)

  /**
   * A setup from before the server's own setting: its address only in `model.baseUrl`. Kept in
   * the setting before anything clears that, so the server stays connected.
   */
  const pinLocalServer = async (): Promise<void> => {
    if (str(deps.read(LOCAL_SERVER_SETTING))) return
    const server = localServer()
    if (server) await deps.write(LOCAL_SERVER_SETTING, server)
  }

  /** The roles whose address in the user settings is the local server's. */
  const rolesOnServer = (): ModelRole[] =>
    MODEL_ROLES.filter((role) => ownProvider(role) === 'openai-compatible')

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
    const hasKey =
      isProvider(provider) && (keys[provider] || (keyOptional(provider) && !!localServer()))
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
    const baseUrl = localServer()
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
      ...(deps.withheld?.().length ? { addressNotUsed: [...deps.withheld()] } : {}),
      ready: !missing,
      ...(missing ? { missing } : {}),
      prefs,
    }
  }

  /**
   * A key pasted in the setup card: checked against the provider's listing BEFORE it is kept (a
   * key the provider refuses is never saved), then saved. The models in use are left as they are
   * (adding a provider is not choosing it): only when the chat has no model it can run - none set,
   * or one of a provider without a key - is this provider made the chat's, with its default model;
   * and when it already is the chat's, a model it no longer lists is replaced by its default.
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
    const local = provider === 'openai-compatible'
    if (local && !baseUrl) {
      return {
        ok: false,
        error: "The server's address is needed (https://…/v1, or http://localhost…).",
      }
    }
    let list: ListedModel[]
    let listed: ListedModel[]
    try {
      listed = await deps.list(provider, key, local ? baseUrl : undefined)
      list = chatModels(provider, listed)
    } catch (err) {
      return {
        ok: false,
        error: `The key was not saved: ${err instanceof Error ? err.message : String(err)}`,
      }
    }
    // Whether the chat could run before this key: its provider and model set, and a key for it
    // (the local server: its address).
    const before = str(deps.read('model.provider'))
    const runnable =
      isProvider(before) &&
      !!str(deps.read('model.id')) &&
      (keyOptional(before) ? !!localServer() : await deps.keys.has(before))
    if (key) await deps.keys.set(provider, key)
    else await deps.keys.remove(provider)
    listings.set(provider, { at: now(), models: list })
    if (local) {
      // Every role that runs on that server moved with it.
      for (const role of rolesOnServer()) await deps.write(`${ROLE_SETTING[role]}.baseUrl`, baseUrl)
      await deps.write(LOCAL_SERVER_SETTING, baseUrl)
    }
    if (before === provider) {
      const keep = str(deps.read('model.id'))
      // A model the provider still lists is the person's choice, whatever its name looks like.
      if (!keep || !listed.some((m) => m.id === keep)) {
        await deps.write('model.id', pickDefaultModel(provider, list)?.id ?? '')
      }
    } else if (!runnable) {
      await deps.write('model.provider', provider)
      // Another provider's address (a proxy, a server) is not this one's.
      await deps.write('model.baseUrl', local ? baseUrl : undefined)
      // The roles that follow the main model follow it to this provider: an address they kept was
      // the old provider's (this key must never go to it) - as `setModel` does. A model of their
      // own was the old provider's, which has no key: they take the new model's.
      for (const r of ['planner', 'synthesizer'] as const) {
        if (!str(userRead(`${ROLE_SETTING[r]}.provider`))) {
          await deps.write(`${ROLE_SETTING[r]}.baseUrl`, undefined)
          if (str(deps.read(`${ROLE_SETTING[r]}.id`))) {
            await deps.write(`${ROLE_SETTING[r]}.id`, undefined)
          }
        }
      }
      await deps.write('model.id', pickDefaultModel(provider, list)?.id ?? '')
    }
    deps.changed()
    return { ok: true }
  }

  const removeKey = async (provider: ProviderId): Promise<void> => {
    await deps.keys.remove(provider)
    // A planner / answer of its own on that provider cannot run now, while the main model (on
    // another provider) still can: it goes back to the model's. The main model is never changed
    // here - when it was that provider's, the chat asks for its key again and keeps the choice.
    const main = str(deps.read('model.provider'))
    if (main !== provider) {
      for (const r of ['planner', 'synthesizer'] as const) {
        if (str(deps.read(`${ROLE_SETTING[r]}.provider`)) !== provider) continue
        await deps.write(`${ROLE_SETTING[r]}.provider`, undefined)
        await deps.write(`${ROLE_SETTING[r]}.id`, undefined)
        await deps.write(`${ROLE_SETTING[r]}.baseUrl`, undefined)
      }
    }
    // The local server has no key: removing it forgets its address, and the roles on it lose it
    // too (the chat asks again, never another address).
    if (keyOptional(provider)) {
      for (const role of rolesOnServer())
        await deps.write(`${ROLE_SETTING[role]}.baseUrl`, undefined)
      await deps.write(LOCAL_SERVER_SETTING, undefined)
    }
    listings.delete(provider)
    deps.changed()
  }

  /** A role's model (the settings panel's Models). `''` for the planner / the answer: the main model again. */
  const setModel = async (
    role: ModelRole,
    provider: ProviderId,
    model: string,
  ): Promise<SetupResult> => {
    const prefix = ROLE_SETTING[role]
    if (role !== 'main' && model === '') {
      await deps.write(`${prefix}.provider`, undefined)
      await deps.write(`${prefix}.id`, undefined)
      // The model's again, its address too: never an address kept for another provider.
      await deps.write(`${prefix}.baseUrl`, undefined)
      deps.changed()
      return { ok: true }
    }
    if (!MODEL_ID.test(model)) return { ok: false, error: 'not a model id' }
    if (!keyOptional(provider) && !(await deps.keys.has(provider))) {
      return { ok: false, error: 'no key is saved for that provider' }
    }
    const main = str(deps.read('model.provider'))
    const mainBase = addressOf('main')
    const local = provider === 'openai-compatible'
    const server = local ? localServer() : undefined
    if (local && !server) return { ok: false, error: "the server's address is not saved" }
    await pinLocalServer()
    // The provider this role ran on until now (a role without its own: the main model's).
    const was = role === 'main' ? main : str(deps.read(`${prefix}.provider`)) || main
    // And the one a kept address was set for (a workspace may have the role on another).
    const keptFor = ownProvider(role)
    // A role on the local server names it itself: its address must never follow the main model
    // to another provider (and that provider's key to the server).
    await deps.write(
      `${prefix}.provider`,
      role === 'main' || local || provider !== main ? provider : undefined,
    )
    await deps.write(`${prefix}.id`, model)
    // The address goes with the provider: the local server's own, and another provider's (a proxy)
    // never carried over to this one. The same provider keeps what the person set.
    if (local) await deps.write(`${prefix}.baseUrl`, server)
    else if (was !== provider || keptFor !== provider) {
      await deps.write(`${prefix}.baseUrl`, undefined)
    }
    if (role === 'main' && was === provider && keptFor !== provider) {
      for (const r of ['planner', 'synthesizer'] as const) {
        if (str(userRead(`${ROLE_SETTING[r]}.provider`))) continue
        await deps.write(`${ROLE_SETTING[r]}.baseUrl`, undefined)
      }
    }
    if (role === 'main' && was !== provider) {
      // The roles that follow the main model follow it to the new provider: an address they kept
      // was the old provider's. A role with a model of its own (the same provider as the model,
      // another model) keeps it: it now names that provider itself, with that provider's own
      // address - never the new one's.
      for (const r of ['planner', 'synthesizer'] as const) {
        const p = ROLE_SETTING[r]
        if (str(deps.read(`${p}.provider`))) continue
        if (str(deps.read(`${p}.id`)) && isProvider(was)) {
          await deps.write(`${p}.provider`, was)
          const own = addressOf(r) || (was === 'openai-compatible' ? localServer() : mainBase)
          await deps.write(`${p}.baseUrl`, own || undefined)
        } else {
          await deps.write(`${p}.baseUrl`, undefined)
        }
      }
    }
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

  return {
    state,
    saveKey,
    removeKey,
    models,
    setModel,
    setPref,
    autoModel,
    baseUrlOf,
    keyAddressOf,
  }
}

export type Setup = ReturnType<typeof createSetup>
