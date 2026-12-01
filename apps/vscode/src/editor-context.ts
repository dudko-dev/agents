// The editor's context passed with a message (the core's page context, `run({ context })`): what
// the person is looking at - each piece a switch, ALL OFF by default (`dudkoAgent.context.*`, user
// settings only). No `vscode` here: `vscode-host.ts` takes a snapshot of the editor, this decides
// what of it may go (`tests/editor-context.test.ts`, each guard with a mutation check):
// - a file outside the workspace folders, not on disk, or on the deny list gives NOTHING of itself
//   (no path, no selection, no cursor, no diagnostics): its name and text never reach a model;
// - open editors are the workspace's files only, the deny list's left out;
// - every value is one bounded string; the core cleans and caps the whole again (untrusted data in
//   the user prompt, never a policy input).
import path from 'node:path'
import type { CONTEXT_MESSAGE_KEYS } from './protocol.ts'
import { createDenyList, type WorkspaceFolder } from './tools/paths.ts'

/** The switches (`dudkoAgent.context.<key>`). */
export interface ContextSwitches {
  activeFile: boolean
  selection: boolean
  cursor: boolean
  diagnostics: boolean
  openEditors: boolean
  workspaceName: boolean
}
export const CONTEXT_SWITCH_KEYS = [
  'activeFile',
  'selection',
  'cursor',
  'diagnostics',
  'openEditors',
  'workspaceName',
] as const satisfies readonly (keyof ContextSwitches)[]
export const NO_CONTEXT: ContextSwitches = {
  activeFile: false,
  selection: false,
  cursor: false,
  diagnostics: false,
  openEditors: false,
  workspaceName: false,
}

/** The keys a context may carry, and which switch each needs (`protocol.ts` lists the same). */
export const CONTEXT_KEYS: Record<(typeof CONTEXT_MESSAGE_KEYS)[number], keyof ContextSwitches> = {
  file: 'activeFile',
  language: 'activeFile',
  selection: 'selection',
  selectedLines: 'selection',
  cursor: 'cursor',
  diagnostics: 'diagnostics',
  openEditors: 'openEditors',
  workspace: 'workspaceName',
}

export const CONTEXT_LIMITS = {
  selectionChars: 1500,
  diagnostics: 10,
  diagnosticChars: 200,
  openEditors: 20,
  valueChars: 2000,
} as const

export interface EditorSnapshot {
  workspaceName?: string
  active?: {
    /** Absolute path; `undefined` for a document not on disk (untitled, output, a diff side). */
    fsPath?: string
    languageId: string
    /** The selected text (empty: none), and its lines (1-based). */
    selection: string
    selectionLines?: [number, number]
    /** 1-based. */
    cursor: { line: number; column: number }
    diagnostics: { line: number; severity: string; message: string }[]
  }
  /** Absolute paths of the open editors' files. */
  openEditors: string[]
}

const oneLine = (s: string, max: number): string => s.replace(/\s+/g, ' ').trim().slice(0, max)

/** A workspace file's display path, or `undefined` (outside the folders, or denied). */
const shownPath = (
  folders: readonly WorkspaceFolder[],
  denies: (rel: string) => boolean,
  fsPath: string | undefined,
): string | undefined => {
  if (!fsPath) return undefined
  for (const folder of folders) {
    const rel = path.relative(folder.path, fsPath)
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue
    const posix = rel.split(path.sep).join('/')
    if (denies(posix)) return undefined
    return folders.length > 1 ? `${folder.name}/${posix}` : posix
  }
  return undefined
}

/** What of the snapshot goes with a message, by the switches. */
export const editorContextOf = (
  snapshot: EditorSnapshot,
  switches: ContextSwitches,
  folders: readonly WorkspaceFolder[],
  denyPatterns: readonly string[],
): Record<string, string> => {
  const deny = createDenyList(denyPatterns)
  const out: Record<string, string> = {}
  if (switches.workspaceName && snapshot.workspaceName) {
    out.workspace = oneLine(snapshot.workspaceName, 200)
  }
  const a = snapshot.active
  const file = a ? shownPath(folders, (r) => deny.denies(r), a.fsPath) : undefined
  // Nothing of a file that is not the workspace's own, or on the deny list.
  if (a && file) {
    if (switches.activeFile) {
      out.file = file
      out.language = oneLine(a.languageId, 50)
    }
    if (switches.cursor) out.cursor = `${a.cursor.line}:${a.cursor.column}`
    if (switches.selection && a.selection) {
      out.selection = a.selection.slice(0, CONTEXT_LIMITS.selectionChars)
      if (a.selectionLines) out.selectedLines = `${a.selectionLines[0]}-${a.selectionLines[1]}`
    }
    if (switches.diagnostics && a.diagnostics.length) {
      out.diagnostics = a.diagnostics
        .slice(0, CONTEXT_LIMITS.diagnostics)
        .map(
          (d) => `L${d.line} ${d.severity}: ${oneLine(d.message, CONTEXT_LIMITS.diagnosticChars)}`,
        )
        .join('\n')
    }
  }
  if (switches.openEditors) {
    const seen = new Set<string>()
    for (const p of snapshot.openEditors) {
      const shown = shownPath(folders, (r) => deny.denies(r), p)
      if (shown) seen.add(shown)
      if (seen.size >= CONTEXT_LIMITS.openEditors) break
    }
    if (seen.size) out.openEditors = [...seen].join(', ')
  }
  for (const k of Object.keys(out)) out[k] = out[k]!.slice(0, CONTEXT_LIMITS.valueChars)
  return out
}

/**
 * The context a turn takes: the webview's message names WHICH keys the person sent (the "Sharing"
 * chip), the values are the host's own, taken now (`fresh`: `editorContextOf`, the switches and the
 * deny list applied again). A key the webview sent that the host does not hold is dropped: the
 * webview's word is never taken for a value, nor for what the person allowed.
 */
export const allowedContext = (
  sent: unknown,
  fresh: Record<string, string>,
): Record<string, string> | undefined => {
  if (typeof sent !== 'object' || sent === null || Array.isArray(sent)) return undefined
  const out: Record<string, string> = {}
  for (const k of Object.keys(sent as Record<string, unknown>)) {
    if (Object.hasOwn(CONTEXT_KEYS, k) && Object.hasOwn(fresh, k)) out[k] = fresh[k]!
  }
  return Object.keys(out).length ? out : undefined
}
