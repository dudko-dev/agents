// The browser's speech detector: speech against the room's noise, the worklet that measures it,
// and the microphone it opens and lets go, over a fake AudioContext. Which ways of a
// conversation a host can offer, at the end.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { MicError } from '../dist/index.js'
import {
  createBrowserVoiceDetector,
  createEnergyVad,
  createSpeechQueue,
  VOICE_DETECTOR_WORKLET,
  voiceWays,
  type VoiceFrame,
} from '../dist/voice-session.js'
import { fakeAudio, settled } from './helpers/voice.ts'

// ── speech or not ──

/** Feed `ms` of a level in frames of 20 ms; what was judged of the last. */
const feed = (vad: ReturnType<typeof createEnergyVad>, db: number, ms: number) => {
  let speech = false
  for (let t = 0; t < ms; t += 20) speech = vad(db, 20)
  return speech
}

test('speech is what is louder than the room', () => {
  const vad = createEnergyVad()
  assert.equal(feed(vad, -50, 1000), false, 'the room’s own noise')
  assert.equal(feed(vad, -42, 100), false, 'less than 10 dB above it')
  assert.equal(feed(vad, -30, 100), true)
  assert.equal(feed(vad, -50, 100), false)
})

test('in a silent room a whisper of the device is still not speech', () => {
  const vad = createEnergyVad()
  feed(vad, -90, 1000)
  assert.equal(feed(vad, -60, 100), false, 'below -55 dBFS')
  assert.equal(feed(vad, -50, 100), true)
})

test('once it is speech it stays so a little below what started it', () => {
  const vad = createEnergyVad()
  feed(vad, -50, 1000)
  assert.equal(feed(vad, -43, 20), false)
  assert.equal(feed(vad, -38, 20), true)
  assert.equal(feed(vad, -43, 20), true)
  assert.equal(feed(vad, -45, 20), false)
  assert.equal(feed(vad, -43, 20), false)
})

test('somebody speaking from the first moment is heard', () => {
  assert.equal(createEnergyVad()(-18, 20), true)
})

test('a new steady noise becomes the room after a few seconds', () => {
  const vad = createEnergyVad()
  feed(vad, -70, 1000)
  assert.equal(feed(vad, -40, 1000), true, 'at first it stands out')
  assert.equal(feed(vad, -40, 4000), false)
})

test('digital silence before the microphone gives sound says nothing of the room', () => {
  const vad = createEnergyVad()
  feed(vad, -200, 1000)
  assert.equal(feed(vad, -45, 200), false, 'this is the room')
})

test('its thresholds are the host’s to set', () => {
  const vad = createEnergyVad({ thresholdDb: 20, minDb: -40 })
  feed(vad, -60, 1000)
  assert.equal(feed(vad, -41, 40), false)
  assert.equal(feed(vad, -39, 40), true)
})

// ── the worklet ──

test('the worklet measures 20 ms at a time and says when it ended', () => {
  const posted: { rms: number; ms: number; end: number }[] = []
  let Processor!: new () => { process(inputs: Float32Array[][]): boolean }
  const scope = {
    sampleRate: 48_000,
    currentTime: 0,
    AudioWorkletProcessor: class {
      port = { postMessage: (m: never) => posted.push({ ...(m as object) } as never) }
    },
    registerProcessor: (name: string, processor: never) => {
      assert.equal(name, 'dd-voice-detector')
      Processor = processor
    },
  }
  runInNewContext(VOICE_DETECTOR_WORKLET, scope)
  const node = new Processor()
  for (let block = 0; block < 15; block++) {
    scope.currentTime = (block * 128) / 48_000
    assert.equal(node.process([[new Float32Array(128).fill(0.5)]]), true)
  }
  // 960 samples are 7.5 blocks.
  assert.equal(posted.length, 2)
  assert.ok(Math.abs(posted[0].rms - 0.5) < 1e-6)
  assert.equal(posted[0].ms, 20)
  assert.ok(Math.abs(posted[0].end - 0.02) < 1e-9, String(posted[0].end))
  assert.ok(Math.abs(posted[1].end - 0.04) < 1e-9)
})

test('with no source connected the worklet posts nothing, and keeps nothing of the sound', () => {
  const posted: { rms: number; bands: number[] }[] = []
  const processor = () => {
    let Processor!: new () => { process(inputs: Float32Array[][]): boolean }
    runInNewContext(VOICE_DETECTOR_WORKLET, {
      sampleRate: 48_000,
      currentTime: 0,
      AudioWorkletProcessor: class {
        port = { postMessage: (m: never) => posted.push({ ...(m as object) } as never) }
      },
      registerProcessor: (_: string, value: never) => (Processor = value),
    })
    return new Processor()
  }
  const tone = (node: ReturnType<typeof processor>, blocks: number) => {
    for (let block = 0; block < blocks; block++) {
      const samples = Float32Array.from({ length: 128 }, (_, i) =>
        Math.sin((2 * Math.PI * 500 * (block * 128 + i)) / 48_000),
      )
      assert.equal(node.process([[samples]]), true)
    }
  }
  const node = processor()
  // One frame and a half of a loud tone, then the source is taken away.
  tone(node, 11)
  assert.equal(posted.length, 1)
  for (let block = 0; block < 200; block++) assert.equal(node.process([[]]), true)
  assert.equal(posted.length, 1, 'no frame of silence, nor of the filters ringing down')
  // Connected again, it begins as a new one does.
  posted.length = 0
  tone(node, 8)
  tone(processor(), 8)
  assert.equal(posted.length, 2)
  // (Made in another realm each: compared as text.)
  assert.equal(JSON.stringify(posted[0]), JSON.stringify(posted[1]))
})

// ── a voice or a noise ──

const RATE = 48_000

/** The worklet's frames for `secs` of a signal. */
const measure = (secs: number, sample: (t: number) => number) => {
  const posted: { rms: number; voiced: boolean }[] = []
  let Processor!: new () => { process(inputs: Float32Array[][]): boolean }
  runInNewContext(VOICE_DETECTOR_WORKLET, {
    sampleRate: RATE,
    currentTime: 0,
    AudioWorkletProcessor: class {
      port = { postMessage: (message: never) => posted.push(message) }
    },
    registerProcessor: (_: string, processor: never) => (Processor = processor),
  })
  const node = new Processor()
  for (let at = 0; at < secs * RATE; at += 128) {
    node.process([[Float32Array.from({ length: 128 }, (_, i) => sample((at + i) / RATE))]])
  }
  return posted
}

/** The same noise at every run. */
const noise = () => {
  let seed = 7
  return () => ((seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647) * 2 - 1
}

/** A breath on the microphone: noise, the higher the less of it (`cut` Hz, `order` times). */
const breath = (cut: number, order: number) => {
  const next = noise()
  const by = 1 - Math.exp((-2 * Math.PI * cut) / RATE)
  const state = new Array<number>(order).fill(0)
  const gain = 0.6 * Math.sqrt(RATE / cut)
  return () =>
    gain * state.reduce((v, held, k) => (state[k] = held + by * (v - held)), next() * 0.2)
}

/** A vowel: a tone and its harmonics. */
const vowel = (pitch: number, hiss = 0) => {
  const next = noise()
  return (t: number) => {
    let v = hiss * next()
    for (let h = 1; h * pitch < 3000; h++) v += (0.2 * Math.sin(2 * Math.PI * h * pitch * t)) / h
    return v
  }
}

const share = (posted: { voiced: boolean }[]) =>
  posted.slice(3).filter((f) => f.voiced).length / (posted.length - 3)

test('the worklet hears a voice’s tone, and none in a breath, a hiss or a knock', () => {
  for (const pitch of [80, 120, 220, 350]) assert.ok(share(measure(1, vowel(pitch))) > 0.95)
  assert.ok(share(measure(1, vowel(130, 0.07))) > 0.95, 'in a noisy room')
  const hiss = noise()
  assert.ok(share(measure(2, () => 0.2 * hiss())) < 0.1)
  for (const [cut, order] of [
    [100, 2],
    [300, 1],
    [300, 2],
    [800, 2],
    [2000, 1],
  ])
    assert.ok(share(measure(2, breath(cut, order))) < 0.1, `breath under ${cut} Hz`)
  const knock = noise()
  assert.ok(share(measure(2, (t) => (t % 0.23 < 0.004 ? 0.8 : 0.002) * knock())) < 0.1)
})

test('a breath is as loud as speech, and only its lack of a voice tells them apart', async () => {
  for (const [sample, voiced] of [
    [breath(300, 1), false],
    [vowel(120), true],
  ] as const) {
    const posted = measure(1, sample)
    const vad = createEnergyVad()
    const judged = posted.map((f) => vad(20 * Math.log10(f.rms), 20))
    assert.ok(judged.filter(Boolean).length > 45, 'loud enough to count as speech')
    const audio = fakeAudio()
    const queue = createSpeechQueue({
      synthesize: async (text) => new Blob([text]),
      createAudio: () => audio.element,
      objectUrl: audio.objectUrl,
    })
    queue.enqueue('A long sentence.')
    await settled()
    const stopped = posted.map((f, i) =>
      queue.hear({ speech: judged[i], ms: 20, voiced: f.voiced }),
    )
    assert.equal(stopped.includes(true), voiced)
    queue.dispose()
  }
})

// ── the microphone ──

const fakeBrowser = () => {
  const contexts: FakeContext[] = []
  const nodes: { port: { onmessage: ((e: { data: unknown }) => void) | null } }[] = []
  const tracks: { stopped: boolean; end: () => void }[] = []
  const modules: string[] = []

  const stream = (): MediaStream => {
    let ended = () => {}
    const track = {
      stopped: false,
      end: () => ended(),
      stop() {
        track.stopped = true
      },
      addEventListener: (_: string, listener: () => void) => (ended = listener),
      getSettings: () => ({ latency: 0.01 }),
    }
    tracks.push(track)
    return {
      getTracks: () => [track],
      getAudioTracks: () => [track],
      clone: () => stream(),
    } as unknown as MediaStream
  }

  /** The worklet's load waits for this. */
  const loading: { until?: Promise<void> } = {}

  class FakeContext {
    state = 'running'
    currentTime = 0
    destination = {}
    resumed = 0
    listeners = new Set<() => void>()
    audioWorklet = {
      addModule: async (url: string) => {
        modules.push(url)
        await loading.until
      },
    }
    constructor() {
      contexts.push(this)
    }
    resume = async () => {
      this.resumed += 1
      if (this.state !== 'closed') this.state = 'running'
    }
    close = async () => {
      this.state = 'closed'
    }
    createMediaStreamSource = () => ({ connect: () => {}, disconnect: () => {} })
    addEventListener(_: string, listener: () => void) {
      this.listeners.add(listener)
    }
    removeEventListener(_: string, listener: () => void) {
      this.listeners.delete(listener)
    }
  }

  const asked: MediaStreamConstraints[] = []
  const refusals: (Error | undefined)[] = []
  const g = globalThis as Record<string, any>
  const before = {
    AudioContext: g.AudioContext,
    AudioWorkletNode: g.AudioWorkletNode,
    MediaRecorder: g.MediaRecorder,
    navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator')!,
  }
  g.AudioContext = FakeContext
  g.AudioWorkletNode = class {
    port = { onmessage: null }
    constructor() {
      nodes.push(this)
    }
    connect() {}
  }
  g.MediaRecorder = class {
    state = 'inactive'
    mimeType = 'audio/webm'
    onstop: (() => void) | null = null
    start() {
      this.state = 'recording'
    }
    stop() {
      this.state = 'inactive'
      this.onstop?.()
    }
  }
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async (constraints: MediaStreamConstraints) => {
          asked.push(constraints)
          const refusal = refusals.shift()
          if (refusal) throw refusal
          return stream()
        },
      },
    },
  })
  return {
    loading,
    contexts,
    nodes,
    tracks,
    modules,
    asked,
    refusals,
    stream,
    restore() {
      g.AudioContext = before.AudioContext
      g.AudioWorkletNode = before.AudioWorkletNode
      g.MediaRecorder = before.MediaRecorder
      Object.defineProperty(globalThis, 'navigator', before.navigator)
    },
  }
}

const named = (name: string) => Object.assign(new Error(name), { name })

const listen = async (detector: ReturnType<typeof createBrowserVoiceDetector>) => {
  const heard: VoiceFrame[] = []
  const errors: unknown[] = []
  await detector.start(
    (f) => heard.push(f),
    (e) => errors.push(e),
  )
  return { heard, errors }
}

test('paused it lets the microphone go and keeps its sound; resumed it asks again', async () => {
  const browser = fakeBrowser()
  try {
    const detector = createBrowserVoiceDetector()
    const { heard, errors } = await listen(detector)
    detector.pause!()
    await settled()
    assert.equal(browser.tracks[0].stopped, true)
    assert.equal(browser.contexts[0].state, 'running')
    // What a served copy of an older worklet still posts for a microphone that is not connected
    // is nothing heard.
    const post = () => browser.nodes[0].port.onmessage!({ data: { rms: 0, ms: 20, end: 0 } })
    post()
    assert.equal(heard.length, 0)
    // The track it stopped itself is no lost microphone.
    browser.tracks[0].end()
    const resuming = detector.resume!()
    post()
    assert.equal(heard.length, 0, 'nor while it is being asked for again')
    await resuming
    assert.equal(browser.asked.length, 2)
    assert.equal(browser.contexts.length, 1, 'the same context: none is made outside a tap')
    assert.equal(browser.tracks[1].stopped, false)
    browser.nodes[0].port.onmessage!({ data: { rms: 0.5, ms: 20, end: 0 } })
    assert.equal(heard.length, 1)
    assert.deepEqual(errors, [])
    // Lost now is lost.
    browser.tracks[1].end()
    assert.equal(errors.length, 1)
    // Paused again while the microphone is still being asked for: that one is let go too.
    detector.pause!()
    const again = detector.resume!()
    detector.pause!()
    await again
    await settled()
    assert.equal(browser.tracks[2].stopped, true)
    detector.stop()
  } finally {
    browser.restore()
  }
})

test('it opens the microphone with echo cancellation, hands over frames and lets all go', async () => {
  const browser = fakeBrowser()
  try {
    const detector = createBrowserVoiceDetector()
    const { heard, errors } = await listen(detector)
    assert.deepEqual(browser.asked, [
      {
        audio: {
          echoCancellation: 'all',
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      },
    ])
    assert.match(browser.modules[0], /^blob:/)
    await assert.rejects(listen(detector), /already running/)
    const [context] = browser.contexts
    context.currentTime = 1.05
    const post = (rms: number) =>
      browser.nodes[0].port.onmessage!({ data: { rms, ms: 20, end: 1 } })
    post(0.001)
    post(0.1)
    assert.equal(heard[0].speech, false)
    assert.equal(heard[1].speech, true)
    assert.equal(heard[1].ms, 20)
    // 50 ms on the way and 10 ms in the device.
    assert.ok(Math.abs(heard[1].lagMs! - 60) < 1e-6, String(heard[1].lagMs))
    assert.ok(heard[0].level! < 1e-6)
    assert.ok(Math.abs(heard[1].level! - 0.8) < 1e-6)

    browser.tracks[0].end()
    assert.ok(errors[0] instanceof MicError)

    detector.stop()
    detector.stop()
    await settled()
    assert.ok(browser.tracks[0].stopped)
    assert.equal(context.state, 'closed')
    post(0.1)
    assert.equal(heard.length, 2, 'nothing more after stop')

    await listen(detector)
    assert.equal(browser.contexts.length, 2, 'it can listen again')
    detector.stop()
  } finally {
    browser.restore()
  }
})

test('a browser that refuses `all` is asked again for plain echo cancellation', async () => {
  const browser = fakeBrowser()
  try {
    for (const name of ['TypeError', 'OverconstrainedError']) {
      browser.asked.length = 0
      browser.refusals.push(named(name))
      const detector = createBrowserVoiceDetector()
      await listen(detector)
      assert.deepEqual(
        browser.asked.map((c) => (c.audio as MediaTrackConstraints).echoCancellation),
        ['all', true],
      )
      detector.stop()
    }
  } finally {
    browser.restore()
  }
})

test('a refused microphone is a MicError, and everything is let go', async () => {
  const browser = fakeBrowser()
  try {
    browser.refusals.push(named('NotAllowedError'))
    const detector = createBrowserVoiceDetector()
    await assert.rejects(listen(detector), (e: unknown) => {
      return e instanceof MicError && e.code === 'not-allowed'
    })
    assert.equal(browser.asked.length, 1, 'not asked twice for a refusal')
    assert.equal(browser.contexts[0].state, 'closed')
    await listen(detector)
    detector.stop()
  } finally {
    browser.restore()
  }
})

test('stopped while the browser still asks: the microphone goes as soon as it is given', async () => {
  const browser = fakeBrowser()
  try {
    let give!: (s: MediaStream) => void
    const detector = createBrowserVoiceDetector({
      getStream: () => new Promise((resolve) => (give = resolve)),
    })
    const starting = listen(detector)
    detector.stop()
    give(browser.stream())
    await starting
    await settled()
    assert.ok(browser.tracks[0].stopped)
    assert.equal(browser.nodes.length, 0)
    assert.equal(browser.modules.length, 0)
  } finally {
    browser.restore()
  }
})

test('stopped while the worklet loads: nothing is connected, and start just returns', async () => {
  const browser = fakeBrowser()
  try {
    let loaded = () => {}
    browser.loading.until = new Promise<void>((resolve) => (loaded = resolve))
    const detector = createBrowserVoiceDetector()
    const starting = listen(detector)
    await settled()
    assert.equal(browser.modules.length, 1)
    detector.stop()
    loaded()
    await starting
    assert.equal(browser.nodes.length, 0)
    assert.ok(browser.tracks[0].stopped)
  } finally {
    browser.restore()
  }
})

test('a context the system stops is started again: never a deaf open microphone', async () => {
  const browser = fakeBrowser()
  try {
    const detector = createBrowserVoiceDetector()
    await listen(detector)
    const [context] = browser.contexts
    const before = context.resumed
    context.state = 'interrupted'
    for (const changed of [...context.listeners]) changed()
    await settled()
    assert.equal(context.resumed, before + 1)
    assert.equal(context.state, 'running')
    detector.stop()
  } finally {
    browser.restore()
  }
})

test('with workletUrl nothing is loaded from a blob', async () => {
  const browser = fakeBrowser()
  try {
    const detector = createBrowserVoiceDetector({ workletUrl: '/vad.js' })
    await listen(detector)
    assert.deepEqual(browser.modules, ['/vad.js'])
    detector.stop()
  } finally {
    browser.restore()
  }
})

test('record() records a clone of the detector’s own microphone, only while it runs', async () => {
  const browser = fakeBrowser()
  try {
    const detector = createBrowserVoiceDetector()
    await assert.rejects(detector.record(), /not running/)
    await listen(detector)
    const recording = await detector.record()
    assert.equal(browser.asked.length, 1, 'the microphone is asked for once')
    assert.equal(browser.tracks.length, 2)
    recording.cancel()
    assert.ok(browser.tracks[1].stopped)
    assert.ok(!browser.tracks[0].stopped)
    detector.stop()
    await assert.rejects(detector.record(), /not running/)
  } finally {
    browser.restore()
  }
})

// ── which way ──

test('voiceWays: Gemini Live with a Google key, else the chain, with the host’s prices', () => {
  const price = { 'gemini-live': 0.05, chain: 0.02 }
  assert.deepEqual(
    voiceWays({ googleKey: true, speechToText: true, textToSpeech: true, pricePerMinute: price }),
    {
      ways: [
        { way: 'gemini-live', pricePerMinute: 0.05 },
        { way: 'chain', pricePerMinute: 0.02 },
      ],
      default: 'gemini-live',
    },
  )
  assert.deepEqual(voiceWays({ speechToText: true, textToSpeech: true }), {
    ways: [{ way: 'chain' }],
    default: 'chain',
  })
  assert.deepEqual(voiceWays({ googleKey: true }), {
    ways: [{ way: 'gemini-live' }],
    default: 'gemini-live',
  })
  const all = voiceWays({
    googleKey: true,
    openaiKey: true,
    speechToText: true,
    textToSpeech: true,
    duplex: true,
  })
  assert.deepEqual(
    all.ways.map((w) => w.way),
    ['gemini-live', 'openai-realtime', 'chain', 'gemini-duplex'],
  )
  assert.equal(voiceWays({ openaiKey: true, duplex: true }).default, 'openai-realtime')
  assert.deepEqual(voiceWays({ openaiKey: true, duplex: true }).ways, [{ way: 'openai-realtime' }])
  for (const has of [{}, { duplex: true }, { speechToText: true }, { textToSpeech: true }])
    assert.deepEqual(voiceWays(has), { ways: [], default: undefined })
})
