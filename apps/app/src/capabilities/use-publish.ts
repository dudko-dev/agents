import { useEffect, useMemo, useState } from 'react'
import { host } from '#app-host'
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
import {
  backendId,
  computeRegistry,
  deviceBackendId,
  type Backend,
  type Capability,
  type DeviceChatEntry,
  type ModelOverride,
} from './registry.ts'
import { publishRegistry } from './store.ts'

/** What the app resolved from Settings, per capability, as the registry's `selected`. */
export interface Selections {
  chat?: { provider: ProviderId; id: string }
  image?: { provider: ProviderId; modelId: string } | { device: DeviceModelId }
  /** Speech to text and read aloud as Settings chose them (`useVoice`'s `selected`), ready or not. */
  transcription?: string
  speech?: string
  embeddings?: { provider: ProviderId | 'device'; modelId: string }
  /** The decision model in use (a backend id of `decisionBackends`), when the Decisions role has one. */
  decisions?: string
}

const idOf = (c: { provider: ProviderId; modelId: string } | { device: DeviceModelId }): string =>
  'device' in c ? deviceBackendId(c.device) : backendId(c.provider, c.modelId)

/** The registry's `selected` from the app's resolved choices. Pure. */
export const selectedOf = (s: Selections): Partial<Record<Capability, string>> => {
  const out: Partial<Record<Capability, string>> = {}
  if (s.chat) out.chat = backendId(s.chat.provider, s.chat.id)
  if (s.image) out.image = idOf(s.image)
  if (s.transcription) out.transcription = s.transcription
  if (s.speech) out.speech = s.speech
  if (s.decisions) out.decisions = s.decisions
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
  /** The decision models (the Decisions role's). */
  decisionBackends?: readonly Backend[]
  /** Changes when "Chat on this device"'s downloads do. Default: its listing's model ids. */
  deviceChatKey?: string
}): void => {
  const deviceChat = useDeviceChatEntries(
    input.connected.includes('webllm'),
    input.deviceChatKey ??
      (input.listings
        .find((l) => l.provider === 'webllm')
        ?.models.map((m) => m.id)
        .join('|') ||
        ''),
  )
  const browserVoices = useBrowserVoices()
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
        ...(deviceChat ? { deviceChat } : {}),
        browserVoices,
        browserRecognition: BROWSER_RECOGNITION,
        ...(input.decisionBackends ? { decisionBackends: input.decisionBackends } : {}),
      }),
    // The keys stand for the selections and the device's states.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      input.connected,
      input.listings,
      selectedKey,
      statesKey,
      webgpu,
      input.overrides,
      deviceChat,
      browserVoices,
      input.decisionBackends,
    ],
  )
  useEffect(() => publishRegistry(registry), [registry])
}

/**
 * "Chat on this device"'s catalogue entries: before it is set up, the host's STATIC short list
 * (`device-chat/shortlist.ts` - no chunk of it loads: `e2e/device-chat.spec.ts`); once set up (its
 * provider connected), read from its lazy chunk once the page is idle, with the downloads. A host
 * without it: none. Read again when `version` changes (a download, a deletion).
 */
const useDeviceChatEntries = (on: boolean, version: string): DeviceChatEntry[] | undefined => {
  const [entries, setEntries] = useState<DeviceChatEntry[] | undefined>(undefined)
  useEffect(() => {
    const chat = host.deviceChat
    if (!chat) {
      setEntries(undefined)
      return
    }
    // Not set up: its static short list (no chunk of it loads), each to download - or why it
    // cannot run here, when that is plain without asking the graphics chip.
    if (!on) {
      setEntries(chat.listed ? [...chat.listed()] : undefined)
      return
    }
    let gone = false
    const read = () =>
      void chat
        .load()
        // Each with the window it REALLY runs with: recorded with the download, else the one this
        // GPU would get it (never WebLLM's default 4,096).
        .then((m) => m.registryEntriesHere(m.pageCaches()))
        .then((list) => !gone && setEntries(list))
        .catch(() => undefined)
    const idle = (globalThis as { requestIdleCallback?: (f: () => void) => number })
      .requestIdleCallback
    if (idle) idle(read)
    else setTimeout(read, 1_500)
    return () => {
      gone = true
    }
  }, [on, version])
  return entries
}

/** The browser has its own speech recognition (dictation's explicit choice). */
const BROWSER_RECOGNITION = (() => {
  const g = globalThis as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown }
  return Boolean(g.SpeechRecognition ?? g.webkitSpeechRecognition)
})()

/** How many voices the browser's speech synthesis has (it lists them late: `voiceschanged`). */
const useBrowserVoices = (): number => {
  const [count, setCount] = useState(0)
  useEffect(() => {
    const synth = (globalThis as { speechSynthesis?: SpeechSynthesis }).speechSynthesis
    if (!synth) return
    const read = () => setCount(synth.getVoices().length)
    read()
    synth.addEventListener?.('voiceschanged', read)
    return () => synth.removeEventListener?.('voiceschanged', read)
  }, [])
  return count
}
