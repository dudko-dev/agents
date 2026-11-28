import type { VirtualFileSystem } from '@dudko.dev/agent-web'
import { freeName } from './names.ts'
import { readBytes } from './workspace.ts'
import { ZIP_LIMITS, ZipError, createZip, type ZipEntry, type ZipOptions } from './zip.ts'

/** `agent-files-2026-11-28.zip`: the day it was made, in the device's own calendar day. */
export const archiveName = (now: Date = new Date()): string => {
  const two = (n: number) => String(n).padStart(2, '0')
  return `agent-files-${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}.zip`
}

/**
 * The whole workspace as one ZIP: every file under its path without the leading slash, in the
 * order of the paths (two that differ only by the letters' case: the later one renamed, see below). Refused BEFORE a byte is read when the files together are more than a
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
  // The workspace tells `Report.pdf` from `report.pdf`; Windows and macOS, where the archive is
  // unpacked, do not - one would land on the other. In the archive the later one of such a pair
  // is `report-2.pdf` (both files are there; nothing in the workspace is renamed).
  const used = new Set<string>()
  const fold = (path: string) => path.normalize('NFC').toLowerCase()
  const nameIn = (path: string): string => {
    const slash = path.lastIndexOf('/')
    const name = freeName(path.slice(slash + 1), (candidate) =>
      used.has(fold(`${path.slice(0, slash)}/${candidate}`)),
    )
    const placed = `${path.slice(0, slash)}/${name}`
    used.add(fold(placed))
    return placed
  }
  async function* entries(): AsyncGenerator<ZipEntry> {
    for (const info of list) {
      const file = await readBytes(files, info.path)
      // Deleted since the list was read: not in the archive.
      if (!file) continue
      yield { path: nameIn(info.path), bytes: file.bytes, modified: new Date(info.updatedAt) }
    }
  }
  return createZip(entries(), {
    pause: () => new Promise((resolve) => setTimeout(resolve, 0)),
    ...options,
  })
}
