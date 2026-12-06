import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  DeviceModels,
  type AgentLabelsOverride,
  type DeviceModelInfo,
  type DeviceModelStatus,
} from '@dudko.dev/agent-web-react'
import { useI18n } from '../i18n/react.tsx'
import type { MessageKey } from '../i18n/en.ts'
import {
  askPersistence,
  deleteDeviceModel,
  deviceStates,
  pageCaches,
  type DeviceState,
  type Persistence,
} from '../device-chat/cache.ts'
import {
  DOWNLOAD_HOSTS,
  UNKNOWN_MEMORY_MB,
  memoryText,
  otherRows,
  shortlistRows,
  sizeText,
  type CatalogueRow,
} from '../device-chat/catalogue.ts'
import type { DeviceModelError } from '../device-chat/client.ts'
import { probeGpu, type GpuProbe } from '../device-chat/gpu.ts'
import { CHAT_RUNTIME_BYTES, syncChatRuntimeOffline } from '../device-chat/offline.ts'
import { useDeviceModel } from '../device-models/client.ts'
import { modelBytes, type DeviceModelId } from '../device-models/models.ts'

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
  const { t, labels } = useI18n()
  // The models of search and speech on this device (another feature, its own cache) count
  // towards the total too.
  const others: [DeviceModelId, { state: string }][] = [
    ['multilingual-e5-small', useDeviceModel('multilingual-e5-small')],
    ['whisper-base', useDeviceModel('whisper-base')],
    ['whisper-small', useDeviceModel('whisper-small')],
  ]
  const otherDeviceBytes = others.reduce(
    (sum, [id, status]) => (status.state === 'ready' ? sum + modelBytes(id) : sum),
    0,
  )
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
      await downloadModel(row.record.id, (progress) =>
        setBusy((b) => (b?.kind === 'download' ? { ...b, progress } : b)),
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
    stopped.current = true
    const { stopWorker } = await import('../device-chat/client.ts')
    stopWorker()
  }
  const remove = async (row: CatalogueRow) => {
    const { stopWorker } = await import('../device-chat/client.ts')
    stopWorker()
    await deleteDeviceModel(pageCaches(), row.record)
    // The last model gone: what the service worker kept of the chat's worker goes too.
    void syncChatRuntimeOffline()
    const next = await reread()
    const left = [...next.values()].some((s) => s === 'downloaded')
    if (connected) await (left ? onRecheck() : onRemove()).catch(() => undefined)
    setBusy(undefined)
  }

  // The catalogue as the component draws it: the short list, and "Show all" for the rest (with a
  // build on the device even when it is not this GPU's). Sizes as the app writes them (`sizeText`).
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
        memoryBytes: row.record.vram * 1e6,
        notes: [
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
          : { fit: row.fit === 'f16' ? 'unsupported' : 'too-big', fitNote: t(FIT_TEXT[row.fit]) }),
        ...(short.has(row.record.id) ? {} : { more: true }),
      })),
    [rows, short, t],
  )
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
    return out
  }, [rows, states, busy, t])
  // The app's own words where "Chat on this device" says more than the component's.
  const deviceLabels = useMemo<AgentLabelsOverride>(
    () => ({
      deviceModels: {
        ...labels.deviceModels,
        title: t('prov.webllmName'),
        bytes: sizeText,
        progress: (percent) => t('device.progress', { percent }),
        stopped: t('device.stopped'),
        failed: t('device.failed'),
        ready: (model) => t('device.ready', { model }),
        consentText: (size) => t('device.consentText', { size, hosts: DOWNLOAD_HOSTS.join(', ') }),
        deleteAsk: (model) => t('device.deleteConfirm', { model }),
        cancel: t('common.cancel'),
      },
    }),
    [labels, t],
  )

  return (
    <div className="device" data-testid="device-setup">
      <DeviceModels
        models={models}
        statuses={statuses}
        labels={deviceLabels}
        // 5 GB as this screen writes sizes (by thousands, `sizeText`).
        limitBytes={5e9}
        extraBytes={otherDeviceBytes}
        lead={<p>{t('device.lead')}</p>}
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
              {t('device.memoryUnknown', { limit: memoryText(UNKNOWN_MEMORY_MB) })}
            </p>
          ) : undefined
        }
        // The one caller of the download: the consent's confirm button.
        onDownload={(id) => {
          const row = byId.get(id)
          if (row) void download(row)
        }}
        onStop={() => void stop()}
        onDelete={(id) => {
          const row = byId.get(id)
          if (row) void remove(row)
        }}
        renderConsentExtra={() => (
          <p className="muted small" data-testid="device-consent-runtime">
            {t('device.consentRuntime', { size: sizeText(CHAT_RUNTIME_BYTES) })}
          </p>
        )}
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
