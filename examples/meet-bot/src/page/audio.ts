/**
 * The call's sound, inside Meet's page: a microphone the bot speaks into, and the sound the call
 * sends to it. No audio driver, no virtual sound card: `installPageAudio` runs before the page's own
 * code (Playwright's `addInitScript`), answers `getUserMedia` with a track it writes, and reads the
 * audio tracks that arrive on the page's `RTCPeerConnection`s. PCM goes to Node and back over
 * Playwright's own channel, so the page's Content-Security-Policy has no say in it.
 *
 * Nothing about the browser is disguised here: there is a microphone where there was none, under the
 * label it is given.
 */

/** Of what is heard: mono, 16-bit. */
export const HEARD_RATE = 16_000
/** Of what is spoken: mono, 16-bit. */
export const SPOKEN_RATE = 24_000

/** The names the two sides know each other by. */
export const HEARD_BINDING = '__meetBotHeard'
export const SPEAK_FUNCTION = '__meetBotSpeak'

export interface PageAudioSettings {
  label: string
  heardRate: number
  spokenRate: number
  heard: string
  speak: string
}

export const pageAudioSettings = (label: string): PageAudioSettings => ({
  label,
  heardRate: HEARD_RATE,
  spokenRate: SPOKEN_RATE,
  heard: HEARD_BINDING,
  speak: SPEAK_FUNCTION,
})

/** Serialised into the page: uses nothing from this module. */
export const installPageAudio = (settings: PageAudioSettings): void => {
  // Chromium's; not in TypeScript's DOM library.
  const { MediaStreamTrackGenerator, MediaStreamTrackProcessor } = globalThis as unknown as {
    MediaStreamTrackGenerator: new (init: {
      kind: 'audio'
    }) => MediaStreamTrack & { writable: WritableStream<AudioData> }
    MediaStreamTrackProcessor: new (init: { track: MediaStreamTrack }) => {
      readable: ReadableStream<AudioData>
    }
  }
  const page = globalThis as unknown as Record<string, (...args: unknown[]) => unknown>
  // The page may replace these later: the bot keeps its own.
  const { atob, btoa, setInterval, performance } = globalThis
  const media = navigator.mediaDevices
  // Every frame the bot sits in gets this script; one without media is not Meet's call.
  if (!media || typeof MediaStreamTrackGenerator !== 'function') return

  // ── speaking ──

  const microphone = new MediaStreamTrackGenerator({ kind: 'audio' })
  const writer = microphone.writable.getWriter()
  const FRAME = settings.spokenRate / 100
  let queue: Int16Array[] = []
  let written = 0
  const begun = performance.now()
  setInterval(() => {
    // A frame per 10 ms of the clock, silence when there is nothing to say.
    while (written * 10 < performance.now() - begun + 40) {
      const data = new Int16Array(FRAME)
      data.set(queue.shift() ?? [])
      const frame = new AudioData({
        format: 's16',
        sampleRate: settings.spokenRate,
        numberOfFrames: FRAME,
        numberOfChannels: 1,
        timestamp: written * 10_000,
        data,
      })
      writer.write(frame).catch(() => {})
      written += 1
    }
  }, 20)
  page[settings.speak] = (pcm: unknown): void => {
    // `null` ends what is being said.
    if (typeof pcm !== 'string') {
      queue = []
      return
    }
    const text = atob(pcm)
    const bytes = Uint8Array.from(text, (c) => c.charCodeAt(0))
    const samples = new Int16Array(bytes.buffer, 0, bytes.length >> 1)
    for (let i = 0; i < samples.length; i += FRAME) queue.push(samples.slice(i, i + FRAME))
  }

  const device = {
    deviceId: 'meet-bot',
    groupId: 'meet-bot',
    kind: 'audioinput',
    label: settings.label,
    toJSON: () => ({}),
  } as MediaDeviceInfo
  media.enumerateDevices = async () => [device]
  media.getUserMedia = async (constraints) => {
    // No camera, and none is pretended.
    if (!constraints?.audio) throw new DOMException('No camera', 'NotFoundError')
    return new MediaStream([microphone.clone()])
  }

  // ── hearing ──

  let tracks = 0
  const hear = async (track: MediaStreamTrack): Promise<void> => {
    const id = (tracks += 1)
    // Chromium gives a remote track's sound out only while something plays it.
    const sink = new Audio()
    sink.muted = true
    sink.srcObject = new MediaStream([track])
    sink.play().catch(() => {})
    const reader = new MediaStreamTrackProcessor({ track: track.clone() }).readable.getReader()
    let block: number[] = []
    // The mean of the input samples that fall into one output sample.
    let sum = 0
    let count = 0
    let phase = 0
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      const samples = new Float32Array(value.numberOfFrames)
      value.copyTo(samples, { planeIndex: 0, format: 'f32-planar' })
      const step = settings.heardRate / value.sampleRate
      value.close()
      for (const sample of samples) {
        sum += sample
        count += 1
        phase += step
        if (phase < 1) continue
        phase -= 1
        block.push(Math.max(-1, Math.min(1, sum / count)) * 32767)
        sum = count = 0
      }
      if (block.length < settings.heardRate / 10) continue
      const bytes = new Uint8Array(Int16Array.from(block).buffer)
      block = []
      let text = ''
      for (const byte of bytes) text += String.fromCharCode(byte)
      page[settings.heard]?.(id, btoa(text))
    }
  }
  const Native = globalThis.RTCPeerConnection
  globalThis.RTCPeerConnection = class extends Native {
    constructor(...args: ConstructorParameters<typeof RTCPeerConnection>) {
      super(...args)
      this.addEventListener('track', ({ track }) => {
        if (track.kind === 'audio') hear(track).catch(() => {})
      })
    }
  }
}
