/**
 * Recording from the microphone, for dictation through a model and for voice messages. No React:
 * a hook and the composer are built on it. The browser's `getUserMedia` and `MediaRecorder` can
 * be handed in (`RecordingDeps`), which is how the tests drive it.
 *
 * The rules it keeps:
 * - the permission is asked only by `startRecording` - call it from the person's tap;
 * - every track of the stream is stopped when the recording ends: stopped, cancelled, cut at its
 *   longest, or failed - the browser's "recording" indicator goes away;
 * - nothing is kept here: the audio is handed to the caller once, as a `Blob`.
 */

/** Why the microphone could not be used, as the composer says it (`micProblemLabel`). */
export type MicProblem =
  /** The person (or the browser, for this site) refused the permission. */
  | 'not-allowed'
  /** No microphone on the device (or none that fits). */
  | 'audio-capture'
  /** The microphone is held by another app (or the system refused to start it). */
  | 'busy'
  /** No recording here at all: no `mediaDevices` (an insecure page) or no `MediaRecorder`. */
  | 'unsupported'
  | 'failed'

/** An error of the microphone, with its `MicProblem`. */
export class MicError extends Error {
  readonly code: MicProblem
  constructor(code: MicProblem, message: string = code) {
    super(message)
    this.name = 'MicError'
    this.code = code
  }
}

/** What a recording gave: the bytes, their media type (no codec parameters) and how long it ran. */
export interface RecordedAudio {
  blob: Blob
  /** `audio/webm`, `audio/mp4` (Safari, iOS), `audio/ogg`... - the container, without `;codecs=`. */
  mediaType: string
  durationMs: number
}

/** The slice of `MediaRecorder` this module drives. */
export interface MediaRecorderLike {
  readonly mimeType: string
  readonly state: 'inactive' | 'recording' | 'paused'
  start(timeslice?: number): void
  stop(): void
  ondataavailable: ((event: { data: Blob }) => void) | null
  onstop: (() => void) | null
  onerror: ((event: unknown) => void) | null
}

export interface MediaRecorderConstructorLike {
  new (stream: MediaStream, options?: { mimeType?: string }): MediaRecorderLike
  isTypeSupported?(type: string): boolean
}

export interface RecordingDeps {
  /** Default: `navigator.mediaDevices.getUserMedia`. */
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>
  /** Default: the page's `MediaRecorder`. */
  MediaRecorder?: MediaRecorderConstructorLike
  /** Default: `Date.now`. */
  now?: () => number
}

/** The longest recording unless the caller says otherwise: five minutes. */
export const RECORDING_DEFAULT_MAX_MS = 5 * 60 * 1000

/**
 * The containers asked for, in order: Opus in WebM (Chrome, Edge, Firefox), AAC in MP4 (Safari -
 * iOS records nothing else), Opus in Ogg. Every one is a type the core transcribes and plays.
 */
export const RECORDING_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/ogg',
] as const

/** The first type the recorder takes, or undefined (the browser then picks its own). */
export const pickRecordingType = (
  isTypeSupported: ((type: string) => boolean) | undefined,
): string | undefined => {
  if (!isTypeSupported) return undefined
  for (const type of RECORDING_TYPES) {
    try {
      if (isTypeSupported(type)) return type
    } catch {
      /* a browser that throws for a type it does not know */
    }
  }
  return undefined
}

/**
 * A recorder's media type as a file's: the container without parameters, and the names browsers
 * use for the same thing brought to one (`audio/x-m4a`, `audio/m4a`, `video/mp4` from Safari →
 * `audio/mp4`; `video/webm` → `audio/webm`). Unknown or empty: `audio/webm`.
 */
export const audioTypeOf = (type: string | undefined): string => {
  const base = (type ?? '').toLowerCase().split(';')[0].trim()
  if (/^(audio|video)\/(mp4|x-m4a|m4a|aac-mp4)$/.test(base)) return 'audio/mp4'
  if (/^(audio|video)\/webm$/.test(base)) return 'audio/webm'
  if (base === 'audio/ogg' || base === 'application/ogg') return 'audio/ogg'
  if (base === 'audio/wav' || base === 'audio/x-wav' || base === 'audio/wave') return 'audio/wav'
  if (base === 'audio/mpeg' || base === 'audio/mp3') return 'audio/mpeg'
  if (base === 'audio/aac') return 'audio/aac'
  return 'audio/webm'
}

/** The file extension of an audio type (`audioTypeOf`'s): `webm`, `m4a`, `ogg`, `wav`, `mp3`, `aac`. */
export const audioExtensionOf = (type: string): string =>
  (
    ({
      'audio/mp4': 'm4a',
      'audio/ogg': 'ogg',
      'audio/wav': 'wav',
      'audio/mpeg': 'mp3',
      'audio/aac': 'aac',
    }) as Record<string, string>
  )[audioTypeOf(type)] ?? 'webm'

/** What a failed `getUserMedia` (or recorder) means, by the DOMException's name. */
export const micProblemOf = (err: unknown): MicProblem => {
  if (err instanceof MicError) return err.code
  const name = err && typeof err === 'object' ? String((err as { name?: unknown }).name) : ''
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError')
    return 'not-allowed'
  if (
    name === 'NotFoundError' ||
    name === 'OverconstrainedError' ||
    name === 'DevicesNotFoundError'
  )
    return 'audio-capture'
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError')
    return 'busy'
  if (name === 'NotSupportedError' || name === 'TypeError') return 'unsupported'
  return 'failed'
}

const defaults = (deps: RecordingDeps) => {
  const g = globalThis as unknown as {
    navigator?: { mediaDevices?: { getUserMedia?: RecordingDeps['getUserMedia'] } }
    MediaRecorder?: MediaRecorderConstructorLike
  }
  const devices = g.navigator?.mediaDevices
  return {
    getUserMedia:
      deps.getUserMedia ?? (devices?.getUserMedia ? devices.getUserMedia.bind(devices) : undefined),
    MediaRecorder: deps.MediaRecorder ?? g.MediaRecorder,
    now: deps.now ?? Date.now,
  }
}

/** Whether this browser can record at all (it does not ask for anything). */
export const recordingSupported = (deps: RecordingDeps = {}): boolean => {
  const d = defaults(deps)
  return Boolean(d.getUserMedia && d.MediaRecorder)
}

/** Stop every track of a stream: the microphone is let go. */
export const stopTracks = (stream: MediaStream | undefined): void => {
  for (const track of stream?.getTracks() ?? []) {
    try {
      track.stop()
    } catch {
      /* already stopped */
    }
  }
}

/** A recording under way. */
export interface Recording {
  /** When it started (the clock of `RecordingDeps.now`). */
  readonly startedAt: number
  /** Stop it and get the audio. The microphone is let go first. */
  stop(): Promise<RecordedAudio>
  /** Throw it away. The microphone is let go; `stop` then rejects. */
  cancel(): void
  /** Settles when the recording has ended, whichever way (the tracks are stopped by then). */
  readonly ended: Promise<void>
}

export interface StartRecordingOptions extends RecordingDeps {
  /** Cut it here (default `RECORDING_DEFAULT_MAX_MS`); `onLimit` is told, `stop` still gives the audio. */
  maxMs?: number
  onLimit?: () => void
}

/**
 * Ask for the microphone and start recording. Rejects with a `MicError` when the microphone
 * cannot be had (the permission refused, no device, held elsewhere, no recorder) - and then no
 * track is left running.
 */
export const startRecording = async (options: StartRecordingOptions = {}): Promise<Recording> => {
  const d = defaults(options)
  if (!d.getUserMedia || !d.MediaRecorder) throw new MicError('unsupported')
  let stream: MediaStream
  try {
    stream = await d.getUserMedia({ audio: true })
  } catch (err) {
    throw new MicError(micProblemOf(err))
  }
  let recorder: MediaRecorderLike
  try {
    const type = pickRecordingType(d.MediaRecorder.isTypeSupported?.bind(d.MediaRecorder))
    recorder = new d.MediaRecorder(stream, type ? { mimeType: type } : undefined)
  } catch (err) {
    stopTracks(stream)
    throw new MicError(micProblemOf(err) === 'failed' ? 'unsupported' : micProblemOf(err))
  }
  const startedAt = d.now()
  const chunks: Blob[] = []
  let cancelled = false
  let failure: MicError | undefined
  let settle: () => void = () => {}
  const ended = new Promise<void>((resolve) => (settle = resolve))
  let finish: ((audio: RecordedAudio) => void) | undefined
  let fail: ((err: Error) => void) | undefined
  const result = new Promise<RecordedAudio>((resolve, reject) => {
    finish = resolve
    fail = reject
  })
  // The promise is awaited only by `stop`; a cancelled recording rejects it unseen.
  result.catch(() => {})
  let limit: ReturnType<typeof setTimeout> | undefined
  const end = () => {
    stopTracks(stream)
    clearTimeout(limit)
    settle()
  }
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) chunks.push(event.data)
  }
  recorder.onerror = () => {
    failure = new MicError('failed')
    end()
    fail?.(failure)
  }
  recorder.onstop = () => {
    end()
    if (cancelled) return fail?.(new MicError('failed', 'cancelled'))
    if (failure) return fail?.(failure)
    const mediaType = audioTypeOf(recorder.mimeType || chunks[0]?.type)
    finish?.({
      blob: new Blob(chunks, { type: mediaType }),
      mediaType,
      durationMs: Math.max(0, d.now() - startedAt),
    })
  }
  const stopRecorder = () => {
    try {
      if (recorder.state !== 'inactive') recorder.stop()
      else recorder.onstop?.()
    } catch {
      recorder.onstop?.()
    }
  }
  const maxMs = options.maxMs ?? RECORDING_DEFAULT_MAX_MS
  limit = setTimeout(() => {
    stopRecorder()
    options.onLimit?.()
  }, maxMs)
  try {
    // Chunks every second: a recording cut short (a tab closed) has most of its audio.
    recorder.start(1000)
  } catch (err) {
    end()
    throw new MicError(micProblemOf(err) === 'failed' ? 'unsupported' : micProblemOf(err))
  }
  return {
    startedAt,
    ended,
    stop: () => {
      stopRecorder()
      return result
    },
    cancel: () => {
      cancelled = true
      chunks.length = 0
      stopRecorder()
      // Some recorders never fire `stop` after an error: the tracks go now in any case.
      end()
    },
  }
}
