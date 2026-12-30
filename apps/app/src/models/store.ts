import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { VoiceModels } from '../agent/voice.ts'
import { ProviderError, asProviderError, type ProviderErrorCode } from '../providers/errors.ts'
import { listModels } from '../providers/registry.ts'
import type { Listing, ModelInfo, ProviderId } from '../providers/types.ts'
import {
  followSettings,
  onSettingsWritten,
  readSettings,
  type AppSettings,
} from '../state/settings.ts'
import { deleteModels, getModels, putModels, type ModelsRecord } from '../state/models-db.ts'
import { getCredential } from '../state/vault.ts'
import { onOtherTabChange } from '../storage.ts'
import { eligibleModels } from './tiers.ts'
import type { Tier } from './families.ts'
import { LISTING_SCHEMA, isOutdated, isStale, pickTiers } from './tiers.ts'
import { imageModels, pickImageModel } from './image.ts'
import { keepEmbeddings } from './embeddings.ts'
import { handPicked, modelUseOf, modelsInUse } from './in-use.ts'
import { rankedVoiceModels } from './voice.ts'

/**
 * The one owner of the providers' model listings: reading them (IndexedDB), refreshing them (on
 * demand, or when older than seven days), storing a new one (a key connected or checked again),
 * the choices kept before settings version 4 (`overrides`, read as the chat provider's),
 * forgetting a provider. Every view reads it through `useModels` / `useListings`
 * (`useSyncExternalStore`), so a change anywhere - Settings' "Check the key", the Models screen -
 * is the picks everywhere at once.
 */
export interface ModelsEntry {
  record?: ModelsRecord
  /** The stored record was read (it may not exist). */
  loaded: boolean
  refreshing: boolean
  /** Why the last read failed; kept while it is read again, gone once a read worked. */
  error?: ProviderError
  /** It is read again by itself soon (`READ_AGAIN`): nothing to tell the person yet. */
  again?: boolean
}

const EMPTY: ModelsEntry = { loaded: false, refreshing: false }
/** The voice models a call was refused since the page was loaded (`modelsStore.refused`). */
const refusedHere = new Map<ProviderId, ReadonlySet<string>>()
const entries = new Map<ProviderId, ModelsEntry>()
const listeners = new Set<() => void>()
const loading = new Set<ProviderId>()

/** When a listing nobody asked for could not be read, it is read again after each of these. */
export const READ_AGAIN: readonly number[] = [2_000, 10_000, 60_000]
/** The failures that may pass by themselves (never a refused key). */
const MAY_PASS: ReadonlySet<ProviderErrorCode> = new Set([
  'network',
  'offline',
  'server',
  'rate-limited',
])
const timers = new Map<ProviderId, ReturnType<typeof setTimeout>>()
const stopTimer = (provider: ProviderId) => {
  clearTimeout(timers.get(provider))
  timers.delete(provider)
}

/**
 * A listing read on the app's own account (a start, a restore, a key come from another tab): a
 * failure that may pass is tried again. Without this a provider whose first read failed had no
 * models, and nothing to answer with, until the page was loaded again.
 */
const readQuietly = async (provider: ProviderId, attempt = 0): Promise<void> => {
  stopTimer(provider)
  const told = Boolean(entries.get(provider)?.error)
  // Told from the second failure on: one that passes in a moment says nothing.
  if (!told) set(provider, { again: true })
  try {
    await modelsStore.refresh(provider)
  } catch (err) {
    const passes = MAY_PASS.has(asProviderError(err).code) && attempt < READ_AGAIN.length
    if (told || !passes) set(provider, { again: false })
    if (!passes) return
    timers.set(
      provider,
      setTimeout(() => {
        timers.delete(provider)
        const entry = entries.get(provider)
        if (entry?.error && !entry.refreshing) void readQuietly(provider, attempt + 1)
      }, READ_AGAIN[attempt]),
    )
  }
}
// Changes with every entry: what `useListings` keys its snapshot on.
let revision = 0

const set = (provider: ProviderId, patch: Partial<ModelsEntry>) => {
  entries.set(provider, { ...(entries.get(provider) ?? EMPTY), ...patch })
  revision++
  for (const l of listeners) l()
}

export const modelsStore = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  get(provider: ProviderId | undefined): ModelsEntry {
    return (provider && entries.get(provider)) || EMPTY
  },

  /** Read the stored record (once), and refresh it when it is missing or stale. */
  async load(provider: ProviderId): Promise<void> {
    if (loading.has(provider) || entries.get(provider)?.loaded) return
    loading.add(provider)
    try {
      const record = await getModels(provider)
      set(provider, { record, loaded: true })
      if (!record || isStale(record.listing.fetchedAt, Date.now()) || isOutdated(record.listing))
        await readQuietly(provider)
    } finally {
      loading.delete(provider)
    }
  },

  /**
   * The listings a day old, and those that could not be read, are read again (a page left open:
   * called when it is looked at again, and when the device is online again).
   */
  refreshOld(): void {
    for (const [provider, entry] of entries) {
      if (!entry.loaded || entry.refreshing) continue
      const at = entry.record?.listing.fetchedAt
      if (at === undefined ? entry.error : isStale(at, Date.now())) void readQuietly(provider)
    }
  },

  /** Read the provider's models again, with its credential (decrypted for this call). */
  async refresh(provider: ProviderId): Promise<void> {
    set(provider, { refreshing: true })
    try {
      const credential = await getCredential(provider)
      if (!credential) throw new ProviderError('unauthorized', 401)
      await modelsStore.putListing(provider, await listModels(provider, credential))
    } catch (err) {
      set(provider, { error: asProviderError(err) })
      throw err
    } finally {
      set(provider, { refreshing: false })
    }
  },

  /**
   * A new listing (a key connected, checked again, refreshed): stored with the overrides kept -
   * those of the record AS STORED (another tab may have changed them since this one read it) -,
   * and, when its embedding models could not be read this time, the stored record's
   * (`keepEmbeddings`): a failed request of theirs never takes them away.
   */
  async putListing(provider: ProviderId, listing: Listing): Promise<void> {
    const before = (await getModels(provider)) ?? entries.get(provider)?.record
    const listed = new Set(listing.models.map((m) => m.id))
    const gone = before?.gone?.filter((id) => listed.has(id)) ?? []
    const record: ModelsRecord = {
      provider,
      listing: { ...keepEmbeddings(listing, before?.listing), schema: LISTING_SCHEMA },
      overrides: before?.overrides ?? {},
      ...(before?.imageModel ? { imageModel: before.imageModel } : {}),
      ...(gone.length ? { gone } : {}),
    }
    await putModels(record)
    stopTimer(provider)
    set(provider, { record, loaded: true, error: undefined, again: false })
  },

  /** A run found these listed models gone (`ProviderDef.isGone`): kept over the stored record. */
  async markGone(provider: ProviderId, ids: readonly string[]): Promise<void> {
    const record = (await getModels(provider)) ?? entries.get(provider)?.record
    if (!record) return
    const next: ModelsRecord = { ...record, gone: [...new Set([...(record.gone ?? []), ...ids])] }
    set(provider, { record: next })
    await putModels(next)
  },

  /**
   * A voice call was refused these models: they are not picked again while the page is open, and
   * the list is read again. Not stored: such an answer can be wrong for a while, and a retired
   * model leaves the provider's list itself.
   */
  async refused(provider: ProviderId, ids: readonly string[]): Promise<void> {
    refusedHere.set(provider, new Set([...(refusedHere.get(provider) ?? []), ...ids]))
    const record = entries.get(provider)?.record
    if (record) set(provider, { record: { ...record } })
    await modelsStore.refresh(provider)
  },

  /** The person's image model for a provider (undefined: back to the app's pick), over the stored record. */
  async setImageModel(provider: ProviderId, id: string | undefined): Promise<void> {
    const record = (await getModels(provider)) ?? entries.get(provider)?.record
    if (!record) return
    const { imageModel: _drop, ...rest } = record
    const next: ModelsRecord = id ? { ...rest, imageModel: id } : rest
    set(provider, { record: next })
    await putModels(next)
  },

  /**
   * The person's choices from a backup (never a listing: that is read again). Over a stored
   * record, its overrides and image model become these; with none, a record with an EMPTY
   * listing that is due for a refresh carries them until the listing comes (`load` reads it
   * again at once, and `putListing` keeps the overrides).
   */
  async putChoices(
    provider: ProviderId,
    choices: { overrides: Partial<Record<Tier, string>>; imageModel?: string },
  ): Promise<void> {
    const before = (await getModels(provider)) ?? entries.get(provider)?.record
    const { imageModel: _drop, ...rest } = before ?? {
      provider,
      listing: { provider, models: [], fetchedAt: 0, schema: LISTING_SCHEMA },
      overrides: {},
    }
    const record: ModelsRecord = {
      ...rest,
      overrides: { ...choices.overrides },
      ...(choices.imageModel ? { imageModel: choices.imageModel } : {}),
    }
    await putModels(record)
    // With no listing yet nothing is set here: the next `load` reads it and refreshes.
    if (before) set(provider, { record })
  },

  /** A record back as it was before a restore (undefined: there was none). */
  async putRecord(provider: ProviderId, record: ModelsRecord | undefined): Promise<void> {
    if (record) await putModels(record)
    else await deleteModels(provider)
    entries.delete(provider)
    revision++
    for (const l of listeners) l()
  },

  async forget(provider: ProviderId): Promise<void> {
    stopTimer(provider)
    refusedHere.delete(provider)
    await deleteModels(provider)
    set(provider, { record: undefined, loaded: true, error: undefined, again: false })
  },

  /** Everything forgotten (the "delete everything" of Settings). */
  reset(): void {
    for (const provider of [...timers.keys()]) stopTimer(provider)
    refusedHere.clear()
    entries.clear()
    revision++
    for (const l of listeners) l()
  },

  /**
   * Another tab wrote a listing or a choice: every record this tab has read is read again - from
   * IndexedDB, and only that. Nothing of the notice is used (not even which provider), nothing is
   * decrypted and no provider is asked: a record that is missing or old stays so until this tab
   * refreshes it for a reason of its own.
   */
  async reread(): Promise<void> {
    for (const id of [...entries.keys()]) {
      if (!entries.get(id)?.loaded) continue
      set(id, { record: await getModels(id) })
    }
  },
}

// Another tab changed a listing or a choice (`tellOtherTabs('models')` in models-db.ts).
onOtherTabChange('models', () => void modelsStore.reread().catch(() => {}))

/**
 * What the settings say of the models in use (a server's choice and the person's picks), followed
 * as they change. Every view of a listing (`useListings`, `useModels`) goes through it, so what
 * offers or picks a model never sees one that is not in use (`models/in-use.ts`).
 */
interface InUse {
  /** Changes when anything that says which models are in use does: what the views are memoized on. */
  key: string
  settings: AppSettings
}

const inUseOf = (settings: AppSettings): InUse => ({
  key: JSON.stringify([
    settings.servers.map((s) => [s.id, s.models ?? null]),
    settings.modelUse ?? null,
    settings.roleModels ?? null,
    settings.chatModel,
    settings.searchModel,
    settings.transcriptionModel,
    settings.speechModel,
    settings.embeddingModel,
    settings.decisionRole,
    settings.agentPrefs?.summariser,
  ]),
  settings,
})

let inUse: InUse | undefined
const followers = new Set<() => void>()
let following = false
const takeSettings = (settings: AppSettings) => {
  const next = inUseOf(settings)
  if (next.key === inUse?.key) return
  inUse = next
  for (const f of followers) f()
}
const followInUse = (listener: () => void): (() => void) => {
  followers.add(listener)
  if (!following) {
    following = true
    onSettingsWritten(takeSettings)
    followSettings(takeSettings)
    // What changed before anything listened.
    takeSettings(readSettings())
  }
  return () => followers.delete(listener)
}
const inUseNow = (): InUse => (inUse ??= inUseOf(readSettings()))
const useInUse = (): InUse => useSyncExternalStore(followInUse, inUseNow, inUseNow)

const views = new WeakMap<ModelsRecord, { key: string; view: ModelsRecord }>()
/** A record with the models in use only (the very record when that is all of them). */
const viewOf = (record: ModelsRecord, now: InUse): ModelsRecord => {
  const cached = views.get(record)
  if (cached?.key === now.key) return cached.view
  const used = modelsInUse(now.settings, record)
  const gone = new Set([...(record.gone ?? []), ...(refusedHere.get(record.provider) ?? [])])
  const models = gone.size
    ? used.map((m) => (gone.has(m.id) ? { ...m, gone: true as const } : m))
    : used
  const view =
    models === record.listing.models
      ? record
      : { ...record, listing: { ...record.listing, models } }
  views.set(record, { key: now.key, view })
  return view
}

/**
 * What a voice call outside React asks of the lists (`agent/voice.ts`): the provider's other
 * models of a kind, from the record read; `refused` is the caller's - when it may take effect.
 */
export const voiceModelsOf = (refused: VoiceModels['refused']): VoiceModels => ({
  others: (kind, provider) => {
    const record = modelsStore.get(provider).record
    if (!record) return []
    const models = viewOf(record, inUseNow()).listing.models
    return rankedVoiceModels(kind, provider, models).map((m) => m.id)
  },
  refused,
})

/** The same snapshot while nothing changed (`useSyncExternalStore` asks for it on every render). */
const snapshots = new Map<string, { revision: number; value: ModelsEntry[] }>()
const snapshotOf = (providers: readonly ProviderId[]): ModelsEntry[] => {
  const key = providers.join(',')
  const cached = snapshots.get(key)
  if (cached && cached.revision === revision) return cached.value
  const value = providers.map((p) => modelsStore.get(p))
  snapshots.set(key, { revision, value })
  return value
}
const NONE: ModelsEntry[] = []

/**
 * The listings of several providers at once (the connected ones: the roles may be any of their
 * models), each read when first asked for. `loaded`: every one was read (it may have none).
 * `listings` has the models in use; `full` everything each provider lists.
 */
export const useListings = (providers: readonly ProviderId[]) => {
  const list = useSyncExternalStore(
    modelsStore.subscribe,
    () => snapshotOf(providers),
    () => NONE,
  )
  useEffect(() => {
    for (const p of providers) if (!modelsStore.get(p).loaded) void modelsStore.load(p)
  }, [providers, list])
  const loaded = list.length === providers.length && list.every((e) => e.loaded)
  const full = useMemo(
    () =>
      list.flatMap((e, i) =>
        e.record && e.record.provider === providers[i]
          ? [{ provider: providers[i], models: e.record.listing.models }]
          : [],
      ),
    [list, providers],
  )
  const now = useInUse()
  const listings = useMemo(
    () =>
      list.flatMap((e, i) =>
        e.record && e.record.provider === providers[i]
          ? [{ provider: providers[i], models: viewOf(e.record, now).listing.models }]
          : [],
      ),
    [list, providers, now],
  )
  return { entries: list, listings, full, loaded }
}

const NO_MODELS: ModelInfo[] = []

/**
 * A provider's models: the record, its own three picks, the eligible list - all of the models in
 * use; `listed` is everything the provider lists, `use` and `hand` what the choice of them is.
 */
export const useModels = (provider: ProviderId | undefined) => {
  const entry = useSyncExternalStore(
    modelsStore.subscribe,
    () => modelsStore.get(provider),
    () => EMPTY,
  )
  if (provider && !entry.loaded) void modelsStore.load(provider)
  const now = useInUse()
  const stored = entry.record
  const record = stored && viewOf(stored, now)
  const hand = useMemo(
    () => (stored ? handPicked(now.settings, stored) : new Set<string>()),
    [stored, now],
  )
  // The provider's own three (what Auto picks from it); the person's choices are per role, across
  // providers, in the settings (`models/roles.ts`).
  const picks = useMemo(() => {
    if (!record || !provider || record.provider !== provider) return undefined
    return pickTiers(provider, record.listing.models)
  }, [record, provider])
  const eligible = useMemo(
    () => (record && provider ? eligibleModels(provider, record.listing.models) : []),
    [record, provider],
  )
  const images = useMemo(
    () => (record && provider ? imageModels(provider, record.listing.models) : []),
    [record, provider],
  )
  const imagePick = useMemo(
    () =>
      record && provider
        ? pickImageModel(provider, record.listing.models, record.imageModel)
        : undefined,
    [record, provider],
  )
  return {
    ...entry,
    record,
    listed: stored?.listing.models ?? NO_MODELS,
    use: provider ? modelUseOf(now.settings, provider) : undefined,
    hand,
    picks,
    eligible,
    /** The provider's models that make images, and the one in use (the person's or the app's). */
    images,
    imagePick,
    setImageModel: (id: string | undefined) =>
      provider ? modelsStore.setImageModel(provider, id) : Promise.resolve(),
    refresh: () => (provider ? modelsStore.refresh(provider).catch(() => {}) : Promise.resolve()),
  }
}
