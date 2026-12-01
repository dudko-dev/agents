// Where the Studio keeps its connection: the executor's address AND its operator token together,
// as one record in the core's encrypted vault (IndexedDB, AES-GCM with a non-extractable key; its
// own database, `agent-studio` - not the demo's or the app's on the same origin). The token is
// bound to that address (binding.ts): it is sent to that exact origin only. The address is also
// in localStorage (not a secret: what the form shows next time); one there that differs from the
// record's is never sent the token. The token is never put in a URL, localStorage, a cookie or the
// page's address.
import { IndexedDBVault } from '@dudko.dev/agent-web'
import { parseConnection, serializeConnection, type SavedConnection } from './binding.ts'

const URL_KEY = 'agent-studio:executor-url'
const CONNECTION_ID = 'executor-connection'
// A bare token an older Studio kept: bound to no address, so it is dropped, never used.
const LEGACY_TOKEN_ID = 'executor-token'
export const DEFAULT_EXECUTOR_URL = 'http://127.0.0.1:8787'

const vault = new IndexedDBVault({ dbName: 'agent-studio' })

/** The address the form last used, if any. */
export const readStoredExecutorUrl = (): string | undefined => {
  try {
    return localStorage.getItem(URL_KEY) || undefined
  } catch {
    return undefined
  }
}

export const saveExecutorUrl = (url: string): void => {
  try {
    localStorage.setItem(URL_KEY, url)
  } catch {
    // private mode: kept for this visit only
  }
}

export const readConnection = async (): Promise<SavedConnection | undefined> => {
  try {
    void vault.deleteSecret(LEGACY_TOKEN_ID).catch(() => {})
    return parseConnection(await vault.getSecret(CONNECTION_ID))
  } catch {
    return undefined
  }
}

export const saveConnection = (c: SavedConnection): Promise<void> =>
  vault.setSecret(CONNECTION_ID, serializeConnection(c))

export const forgetConnection = (): Promise<void> => vault.deleteSecret(CONNECTION_ID)
