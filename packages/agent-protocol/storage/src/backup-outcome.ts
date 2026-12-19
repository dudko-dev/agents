// What a reader makes of an archive, as a small comparable value: the refusal (its code and the
// guard that gave it) or the parts it left out. The fixtures (fixtures/backup) and the tests say
// what a reader must answer in these terms.
import {
  BACKUP_FAULTS,
  BackupError,
  readBackup,
  type BackupFault,
  type IBackupRead,
  type PartName,
} from '../reference/backup.ts'
import { ZipError, readZip, type IZipLimits, type ZipFault } from '../reference/zip.ts'
import type { IBackupLimits } from './backup-spec.ts'

export type BackupOutcome =
  { error: string; guard: string | null } | { left: { part: PartName; guard: string }[] }

const PARTS: PartName[] = [
  'chats',
  'settings',
  'models',
  'skills',
  'mcp',
  'facts',
  'lessons',
  'files',
  'keys',
]

export const leftOut = (read: IBackupRead): { part: PartName; guard: string }[] =>
  PARTS.flatMap((part) => {
    const p = read[part]
    return p && !p.ok ? [{ part, guard: p.reason }] : []
  })

export const backupOutcome = (
  archive: Uint8Array,
  o: { limits?: Partial<IBackupLimits>; faults?: BackupFault[]; app?: string } = {},
): BackupOutcome => {
  try {
    return { left: leftOut(readBackup(archive, o)) }
  } catch (err) {
    if (err instanceof BackupError) return { error: err.code, guard: err.guard ?? null }
    // A reader with a guard switched off may fall over further on: that is not the answer either.
    if (o.faults && o.faults.length > 0) return { error: 'crash', guard: null }
    throw err
  }
}

export type ZipOutcome = { error: string; guard: string | null } | { files: string[] }

export const zipOutcome = (
  archive: Uint8Array,
  limits: IZipLimits,
  faults: ZipFault[] = [],
): ZipOutcome => {
  try {
    return { files: readZip(archive, { limits, faults }).map((f) => f.name) }
  } catch (err) {
    if (err instanceof ZipError) return { error: err.code, guard: err.guard ?? null }
    throw err
  }
}

export const isBackupFault = (f: string): f is BackupFault =>
  (BACKUP_FAULTS as string[]).includes(f)
