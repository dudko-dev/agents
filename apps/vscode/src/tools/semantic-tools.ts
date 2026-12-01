// `search_code_semantic`: the code index (`src/index/`) searched by meaning - file:line ranges with
// a snippet. Read-only. When the index cannot answer (off, untrusted, no embeddings model, not
// allowed, still empty, the provider failed) it says why and falls back on the editor's workspace
// symbols and ripgrep (`find_symbol` / `search_text`'s sources), so the model still gets places.
//
// A SECURITY BOUNDARY: every hit goes through the reading guard AGAIN (`resolveWorkspacePath`:
// inside the folder by its real path, the deny list - the session's, with a project's `Read(…)`
// deny rules - on the asked and the real path) before anything of it is shown; a hit that does not
// pass is left out (counted in `hidden`). The snippet is read from the file now, capped, cleaned,
// under the data note. `tests/semantic-tools.test.ts`, each guard with a mutation check.
import { readFile, stat } from 'node:fs/promises'
import { markReadOnly } from '@dudko.dev/agent'
import { tool, type ToolSet } from 'ai'
import { z } from 'zod'
import { looksBinary } from '../index/filter.ts'
import { queryWords, RANK_LIMITS } from '../index/rank.ts'
import type { SearchAnswer } from '../index/manager.ts'
import type { CodeHost } from './code-tools.ts'
import { stripInvisible } from './invisible.ts'
import { createDenyList, displayPath, isInside, resolveWorkspacePath } from './paths.ts'
import { DATA_NOTE, type WorkspaceHost } from './workspace-tools.ts'

export const SEMANTIC_TOOL = 'search_code_semantic'

export const SEMANTIC_LIMITS = {
  snippetLines: 30,
  snippetChars: 2000,
  queryChars: 500,
  /** Fallback: words searched, places each. */
  fallbackWords: 3,
  fallbackPerWord: 10,
} as const

/** What the tool needs of the index (`IndexManager.search`). */
export interface SemanticSearch {
  search(query: string, k: number, signal?: AbortSignal): Promise<SearchAnswer>
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g
const clean = (text: string, max: number): string =>
  stripInvisible(text.replace(CONTROL, '')).slice(0, max)

export const createSemanticTools = (
  host: WorkspaceHost,
  search: SemanticSearch,
  code?: CodeHost,
): ToolSet => {
  const snippetOf = async (real: string, from: number, to: number) => {
    const info = await stat(real)
    if (!info.isFile() || info.size > host.maxReadBytes()) return undefined
    const bytes = await readFile(real)
    if (looksBinary(bytes)) return undefined
    const lines = bytes.toString('utf8').split(/\r?\n/)
    const last = Math.min(to, from + SEMANTIC_LIMITS.snippetLines - 1, lines.length)
    return {
      endLine: last,
      text: clean(lines.slice(from - 1, last).join('\n'), SEMANTIC_LIMITS.snippetChars),
    }
  }

  /** Without the index: workspace symbols for the query's words, then ripgrep for them. */
  const fallback = async (query: string, reason: string, signal?: AbortSignal) => {
    const folders = host.folders()
    const deny = createDenyList(host.denyPatterns())
    const words = queryWords(query)
      .sort((a, b) => b.length - a.length)
      .slice(0, SEMANTIC_LIMITS.fallbackWords)
    const results: Record<string, unknown>[] = []
    const seen = new Set<string>()
    let hidden = 0
    if (code) {
      for (const w of words) {
        let n = 0
        for (const s of await code.workspaceSymbols(w).catch(() => [])) {
          if (n >= SEMANTIC_LIMITS.fallbackPerWord) break
          const folder = folders
            .filter((f) => isInside(f.path, s.location.fsPath))
            .sort((a, b) => b.path.length - a.path.length)[0]
          if (!folder) {
            hidden += 1
            continue
          }
          const rel = s.location.fsPath
            .slice(folder.path.replace(/[/\\]+$/, '').length + 1)
            .replace(/\\/g, '/')
          let display: string
          try {
            display = (await resolveWorkspacePath(folders, displayPath(folders, folder, rel), deny))
              .display
          } catch {
            hidden += 1
            continue
          }
          const key = `${display}:${s.location.line}`
          if (seen.has(key)) continue
          seen.add(key)
          n += 1
          results.push({
            source: 'symbol',
            location: key,
            path: display,
            line: s.location.line,
            symbol: clean(s.name, 200),
            kind: s.kind,
          })
        }
      }
    }
    for (const w of words) {
      for (const folder of folders) {
        const out = await host
          .searchText(folder, {
            query: w,
            isRegex: false,
            caseSensitive: false,
            max: SEMANTIC_LIMITS.fallbackPerWord,
            lineChars: 200,
            ...(signal ? { signal } : {}),
            accept: (rel) => !deny.denies(rel),
          })
          .catch(() => ({ matches: [] as { path: string; line: number; text: string }[] }))
        for (const m of out.matches) {
          const display = displayPath(folders, folder, m.path)
          const key = `${display}:${m.line}`
          if (seen.has(key)) continue
          seen.add(key)
          results.push({
            source: 'text',
            location: key,
            path: display,
            line: m.line,
            text: clean(m.text, 200),
          })
        }
      }
    }
    return {
      fallback: reason,
      note: DATA_NOTE,
      results,
      ...(hidden ? { hidden } : {}),
    }
  }

  return {
    [SEMANTIC_TOOL]: markReadOnly(
      tool({
        description:
          'Search the workspace code BY MEANING (the local code index: embeddings of the code, chunked by symbol) - for "where is X done / handled / configured" when you do not know the names. Returns file:line ranges with a snippet, best first. For a known name prefer find_symbol; for exact text, search_text. ' +
          DATA_NOTE,
        inputSchema: z.object({
          query: z.string().min(1).describe('What the code does, in words (or names)'),
          k: z
            .number()
            .int()
            .min(1)
            .max(RANK_LIMITS.kMax)
            .optional()
            .describe('How many (default 10)'),
        }),
        execute: async ({ query, k }, { abortSignal }) => {
          try {
            const q = query.trim().slice(0, SEMANTIC_LIMITS.queryChars)
            if (!q) return { error: 'the query is empty' }
            const answer = await search.search(q, k ?? RANK_LIMITS.kDefault, abortSignal)
            if ('unavailable' in answer) return await fallback(q, answer.unavailable, abortSignal)
            const folders = host.folders()
            const deny = createDenyList(host.denyPatterns())
            const results: Record<string, unknown>[] = []
            let hidden = 0
            for (const h of answer.hits) {
              let real: string
              let display: string
              try {
                const r = await resolveWorkspacePath(folders, h.path, deny)
                real = r.real
                display = r.display
              } catch {
                hidden += 1
                continue
              }
              const snippet = await snippetOf(real, h.startLine, h.endLine).catch(() => undefined)
              if (!snippet) {
                hidden += 1
                continue
              }
              results.push({
                location: `${display}:${h.startLine}-${snippet.endLine}`,
                path: display,
                startLine: h.startLine,
                endLine: snippet.endLine,
                ...(h.symbol ? { symbol: clean(h.symbol, 200) } : {}),
                ...(h.kind ? { kind: h.kind } : {}),
                score: Math.round(h.score * 1000) / 1000,
                snippet: snippet.text,
              })
            }
            if (results.length === 0 && answer.hits.length === 0) {
              return await fallback(q, 'the code index has nothing for this query yet', abortSignal)
            }
            return {
              note: DATA_NOTE,
              results,
              ...(answer.partial ? { partial: 'the index is still being built' } : {}),
              ...(hidden ? { hidden } : {}),
            }
          } catch (err) {
            return {
              error: `failed: ${err instanceof Error ? err.message : String(err)}`.slice(0, 500),
            }
          }
        },
      }),
    ),
  }
}
