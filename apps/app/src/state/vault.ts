import { IndexedDBVault } from '@dudko.dev/agent-web'
import { PROVIDER_ORDER } from '../providers/registry.ts'
import { isProviderId, type Credential, type ProviderId } from '../providers/types.ts'
import { STORAGE } from '../storage.ts'
import { credentialRef, decodeCredential, encodeCredential } from './credentials.ts'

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

export const saveCredential = (provider: ProviderId, credential: Credential): Promise<void> =>
  vault.setSecret(credentialRef(provider), encodeCredential(credential))

export const removeCredential = (provider: ProviderId): Promise<void> =>
  vault.deleteSecret(credentialRef(provider))
