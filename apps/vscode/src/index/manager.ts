// The code index's life: whether it may exist (the setting `dudkoAgent.codeIndex.enabled`, OFF by
// default; a trusted workspace; a provider with embeddings and its key; the person's consent,
// asked once per embedding model), building it, keeping it up to date, clearing it, and answering
// the search tool. No `vscode` here (`vscode-index.ts` gives the settings, the prompt, the
// watchers and the status bar) - `tests/index-manager.test.ts`.
//
// A SECURITY BOUNDARY (consent): nothing of the code is sent anywhere before the person said yes
// to THIS embedder (`consent.granted(spec.id)`); off, untrusted, declined or without a key, no
// index is built and the search tool falls back on the editor's symbols and ripgrep.
import { SettingsError, type AgentSettings, type ProviderId } from '../providers.ts'
import { createCodeIndex, type CodeIndex, type Embedder, type IndexSource } from './code-index.ts'
import {
  INDEX_FILE_KB,
  NoEmbeddingsError,
  createEmbedder,
  describeSpec,
  embeddingSpecOf,
  keyOptionalFor,
  type EmbeddingSpec,
  type IndexSettings,
} from './embedder.ts'
import type { Hit } from './rank.ts'
import { indexDirOf } from './store.ts'

export type IndexState =
  'off' | 'untrusted' | 'unavailable' | 'declined' | 'building' | 'ready' | 'error'

export interface IndexStatus {
  state: IndexState
  /** Words for the person (the status bar's tooltip) and the model (a fallback's reason). */
  message: string
  files: number
  chunks: number
  done?: number
  total?: number
  capped?: boolean
}

export interface IndexConsent {
  granted(id: string): boolean
  /** Ask the person (a modal); a yes is remembered for this embedder. */
  ask(who: string, id: string): Promise<boolean>
}

export interface IndexManagerOptions {
  settings(): IndexSettings
  agentSettings(): AgentSettings
  trusted(): boolean
  key(provider: ProviderId): Promise<string | undefined>
  source: IndexSource
  /** The extension's global storage folder for indexes. */
  storageRoot: string
  consent: IndexConsent
  /** Tests: the embedder (no provider, no key, consent taken as given). */
  override?: () => Embedder | undefined
  embedderFor?: (spec: EmbeddingSpec, key: string | undefined) => Embedder
  onStatus?: (s: IndexStatus) => void
}

export type SearchAnswer = { hits: Hit[]; partial?: boolean } | { unavailable: string }

export interface IndexManager {
  status(): IndexStatus
  /** Look at the settings again: build, keep, or drop. `ask`: the consent may be asked now. */
  refresh(opts?: { ask?: boolean }): Promise<void>
  /** Forget and build again (asks the consent when it is missing). */
  rebuild(): Promise<void>
  /** Forget the index and delete its saved copy. */
  clear(): Promise<void>
  /** Files changed on disk (absolute paths). */
  update(change: { changed?: string[]; deleted?: string[] }): void
  search(query: string, k: number, signal?: AbortSignal): Promise<SearchAnswer>
  dispose(): void
}

const FALLBACK = 'search_code_semantic falls back on find_symbol and search_text'

export const createIndexManager = (o: IndexManagerOptions): IndexManager => {
  let status: IndexStatus = {
    state: 'off',
    message: `The code index is off (dudkoAgent.codeIndex.enabled): ${FALLBACK}.`,
    files: 0,
    chunks: 0,
  }
  let current: { index: CodeIndex; key: string } | undefined
  let building: AbortController | undefined
  let generation = 0

  const setStatus = (s: Partial<IndexStatus> & Pick<IndexStatus, 'state' | 'message'>) => {
    const stats = current?.index.stats() ?? { files: 0, chunks: 0 }
    status = { ...stats, ...s }
    o.onStatus?.(status)
  }
  const stop = () => {
    building?.abort()
    building = undefined
  }

  /** What may run now: an embedder, or the reason none may. */
  const resolve = async (
    ask: boolean,
  ): Promise<{ embedder: Embedder } | { state: IndexState; message: string }> => {
    const s = o.settings()
    if (!s.enabled) {
      return {
        state: 'off',
        message: `The code index is off (dudkoAgent.codeIndex.enabled): ${FALLBACK}.`,
      }
    }
    if (!o.trusted()) {
      return {
        state: 'untrusted',
        message: `The code index is built only in a trusted workspace: ${FALLBACK}.`,
      }
    }
    const override = o.override?.()
    if (override) return { embedder: override }
    let spec: EmbeddingSpec
    try {
      spec = embeddingSpecOf(o.agentSettings(), s)
    } catch (err) {
      if (err instanceof NoEmbeddingsError || err instanceof SettingsError) {
        return {
          state: 'unavailable',
          message:
            err instanceof NoEmbeddingsError
              ? err.message
              : `${err.message}. Until then, ${FALLBACK}.`,
        }
      }
      throw err
    }
    const key = (await o.key(spec.provider))?.trim() || undefined
    if (!key && !keyOptionalFor(spec.provider)) {
      return {
        state: 'unavailable',
        message: `No API key for the embeddings provider: run "Agent: Set API Key…". Until then, ${FALLBACK}.`,
      }
    }
    if (!o.consent.granted(spec.id)) {
      const yes = ask ? await o.consent.ask(describeSpec(spec), spec.id) : false
      if (!yes) {
        return {
          state: 'declined',
          message: `Indexing was not allowed (code would go to ${describeSpec(spec)}): run "Agent: Rebuild Code Index" to be asked again. Until then, ${FALLBACK}.`,
        }
      }
    }
    return { embedder: (o.embedderFor ?? createEmbedder)(spec, key) }
  }

  const run = async (opts: { ask: boolean; fresh: boolean }): Promise<void> => {
    const mine = ++generation
    stop()
    const r = await resolve(opts.ask)
    if (mine !== generation) return
    if (!('embedder' in r)) {
      current = undefined
      setStatus({ state: r.state, message: r.message })
      return
    }
    const folders = o.source.folders()
    if (folders.length === 0) {
      current = undefined
      setStatus({ state: 'unavailable', message: `No folder is open: ${FALLBACK}.` })
      return
    }
    const dir = indexDirOf(o.storageRoot, folders)
    const key = `${r.embedder.id}\n${dir}`
    if (!current || current.key !== key) {
      const kb = Math.min(
        Math.max(Number(o.settings().maxFileKb) || INDEX_FILE_KB.default, INDEX_FILE_KB.min),
        INDEX_FILE_KB.max,
      )
      current = {
        key,
        index: createCodeIndex({
          source: o.source,
          embedder: r.embedder,
          dir,
          maxFileBytes: kb * 1024,
          onProgress: (p) => {
            if (mine !== generation || p.phase === 'ready') return
            setStatus({
              state: 'building',
              message:
                p.phase === 'scanning'
                  ? 'Listing the files to index…'
                  : `Indexing: ${p.done} of ${p.total} files`,
              done: p.done,
              total: p.total,
              ...(p.capped ? { capped: true } : {}),
            })
          },
        }),
      }
      if (!opts.fresh) await current.index.load()
    }
    const index = current.index
    if (opts.fresh) await index.clear()
    const ctrl = new AbortController()
    building = ctrl
    setStatus({ state: 'building', message: 'Indexing…' })
    try {
      const p = await index.build(ctrl.signal)
      if (mine !== generation) return
      setStatus({
        state: 'ready',
        message: `The code index: ${p.files} files, ${p.chunks} chunks${p.capped ? ' (capped: the rest is not indexed)' : ''}.`,
        ...(p.capped ? { capped: true } : {}),
      })
    } catch (err) {
      if (mine !== generation || ctrl.signal.aborted) return
      setStatus({
        state: 'error',
        message: `Indexing stopped: ${err instanceof Error ? err.message : String(err)}`.slice(
          0,
          500,
        ),
      })
    } finally {
      if (building === ctrl) building = undefined
    }
  }

  return {
    status: () => status,
    refresh: (opts) => run({ ask: opts?.ask === true, fresh: false }),
    rebuild: () => run({ ask: true, fresh: true }),
    clear: async () => {
      generation += 1
      stop()
      const was = current
      current = undefined
      await was?.index.clear()
      if (o.settings().enabled) {
        setStatus({
          state: 'declined',
          message: `The code index was cleared: run "Agent: Rebuild Code Index" to build it again. Until then, ${FALLBACK}.`,
        })
      } else {
        setStatus({
          state: 'off',
          message: `The code index is off (dudkoAgent.codeIndex.enabled): ${FALLBACK}.`,
        })
      }
    },
    update: (change) => {
      if (!current || (status.state !== 'ready' && status.state !== 'building')) return
      const index = current.index
      const mine = generation
      void index
        .update(change)
        .then(() => {
          if (mine === generation && status.state === 'ready') {
            setStatus({
              state: 'ready',
              message: `The code index: ${index.stats().files} files, ${index.stats().chunks} chunks.`,
              ...(status.capped ? { capped: true } : {}),
            })
          }
        })
        .catch(() => {})
    },
    search: async (query, k, signal) => {
      if (!current || (status.state !== 'ready' && status.state !== 'building')) {
        return { unavailable: status.message }
      }
      try {
        const hits = await current.index.query(query, k, signal)
        return { hits, ...(status.state === 'building' ? { partial: true } : {}) }
      } catch (err) {
        return {
          unavailable:
            `The embeddings provider failed (${err instanceof Error ? err.message : String(err)}): ${FALLBACK}.`.slice(
              0,
              500,
            ),
        }
      }
    },
    dispose: () => {
      generation += 1
      stop()
    },
  }
}
