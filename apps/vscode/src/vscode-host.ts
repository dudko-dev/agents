// The workspace tools' `WorkspaceHost` over VS Code: the folders (file-scheme only), the deny list
// and the read cap from the settings, listing and search by the ripgrep VS Code ships (`.gitignore`
// honoured by ripgrep, `files.exclude` / `search.exclude` passed as excluded globs), a fallback on
// `workspace.findFiles` when that binary is not found, and opening a file at a line. Also the
// write tools' `WriteHost` (one WorkspaceEdit per change), the review (VS Code's diff view, the
// proposal on a writable in-memory file system) and the editor's snapshot for its context.
import { existsSync } from 'node:fs'
import path from 'node:path'
import * as vscode from 'vscode'
import { FALLBACK_REGEX_REFUSED, fallbackSearch } from './tools/fallback-search.ts'
import { DEFAULT_DENY, PathRefusedError, type WorkspaceFolder } from './tools/paths.ts'
import { rgListFiles, rgSearch } from './tools/ripgrep.ts'
import type { ListRequest, SearchRequest, WorkspaceHost } from './tools/workspace-tools.ts'
import type { FileChange, Review, WriteHost } from './tools/write-tools.ts'
import type { EditorSnapshot } from './editor-context.ts'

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
      // Without ripgrep: the files findFiles gives (it follows symlinks), each through the same
      // guard as read_file, literal text only (`fallback-search.ts`).
      if (req.isRegex) throw new PathRefusedError(FALLBACK_REGEX_REFUSED)
      const { files } = await fallbackList(folder, req, fallbackSearchFiles)
      return fallbackSearch(folder, files, req)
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

// ── writes: the review (a diff before the person decides) and the WorkspaceEdit ──────────────

const PROPOSAL_SCHEME = 'dudko-agent-proposal'
const SHOWN_SCHEME = 'dudko-agent-shown'

/**
 * The proposals' texts, in memory: the right side of a review's diff. Writable (the person may
 * revert a hunk with the diff editor's arrows, or edit it), so what is applied is what they leave.
 */
class MemoryFs implements vscode.FileSystemProvider {
  readonly files = new Map<string, Uint8Array>()
  readonly #changed = new vscode.EventEmitter<vscode.FileChangeEvent[]>()
  readonly onDidChangeFile = this.#changed.event
  constructor(private readonly writable: boolean) {}
  watch(): vscode.Disposable {
    return new vscode.Disposable(() => {})
  }
  stat(uri: vscode.Uri): vscode.FileStat {
    const f = this.files.get(uri.path)
    if (!f) throw vscode.FileSystemError.FileNotFound(uri)
    return { type: vscode.FileType.File, ctime: 0, mtime: Date.now(), size: f.byteLength }
  }
  readDirectory(): [string, vscode.FileType][] {
    return []
  }
  createDirectory(): void {
    throw vscode.FileSystemError.NoPermissions('proposals have no folders')
  }
  readFile(uri: vscode.Uri): Uint8Array {
    const f = this.files.get(uri.path)
    if (!f) throw vscode.FileSystemError.FileNotFound(uri)
    return f
  }
  writeFile(uri: vscode.Uri, content: Uint8Array): void {
    // Only a proposal that exists, only on the writable side: nothing else is ever written here.
    if (!this.writable || !this.files.has(uri.path)) throw vscode.FileSystemError.NoPermissions(uri)
    this.files.set(uri.path, content)
    this.#changed.fire([{ type: vscode.FileChangeType.Changed, uri }])
  }
  delete(uri: vscode.Uri): void {
    this.files.delete(uri.path)
  }
  rename(): void {
    throw vscode.FileSystemError.NoPermissions('proposals are not renamed')
  }
}

export interface Reviewer extends vscode.Disposable {
  review(change: FileChange): Promise<Review>
}

/** Opens each change in VS Code's diff view (left: the file now; right: after the change). */
export const createReviewer = (): Reviewer => {
  const proposals = new MemoryFs(true)
  const shown = new MemoryFs(false)
  const subs = [
    vscode.workspace.registerFileSystemProvider(PROPOSAL_SCHEME, proposals, {
      isCaseSensitive: true,
    }),
    vscode.workspace.registerFileSystemProvider(SHOWN_SCHEME, shown, {
      isCaseSensitive: true,
      isReadonly: true,
    }),
  ]
  let next = 0
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()

  const review = async (change: FileChange): Promise<Review> => {
    next += 1
    const name = path.basename(
      change.kind === 'rename' ? change.to.absolute : change.target.absolute,
    )
    const at = (scheme: string, label = name) =>
      vscode.Uri.from({ scheme, path: `/${next}/${label}` })
    const file = vscode.Uri.file(change.target.absolute)
    let left: vscode.Uri
    let right: vscode.Uri
    let editable: vscode.Uri | undefined
    let title: string
    switch (change.kind) {
      case 'create':
        left = at(SHOWN_SCHEME, `${name} (none)`)
        shown.files.set(left.path, new Uint8Array())
        right = editable = at(PROPOSAL_SCHEME)
        proposals.files.set(right.path, encoder.encode(change.after))
        title = `Agent: create ${change.target.display}`
        break
      case 'edit':
        left = file
        right = editable = at(PROPOSAL_SCHEME)
        proposals.files.set(right.path, encoder.encode(change.after))
        title = `Agent: edit ${change.target.display}`
        break
      case 'delete':
        left = file
        right = at(SHOWN_SCHEME, `${name} (deleted)`)
        shown.files.set(right.path, new Uint8Array())
        title = `Agent: delete ${change.target.display}`
        break
      case 'rename':
        left = file
        right = at(SHOWN_SCHEME)
        shown.files.set(right.path, await vscode.workspace.fs.readFile(file))
        title = `Agent: rename ${change.target.display} → ${change.to.display}`
        break
    }
    await vscode.commands.executeCommand('vscode.diff', left, right, title, {
      preview: false,
      preserveFocus: true,
    })
    const docOf = (uri: vscode.Uri) =>
      vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString())
    return {
      finalText: () => {
        if (!editable) return undefined
        const doc = docOf(editable)
        if (doc) return doc.getText()
        const bytes = proposals.files.get(editable.path)
        return bytes ? decoder.decode(bytes) : undefined
      },
      close: async () => {
        const doc = editable ? docOf(editable) : undefined
        // Saved into the proposal (memory) first: closing a changed editor would ask to save it.
        if (doc?.isDirty) await doc.save()
        for (const group of vscode.window.tabGroups.all) {
          for (const tab of group.tabs) {
            const input = tab.input
            if (
              input instanceof vscode.TabInputTextDiff &&
              input.modified.toString() === right.toString()
            ) {
              await vscode.window.tabGroups.close(tab, true)
            }
          }
        }
        proposals.files.delete(right.path)
        shown.files.delete(right.path)
        shown.files.delete(left.path)
      },
    }
  }
  return {
    review,
    dispose: () => {
      for (const s of subs) s.dispose()
    },
  }
}

const BOM = [0xef, 0xbb, 0xbf]
const hasBom = (bytes: Uint8Array) => BOM.every((b, i) => bytes[i] === b)

/** The open document of a file, if any. */
const openDoc = (absolute: string) =>
  vscode.workspace.textDocuments.find((d) => d.uri.scheme === 'file' && d.uri.fsPath === absolute)

/**
 * Changes applied with the bytes the person approved - exactly: a new or edited file is written
 * through `workspace.fs` (no save participants: no format-on-save, no code action on save changes
 * it after the review; an open document reloads from the disk), a rename or a deletion as a
 * `WorkspaceEdit` (the editor's undo takes it back). A file with unsaved changes in the editor is
 * not changed: the person saves or reverts it first.
 */
export const createVscodeWriteHost = (): WriteHost => {
  const refuseDirty = (absolute: string) => {
    if (openDoc(absolute)?.isDirty) {
      throw new PathRefusedError(
        'the file has unsaved changes in the editor: save or revert them first, then ask again',
      )
    }
  }
  return {
    readText: async (absolute) => {
      refuseDirty(absolute)
      return new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.file(absolute)))
    },
    apply: async (change) => {
      const uri = vscode.Uri.file(change.target.absolute)
      switch (change.kind) {
        case 'create': {
          const there = await vscode.workspace.fs.stat(uri).then(
            () => true,
            () => false,
          )
          if (there) throw new PathRefusedError('the file exists now: nothing was written')
          await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(change.after))
          return
        }
        case 'edit': {
          refuseDirty(change.target.absolute)
          const now = await vscode.workspace.fs.readFile(uri)
          const body = new TextEncoder().encode(change.after)
          // The file's byte-order mark stays (the text read had it taken off).
          const bytes = hasBom(now) ? new Uint8Array([...BOM, ...body]) : body
          await vscode.workspace.fs.writeFile(uri, bytes)
          return
        }
        case 'rename':
        case 'delete': {
          const edit = new vscode.WorkspaceEdit()
          if (change.kind === 'rename') {
            edit.renameFile(uri, vscode.Uri.file(change.to.absolute), { overwrite: false })
          } else {
            edit.deleteFile(uri, { recursive: false, ignoreIfNotExists: false })
          }
          const ok = await vscode.workspace.applyEdit(edit, { isRefactoring: false })
          if (!ok) throw new Error('the editor did not apply the change')
          return
        }
      }
    },
  }
}

// ── the editor's context ───────────────────────────────────────────────────────────────────

const SEVERITY = ['error', 'warning', 'info', 'hint'] as const

/** What the person is looking at now (`editor-context.ts` decides what of it may go). */
export const editorSnapshot = (): EditorSnapshot => {
  const ed = vscode.window.activeTextEditor
  const openEditors: string[] = []
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      if (tab.input instanceof vscode.TabInputText && tab.input.uri.scheme === 'file') {
        openEditors.push(tab.input.uri.fsPath)
      }
    }
  }
  const snapshot: EditorSnapshot = {
    openEditors,
    ...(vscode.workspace.name ? { workspaceName: vscode.workspace.name } : {}),
  }
  if (ed) {
    const doc = ed.document
    const sel = ed.selection
    snapshot.active = {
      ...(doc.uri.scheme === 'file' ? { fsPath: doc.uri.fsPath } : {}),
      languageId: doc.languageId,
      selection: sel.isEmpty ? '' : doc.getText(sel),
      ...(sel.isEmpty
        ? {}
        : { selectionLines: [sel.start.line + 1, sel.end.line + 1] as [number, number] }),
      cursor: { line: sel.active.line + 1, column: sel.active.character + 1 },
      diagnostics: vscode.languages.getDiagnostics(doc.uri).map((d) => ({
        line: d.range.start.line + 1,
        severity: SEVERITY[d.severity] ?? 'info',
        message: d.message,
      })),
    }
  }
  return snapshot
}
