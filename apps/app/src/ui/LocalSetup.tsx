import { useCallback, useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n/react.tsx'
import type { MessageKey } from '../i18n/en.ts'
import { deleteLocalModel, localStates, pageCaches, type LocalState } from '../local/cache.ts'
import {
  DOWNLOAD_HOSTS,
  licenceOf,
  memoryText,
  otherRows,
  shortlistRows,
  sizeText,
  type CatalogueRow,
} from '../local/catalogue.ts'
import type { LocalModelError } from '../local/client.ts'
import { probeGpu, type GpuProbe } from '../local/gpu.ts'
import { Dialog } from './Dialog.tsx'

/**
 * "On this device" (Settings → Providers, and the start screen): which models of WebLLM's
 * catalogue this device can run - found out from WebGPU BEFORE anything is offered -, the short
 * list (and "Show all"), a consent before a download (its size, where from, that it stays on the
 * device, the model's licence), the download's progress with Stop, a model's Delete. The engine's
 * worker - and WebLLM's 6 MB - is started only when the person says Download (`local/client.ts`).
 */

const FIT_TEXT: Record<'f16' | 'memory', MessageKey> = {
  f16: 'local.noF16',
  memory: 'local.tooBig',
}

const FAILURE_TEXT: Record<LocalModelError['failure'], MessageKey> = {
  network: 'local.failedNetwork',
  gpu: 'local.failedGpu',
  missing: 'local.failed',
  other: 'local.failed',
}

type Busy =
  | { kind: 'download'; row: CatalogueRow; progress: number }
  | { kind: 'stopped'; row: CatalogueRow }
  | { kind: 'failed'; row: CatalogueRow; text: MessageKey }
  | { kind: 'ready'; row: CatalogueRow }

const LocalSetup = ({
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
  const [states, setStates] = useState<Map<string, LocalState>>(new Map())
  const [all, setAll] = useState(false)
  const [asking, setAsking] = useState<CatalogueRow | undefined>()
  const [busy, setBusy] = useState<Busy | undefined>()
  const stopped = useRef(false)

  const reread = useCallback(async () => {
    const next = await localStates(pageCaches()).catch(() => new Map<string, LocalState>())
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
      const { downloadModel } = await import('../local/client.ts')
      await downloadModel(row.record.id, (progress) =>
        setBusy((b) => (b?.kind === 'download' ? { ...b, progress } : b)),
      )
      await reread()
      await (connected ? onRecheck() : onReady())
      setBusy({ kind: 'ready', row })
    } catch (err) {
      await reread()
      if (stopped.current) setBusy({ kind: 'stopped', row })
      else {
        const failure = (err as Partial<LocalModelError>)?.failure ?? 'other'
        setBusy({ kind: 'failed', row, text: FAILURE_TEXT[failure] })
      }
    }
  }
  const stop = async () => {
    stopped.current = true
    const { stopWorker } = await import('../local/client.ts')
    stopWorker()
  }
  const remove = async (row: CatalogueRow) => {
    if (!window.confirm(t('local.deleteConfirm', { model: row.label }))) return
    const { stopWorker } = await import('../local/client.ts')
    stopWorker()
    await deleteLocalModel(pageCaches(), row.record)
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
      <li key={row.record.id} className="card prow" data-local-model={row.record.id}>
        <div className="prow__head">
          <span className="prow__name">{row.label}</span>
          {state === 'downloaded' && <span className="badge">{t('local.downloaded')}</span>}
          {state === 'partial' && <span className="badge">{t('local.partial')}</span>}
        </div>
        <p className="muted small">
          {t('local.size', {
            size: sizeText(row.record.download),
            memory: memoryText(row.record.vram),
          })}
        </p>
        {row.fit !== 'ok' && <p className="note">{t(FIT_TEXT[row.fit])}</p>}
        {mine?.kind === 'download' && (
          <div className="local__progress" role="status">
            <progress max={1} value={mine.progress} aria-label={row.label} />
            <span className="muted small">
              {t('local.progress', { percent: Math.floor(mine.progress * 100) })}
            </span>
          </div>
        )}
        {mine?.kind === 'stopped' && (
          <p className="note" role="status">
            {t('local.stopped')}
          </p>
        )}
        {mine?.kind === 'failed' && (
          <p className="error" role="alert">
            {t(mine.text)}
          </p>
        )}
        {mine?.kind === 'ready' && (
          <p className="ok" role="status">
            {t('local.ready', { model: row.label })}
          </p>
        )}
        <div className="prow__actions">
          {mine?.kind === 'download' ? (
            <button type="button" className="btn btn--small" onClick={() => void stop()}>
              {t('local.stop')}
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
                  {t(state === 'partial' ? 'local.resume' : 'local.download')}
                </button>
              )}
              {state && (
                <button
                  type="button"
                  className="btn btn--small btn--danger"
                  disabled={downloading}
                  onClick={() => void remove(row)}
                >
                  {t('local.delete')}
                </button>
              )}
              {mine?.kind === 'ready' && (
                <button type="button" className="btn btn--small btn--primary" onClick={onDone}>
                  {t('local.continue')}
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
    <section className="local" aria-labelledby="local-title" data-testid="local-setup">
      <h2 id="local-title" className="section-title">
        {t('prov.webllmName')}
      </h2>
      <p className="muted">{t('local.lead')}</p>
      <p className="muted small">{t('prov.webllm')}</p>
      {!probe ? (
        <p className="muted small" aria-busy="true">
          {t('local.checking')}
        </p>
      ) : probe.kind !== 'ok' ? (
        <p className="note" data-testid="local-unsupported" data-reason={probe.kind}>
          {t(probe.kind === 'no-webgpu' ? 'local.noWebgpu' : 'local.noAdapter')}
        </p>
      ) : (
        <>
          <ul className="providers local__list" role="list" data-testid="local-shortlist">
            {shortlistRows(probe.gpu).map(rowItem)}
          </ul>
          {all ? (
            <ul className="providers local__list" role="list" data-testid="local-all">
              {otherRows(probe.gpu).map(rowItem)}
            </ul>
          ) : (
            <button type="button" className="btn btn--small" onClick={() => setAll(true)}>
              {t('local.showAll')}
            </button>
          )}
        </>
      )}
      {asked && (
        <Dialog
          title={t('local.consentTitle', { model: asked.label })}
          onClose={() => setAsking(undefined)}
          testId="local-consent"
        >
          <p>
            {t('local.consentText', {
              size: sizeText(asked.record.download),
              hosts: DOWNLOAD_HOSTS.join(', '),
            })}
          </p>
          <p className="muted small">
            {t('local.consentLicence')}{' '}
            <a href={licenceOf(asked.record).url} target="_blank" rel="noopener noreferrer">
              {licenceOf(asked.record).name}
            </a>
          </p>
          <div className="prow__actions">
            <button type="button" className="btn btn--small" onClick={() => setAsking(undefined)}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="btn btn--small btn--primary"
              data-testid="local-consent-ok"
              onClick={() => void download(asked)}
            >
              {t('local.consentOk', { size: sizeText(asked.record.download) })}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  )
}

export default LocalSetup
