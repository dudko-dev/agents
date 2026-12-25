// The databases the in-browser Studio kept before the shared storage, looked at as they are:
// never made and never upgraded by asking.

/** The workspace's database (the core's own layout); the pipelines' is `LOCAL_DB`. */
export const FILES_DB = 'agent-studio-files'

/** The database `name` at whatever version it has, or null when there is none. */
export const openAsItIs = (name: string): Promise<IDBDatabase | null> =>
  new Promise((resolve, reject) => {
    const r = indexedDB.open(name)
    // There was none: not made by this (the upgrade's own transaction is aborted).
    r.onupgradeneeded = () => r.transaction?.abort()
    r.onsuccess = () => resolve(r.result)
    r.onerror = (event) => {
      if (r.error?.name !== 'AbortError') return reject(r.error)
      event.preventDefault()
      resolve(null)
    }
  })

export const versionOf = async (name: string): Promise<number | null> => {
  const db = await openAsItIs(name)
  db?.close()
  return db?.version ?? null
}
