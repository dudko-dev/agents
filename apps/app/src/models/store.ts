import { useMemo, useSyncExternalStore } from 'react'
import { ProviderError, asProviderError } from '../providers/errors.ts'
import { listModels } from '../providers/registry.ts'
import type { Listing, ProviderId } from '../providers/types.ts'
import { deleteModels, getModels, putModels, type ModelsRecord } from '../state/models-db.ts'
import { getCredential } from '../state/vault.ts'
import { onOtherTabChange } from '../storage.ts'
import { eligibleModels } from './tiers.ts'
import type { Tier } from './families.ts'
import { LISTING_SCHEMA, applyOverrides, isOutdated, isStale, pickTiers } from './tiers.ts'
import { imageModels, pickImageModel } from './image.ts'

/**
 * The one owner of the providers' model listings: reading them (IndexedDB), refreshing them (on
 * demand, or when older than seven days), storing a new one (a key connected or checked again),
 * the user's overrides, forgetting a provider. Every view reads it through `useModels`
 * (`useSyncExternalStore`), so a change anywhere - Settings' "Check the key", the Models screen -
 * is the picks everywhere at once.
 */
export interface ModelsEntry {
  record?: ModelsRecord
  /** The stored record was read (it may not exist). */
  loaded: boolean
  refreshing: boolean
  error?: ProviderError
}

const EMPTY: ModelsEntry = { loaded: false, refreshing: false }
const entries = new Map<ProviderId, ModelsEntry>()
const listeners = new Set<() => void>()
const loading = new Set<ProviderId>()

const set = (provider: ProviderId, patch: Partial<ModelsEntry>) => {
  entries.set(provider, { ...(entries.get(provider) ?? EMPTY), ...patch })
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
        await modelsStore.refresh(provider).catch(() => {})
    } finally {
      loading.delete(provider)
    }
  },

  /** Read the provider's models again, with its credential (decrypted for this call). */
  async refresh(provider: ProviderId): Promise<void> {
    set(provider, { refreshing: true, error: undefined })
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

  /** A new listing (a key connected, checked again, refreshed): stored with the overrides kept. */
  async putListing(provider: ProviderId, listing: Listing): Promise<void> {
    const before = entries.get(provider)?.record ?? (await getModels(provider))
    const record: ModelsRecord = {
      provider,
      listing: { ...listing, schema: LISTING_SCHEMA },
      overrides: before?.overrides ?? {},
      ...(before?.imageModel ? { imageModel: before.imageModel } : {}),
    }
    await putModels(record)
    set(provider, { record, loaded: true, error: undefined })
  },

  async setOverride(provider: ProviderId, tier: Tier, id: string | undefined): Promise<void> {
    const record = entries.get(provider)?.record
    if (!record) return
    const overrides = { ...record.overrides }
    if (id) overrides[tier] = id
    else delete overrides[tier]
    const next = { ...record, overrides }
    set(provider, { record: next })
    await putModels(next)
  },

  /** The person's image model for a provider (undefined: back to the app's pick). */
  async setImageModel(provider: ProviderId, id: string | undefined): Promise<void> {
    const record = entries.get(provider)?.record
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
    const before = entries.get(provider)?.record ?? (await getModels(provider))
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
    for (const l of listeners) l()
  },

  async forget(provider: ProviderId): Promise<void> {
    await deleteModels(provider)
    set(provider, { record: undefined, loaded: true, error: undefined })
  },

  /** Everything forgotten (the "delete everything" of Settings). */
  reset(): void {
    entries.clear()
    for (const l of listeners) l()
  },
}

// Another tab changed a listing: read it again (the seam of storage.ts, inert for now).
onOtherTabChange('models', () => {
  for (const id of [...entries.keys()]) {
    entries.delete(id)
    void modelsStore.load(id)
  }
})

/** A provider's models: the record, the three picks with the user's overrides, the eligible list. */
export const useModels = (provider: ProviderId | undefined) => {
  const entry = useSyncExternalStore(
    modelsStore.subscribe,
    () => modelsStore.get(provider),
    () => EMPTY,
  )
  if (provider && !entry.loaded) void modelsStore.load(provider)
  const { record } = entry
  const picks = useMemo(() => {
    if (!record || !provider || record.provider !== provider) return undefined
    const auto = pickTiers(provider, record.listing.models)
    return auto
      ? applyOverrides(provider, auto, record.overrides, record.listing.models)
      : undefined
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
    picks,
    eligible,
    /** The provider's models that make images, and the one in use (the person's or the app's). */
    images,
    imagePick,
    setImageModel: (id: string | undefined) =>
      provider ? modelsStore.setImageModel(provider, id) : Promise.resolve(),
    refresh: () => (provider ? modelsStore.refresh(provider).catch(() => {}) : Promise.resolve()),
    setOverride: (tier: Tier, id: string | undefined) =>
      provider ? modelsStore.setOverride(provider, tier, id) : Promise.resolve(),
  }
}
