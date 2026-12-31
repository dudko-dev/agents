import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  DeviceModels,
  type AgentLabelsOverride,
  type DeviceModelInfo,
  type DeviceModelStatus,
} from '@dudko.dev/agent-web-react'
import { formatBytes } from '../i18n/format.ts'
import { useI18n } from '../i18n/react.tsx'
import type { MessageKey } from '../i18n/en.ts'
import { askToEnd, endWork } from '../state/work.ts'
import {
  askPersistence,
  deleteDeviceModel,
  deviceStates,
  pageCaches,
  type DeviceState,
  type Persistence,
} from '../device-chat/cache.ts'
import {
  AGENT_MIN_WINDOW,
  DOWNLOAD_HOSTS,
  UNKNOWN_MEMORY_MB,
  otherRows,
  shortlistRows,
  type CatalogueRow,
} from '../device-chat/catalogue.ts'
import type { DeviceModelError } from '../device-chat/client.ts'
import { probeGpu, type GpuProbe } from '../device-chat/gpu.ts'
import { CHAT_RUNTIME_BYTES, syncChatRuntimeOffline } from '../device-chat/offline.ts'
import { deviceModelsBuilt } from '../device-models/client.ts'
import { DEVICE_MODEL_IDS, type DeviceModelId } from '../device-models/models.ts'
import { useOnDeviceRows } from './settings/DeviceModel.tsx'

const NO_IDS: readonly DeviceModelId[] = []

/** A MB as WebLLM's memory figures count it (and the app's sizes): 1,048,576 bytes. */
const MIB = 1024 * 1024

/**
 * "Chat on this device" (Settings → Providers, and the start screen): which models of WebLLM's
 * catalogue this device can run - found out from WebGPU BEFORE anything is offered -, the short
 * list (and "Show all"), a consent before a download (its size, where from, that it stays on the
 * device, the model's licence), the download's progress with Stop, whether the browser keeps it
 * (`storage.persist()`, asked after a download), a model's Delete. The engine's worker - and
 * WebLLM's 6 MB - is started only when the person says Download (`device-chat/client.ts`).
 * Drawn by the React package's `<DeviceModels>` (the look Studio and Settings share): this file
 * keeps what is the app's - the WebGPU probe, the catalogue, the download and its guards.
 */

const FIT_TEXT: Record<'f16' | 'memory' | 'unknown-memory', MessageKey> = {
  f16: 'device.noF16',
  memory: 'device.tooBig',
  'unknown-memory': 'device.unknownRow',
}

/** A window as the rows say it: "16k" (thousands of tokens, as WebLLM's builds name them). */
const thousands = (tokens: number): string => `${Math.round(tokens / 1024)}k`

/**
 * Why a row is not offered for chat here, in its words: the fits of the device (`FIT_TEXT`), and
 * the window - the model's own too small for the agent's instructions and tools, or this device's
 * memory holding too small a one for it (`windowFor`).
 */
const fitNoteOf = (row: CatalogueRow, t: ReturnType<typeof useI18n>['t']): string => {
  if (row.fit === 'small-window')
    return t('device.windowTooSmall', {
      window: thousands(row.record.maxWindow),
      need: thousands(AGENT_MIN_WINDOW),
    })
  if (row.fit === 'window-memory')
    return row.window.kind === 'window-memory' && row.window.affordable >= 1024
      ? t('device.windowMemory', {
          window: thousands(row.window.affordable),
          need: thousands(AGENT_MIN_WINDOW),
        })
      : t('device.tooBig')
  return t(FIT_TEXT[row.fit as keyof typeof FIT_TEXT])
}

const FAILURE_TEXT: Record<DeviceModelError['failure'], MessageKey> = {
  network: 'device.failedNetwork',
  gpu: 'device.failedGpu',
  missing: 'device.failed',
  stopped: 'device.stopped',
  other: 'device.failed',
}

type Busy =
  | { kind: 'download'; row: CatalogueRow; progress: number }
  | { kind: 'stopped'; row: CatalogueRow }
  | { kind: 'failed'; row: CatalogueRow; text: MessageKey }
  | { kind: 'ready'; row: CatalogueRow; persistence: Persistence }

const OnDeviceSetup = ({
  connected,
  onReady,
  onRecheck,
  onRemove,
  onDone,
}: {
  /** The provider is connected already (a model was downloaded before). */
  connected: boolean
  /** The first model is on the device: the provider is connected (its listing read). */
  onReady: () => Promise<void>
  /** The models on the device changed: its listing is read again. */
  onRecheck: () => Promise<void>
  /** The last model was deleted: the provider goes. */
  onRemove: () => Promise<void>
  /** Continue to the models (the roles). */
  onDone: () => void
}) => {
  const { t, labels, locale } = useI18n()
  // Every size on this screen and in its consents in ONE unit: the app's (`formatBytes`, a MB of
  // 1,048,576 bytes - as Settings and the models of search and speech say them). WebLLM's memory
  // figures are MB of that size too (`vram_required_MB`, as Studio reads them).
  const size = useCallback((n: number) => formatBytes(locale, n), [locale])
  // The models of search and speech (#178, `device-models/`: their own worker, cache, download
  // and guards - `useOnDeviceRows`) in their own sections of the same list: one place for every
  // model on this device, and the 5 GB total counts them all. Only where the host builds them.
  // A model for the graphics chip only where WebGPU gives an adapter (never shown as offered
  // without one: the notice says what cannot run here).
  const odRows = useOnDeviceRows(deviceModelsBuilt() ? DEVICE_MODEL_IDS : NO_IDS, {
    consentNote: true,
    hideGpuOnly: true,
    namedLicences: true,
  })
  const odIds = useMemo(() => new Set(odRows.models.map((m) => m.id)), [odRows.models])
  const [probe, setProbe] = useState<GpuProbe | undefined>()
  const [states, setStates] = useState<Map<string, DeviceState>>(new Map())
  const [busy, setBusy] = useState<Busy | undefined>()
  const stopped = useRef(false)

  const reread = useCallback(async () => {
    const next = await deviceStates(pageCaches()).catch(() => new Map<string, DeviceState>())
    setStates(next)
    return next
  }, [])
  useEffect(() => {
    void probeGpu(
      typeof navigator === 'undefined' ? undefined : (navigator as Parameters<typeof probeGpu>[0]),
    ).then(setProbe)
    void reread()
  }, [reread])

  // Only after the person's yes: the worker starts, and the gate opens for this model's files.
  const download = async (row: CatalogueRow) => {
    stopped.current = false
    setBusy({ kind: 'download', row, progress: 0 })
    try {
      const { downloadModel } = await import('../device-chat/client.ts')
      // Loaded - and recorded - with the window chosen for this device (`windowFor`).
      await downloadModel(
        row.record.id,
        (progress) => setBusy((b) => (b?.kind === 'download' ? { ...b, progress } : b)),
        row.window.kind === 'ok' ? row.window.window : undefined,
      )
      await reread()
      await (connected ? onRecheck() : onReady())
      // Gigabytes the browser may take back when the device runs short of space: ask it to keep
      // them, and say what it answered.
      const persistence = await askPersistence(
        typeof navigator === 'undefined' ? undefined : navigator.storage,
      )
      setBusy({ kind: 'ready', row, persistence })
    } catch (err) {
      await reread()
      if (stopped.current) setBusy({ kind: 'stopped', row })
      else {
        const failure = (err as Partial<DeviceModelError>)?.failure ?? 'other'
        setBusy({ kind: 'failed', row, text: FAILURE_TEXT[failure] })
      }
    }
  }
  const stop = async () => {
    const { stopWorker, workerCalls } = await import('../device-chat/client.ts')
    // Ending the worker ends an answer it is writing too: asked first, then stopped and saved.
    if (workerCalls() > 0) {
      if (!askToEnd(undefined, t('chats.stops'))) return
      await endWork()
    }
    stopped.current = true
    stopWorker()
  }
  const remove = async (row: CatalogueRow) => {
    // This stops the chat's worker: the answers being written stop first, asked, and are saved.
    if (!askToEnd(undefined, t('chats.stops'))) return
    await endWork(async () => {
      const { stopWorker } = await import('../device-chat/client.ts')
      stopWorker()
      await deleteDeviceModel(pageCaches(), row.record)
      // The last model gone: what the service worker kept of the chat's worker goes too.
      void syncChatRuntimeOffline()
      const next = await reread()
      const left = [...next.values()].some((s) => s === 'downloaded')
      if (connected) await (left ? onRecheck() : onRemove()).catch(() => undefined)
    })
    setBusy(undefined)
  }

  // The catalogue as the component draws it: the short list, and "Show all" for the rest (with a
  // build on the device even when it is not this GPU's). Sizes as the app writes them (`size`).
  const rows = useMemo(
    () =>
      probe?.kind === 'ok'
        ? // The builds on the device: "Show all" keeps one even when it is not this GPU's build.
          [...shortlistRows(probe.gpu), ...otherRows(probe.gpu, new Set(states.keys()))]
        : [],
    [probe, states],
  )
  const short = useMemo(
    () => new Set(probe?.kind === 'ok' ? shortlistRows(probe.gpu).map((r) => r.record.id) : []),
    [probe],
  )
  const byId = useMemo(() => new Map(rows.map((r) => [r.record.id, r])), [rows])
  const models = useMemo<DeviceModelInfo[]>(
    () =>
      rows.map((row) => ({
        id: row.record.id,
        name: row.label,
        bytes: row.record.download,
        // The memory it takes with the window it gets here (its cache grows with the window).
        memoryBytes: (row.window.kind === 'ok' ? row.window.vram : row.record.vram) * MIB,
        notes: [
          ...(row.window.kind === 'ok'
            ? [t('device.window', { window: thousands(row.window.window) })]
            : []),
          t('device.bits', { bits: row.build.bits }),
          ...(row.build.window1k ? [t('device.window1k')] : []),
          ...(row.build.math32 ? [t('device.math32')] : []),
        ],
        licence: {
          ...(row.licence.name ? { name: row.licence.name } : {}),
          url: row.licence.url,
          ...(row.licence.commercial ? { commercial: row.licence.commercial } : {}),
        },
        // Not this device's: the 16-bit build on a GPU without 16-bit numbers cannot run; too
        // large, or memory the browser does not state, is not offered - each said in its words.
        ...(row.fit === 'ok'
          ? {}
          : { fit: row.fit === 'f16' ? 'unsupported' : 'too-big', fitNote: fitNoteOf(row, t) }),
        ...(short.has(row.record.id) ? {} : { more: true }),
        group: 'chat' as const,
        // What leaves the device and what does not, in the chat model's consent.
        consentNote: t('device.consentText', {
          size: size(row.record.download),
          hosts: DOWNLOAD_HOSTS.join(', '),
        }),
      })),
    [rows, short, t, size],
  )
  const allModels = useMemo(() => [...models, ...odRows.models], [models, odRows.models])
  const statuses = useMemo(() => {
    const out: Record<string, DeviceModelStatus> = {}
    for (const row of rows) {
      const id = row.record.id
      const state = states.get(id)
      const mine = busy && busy.row.record.id === id ? busy : undefined
      out[id] =
        mine?.kind === 'download'
          ? { phase: 'downloading', progress: mine.progress }
          : mine?.kind === 'stopped'
            ? { phase: 'stopped' }
            : mine?.kind === 'failed'
              ? { phase: 'failed', error: t(mine.text) }
              : state === 'downloaded'
                ? {
                    phase: 'ready',
                    ...(mine?.kind === 'ready' ? { persistence: mine.persistence } : {}),
                  }
                : state === 'partial'
                  ? { phase: 'partial' }
                  : { phase: 'absent' }
    }
    return { ...out, ...odRows.statuses }
  }, [rows, states, busy, t, odRows.statuses])
  // The app's own words where "Chat on this device" says more than the component's.
  const deviceLabels = useMemo<AgentLabelsOverride>(
    () => ({
      deviceModels: {
        ...labels.deviceModels,
        bytes: size,
        // A chat model reports a share; search's and speech's report bytes (`progressBytes`).
        progress: (percent) => t('device.progress', { percent }),
        progressBytes: (loaded, total) => t('od.downloading', { loaded, total }),
        // Each row says what leaves the device in its own note (`consentNote`).
        consentText: () => '',
        deleteAsk: (model, size) => {
          const od = odRows.models.find((m) => m.name === model)
          return od ? odRows.deleteAsk(od.id, size) : t('device.deleteConfirm', { model })
        },
        cancel: t('common.cancel'),
      },
    }),
    [labels, t, odRows, size],
  )

  return (
    <div className="device" data-testid="device-setup">
      <DeviceModels
        models={allModels}
        statuses={statuses}
        labels={deviceLabels}
        lead={<p>{t('device.lead')}</p>}
        // What the chat models can and cannot do, under their own heading (the lead is the page's).
        renderGroupNote={(group) =>
          group === 'chat' ? <p data-testid="device-chat-note">{t('device.chatNote')}</p> : null
        }
        notice={
          !probe ? (
            <p className="muted small" aria-busy="true">
              {t('device.checking')}
            </p>
          ) : probe.kind !== 'ok' ? (
            <p className="note" data-testid="device-unsupported" data-reason={probe.kind}>
              {t(probe.kind === 'no-webgpu' ? 'device.noWebgpu' : 'device.noAdapter')}
            </p>
          ) : probe.gpu.memoryMB === undefined ? (
            <p className="note" data-testid="device-memory-unknown">
              {t('device.memoryUnknown', { limit: size(UNKNOWN_MEMORY_MB * MIB) })}
            </p>
          ) : undefined
        }
        // The one caller of the download: the consent's confirm button.
        onDownload={(id) => {
          const row = byId.get(id)
          if (row) void download(row)
          else if (odIds.has(id)) odRows.onDownload(id)
        }}
        onStop={(id) => (odIds.has(id) ? odRows.onStop(id) : void stop())}
        // Answered with its promise: no second Delete and no Download meanwhile.
        onDelete={(id) => {
          const row = byId.get(id)
          if (row) return remove(row)
          else if (odIds.has(id)) void odRows.onDelete(id)
        }}
        onConsentOpen={(id) => (odIds.has(id) ? odRows.onConsentOpen() : undefined)}
        canConfirm={(row) => (odIds.has(row.model.id) ? odRows.canConfirm(row) : true)}
        renderConsentExtra={(row) =>
          odIds.has(row.model.id) ? (
            odRows.renderConsentExtra(row)
          ) : (
            <p className="muted small" data-testid="device-consent-runtime">
              {t('device.consentRuntime', { size: size(CHAT_RUNTIME_BYTES) })}
            </p>
          )
        }
        renderRowExtra={(row) =>
          odIds.has(row.model.id) ? (
            odRows.renderRowExtra(row)
          ) : busy?.kind === 'ready' && busy.row.record.id === row.model.id ? (
            <p className="ok" role="status">
              {t('device.ready', { model: row.model.name })}
            </p>
          ) : null
        }
        renderRowActions={(view) =>
          busy?.kind === 'ready' && busy.row.record.id === view.model.id ? (
            <button type="button" className="awr-btn awr-btn--primary" onClick={onDone}>
              {t('device.continue')}
            </button>
          ) : null
        }
      />
    </div>
  )
}

export default OnDeviceSetup
