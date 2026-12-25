// What the editor knows of the code, as read-only tools: `get_problems` (the Problems panel),
// `find_symbol`, `find_references`, `go_to_definition`, `find_implementations`,
// `document_symbols` (a file's outline), `call_hierarchy` (who calls / what is called - the
// language servers' providers, through VS Code's `vscode.execute*Provider` commands), and
// `add_review_comment` (a finding shown as a comment at a line of the editor - it changes no
// file). No `vscode` here: a `CodeHost` gives what the editor says (`vscode-host.ts`; a double in
// the tests). Every place a provider names goes through the reading guard (`paths.ts`: inside a
// workspace folder - links resolved - and never the deny list) or is left out; results are bounded
// and carry the data note.
import { markReadOnly } from '@dudko.dev/agent'
import { tool, type ToolSet } from 'ai'
import { z } from 'zod'
import { readFile, stat } from 'node:fs/promises'
import {
  PathRefusedError,
  createDenyList,
  displayPath,
  isInside,
  resolveWorkspacePath,
  type ResolvedPath,
} from './paths.ts'
import { stripInvisible } from './invisible.ts'
import { DATA_NOTE, type WorkspaceHost } from './workspace-tools.ts'
import type { OutlineSymbol } from '../index/chunk.ts'

export const CODE_LIMITS = {
  problemsDefault: 100,
  problemsMax: 500,
  symbolsDefault: 50,
  symbolsMax: 200,
  /** Symbols of one file's outline, calls of a hierarchy. */
  outlineMax: 300,
  callsMax: 100,
  callLinesMax: 10,
  locationsMax: 100,
  /** Characters of a message, of a line of code shown with a place. */
  messageChars: 500,
  lineChars: 200,
  /** Review comments shown at once, and characters of one. */
  comments: 100,
  commentChars: 2000,
} as const

export type Severity = 'error' | 'warning' | 'info' | 'hint'

export interface EditorProblem {
  /** The file's path as the editor has it (absolute). */
  fsPath: string
  line: number
  column: number
  severity: Severity
  message: string
  source?: string
}
export interface EditorLocation {
  fsPath: string
  line: number
  column: number
}
export interface EditorSymbol {
  name: string
  kind: string
  container?: string
  location: EditorLocation
}

/** What the tools need of the editor (1-based lines and columns). */
export interface CodeHost {
  problems(): EditorProblem[]
  workspaceSymbols(query: string): Promise<EditorSymbol[]>
  references(fsPath: string, line: number, column: number): Promise<EditorLocation[]>
  definitions(fsPath: string, line: number, column: number): Promise<EditorLocation[]>
  implementations?(fsPath: string, line: number, column: number): Promise<EditorLocation[]>
  /** A file's outline (its real path), nested. */
  documentSymbols?(fsPath: string): Promise<OutlineSymbol[]>
  /**
   * The calls into (`incoming`) or out of (`outgoing`) the symbol at a place; `undefined` when no
   * language server offers a call hierarchy there.
   */
  callHierarchy?(
    fsPath: string,
    line: number,
    column: number,
    direction: 'incoming' | 'outgoing',
  ): Promise<CallSite[] | undefined>
}

/** One caller (incoming) or callee (outgoing): the symbol, where it is, the lines of the calls. */
export interface CallSite {
  name: string
  kind: string
  location: EditorLocation
  /** Lines of the calls: in the caller's file (incoming), in the asked file (outgoing). */
  callLines: number[]
}

export type ReviewSeverity = 'issue' | 'suggestion' | 'question' | 'nit'
export interface ReviewComment {
  realPath: string
  display: string
  line: number
  severity: ReviewSeverity
  message: string
}
/** Findings shown in the editor (VS Code's comments). */
export interface ReviewHost {
  add(comment: ReviewComment): Promise<void>
}

// Controls (newlines and tabs kept) and invisible characters out of what a provider or a model says.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g
const clean = (text: string, max: number): string =>
  stripInvisible(text.replace(CONTROL, '')).slice(0, max)

const failure = (err: unknown): { error: string } => ({
  error:
    err instanceof PathRefusedError
      ? err.message
      : `failed: ${err instanceof Error ? err.message : String(err)}`.slice(0, 500),
})

export const createCodeTools = (
  host: WorkspaceHost,
  code: CodeHost,
  review?: ReviewHost,
  /** The review under way (a turn): the cap on its comments counts within it. */
  reviewing: () => object | undefined = () => undefined,
): ToolSet => {
  /** An editor's absolute path → the guarded path, or undefined (outside, denied, gone). */
  const guarded = async (fsPath: string): Promise<ResolvedPath | undefined> => {
    const folders = host.folders()
    const folder = folders
      .filter((f) => isInside(f.path, fsPath))
      .sort((a, b) => b.path.length - a.path.length)[0]
    if (!folder) return undefined
    const rel = fsPath.slice(folder.path.replace(/[/\\]+$/, '').length + 1).replace(/\\/g, '/')
    if (!rel) return undefined
    try {
      return await resolveWorkspacePath(
        folders,
        displayPath(folders, folder, rel),
        createDenyList(host.denyPatterns()),
      )
    } catch {
      return undefined
    }
  }
  /** The lines one answer quotes: a file is read once for it, and again for the next one. */
  const lineReader = () => {
    const cache = new Map<string, string[] | undefined>()
    return async (real: string, line: number): Promise<string | undefined> => {
      if (!cache.has(real)) {
        try {
          const s = await stat(real)
          cache.set(
            real,
            s.size <= host.maxReadBytes()
              ? (await readFile(real, 'utf8')).split(/\r?\n/)
              : undefined,
          )
        } catch {
          cache.set(real, undefined)
        }
      }
      const text = cache.get(real)?.[line - 1]
      return text === undefined ? undefined : clean(text.trim(), CODE_LIMITS.lineChars)
    }
  }
  const places = async (locations: EditorLocation[]) => {
    const out: { path: string; line: number; column: number; text?: string }[] = []
    let hidden = 0
    // Several providers (a language's own and an extension's) may name the same place.
    const seen = new Set<string>()
    let dupes = 0
    const lineOf = lineReader()
    for (const loc of locations) {
      if (out.length >= CODE_LIMITS.locationsMax) break
      const g = await guarded(loc.fsPath)
      if (!g) {
        hidden += 1
        continue
      }
      const key = `${g.display}:${loc.line}:${loc.column}`
      if (seen.has(key)) {
        dupes += 1
        continue
      }
      seen.add(key)
      const text = await lineOf(g.real, loc.line)
      out.push({
        path: g.display,
        line: loc.line,
        column: loc.column,
        ...(text ? { text } : {}),
      })
    }
    return {
      note: DATA_NOTE,
      locations: out,
      ...(locations.length > out.length + hidden + dupes ? { truncated: true } : {}),
      ...(hidden ? { hidden } : {}),
    }
  }
  /** A model's place: a file, a line, and the symbol on it (or a column). */
  const position = async (input: {
    path: string
    line: number
    symbol?: string | undefined
    column?: number | undefined
  }) => {
    const r = await resolveWorkspacePath(
      host.folders(),
      input.path,
      createDenyList(host.denyPatterns()),
    )
    const text = (await lineOfRaw(r.real, input.line, host.maxReadBytes())) ?? ''
    let column = input.column ?? 0
    if (input.symbol) {
      const at = new RegExp(
        `(?<![\\w$])${input.symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$])`,
      ).exec(text)
      if (!at) throw new PathRefusedError(`"${input.symbol}" is not on line ${input.line}`)
      column = at.index + 1
    }
    if (!column) column = Math.max(1, text.search(/\S/) + 1)
    return { r, column }
  }
  const placeInput = z.object({
    path: z.string().describe('Workspace-relative file'),
    line: z.number().int().min(1),
    symbol: z.string().min(1).max(200).optional().describe('The name on that line'),
    column: z.number().int().min(1).optional(),
  })

  const tools: ToolSet = {
    get_problems: markReadOnly(
      tool({
        description:
          "The problems VS Code's Problems panel shows (errors and warnings of the language servers and linters), for the workspace or one file. Read-only.",
        inputSchema: z.object({
          path: z.string().optional().describe('A workspace-relative file or folder'),
          severity: z.enum(['error', 'warning', 'all']).optional().describe('Default: all'),
          max: z.number().int().min(1).max(CODE_LIMITS.problemsMax).optional(),
        }),
        execute: async ({ path: only, severity, max }) => {
          try {
            let prefix: string | undefined
            if (only !== undefined && only.trim() && only.trim() !== '.') {
              const r = await resolveWorkspacePath(
                host.folders(),
                only,
                createDenyList(host.denyPatterns()),
                { allowFolderRoot: true },
              )
              prefix = r.display
            }
            const limit = max ?? CODE_LIMITS.problemsDefault
            const rank: Record<Severity, number> = { error: 0, warning: 1, info: 2, hint: 3 }
            const all = code
              .problems()
              .filter((p) =>
                severity === 'error'
                  ? p.severity === 'error'
                  : severity === 'warning'
                    ? p.severity === 'error' || p.severity === 'warning'
                    : true,
              )
              .sort((a, b) => rank[a.severity] - rank[b.severity])
            const out: Record<string, unknown>[] = []
            let hidden = 0
            let more = false
            for (const p of all) {
              const g = await guarded(p.fsPath)
              if (!g) {
                hidden += 1
                continue
              }
              if (prefix && g.display !== prefix && !g.display.startsWith(`${prefix}/`)) continue
              if (out.length >= limit) {
                more = true
                break
              }
              out.push({
                path: g.display,
                line: p.line,
                column: p.column,
                severity: p.severity,
                message: clean(p.message, CODE_LIMITS.messageChars),
                ...(p.source ? { source: clean(p.source, 50) } : {}),
              })
            }
            return {
              note: DATA_NOTE,
              problems: out,
              ...(more ? { truncated: true } : {}),
              ...(hidden ? { hidden } : {}),
            }
          } catch (err) {
            return failure(err)
          }
        },
      }),
    ),
    find_symbol: markReadOnly(
      tool({
        description:
          "Find classes, functions, variables… by name across the workspace (the language servers' workspace symbols). Read-only.",
        inputSchema: z.object({
          query: z.string().min(1).max(200),
          max: z.number().int().min(1).max(CODE_LIMITS.symbolsMax).optional(),
        }),
        execute: async ({ query, max }) => {
          try {
            const limit = max ?? CODE_LIMITS.symbolsDefault
            const found = await code.workspaceSymbols(query)
            const out: Record<string, unknown>[] = []
            let hidden = 0
            const seen = new Set<string>()
            let dupes = 0
            for (const s of found) {
              if (out.length >= limit) break
              const g = await guarded(s.location.fsPath)
              if (!g) {
                hidden += 1
                continue
              }
              const key = `${s.name}\0${g.display}:${s.location.line}`
              if (seen.has(key)) {
                dupes += 1
                continue
              }
              seen.add(key)
              out.push({
                name: clean(s.name, 200),
                kind: s.kind,
                ...(s.container ? { container: clean(s.container, 200) } : {}),
                path: g.display,
                line: s.location.line,
              })
            }
            return {
              note: DATA_NOTE,
              symbols: out,
              ...(found.length > out.length + hidden + dupes ? { truncated: true } : {}),
              ...(hidden ? { hidden } : {}),
            }
          } catch (err) {
            return failure(err)
          }
        },
      }),
    ),
    find_references: markReadOnly(
      tool({
        description:
          'Every place that uses the symbol at a file and line (name it with `symbol`), by the language server. Read-only.',
        inputSchema: placeInput,
        execute: async (input) => {
          try {
            const { r, column } = await position(input)
            return await places(await code.references(r.real, input.line, column))
          } catch (err) {
            return failure(err)
          }
        },
      }),
    ),
    go_to_definition: markReadOnly(
      tool({
        description:
          'Where the symbol at a file and line (name it with `symbol`) is defined, by the language server. Read-only.',
        inputSchema: placeInput,
        execute: async (input) => {
          try {
            const { r, column } = await position(input)
            return await places(await code.definitions(r.real, input.line, column))
          } catch (err) {
            return failure(err)
          }
        },
      }),
    ),
  }
  if (code.implementations) {
    const implementations = code.implementations.bind(code)
    tools.find_implementations = markReadOnly(
      tool({
        description:
          'Where the interface, abstract class or method at a file and line (name it with `symbol`) is implemented, by the language server. Read-only.',
        inputSchema: placeInput,
        execute: async (input) => {
          try {
            const { r, column } = await position(input)
            return await places(await implementations(r.real, input.line, column))
          } catch (err) {
            return failure(err)
          }
        },
      }),
    )
  }
  if (code.documentSymbols) {
    const documentSymbols = code.documentSymbols.bind(code)
    tools.document_symbols = markReadOnly(
      tool({
        description:
          'The outline of one file: its classes, functions, methods, fields… with their lines, nested (`depth`), by the language server. Read it before reading a long file. Read-only.',
        inputSchema: z.object({ path: z.string().describe('Workspace-relative file') }),
        execute: async ({ path: p }) => {
          try {
            const r = await resolveWorkspacePath(
              host.folders(),
              p,
              createDenyList(host.denyPatterns()),
            )
            const out: Record<string, unknown>[] = []
            let more = false
            const walk = (list: readonly OutlineSymbol[], depth: number, container?: string) => {
              for (const s of [...list].sort((a, b) => a.startLine - b.startLine)) {
                if (out.length >= CODE_LIMITS.outlineMax) {
                  more = true
                  return
                }
                const name = clean(s.name, 200)
                out.push({
                  name,
                  kind: s.kind,
                  line: s.startLine,
                  endLine: s.endLine,
                  depth,
                  ...(container ? { container } : {}),
                })
                if (s.children?.length) walk(s.children, depth + 1, name)
              }
            }
            walk(await documentSymbols(r.real), 0)
            return {
              path: r.display,
              note: DATA_NOTE,
              symbols: out,
              ...(more ? { truncated: true } : {}),
            }
          } catch (err) {
            return failure(err)
          }
        },
      }),
    )
  }
  if (code.callHierarchy) {
    const callHierarchy = code.callHierarchy.bind(code)
    tools.call_hierarchy = markReadOnly(
      tool({
        description:
          "Who calls the function or method at a file and line (`incoming`, the default) or what it calls (`outgoing`), by the language server's call hierarchy. Name it with `symbol`. Read-only.",
        inputSchema: placeInput.extend({
          direction: z.enum(['incoming', 'outgoing']).optional(),
        }),
        execute: async (input) => {
          try {
            const { r, column } = await position(input)
            const direction = input.direction ?? 'incoming'
            const found = await callHierarchy(r.real, input.line, column, direction)
            if (!found) {
              return {
                error:
                  'no call hierarchy here (the language server offers none for this place): use find_references',
              }
            }
            const out: Record<string, unknown>[] = []
            let hidden = 0
            let more = false
            const lineOf = lineReader()
            for (const c of found) {
              if (out.length >= CODE_LIMITS.callsMax) {
                more = true
                break
              }
              const g = await guarded(c.location.fsPath)
              if (!g) {
                hidden += 1
                continue
              }
              const text = await lineOf(g.real, c.location.line)
              out.push({
                name: clean(c.name, 200),
                kind: c.kind,
                path: g.display,
                line: c.location.line,
                ...(text ? { text } : {}),
                // Incoming: the lines in the caller's file; outgoing: in the asked file.
                callLines: c.callLines.slice(0, CODE_LIMITS.callLinesMax),
              })
            }
            return {
              direction,
              of: `${r.display}:${input.line}`,
              note: DATA_NOTE,
              calls: out,
              ...(more ? { truncated: true } : {}),
              ...(hidden ? { hidden } : {}),
            }
          } catch (err) {
            return failure(err)
          }
        },
      }),
    )
  }
  if (review) {
    const shownIn = new WeakMap<object, number>()
    const always = {}
    const counted = (of: object, by: number) => shownIn.set(of, (shownIn.get(of) ?? 0) + by)
    tools.add_review_comment = markReadOnly(
      tool({
        description:
          "Show one review finding as a comment at a line in the editor (VS Code's comments). It changes no file. One finding a call: what is wrong and why, and what to do.",
        inputSchema: z.object({
          path: z.string(),
          line: z.number().int().min(1),
          severity: z.enum(['issue', 'suggestion', 'question', 'nit']),
          message: z.string().min(1),
        }),
        execute: async ({ path: p, line, severity, message }) => {
          const of = reviewing() ?? always
          if ((shownIn.get(of) ?? 0) >= CODE_LIMITS.comments) {
            return failure(
              new PathRefusedError(`at most ${CODE_LIMITS.comments} comments are shown`),
            )
          }
          // Counted at once: the calls of one step run side by side.
          counted(of, 1)
          try {
            const r = await resolveWorkspacePath(
              host.folders(),
              p,
              createDenyList(host.denyPatterns()),
            )
            const text = clean(message.trim(), CODE_LIMITS.commentChars)
            if (!text) throw new PathRefusedError('the comment is empty')
            await review.add({
              realPath: r.real,
              display: r.display,
              line,
              severity,
              message: text,
            })
            return { commented: `${r.display}:${line}` }
          } catch (err) {
            counted(of, -1)
            return failure(err)
          }
        },
      }),
    )
  }
  return tools
}

const lineOfRaw = async (real: string, line: number, max: number): Promise<string | undefined> => {
  const s = await stat(real)
  if (s.size > max) return undefined
  return (await readFile(real, 'utf8')).split(/\r?\n/)[line - 1]
}

export const CODE_READ_TOOLS = [
  'get_problems',
  'find_symbol',
  'find_references',
  'go_to_definition',
  'find_implementations',
  'document_symbols',
  'call_hierarchy',
] as const
