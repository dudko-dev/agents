// "Agent: Audio Self-Test": plays a tone and a voice-like sound through the loudspeaker while the
// microphone records, and hands back three recordings of the same seconds - what the microphone
// heard (`raw`), what was played (`reference`) and what the chat would get after echo cancellation
// (`processed`) - with the numbers that say how much of the played sound was taken out. Nothing is
// sent anywhere; the files go where the person picks. No `vscode` here (`tests/self-test.test.ts`).
import {
  CAPTURE_RATE,
  FRAME_BYTES,
  OPEN_LIMIT_MS,
  audioProblem,
  type NativeAudioAddon,
  type NativeAudioEvent,
} from './native-audio.ts'

/** The test sound's rate (what a provider's voice usually comes at). */
export const TEST_RATE = 24_000
export const TEST_SECONDS = 5

/** A 16-bit mono WAV of `pcm` (little-endian samples). */
export const wavOf = (pcm: Uint8Array, rate: number): Uint8Array => {
  const out = new Uint8Array(44 + pcm.byteLength)
  const view = new DataView(out.buffer)
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i)
  }
  text(0, 'RIFF')
  view.setUint32(4, 36 + pcm.byteLength, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, pcm.byteLength, true)
  out.set(pcm, 44)
  return out
}

/**
 * The sound played: 1.5 s of a rising tone, a pause, then 3 s that sound like a voice (a pitch
 * that moves, three formants that move, syllables) - no recording of a person ships with the
 * extension. 16-bit mono at {@link TEST_RATE}.
 */
export const testSignal = (seconds = TEST_SECONDS, rate = TEST_RATE): Int16Array => {
  const out = new Int16Array(Math.round(seconds * rate))
  const toneEnd = Math.round(1.5 * rate)
  const voiceStart = Math.round(1.8 * rate)
  let phase = 0
  for (let i = 0; i < toneEnd && i < out.length; i++) {
    const t = i / rate
    phase += (2 * Math.PI * (300 + 500 * (t / 1.5))) / rate
    const edge = Math.min(1, t / 0.05, (1.5 - t) / 0.05)
    out[i] = Math.round(Math.sin(phase) * 0.35 * edge * 32767)
  }
  // A pulse train through three resonators: vowels that change four times a second.
  const formants = [
    [700, 1200, 2600],
    [300, 2300, 3000],
    [500, 900, 2500],
    [400, 1900, 2600],
  ]
  const state = [0, 0, 0, 0, 0, 0]
  let pulse = 0
  for (let i = voiceStart; i < out.length; i++) {
    const t = (i - voiceStart) / rate
    const pitch = 120 + 30 * Math.sin(2 * Math.PI * 0.7 * t)
    pulse += pitch / rate
    let source = 0
    if (pulse >= 1) {
      pulse -= 1
      source = 1
    }
    const syllable = Math.max(0, Math.sin(2 * Math.PI * 2 * t)) ** 0.5
    const at = formants[Math.floor(t * 4) % formants.length]!
    let sample = 0
    for (let f = 0; f < 3; f++) {
      const w = (2 * Math.PI * at[f]!) / rate
      const r = 0.97
      const y = source + 2 * r * Math.cos(w) * state[f * 2]! - r * r * state[f * 2 + 1]!
      state[f * 2 + 1] = state[f * 2]!
      state[f * 2] = y
      sample += y / (f + 1)
    }
    out[i] = Math.round(Math.max(-1, Math.min(1, sample * 0.06 * syllable)) * 32767)
  }
  return out
}

const rmsDb = (pcm: Int16Array, from: number, to: number): number => {
  let sum = 0
  let n = 0
  for (let i = Math.max(0, from); i < Math.min(pcm.length, to); i++) {
    const v = pcm[i]! / 32768
    sum += v * v
    n++
  }
  return n ? 10 * Math.log10(sum / n + 1e-12) : -120
}

export interface SelfTestResult {
  files: { name: string; bytes: Uint8Array }[]
  /** Level of the microphone while the test sound played, before and after cancellation (dBFS). */
  rawDb: number
  processedDb: number
  /** How much quieter the played sound is after cancellation (dB); more is better. */
  attenuationDb: number
  input?: string
  output?: string
  /** What to listen for, as written into `README.txt`. */
  report: string
}

export const reportOf = (r: Omit<SelfTestResult, 'files' | 'report'>): string =>
  [
    'Agent by dudko.dev - audio self-test',
    '',
    `Microphone: ${r.input ?? 'the system default'}`,
    `Loudspeaker: ${r.output ?? 'the system default'}`,
    '',
    'The test played a rising tone (1.5 s) and then a voice-like buzz (3 s) through the',
    'loudspeaker while the microphone recorded. Three files of the same seconds:',
    '',
    '  raw.wav        what the microphone heard. You should hear the tone and the buzz as the',
    '                 room carries them, and anything you said.',
    '  reference.wav  what was sent to the loudspeaker. Clean tone, clean buzz.',
    '  processed.wav  what the chat gets: the microphone with the played sound taken out.',
    '',
    'What to listen for in processed.wav:',
    '  - The tone and the buzz should be gone or faint. The first half second may still carry',
    '    some of the tone: the canceller is still measuring the room.',
    '  - If you spoke during the test, your voice should be there and easy to understand,',
    '    also where it overlaps the buzz.',
    '  - No clicks, no stutter, no robot sound, no gaps. Any of these is a fault: please report',
    '    it with the three files.',
    '  - If the buzz is as loud as in raw.wav, cancellation is not working on this pair of',
    '    devices (Bluetooth headsets with a long delay are the likely case).',
    '',
    'Measured while the test sound played (you silent):',
    `  microphone level before cancellation: ${r.rawDb.toFixed(1)} dBFS`,
    `  after cancellation:                   ${r.processedDb.toFixed(1)} dBFS`,
    `  the played sound is quieter by:       ${r.attenuationDb.toFixed(1)} dB`,
    '',
    'About 20 dB or more over loudspeakers is what a conversation needs. Under 10 dB, use',
    'headphones. With headphones the microphone hears almost nothing of what is played, so the',
    'first number is already low and the difference says little.',
    '',
    'Run it twice on each pair you use: once silent, once talking over the buzz.',
    '',
  ].join('\n')

/**
 * Run the test on the addon. Rejects with words for the person when the devices cannot be opened.
 * `sleep` waits for real time: the addon plays and records by the system's clock.
 */
export const runAudioSelfTest = async (o: {
  addon: NativeAudioAddon
  seconds?: number
  sleep?: (ms: number) => Promise<void>
}): Promise<SelfTestResult> => {
  const seconds = o.seconds ?? TEST_SECONDS
  const sleep = o.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)))
  const engine = new o.addon.AudioEngine()
  const frames: Uint8Array[] = []
  let devices: NativeAudioEvent | undefined
  let lost: string | undefined
  let started = false
  try {
    engine.start(
      { echoCancellation: true, noiseSuppression: true, tap: true },
      (frame) => {
        if (frame.byteLength === FRAME_BYTES * 3) frames.push(Uint8Array.from(frame))
      },
      (event) => {
        if (event.type === 'failed') lost = event.kind ?? 'failed'
        else if (event.type === 'started') {
          started = true
          devices = event
        }
      },
    )
  } catch (err) {
    throw new Error(audioProblem(err).message)
  }
  try {
    // The devices open on a thread of the module's own.
    for (let waited = 0; !started && !lost && waited < OPEN_LIMIT_MS; waited += 50) await sleep(50)
    if (lost || !started) throw new Error(audioProblem(`${lost ?? 'failed'}: not opened`).message)
    // Let the devices settle, then play; record a little past the end (the room's tail).
    await sleep(300)
    const lead = frames.length
    const signal = testSignal(seconds)
    engine.play(new Uint8Array(signal.buffer, signal.byteOffset, signal.byteLength), TEST_RATE)
    await sleep(seconds * 1000 + 500)
    if (lost) throw new Error(audioProblem(`${lost}: lost`).message)
    if (frames.length <= lead) throw new Error('The microphone gave no sound.')
    const part = (index: number): Int16Array => {
      const out = new Int16Array((frames.length * FRAME_BYTES) / 2)
      frames.forEach((frame, i) => {
        const view = new DataView(frame.buffer, frame.byteOffset + index * FRAME_BYTES, FRAME_BYTES)
        for (let s = 0; s < FRAME_BYTES / 2; s++) {
          out[(i * FRAME_BYTES) / 2 + s] = view.getInt16(s * 2, true)
        }
      })
      return out
    }
    const [processed, raw, reference] = [part(0), part(1), part(2)]
    // The second half of the test sound: the canceller has had time to measure the room.
    const from = (lead * FRAME_BYTES) / 2 + Math.round(2.5 * CAPTURE_RATE)
    const to = (lead * FRAME_BYTES) / 2 + Math.round(seconds * CAPTURE_RATE)
    const rawDb = rmsDb(raw, from, to)
    const processedDb = rmsDb(processed, from, to)
    const bytes = (pcm: Int16Array) => new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)
    const summary = {
      rawDb,
      processedDb,
      attenuationDb: rawDb - processedDb,
      ...(devices?.input ? { input: devices.input } : {}),
      ...(devices?.output ? { output: devices.output } : {}),
    }
    const report = reportOf(summary)
    return {
      ...summary,
      report,
      files: [
        { name: 'raw.wav', bytes: wavOf(bytes(raw), CAPTURE_RATE) },
        { name: 'reference.wav', bytes: wavOf(bytes(reference), CAPTURE_RATE) },
        { name: 'processed.wav', bytes: wavOf(bytes(processed), CAPTURE_RATE) },
        { name: 'README.txt', bytes: new TextEncoder().encode(report) },
      ],
    }
  } finally {
    try {
      engine.stop()
    } catch {
      /* already stopped */
    }
  }
}
