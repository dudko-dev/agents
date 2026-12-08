import type { ReactNode } from 'react'
import { useI18n } from '../../i18n/react.tsx'
import {
  DEVICE_IMAGE_MODELS,
  DEVICE_MODELS,
  type DeviceModelId,
} from '../../device-models/models.ts'
import { CapabilityPicker, type ProviderOption } from '../CapabilityPicker.tsx'
import { useDeviceModelsSource } from './device-source.tsx'

/**
 * Settings → Images' ONE picker (`CapabilityPicker`): who makes the pictures - off, a connected
 * provider (its image model attached under it), or "On this device" with every model of pictures
 * and its state (downloaded, the size to download, the progress, not available here and why: no
 * WebGPU, no `shader-f16`, too little memory). A model that is not here opens its consent at the
 * picker and becomes the maker only once downloaded; the one chosen, gone, needs a download - no
 * provider takes over. "Manage downloads" holds the sizes and Delete. Lazy: the React package's
 * model list is in the chat's chunk.
 */
const ImagesPicker = ({
  options,
  value,
  onProvider,
  providerModel,
  chosen,
  inUse,
  model: id,
  onPick,
  children,
  device,
}: {
  options: ProviderOption[]
  value: string
  onProvider: (value: string) => void
  providerModel: (provider: string) => ReactNode
  /** The person chose the device. */
  chosen: boolean
  /** It makes the pictures now. */
  inUse: boolean
  /** The model of pictures on this device chosen (`settings.deviceImageModel`). */
  model: DeviceModelId
  /** A model of pictures on this device becomes the maker (it is here). */
  onPick: (id: DeviceModelId) => void
  /** This build runs models on the device. */
  device: boolean
  children?: ReactNode
}) => {
  const { t } = useI18n()
  const source = useDeviceModelsSource('image', DEVICE_IMAGE_MODELS)
  const deviceNote = (shown: DeviceModelId | undefined) => {
    if (!shown) return <p className="muted small">{t('pick.deviceLead')}</p>
    const m = DEVICE_MODELS[shown]
    const model = m.label
    const cpu = m.device !== 'webgpu'
    return inUse ? (
      <p className="muted small" data-testid="image-device-note">
        {t(
          cpu
            ? 'img.deviceNoteCpu'
            : m.painter === 'sana'
              ? 'img.deviceNote1024'
              : m.painter
                ? 'img.deviceNote512'
                : 'img.deviceNote',
          { model },
        )}
      </p>
    ) : (
      <p className="muted small">{t('pick.deviceLead')}</p>
    )
  }
  return (
    <CapabilityPicker
      testId="image"
      label={t('chat.provider')}
      options={options}
      value={value}
      onProvider={onProvider}
      providerModel={providerModel}
      {...(device
        ? {
            device: {
              model: chosen ? id : undefined,
              modelLabel: t('img.deviceModel'),
              source,
              onPick: (m: string) => onPick(m as DeviceModelId),
            },
          }
        : {})}
      note={(shown) => (shown === 'device' ? deviceNote(chosen ? id : undefined) : null)}
    >
      {children}
    </CapabilityPicker>
  )
}

export default ImagesPicker
