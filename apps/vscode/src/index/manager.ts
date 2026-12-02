// The code index's life: whether it may exist (the setting `dudkoAgent.codeIndex.enabled`, OFF by
// default; a trusted workspace; a provider with embeddings and its key; the person's consent,
// asked once per embedding model), building it, keeping it up to date, clearing it, and answering
// the search tool. No `vscode` here (`vscode-index.ts` gives the settings, the prompt, the
// watchers and the status bar) - `tests/index-manager.test.ts`.
//
// A SECURITY BOUNDARY (consent): nothing of the code is sent anywhere before the person said yes
// to THIS embedder (`consent.granted(spec.id)`); off, untrusted, declined or without a key, no
// index is built and the search tool falls back on the editor's symbols and ripgrep. For the model
// ON THIS DEVICE (`device`) the same yes is what allows its download: the consent the download
// needs (`device/download.ts`: the model and its exact size) is made here, after `granted`, and
// nowhere else. A download runs ONLY right after that yes was given (in the same pass) or from
// "Rebuild Code Index" (`rebuild()`) - never on a refresh (the chat opened, a setting changed, a new
// window) - with its progress and a Stop; stopped, it stays stopped until the person rebuilds.
// Before a start the files' sizes are checked (cheap); before a download, and in the worker as it
// loads them, their SHA-256 too.
import { SettingsError, type AgentSettings, type ProviderId } from '../providers.ts'
import { createCodeIndex, type CodeIndex, type Embedder, type IndexSource } from './code-index.ts'
import {
  INDEX_FILE_KB,
  NoEmbeddingsError,
  createEmbedder,
  isDeviceSpec,
  describeSpec,
  embeddingSpecOf,
  keyOptionalFor,
  type EmbeddingSpec,
  type IndexSettings,
} from './embedder.ts'
import { modelBytes, modelMegabytes } from './device/catalog.ts'
import type { DeviceModelHost } from './device/runtime.ts'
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
  /**
   * Ask the person (a modal); a yes is remembered for this embedder. `device`: the model on this
   * computer - the modal names what is downloaded, its size and from where, and that the code
   * stays here.
   */
  ask(who: string, id: string, device?: { model: string; size: string }): Promise<boolean>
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
  /** The model on this device (`device/runtime.ts`); without it `device` is unavailable. */
  device?: DeviceModelHost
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
  /** Delete the model on this device (its download stopped, its worker ended). */
  removeDeviceModel(): Promise<void>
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
  /** The device's embedder, kept while its id is the one in use (its worker stays warm). */
  let deviceEmbedder: (Embedder & { dispose(): void }) | undefined
  const dropDevice = () => {
    deviceEmbedder?.dispose()
    deviceEmbedder = undefined
  }
  let building: AbortController | undefined
  /** A running download of the model on this device: stopped by clear, remove and dispose. */
  let downloading: AbortController | undefined
  /** The download in flight, for a pass that may not start one but may wait for it. */
  let downloadRun: Promise<boolean> | undefined
  const stopDownload = () => {
    downloading?.abort()
    downloading = undefined
  }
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
    download: boolean,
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
    if (isDeviceSpec(spec)) return onDevice(spec, ask, download)
    dropDevice()
    const key = (await o.key(spec.provider as ProviderId))?.trim() || undefined
    if (!key && !keyOptionalFor(spec.provider as ProviderId)) {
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

  /**
   * The model on this device: consent, then its files. `download`: the person asked for it now
   * (`rebuild()`); a yes given in this pass counts too. Otherwise missing files are only reported.
   */
  const onDevice = async (
    spec: EmbeddingSpec,
    ask: boolean,
    download: boolean,
  ): Promise<{ embedder: Embedder } | { state: IndexState; message: string }> => {
    const device = o.device
    if (!device) {
      return {
        state: 'unavailable',
        message: `The model on this device cannot run here. Until then, ${FALLBACK}.`,
      }
    }
    const size = modelMegabytes(device.model)
    let mayDownload = download
    if (!o.consent.granted(spec.id)) {
      const yes = ask
        ? await o.consent.ask(describeSpec(spec), spec.id, { model: device.model.label, size })
        : false
      if (!yes) {
        return {
          state: 'declined',
          message: `Indexing on this device was not allowed (it downloads ${device.model.label}, ${size}, from huggingface.co): run "Agent: Rebuild Code Index" to be asked again. Until then, ${FALLBACK}.`,
        }
      }
      // A fresh yes, in this pass: the person just agreed to the download.
      mayDownload = true
    }
    // Sizes only on a refresh; a download is checked by hash, and the worker hashes what it loads.
    // A download already under way (the person's yes or Rebuild, in a pass a refresh replaced):
    // this pass waits for it and checks again, rather than say the model is not downloaded and
    // leave the files it brings unused.
    if (!mayDownload && downloadRun) await downloadRun.catch(() => false)
    if (!(await device.verify({ full: mayDownload }))) {
      if (!mayDownload) {
        return {
          state: 'unavailable',
          message: `The model on this device is not downloaded: run "Agent: Rebuild Code Index" to download it (${size}). Until then, ${FALLBACK}.`,
        }
      }
      stopDownload()
      const ctl = new AbortController()
      downloading = ctl
      // The consent the download checks - made only here, after the person's yes.
      let done: boolean
      const pending = device.download(
        { model: device.model.id, bytes: modelBytes(device.model) },
        ctl.signal,
      )
      downloadRun = pending
      try {
        done = await pending
      } catch (err) {
        return {
          state: 'error',
          message:
            `The model's download failed (${err instanceof Error ? err.message : String(err)}): ${FALLBACK}.`.slice(
              0,
              500,
            ),
        }
      } finally {
        if (downloading === ctl) downloading = undefined
        if (downloadRun === pending) downloadRun = undefined
      }
      if (!done || ctl.signal.aborted || !(await device.verify({ full: true }))) {
        return {
          state: 'unavailable',
          message: `The model's download was stopped: run "Agent: Rebuild Code Index" to download it. Until then, ${FALLBACK}.`,
        }
      }
    }
    if (deviceEmbedder?.id !== spec.id) {
      dropDevice()
      deviceEmbedder = device.embedder(spec.id)
    }
    return { embedder: deviceEmbedder }
  }

  const run = async (opts: { ask: boolean; fresh: boolean; download: boolean }): Promise<void> => {
    const mine = ++generation
    stop()
    const r = await resolve(opts.ask, opts.download)
    if (mine !== generation) return
    if (!('embedder' in r)) {
      current = undefined
      dropDevice()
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
    refresh: (opts) => run({ ask: opts?.ask === true, fresh: false, download: false }),
    rebuild: () => run({ ask: true, fresh: true, download: true }),
    clear: async () => {
      generation += 1
      stop()
      stopDownload()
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
    removeDeviceModel: async () => {
      stopDownload()
      const onDevice = deviceEmbedder !== undefined
      dropDevice()
      await o.device?.remove()
      if (onDevice) {
        generation += 1
        stop()
        current = undefined
        setStatus({
          state: 'unavailable',
          message: `The model on this device was removed: run "Agent: Rebuild Code Index" to download it again. Until then, ${FALLBACK}.`,
        })
      }
    },
    dispose: () => {
      generation += 1
      stop()
      stopDownload()
      dropDevice()
    },
  }
}
