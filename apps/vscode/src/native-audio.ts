// The microphone and the loudspeaker of a conversation by voice. A webview gets no microphone and
// the extension host has no audio API, so both are a native addon (`@dudko.dev/agent-audio-native`:
// capture, playback, and echo cancellation with the addon's own playback as the reference), loaded
// by platform from `dist/native/`. Where none matches or it does not load, the extension works as
// before and the voice buttons say why. The addon opens no connection and writes no file.
//
// No `vscode` here: tested in Node with a stand-in addon (`tests/native-audio.test.ts`).

import path from 'node:path'
import {
  AudioLoadError,
  CAPTURE_RATE,
  FRAME_BYTES,
  TARGETS,
  audioProblemOf,
  loadAudio,
  type AudioBinding,
  type AudioEngine,
  type AudioEngineOptions,
  type AudioEvent,
} from '@dudko.dev/agent-audio-native'

export { CAPTURE_RATE, FRAME_BYTES }
/** The library's names, as this extension has called them. */
export type NativeEngineOptions = AudioEngineOptions
export type NativeAudioEvent = AudioEvent
export type NativeEngine = AudioEngine
export type NativeAudioAddon = AudioBinding
/** The systems a prebuilt addon ships for, as `<platform>-<arch>` of Node. */
export const NATIVE_TARGETS = TARGETS

export type NativeLoad = { addon: NativeAudioAddon } | { reason: string }

/**
 * Load the addon for this system: `<dir>/<platform>-<arch>/audio.node`, the library's loader
 * pointed at the folder this build ships. Never throws - a missing or broken binary is a reason
 * in words, never the system's own text.
 */
export const loadNativeAudio = (o: {
  dir: string
  platform: string
  arch: string
  /** Where the extension runs: on a remote machine there is no microphone of the person's. */
  remote?: boolean
  require: (path: string) => unknown
}): NativeLoad => {
  if (o.remote) {
    return {
      reason:
        'Voice needs the microphone of the computer you sit at, and this window runs the extension on a remote machine.',
    }
  }
  const target = `${o.platform}-${o.arch}`
  try {
    return {
      addon: loadAudio({
        prebuildsDir: o.dir,
        platform: o.platform,
        arch: o.arch,
        require: o.require,
      }),
    }
  } catch (err) {
    switch (err instanceof AudioLoadError ? err.code : 'load-failed') {
      case 'unsupported-target':
        return { reason: `Voice is not built for this system (${target}).` }
      case 'not-installed':
        return { reason: `This build has no audio module for this system (${target}).` }
      case 'missing-system-library':
        return { reason: 'The audio module needs ALSA (libasound2), which this system lacks.' }
      case 'invalid':
        return { reason: 'The audio module of this build cannot be used.' }
      default:
        return { reason: 'The audio module of this build could not be loaded on this system.' }
    }
  }
}

/** Why the devices did not open, in words for the person - never the system's own text. */
export const audioProblem = (err: unknown): { kind: string; message: string } => {
  const { kind } = audioProblemOf(err)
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

/**
 * Whether this build carries the module for this system, by the file alone: nothing is loaded.
 * Where it does not (or the extension runs far from the person's microphone), voice is not
 * offered at all.
 */
export const carriesNativeAudio = (o: {
  dir: string
  platform: string
  arch: string
  remote?: boolean
  exists: (path: string) => boolean
}): boolean => {
  const target = `${o.platform}-${o.arch}`
  return (
    !o.remote &&
    (NATIVE_TARGETS as readonly string[]).includes(target) &&
    o.exists(path.join(o.dir, target, 'audio.node'))
  )
}

/** A system that has not opened the devices after this long is given up (ms). */
export const OPEN_LIMIT_MS = 20_000
/** How often a session is told the position (ms). */
export const POSITION_MS = 50
/** Sound one session may have waiting (ms): a page gone wrong cannot fill the memory. */
export const QUEUE_MAX_MS = 10 * 60 * 1000

export interface VoiceAudio {
  /** Why the module did not load, once it was tried; asking loads nothing. */
  problem: () => string | undefined
  /**
   * Open the microphone and the loudspeaker for one session. Another session that was open is
   * ended first (one conversation at a time). The outcome is told through `sink.state` - possibly
   * before `open` returns.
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
  setTimeout?: (run: () => void, ms: number) => unknown
  clearTimeout?: (handle: unknown) => void
}): VoiceAudio => {
  const every = deps.setInterval ?? ((run, ms) => setInterval(run, ms))
  const clear = deps.clearInterval ?? ((h) => clearInterval(h as NodeJS.Timeout))
  const later = deps.setTimeout ?? ((run, ms) => setTimeout(run, ms))
  const forget = deps.clearTimeout ?? ((h) => clearTimeout(h as NodeJS.Timeout))
  let loaded: NativeLoad | undefined
  const load = (): NativeLoad => (loaded ??= deps.load())
  let current: { end: (state: VoiceAudioState) => void } | undefined

  return {
    problem: () => (loaded && 'reason' in loaded ? loaded.reason : undefined),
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
      let started = false
      let clip = -1
      let timer: unknown
      let limit: unknown
      const end = (state: VoiceAudioState): void => {
        if (!open) return
        open = false
        if (current === me) current = undefined
        if (timer !== undefined) clear(timer)
        if (limit !== undefined) forget(limit)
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
              if (event.type === 'started') {
                started = true
                if (limit !== undefined) forget(limit)
                limit = undefined
              }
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
      // (A binding may tell its outcome inside `start`.)
      if (!open) return closedSession
      current = me
      if (!started) {
        limit = later(() => {
          const problem = audioProblem('failed: no answer')
          end({ state: 'failed', kind: problem.kind, error: problem.message })
        }, OPEN_LIMIT_MS)
      }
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
