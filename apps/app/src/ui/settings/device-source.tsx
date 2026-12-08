import { useMemo } from 'react'
import { abilityWith, useDeviceModel, useWebgpu } from '../../device-models/client.ts'
import {
  DEVICE_MODELS,
  deviceFit,
  modelBytes,
  type DeviceModelId,
} from '../../device-models/models.ts'
import { fitOfDeviceModel } from '../../models/device-choice.ts'
import { deviceBackendOf } from '../../capabilities/adapter.ts'
import type { Capability } from '../../capabilities/types.ts'
import type { DeviceSource } from '../CapabilityPicker.tsx'
import { DeviceModel } from './DeviceModel.tsx'

/**
 * "On this device" in a capability's picker for the models of search, speech and pictures
 * (`device-models/`): the device backends of the capability (today through the registry's thin
 * adapter, `capabilities/adapter.ts` - each model's state from the page's cache reading and its
 * fit by the app's rules: WebGPU, `shader-f16`, the memory rule), each one's size and progress;
 * the download is `DeviceModel` with its consent opened (`ask` - the one caller of the download
 * stays its confirm), the management the same rows of the models on the device with the total.
 * `ids` is the same list for the component's life (a hook per model).
 */
export const useDeviceModelsSource = (
  capability: Capability,
  ids: readonly DeviceModelId[],
): DeviceSource => {
  // A hook per model, in the same order for the component's life.
  const statuses = ids.map((id) => [id, useDeviceModel(id)] as const)
  const webgpu = useWebgpu()
  const ability = useMemo(() => abilityWith(webgpu), [webgpu])
  const key = statuses.map(([id, s]) => `${id}:${s.state}:${s.loaded}`).join('|')
  const backends = useMemo(
    () =>
      statuses.map(([id, s]) =>
        deviceBackendOf({
          capability,
          id,
          label: DEVICE_MODELS[id].label,
          phase: s.state,
          fit: fitOfDeviceModel(deviceFit(id, ability), ability.memoryGb === undefined),
          bytes: modelBytes(id),
          ...(s.state === 'downloading'
            ? {
                progress:
                  (s.total || modelBytes(id)) > 0 ? s.loaded / (s.total || modelBytes(id)) : 0,
              }
            : {}),
        }),
      ),
    // `statuses` is read through `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, ability, capability],
  )
  const here = statuses
    .filter(([, s]) => s.state === 'ready' || s.state === 'downloading' || s.state === 'stopped')
    .map(([id]) => id)
  return {
    backends,
    renderDownload: (id, onCancel) => (
      <DeviceModel key={id} id={id as DeviceModelId} ask onCancel={onCancel} />
    ),
    manageable: here.length > 0,
    renderManage: () => <DeviceModel key={here.join('|')} ids={here} totals />,
  }
}
