// The workspace tools' `WorkspaceHost` over VS Code: the folders (file-scheme only), the deny list
// and the read cap from the settings, listing and search by the ripgrep VS Code ships (`.gitignore`
// honoured by ripgrep, `files.exclude` / `search.exclude` passed as excluded globs), a fallback on
// `workspace.findFiles` when that binary is not found, and opening a file at a line.
import { existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import * as vscode from 'vscode'
import { DEFAULT_DENY, type WorkspaceFolder } from './tools/paths.ts'
import { rgListFiles, rgSearch } from './tools/ripgrep.ts'
import type { ListRequest, SearchRequest, WorkspaceHost } from './tools/workspace-tools.ts'

/**
 * VS Code's own ripgrep: `@vscode/ripgrep/bin/rg` (up to 1.10x) or, since,
 * `@vscode/ripgrep-universal/bin/<platform>-<arch>/rg` - under `node_modules` or its unpacked asar.
 */
export const findVscodeRipgrep = (
  appRoot: string,
  exists: (p: string) => boolean = existsSync,
): string | undefined => {
  const exe = process.platform === 'win32' ? 'rg.exe' : 'rg'
  const target = `${process.platform}-${process.arch}`
  for (const dir of ['node_modules.asar.unpacked', 'node_modules']) {
    for (const rel of [
      ['@vscode', 'ripgrep-universal', 'bin', target, exe],
      ['@vscode', 'ripgrep', 'bin', exe],
    ]) {
      const candidate = path.join(appRoot, dir, ...rel)
      if (exists(candidate)) return candidate
    }
  }
  return undefined
}

/** The `true` keys of an exclude setting (`files.exclude` / `search.exclude`). */
const excludesOf = (folder: vscode.Uri): string[] => {
  const out: string[] = []
  for (const section of ['files.exclude', 'search.exclude']) {
    const map = vscode.workspace
      .getConfiguration(undefined, folder)
      .get<Record<string, unknown>>(section)
    for (const [glob, on] of Object.entries(map ?? {})) if (on === true) out.push(glob)
  }
  return out
}

const fallbackSearchFiles = 2000

export const createVscodeHost = (): WorkspaceHost => {
  const rgPath = findVscodeRipgrep(vscode.env.appRoot)
  const uriOf = (folder: WorkspaceFolder): vscode.Uri => vscode.Uri.file(folder.path)

  const fallbackList = async (
    folder: WorkspaceFolder,
    req: ListRequest,
    limit: number,
  ): Promise<{ files: string[]; truncated: boolean }> => {
    const pattern = new vscode.RelativePattern(uriOf(folder), req.glob ?? '**/*')
    // `undefined` exclude = `files.exclude` applies. (`.gitignore` is ripgrep's; this path is only
    // taken when VS Code's ripgrep is missing.)
    const uris = await vscode.workspace.findFiles(pattern, undefined, limit * 2 + 1)
    const all = uris
      .map((u) => path.relative(folder.path, u.fsPath).split(path.sep).join('/'))
      .filter((rel) => rel && !rel.startsWith('..') && req.accept(rel))
      .sort()
    return { files: all.slice(0, limit), truncated: all.length > limit }
  }

  return {
    folders: () =>
      (vscode.workspace.workspaceFolders ?? [])
        .filter((f) => f.uri.scheme === 'file')
        .map((f) => ({ name: f.name, path: f.uri.fsPath })),
    denyPatterns: () =>
      vscode.workspace.getConfiguration('dudkoAgent').get<string[]>('files.deny') ?? [
        ...DEFAULT_DENY,
      ],
    maxReadBytes: () => {
      const kb = vscode.workspace.getConfiguration('dudkoAgent').get<number>('files.maxReadKb')
      return Math.min(Math.max(Number(kb) || 512, 1), 4096) * 1024
    },
    listFiles: async (folder, req) => {
      if (rgPath) {
        return rgListFiles(
          {
            rgPath,
            cwd: folder.path,
            ...(req.glob ? { glob: req.glob } : {}),
            excludes: excludesOf(uriOf(folder)),
            max: req.max,
            ...(req.signal ? { signal: req.signal } : {}),
          },
          req.accept,
        )
      }
      return fallbackList(folder, req, req.max)
    },
    searchText: async (folder, req: SearchRequest) => {
      if (rgPath) {
        return rgSearch(
          {
            rgPath,
            cwd: folder.path,
            ...(req.glob ? { glob: req.glob } : {}),
            excludes: excludesOf(uriOf(folder)),
            max: req.max,
            query: req.query,
            isRegex: req.isRegex,
            caseSensitive: req.caseSensitive,
            lineChars: req.lineChars,
            ...(req.signal ? { signal: req.signal } : {}),
          },
          req.accept,
        )
      }
      // Without ripgrep: the files findFiles gives, read one by one (bounded).
      const { files } = await fallbackList(folder, req, fallbackSearchFiles)
      const flags = req.caseSensitive ? 'g' : 'gi'
      const re = new RegExp(
        req.isRegex ? req.query : req.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
        flags,
      )
      const matches: { path: string; line: number; text: string }[] = []
      for (const rel of files) {
        if (req.signal?.aborted) break
        const abs = path.join(folder.path, rel)
        const info = await stat(abs).catch(() => undefined)
        if (!info?.isFile() || info.size > 2 * 1024 * 1024) continue
        const bytes = await readFile(abs).catch(() => undefined)
        if (!bytes || bytes.subarray(0, 8192).includes(0)) continue
        const lines = bytes.toString('utf8').split(/\r?\n/)
        for (let i = 0; i < lines.length; i += 1) {
          re.lastIndex = 0
          if (!re.test(lines[i]!)) continue
          if (matches.length >= req.max) return { matches, truncated: true }
          matches.push({ path: rel, line: i + 1, text: lines[i]!.slice(0, req.lineChars) })
        }
      }
      return { matches, truncated: false }
    },
    openFile: async (realPath, line) => {
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(realPath))
      const at = Math.max(0, Math.min((line ?? 1) - 1, doc.lineCount - 1))
      const position = new vscode.Position(at, 0)
      await vscode.window.showTextDocument(doc, {
        preview: true,
        preserveFocus: true,
        selection: new vscode.Range(position, position),
      })
    },
  }
}
