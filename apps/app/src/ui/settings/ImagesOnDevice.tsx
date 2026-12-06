import { formatBytes } from '../../i18n/format.ts'
import { useI18n } from '../../i18n/react.tsx'
import { useDeviceModel, useWebgpu } from '../../device-models/client.ts'
import { DEVICE_IMAGE_MODEL, DEVICE_MODELS, modelBytes } from '../../device-models/models.ts'
import { DeviceModel } from './DeviceModel.tsx'

/**
 * Settings → Images, the model of pictures on this device (`device-models/`, Janus-Pro on the
 * graphics chip): only where WebGPU gives an adapter (never offered without one - the CPU would
 * take hours a picture). What it does and what stays here, then its card - the consent with the
 * size and the licence, the download, Delete (asked). "On this device" in the select above is
 * offered once it is downloaded. Chosen and gone: said here, and no picture is made - no provider
 * takes over.
 */
const ImagesOnDevice = ({
  chosen,
  inUse,
}: {
  /** The person chose the device. */
  chosen: boolean
  /** It makes the pictures now. */
  inUse: boolean
}) => {
  const { t, locale } = useI18n()
  const webgpu = useWebgpu()
  const state = useDeviceModel(DEVICE_IMAGE_MODEL).state
  if (webgpu !== true) return null
  const model = DEVICE_MODELS[DEVICE_IMAGE_MODEL].label
  const size = formatBytes(locale, modelBytes(DEVICE_IMAGE_MODEL))
  return (
    <div className="fields" data-testid="image-device">
      <h3 className="field__label">{t('od.title')}</h3>
      {inUse ? (
        <p className="muted small" data-testid="image-device-note">
          {t('img.deviceNote', { model })}
        </p>
      ) : chosen && state !== 'ready' && state !== 'unknown' && state !== 'downloading' ? (
        <p className="note" data-testid="image-device-absent">
          {t('img.deviceAbsent', { model })}
        </p>
      ) : state !== 'ready' ? (
        <p className="muted small" data-testid="image-device-offer">
          {t('img.deviceOffer', { model, size, option: t('od.title') })}
        </p>
      ) : null}
      <DeviceModel id={DEVICE_IMAGE_MODEL} />
    </div>
  )
}

export default ImagesOnDevice
