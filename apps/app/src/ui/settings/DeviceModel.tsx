import { useEffect, useState } from 'react'
import { formatBytes } from '../../i18n/format.ts'
import { useI18n } from '../../i18n/react.tsx'
import {
  askToKeepStorage,
  deleteDeviceModel,
  downloadDeviceModel,
  roomFor,
  stopDeviceDownload,
  storageKept,
  storageRoom,
  useDeviceModel,
  useRuntimeOffline,
  type StorageRoom,
} from '../../device-models/client.ts'
import {
  DEVICE_MODELS,
  RUNTIME_BYTES,
  browserAbility,
  deviceFit,
  modelBytes,
  type DeviceModelId,
} from '../../device-models/models.ts'
import { Dialog } from '../Dialog.tsx'

/** The repository a licence link names (`https://huggingface.co/intfloat/multilingual-e5-small`). */
const licenceSource = (url: string): string => {
  try {
    return new URL(url).pathname.replace(/^\/+|\/+$/g, '')
  } catch {
    return url
  }
}

/**
 * One on-device model in Settings (Memory's Search by meaning, Voice's speech to text): nothing is
 * downloaded until the person asked for it AND confirmed what they were shown - the size, that it
 * comes from Hugging Face, that it is kept on this device, what stays there and what goes to the
 * chat's model, the licence, on a device it may not fit, that, and whether the browser has room
 * for it (before the download, never after). Then the progress with Stop; then "on this device",
 * offline once the runtime is kept too, and "Delete the downloaded model" - asked first, since it
 * turns its feature off. The confirm button is the ONE caller of `downloadDeviceModel`, with the
 * size it showed (the worker refuses any other - `download.ts`).
 */
export const DeviceModel = ({ id }: { id: DeviceModelId }) => {
  const { t, locale } = useI18n()
  const status = useDeviceModel(id)
  const offline = useRuntimeOffline()
  const [asking, setAsking] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [room, setRoom] = useState<StorageRoom | undefined>()
  const [kept, setKept] = useState<boolean | undefined>()
  const model = DEVICE_MODELS[id]
  const bytes = modelBytes(id)
  const size = formatBytes(locale, bytes)
  const fit = deviceFit(id, browserAbility())
  const state = status.state
  // The room the browser states, read when the consent opens.
  useEffect(() => {
    if (!asking) return
    let live = true
    void storageRoom().then((r) => live && setRoom(r))
    return () => {
      live = false
    }
  }, [asking])
  useEffect(() => {
    if (state !== 'ready') return
    let live = true
    void storageKept().then((k) => live && setKept(k))
    return () => {
      live = false
    }
  }, [state])
  const enough = room === undefined || roomFor(room, bytes)
  return (
    <div className="device-model" data-testid={`device-model-${id}`} data-state={state}>
      {fit === 'unsupported' && <p className="note">{t('od.unsupported')}</p>}
      {fit === 'too-big' && state !== 'ready' && (
        <p className="note" data-testid="device-too-big">
          {t('od.tooBig')}
        </p>
      )}
      {state === 'downloading' && (
        <div className="device-model__progress">
          <progress
            max={status.total || bytes}
            value={status.loaded}
            aria-label={t('od.downloading', {
              loaded: formatBytes(locale, status.loaded),
              total: formatBytes(locale, status.total || bytes),
            })}
          />
          <p className="small" data-testid="device-progress">
            {t('od.downloading', {
              loaded: formatBytes(locale, status.loaded),
              total: formatBytes(locale, status.total || bytes),
            })}
          </p>
          <div className="prow__actions">
            <button
              type="button"
              className="btn"
              data-testid="device-stop"
              onClick={() => stopDeviceDownload(id)}
            >
              {t('od.stop')}
            </button>
          </div>
        </div>
      )}
      {state === 'ready' && (
        <>
          <p className="small" data-testid="device-ready">
            {t('od.ready', { size })}
            {offline && (
              <>
                {' '}
                <span data-testid="device-offline">{t('od.offline')}</span>
              </>
            )}
          </p>
          {kept === false && (
            <p className="muted small" data-testid="device-may-evict">
              {t('od.mayEvict')}
            </p>
          )}
          <div className="prow__actions">
            <button
              type="button"
              className="btn"
              data-testid="device-delete"
              onClick={() => setDeleting(true)}
            >
              {t('od.delete')}
            </button>
          </div>
        </>
      )}
      {deleting && (
        <Dialog
          title={t('od.delete')}
          onClose={() => setDeleting(false)}
          busy={busy}
          testId="device-delete-dialog"
        >
          <p>
            {t(model.kind === 'embeddings' ? 'od.deleteAskSearch' : 'od.deleteAskVoice', {
              model: model.label,
              size,
            })}
          </p>
          <div className="prow__actions dialog__actions">
            <button
              type="button"
              className="btn btn--danger"
              data-testid="device-delete-confirm"
              disabled={busy}
              onClick={() => {
                setBusy(true)
                void deleteDeviceModel(id).finally(() => {
                  setBusy(false)
                  setDeleting(false)
                })
              }}
            >
              {t('od.delete')}
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => setDeleting(false)}
            >
              {t('common.cancel')}
            </button>
          </div>
        </Dialog>
      )}
      {state === 'stopped' && !asking && (
        <p className="note" data-testid="device-stopped">
          {t('od.stopped')}
        </p>
      )}
      {state === 'failed' && !asking && (
        <p className="note" data-testid="device-failed">
          {t('od.failed')}
        </p>
      )}
      {(state === 'missing' || state === 'stopped' || state === 'failed') &&
        fit !== 'unsupported' &&
        fit !== 'too-big' &&
        (asking ? (
          <div className="device-model__consent" data-testid="device-consent">
            <p className="small">
              <strong>{t('od.consentAsk', { model: model.label })}</strong>
            </p>
            <p className="small" data-testid="device-consent-what">
              {t('od.consentWhat', { size, runtime: formatBytes(locale, RUNTIME_BYTES) })}
            </p>
            <p className="muted small">
              {t('od.license', { license: model.license })}{' '}
              <a href={model.licenseUrl} target="_blank" rel="noreferrer noopener">
                {licenceSource(model.licenseUrl)}
              </a>
            </p>
            {fit === 'heavy' && (
              <p className="note" data-testid="device-heavy">
                {t('od.heavy')}
              </p>
            )}
            {!enough && room?.free !== undefined && (
              <p className="note" data-testid="device-no-space">
                {t('od.noSpace', { size, free: formatBytes(locale, room.free) })}
              </p>
            )}
            <div className="prow__actions">
              <button
                type="button"
                className="btn btn--primary"
                data-testid="device-confirm"
                disabled={!enough}
                onClick={() => {
                  setAsking(false)
                  askToKeepStorage()
                  void downloadDeviceModel({ model: id, bytes })
                }}
              >
                {t('od.download', { size })}
              </button>
              <button type="button" className="btn" onClick={() => setAsking(false)}>
                {t('common.cancel')}
              </button>
            </div>
          </div>
        ) : (
          <div className="prow__actions">
            <button
              type="button"
              className="btn"
              data-testid="device-start"
              onClick={() => setAsking(true)}
            >
              {t('od.start', { size })}
            </button>
          </div>
        ))}
    </div>
  )
}
