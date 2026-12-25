// The workspace tools' `WorkspaceHost` over VS Code: the folders (file-scheme only), the deny list
// and the read cap from the settings, listing and search by the ripgrep VS Code ships (`.gitignore`
// honoured by ripgrep, `files.exclude` / `search.exclude` passed as excluded globs), a fallback on
// `workspace.findFiles` when that binary is not found, and opening a file at a line. Also the
// write tools' `WriteHost` (one WorkspaceEdit per change), the review (VS Code's diff view, the
// proposal on a writable in-memory file system), the editor's snapshot for its context, the
// commands' terminals, the code's problems / symbols / references / definitions, and the review
// findings as comments.
import { existsSync } from 'node:fs'
import path from 'node:path'
import * as vscode from 'vscode'
import { FALLBACK_REGEX_REFUSED, fallbackSearch } from './tools/fallback-search.ts'
import { DEFAULT_DENY, PathRefusedError, type WorkspaceFolder } from './tools/paths.ts'
import { rgListFiles, rgSearch } from './tools/ripgrep.ts'
import type { ListRequest, SearchRequest, WorkspaceHost } from './tools/workspace-tools.ts'
import type { FileChange, Review, WriteHost } from './tools/write-tools.ts'
import type { EditorSnapshot } from './editor-context.ts'
import type {
  CallSite,
  CodeHost,
  EditorLocation,
  ReviewHost,
  Severity,
} from './tools/code-tools.ts'
import type { OutlineSymbol } from './index/chunk.ts'
import type { CommandHost, CommandPlan } from './tools/command-tools.ts'
import { runProcess, startProcess, type ProcessHandle, type RunResult } from './tools/process.ts'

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
  readonly #writable: boolean
  constructor(writable: boolean) {
    this.#writable = writable
  }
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
    if (!this.#writable || !this.files.has(uri.path)) {
      throw vscode.FileSystemError.NoPermissions(uri)
    }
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
    eol: (absolute) =>
      vscode.workspace.getConfiguration('files', vscode.Uri.file(absolute)).get<string>('eol'),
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

// ── commands: a terminal the person sees, the process the extension's own ───────────────────

export interface VscodeCommandHost extends CommandHost, vscode.Disposable {
  /** Stop every command running now (the "Agent: Stop the Running Command" command). */
  stopAll(): number
}

/** Agent terminals kept open for the person to read (beyond this, the oldest ended one closes). */
const KEPT_TERMINALS = 5

/**
 * Each command in a terminal of its own (a pseudoterminal: the output mirrored as it comes, the
 * exit code at the end). The process is the extension's (`runProcess`): its own process group,
 * so Ctrl+C in the terminal, closing it, the chat's Stop or the timeout end the whole tree.
 */
export const createVscodeCommandHost = (): VscodeCommandHost => {
  const running = new Set<{ stop(): void }>()
  const terminals: { terminal: vscode.Terminal; over: boolean }[] = []
  // Closing a terminal stops its command: only one whose command is over is ever closed.
  const trim = () => {
    for (let i = 0; terminals.length > KEPT_TERMINALS && i < terminals.length;) {
      if (terminals[i]!.over) terminals.splice(i, 1)[0]!.terminal.dispose()
      else i += 1
    }
  }
  /** A terminal for one command: its output mirrored, Ctrl+C / closing it stops the command. */
  const terminalFor = (plan: CommandPlan, stop: () => void) => {
    const write = new vscode.EventEmitter<string>()
    const closed = new vscode.EventEmitter<number | void>()
    let opened!: () => void
    const ready = new Promise<void>((r) => (opened = r))
    const pty: vscode.Pseudoterminal = {
      onDidWrite: write.event,
      onDidClose: closed.event,
      open: () => opened(),
      // The person closed the terminal, or pressed Ctrl+C in it: the command stops.
      close: () => stop(),
      handleInput: (data) => {
        if (data.includes('\x03')) stop()
      },
    }
    const short =
      plan.commandLine.length > 40 ? `${plan.commandLine.slice(0, 39)}…` : plan.commandLine
    const terminal = vscode.window.createTerminal({
      name: `Agent${plan.background ? ' (background)' : ''}: ${short}`,
      pty,
      iconPath: new vscode.ThemeIcon(plan.background ? 'server-process' : 'terminal'),
      isTransient: true,
    })
    const kept = { terminal, over: false }
    terminals.push(kept)
    trim()
    terminal.show(true)
    // What is written before the terminal opens is lost: wait for it (briefly - the output is
    // captured for the model either way).
    const opening = Promise.race([ready, new Promise((r) => setTimeout(r, 1500))])
    const toTerminal = (text: string) => text.replace(/\r?\n/g, '\r\n')
    const head = `\x1b[2m$ ${plan.commandLine}\r\n(in ${plan.cwdDisplay}, through ${plan.shell.label}; ${plan.background ? 'in the background - ' : ''}Ctrl+C stops it)\x1b[0m\r\n`
    // Output that comes before the terminal opened waits for it, in order.
    let queue: string[] | undefined = [head]
    void opening.then(() => {
      for (const t of queue ?? []) write.fire(t)
      queue = undefined
    })
    const out = (text: string) => (queue ? queue.push(text) : write.fire(text))
    const ended = (result: RunResult) => {
      kept.over = true
      const end = result.error
        ? result.error
        : result.timedOut
          ? `stopped after ${Math.round(plan.timeoutMs / 1000)} s`
          : result.stopped
            ? 'stopped'
            : `exit code ${result.exitCode}`
      out(`\r\n\x1b[2m[${end}]\x1b[0m\r\n`)
    }
    return { opening, data: (chunk: string) => out(toTerminal(chunk)), ended }
  }
  return {
    run: async (plan, signal) => {
      const stop = new AbortController()
      const entry = { stop: () => stop.abort() }
      running.add(entry)
      const onAbort = () => stop.abort()
      if (signal?.aborted) stop.abort()
      else signal?.addEventListener('abort', onAbort, { once: true })
      const t = terminalFor(plan, () => stop.abort())
      await t.opening
      try {
        const result = await runProcess({
          shell: plan.shell,
          commandLine: plan.commandLine,
          cwd: plan.cwd,
          timeoutMs: plan.timeoutMs,
          signal: stop.signal,
          onData: t.data,
        })
        t.ended(result)
        return result
      } finally {
        running.delete(entry)
        signal?.removeEventListener('abort', onAbort)
      }
    },
    start: (plan) => {
      let handle: ProcessHandle | undefined
      const t = terminalFor(plan, () => handle?.stop())
      handle = startProcess({
        shell: plan.shell,
        commandLine: plan.commandLine,
        cwd: plan.cwd,
        timeoutMs: 0,
        onData: t.data,
      })
      const entry = { stop: () => handle!.stop() }
      running.add(entry)
      void handle.done.then((result) => {
        running.delete(entry)
        t.ended(result)
      })
      return handle
    },
    stopAll: () => {
      const n = running.size
      for (const s of running) s.stop()
      return n
    },
    dispose: () => {
      for (const s of running) s.stop()
      for (const t of terminals.splice(0)) t.terminal.dispose()
    },
  }
}

// ── the code: problems, symbols, references, definitions; review comments ────────────────────

const severityOf = (s: vscode.DiagnosticSeverity): Severity =>
  (['error', 'warning', 'info', 'hint'] as const)[s] ?? 'info'

export const createVscodeCodeHost = (): CodeHost => {
  const at = (loc: vscode.Location | vscode.LocationLink): EditorLocation | undefined => {
    const uri = 'targetUri' in loc ? loc.targetUri : loc.uri
    const range = 'targetUri' in loc ? (loc.targetSelectionRange ?? loc.targetRange) : loc.range
    if (uri.scheme !== 'file') return undefined
    return { fsPath: uri.fsPath, line: range.start.line + 1, column: range.start.character + 1 }
  }
  const locations = (found: (vscode.Location | vscode.LocationLink)[] | undefined) =>
    (found ?? []).map(at).filter((l): l is EditorLocation => !!l)
  return {
    problems: () =>
      vscode.languages
        .getDiagnostics()
        .filter(([uri]) => uri.scheme === 'file')
        .flatMap(([uri, list]) =>
          list.map((d) => ({
            fsPath: uri.fsPath,
            line: d.range.start.line + 1,
            column: d.range.start.character + 1,
            severity: severityOf(d.severity),
            message: d.message,
            ...(d.source ? { source: d.source } : {}),
          })),
        ),
    workspaceSymbols: async (query) => {
      const found =
        (await vscode.commands.executeCommand<vscode.SymbolInformation[]>(
          'vscode.executeWorkspaceSymbolProvider',
          query,
        )) ?? []
      return found
        .filter((s) => s.location.uri.scheme === 'file')
        .map((s) => ({
          name: s.name,
          kind: vscode.SymbolKind[s.kind] ?? 'Symbol',
          ...(s.containerName ? { container: s.containerName } : {}),
          location: at(s.location)!,
        }))
    },
    references: async (fsPath, line, column) =>
      locations(
        await vscode.commands.executeCommand<vscode.Location[]>(
          'vscode.executeReferenceProvider',
          vscode.Uri.file(fsPath),
          new vscode.Position(line - 1, column - 1),
        ),
      ),
    definitions: async (fsPath, line, column) =>
      locations(
        await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>(
          'vscode.executeDefinitionProvider',
          vscode.Uri.file(fsPath),
          new vscode.Position(line - 1, column - 1),
        ),
      ),
    implementations: async (fsPath, line, column) =>
      locations(
        await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>(
          'vscode.executeImplementationProvider',
          vscode.Uri.file(fsPath),
          new vscode.Position(line - 1, column - 1),
        ),
      ),
    documentSymbols: (fsPath) => documentOutline(fsPath),
    callHierarchy: async (fsPath, line, column, direction) => {
      const items =
        (await vscode.commands.executeCommand<vscode.CallHierarchyItem[]>(
          'vscode.prepareCallHierarchy',
          vscode.Uri.file(fsPath),
          new vscode.Position(line - 1, column - 1),
        )) ?? []
      if (items.length === 0) return undefined
      const out: CallSite[] = []
      for (const item of items) {
        if (direction === 'incoming') {
          const calls =
            (await vscode.commands.executeCommand<vscode.CallHierarchyIncomingCall[]>(
              'vscode.provideIncomingCalls',
              item,
            )) ?? []
          for (const c of calls) {
            if (c.from.uri.scheme !== 'file') continue
            out.push(siteOf(c.from, c.fromRanges))
          }
        } else {
          const calls =
            (await vscode.commands.executeCommand<vscode.CallHierarchyOutgoingCall[]>(
              'vscode.provideOutgoingCalls',
              item,
            )) ?? []
          for (const c of calls) {
            if (c.to.uri.scheme !== 'file') continue
            out.push(siteOf(c.to, c.fromRanges))
          }
        }
      }
      return out
    },
  }
}

const siteOf = (item: vscode.CallHierarchyItem, ranges: vscode.Range[]): CallSite => ({
  name: item.name,
  kind: vscode.SymbolKind[item.kind] ?? 'Symbol',
  location: {
    fsPath: item.uri.fsPath,
    line: item.selectionRange.start.line + 1,
    column: item.selectionRange.start.character + 1,
  },
  callLines: [...new Set(ranges.map((r) => r.start.line + 1))].sort((a, b) => a - b),
})

/**
 * A file's outline from its language server (`vscode.executeDocumentSymbolProvider`: the newer
 * `DocumentSymbol` tree, or the older flat `SymbolInformation` list), 1-based lines.
 */
export const documentOutline = async (fsPath: string): Promise<OutlineSymbol[]> => {
  const found =
    (await vscode.commands.executeCommand<(vscode.DocumentSymbol | vscode.SymbolInformation)[]>(
      'vscode.executeDocumentSymbolProvider',
      vscode.Uri.file(fsPath),
    )) ?? []
  const of = (s: vscode.DocumentSymbol | vscode.SymbolInformation): OutlineSymbol => {
    const range = 'location' in s ? s.location.range : s.range
    const children = 'children' in s && s.children?.length ? s.children.map(of) : undefined
    return {
      name: s.name,
      kind: vscode.SymbolKind[s.kind] ?? 'Symbol',
      startLine: range.start.line + 1,
      endLine: range.end.line + 1,
      ...(children ? { children } : {}),
    }
  }
  return found.filter((s) => !('location' in s) || s.location.uri.fsPath === fsPath).map(of)
}

export interface VscodeReviewHost extends ReviewHost, vscode.Disposable {
  /** Take every finding down ("Agent: Clear Review Comments", a new chat). */
  clear(): void
  /** The findings shown now (the integration suite reads them). */
  shown(): { fsPath: string; line: number; body: string }[]
}

/** Review findings as VS Code comments: read-only threads at their lines, no reply box. */
export const createVscodeReviewHost = (): VscodeReviewHost => {
  const controller = vscode.comments.createCommentController('dudkoAgent.review', 'Agent review')
  const threads: vscode.CommentThread[] = []
  return {
    add: async (c) => {
      const uri = vscode.Uri.file(c.realPath)
      const line = Math.max(0, c.line - 1)
      // Plain text: the model's words are never rendered as Markdown (no links, no images).
      const body = new vscode.MarkdownString()
      body.appendText(c.message)
      const thread = controller.createCommentThread(uri, new vscode.Range(line, 0, line, 0), [
        {
          body,
          mode: vscode.CommentMode.Preview,
          author: { name: `Agent · ${c.severity}` },
        },
      ])
      thread.canReply = false
      thread.label = `Agent review: ${c.severity}`
      thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded
      threads.push(thread)
    },
    clear: () => {
      for (const t of threads.splice(0)) t.dispose()
    },
    shown: () =>
      threads.map((t) => ({
        fsPath: t.uri.fsPath,
        line: (t.range?.start.line ?? 0) + 1,
        body: t.comments
          .map((c) => (typeof c.body === 'string' ? c.body : c.body.value))
          .join('\n'),
      })),
    dispose: () => {
      for (const t of threads.splice(0)) t.dispose()
      controller.dispose()
    },
  }
}
