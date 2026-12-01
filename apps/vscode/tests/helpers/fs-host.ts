// A `WorkspaceHost` for the Node tests: real folders on disk, listing and search through the `rg`
// on PATH (or `RG_PATH`), `openFile` recorded.
import { execFileSync } from 'node:child_process'
import { mkdtemp, realpath } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DEFAULT_DENY, type WorkspaceFolder } from '../../src/tools/paths.ts'
import { rgListFiles, rgSearch } from '../../src/tools/ripgrep.ts'
import type { WorkspaceHost } from '../../src/tools/workspace-tools.ts'

/** The ripgrep the tests use, or `undefined` (the tests that need it skip, saying so). */
export const RG = ((): string | undefined => {
  const candidate = process.env.RG_PATH || 'rg'
  try {
    execFileSync(candidate, ['--version'], { stdio: 'ignore' })
    return candidate
  } catch {
    return undefined
  }
})()
export const NO_RG = RG ? false : 'ripgrep (rg) is not installed: set RG_PATH or install it'

export const tempDir = async (prefix = 'vscode-agent-'): Promise<string> =>
  realpath(await mkdtemp(path.join(os.tmpdir(), prefix)))

export interface TestHost extends WorkspaceHost {
  opened: { realPath: string; line?: number | undefined }[]
  deny: string[]
  excludes: string[]
}

export const fsHost = (folders: WorkspaceFolder[], maxReadBytes = 512 * 1024): TestHost => {
  const host: TestHost = {
    opened: [],
    deny: [...DEFAULT_DENY],
    excludes: [],
    folders: () => folders,
    denyPatterns: () => host.deny,
    maxReadBytes: () => maxReadBytes,
    listFiles: (folder, req) =>
      rgListFiles(
        {
          rgPath: RG!,
          cwd: folder.path,
          ...(req.glob ? { glob: req.glob } : {}),
          excludes: host.excludes,
          max: req.max,
          ...(req.signal ? { signal: req.signal } : {}),
        },
        req.accept,
      ),
    searchText: (folder, req) =>
      rgSearch(
        {
          rgPath: RG!,
          cwd: folder.path,
          ...(req.glob ? { glob: req.glob } : {}),
          excludes: host.excludes,
          max: req.max,
          query: req.query,
          isRegex: req.isRegex,
          caseSensitive: req.caseSensitive,
          lineChars: req.lineChars,
          ...(req.signal ? { signal: req.signal } : {}),
        },
        req.accept,
      ),
    openFile: async (realPath, line) => {
      host.opened.push({ realPath, line })
    },
  }
  return host
}
