// The clips of the person's own voices on the storage ports: the counterpart of the functions of
// `voice-clone/clips.ts`. A clip is a file of the catalogue - namespace `voices`, the voice's name
// as the path, the clip's bytes as its content, its type as the mime - as the move of the previous
// release's clips writes it.
import { base64ToBytes } from '@dudko.dev/agent-store-indexeddb'
import { isFrozen } from '../state/other-tabs.ts'
import { putEntry, readEntry, turnsOf } from './files.ts'
import { keyOf, type PortBackend } from './ports.ts'

const NS = 'voices'

export const portClips = (backend: PortBackend) => ({
  /** Keep a voice's clip (the person chose to). False: it could not be kept. */
  async keepClip(name: string, clip: Blob): Promise<boolean> {
    if (isFrozen()) return false
    try {
      await turnsOf(backend).write(async () => {
        const bytes = new Uint8Array(await clip.arrayBuffer())
        await putEntry(backend, NS, name, clip.type || null, 'base64', bytes)
      })
      return true
    } catch {
      return false
    }
  },

  /** A kept clip, or undefined. */
  async keptClip(name: string): Promise<Blob | undefined> {
    try {
      const got = await turnsOf(backend).read(() => readEntry(backend, NS, name))
      if (!got) return undefined
      const type = typeof got.entry.mime === 'string' ? got.entry.mime : ''
      return new Blob([base64ToBytes(got.data) as BlobPart], { type })
    } catch {
      return undefined
    }
  },

  /** Delete a voice's clip (there or not). */
  async forgetClip(name: string): Promise<void> {
    await turnsOf(backend).write(async () => {
      await backend.call('files.delete', { ns: NS, path: keyOf(name).id })
    })
  },
})
