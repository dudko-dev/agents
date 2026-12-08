import { useMemo } from 'react'
import { useDeviceModel, useWebgpu } from '../../device-models/client.ts'
import { modelBytes, type DeviceModelId } from '../../device-models/models.ts'
import { of, type Capability } from '../../capabilities/registry.ts'
import { useCapabilities } from '../../capabilities/store.ts'
import type { DeviceSource } from '../CapabilityPicker.tsx'
import { DeviceModel } from './DeviceModel.tsx'

/**
 * "On this device" in a capability's picker for the models of search, speech and pictures
 * (`device-models/`): the capability registry's device backends of that capability (`of`,
 * `capabilities/` - their state and why one cannot run here), limited to `ids` (read aloud's own
 * models: the voice-cloning ones are not chosen there), and what only the page knows of each -
 * its state not read yet, how far its download is. The download is `DeviceModel` with its consent
 * opened (`ask` - the one caller of the download stays its confirm), the management the same rows
 * of the models on the device with the total. `ids` is the same list for the component's life (a
 * hook per model). The picker asks WebGPU (the registry judges a model of the graphics chip by
 * that answer: no adapter, no `shader-f16`, too little memory).
 */
export const useDeviceModelsSource = (
  capability: Capability,
  ids: readonly DeviceModelId[],
): DeviceSource => {
  useWebgpu()
  const registry = useCapabilities()
  // A hook per model, in the same order for the component's life.
  const statuses = ids.map((id) => [id, useDeviceModel(id)] as const)
  const backends = useMemo(
    () =>
      of(registry, capability).filter(
        (b) =>
          b.kind === 'device' &&
          b.provider === 'device' &&
          ids.includes(b.modelId as DeviceModelId),
      ),
    // `ids` is the same list for the component's life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [registry, capability],
  )
  const byId = new Map(statuses)
  const here = statuses
    .filter(([, s]) => s.state === 'ready' || s.state === 'downloading' || s.state === 'stopped')
    .map(([id]) => id)
  return {
    backends,
    page: (id) => {
      const s = byId.get(id as DeviceModelId)
      if (!s) return {}
      const total = s.total || modelBytes(id as DeviceModelId)
      return {
        checking: s.state === 'unknown',
        ...(s.state === 'downloading' ? { progress: total > 0 ? s.loaded / total : 0 } : {}),
      }
    },
    renderDownload: (id, onCancel) => (
      <DeviceModel key={id} id={id as DeviceModelId} ask onCancel={onCancel} />
    ),
    manageable: here.length > 0,
    renderManage: () => <DeviceModel key={here.join('|')} ids={here} totals />,
  }
}
