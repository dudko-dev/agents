import type { AppSettings } from '../state/settings.ts'
import type { Backend } from '../capabilities/registry.ts'
import {
  deviceEmbeddingModelOf,
  deviceImageModelOf,
  type DeviceModelId,
} from '../device-models/models.ts'

/**
 * The capability pickers' rules for a model ON THIS DEVICE (`ui/CapabilityPicker.tsx`): what each
 * row of "On this device" says, and what picking it does. Pure: the page's states and the fit
 * rules (`device-models/models.ts`' `deviceFit`, the chat catalogue's `fitOf`) come in, words and
 * actions go out - so the rules are tested without a browser (`tests/device-choice.test.ts`).
 *
 * The rule of the pickers: NOTHING is ever selected in a state that does not work. A model on the
 * device is selected at once; one that is not is first downloaded - its consent opens (the size,
 * the licence, where from), and only when the download is whole does it become the selection;
 * Cancel, a stop or a failure leave the previous selection as it was. A model this device cannot
 * run is listed, greyed, with why - and cannot be picked. A selected model that went away
 * (deleted, evicted by the browser, a backup restored on another device) is said to need a
 * download - the capability does not fall back to anything by itself.
 */

/** Why a model cannot run here - each said in the row ("Not available on this device: …"). */
export type DeviceUnavailable =
  /** It runs on the graphics chip only, and the browser gives no WebGPU adapter. */
  | 'no-webgpu'
  /** It needs 16-bit math on the graphics chip (`shader-f16`), which this one has not. */
  | 'no-f16'
  /** Too big for the memory this device has (the memory rule). */
  | 'memory'
  /** The browser does not say its memory, and the model is past what is trusted without it. */
  | 'memory-unknown'
  /** This browser cannot run models on the device at all (no WebAssembly SIMD, worker, caches). */
  | 'unsupported'
  /** Not a model the chat can run (its window or its build - the chat catalogue says so). */
  | 'not-chat'

/** A row of "On this device" in a picker, as it is drawn. */
export type DeviceRowState =
  /** Its state is being read (nothing is offered as missing until it is known). */
  | { kind: 'checking' }
  | { kind: 'downloaded' }
  /** Not here: picking it opens its consent. */
  | { kind: 'download'; bytes: number }
  | { kind: 'downloading'; percent: number }
  /** The SELECTED model is not on the device any more: one click downloads it again. */
  | { kind: 'needs-download'; bytes: number }
  /** It cannot run here: greyed, with why, never picked. */
  | { kind: 'unavailable'; reason: DeviceUnavailable | string }

/** What the page knows of a model's files (both engines' states map onto it). */
export type DevicePhase = 'unknown' | 'missing' | 'downloading' | 'ready' | 'failed' | 'stopped'

/** A device model's fit for this device, as the two fit rules say it. */
export type DeviceFitOf = 'ok' | 'heavy' | 'gpu-unsure' | DeviceUnavailable

/** `device-models/models.ts`' `DeviceFit` → the pickers' fit (heavy and unsure are offered). */
export const fitOfDeviceModel = (
  fit: 'ok' | 'heavy' | 'unsupported' | 'no-webgpu' | 'no-f16' | 'too-big' | 'gpu-unsure',
  unknownMemory: boolean,
): DeviceFitOf => (fit === 'too-big' ? (unknownMemory ? 'memory-unknown' : 'memory') : fit)

/**
 * The chat catalogue's fit (`device-chat/catalogue.ts`' `fitOf`) → the pickers' fit: a model whose
 * own window is below what the agent runs in is "not suitable for chat"; one whose window this
 * device's memory cannot hold, "too little memory".
 */
export const fitOfChatModel = (
  fit: 'ok' | 'f16' | 'memory' | 'unknown-memory' | 'small-window' | 'window-memory',
): DeviceFitOf =>
  fit === 'f16'
    ? 'no-f16'
    : fit === 'unknown-memory'
      ? 'memory-unknown'
      : fit === 'small-window'
        ? 'not-chat'
        : fit === 'window-memory'
          ? 'memory'
          : fit

/**
 * A row's state, from the capability registry's backend (`capabilities/`: ready, needs a download
 * of so many bytes, downloading so far, unavailable with its reason). `selected`: it is the
 * capability's selection now - gone from the device, it NEEDS a download (said, with one click to
 * download it again) rather than being offered as one of many. Unavailable wins over everything:
 * even downloaded it would not work here. A progress of 0-1 or 0-100 reads the same.
 */
export const rowStateOf = (
  backend: Pick<Backend, 'state'>,
  selected: boolean,
  page: { checking?: boolean; progress?: number } = {},
): DeviceRowState => {
  const st = backend.state
  if (st.s === 'unavailable') return { kind: 'unavailable', reason: unavailableOf(st.reason) }
  // Not read yet (the registry says "needs a download" for that too): never offered as missing.
  if (page.checking) return { kind: 'checking' }
  if (st.s === 'ready') return { kind: 'downloaded' }
  if (st.s === 'downloading') {
    const p = page.progress ?? st.progress ?? 0
    const percent = p <= 1 ? p * 100 : p
    return { kind: 'downloading', percent: Math.max(0, Math.min(99, Math.floor(percent))) }
  }
  return selected
    ? { kind: 'needs-download', bytes: st.bytes }
    : { kind: 'download', bytes: st.bytes }
}

const REASONS: readonly DeviceUnavailable[] = [
  'no-webgpu',
  'no-f16',
  'memory',
  'memory-unknown',
  'unsupported',
  'not-chat',
]

/**
 * The registry's reasons (its words, `capabilities/registry.ts`' `FIT_REASONS`) as the pickers'
 * codes, which they say in the UI's language; a reason they do not know is shown as it is.
 */
const REGISTRY_REASONS: Record<string, DeviceUnavailable> = {
  'this browser cannot run models on the device': 'unsupported',
  'this build of the app does not run it': 'unsupported',
  'it needs a graphics chip (WebGPU), which this browser does not offer': 'no-webgpu',
  'it needs 16-bit math on the graphics chip, which this one lacks': 'no-f16',
  "it is too large for this device's memory": 'memory',
}

/** A registry's reason as the pickers say it: a code of theirs, else the registry's own words. */
export const unavailableOf = (reason: string | undefined): DeviceUnavailable | string =>
  REASONS.includes(reason as DeviceUnavailable)
    ? (reason as DeviceUnavailable)
    : (REGISTRY_REASONS[reason ?? ''] ?? reason ?? '')

/**
 * What picking a row does: `select` - it becomes the selection now (it is on the device);
 * `consent` - its download's consent opens, and the selection stays as it was until the download
 * is whole; `wait` - it is downloading already (from another picker, the manager or another tab):
 * it becomes the selection when it is here; `none` - it cannot be picked (unavailable, or its
 * state is still being read).
 */
export type PickAction = 'select' | 'consent' | 'wait' | 'none'

export const pickAction = (row: DeviceRowState): PickAction =>
  row.kind === 'downloaded'
    ? 'select'
    : row.kind === 'download' || row.kind === 'needs-download'
      ? 'consent'
      : row.kind === 'downloading'
        ? 'wait'
        : 'none'

/** Whether a row can be chosen in the picker at all (an unavailable or unread one cannot). */
export const pickable = (row: DeviceRowState): boolean => pickAction(row) !== 'none'

/**
 * What a model picked but not on the device yet (its consent open, or its download under way) does
 * as its state changes: `select` - the download is whole, it becomes the selection (also when
 * another tab downloaded it while the question was open: nothing more to ask); `keep` - still
 * waiting (the consent open, the download under way, or a stop / failure the person can retry from
 * the same place); `drop` - it turned out unavailable here. Otherwise only the person's Cancel drops
 * it: a stopped or failed download never selects anything, and until it settles the capability
 * keeps the selection it had.
 */
export const settlePending = (row: DeviceRowState): 'select' | 'keep' | 'drop' =>
  row.kind === 'unavailable' ? 'drop' : row.kind === 'downloaded' ? 'select' : 'keep'

/** The capabilities whose picker offers models on this device (`device-models/`). */
export type DeviceCapability = 'image' | 'transcription' | 'speech' | 'embeddings'

/**
 * The settings as ONE choice per capability - `{ provider: 'device', model }` for a model on this
 * device. The stored shape is unchanged (each capability's engine and its device model, as every
 * version since #178 kept them - so a backup, another tab and an older copy of the app read it as
 * before); this is the pickers' view of it, and `deviceChoicePatch` its one writer. A record
 * from before the pickers maps as it is: an engine `device` with its model is that model chosen.
 */
export const deviceChoiceOf = (
  s: Pick<
    AppSettings,
    | 'imageGeneration'
    | 'imageEngine'
    | 'deviceImageModel'
    | 'sttEngine'
    | 'deviceSttModel'
    | 'readAloudEngine'
    | 'readModel'
    | 'semanticEngine'
    | 'deviceEmbeddingModel'
  >,
  capability: DeviceCapability,
): { provider: 'device'; model: DeviceModelId } | undefined => {
  switch (capability) {
    case 'image':
      return s.imageGeneration && s.imageEngine === 'device'
        ? { provider: 'device', model: deviceImageModelOf(s.deviceImageModel) }
        : undefined
    case 'transcription':
      return s.sttEngine === 'device' ? { provider: 'device', model: s.deviceSttModel } : undefined
    case 'speech':
      return s.readAloudEngine === 'model' && s.readModel
        ? { provider: 'device', model: s.readModel }
        : undefined
    case 'embeddings':
      return s.semanticEngine === 'device'
        ? { provider: 'device', model: deviceEmbeddingModelOf(s.deviceEmbeddingModel) }
        : undefined
  }
}

/**
 * The settings that make a model on this device a capability's choice - written only once the
 * model is on the device (the picker's rule). Search by meaning is not written here: turning it on
 * and switching its model are asked first (`MemorySection`), and save its engine themselves.
 */
export const deviceChoicePatch = (
  capability: Exclude<DeviceCapability, 'embeddings'>,
  model: DeviceModelId,
): Partial<AppSettings> =>
  capability === 'image'
    ? { imageGeneration: true, imageEngine: 'device', deviceImageModel: model }
    : capability === 'transcription'
      ? { sttEngine: 'device', deviceSttModel: model }
      : { readAloudEngine: 'model', readModel: model }
