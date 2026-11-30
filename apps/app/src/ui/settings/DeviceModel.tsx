import { useState } from 'react'
import { formatBytes } from '../../i18n/format.ts'
import { useI18n } from '../../i18n/react.tsx'
import {
  deleteDeviceModel,
  downloadDeviceModel,
  stopDeviceDownload,
  useDeviceModel,
} from '../../ondevice/client.ts'
import {
  DEVICE_MODELS,
  RUNTIME_BYTES,
  browserAbility,
  deviceFit,
  modelBytes,
  type DeviceModelId,
} from '../../ondevice/models.ts'

/**
 * One on-device model in Settings (Memory's Search by meaning, Voice's speech to text): nothing is
 * downloaded until the person asked for it AND confirmed what they were shown - the size, that it
 * comes from Hugging Face, that it is kept on this device, the licence, and on a device it may not
 * fit, that (before the download, never after). Then the progress with Stop; then "on this device"
 * and "Delete the downloaded model". The confirm button is the ONE caller of
 * `downloadDeviceModel`, with the size it showed (the worker refuses any other - `download.ts`).
 */
export const DeviceModel = ({ id }: { id: DeviceModelId }) => {
  const { t, locale } = useI18n()
  const status = useDeviceModel(id)
  const [asking, setAsking] = useState(false)
  const model = DEVICE_MODELS[id]
  const bytes = modelBytes(id)
  const size = formatBytes(locale, bytes)
  const fit = deviceFit(id, browserAbility())
  const state = status.state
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
          </p>
          <div className="prow__actions">
            <button
              type="button"
              className="btn"
              data-testid="device-delete"
              onClick={() => void deleteDeviceModel(id)}
            >
              {t('od.delete')}
            </button>
          </div>
        </>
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
                {model.repo}
              </a>
            </p>
            {fit === 'heavy' && (
              <p className="note" data-testid="device-heavy">
                {t('od.heavy')}
              </p>
            )}
            <div className="prow__actions">
              <button
                type="button"
                className="btn btn--primary"
                data-testid="device-confirm"
                onClick={() => {
                  setAsking(false)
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
