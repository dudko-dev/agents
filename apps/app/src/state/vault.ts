import { IndexedDBVault, VaultCredentialStore } from '@dudko.dev/agent-web/secrets'
import { orderProviders } from '../providers/registry.ts'
import { adoptServerWindow } from '../agent/tuning.ts'
import {
  REMOVED_PROVIDERS,
  isProviderId,
  isServerProvider,
  type Credential,
  type ProviderId,
} from '../providers/types.ts'
import { STORAGE } from '../storage.ts'
import { credentialRef, decodeCredential, encodeCredential } from './credentials.ts'
import { deleteModels, deleteRemovedModels, getModels, putModels } from './models-db.ts'
import { updateSettings } from './settings.ts'
import {
  LEGACY_PROVIDER,
  MAIN,
  VOICE,
  adoptLegacyServers,
  splitLegacyServer,
} from './servers-migrate.ts'

/**
 * The app's credentials in the core's vault (AES-GCM with a non-extractable key, IndexedDB). No
 * credential is held in React state: the connected providers are known by their refs (listed
 * without decrypting anything), and a credential is decrypted at the moment it is used - a key
 * check, a listing, building the agent's models.
 *
 * Both from the core's light `./secrets` entry (the vault, the credential stores and `idb`, not
 * the agent): this module is in the app's first script. `credentials` stores and removes - and
 * tells the other tabs that a key changed (the core's own `credentials` notice: no ref, never a
 * key); `vault`, the same database, lists the refs.
 */
const vault = new IndexedDBVault({ dbName: STORAGE.core })
const credentials = new VaultCredentialStore({ dbName: STORAGE.core })

const PREFIX = credentialRef('google').replace(/google$/, '')

/** The providers with a stored credential, in the picker's order (nothing decrypted). */
export const connectedProviders = async (): Promise<ProviderId[]> => {
  // The one "Local server" of an install from before several servers: moved first (once; a
  // restored backup of then brings it back, and it is moved again).
  if ((await vault.listSecretIds()).includes(`${PREFIX}${LEGACY_PROVIDER}`))
    await moveLegacyServer().catch(() => {})
  const ids = new Set(
    (await vault.listSecretIds())
      .filter((id) => id.startsWith(PREFIX))
      .map((id) => id.slice(PREFIX.length))
      .filter(isProviderId),
  )
  for (const id of ids) if (isServerProvider(id)) await moveServerWindow(id).catch(() => {})
  return orderProviders(ids)
}

const windowsMoved = new Set<ProviderId>()

/**
 * A server's "Context window" (a field of its form until the fine settings per model took it):
 * each of its listed models gets that window in `settings.modelTuning` (one the person set there
 * stays), then the field leaves the credential. Once per server and page; a restored backup of
 * then brings the field back, and it is moved again. The settings first: a page closed half-way
 * keeps the field and moves it again (the same values - two tabs write the same).
 */
const moveServerWindow = async (provider: ProviderId): Promise<void> => {
  if (windowsMoved.has(provider)) return
  windowsMoved.add(provider)
  const stored = await getCredential(provider)
  if (!stored || stored.window === undefined) return
  const { window, ...rest } = stored
  const ids = (await getModels(provider))?.listing.models.map((m) => m.id) ?? []
  updateSettings((settings) => ({
    modelTuning: adoptServerWindow(settings.modelTuning, provider, window, ids),
  }))
  await saveCredential(provider, rest)
}

/** A provider's credential, decrypted now, for the call about to use it. */
export const getCredential = async (provider: ProviderId): Promise<Credential | undefined> =>
  decodeCredential(await vault.getSecret(credentialRef(provider)).catch(() => undefined))

/**
 * Store a provider's credential. The other tabs hear that a key changed (the core's notice, once
 * the write committed), so their list of connected providers follows.
 */
export const saveCredential = (provider: ProviderId, credential: Credential): Promise<void> =>
  credentials.setApiKey(credentialRef(provider), encodeCredential(credential))

export const removeCredential = (provider: ProviderId): Promise<void> =>
  credentials.deleteApiKey(credentialRef(provider))

/**
 * The app's other secrets, kept beside the credentials under refs of their own (a site's headers,
 * `site-keys.ts`): stored and removed the same way, so the other tabs hear that a key changed.
 */
export const readSecret = (ref: string): Promise<string | undefined> => vault.getSecret(ref)
export const secretRefs = (): Promise<string[]> => vault.listSecretIds()
export const saveSecret = (ref: string, value: string): Promise<void> =>
  credentials.setApiKey(ref, value)
export const removeSecret = (ref: string): Promise<void> => credentials.deleteApiKey(ref)

let moving: Promise<void> | undefined

/**
 * The one "Local server" (`app:local`, the models record `local`) as the first of the person's
 * servers - and its "Speech on another server" as a second (`splitLegacyServer`): the listing and
 * choices first, then the credentials, then the settings, and only then the old records are
 * deleted - a page closed half-way leaves the old ones, and the next start moves them again
 * (the same ids: two tabs that move it at once write the same).
 */
export const moveLegacyServer = (): Promise<void> =>
  (moving ??= (async () => {
    const ref = `${PREFIX}${LEGACY_PROVIDER}`
    const stored = decodeCredential(await vault.getSecret(ref).catch(() => undefined))
    if (!stored) return
    const legacy = LEGACY_PROVIDER as unknown as ProviderId
    const record = await getModels(legacy)
    const split = splitLegacyServer(stored, record?.listing)
    if (record && split.main.listing)
      await putModels({ ...record, provider: MAIN, listing: split.main.listing })
    if (split.voice?.listing)
      await putModels({ provider: VOICE, listing: split.voice.listing, overrides: {} })
    await saveCredential(MAIN, split.main.credential)
    if (split.voice) await saveCredential(VOICE, split.voice.credential)
    updateSettings((settings) => adoptLegacyServers(settings, split))
    await credentials.deleteApiKey(ref)
    await deleteModels(legacy)
  })().finally(() => {
    moving = undefined
  }))

let forgotten: Promise<void> | undefined

/**
 * What an install still holds of a provider the app no longer offers (`REMOVED_PROVIDERS`): its
 * credential - a secret nothing can use any more - is deleted from the vault, and its model list
 * with the person's choices from the models database. Once per page, before the connected
 * providers are read; a credential is deleted only when it is there (no write otherwise).
 */
export const forgetRemovedProviders = (): Promise<void> =>
  (forgotten ??= (async () => {
    const refs = REMOVED_PROVIDERS.map((id) => `${PREFIX}${id}`)
    const stored = (await vault.listSecretIds()).filter((id) => refs.includes(id))
    for (const ref of stored) await vault.deleteSecret(ref)
    await deleteRemovedModels()
  })().catch(() => {
    /* no storage here: nothing to remove */
  }))
