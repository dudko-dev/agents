/**
 * Whether what the microphone hears while an answer is read aloud is that answer come back (an
 * echo) or the person: what is played is the reference. Pure: no DOM, no clock, no chance; fed one
 * frame at a time, the microphone and the reference in the same speech bands.
 *
 * IT FAILS CLOSED: what the gate cannot explain is not a voice. It says `voice` only when nothing
 * was played for longer than the sound could be on its way, or when it can account for the echo: a
 * delay found (`maxLagMs` at most) and how loud the echo comes back learned from it, or no echo at
 * all, proven by a microphone that stayed quiet for longer than any loudspeaker is late
 * (`longestDelayMs`) after the reference sounded. The proof is for one reading, and ends the
 * moment something follows the reference. Acoustics can still be wrong: whoever uses the gate turns
 * the reference down and asks whether the microphone followed (`probe`), and may only STOP the
 * reading on the gate's word - nothing heard while it sounds is to be taken for the person's words.
 *
 * `agent-flutter`'s `echo_gate.dart` is the same, line by line: change them together.
 */

/** The speech bands both sides are measured in, Hz. */
export const ECHO_GATE_BANDS_HZ: readonly (readonly [number, number])[] = [
  [300, 600],
  [600, 1200],
  [1200, 2200],
  [2200, 3400],
]
/** The length of a frame. */
export const ECHO_GATE_FRAME_MS = 20
/** The latest echo the gate takes: later than this it cannot explain it. */
export const ECHO_GATE_MAX_LAG_MS = 600
/**
 * No loudspeaker is later than this. The delay is looked for up to here, and only a microphone
 * that stayed quiet this long after the reference sounded says that there is no echo.
 */
export const ECHO_GATE_LONGEST_DELAY_MS = 2500
/** So much of the reference (loud, in all) must have sounded before that quiet. */
export const ECHO_GATE_PROOF_MS = 500
/** The reference silent this long is a pause: that nothing comes back, shown before it, does not
 * shorten the wait after what is read after it. */
export const ECHO_GATE_PAUSE_MS = 700
/** The stretch that says whether sound follows the reference at some delay. */
export const ECHO_GATE_FOLLOW_MS = 1000
/** This alike over that stretch, it follows it. */
export const ECHO_GATE_FOLLOW_CORRELATION = 0.9
/** The stretch of the two envelopes the delay is found in. */
export const ECHO_GATE_LAG_WINDOW_MS = 2000
/** Two envelopes this alike (-1 to 1) give the delay. */
export const ECHO_GATE_LOCK_CORRELATION = 0.6
/** Another delay is taken only when its envelopes are this much more alike. */
export const ECHO_GATE_LAG_STEP = 0.05
/** The last stretch a frame is judged by. */
export const ECHO_GATE_CORRELATION_MS = 600
/** This alike at the delay found, what is heard is taken for the reference. */
export const ECHO_GATE_ECHO_CORRELATION = 0.75
/** This alike at any delay, it is the reference: the delay has changed. */
export const ECHO_GATE_SURE_CORRELATION = 0.92
/** What must be heard of the echo before anything louder than it may be a voice. */
export const ECHO_GATE_LEARN_MS = 400
/** The reference is looked at this far around the delay: a player's position is not exact. */
export const ECHO_GATE_JITTER_MS = 60
/** How fast the echo of a room dies away. */
export const ECHO_GATE_TAIL_DB_PER_S = 100
/** A voice is never quieter than this, dBFS. */
export const ECHO_GATE_MIN_DB = -55
/** And is this far above the room's noise. */
export const ECHO_GATE_NOISE_MARGIN_DB = 9
/** A room's noise in one band is never taken to be louder, dBFS. */
export const ECHO_GATE_MAX_NOISE_DB = -45
/** A voice is this far above the echo expected... */
export const ECHO_GATE_MARGIN_DB = 6
/** ...in this many bands at least. */
export const ECHO_GATE_LOUDER_BANDS = 2
/** For this long before it is a voice: a knock or a breath drawn is not. */
export const ECHO_GATE_SUSTAIN_MS = 200
/** Of which this much has the tone of a voice, where the detector tells (`voiced`). */
export const ECHO_GATE_VOICED_MS = 60
/** Once a voice, it stays one over pauses this long. */
export const ECHO_GATE_HOLD_MS = 400
/** Below this the reference is silent, dBFS. */
export const ECHO_GATE_SILENT_DB = -70
/** An envelope that varies less than this of its mean (both squared) says nothing of being alike. */
export const ECHO_GATE_STEADY = 0.04
/** So long must what is above the echo expected surely be the reference to be learned from. */
export const ECHO_GATE_RISE_MS = 300
/** A probe is judged on at least this much sound after the reference was turned down... */
export const ECHO_GATE_PROBE_MS = 200
/** ...and on this much at most; then it cannot be told. */
export const ECHO_GATE_PROBE_MOST_MS = 1000
/** `bargeIn: 'auto'`: how often a reading may be turned down for what then proves to be the reading
 * itself before the microphone is closed over readings for the rest of the session. */
export const ECHO_GATE_STRIKES = 2
/** A strike is forgotten after this many readings in a row without one. */
export const ECHO_GATE_STRIKE_READINGS = 3
/** `bargeIn: 'auto'`: the volume of a reading while the gate looks whether the microphone follows. */
export const ECHO_GATE_DUCK_VOLUME = 0.25

/** Digital silence (nothing captured yet) says nothing of the room. */
const NO_SOUND_DB = -100
const NOISE_WINDOW_MS = 500
const NOISE_WINDOWS = 8
/** The delay is looked for again every this many frames. */
const LAG_EVERY = 5
/**
 * A delay later than any taken is believed once it was found so many times in a row, on a reference
 * that sounded for so long where it is compared: where a voice much louder than the echo begins,
 * the beginning of a reading looks like it at some delay for a moment.
 */
const LATER_SEARCHES = 3
/** The delay is looked for on a reference that sounded for this long. */
const SEARCH_SOUND_MS = 500
/** How fast the learned echo goes up and down, per frame. */
const UP = 0.3
const DOWN = 0.02
/** Frames further apart than this more than their length: some are missing. */
const GAP_MS = 100
/** For this long after frames were missing, and at the start, the sound says nothing of the room:
 * a microphone that has just been opened comes up from silence. */
const FLOOR_AFTER_MS = 200
/** What the room and a loudspeaker add after a delay before the reference is gone. */
const DECAY_MS = 200
/** A proof goes by a reference that is this far above silence, dB. */
const LOUD_REF_DB = 20
/** Of the sound before a probe, what is this recent. */
const BEFORE_MS = 400
/** Of the sound after a probe, so much must still be the gate's voice to be the person. */
const STILL_MS = 100

export interface EchoGateOptions {
  /** `ECHO_GATE_MAX_LAG_MS`, 600. */
  maxLagMs?: number
  /** `ECHO_GATE_LONGEST_DELAY_MS`, 2500. */
  longestDelayMs?: number
  /** `ECHO_GATE_LAG_WINDOW_MS`, 2000. */
  lagWindowMs?: number
  /** `ECHO_GATE_LOCK_CORRELATION`, 0.6. */
  lockCorrelation?: number
  /** `ECHO_GATE_LAG_STEP`, 0.05. */
  lagStep?: number
  /** `ECHO_GATE_CORRELATION_MS`, 600. */
  correlationMs?: number
  /** `ECHO_GATE_ECHO_CORRELATION`, 0.75. */
  echoCorrelation?: number
  /** `ECHO_GATE_SURE_CORRELATION`, 0.92. */
  sureCorrelation?: number
  /** `ECHO_GATE_LEARN_MS`, 400. */
  learnMs?: number
  /** `ECHO_GATE_JITTER_MS`, 60. */
  jitterMs?: number
  /** `ECHO_GATE_TAIL_DB_PER_S`, 100. */
  tailDbPerS?: number
  /** `ECHO_GATE_MIN_DB`, -55. */
  minDb?: number
  /** `ECHO_GATE_NOISE_MARGIN_DB`, 9. */
  noiseMarginDb?: number
  /** `ECHO_GATE_MAX_NOISE_DB`, -45. */
  maxNoiseDb?: number
  /** `ECHO_GATE_MARGIN_DB`, 6. */
  marginDb?: number
  /** `ECHO_GATE_LOUDER_BANDS`, 2. */
  louderBands?: number
  /** `ECHO_GATE_SUSTAIN_MS`, 200. */
  sustainMs?: number
  /** `ECHO_GATE_VOICED_MS`, 60. */
  voicedMs?: number
  /** `ECHO_GATE_HOLD_MS`, 400. */
  holdMs?: number
  /** `ECHO_GATE_SILENT_DB`, -70. */
  silentDb?: number
  /** `ECHO_GATE_STEADY`, 0.04. */
  steady?: number
  /** `ECHO_GATE_RISE_MS`, 300. */
  riseMs?: number
}

export interface EchoGateFrame {
  /** Its length. */
  ms: number
  /** When it ended, on a monotonic clock in ms: a jump says that frames are missing. */
  at: number
  /** The microphone's mean square in each band. */
  mic: ArrayLike<number>
  /** The same of what was played at that moment; absent: nothing was. */
  ref?: ArrayLike<number>
  /** What was played at that moment cannot be told (the player does not say where it is). */
  unknown?: boolean
  /** The microphone's sound has the tone of a voice (`VoiceFrame.voiced`). */
  voiced?: boolean
}

/** Of one frame: the reference come back, nothing, or the person. */
export type EchoGateVerdict = 'echo' | 'silence' | 'voice'

/** Of the sound before and after the reference was turned down: it followed, or it did not. */
export type EchoGateProbe = 'person' | 'echo'

export interface EchoGate {
  push(frame: EchoGateFrame): EchoGateVerdict
  /** The last frame was more than echo and room explain: it may become a voice. */
  readonly louder: boolean
  /** The delay found; undefined until the echo was heard. */
  readonly lagMs: number | undefined
  /** The echo can be accounted for: found and learned, or proven not to be there. */
  readonly sure: boolean
  /**
   * How long after the reference is gone its echo may still come, in ms: 0 where it was proven in
   * this reading, of what sounded since its last pause, that nothing comes back; by the delay once
   * what sounded since that pause has confirmed it (an echo seen at it); as long as the latest
   * loudspeaker takes otherwise.
   */
  readonly tailMs: number
  /**
   * How long after the reference is gone what is heard may still be it, in ms: by the delay seen
   * in this reading since its last pause; where it was proven that nothing comes back, by what a
   * room and a loudspeaker add alone; as long as the latest loudspeaker takes otherwise.
   */
  readonly echoedMs: number
  /** Another reading begins: that there is no echo is to be proven anew, and the delay seen. */
  newReading(): void
  /**
   * The sound goes out or comes in by another way (another loudspeaker, headphones, another
   * microphone): what was learned of the echo and of the room is let go.
   */
  newRoute(): void
  /**
   * The reference is turned down from the last frame on, over `fadeMs`: watch whether the
   * microphone follows it.
   */
  probe(fadeMs: number): void
  /** A probe is under way: it has not told, and has not given up. */
  readonly probing: boolean
  /** What the probe told; undefined: nothing yet, or it cannot be told. */
  readonly probed: EchoGateProbe | undefined
}

/** The mean square of sound in the speech bands, with a filter for each. */
export interface BandMeter {
  /** One sample, -1 to 1. */
  add(sample: number): void
  /** The mean square in each band of the samples since the last call. */
  take(): number[]
}

export const createBandMeter = (sampleRate: number): BandMeter => {
  // A band-pass of the second order for each (peak gain 1); one above half the rate hears nothing.
  const filters = ECHO_GATE_BANDS_HZ.map(([low, high]) => {
    const centre = Math.sqrt(low * high)
    const angle = (2 * Math.PI * centre) / sampleRate
    const alpha = (Math.sin(angle) * (high - low)) / (2 * centre)
    return {
      b: high < sampleRate / 2 ? alpha / (1 + alpha) : 0,
      a1: (-2 * Math.cos(angle)) / (1 + alpha),
      a2: (1 - alpha) / (1 + alpha),
      z1: 0,
      z2: 0,
      sum: 0,
    }
  })
  let count = 0
  return {
    add(sample) {
      for (const f of filters) {
        const out = f.b * sample + f.z1
        f.z1 = f.z2 - f.a1 * out
        f.z2 = -f.b * sample - f.a2 * out
        f.sum += out * out
      }
      count++
    },
    take() {
      const bands = filters.map((f) => {
        const mean = count ? f.sum / count : 0
        f.sum = 0
        return mean
      })
      count = 0
      return bands
    },
  }
}

/** Sound as the gate takes it: the bands of each frame of `ECHO_GATE_FRAME_MS` of `samples`. */
export const bandFrames = (samples: ArrayLike<number>, sampleRate: number): number[][] => {
  const meter = createBandMeter(sampleRate)
  const size = (sampleRate * ECHO_GATE_FRAME_MS) / 1000
  const frames: number[][] = []
  for (let i = 0; i < samples.length; i++) {
    meter.add(samples[i]!)
    if (i + 1 >= Math.round(size * (frames.length + 1))) frames.push(meter.take())
  }
  return frames
}

const powerOf = (db: number) => 10 ** (db / 10)
const dbOf = (power: number) => 10 * Math.log10(power + 1e-12)
const total = (bands: readonly number[]) => bands.reduce((sum, v) => sum + v, 0)

interface Heard {
  /** When it ended. */
  at: number
  /** The microphone, all bands, dB. */
  mic: number
  /** The same as an amplitude: what is compared, so that what is louder than an echo shows. */
  loud: number
  /** The microphone in each band, dB. */
  bands: number[]
  /** The reference in each band, mean square. */
  ref: number[]
  /** The reference, all bands, dB. */
  level: number
  /** The same as an amplitude; 0 when it is silent. */
  played: number
  /** Above the room's noise, and no less than a voice is. */
  sound: boolean
  /** It may say how quiet the room is. */
  room: boolean
}

/** The microphone and the reference, added up over some frames, each band's mean square. */
interface Sum {
  frames: number
  mic: number[]
  ref: number[]
}

interface Probe {
  /** When the reference began to be turned down. */
  from: number
  fadeMs: number
  /** The delay then, in frames; undefined: not known. */
  lag: number | undefined
  before: Sum
  after: Sum
  /** How long of `after` was the gate's voice, or might have become it. */
  still: number
  /** Of `after`, the frames in which the reference sounded: microphone and reference, all bands. */
  pairs: [mic: number, ref: number][]
}

/** The middle one. */
const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]!

export const createEchoGate = (options: EchoGateOptions = {}): EchoGate => {
  const maxLagMs = options.maxLagMs ?? ECHO_GATE_MAX_LAG_MS
  const longestDelayMs = Math.max(maxLagMs, options.longestDelayMs ?? ECHO_GATE_LONGEST_DELAY_MS)
  const lagWindowMs = options.lagWindowMs ?? ECHO_GATE_LAG_WINDOW_MS
  const lockCorrelation = options.lockCorrelation ?? ECHO_GATE_LOCK_CORRELATION
  const lagStep = options.lagStep ?? ECHO_GATE_LAG_STEP
  const correlationMs = options.correlationMs ?? ECHO_GATE_CORRELATION_MS
  const echoCorrelation = options.echoCorrelation ?? ECHO_GATE_ECHO_CORRELATION
  const sureCorrelation = options.sureCorrelation ?? ECHO_GATE_SURE_CORRELATION
  const learnMs = options.learnMs ?? ECHO_GATE_LEARN_MS
  const jitterMs = options.jitterMs ?? ECHO_GATE_JITTER_MS
  const tailDbPerS = options.tailDbPerS ?? ECHO_GATE_TAIL_DB_PER_S
  const minDb = options.minDb ?? ECHO_GATE_MIN_DB
  const noiseMarginDb = options.noiseMarginDb ?? ECHO_GATE_NOISE_MARGIN_DB
  const maxNoiseDb = options.maxNoiseDb ?? ECHO_GATE_MAX_NOISE_DB
  const margin = powerOf(options.marginDb ?? ECHO_GATE_MARGIN_DB)
  const louderBands = options.louderBands ?? ECHO_GATE_LOUDER_BANDS
  const sustainMs = options.sustainMs ?? ECHO_GATE_SUSTAIN_MS
  const voicedMs = options.voicedMs ?? ECHO_GATE_VOICED_MS
  const holdMs = options.holdMs ?? ECHO_GATE_HOLD_MS
  const silentDb = options.silentDb ?? ECHO_GATE_SILENT_DB
  const steady = options.steady ?? ECHO_GATE_STEADY
  const riseMs = options.riseMs ?? ECHO_GATE_RISE_MS
  const bands = ECHO_GATE_BANDS_HZ.map((_, b) => b)

  /** The newest last. */
  let heard: Heard[] = []
  let lastAt: number | undefined
  let frames = 0
  /** A later delay than any taken: where it was found, and how many searches in a row. */
  let laterAt = 0
  let later = 0
  /** The delay, in frames. */
  let lag: number | undefined
  /** The delay an echo was seen at in this reading, since its last pause, in frames. */
  let seen: number | undefined
  let frameMs = ECHO_GATE_FRAME_MS
  /** The echo in each band over the reference, dB. */
  const coupling: (number | undefined)[] = bands.map(() => undefined)
  /** With a proof that there is no echo: what it could be at most, over the reference, dB. */
  let bound: (number | undefined)[] | undefined
  let learned = 0
  let sureOver = 0
  /** The echo expected in each band, dying away. */
  let tail = bands.map(() => 0)
  /** The quietest of each band while nothing was played: finished windows, and the one going. */
  let windows: number[][] = []
  let quietest = bands.map(() => Infinity)
  let elapsed = 0
  let noiseDb = NO_SOUND_DB
  let run = 0
  let voiced = 0
  let told = false
  let speaking = false
  let hold = 0
  let louder = false
  /** Since the person was last heard: the delay is not looked for in a stretch with their voice. */
  let unvoiced = Infinity
  /** What is heard follows the reference at a delay that is not the one accounted for. */
  let follows = false
  /** Frames since some were missing, or were not known. */
  let since = Infinity
  /** Frames of this reading: a proof is of them alone. */
  let fresh = 0
  /** Frames in a row the reference has been silent, and frames since its last pause. */
  let hush = 0
  let lately = Infinity
  /** The reference has paused since it was shown that nothing comes back of what is read now. */
  let stale = false
  let probing: Probe | undefined
  let probed: EchoGateProbe | undefined

  const count = (length: number) => Math.round(length / frameMs)

  /** How alike the microphone over the last `length` frames and the reference `shift` frames
   * earlier were. */
  const alike = (shift: number, length: number): number => {
    const from = Math.max(shift, heard.length - length)
    const n = heard.length - from
    if (n < length / 2 || n < 2) return 0
    let mx = 0
    let my = 0
    for (let i = from; i < heard.length; i++) {
      mx += heard[i]!.loud
      my += heard[i - shift]!.played
    }
    mx /= n
    my /= n
    let xy = 0
    let xx = 0
    let yy = 0
    for (let i = from; i < heard.length; i++) {
      const x = heard[i]!.loud - mx
      const y = heard[i - shift]!.played - my
      xy += x * y
      xx += x * x
      yy += y * y
    }
    // Something that hardly moves says nothing of being alike.
    return xx === 0 || yy === 0 || yy < steady * n * my * my ? 0 : xy / Math.sqrt(xx * yy)
  }

  /** The loudest of the reference in each band between `first` and `last` frames ago. */
  const playedBetween = (first: number, last: number): number[] => {
    const most = bands.map(() => 0)
    for (let ago = first; ago <= last && ago < heard.length; ago++) {
      const { ref } = heard[heard.length - 1 - ago]!
      for (const b of bands) most[b] = Math.max(most[b]!, ref[b]!)
    }
    return most
  }

  /** Whether the reference sounded in the last `length` frames. */
  const sounded = (length: number): boolean => {
    for (let ago = 0; ago <= length && ago < heard.length; ago++)
      if (heard[heard.length - 1 - ago]!.level > silentDb) return true
    return false
  }

  /** For how many of the last `length` frames the reference sounded `shift` frames before them. */
  const soundedBefore = (shift: number, length: number): number => {
    let n = 0
    for (let i = Math.max(shift, heard.length - length); i < heard.length; i++)
      if (heard[i - shift]!.level > silentDb) n++
    return n
  }

  /** For how many of the last `length` frames something above the room was heard while the
   * reference had sounded `shift` frames before: the echo at that delay, if it is one. */
  const echoedBefore = (shift: number, length: number): number => {
    let n = 0
    for (let i = Math.max(shift, heard.length - length); i < heard.length; i++)
      if (heard[i - shift]!.level > silentDb && heard[i]!.mic >= noiseDb + noiseMarginDb) n++
    return n
  }

  const known = () => lag !== undefined && learned >= learnMs

  /** The delay known is the one the echo was seen at in this reading. */
  const confirmed = () =>
    lag !== undefined && seen !== undefined && Math.abs(seen - lag) <= count(jitterMs)

  /** What a room and a loudspeaker add after a delay of `late` ms. */
  const lateBy = (late: number) => late + count(jitterMs) * frameMs + DECAY_MS

  /** It is proven, of what is read now, that nothing comes back. */
  const nothingBack = () => !known() && bound !== undefined && !stale

  /** How long after the reference is gone its echo may still come. */
  const tailMs = () => {
    if (nothingBack()) return 0
    return lateBy(known() && confirmed() ? lag! * frameMs : longestDelayMs)
  }

  /** What was going on is not known any more; what was learned of the echo stays. */
  const forget = () => {
    heard = []
    tail = bands.map(() => 0)
    run = voiced = hold = sureOver = 0
    told = speaking = louder = follows = false
    unvoiced = Infinity
    bound = undefined
    probing = undefined
    seen = undefined
    since = fresh = later = hush = 0
    lately = Infinity
    stale = false
  }

  /** The microphone's quiet up to now, `most` frames at most: how long, and how many frames of it
   * had a loud reference old enough to have come back by now. */
  const quietOf = (most: number, longest: number) => {
    let quiet = 0
    // (Digital silence is not quiet: a microphone that gives none hears nothing, and shows
    // nothing of the echo.)
    while (quiet < most) {
      const { mic: heardAt } = heard[heard.length - 1 - quiet]!
      if (!(heardAt > NO_SOUND_DB && heardAt < noiseDb + noiseMarginDb)) break
      quiet++
    }
    let loud = 0
    for (let ago = longest; ago < quiet; ago++)
      if (heard[heard.length - 1 - ago]!.level > silentDb + LOUD_REF_DB) loud++
    return { quiet, loud }
  }

  const empty = (): Sum => ({ frames: 0, mic: bands.map(() => 0), ref: bands.map(() => 0) })

  /** One frame into a sum: the microphone, and the reference that could be in it. */
  const add = (
    sum: Sum,
    i: number,
    delay: number | undefined,
    jitter: number,
  ): [mic: number, ref: number] => {
    const from = delay === undefined ? 0 : Math.max(0, delay - jitter)
    const to = delay === undefined ? count(maxLagMs) + jitter : delay + jitter
    const ref = bands.map(() => 0)
    for (let ago = from; ago <= to && ago <= i; ago++)
      for (const b of bands) ref[b] = Math.max(ref[b]!, heard[i - ago]!.ref[b]!)
    const mic = bands.map((b) => powerOf(heard[i]!.bands[b]!))
    for (const b of bands) {
      sum.mic[b]! += mic[b]!
      sum.ref[b]! += ref[b]!
    }
    sum.frames++
    return [total(mic), total(ref)]
  }

  /**
   * Whether the microphone came down with the reference: to what its echo would be now, frame by
   * frame. Looked at in each frame by itself - a person who has stopped, added to a quiet room,
   * would average out like an echo turned down.
   */
  const followed = (probe: Probe, micBefore: number, micAfter: number) => {
    const { before, after, pairs } = probe
    const refBefore = total(before.ref) / before.frames
    const echo = refBefore > 0 ? (micBefore * total(after.ref)) / after.frames / refBefore : 0
    // Turned down enough to tell, and the microphone with it.
    if (!(refBefore > 0) || echo * 3 > micBefore || micAfter * 3 > micBefore) return false
    if (pairs.length < count(ECHO_GATE_PROBE_MS)) return false
    const was = micBefore / refBefore
    const over = median(pairs.map(([mic, ref]) => mic / ref))
    // More than a fifth of them far louder than the echo could be: something else was there.
    const louderStill = pairs.filter(([mic, ref]) => mic > ref * was * 4).length
    return (
      over <= was * 4 &&
      over * 4 >= was &&
      louderStill * 5 <= pairs.length &&
      dbOf(median(pairs.map(([mic]) => mic))) >= noiseDb + noiseMarginDb
    )
  }

  /** Whether the microphone followed the reference down. */
  const judgeProbe = (probe: Probe, jitter: number) => {
    const { before, after } = probe
    const now = heard.at(-1)!
    // Not turned down in the microphone yet, where the delay is known: still the sound before.
    if (probe.lag !== undefined && now.at <= probe.from + (probe.lag - jitter) * frameMs) {
      if (now.sound) add(before, heard.length - 1, probe.lag, jitter)
      return
    }
    const late = probe.lag ?? count(maxLagMs)
    if (now.at <= probe.from + probe.fadeMs + (late + jitter) * frameMs) return
    const pair = add(after, heard.length - 1, probe.lag, jitter)
    if (pair[1] > powerOf(silentDb)) probe.pairs.push(pair)
    if (louder) probe.still += frameMs
    // With nothing to compare with it can never tell.
    if (after.frames >= count(ECHO_GATE_PROBE_MOST_MS) && !before.frames) probing = undefined
    if (after.frames < count(ECHO_GATE_PROBE_MS) || !before.frames) return
    const micBefore = total(before.mic) / before.frames
    const micAfter = total(after.mic) / after.frames
    const refBefore = total(before.ref) / before.frames
    const refAfter = total(after.ref) / after.frames
    // What the echo of the reference alone would be now, were the sound before all echo.
    const echo = refBefore > 0 ? (micBefore * refAfter) / refBefore : 0
    if (probe.still >= STILL_MS && micAfter * 4 >= micBefore && micAfter >= echo * 4) {
      probed = 'person'
      probing = undefined
    } else if (followed(probe, micBefore, micAfter)) {
      probed = 'echo'
      probing = undefined
      // It is that loud, then.
      for (const b of bands) {
        if (!(before.ref[b]! > 0)) continue
        const value = dbOf(before.mic[b]! / before.frames) - dbOf(before.ref[b]! / before.frames)
        coupling[b] = Math.max(coupling[b] ?? value, value)
      }
      bound = undefined
      run = voiced = hold = 0
      told = speaking = louder = false
    } else if (after.frames >= count(ECHO_GATE_PROBE_MOST_MS)) probing = undefined
  }

  return {
    push(frame) {
      const ms = (frameMs = frame.ms > 0 ? frame.ms : ECHO_GATE_FRAME_MS)
      const maxLag = count(maxLagMs)
      const jitter = count(jitterMs)
      const longest = count(longestDelayMs)
      if (lastAt !== undefined && frame.at - lastAt > ms + GAP_MS) forget()
      lastAt = frame.at
      if (frame.unknown) {
        // Nothing is known of what is in it, nor of what follows from it.
        forget()
        return 'silence'
      }
      frames++
      since++
      fresh++
      lately++

      const mic = bands.map((b) => frame.mic[b] ?? 0)
      const ref = bands.map((b) => frame.ref?.[b] ?? 0)
      const micDb = mic.map(dbOf)
      const level = dbOf(total(mic))
      const playing = dbOf(total(ref))
      if (playing <= silentDb) hush++
      else {
        // The sound may go another way from here: what was shown before says nothing of that.
        if (hush >= count(ECHO_GATE_PAUSE_MS)) {
          stale = true
          lately = 1
          seen = undefined
        }
        hush = 0
      }
      heard.push({
        at: frame.at,
        mic: level,
        loud: Math.sqrt(total(mic)),
        bands: micDb,
        ref,
        level: playing,
        played: playing > silentDb ? Math.sqrt(total(ref)) : 0,
        sound: false,
        // Digital silence is no room, nor is what comes up from it.
        room: level > NO_SOUND_DB && Math.min(since, frames) > count(FLOOR_AFTER_MS),
      })
      const kept = count(Math.max(lagWindowMs, ECHO_GATE_FOLLOW_MS, ECHO_GATE_PROOF_MS * 2))
      if (heard.length > kept + longest + jitter + 1) heard.shift()

      // ── the room's noise ──
      const played = sounded(longest + jitter)
      if (heard[heard.length - 1]!.room) {
        elapsed += ms
        // While something is played the floor only falls.
        const floor = bands.map((b) => Math.min(quietest[b]!, ...windows.map((w) => w[b]!)))
        for (const b of bands)
          if (!played || micDb[b]! < floor[b]!) quietest[b] = Math.min(quietest[b]!, micDb[b]!)
        if (elapsed >= NOISE_WINDOW_MS) {
          if (quietest.every((v) => v !== Infinity)) windows.push(quietest)
          if (windows.length > NOISE_WINDOWS) windows.shift()
          quietest = bands.map(() => Infinity)
          elapsed = 0
        }
      }
      // (No limit below: before anything of the room was heard, only `minDb` says what a sound is.)
      const noise = bands.map((b) => {
        const low = Math.min(quietest[b]!, ...windows.map((w) => w[b]!))
        return low === Infinity ? NO_SOUND_DB : Math.min(low, maxNoiseDb)
      })
      noiseDb = dbOf(total(noise.map(powerOf)))
      const sound = level >= Math.max(noiseDb + noiseMarginDb, minDb)
      heard[heard.length - 1]!.sound = sound

      // ── the delay ──
      // (No delay yet: looked for all the same.)
      unvoiced = speaking ? 0 : unvoiced + ms
      if (played && frames % LAG_EVERY === 0 && (lag === undefined || unvoiced >= lagWindowMs)) {
        const window = count(lagWindowMs)
        if (soundedBefore(0, window) >= count(SEARCH_SOUND_MS)) {
          let best = 0
          let most = -1
          // As far as any loudspeaker is late: a delay beyond `maxLag` is not to be taken for a
          // shorter one that looks a little like it.
          for (let shift = 0; shift <= longest; shift++) {
            const value = alike(shift, window)
            if (value > most) {
              most = value
              best = shift
            }
          }
          if (best <= maxLag + jitter) {
            later = 0
            if (
              most >= lockCorrelation &&
              (lag === undefined || most > alike(lag, window) + lagStep)
            )
              lag = best
          }
          // Surely later than it takes, and again and again: the delay known is not so any more.
          else if (
            lag !== undefined &&
            most >= ECHO_GATE_FOLLOW_CORRELATION &&
            most > alike(lag, window) + lagStep &&
            soundedBefore(best, window) >= count(SEARCH_SOUND_MS)
          ) {
            later = later && Math.abs(best - laterAt) <= jitter ? later + 1 : 1
            laterAt = best
            if (later >= LATER_SEARCHES) {
              lag = undefined
              later = 0
            }
          } else later = 0
        }
      }

      // ── is an echo seen in this reading, and how late? ──
      // By this reading's frames alone, since its last pause: where the sound goes may have changed
      // since the delay was learned, and a reading too short to show it says nothing.
      if (played && frames % LAG_EVERY === 0 && unvoiced >= lagWindowMs && !confirmed()) {
        const length = Math.min(fresh, lately, count(lagWindowMs))
        if (length >= count(SEARCH_SOUND_MS)) {
          let best = 0
          let most = -1
          for (let shift = 0; shift <= longest; shift++) {
            const value = alike(shift, length)
            if (value > most) {
              most = value
              best = shift
            }
          }
          if (most >= lockCorrelation && echoedBefore(best, length) >= count(SEARCH_SOUND_MS))
            seen = best
        }
      }

      // ── follows the reference? ──
      if (!played || !sound) follows = false
      else if (frames % LAG_EVERY === 0) {
        const window = count(ECHO_GATE_FOLLOW_MS)
        follows = false
        for (let shift = 0; shift <= longest && !follows; shift++)
          follows =
            (lag === undefined || Math.abs(shift - lag) > jitter) &&
            alike(shift, window) >= ECHO_GATE_FOLLOW_CORRELATION
        // Something lets the reference back after all.
        if (follows) bound = undefined
      }

      // ── the echo expected ──
      const most =
        lag === undefined
          ? playedBetween(0, maxLag + jitter)
          : playedBetween(Math.max(0, lag - jitter), lag + jitter)
      const release = powerOf((-tailDbPerS * ms) / 1000)
      const expected = known() ? coupling : bound
      tail = bands.map((b) =>
        Math.max(
          expected?.[b] === undefined ? 0 : most[b]! * powerOf(expected[b]!),
          tail[b]! * release,
        ),
      )

      // ── alike ──
      let here = 0
      let anywhere = 0
      const window = count(correlationMs)
      if (sounded(maxLag + jitter + window)) {
        // The delay may be found a little beyond the longest taken: within the margin around it.
        for (let shift = 0; shift <= maxLag + jitter; shift++) {
          const value = alike(shift, window)
          anywhere = Math.max(anywhere, value)
          if (lag === undefined || Math.abs(shift - lag) <= jitter) here = Math.max(here, value)
        }
      }

      // ── louder than echo and room? ──
      // The sound can be accounted for: the echo is known, or proven not to be there, or nothing
      // was played for as long as it could be on its way.
      const onItsWay = known() ? sounded(lag! + jitter) : played
      // After frames were missing, not before the reference is known as far back as it is looked at.
      const covered = since > (known() ? lag! + jitter + count(correlationMs) : longest + jitter)
      const accounted = covered && (known() || bound !== undefined || !onItsWay)
      // A pause of the reference: no echo is expected above the room's noise.
      const pause = expected ? total(tail) <= powerOf(noiseDb) : !onItsWay
      const above = (b: number) =>
        mic[b]! > (tail[b]! + powerOf(noise[b]!)) * margin && micDb[b]! > noise[b]! + noiseMarginDb
      const over = bands.filter(above).length
      // At another delay than the one found, the reference could be this loud at most. What is
      // not, and looks like it somewhere, is taken for the reference: the delay has changed.
      const could = anywhere >= sureCorrelation ? playedBetween(0, maxLag + jitter) : undefined
      const explained =
        could !== undefined &&
        (!known() ||
          bands.filter(
            (b) => mic[b]! > (could[b]! * powerOf(coupling[b] ?? 0) + powerOf(noise[b]!)) * margin,
          ).length < louderBands)
      // Where there is a delay to compare at, it must not look like the reference there. Where it
      // was proven that nothing comes back, only a sure likeness says otherwise (`explained`).
      const unlike = known() ? here < echoCorrelation : bound !== undefined
      louder =
        accounted && sound && !explained && !follows && (pause || (unlike && over >= louderBands))

      // ── what the echo is like ──
      // A band above what is expected is learned from only once such frames were surely the
      // reference for a while (the volume went up): a voice that has just begun would be taken
      // for a louder echo, and be explained away.
      sureOver = over >= louderBands && here >= sureCorrelation ? sureOver + ms : 0
      // (Nothing is learned from digital silence: a closed microphone is no quiet echo.)
      if (lag !== undefined && !louder && here >= echoCorrelation && level > NO_SOUND_DB) {
        let any = false
        for (const b of bands) {
          const from = dbOf(most[b]!)
          if (from <= silentDb) continue
          if (known() && above(b) && sureOver < riseMs) continue
          any = true
          const sample = micDb[b]! - from
          const now = coupling[b]
          coupling[b] =
            now === undefined ? sample : now + (sample - now) * (sample > now ? UP : DOWN)
        }
        if (any) learned += ms
      }

      // ── no echo at all? ──
      // Quiet for longer than any loudspeaker is late, and the reference sounded before that: it
      // would have been heard. So a headset, which lets nothing back, is accounted for too.
      if (bound === undefined) {
        const { quiet, loud } = quietOf(Math.min(fresh, heard.length), longest)
        if (loud >= count(ECHO_GATE_PROOF_MS)) {
          const early = playedBetween(longest, quiet - 1)
          bound = bands.map((b) => {
            const from = dbOf(early[b]!)
            return from <= silentDb + LOUD_REF_DB ? undefined : noise[b]! + noiseMarginDb - from
          })
          // A delay found before was of something else, or of another way the sound went.
          lag = seen = undefined
          learned = sureOver = 0
          for (const b of bands) coupling[b] = undefined
        }
      }
      // The sound may have gone another way during a pause: the wait is short again only once what
      // was read after it has shown the same.
      if (stale) {
        const most = Math.min(fresh, heard.length, lately)
        if (quietOf(most, longest).loud >= count(ECHO_GATE_PROOF_MS)) stale = false
      }

      // ── for long enough, and a voice ──
      if (!accounted || follows) {
        run = voiced = hold = 0
        told = speaking = false
      }
      run = louder ? Math.min(run + ms, sustainMs) : Math.max(0, run - ms)
      if (louder && frame.voiced !== undefined) told = true
      if (louder && frame.voiced) voiced += ms
      if (run === 0) {
        voiced = 0
        told = false
      }
      if (louder && run >= sustainMs && (!told || voiced >= voicedMs)) {
        speaking = true
        hold = holdMs
      } else if (speaking) {
        hold = louder ? holdMs : hold - ms
        if (hold <= 0) {
          speaking = false
          run = voiced = 0
          told = false
        }
      }
      if (probing) judgeProbe(probing, jitter)
      return speaking ? 'voice' : sound ? 'echo' : 'silence'
    },
    get louder() {
      return louder
    },
    get lagMs() {
      return lag === undefined ? undefined : lag * frameMs
    },
    get sure() {
      return known() || bound !== undefined
    },
    get tailMs() {
      return tailMs()
    },
    get echoedMs() {
      if (seen !== undefined) return lateBy(seen * frameMs)
      // A delay known from before says nothing of this reading: it may be later by now.
      return lateBy(nothingBack() ? 0 : longestDelayMs)
    },
    newReading() {
      fresh = hush = 0
      lately = Infinity
      stale = false
      seen = undefined
      bound = undefined
      follows = false
      probing = probed = undefined
    },
    newRoute() {
      // What was heard of the way before says nothing of this one.
      forget()
      probed = undefined
      lag = undefined
      learned = 0
      for (const b of bands) coupling[b] = undefined
      windows = []
      quietest = bands.map(() => Infinity)
      elapsed = 0
    },
    probe(fadeMs) {
      probed = undefined
      probing = {
        from: lastAt ?? 0,
        fadeMs: Math.max(0, fadeMs),
        lag,
        before: empty(),
        after: empty(),
        still: 0,
        pairs: [],
      }
      const jitter = count(jitterMs)
      for (let i = Math.max(0, heard.length - count(BEFORE_MS)); i < heard.length; i++)
        if (heard[i]!.sound) add(probing.before, i, lag, jitter)
    },
    get probing() {
      return probing !== undefined
    },
    get probed() {
      return probed
    },
  }
}
