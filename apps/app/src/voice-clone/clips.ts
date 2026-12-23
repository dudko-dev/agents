import { openVersion } from '../state/versions.ts'
import { STORAGE } from '../storage.ts'
import { isFrozen } from '../state/other-tabs.ts'
import { portSide } from '../state/side.ts'

/**
 * The clips of the person's own voices, kept on this device only when the person chose to keep
 * one (`OwnVoice.kept`): one record per voice name in a database of its own (`STORAGE.voices`) -
 * never the workspace, never a backup. Deleting a voice deletes its clip; "Delete everything"
 * deletes the database (`DATABASES`). No IndexedDB (a private window of some browsers): nothing is
 * kept, and the person is told the clip was not kept.
 */

const STORE = 'clips'

export interface KeptClip {
  name: string
  clip: Blob
  savedAt: number
}

let opened: Promise<IDBDatabase> | undefined

const open = (): Promise<IDBDatabase> => {
  opened ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(STORAGE.voices, openVersion(STORAGE.voices))
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE))
        req.result.createObjectStore(STORE, { keyPath: 'name' })
    }
    req.onsuccess = () => {
      const db = req.result
      // "Delete everything" in another tab, or a newer copy: let it go.
      db.onversionchange = () => {
        db.close()
        opened = undefined
      }
      resolve(db)
    }
    req.onerror = () => {
      opened = undefined
      reject(req.error)
    }
  })
  return opened
}

const run = async <T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> => {
  const db = await open()
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, mode)
    const req = work(t.objectStore(STORE))
    let result: T
    req.onsuccess = () => {
      result = req.result
      if (mode === 'readonly') resolve(result)
    }
    t.oncomplete = () => resolve(result)
    t.onerror = () => reject(t.error ?? req.error)
    t.onabort = () => reject(t.error ?? new Error('aborted'))
  })
}

/** Keep a voice's clip (the person chose to). False: it could not be kept. */
export const keepClip = async (name: string, clip: Blob, now = Date.now()): Promise<boolean> => {
  const ports = portSide()
  if (ports) return ports.clips.keepClip(name, clip)
  if (isFrozen() || typeof indexedDB === 'undefined') return false
  try {
    await run('readwrite', (s) => s.put({ name, clip, savedAt: now } satisfies KeptClip))
    return true
  } catch {
    return false
  }
}

/** A kept clip, or undefined. */
export const keptClip = async (name: string): Promise<Blob | undefined> => {
  const ports = portSide()
  if (ports) return ports.clips.keptClip(name)
  if (typeof indexedDB === 'undefined') return undefined
  try {
    const got = (await run('readonly', (s) => s.get(name))) as KeptClip | undefined
    return got?.clip instanceof Blob ? got.clip : undefined
  } catch {
    return undefined
  }
}

/** Delete a voice's clip (there or not). */
export const forgetClip = async (name: string): Promise<void> => {
  const ports = portSide()
  if (ports) return ports.clips.forgetClip(name)
  if (typeof indexedDB === 'undefined') return
  await run('readwrite', (s) => s.delete(name))
}
