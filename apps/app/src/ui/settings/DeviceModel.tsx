import { useEffect, useMemo, useState } from 'react'
import {
  DeviceModels,
  type AgentLabelsOverride,
  type DeviceModelInfo,
  type DeviceModelStatus,
} from '@dudko.dev/agent-web-react'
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

/** The repository a licence link names (`https://huggingface.co/intfloat/multilingual-e5-small`). */
const licenceSource = (url: string): string => {
  try {
    return new URL(url).pathname.replace(/^\/+|\/+$/g, '')
  } catch {
    return url
  }
}

/** The page's state of the model → the component's phase (`unknown` stays unknown: never missing). */
const PHASE = {
  unknown: 'unknown',
  missing: 'absent',
  downloading: 'downloading',
  ready: 'ready',
  stopped: 'stopped',
  failed: 'failed',
} as const

/**
 * One on-device model in Settings (Memory's Search by meaning, Voice's speech to text): nothing is
 * downloaded until the person asked for it AND confirmed what they were shown - the size, that it
 * comes from Hugging Face, that it is kept on this device, what stays there and what goes to the
 * chat's model, the licence, on a device it may not fit, that, and whether the browser has room
 * for it (before the download, never after). Then the progress with Stop; then "on this device",
 * offline once the runtime is kept too, and "Delete the downloaded model" - asked first, since it
 * turns its feature off. Drawn by the React package's `<DeviceModels>` (the look the chat's models
 * and Studio share); its consent's confirm button is the ONE caller of `downloadDeviceModel`, with
 * the size it showed (the worker refuses any other - `download.ts`).
 */
export const DeviceModel = ({ id }: { id: DeviceModelId }) => {
  const { t, locale, labels } = useI18n()
  const status = useDeviceModel(id)
  const offline = useRuntimeOffline()
  const [room, setRoom] = useState<StorageRoom | undefined>()
  const [kept, setKept] = useState<boolean | undefined>()
  const model = DEVICE_MODELS[id]
  const bytes = modelBytes(id)
  const size = formatBytes(locale, bytes)
  // Not offered where it cannot run or does not fit; heavy: offered, said.
  const fit = deviceFit(id, browserAbility())
  const state = status.state
  useEffect(() => {
    if (state !== 'ready') return
    let live = true
    void storageKept().then((k) => live && setKept(k))
    return () => {
      live = false
    }
  }, [state])
  const enough = room === undefined || roomFor(room, bytes)

  const models = useMemo<DeviceModelInfo[]>(
    () => [
      {
        id,
        name: model.label,
        bytes,
        licence: { url: model.licenseUrl, linkText: licenceSource(model.licenseUrl) },
        ...(fit === 'unsupported'
          ? { fit: 'unsupported', fitNote: t('od.unsupported') }
          : fit === 'too-big'
            ? { fit: 'too-big', fitNote: t('od.tooBig') }
            : fit === 'heavy'
              ? { fit: 'heavy', fitNote: t('od.heavy') }
              : {}),
      },
    ],
    [id, model, bytes, fit, t],
  )
  const statuses = useMemo<Record<string, DeviceModelStatus>>(
    () => ({
      [id]: {
        phase: PHASE[state],
        ...(state === 'downloading' ? { loaded: status.loaded, total: status.total || bytes } : {}),
        ...(state === 'ready' && kept !== undefined
          ? { persistence: kept ? 'kept' : 'may-evict' }
          : {}),
      },
    }),
    [id, state, status.loaded, status.total, bytes, kept],
  )
  // The words of Settings' on-device models (`od.*`), over the component's.
  const deviceLabels = useMemo<AgentLabelsOverride>(
    () => ({
      deviceModels: {
        ...labels.deviceModels,
        bytes: (n) => formatBytes(locale, n),
        size: (s) => t('od.download', { size: s }),
        download: t('od.start', { size }),
        stop: t('od.stop'),
        delete: t('od.delete'),
        cancel: t('common.cancel'),
        progressBytes: (loaded, total) => t('od.downloading', { loaded, total }),
        stopped: t('od.stopped'),
        failed: t('od.failed'),
        ready: (_model, s) => t('od.ready', { size: s }),
        mayEvict: t('od.mayEvict'),
        consentTitle: (m) => t('od.consentAsk', { model: m }),
        consentText: (s) =>
          t('od.consentWhat', { size: s, runtime: formatBytes(locale, RUNTIME_BYTES) }),
        consentLicence: t('od.license', { license: model.license }),
        licence: t('od.license', { license: model.license }),
        consentOk: (s) => t('od.download', { size: s }),
        deleteAsk: (m, s) =>
          t(model.kind === 'embeddings' ? 'od.deleteAskSearch' : 'od.deleteAskVoice', {
            model: m,
            size: s,
          }),
      },
    }),
    [labels, locale, t, size, model],
  )

  return (
    <div className="device-model" data-testid={`device-model-card-${id}`} data-state={state}>
      <DeviceModels
        models={models}
        statuses={statuses}
        labels={deviceLabels}
        showTitle={false}
        showTotals={false}
        showSize={false}
        showFit={state !== 'ready'}
        // "Kept until you delete it" goes without saying here; only a browser that did not
        // promise is said.
        showPersistence={kept === false}
        // The room the browser states, read when the consent opens.
        onConsentOpen={() => void storageRoom().then(setRoom)}
        canConfirm={() => enough}
        renderConsentExtra={() =>
          !enough && room?.free !== undefined ? (
            <p className="note" data-testid="device-no-space">
              {t('od.noSpace', { size, free: formatBytes(locale, room.free) })}
            </p>
          ) : null
        }
        renderRowExtra={(row) =>
          row.onDevice && offline ? (
            <p className="small" data-testid="device-offline">
              {t('od.offline')}
            </p>
          ) : null
        }
        onDownload={() => {
          askToKeepStorage()
          void downloadDeviceModel({ model: id, bytes })
        }}
        onStop={() => stopDeviceDownload(id)}
        onDelete={() => deleteDeviceModel(id)}
      />
    </div>
  )
}
