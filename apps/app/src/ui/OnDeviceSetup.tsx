import { useCallback, useEffect, useRef, useState } from 'react'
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
import { Dialog } from './Dialog.tsx'

/**
 * "Chat on this device" (Settings → Providers, and the start screen): which models of WebLLM's
 * catalogue this device can run - found out from WebGPU BEFORE anything is offered -, the short
 * list (and "Show all"), a consent before a download (its size, where from, that it stays on the
 * device, the model's licence), the download's progress with Stop, whether the browser keeps it
 * (`storage.persist()`, asked after a download), a model's Delete. The engine's worker - and
 * WebLLM's 6 MB - is started only when the person says Download (`device-chat/client.ts`).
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

/** A licence that forbids or limits commercial use, said in its row AND in its consent. */
const COMMERCIAL_TEXT: Record<'no' | 'limited', MessageKey> = {
  no: 'device.nonCommercial',
  limited: 'device.commercialLimited',
}

const PERSISTENCE_TEXT: Partial<Record<Persistence, MessageKey>> = {
  kept: 'device.kept',
  'may-evict': 'device.mayEvict',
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
  const { t } = useI18n()
  const [probe, setProbe] = useState<GpuProbe | undefined>()
  const [states, setStates] = useState<Map<string, DeviceState>>(new Map())
  const [all, setAll] = useState(false)
  const [asking, setAsking] = useState<CatalogueRow | undefined>()
  const [busy, setBusy] = useState<Busy | undefined>()
  const stopped = useRef(false)
  // The builds on the device: "Show all" keeps one of them even when it is not this GPU's build.
  const kept = new Set(states.keys())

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
    setAsking(undefined)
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
    if (!window.confirm(t('device.deleteConfirm', { model: row.label }))) return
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

  const downloading = busy?.kind === 'download'
  const rowItem = (row: CatalogueRow) => {
    const state = states.get(row.record.id)
    const mine = busy && busy.row.record.id === row.record.id ? busy : undefined
    return (
      <li key={row.record.id} className="card prow" data-device-model={row.record.id}>
        <div className="prow__head">
          <span className="prow__name">{row.label}</span>
          {state === 'downloaded' && <span className="badge">{t('device.downloaded')}</span>}
          {state === 'partial' && <span className="badge">{t('device.partial')}</span>}
        </div>
        <p className="muted small" data-testid="device-build">
          {[
            t('device.bits', { bits: row.build.bits }),
            ...(row.build.window1k ? [t('device.window1k')] : []),
            ...(row.build.math32 ? [t('device.math32')] : []),
          ].join(' · ')}
        </p>
        <p className="muted small">
          {t('device.size', {
            size: sizeText(row.record.download),
            memory: memoryText(row.record.vram),
          })}
        </p>
        <p className="muted small" data-testid="device-licence-row">
          {t('device.licenceLabel')}{' '}
          <a href={row.licence.url} target="_blank" rel="noopener noreferrer">
            {row.licence.name ?? t('device.licenceOnCard')}
          </a>
        </p>
        {row.licence.commercial && (
          <p
            className="note"
            data-testid="device-commercial"
            data-commercial={row.licence.commercial}
          >
            {t(COMMERCIAL_TEXT[row.licence.commercial])}
          </p>
        )}
        {row.fit !== 'ok' && <p className="note">{t(FIT_TEXT[row.fit])}</p>}
        {mine?.kind === 'download' && (
          <div className="device__progress" role="status">
            <progress max={1} value={mine.progress} aria-label={row.label} />
            <span className="muted small">
              {t('device.progress', { percent: Math.floor(mine.progress * 100) })}
            </span>
          </div>
        )}
        {mine?.kind === 'stopped' && (
          <p className="note" role="status">
            {t('device.stopped')}
          </p>
        )}
        {mine?.kind === 'failed' && (
          <p className="error" role="alert">
            {t(mine.text)}
          </p>
        )}
        {mine?.kind === 'ready' && (
          <p className="ok" role="status">
            {t('device.ready', { model: row.label })}
          </p>
        )}
        {mine?.kind === 'ready' && PERSISTENCE_TEXT[mine.persistence] && (
          <p className="muted small" data-testid="device-persistence" data-state={mine.persistence}>
            {t(PERSISTENCE_TEXT[mine.persistence]!)}
          </p>
        )}
        <div className="prow__actions">
          {mine?.kind === 'download' ? (
            <button type="button" className="btn btn--small" onClick={() => void stop()}>
              {t('device.stop')}
            </button>
          ) : (
            <>
              {state !== 'downloaded' && row.fit === 'ok' && (
                <button
                  type="button"
                  className="btn btn--small"
                  disabled={downloading}
                  onClick={() => setAsking(row)}
                >
                  {t(state === 'partial' ? 'device.resume' : 'device.download')}
                </button>
              )}
              {state && (
                <button
                  type="button"
                  className="btn btn--small btn--danger"
                  disabled={downloading}
                  onClick={() => void remove(row)}
                >
                  {t('device.delete')}
                </button>
              )}
              {mine?.kind === 'ready' && (
                <button type="button" className="btn btn--small btn--primary" onClick={onDone}>
                  {t('device.continue')}
                </button>
              )}
            </>
          )}
        </div>
      </li>
    )
  }

  const asked = asking
  return (
    <section className="device" aria-labelledby="local-title" data-testid="device-setup">
      <h2 id="local-title" className="section-title">
        {t('prov.webllmName')}
      </h2>
      <p className="muted">{t('device.lead')}</p>
      {!probe ? (
        <p className="muted small" aria-busy="true">
          {t('device.checking')}
        </p>
      ) : probe.kind !== 'ok' ? (
        <p className="note" data-testid="device-unsupported" data-reason={probe.kind}>
          {t(probe.kind === 'no-webgpu' ? 'device.noWebgpu' : 'device.noAdapter')}
        </p>
      ) : (
        <>
          {probe.gpu.memoryMB === undefined && (
            <p className="note" data-testid="device-memory-unknown">
              {t('device.memoryUnknown', { limit: memoryText(UNKNOWN_MEMORY_MB) })}
            </p>
          )}
          <ul className="providers device__list" role="list" data-testid="device-shortlist">
            {shortlistRows(probe.gpu).map(rowItem)}
          </ul>
          {all ? (
            <ul className="providers device__list" role="list" data-testid="device-all">
              {otherRows(probe.gpu, kept).map(rowItem)}
            </ul>
          ) : (
            <button type="button" className="btn btn--small" onClick={() => setAll(true)}>
              {t('device.showAll')}
            </button>
          )}
        </>
      )}
      {asked && (
        <Dialog
          title={t('device.consentTitle', { model: asked.label })}
          onClose={() => setAsking(undefined)}
          testId="device-consent"
        >
          <p>
            {t('device.consentText', {
              size: sizeText(asked.record.download),
              hosts: DOWNLOAD_HOSTS.join(', '),
            })}
          </p>
          <p className="muted small" data-testid="device-consent-runtime">
            {t('device.consentRuntime', { size: sizeText(CHAT_RUNTIME_BYTES) })}
          </p>
          <p className="muted small" data-testid="device-licence">
            {t('device.consentLicence')}{' '}
            <a href={asked.licence.url} target="_blank" rel="noopener noreferrer">
              {asked.licence.name ?? t('device.licenceOnCard')}
            </a>
          </p>
          {asked.licence.commercial && (
            <p
              className="note"
              data-testid="device-consent-commercial"
              data-commercial={asked.licence.commercial}
            >
              {t(COMMERCIAL_TEXT[asked.licence.commercial])}
            </p>
          )}
          <div className="prow__actions">
            <button type="button" className="btn btn--small" onClick={() => setAsking(undefined)}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="btn btn--small btn--primary"
              data-testid="device-consent-ok"
              onClick={() => void download(asked)}
            >
              {t('device.consentOk', { size: sizeText(asked.record.download) })}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  )
}

export default OnDeviceSetup
