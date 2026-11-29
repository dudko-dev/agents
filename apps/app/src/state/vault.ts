import { IndexedDBVault } from '@dudko.dev/agent-web'
import { PROVIDER_ORDER } from '../providers/registry.ts'
import {
  REMOVED_PROVIDERS,
  isProviderId,
  type Credential,
  type ProviderId,
} from '../providers/types.ts'
import { STORAGE, tellOtherTabs } from '../storage.ts'
import { credentialRef, decodeCredential, encodeCredential } from './credentials.ts'
import { deleteRemovedModels } from './models-db.ts'

/**
 * The app's credentials in the core's vault (AES-GCM with a non-extractable key, IndexedDB). No
 * credential is held in React state: the connected providers are known by their refs (listed
 * without decrypting anything), and a credential is decrypted at the moment it is used - a key
 * check, a listing, building the agent's models.
 */
const vault = new IndexedDBVault({ dbName: STORAGE.core })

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
 * Store a provider's credential, then tell the other tabs that a key changed - the core's
 * `credentials` notice, as its `VaultCredentialStore` posts it: no ref, never a key - so their
 * list of connected providers follows.
 */
export const saveCredential = async (
  provider: ProviderId,
  credential: Credential,
): Promise<void> => {
  await vault.setSecret(credentialRef(provider), encodeCredential(credential))
  tellOtherTabs('credentials')
}

export const removeCredential = async (provider: ProviderId): Promise<void> => {
  await vault.deleteSecret(credentialRef(provider))
  tellOtherTabs('credentials', 'delete')
}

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
