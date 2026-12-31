/**
 * A voice activity detector for the browser, with no model and no dependency: the loudness of the
 * microphone, measured in an AudioWorklet, against the room's own noise. It hears speech, not who
 * speaks; where that is not enough, a host gives its own `VoiceActivityDetector` (Silero).
 */

import { keepRunning } from './audio-context.js'
import type { VoiceActivityDetector, VoiceFrame } from './endpointer.js'
import { levelOfDb } from './level.js'
import { MicError, micProblemOf, startRecording, type Recording } from './record.js'

export interface EnergyVadOptions {
  /** Speech is this much louder than the noise, in dB (default 10). */
  thresholdDb?: number
  /** Below this nothing is speech, however quiet the room (dBFS, default -55). */
  minDb?: number
}

export interface BrowserVoiceDetectorOptions extends EnergyVadOptions {
  /**
   * The microphone (default: `getUserMedia` with echo cancellation, noise suppression and gain
   * control). Its tracks are stopped at the end: hand out a clone of a stream you keep. Without
   * echo cancellation the agent hears itself and stops.
   */
  getStream?: () => Promise<MediaStream>
  /**
   * Where your page serves `VOICE_DETECTOR_WORKLET`. Needed only when its
   * Content-Security-Policy has no `blob:` for scripts; by default it is loaded from a `blob:` URL.
   */
  workletUrl?: string
}

export interface BrowserVoiceDetector extends VoiceActivityDetector {
  /**
   * A recording of the detector's own microphone, for the chained transport's `record`: one
   * `getUserMedia` for both. Only while the detector runs.
   */
  record: () => Promise<Recording>
}

/** Measured in pieces of this. */
const FRAME_MS = 20
/** The noise is the quietest sound of the last `WINDOWS` windows: speech has pauses in it. */
const WINDOW_MS = 500
const WINDOWS = 8
/** A room is never taken to be louder: somebody speaking from the first moment is heard. */
const MAX_NOISE_DB = -30
/** Digital silence (nothing captured yet) says nothing of the room. */
const NO_SOUND_DB = -100
/** Once speech, it stays speech down to this much below what started it. */
const HOLD_DB = 4

/**
 * Speech or not, frame by frame: louder than the noise floor by `thresholdDb`. The floor is the
 * minimum of the last four seconds, so it falls at once and rises to a new steady noise (a fan).
 */
export const createEnergyVad = (options: EnergyVadOptions = {}) => {
  const above = options.thresholdDb ?? 10
  const min = options.minDb ?? -55
  const windows: number[] = []
  let quietest = Infinity
  let elapsed = 0
  let speaking = false
  return (db: number, ms: number): boolean => {
    if (db > NO_SOUND_DB) quietest = Math.min(quietest, db)
    const floor = Math.min(quietest, ...windows)
    elapsed += ms
    if (elapsed >= WINDOW_MS) {
      if (quietest !== Infinity) windows.push(quietest)
      if (windows.length > WINDOWS) windows.shift()
      quietest = Infinity
      elapsed = 0
    }
    const start = Math.max(Math.min(floor, MAX_NOISE_DB) + above, min)
    speaking = db >= (speaking ? start - HOLD_DB : start)
    return speaking
  }
}

/** The AudioWorklet that measures the microphone's loudness; for `workletUrl`. */
export const VOICE_DETECTOR_WORKLET = `registerProcessor('dd-voice-detector', class extends AudioWorkletProcessor {
  constructor() {
    super()
    this.size = Math.round((sampleRate * ${FRAME_MS}) / 1000)
    this.sum = 0
    this.at = 0
  }
  process([input]) {
    const samples = input[0]
    for (let i = 0; i < 128; i++) {
      const value = samples ? samples[i] : 0
      this.sum += value * value
      if (++this.at < this.size) continue
      this.port.postMessage({
        rms: Math.sqrt(this.sum / this.at),
        ms: (this.at * 1000) / sampleRate,
        end: currentTime + (i + 1) / sampleRate,
      })
      this.sum = 0
      this.at = 0
    }
    return true
  }
})
`

/** `echoCancellation: 'all'` also takes out what other tabs and apps play, where it is known. */
const microphone = async (): Promise<MediaStream> => {
  const media = globalThis.navigator?.mediaDevices
  if (!media?.getUserMedia) throw new MicError('unsupported')
  const ask = (echoCancellation: unknown) =>
    media.getUserMedia({
      audio: {
        echoCancellation: echoCancellation as boolean,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    })
  // A browser that knows only yes or no takes the word as yes; one that refuses it is asked again.
  return ask('all').catch((err: { name?: string }) => {
    if (err?.name === 'TypeError' || err?.name === 'OverconstrainedError') return ask(true)
    throw err
  })
}

interface Run {
  stream: Promise<MediaStream>
  context: AudioContext
  closed: boolean
  /** Counts `pause` and `resume`: a stream asked for before one of them is let go. */
  turn: number
  paused: boolean
  /** Feeds the measuring node from a stream, once it is there. */
  connect?: (media: MediaStream) => void
  source?: MediaStreamAudioSourceNode
}

const stopStream = (stream: Promise<MediaStream>) =>
  void stream.then(
    (s) => s.getTracks().forEach((track) => track.stop()),
    () => {},
  )

export const createBrowserVoiceDetector = (
  options: BrowserVoiceDetectorOptions = {},
): BrowserVoiceDetector => {
  let current: Run | undefined

  const release = (run: Run) => {
    if (run.closed) return
    run.closed = true
    // Also a stream that is given only after this.
    stopStream(run.stream)
    if (run.context.state !== 'closed') void run.context.close().catch(() => {})
  }

  return {
    async start(onFrame: (frame: VoiceFrame) => void, onError: (err: unknown) => void) {
      if (current) throw new Error('The voice detector is already running')
      // In the tap's own task: a context made later stays silent on iOS.
      const context = new AudioContext({ latencyHint: 'interactive' })
      context.resume().catch(() => {})
      const stream = (options.getStream ?? microphone)()
      stream.catch(() => {})
      const run: Run = { stream, context, closed: false, turn: 0, paused: false }
      current = run
      const closed = () => run.closed
      try {
        const media = await stream.catch((err) => {
          throw err instanceof MicError ? err : new MicError(micProblemOf(err))
        })
        if (run.closed) return
        const url =
          options.workletUrl ??
          URL.createObjectURL(new Blob([VOICE_DETECTOR_WORKLET], { type: 'text/javascript' }))
        try {
          await context.audioWorklet.addModule(url)
        } finally {
          if (!options.workletUrl) URL.revokeObjectURL(url)
        }
        if (run.closed) return
        const node = new AudioWorkletNode(context, 'dd-voice-detector', {
          channelCount: 1,
          channelCountMode: 'explicit',
        })
        const speech = createEnergyVad(options)
        let capture = 0
        node.port.onmessage = ({ data }) => {
          if (run.closed) return
          const { rms, ms, end } = data as { rms: number; ms: number; end: number }
          const db = 20 * Math.log10(rms + 1e-10)
          // How long the frame waited to be handed over, and what the device held it.
          const lagMs = Math.max(0, (context.currentTime - end) * 1000) + capture
          onFrame({ speech: speech(db, ms), ms, lagMs, level: levelOfDb(db) })
        }
        run.connect = (from) => {
          const [track] = from.getAudioTracks()
          // What the device holds the sound back before the page gets it, where it says.
          capture = ((track?.getSettings?.() as { latency?: number })?.latency ?? 0) * 1000
          run.source = context.createMediaStreamSource(from)
          run.source.connect(node)
          const turn = run.turn
          track?.addEventListener('ended', () => {
            if (!run.closed && run.turn === turn)
              onError(new MicError('failed', 'The microphone was lost'))
          })
        }
        if (!run.paused) run.connect(media)
        // It writes silence; a node that leads nowhere may not run.
        node.connect(context.destination)
        await keepRunning([context], { closed, onLost: onError })
      } catch (err) {
        release(run)
        if (current === run) current = undefined
        throw err
      }
    },
    stop() {
      if (current) release(current)
      current = undefined
    },
    pause() {
      const run = current
      if (!run || run.paused) return
      run.paused = true
      run.turn++
      run.source?.disconnect()
      run.source = undefined
      stopStream(run.stream)
    },
    async resume() {
      const run = current
      if (!run || !run.paused) return
      run.paused = false
      const turn = ++run.turn
      const stream = (options.getStream ?? microphone)()
      run.stream = stream
      const media = await stream.catch((err) => {
        throw err instanceof MicError ? err : new MicError(micProblemOf(err))
      })
      // Paused or stopped again while it was asked for.
      if (run.closed || run.turn !== turn) return stopStream(stream)
      run.connect?.(media)
    },
    record() {
      const run = current
      if (!run) return Promise.reject(new MicError('failed', 'The voice detector is not running'))
      return startRecording({
        getUserMedia: async () => {
          const stream = await run.stream
          if (run.closed) throw new MicError('failed', 'The voice detector is not running')
          return stream.clone()
        },
      })
    },
  }
}
