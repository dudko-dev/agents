// "Models on this device": the pure half of the component that lists the models a host can run IN
// the browser (a chat model on WebGPU, an embeddings or speech model on WebAssembly), their size,
// licence and fit for this device, and what is on the device now. No framework, no I/O, no clock:
// the host owns the engines (WebLLM, transformers.js - never imported here), reads what is on the
// device, and hands this module the catalogue and the states; the view model says what to draw and
// which actions a row offers. Nothing here downloads: a download is the HOST's, called by a
// component only from the consent's confirm button (`deviceModelConsent` is what that consent
// states - the size, and the total on the device with it).

/**
 * The total of the models on the device (and selected) above which the component warns:
 * 5 GiB (5 × 1024³ bytes - sizes are counted as browsers' storage pages count them).
 */
export const DEVICE_MODELS_WARN_BYTES = 5 * 1024 ** 3

/**
 * How a model fits this device, decided BEFORE it is offered:
 * - `ok` - it fits;
 * - `heavy` - it may run slowly or crowd other work out (offered, with a note);
 * - `unknown` - the browser does not say enough to tell (offered, with a note);
 * - `too-big` - it does not fit (not offered);
 * - `unsupported` - this browser cannot run it at all (not offered).
 */
export type DeviceModelFit = 'ok' | 'heavy' | 'unknown' | 'too-big' | 'unsupported'

/**
 * Where a model stands on this device:
 * - `absent` - not here;
 * - `partial` - some of its files are here (a download that did not finish);
 * - `downloading` - a download is under way;
 * - `stopped` - the person stopped a download;
 * - `failed` - a download failed;
 * - `ready` - on the device, whole;
 * - `unknown` - not read yet, or the storage could not be read (never treated as absent).
 */
export type DeviceModelPhase =
  'absent' | 'partial' | 'downloading' | 'stopped' | 'failed' | 'ready' | 'unknown'

/** What the browser answered to `navigator.storage.persist()` after a download. */
export type DeviceModelPersistence = 'kept' | 'may-evict' | 'unknown'

/**
 * What a model is for - each its own section of the list, in this order: chat models (that drive
 * the agent), images (that make pictures), speech to text, text to speech, embeddings (search by
 * meaning). A model with none is
 * in a last section of its own (`other`).
 */
export type DeviceModelGroup =
  'chat' | 'images' | 'speech-to-text' | 'text-to-speech' | 'embeddings'

/** The sections' order. */
export const DEVICE_MODEL_GROUPS: readonly DeviceModelGroup[] = [
  'chat',
  'images',
  'speech-to-text',
  'text-to-speech',
  'embeddings',
]

/** A model's licence: what its card says, linked; `commercial` when it forbids or limits that. */
export interface DeviceModelLicence {
  /** Its name (`Apache-2.0`, `Llama 3.2 Community License`); none: the card is linked. */
  name?: string
  /** Where it is (the licence's text, or the model's card). */
  url?: string
  /** The link's words when they are not the name (the repository, say); the name is said before. */
  linkText?: string
  /** `no`: the licence forbids commercial use; `limited`: it limits it. */
  commercial?: 'no' | 'limited'
}

/** One model of the catalogue, as the host describes it. */
export interface DeviceModelInfo {
  /** The host's id of the model (stable: the statuses are keyed by it). */
  id: string
  /** The name a person reads (never just the id). */
  name: string
  /** Bytes of the download (what the consent states). */
  bytes: number
  /** Bytes of memory it needs to run (graphics memory for a GPU model), when known. */
  memoryBytes?: number
  licence?: DeviceModelLicence
  /** Its fit for this device (default `ok`) - see `deviceModelFitOf`. */
  fit?: DeviceModelFit
  /** The host's words for its fit, in place of the component's (why it does not fit, say). */
  fitNote?: string
  /** Short facts the host adds to the row (its build, its window), said one after another. */
  notes?: readonly string[]
  /** Listed under "Show all" only (the short list is the rest). */
  more?: boolean
  /** Its section (see `DeviceModelGroup`). */
  group?: DeviceModelGroup
  /**
   * The host's own words in the model's consent (what is sent where, say), after the component's
   * `consentText` - a host whose rows differ says each row's here.
   */
  consentNote?: string
}

/** A model's state on this device, as the host reads it. */
export interface DeviceModelStatus {
  phase: DeviceModelPhase
  /** Bytes downloaded so far (with `total`: the progress said in bytes). */
  loaded?: number
  total?: number
  /** 0..1, when the engine reports a fraction rather than bytes. */
  progress?: number
  /** The host's words for a failure (the component says a generic one without). */
  error?: string
  persistence?: DeviceModelPersistence
}

/** One row as the component draws it. */
export interface DeviceModelRowView {
  model: DeviceModelInfo
  phase: DeviceModelPhase
  fit: DeviceModelFit
  /** The host marked it as chosen (Studio's model, the app's choice). */
  selected: boolean
  /** On the device, whole. */
  onDevice: boolean
  /** 0..1 while downloading (from bytes when both are known, else the engine's fraction). */
  progress: number | undefined
  loaded: number | undefined
  total: number | undefined
  /** Download offered: it fits, it is not here whole, nothing else is downloading. */
  canDownload: boolean
  /** The download goes on from files already here (`partial`). */
  resume: boolean
  canStop: boolean
  /** Something of it is on the device, and no download is under way. */
  canDelete: boolean
}

/** One section of the list: a group's rows (`group` undefined: the models with none). */
export interface DeviceModelsGroupView {
  /** The group, or `other` for the models with none. */
  key: DeviceModelGroup | 'other'
  /** The rows shown, the short list first. */
  rows: DeviceModelRowView[]
  /** Rows of this group under "Show all" not shown now. */
  hiddenCount: number
  /** This group has rows under "Show all" (shown or not): it has the button. */
  hasMore: boolean
}

export interface DeviceModelsView {
  /** The rows shown: the short list, and the rest when `showAll` (or when on the device / selected). */
  rows: DeviceModelRowView[]
  /** Rows under "Show all" not shown now (0: no "Show all" button). */
  hiddenCount: number
  /** The rows by section, in `DEVICE_MODEL_GROUPS`' order (empty sections left out). */
  groups: DeviceModelsGroupView[]
  /** A download is under way (every other Download waits). */
  busy: boolean
  /** Bytes of the models on the device (whole, partial or downloading) + `extraBytes`. */
  onDeviceBytes: number
  /** Bytes of the selected models not on the device yet. */
  selectedBytes: number
  /** `onDeviceBytes + selectedBytes`. */
  totalBytes: number
  limitBytes: number
  /** `totalBytes` is above `limitBytes`: the component warns. */
  overLimit: boolean
}

export interface DeviceModelsViewInput {
  models: readonly DeviceModelInfo[]
  /** By model id; a model with none is `unknown` while `statusesRead` is false, else `absent`. */
  statuses?: Readonly<Record<string, DeviceModelStatus | undefined>>
  /** The host has read the device (default true): a model with no status is then `absent`. */
  statusesRead?: boolean
  /** Ids the host marked as chosen: they count towards the total, and are always shown. */
  selected?: readonly string[]
  /** Show the models marked `more` too - all of them, or of these sections (`other` included). */
  showAll?: boolean | readonly (DeviceModelGroup | 'other')[]
  /** Bytes of other models on this device the host knows of (another feature's), counted too. */
  extraBytes?: number
  /** The warning's threshold (default `DEVICE_MODELS_WARN_BYTES`). */
  limitBytes?: number
}

/** Something of the model is on the device (or coming): its bytes count towards the total. */
export const deviceModelCounts = (phase: DeviceModelPhase): boolean =>
  phase === 'ready' || phase === 'partial' || phase === 'downloading'

/** Offered for download: a model that does not fit, or this browser cannot run, is not. */
export const deviceModelOffered = (fit: DeviceModelFit): boolean =>
  fit !== 'too-big' && fit !== 'unsupported'

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0)
const bytesOf = (n: number | undefined) =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0

/**
 * The view of the list: the rows to draw and what each offers, the totals and the 5 GB warning.
 * Pure: the same input, the same view.
 */
export const deviceModelsView = (input: DeviceModelsViewInput): DeviceModelsView => {
  const statuses = input.statuses ?? {}
  const read = input.statusesRead ?? true
  const selected = new Set(input.selected ?? [])
  const limitBytes = input.limitBytes ?? DEVICE_MODELS_WARN_BYTES
  const phaseOf = (id: string): DeviceModelPhase =>
    statuses[id]?.phase ?? (read ? 'absent' : 'unknown')
  const busy = input.models.some((m) => phaseOf(m.id) === 'downloading')
  let onDeviceBytes = bytesOf(input.extraBytes)
  let selectedBytes = 0
  const all: DeviceModelRowView[] = input.models.map((model) => {
    const status = statuses[model.id]
    const phase = phaseOf(model.id)
    const fit = model.fit ?? 'ok'
    if (deviceModelCounts(phase)) onDeviceBytes += bytesOf(model.bytes)
    else if (selected.has(model.id)) selectedBytes += bytesOf(model.bytes)
    const downloading = phase === 'downloading'
    const loaded = downloading ? status?.loaded : undefined
    const total = downloading
      ? (status?.total ?? (status?.loaded ? model.bytes : undefined))
      : undefined
    const progress = downloading
      ? loaded !== undefined && total
        ? clamp01(loaded / total)
        : clamp01(status?.progress ?? 0)
      : undefined
    return {
      model,
      phase,
      fit,
      selected: selected.has(model.id),
      onDevice: phase === 'ready',
      progress,
      loaded,
      total,
      canDownload:
        deviceModelOffered(fit) &&
        !busy &&
        (phase === 'absent' || phase === 'partial' || phase === 'stopped' || phase === 'failed'),
      resume: phase === 'partial',
      canStop: downloading,
      canDelete: !busy && (phase === 'ready' || phase === 'partial'),
    }
  })
  // The short list, and what "Show all" holds - but a model on the device, coming, or chosen is
  // never hidden behind it.
  const open = (r: DeviceModelRowView) =>
    input.showAll === true ||
    (Array.isArray(input.showAll) && input.showAll.includes(r.model.group ?? 'other'))
  const keep = (r: DeviceModelRowView) =>
    !r.model.more || open(r) || r.selected || deviceModelCounts(r.phase)
  const rows = all.filter(keep)
  const keys = [...DEVICE_MODEL_GROUPS, 'other'] as const
  const groups: DeviceModelsGroupView[] = keys
    .map((key) => {
      const mine = all.filter((r) => (r.model.group ?? 'other') === key)
      const shown = mine.filter(keep)
      return {
        key,
        // The short list first, then what "Show all" holds, each in the host's order.
        rows: [...shown.filter((r) => !r.model.more), ...shown.filter((r) => r.model.more)],
        hiddenCount: mine.length - shown.length,
        hasMore: mine.some((r) => r.model.more),
      }
    })
    .filter((g) => g.rows.length > 0 || g.hiddenCount > 0)
  const totalBytes = onDeviceBytes + selectedBytes
  return {
    rows,
    hiddenCount: all.length - rows.length,
    groups,
    busy,
    onDeviceBytes,
    selectedBytes,
    totalBytes,
    limitBytes,
    overLimit: totalBytes > limitBytes,
  }
}

/** What a model's consent states: its size, and the total on the device once it is there. */
export interface DeviceModelConsent {
  row: DeviceModelRowView
  /** The download's bytes (what the person agrees to). */
  bytes: number
  /** The models on the device (and selected) with this one. */
  totalAfter: number
  /** `totalAfter` is above the limit: the consent warns before the yes. */
  overLimit: boolean
}

/**
 * The consent of one model (undefined: not offered for download now). Counted once: a model
 * already on the device, coming or selected is in the total already.
 */
export const deviceModelConsent = (
  view: DeviceModelsView,
  id: string,
): DeviceModelConsent | undefined => {
  const row = view.rows.find((r) => r.model.id === id)
  if (!row || !row.canDownload) return undefined
  const counted = deviceModelCounts(row.phase) || row.selected
  const totalAfter = view.totalBytes + (counted ? 0 : bytesOf(row.model.bytes))
  return { row, bytes: row.model.bytes, totalAfter, overLimit: totalAfter > view.limitBytes }
}

/** What the host knows of this device. */
export interface DeviceAbility {
  /** False: this browser cannot run such a model at all (no WebGPU, no WebAssembly SIMD, …). */
  supported?: boolean
  /** Bytes of memory the device has, when the browser says (`navigator.deviceMemory` × 1024³). */
  memoryBytes?: number
}

/**
 * A plain fit rule for a host with none of its own: `unsupported` when the browser cannot run it;
 * `unknown` when the browser does not say its memory; `too-big` when the model needs more than the
 * device has; `heavy` above half of it; `ok` otherwise. The need is `memoryBytes`, else the download.
 * A host with a better rule (the app's WebGPU limits) passes its own `fit`.
 */
export const deviceModelFitOf = (
  model: Pick<DeviceModelInfo, 'bytes' | 'memoryBytes'>,
  device: DeviceAbility,
): DeviceModelFit => {
  if (device.supported === false) return 'unsupported'
  const have = device.memoryBytes
  if (!have || !Number.isFinite(have) || have <= 0) return 'unknown'
  const need = bytesOf(model.memoryBytes) || bytesOf(model.bytes)
  if (need > have) return 'too-big'
  if (need > have / 2) return 'heavy'
  return 'ok'
}

/** What happens to a model, for a host that keeps the statuses with `deviceModelsReducer`. */
export type DeviceModelsAction =
  | { type: 'read'; statuses: Readonly<Record<string, DeviceModelStatus | undefined>> }
  | { type: 'start'; id: string; total?: number }
  | { type: 'progress'; id: string; loaded?: number; total?: number; progress?: number }
  | { type: 'done'; id: string; persistence?: DeviceModelPersistence }
  | { type: 'stopped'; id: string; partial?: boolean }
  | { type: 'failed'; id: string; error?: string; partial?: boolean }
  | { type: 'deleted'; id: string }
  | { type: 'persistence'; id: string; persistence: DeviceModelPersistence }

export type DeviceModelsStatuses = Readonly<Record<string, DeviceModelStatus | undefined>>

/**
 * The statuses through what happens to the models. Pure; the same object back when nothing
 * changes. Progress of a model that is not downloading is dropped (a late report after Stop).
 */
export const deviceModelsReducer = (
  state: DeviceModelsStatuses,
  action: DeviceModelsAction,
): DeviceModelsStatuses => {
  const at = (id: string) => state[id]
  const put = (id: string, status: DeviceModelStatus | undefined): DeviceModelsStatuses => {
    if (status === undefined) {
      if (!(id in state)) return state
      const { [id]: _gone, ...rest } = state
      return rest
    }
    return { ...state, [id]: status }
  }
  switch (action.type) {
    case 'read':
      return { ...action.statuses }
    case 'start':
      return put(action.id, {
        phase: 'downloading',
        loaded: 0,
        ...(action.total ? { total: action.total } : {}),
        progress: 0,
      })
    case 'progress': {
      const now = at(action.id)
      if (now?.phase !== 'downloading') return state
      return put(action.id, {
        ...now,
        ...(action.loaded !== undefined ? { loaded: action.loaded } : {}),
        ...(action.total !== undefined ? { total: action.total } : {}),
        ...(action.progress !== undefined ? { progress: clamp01(action.progress) } : {}),
      })
    }
    case 'done':
      return put(action.id, {
        phase: 'ready',
        ...(action.persistence ? { persistence: action.persistence } : {}),
      })
    case 'stopped':
      return put(action.id, { phase: action.partial ? 'partial' : 'stopped' })
    case 'failed':
      return put(action.id, {
        phase: action.partial ? 'partial' : 'failed',
        ...(action.error ? { error: action.error } : {}),
      })
    case 'deleted':
      return put(action.id, { phase: 'absent' })
    case 'persistence': {
      const now = at(action.id)
      if (!now || now.persistence === action.persistence) return state
      return put(action.id, { ...now, persistence: action.persistence })
    }
  }
}
