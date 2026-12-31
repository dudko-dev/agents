import { useCallback, useEffect, useRef, useState } from 'react'
import { ProviderError } from '../providers/errors.ts'
import { PROVIDERS, listModels } from '../providers/registry.ts'
import {
  isGatewayProvider,
  isServerProvider,
  serverIdOf,
  type Credential,
  type ProviderId,
  type ServerProviderId,
} from '../providers/types.ts'
import { voicesOn } from '../voice-clone/own.ts'
import { readSettings, updateSettings } from './settings.ts'
import { modelsStore } from '../models/store.ts'
import { pickTiers } from '../models/tiers.ts'
import { onOtherTabChange } from '../storage.ts'
import { endWork, isWorking } from './work.ts'
import {
  connectedProviders,
  forgetRemovedProviders,
  getCredential,
  removeCredential,
  saveCredential,
} from './vault.ts'

/**
 * A server's own voices, before the server is removed: each made one deleted on the server where
 * its API can (`deleteServerVoice`, with that server's credential - a failure is not a reason to
 * keep the server), and each kept clip deleted here. The records go with the server's entry.
 */
const forgetServerVoices = async (provider: ServerProviderId): Promise<void> => {
  const voices = voicesOn(readSettings().ownVoices, provider)
  if (voices.length === 0) return
  const credential = await getCredential(provider).catch(() => undefined)
  // Lazy: the voice APIs and the clips' store are not part of the first script.
  const [{ deleteServerVoice }, { forgetClip }] = await Promise.all([
    import('../voice-clone/server.ts'),
    import('../voice-clone/clips.ts'),
  ])
  for (const voice of voices) {
    if (credential && voice.api !== 'named')
      await deleteServerVoice({ credential, api: voice.api, name: voice.name }).catch(() => {})
    await forgetClip(voice.name).catch(() => {})
  }
}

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
  const shown = useRef(connected)
  shown.current = connected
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
      .then(async ({ ids, ok }) => {
        if (!active) return
        // The last key was removed elsewhere: the chat screen goes with it, so its answers are
        // stopped and saved first, as before a restore.
        if (ids.length === 0 && shown.current.length > 0 && isWorking()) await endWork()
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
    // One of the person's servers may make pictures or speak only (its listing said it has
    // something to use); every other provider is for chat.
    if (!isServerProvider(provider) && !pickTiers(provider, listing.models))
      throw new ProviderError('no-models')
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
    // One of the person's servers: its own voices go with it - deleted on the server where its
    // API can (with ITS key, before the key is deleted), and here.
    if (isServerProvider(provider)) await forgetServerVoices(provider)
    await removeCredential(provider)
    await modelsStore.forget(provider)
    // A local provider's models go with it (gigabytes on the device).
    await PROVIDERS[provider].forget?.()
    // The gateway's choice of models goes with it, as a server's goes with its entry.
    if (isGatewayProvider(provider))
      updateSettings((stored) => {
        const { [provider]: _removed, ...rest } = stored.modelUse ?? {}
        return { modelUse: Object.keys(rest).length ? rest : undefined }
      })
    if (isServerProvider(provider)) {
      const id = serverIdOf(provider)
      updateSettings((stored) => ({
        servers: stored.servers.filter((s) => s.id !== id),
        ownVoices: stored.ownVoices.filter((v) => v.server !== id),
      }))
    }
    setConnected(await connectedProviders())
    bump(provider)
  }, [])

  return { connected, versions, loaded, failed, connect, recheck, remove }
}

export type Connections = ReturnType<typeof useConnections>
