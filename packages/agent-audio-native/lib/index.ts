// @dudko.dev/agent-audio-native: the microphone, the loudspeaker and echo cancellation between
// them, for a Node or Electron host. This file is the loader of the native binary and its types;
// the sound itself is Rust (`src/`), built per system into `audio.node`.
import { createRequire } from 'node:module'
import path from 'node:path'

/** The rate of the microphone's frames: 16 kHz, mono. */
export const CAPTURE_RATE = 16_000
/** One frame of the microphone: 20 ms of 16-bit little-endian samples. */
export const FRAME_BYTES = 640
/** One frame with `tap`: the processed, the raw and the reference signal, side by side. */
export const TAP_FRAME_BYTES = FRAME_BYTES * 3

/** The systems a binary is built for, as Node's `<platform>-<arch>`. */
export const TARGETS = [
  'darwin-arm64',
  'darwin-x64',
  'win32-x64',
  'win32-arm64',
  'linux-x64',
  'linux-arm64',
] as const
export type AudioTarget = (typeof TARGETS)[number]

export interface AudioEngineOptions {
  /** Take what the loudspeaker plays out of what the microphone hears. Default on. */
  echoCancellation?: boolean
  /** Default on. */
  noiseSuppression?: boolean
  /** A device id of `listDevices()`; the system's default, and following it, when left out. */
  input?: string
  output?: string
  /**
   * Each frame is `TAP_FRAME_BYTES` long: the processed signal, what the microphone heard and
   * what was played, each `FRAME_BYTES`. For measuring, not for a conversation.
   */
  tap?: boolean
}

/** Why the devices could not be opened, or stopped working. */
export type AudioProblemKind =
  'permission-denied' | 'no-device' | 'no-host' | 'busy' | 'unsupported' | 'failed'

export interface AudioEvent {
  /** `started`: the devices are open. `device-changed`: the engine moved to other devices. */
  type: 'started' | 'device-changed' | 'failed'
  /** The names of the devices in use. */
  input?: string
  output?: string
  /** With `failed`. */
  kind?: AudioProblemKind | string
  message?: string
}

export interface AudioEngine {
  /**
   * Begin to open the microphone and the loudspeaker, and return at once: a system may take its
   * time (and some ask the person first). `onEvent` tells `started`, or `failed` with its `kind`,
   * and later what happens to the devices; `onFrame` gets each frame of the microphone
   * (`FRAME_BYTES`, or `TAP_FRAME_BYTES` with `tap`). Neither is called after `stop()`. Throws
   * only when no thread can be started (`audioProblemOf` reads the error).
   */
  start(
    options: AudioEngineOptions,
    onFrame: (frame: Uint8Array) => void,
    onEvent: (event: AudioEvent) => void,
  ): void
  /** Queue sound to play: 16-bit little-endian mono at `rate` (8000 to 48000). */
  play(pcm: Uint8Array, rate: number): void
  /** How much of what was queued since the last `silence()` has been played. */
  playedMs(): number
  /** How much is still waiting to be played. */
  queuedMs(): number
  /** Drop what is queued, at once. */
  silence(): void
  /** Fade what is playing out over `ms`, then drop the rest. */
  fadeOut(ms: number): void
  /**
   * Close both devices: the system's microphone indicator goes off. Waits half a second at most.
   * True: they are closed. False: the system takes longer, and closes them without you waiting.
   */
  stop(): boolean
}

export interface AudioDevice {
  id: string
  name: string
  input: boolean
  output: boolean
  defaultInput: boolean
  defaultOutput: boolean
}

/** What the native binary exports. */
export interface AudioBinding {
  AudioEngine: new () => AudioEngine
  listDevices(): AudioDevice[]
}

/** The target of a system, or `undefined` where no binary is built for it. */
export const targetOf = (
  platform: string = process.platform,
  arch: string = process.arch,
): AudioTarget | undefined => {
  const target = `${platform}-${arch}`
  return (TARGETS as readonly string[]).includes(target) ? (target as AudioTarget) : undefined
}

/** The npm package that carries a target's binary. */
export const packageOf = (target: AudioTarget): string => `@dudko.dev/agent-audio-native-${target}`

export type AudioLoadCode =
  /** No binary is built for this platform and processor. */
  | 'unsupported-target'
  /** The binary for this system is not installed (its optional package, or the folder named). */
  | 'not-installed'
  /** A library of the system the binary needs is missing (Linux: ALSA, `libasound.so.2`). */
  | 'missing-system-library'
  /** What was loaded is not this addon. */
  | 'invalid'
  | 'load-failed'

export class AudioLoadError extends Error {
  readonly code: AudioLoadCode
  /** `<platform>-<arch>` as asked. */
  readonly target: string
  constructor(code: AudioLoadCode, target: string, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause })
    this.name = 'AudioLoadError'
    this.code = code
    this.target = target
  }
}

export interface LoadAudioOptions {
  /** Default: this process's. */
  platform?: string
  arch?: string
  /**
   * A folder with `<platform>-<arch>/audio.node` in it, for a host that ships the binaries itself
   * (a bundled app, an extension). When given, only it is tried.
   */
  prebuildsDir?: string
  /** The `require` to load with. Default: one that resolves from this package. */
  require?: (id: string) => unknown
}

const isBinding = (value: unknown): value is AudioBinding =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as AudioBinding).AudioEngine === 'function' &&
  typeof (value as AudioBinding).listDevices === 'function'

const notFound = (error: unknown): boolean => {
  const code = (error as { code?: unknown } | undefined)?.code
  return code === 'MODULE_NOT_FOUND' || code === 'ENOENT'
}

/**
 * Load the binary for this system. Looks in `prebuildsDir` when one is given; otherwise in this
 * package's own `prebuilds/` (a checkout that built it) and then in the platform's package, which
 * npm installs beside this one. Throws an `AudioLoadError`; nothing is opened by loading.
 */
export const loadAudio = (options: LoadAudioOptions = {}): AudioBinding => {
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch
  const asked = `${platform}-${arch}`
  const target = targetOf(platform, arch)
  if (!target) {
    throw new AudioLoadError('unsupported-target', asked, `No audio binary is built for ${asked}.`)
  }
  const load = options.require ?? createRequire(import.meta.url)
  const places =
    options.prebuildsDir !== undefined
      ? [path.join(options.prebuildsDir, target, 'audio.node')]
      : [path.join('..', 'prebuilds', target, 'audio.node'), packageOf(target)]
  let missing: unknown
  for (const place of places) {
    let loaded: unknown
    try {
      loaded = load(place)
    } catch (error) {
      if (notFound(error)) {
        missing = error
        continue
      }
      const text = error instanceof Error ? error.message : ''
      if (/libasound/.test(text)) {
        throw new AudioLoadError(
          'missing-system-library',
          target,
          'The audio binary needs ALSA (libasound.so.2), which this system lacks.',
          error,
        )
      }
      throw new AudioLoadError(
        'load-failed',
        target,
        `The audio binary for ${target} could not be loaded.`,
        error,
      )
    }
    if (!isBinding(loaded)) {
      throw new AudioLoadError('invalid', target, `What was loaded for ${target} is not the addon.`)
    }
    return loaded
  }
  throw new AudioLoadError(
    'not-installed',
    target,
    `The audio binary for ${target} is not installed.`,
    missing,
  )
}

const KINDS: readonly AudioProblemKind[] = [
  'permission-denied',
  'no-device',
  'no-host',
  'busy',
  'unsupported',
  'failed',
]

/** The kind of what `start` threw (its message is `<kind>: <words>`); `failed` when unknown. */
export const audioProblemOf = (error: unknown): { kind: AudioProblemKind; detail: string } => {
  const text = error instanceof Error ? error.message : String(error)
  const found = /^([a-z-]{1,24}):\s*(.*)$/s.exec(text)
  const kind = found && (KINDS as readonly string[]).includes(found[1]!) ? found[1]! : 'failed'
  return { kind: kind as AudioProblemKind, detail: found ? found[2]! : text }
}
