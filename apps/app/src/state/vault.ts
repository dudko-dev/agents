import { IndexedDBVault, VaultCredentialStore } from '@dudko.dev/agent-web/secrets'
import { PROVIDER_ORDER } from '../providers/registry.ts'
import {
  REMOVED_PROVIDERS,
  isProviderId,
  type Credential,
  type ProviderId,
} from '../providers/types.ts'
import { STORAGE } from '../storage.ts'
import { credentialRef, decodeCredential, encodeCredential } from './credentials.ts'
import { deleteRemovedModels } from './models-db.ts'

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
  const ids = new Set(
    (await vault.listSecretIds())
      .filter((id) => id.startsWith(PREFIX))
      .map((id) => id.slice(PREFIX.length))
      .filter(isProviderId),
  )
  return PROVIDER_ORDER.filter((id) => ids.has(id))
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
