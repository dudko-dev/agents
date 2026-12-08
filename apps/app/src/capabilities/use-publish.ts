import { useEffect, useMemo } from 'react'
import {
  abilityWith,
  deviceModelsBuilt,
  deviceModelsGpuBuilt,
  useDeviceModelStates,
  useWebgpu,
} from '../device-models/client.ts'
import {
  DEVICE_MODEL_IDS,
  DEVICE_MODELS,
  deviceFit,
  type DeviceModelId,
} from '../device-models/models.ts'
import type { ProviderListing } from '../models/rank.ts'
import type { ProviderId } from '../providers/types.ts'
import type { ChatVoice } from '../state/use-voice.ts'
import {
  backendId,
  computeRegistry,
  deviceBackendId,
  type Capability,
  type ModelOverride,
} from './registry.ts'
import { publishRegistry } from './store.ts'

/** What the app resolved from Settings, per capability, as the registry's `selected`. */
export interface Selections {
  chat?: { provider: ProviderId; id: string }
  image?: { provider: ProviderId; modelId: string } | { device: DeviceModelId }
  voice?: ChatVoice
  embeddings?: { provider: ProviderId | 'device'; modelId: string }
}

const idOf = (c: { provider: ProviderId; modelId: string } | { device: DeviceModelId }): string =>
  'device' in c ? deviceBackendId(c.device) : backendId(c.provider, c.modelId)

/** The registry's `selected` from the app's resolved choices. Pure. */
export const selectedOf = (s: Selections): Partial<Record<Capability, string>> => {
  const out: Partial<Record<Capability, string>> = {}
  if (s.chat) out.chat = backendId(s.chat.provider, s.chat.id)
  if (s.image) out.image = idOf(s.image)
  const stt = s.voice?.voiceMessages
  if (stt) out.transcription = idOf(stt)
  const read = s.voice?.readAloud
  if (read?.engine === 'provider') out.speech = idOf(read.choice)
  else if (read?.engine === 'clone' || read?.engine === 'model')
    out.speech = deviceBackendId(read.model)
  if (s.embeddings)
    out.embeddings =
      s.embeddings.provider === 'device'
        ? deviceBackendId(s.embeddings.modelId as DeviceModelId)
        : backendId(s.embeddings.provider, s.embeddings.modelId)
  return out
}

/**
 * Compute the registry from the page's state and publish it (`store.ts`): called ONCE, by `App`.
 * The device's models are read from the cache (their states), and WebGPU is asked for only once a
 * model of the graphics chip is on the device (as Settings does).
 */
export const usePublishRegistry = (input: {
  connected: readonly ProviderId[]
  listings: readonly ProviderListing[]
  selections: Selections
  overrides?: (provider: ProviderId, modelId: string) => ModelOverride | undefined
}): void => {
  const states = useDeviceModelStates(DEVICE_MODEL_IDS)
  const gpuHere = DEVICE_MODEL_IDS.some(
    (id) => DEVICE_MODELS[id].device === 'webgpu' && states[id] === 'ready',
  )
  const webgpu = useWebgpu(gpuHere)
  const selected = selectedOf(input.selections)
  const selectedKey = JSON.stringify(selected)
  const statesKey = DEVICE_MODEL_IDS.map((id) => states[id]).join('|')
  const registry = useMemo(
    () =>
      computeRegistry({
        connected: input.connected,
        listings: input.listings,
        selected,
        device: {
          state: (id) =>
            (states[id] ?? 'unknown') as ReturnType<
              Parameters<typeof computeRegistry>[0]['device']['state']
            >,
          // A model of the graphics chip before the probe answered: not judged by it yet (Settings
          // judges its fit before a download); one ON the device waits for the answer.
          fit: (id) =>
            DEVICE_MODELS[id].device === 'webgpu' && webgpu === undefined
              ? states[id] === 'ready'
                ? 'no-webgpu'
                : 'ok'
              : deviceFit(id, abilityWith(webgpu)),
          built: { wasm: deviceModelsBuilt(), gpu: deviceModelsGpuBuilt() },
        },
        ...(input.overrides ? { overrides: input.overrides } : {}),
      }),
    // The keys stand for the selections and the device's states.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [input.connected, input.listings, selectedKey, statesKey, webgpu, input.overrides],
  )
  useEffect(() => publishRegistry(registry), [registry])
}
