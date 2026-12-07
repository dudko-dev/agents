import { formatBytes } from '../../i18n/format.ts'
import { useI18n } from '../../i18n/react.tsx'
import { abilityWith, useDeviceModel, useWebgpu } from '../../device-models/client.ts'
import {
  DEVICE_IMAGE_MODELS,
  DEVICE_MODELS,
  cannotRunHere,
  deviceFit,
  imagesOnDeviceShown,
  modelBytes,
  type DeviceModelId,
} from '../../device-models/models.ts'
import { DeviceModel } from './DeviceModel.tsx'

/**
 * Settings → Images, the models of pictures on this device (`device-models/`): Janus-Pro on the
 * graphics chip - only where WebGPU gives an adapter (the CPU would take hours a picture) - and
 * LCM-Dreamshaper on the processor, wherever the models run. Which one (`image-device-model`,
 * shown when more than one can be chosen), what it does and what stays here, then its card - the
 * consent with the size and the licence, the download, Delete (asked). "On this device" in the
 * select above is offered once the chosen one is downloaded. Chosen and gone: said here, and no
 * picture is made - no provider takes over.
 */
const ImagesOnDevice = ({
  chosen,
  inUse,
  model: id,
  onModel,
}: {
  /** The person chose the device. */
  chosen: boolean
  /** It makes the pictures now. */
  inUse: boolean
  /** The model of pictures on this device chosen (`settings.deviceImageModel`). */
  model: DeviceModelId
  onModel: (id: DeviceModelId) => void
}) => {
  const { t, locale } = useI18n()
  const webgpu = useWebgpu()
  const state = useDeviceModel(id).state
  // A model for the graphics chip only where there is one - and one of 16-bit math (FLUX.2
  // klein) only where it has `shader-f16`; the one chosen is always listed.
  const ability = abilityWith(webgpu)
  const offered = DEVICE_IMAGE_MODELS.filter(
    (m) =>
      m === id ||
      ((DEVICE_MODELS[m].device !== 'webgpu' || webgpu === true) &&
        !cannotRunHere(deviceFit(m, ability))),
  )
  const m = DEVICE_MODELS[id]
  // The chosen model cannot run here (Janus-Pro without an adapter) and nothing else is offered:
  // hidden - unless the person CHOSE the device, then it says the model is missing and why.
  if (!imagesOnDeviceShown({ chosen, model: id, webgpu, offered: offered.length })) return null
  const model = m.label
  const size = formatBytes(locale, modelBytes(id))
  const cpu = m.device !== 'webgpu'
  return (
    <div className="fields" data-testid="image-device">
      <h3 className="field__label">{t('od.title')}</h3>
      {offered.length > 1 && (
        <label className="field">
          <span className="field__label">{t('img.deviceModel')}</span>
          <select
            className="select"
            data-testid="image-device-model"
            value={id}
            onChange={(e) => onModel(e.target.value as DeviceModelId)}
          >
            {offered.map((o) => (
              <option key={o} value={o}>
                {DEVICE_MODELS[o].label}
              </option>
            ))}
          </select>
        </label>
      )}
      {inUse ? (
        <p className="muted small" data-testid="image-device-note">
          {t(
            cpu
              ? 'img.deviceNoteCpu'
              : m.painter === 'sana'
                ? 'img.deviceNote1024'
                : m.painter
                  ? 'img.deviceNote512'
                  : 'img.deviceNote',
            {
              model,
            },
          )}
        </p>
      ) : chosen && state !== 'ready' && state !== 'unknown' && state !== 'downloading' ? (
        <p className="note" data-testid="image-device-absent">
          {t('img.deviceAbsent', { model })}
        </p>
      ) : state !== 'ready' ? (
        <p className="muted small" data-testid="image-device-offer">
          {t(cpu ? 'img.deviceOfferCpu' : 'img.deviceOffer', {
            model,
            size,
            option: t('od.title'),
          })}
        </p>
      ) : null}
      <DeviceModel key={id} id={id} />
    </div>
  )
}

export default ImagesOnDevice
