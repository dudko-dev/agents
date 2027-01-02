// The microphone and the loudspeaker of a conversation by voice. A webview gets no microphone and
// the extension host has no audio API, so both are a native addon (`packages/agent-audio-native`:
// capture, playback, and echo cancellation with the addon's own playback as the reference), loaded
// by platform from `dist/native/`. Where none matches or it does not load, the extension works as
// before and the voice buttons say why. The addon opens no connection and writes no file.
//
// No `vscode` here: tested in Node with a stand-in addon (`tests/native-audio.test.ts`).

/** One 20 ms frame of the microphone: 16 kHz mono, 16-bit little-endian. */
export const FRAME_BYTES = 640
export const CAPTURE_RATE = 16_000

export interface NativeEngineOptions {
  echoCancellation?: boolean
  noiseSuppression?: boolean
  input?: string
  output?: string
  /** Each frame carries the processed, the raw and the reference signal (the self-test). */
  tap?: boolean
}

export interface NativeAudioEvent {
  type: 'started' | 'device-changed' | 'failed'
  input?: string
  output?: string
  kind?: string
  message?: string
}

/** The addon's engine (`packages/agent-audio-native/src/node.rs`). */
export interface NativeEngine {
  /** Throws `<kind>: <message>` when the devices cannot be opened. */
  start(
    options: NativeEngineOptions,
    onFrame: (frame: Uint8Array) => void,
    onEvent: (event: NativeAudioEvent) => void,
  ): void
  /** Queue sound: 16-bit little-endian mono at `rate`. */
  play(pcm: Uint8Array, rate: number): void
  playedMs(): number
  queuedMs(): number
  silence(): void
  fadeOut(ms: number): void
  stop(): void
}

export interface NativeAudioAddon {
  AudioEngine: new () => NativeEngine
  listDevices(): {
    id: string
    name: string
    input: boolean
    output: boolean
    defaultInput: boolean
    defaultOutput: boolean
  }[]
}

/** The systems a prebuilt addon ships for, as `<platform>-<arch>` of Node. */
export const NATIVE_TARGETS = [
  'darwin-arm64',
  'darwin-x64',
  'win32-x64',
  'win32-arm64',
  'linux-x64',
  'linux-arm64',
] as const

export type NativeLoad = { addon: NativeAudioAddon } | { reason: string }

const isAddon = (v: unknown): v is NativeAudioAddon =>
  typeof v === 'object' &&
  v !== null &&
  typeof (v as NativeAudioAddon).AudioEngine === 'function' &&
  typeof (v as NativeAudioAddon).listDevices === 'function'

/**
 * Load the addon for this system: `<dir>/<platform>-<arch>/audio.node`. Never throws - a missing
 * or broken binary is a reason in words.
 */
export const loadNativeAudio = (o: {
  dir: string
  platform: string
  arch: string
  /** Where the extension runs: on a remote machine there is no microphone of the person's. */
  remote?: boolean
  require: (path: string) => unknown
  join: (...parts: string[]) => string
}): NativeLoad => {
  if (o.remote) {
    return {
      reason:
        'Voice needs the microphone of the computer you sit at, and this window runs the extension on a remote machine.',
    }
  }
  const target = `${o.platform}-${o.arch}`
  if (!(NATIVE_TARGETS as readonly string[]).includes(target)) {
    return { reason: `Voice is not built for this system (${target}).` }
  }
  try {
    const addon = o.require(o.join(o.dir, target, 'audio.node'))
    if (!isAddon(addon)) return { reason: 'The audio module of this build cannot be used.' }
    return { addon }
  } catch (err) {
    const code = (err as { code?: unknown } | undefined)?.code
    if (code === 'MODULE_NOT_FOUND' || code === 'ENOENT') {
      return { reason: `This build has no audio module for this system (${target}).` }
    }
    const text = err instanceof Error ? err.message : ''
    // Linux: the system's sound library is not installed.
    if (/libasound/.test(text)) {
      return { reason: 'The audio module needs ALSA (libasound2), which this system lacks.' }
    }
    return { reason: 'The audio module of this build could not be loaded on this system.' }
  }
}

/** Why the devices did not open, in words for the person - never the system's own text. */
export const audioProblem = (err: unknown): { kind: string; message: string } => {
  const text = err instanceof Error ? err.message : String(err)
  const kind = /^([a-z-]{1,24}):/.exec(text)?.[1] ?? 'failed'
  switch (kind) {
    case 'permission-denied':
      return {
        kind,
        message:
          "The system does not let Visual Studio Code use the microphone. Allow it in the system's privacy settings, then try again.",
      }
    case 'no-device':
      return { kind, message: 'No microphone or no loudspeaker was found on this computer.' }
    case 'no-host':
      return { kind, message: 'This system has no sound service the extension can use.' }
    case 'busy':
      return { kind, message: 'The microphone or the loudspeaker is held by another program.' }
    case 'unsupported':
      return {
        kind,
        message: 'The microphone or the loudspeaker has a format that is not handled.',
      }
    default:
      return { kind: 'failed', message: 'The microphone could not be opened.' }
  }
}

/** What a voice session is told. */
export interface VoiceAudioSink {
  frame: (pcm: Uint8Array) => void
  state: (state: VoiceAudioState) => void
  /** How far the clip being played is, a few times a second. */
  position: (clip: number, playedMs: number, queuedMs: number) => void
}

export type VoiceAudioState =
  | { state: 'started'; input?: string; output?: string }
  | { state: 'device-changed'; input?: string; output?: string }
  | { state: 'stopped' }
  | { state: 'failed'; kind: string; error: string }

export interface VoiceAudioSession {
  /**
   * A piece of clip `clip`; the first piece of a new clip ends whatever sounded before it.
   * `false`: this session is over.
   */
  play: (clip: number, pcm: Uint8Array, rate: number) => boolean
  /** Stop what sounds: at once, or dying away over `fadeMs`. */
  silence: (fadeMs?: number) => void
  close: () => void
}

/** How often a session is told the position (ms). */
export const POSITION_MS = 50
/** Sound one session may have waiting (ms): a page gone wrong cannot fill the memory. */
export const QUEUE_MAX_MS = 10 * 60 * 1000

export interface VoiceAudio {
  /** Why there is no voice here; `undefined` when there is. */
  unavailable: () => string | undefined
  /**
   * Open the microphone and the loudspeaker for one session. Another session that was open is
   * ended first (one conversation at a time). The outcome is told through `sink.state`.
   */
  open: (sink: VoiceAudioSink, options?: NativeEngineOptions) => VoiceAudioSession
  /** Whether a session holds the microphone now. */
  active: () => boolean
  dispose: () => void
}

export const createVoiceAudio = (deps: {
  /** Called at the first use, once (never at activation). */
  load: () => NativeLoad
  setInterval?: (run: () => void, ms: number) => unknown
  clearInterval?: (handle: unknown) => void
}): VoiceAudio => {
  const every = deps.setInterval ?? ((run, ms) => setInterval(run, ms))
  const clear = deps.clearInterval ?? ((h) => clearInterval(h as NodeJS.Timeout))
  let loaded: NativeLoad | undefined
  const load = (): NativeLoad => (loaded ??= deps.load())
  let current: { end: (state: VoiceAudioState) => void } | undefined

  return {
    unavailable: () => {
      const l = load()
      return 'reason' in l ? l.reason : undefined
    },
    active: () => current !== undefined,
    open: (sink, options = {}) => {
      current?.end({ state: 'stopped' })
      const l = load()
      const closedSession: VoiceAudioSession = {
        play: () => false,
        silence: () => {},
        close: () => {},
      }
      if ('reason' in l) {
        sink.state({ state: 'failed', kind: 'unavailable', error: l.reason })
        return closedSession
      }
      let engine: NativeEngine
      let open = true
      let clip = -1
      let timer: unknown
      const end = (state: VoiceAudioState): void => {
        if (!open) return
        open = false
        if (current === me) current = undefined
        if (timer !== undefined) clear(timer)
        try {
          engine.stop()
        } catch {
          /* already stopped */
        }
        sink.state(state)
      }
      const me = { end }
      try {
        engine = new l.addon.AudioEngine()
        engine.start(
          {
            echoCancellation: options.echoCancellation ?? true,
            noiseSuppression: options.noiseSuppression ?? true,
            ...(options.input ? { input: options.input } : {}),
            ...(options.output ? { output: options.output } : {}),
            ...(options.tap ? { tap: true } : {}),
          },
          (frame) => {
            if (open) sink.frame(frame)
          },
          (event) => {
            if (!open) return
            if (event.type === 'failed') {
              const problem = audioProblem(`${event.kind ?? 'failed'}: lost`)
              end({ state: 'failed', kind: problem.kind, error: problem.message })
            } else {
              sink.state({
                state: event.type,
                ...(event.input ? { input: event.input.slice(0, 200) } : {}),
                ...(event.output ? { output: event.output.slice(0, 200) } : {}),
              })
            }
          },
        )
      } catch (err) {
        const problem = audioProblem(err)
        sink.state({ state: 'failed', kind: problem.kind, error: problem.message })
        return closedSession
      }
      current = me
      timer = every(() => {
        if (open && clip >= 0) sink.position(clip, engine.playedMs(), engine.queuedMs())
      }, POSITION_MS)
      return {
        play: (id, pcm, rate) => {
          if (!open) return false
          if (id !== clip) {
            // A new clip: what sounded before it is over, and the count starts again.
            engine.silence()
            clip = id
          }
          if (engine.queuedMs() > QUEUE_MAX_MS) return true
          engine.play(pcm, rate)
          return true
        },
        silence: (fadeMs) => {
          if (!open) return
          if (fadeMs && fadeMs > 0) engine.fadeOut(Math.min(fadeMs, 2000))
          else engine.silence()
          clip = -1
        },
        close: () => end({ state: 'stopped' }),
      }
    },
    dispose: () => current?.end({ state: 'stopped' }),
  }
}
