// `search_text` when VS Code's ripgrep is not found: the files `workspace.findFiles` listed, read
// one by one. A SECURITY BOUNDARY, like `paths.ts`: `findFiles` follows symlinks, so every file
// goes through the SAME guard `read_file` uses (`resolveWorkspacePath`: the real path inside the
// folder, the deny list on the name listed AND on the real one); a file the guard refuses is
// skipped, never read. Literal text only: a model's regular expression is never run on the
// extension host's thread (one with catastrophic backtracking would freeze every extension), so
// `isRegex` is refused here - ripgrep's engine, which is linear, is the only one that runs one.
// Every guard has a test in `tests/fallback-search.test.ts` with a mutation check.
import { readFile, stat } from 'node:fs/promises'
import { PathRefusedError, resolveWorkspacePath, type WorkspaceFolder } from './paths.ts'
import type { SearchRequest } from './workspace-tools.ts'

export const FALLBACK_LIMITS = {
  /** Bytes of a file searched. */
  fileBytes: 2 * 1024 * 1024,
  /** Bytes checked for a NUL (a binary file). */
  binarySniff: 8192,
} as const

/** What the model reads when it asked for a regular expression and ripgrep is missing. */
export const FALLBACK_REGEX_REFUSED =
  'regular expressions need ripgrep, which was not found in this VS Code: search for plain text (isRegex false) instead'

/**
 * Search `files` (folder-relative, `/`-separated, as listed) of `folder` for `req.query` as
 * literal text. Each file is resolved through `resolveWorkspacePath` with `req.accept` as the deny
 * list; a refused or unreadable file is skipped.
 */
export const fallbackSearch = async (
  folder: WorkspaceFolder,
  files: readonly string[],
  req: SearchRequest,
): Promise<{ matches: { path: string; line: number; text: string }[]; truncated: boolean }> => {
  if (req.isRegex) throw new PathRefusedError(FALLBACK_REGEX_REFUSED)
  const deny = { denies: (relative: string) => !req.accept(relative) }
  const needle = req.caseSensitive ? req.query : req.query.toLowerCase()
  const matches: { path: string; line: number; text: string }[] = []
  for (const rel of files) {
    if (req.signal?.aborted) break
    let real: string
    try {
      real = (await resolveWorkspacePath([folder], rel, deny)).real
    } catch {
      continue
    }
    const info = await stat(real).catch(() => undefined)
    if (!info?.isFile() || info.size > FALLBACK_LIMITS.fileBytes) continue
    const bytes = await readFile(real).catch(() => undefined)
    if (!bytes || bytes.subarray(0, FALLBACK_LIMITS.binarySniff).includes(0)) continue
    const lines = bytes.toString('utf8').split(/\r?\n/)
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!
      if (!(req.caseSensitive ? line : line.toLowerCase()).includes(needle)) continue
      if (matches.length >= req.max) return { matches, truncated: true }
      matches.push({ path: rel, line: i + 1, text: line.slice(0, req.lineChars) })
    }
  }
  return { matches, truncated: false }
}
