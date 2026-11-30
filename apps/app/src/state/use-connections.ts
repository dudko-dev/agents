import { useCallback, useEffect, useState } from 'react'
import { ProviderError } from '../providers/errors.ts'
import { PROVIDERS, listModels } from '../providers/registry.ts'
import type { Credential, ProviderId } from '../providers/types.ts'
import { modelsStore } from '../models/store.ts'
import { pickTiers } from '../models/tiers.ts'
import { onOtherTabChange } from '../storage.ts'
import {
  connectedProviders,
  forgetRemovedProviders,
  getCredential,
  removeCredential,
  saveCredential,
} from './vault.ts'

/** Ask the browser not to evict the app's storage (keys, chats) under pressure: once, after a first key. */
export const requestPersistence = (): void => {
  void navigator.storage?.persist?.().catch(() => false)
}

/**
 * The connected providers - their ids only (no credential is held here: `state/vault.ts`
 * decrypts one at use) and a counter per provider that changes when its credential does (the
 * agent is rebuilt on it) - connecting one (the key is checked by reading the provider's models,
 * and stored only once that worked), checking one again, removing one.
 */
export const useConnections = () => {
  const [connected, setConnected] = useState<ProviderId[]>([])
  const [versions, setVersions] = useState<Partial<Record<ProviderId, number>>>({})
  const [loaded, setLoaded] = useState(false)
  // The last read of the vault failed (it reads as none connected): not known, not "none".
  const [failed, setFailed] = useState(false)
  const [reads, setReads] = useState(0)
  // Another tab stored or removed a key (the vault's notice says no more than that): the
  // connected providers are listed again - by their refs, nothing decrypted. A provider that came
  // or went changes the roles' picks, and the agent is built again from them (with the keys as
  // they are now, decrypted for that build, as at a load); nothing else is rebuilt for a notice.
  useEffect(() => onOtherTabChange('credentials', () => setReads((n) => n + 1)), [])
  useEffect(() => {
    let active = true
    // First what is left of a provider the app no longer offers is removed, then the vault is read.
    void forgetRemovedProviders()
      .then(connectedProviders)
      .then(
        (ids) => ({ ids, ok: true }),
        () => ({ ids: [] as ProviderId[], ok: false }),
      )
      .then(({ ids, ok }) => {
        if (!active) return
        setConnected(ids)
        setFailed(!ok)
        setLoaded(true)
      })
    return () => {
      active = false
    }
  }, [reads])
  const bump = (provider: ProviderId) =>
    setVersions((v) => ({ ...v, [provider]: (v[provider] ?? 0) + 1 }))

  /** Check the credential (a listing), then keep it and the listing. Throws a ProviderError. */
  const connect = useCallback(async (provider: ProviderId, credential: Credential) => {
    const listing = await listModels(provider, credential)
    if (!pickTiers(provider, listing.models)) throw new ProviderError('no-models')
    const first = (await connectedProviders()).length === 0
    // The listing first, then the key: another tab that hears of the key finds the listing
    // there, and never asks the provider for it itself.
    await modelsStore.putListing(provider, listing)
    await saveCredential(provider, credential)
    setConnected(await connectedProviders())
    bump(provider)
    if (first) requestPersistence()
  }, [])

  /** Check a stored key again: its listing is read anew and becomes the picks everywhere. */
  const recheck = useCallback(async (provider: ProviderId) => {
    const credential = await getCredential(provider)
    if (!credential) throw new ProviderError('unauthorized', 401)
    await modelsStore.putListing(provider, await listModels(provider, credential))
  }, [])

  const remove = useCallback(async (provider: ProviderId) => {
    await removeCredential(provider)
    await modelsStore.forget(provider)
    // A local provider's models go with it (gigabytes on the device).
    await PROVIDERS[provider].forget?.()
    setConnected(await connectedProviders())
    bump(provider)
  }, [])

  return { connected, versions, loaded, failed, connect, recheck, remove }
}

export type Connections = ReturnType<typeof useConnections>
