/**
 * A voice activity detector for the browser, with no model and no dependency: the loudness of the
 * microphone, measured in an AudioWorklet, against the room's own noise. It hears speech, not who
 * speaks; where that is not enough, a host gives its own `VoiceActivityDetector` (Silero).
 */

import { keepRunning } from './audio-context.js'
import { ECHO_GATE_BANDS_HZ } from './echo-gate.js'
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
/** For the voice's own tone (60 to 400 Hz) the sound is looked at at about this rate. */
const VOICING_RATE = 8000
const VOICING_WINDOW_MS = 40
/** How alike the sound and itself one period before are: a breath or a hiss is far below. */
const VOICING_MIN = 0.45
/** And how much more alike than at a shorter distance: a low rumble only fades with it. */
const VOICING_RISE = 0.2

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
    this.step = Math.max(1, Math.round(sampleRate / ${VOICING_RATE}))
    this.rate = sampleRate / this.step
    this.ring = new Float32Array(Math.round((this.rate * ${VOICING_WINDOW_MS}) / 1000))
    this.part = 0
    this.taken = 0
    this.before = 0
    this.next = 0
    // The speech bands, for the echo gate: the filters of the library's createBandMeter.
    this.filters = ${JSON.stringify(ECHO_GATE_BANDS_HZ)}.map(([low, high]) => {
      const centre = Math.sqrt(low * high)
      const angle = (2 * Math.PI * centre) / sampleRate
      const alpha = (Math.sin(angle) * (high - low)) / (2 * centre)
      const b = high < sampleRate / 2 ? alpha / (1 + alpha) : 0
      const a1 = (-2 * Math.cos(angle)) / (1 + alpha)
      return { b, a1, a2: (1 - alpha) / (1 + alpha), z1: 0, z2: 0, sum: 0 }
    })
    this.idle = true
  }
  // Nothing of the sound heard before is kept: what the filters held of it dies away.
  forget() {
    this.sum = this.at = this.part = this.taken = this.before = this.next = 0
    this.ring.fill(0)
    for (const f of this.filters) f.z1 = f.z2 = f.sum = 0
  }
  // Whether what was heard last has a tone of a voice: it repeats after 1/400 to 1/60 of a second.
  voiced() {
    const size = this.ring.length
    const x = new Float32Array(size)
    for (let i = 0; i < size; i++) x[i] = this.ring[(this.next + i) % size]
    const longest = Math.min(size - 1, Math.ceil(this.rate / 60))
    const shortest = Math.floor(this.rate / 400)
    let dip = 1
    for (let lag = 1; lag <= longest; lag++) {
      let both = 0
      let one = 0
      let other = 0
      for (let i = lag; i < size; i++) {
        both += x[i] * x[i - lag]
        one += x[i] * x[i]
        other += x[i - lag] * x[i - lag]
      }
      const alike = both / Math.sqrt(one * other || 1)
      if (lag >= shortest && alike > ${VOICING_MIN} && alike - dip > ${VOICING_RISE}) return true
      dip = Math.min(dip, alike)
    }
    return false
  }
  process([input]) {
    const samples = input[0]
    // No source is connected (paused, or being opened again): nothing is heard, so nothing is
    // measured or posted.
    if (!samples) {
      if (!this.idle) this.forget()
      this.idle = true
      return true
    }
    this.idle = false
    for (let i = 0; i < 128; i++) {
      const value = samples[i]
      this.sum += value * value
      this.part += value
      for (const f of this.filters) {
        const out = f.b * value + f.z1
        f.z1 = f.z2 - f.a1 * out
        f.z2 = -f.b * value - f.a2 * out
        f.sum += out * out
      }
      if (++this.taken === this.step) {
        // The differences: a rumble or a hiss becomes noise with no tone, a voice keeps its own.
        const low = this.part / this.step
        this.ring[this.next] = low - this.before
        this.next = (this.next + 1) % this.ring.length
        this.before = low
        this.part = 0
        this.taken = 0
      }
      if (++this.at < this.size) continue
      this.port.postMessage({
        rms: Math.sqrt(this.sum / this.at),
        ms: (this.at * 1000) / sampleRate,
        end: currentTime + (i + 1) / sampleRate,
        voiced: this.voiced(),
        bands: this.filters.map((f) => f.sum / this.at),
      })
      for (const f of this.filters) f.sum = 0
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
          // Of a microphone that is not connected nothing is heard, also where a copy of the
          // worklet that a page serves still posts silence for it.
          if (run.closed || !run.source) return
          const { rms, ms, end, voiced, bands } = data as {
            rms: number
            ms: number
            end: number
            /** Absent, as `bands`, from an older copy of the worklet that a page serves. */
            voiced?: boolean
            bands?: number[]
          }
          const db = 20 * Math.log10(rms + 1e-10)
          // How long the frame waited to be handed over, and what the device held it.
          const lagMs = Math.max(0, (context.currentTime - end) * 1000) + capture
          onFrame({
            speech: speech(db, ms),
            ms,
            lagMs,
            level: levelOfDb(db),
            ...(voiced === undefined ? {} : { voiced }),
            ...(bands === undefined ? {} : { bands }),
          })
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
