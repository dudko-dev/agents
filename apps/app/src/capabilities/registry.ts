import {
  DEVICE_MODEL_IDS,
  DEVICE_MODELS,
  imageSizeOf,
  modelBytes,
  type DeviceFit,
  type DeviceModelId,
  type DeviceModelKind,
} from '../device-models/models.ts'
import { embeddingModels, canEmbed } from '../models/embeddings.ts'
import { canMakeImages, imageModels, imagesTakeReferences } from '../models/image.ts'
import type { ProviderListing } from '../models/rank.ts'
import { offeredModels } from '../models/roles.ts'
import { canSpeak, canTranscribe, voiceModels } from '../models/voice.ts'
import { PROVIDERS } from '../providers/registry.ts'
import {
  isOnDeviceProvider,
  isServerProvider,
  type ModelInfo,
  type ProviderId,
} from '../providers/types.ts'

/**
 * THE capability registry: for every capability of the app, the backends that exist NOW - each
 * provider's model a connected key reaches, each model of the person's own servers, each model on
 * this device (downloaded or not) - with who it belongs to, what it costs and whether it can run.
 * One source of truth: Settings' pickers, the per-run instruction, the tools' routing and policy
 * (`policy.ts`) and the run's error messages read it; none builds a list of its own.
 *
 * Pure: the same inputs give the same registry (`version` is a digest of its content). The page
 * computes it in ONE place (`App.tsx`) and publishes it (`store.ts`).
 */

export const CAPABILITIES = [
  'chat',
  'image',
  'transcription',
  'speech',
  'embeddings',
  'decisions',
] as const
export type Capability = (typeof CAPABILITIES)[number]

/** Whose machine does the work: a provider's cloud, the person's own server, or this device. */
export type BackendKind = 'cloud' | 'server' | 'device'

/** `paid`: billed to the person's key (its quota). `free`: their own server or this device. */
export type Billing = 'paid' | 'free'

/** Whether it can run now - and when it cannot, what would make it run. */
export type BackendState =
  | { s: 'ready' }
  /** On this device once downloaded (`bytes`): Settings' consent card downloads it. */
  | { s: 'needs-download'; bytes: number }
  | { s: 'downloading'; progress?: number }
  /** Cannot run here at all: `reason` in plain words (for the model and for a screen's note). */
  | { s: 'unavailable'; reason: string }

export interface ChatFacts {
  /** The window in tokens the app works with (after a per-model override), when known. */
  window?: number
  windowSource?: 'provider' | 'override' | 'device' | 'assumed'
  tools: 'native' | 'prompted'
  /** Whether it reads pictures, when the listing says. */
  vision?: boolean
}

export interface Backend {
  /** Stable: `device:<deviceModelId>`, or `<providerId>/<modelId>` (`local:abc/sdxl`). */
  id: string
  capability: Capability
  label: string
  kind: BackendKind
  billing: Billing
  state: BackendState
  /** The provider (`local:<id>` for a server, `webllm` for a chat model here), or `device`. */
  provider: ProviderId | 'device'
  modelId: string
  /** One line about it (where it runs, size, speed, what it makes). */
  note: string
  /** The one the person's Settings choose for this capability (none chosen: none is). */
  isDefault: boolean
  chat?: ChatFacts
  image?: { references: boolean; side?: number }
}

export interface CapabilityView {
  /** Everything known, in any state; the default first, then ready ones, then the rest. */
  backends: Backend[]
  /** The id chosen in Settings (resolved: the one in use), or undefined = off / none. */
  selected?: string
}

export type CapabilityRegistry = Record<Capability, CapabilityView> & { version: string }

/** A per-model override (the fine settings): read for the window and the tool mode. */
export interface ModelOverride {
  window?: number
  tools?: 'native' | 'prompted'
}

export interface RegistryInputs {
  /** The providers with a key (or a server) connected now. */
  connected: readonly ProviderId[]
  /** Their listings. */
  listings: readonly ProviderListing[]
  /**
   * The backend in use per capability, as the app resolved it from Settings (`backendId` /
   * `deviceBackendId`); absent: off / Auto / none.
   */
  selected: Partial<Record<Capability, string>>
  /** The models on this device: their download state, whether they fit, and the build's workers. */
  device: {
    state: (
      id: DeviceModelId,
    ) => 'unknown' | 'missing' | 'downloading' | 'ready' | 'failed' | 'stopped'
    progress?: (id: DeviceModelId) => number | undefined
    fit: (id: DeviceModelId) => DeviceFit
    /** This build runs models on the CPU (`wasm`) / on the graphics chip (`gpu`). */
    built: { wasm: boolean; gpu: boolean }
  }
  /**
   * "Chat on this device" beyond its listing (which holds only the models downloaded here): the
   * catalogue's short list with each one's size and window (`device-chat`'s `registryEntries`,
   * read from its lazy chunk). Absent: a host without it, or not read yet.
   */
  deviceChat?: readonly DeviceChatEntry[]
  /** How many voices the browser's own speech synthesis offers (0 or absent: none). */
  browserVoices?: number
  /**
   * The browser's own speech recognition (`SpeechRecognition`) exists here: offered for DICTATION
   * only, as an explicit choice - it sends the voice to the browser's maker.
   */
  browserRecognition?: boolean
  /**
   * The decision models (the Decisions role fills them: a provider's decision model per connected
   * key, a server's logprobs, the classifier on this device). Absent: none listed yet.
   */
  decisionBackends?: readonly Backend[]
  /** The fine settings' override of a model, if any. */
  overrides?: (provider: ProviderId, modelId: string) => ModelOverride | undefined
}

/** A chat model of "Chat on this device"'s catalogue, as the registry lists it. */
export interface DeviceChatEntry {
  /** WebLLM's model id. */
  id: string
  label: string
  /**
   * The window the app runs it with (`registryEntries`): recorded with its download, else the one
   * this GPU would get it (`deviceChatWindow`), else the floor before the GPU is asked
   * (`unprobedWindow`) - never WebLLM's default 4,096.
   */
  window: number
  /** Its download. */
  bytes: number
  downloaded: boolean
  /** Why it cannot run here, when that is known (fit is judged in Settings before a download). */
  unavailable?: string
}

/** The browser's own voices (read aloud by `speechSynthesis`) as a backend id. */
export const BROWSER_VOICES_ID = 'device:browser-voices'
/** The browser's own speech recognition (dictation only) as a backend id. */
export const BROWSER_RECOGNITION_ID = 'browser:speech-recognition'

/** A provider's model as a backend id. */
export const backendId = (provider: ProviderId, modelId: string): string => `${provider}/${modelId}`
/** A model on this device as a backend id. */
export const deviceBackendId = (id: DeviceModelId): string => `device:${id}`

const kindOfProvider = (provider: ProviderId): BackendKind =>
  isServerProvider(provider) ? 'server' : isOnDeviceProvider(provider) ? 'device' : 'cloud'

const gb = (bytes: number): string =>
  bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`

const FIT_REASONS: Partial<Record<DeviceFit, string>> = {
  unsupported: 'this browser cannot run models on the device',
  'no-webgpu': 'it needs a graphics chip (WebGPU), which this browser does not offer',
  'no-f16': 'it needs 16-bit math on the graphics chip, which this one lacks',
  'too-big': "it is too large for this device's memory",
}

const DEVICE_CAPABILITY: Record<DeviceModelKind, Capability> = {
  image: 'image',
  transcription: 'transcription',
  speech: 'speech',
  embeddings: 'embeddings',
  // The Decisions role's classifier on this device (the role's provider models come as
  // `decisionBackends`).
  classifier: 'decisions',
}

const deviceNote = (id: DeviceModelId): string => {
  const m = DEVICE_MODELS[id]
  const where = m.device === 'webgpu' ? 'the graphics chip' : 'the CPU'
  const what =
    m.kind === 'image'
      ? `${imageSizeOf(id)}×${imageSizeOf(id)} square pictures, minutes a picture`
      : m.kind === 'transcription'
        ? 'speech to text'
        : m.kind === 'speech'
          ? 'reads aloud'
          : m.kind === 'classifier'
            ? "answers the agent's closed questions"
            : 'search by meaning'
  return `on this device (${where}), free, ${what}; ${gb(modelBytes(id))} download`
}

const deviceState = (id: DeviceModelId, input: RegistryInputs['device']): BackendState => {
  const m = DEVICE_MODELS[id]
  if (!(m.device === 'webgpu' ? input.built.gpu : input.built.wasm))
    return { s: 'unavailable', reason: 'this build of the app does not run it' }
  const state = input.state(id)
  const fit = input.fit(id)
  const why = FIT_REASONS[fit]
  // A model that is here but cannot run now (no adapter granted yet, say) is not ready.
  if (why) return { s: 'unavailable', reason: why }
  if (state === 'ready') return { s: 'ready' }
  if (state === 'downloading') {
    const progress = input.progress?.(id)
    return progress === undefined ? { s: 'downloading' } : { s: 'downloading', progress }
  }
  return { s: 'needs-download', bytes: modelBytes(id) }
}

const providerBackend = (
  capability: Capability,
  provider: ProviderId,
  model: ModelInfo,
  inputs: RegistryInputs,
): Backend => {
  const kind = kindOfProvider(provider)
  const id = backendId(provider, model.id)
  const where =
    kind === 'cloud'
      ? `${PROVIDERS[provider].label}, paid with the key's quota`
      : kind === 'server'
        ? `the person's own server (${PROVIDERS[provider].label}), no provider's bill`
        : 'a chat model on this device, free'
  const backend: Backend = {
    id,
    capability,
    label: model.label || model.id,
    kind,
    billing: kind === 'cloud' ? 'paid' : 'free',
    state: { s: 'ready' },
    provider,
    modelId: model.id,
    note: where,
    isDefault: inputs.selected[capability] === id,
  }
  if (capability === 'chat' || capability === 'decisions') {
    // A model on this device runs with the window it was loaded with and prompted, whatever a
    // stored fine setting says (`tuning.ts`' `canSetWindow` / `tuneModel` ignore both for it):
    // the registry says what runs.
    const over = isOnDeviceProvider(provider) ? undefined : inputs.overrides?.(provider, model.id)
    const window = over?.window ?? model.contextWindow
    backend.chat = {
      ...(window !== undefined ? { window } : {}),
      ...(window !== undefined
        ? {
            windowSource: over?.window
              ? 'override'
              : isOnDeviceProvider(provider)
                ? 'device'
                : model.windowAssumed
                  ? 'assumed'
                  : 'provider',
          }
        : {}),
      tools: over?.tools ?? (model.tools ? 'native' : 'prompted'),
      ...(model.vision !== undefined ? { vision: model.vision } : {}),
    }
  }
  if (capability === 'image') {
    backend.image = { references: imagesTakeReferences(provider, model) }
    if (backend.image.references) backend.note += '; takes reference pictures'
  }
  return backend
}

const modelsOf = (provider: ProviderId, listings: readonly ProviderListing[]): ModelInfo[] =>
  listings.find((l) => l.provider === provider)?.models ?? []

/** Which of a provider's models serve a capability (none where it cannot). */
const providerModels = (
  capability: Capability,
  provider: ProviderId,
  listings: readonly ProviderListing[],
): ModelInfo[] => {
  const models = modelsOf(provider, listings)
  switch (capability) {
    case 'chat':
      return offeredModels(provider, listings)
    case 'decisions':
      // The decision models are the Decisions role's (`decisionBackends`), not the chat list.
      return []
    case 'image':
      return canMakeImages(provider, listings) ? imageModels(provider, models) : []
    case 'transcription':
      return canTranscribe(provider, listings) ? voiceModels('transcription', provider, models) : []
    case 'speech':
      return canSpeak(provider, listings) ? voiceModels('speech', provider, models) : []
    case 'embeddings':
      return canEmbed(provider) ? embeddingModels(provider, models) : []
  }
}

const order = (a: Backend, b: Backend): number =>
  Number(b.isDefault) - Number(a.isDefault) ||
  Number(b.state.s === 'ready') - Number(a.state.s === 'ready')

/** A short digest of a string (FNV-1a), for `version`. */
const digest = (text: string): string => {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

/** The registry of these inputs. Pure. */
export const computeRegistry = (inputs: RegistryInputs): CapabilityRegistry => {
  const views = {} as Record<Capability, CapabilityView>
  for (const capability of CAPABILITIES) {
    const backends: Backend[] = []
    for (const provider of inputs.connected) {
      for (const model of providerModels(capability, provider, inputs.listings))
        backends.push(providerBackend(capability, provider, model, inputs))
    }
    for (const id of DEVICE_MODEL_IDS) {
      if (DEVICE_CAPABILITY[DEVICE_MODELS[id].kind] !== capability) continue
      const bid = deviceBackendId(id)
      backends.push({
        id: bid,
        capability,
        label: DEVICE_MODELS[id].label,
        kind: 'device',
        billing: 'free',
        state: deviceState(id, inputs.device),
        provider: 'device',
        modelId: id,
        note: deviceNote(id),
        isDefault: inputs.selected[capability] === bid,
        ...(capability === 'image' ? { image: { references: false, side: imageSizeOf(id) } } : {}),
      })
    }
    if (capability === 'chat') {
      for (const e of inputs.deviceChat ?? []) {
        const id = backendId('webllm', e.id)
        // A downloaded one is in the listing already (as a model of the connected provider).
        if (backends.some((b) => b.id === id)) continue
        backends.push({
          id,
          capability,
          label: e.label,
          kind: 'device',
          billing: 'free',
          state: e.unavailable
            ? { s: 'unavailable', reason: e.unavailable }
            : e.downloaded
              ? { s: 'ready' }
              : { s: 'needs-download', bytes: e.bytes },
          provider: 'webllm',
          modelId: e.id,
          note: `a chat model on this device (the graphics chip), free; ${gb(e.bytes)} download`,
          isDefault: inputs.selected.chat === id,
          chat: { window: e.window, windowSource: 'device', tools: 'prompted', vision: false },
        })
      }
    }
    if (capability === 'speech' && (inputs.browserVoices ?? 0) > 0)
      backends.push({
        id: BROWSER_VOICES_ID,
        capability,
        label: "The browser's voices",
        kind: 'device',
        billing: 'free',
        state: { s: 'ready' },
        provider: 'device',
        modelId: 'browser-voices',
        note: "read aloud by the browser's own speech synthesis on this device, free",
        isDefault: inputs.selected.speech === BROWSER_VOICES_ID,
      })
    if (capability === 'transcription' && inputs.browserRecognition)
      backends.push({
        id: BROWSER_RECOGNITION_ID,
        capability,
        label: "The browser's own speech recognition",
        // The voice goes to the browser's maker (Google in Chrome, Apple in Safari): not this
        // device, and no key of the person's is billed.
        kind: 'cloud',
        billing: 'free',
        state: { s: 'ready' },
        provider: 'device',
        modelId: 'browser-recognition',
        note: "dictation only; the browser sends the voice to its maker's service (Google in Chrome, Apple in Safari), no key billed",
        isDefault: inputs.selected.transcription === BROWSER_RECOGNITION_ID,
      })
    if (capability === 'decisions')
      for (const b of inputs.decisionBackends ?? [])
        backends.push({ ...b, capability, isDefault: inputs.selected.decisions === b.id })
    const sorted = backends
      .map((b, i) => [b, i] as const)
      .sort(([a, i], [b, j]) => order(a, b) || i - j)
      .map(([b]) => b)
    const selected = inputs.selected[capability]
    views[capability] = {
      backends: sorted,
      ...(selected && sorted.some((b) => b.id === selected) ? { selected } : {}),
    }
  }
  const version = digest(
    JSON.stringify(
      CAPABILITIES.map((c) => [
        c,
        views[c].selected ?? '',
        views[c].backends.map((b) => [b.id, b.state.s, b.chat?.window ?? '', b.chat?.tools ?? '']),
      ]),
    ),
  )
  return { ...views, version }
}

/** The backends of a capability. */
export const of = (reg: CapabilityRegistry, capability: Capability): Backend[] =>
  reg[capability].backends

/** The backend Settings chose for a capability (undefined: off, or none chosen). */
export const defaultOf = (reg: CapabilityRegistry, capability: Capability): Backend | undefined =>
  reg[capability].backends.find((b) => b.id === reg[capability].selected)

/**
 * A backend by its id - or, failing that, by its model id or its label (case-insensitive), the
 * way a model may write it. Undefined when nothing matches, or when a label is ambiguous.
 */
export const find = (
  reg: CapabilityRegistry,
  capability: Capability,
  idOrName: string,
): Backend | undefined => {
  const list = reg[capability].backends
  const exact = list.find((b) => b.id === idOrName)
  if (exact) return exact
  const name = idOrName.trim().toLowerCase()
  const byModel = list.filter((b) => b.modelId.toLowerCase() === name)
  if (byModel.length === 1) return byModel[0]
  const byLabel = list.filter((b) => b.label.toLowerCase() === name)
  return byLabel.length === 1 ? byLabel[0] : undefined
}

/** An empty registry (before the page computed one). */
export const EMPTY_REGISTRY: CapabilityRegistry = {
  ...(Object.fromEntries(CAPABILITIES.map((c) => [c, { backends: [] }])) as unknown as Record<
    Capability,
    CapabilityView
  >),
  version: 'empty',
}
