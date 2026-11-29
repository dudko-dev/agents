import type { MessageKey } from '../i18n/en.ts'
import { FILE_LIMITS, megabytes } from './limits.ts'

/**
 * Why a file could not be kept, as the user is told it (each a sentence of the catalog).
 * `not-kept`: an attachment's original over the cap, whose text WAS kept (a converted PDF).
 */
export type FileProblem = 'too-large' | 'quota' | 'failed' | 'not-kept'

/**
 * What went wrong with a write to the workspace: the file system's own size cap, the browser's
 * storage quota (IndexedDB's `QuotaExceededError`, however it is wrapped), or anything else.
 */
export const fileProblemOf = (err: unknown): FileProblem => {
  const name = err instanceof Error || err instanceof DOMException ? err.name : ''
  const text = err instanceof Error ? err.message : String(err ?? '')
  if (name === 'QuotaExceededError' || /quota/i.test(text)) return 'quota'
  if (/\bbytes; the limit is \d+/.test(text)) return 'too-large'
  return 'failed'
}

/** The sentence for a problem: `t(key, params)`. */
export const fileProblemMessage = (
  problem: FileProblem,
  name: string,
): { key: MessageKey; params: Record<string, string | number> } =>
  problem === 'too-large'
    ? { key: 'files.tooLarge', params: { name, mb: megabytes(FILE_LIMITS.maxFileBytes) } }
    : problem === 'not-kept'
      ? { key: 'files.originalNotKept', params: { name, mb: megabytes(FILE_LIMITS.maxFileBytes) } }
      : problem === 'quota'
        ? { key: 'files.quota', params: { name } }
        : { key: 'files.failed', params: { name } }
