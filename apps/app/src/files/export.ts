import type { VirtualFileSystem } from '@dudko.dev/agent-web'
import { readBytes } from './workspace.ts'
import { ZIP_LIMITS, ZipError, createZip, type ZipEntry, type ZipOptions } from './zip.ts'

/** `agent-files-2026-11-28.zip`: the day it was made, in the device's own calendar day. */
export const archiveName = (now: Date = new Date()): string => {
  const two = (n: number) => String(n).padStart(2, '0')
  return `agent-files-${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}.zip`
}

/**
 * The whole workspace as one ZIP: every file under its path without the leading slash, in the
 * order of the paths. Refused BEFORE a byte is read when the files together are more than a
 * browser holds comfortably (`ZIP_LIMITS`); each file is read when its turn comes, and the page
 * gets a turn between two files (`pause`).
 */
export const zipWorkspace = async (
  files: VirtualFileSystem,
  options: ZipOptions = {},
): Promise<{ parts: Uint8Array[]; bytes: number; entries: number }> => {
  const list = (await files.list()).slice().sort((a, b) => (a.path < b.path ? -1 : 1))
  if (list.length > ZIP_LIMITS.maxEntries)
    throw new ZipError('too-many', `more than ${ZIP_LIMITS.maxEntries} files`)
  if (list.reduce((n, f) => n + f.size, 0) > ZIP_LIMITS.maxTotalBytes)
    throw new ZipError('too-large', `more than ${ZIP_LIMITS.maxTotalBytes} bytes`)
  async function* entries(): AsyncGenerator<ZipEntry> {
    for (const info of list) {
      const file = await readBytes(files, info.path)
      // Deleted since the list was read: not in the archive.
      if (!file) continue
      yield { path: info.path, bytes: file.bytes, modified: new Date(info.updatedAt) }
    }
  }
  return createZip(entries(), {
    pause: () => new Promise((resolve) => setTimeout(resolve, 0)),
    ...options,
  })
}
