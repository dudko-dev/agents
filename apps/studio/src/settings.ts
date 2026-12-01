// Where the Studio keeps its connection: the executor's address in localStorage (not a secret),
// the operator token in the core's encrypted vault (IndexedDB, AES-GCM with a non-extractable key;
// its own database, `agent-studio` - not the demo's or the app's on the same origin). The token
// is never put in a URL, localStorage, a cookie or the page's address.
import { IndexedDBVault } from '@dudko.dev/agent-web'

const URL_KEY = 'agent-studio:executor-url'
const TOKEN_ID = 'executor-token'
export const DEFAULT_EXECUTOR_URL = 'http://127.0.0.1:8787'

const vault = new IndexedDBVault({ dbName: 'agent-studio' })

export const readExecutorUrl = (): string => {
  try {
    return localStorage.getItem(URL_KEY) || DEFAULT_EXECUTOR_URL
  } catch {
    return DEFAULT_EXECUTOR_URL
  }
}

export const saveExecutorUrl = (url: string): void => {
  try {
    localStorage.setItem(URL_KEY, url)
  } catch {
    // private mode: kept for this visit only
  }
}

export const readToken = async (): Promise<string> => {
  try {
    return (await vault.getSecret(TOKEN_ID)) ?? ''
  } catch {
    return ''
  }
}

export const saveToken = (token: string): Promise<void> =>
  token ? vault.setSecret(TOKEN_ID, token) : vault.deleteSecret(TOKEN_ID)

export const forgetToken = (): Promise<void> => vault.deleteSecret(TOKEN_ID)
