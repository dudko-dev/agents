import { keepRunning } from './audio-context.js'
import { createLead } from './opening.js'

/**
 * The microphone and the loudspeaker of a realtime transport, as a seam: raw PCM both ways. Every
 * provider here speaks at 24 kHz; what it hears differs, and with it the capture worklet.
 */

/** What the models speak: 16-bit PCM, mono, at this rate. */
export const REALTIME_OUTPUT_RATE = 24_000

export interface RealtimeAudio {
  /**
   * Open the microphone and hand on what it hears, all of it, silence too, in pieces of some 40 ms
   * at the rate the provider hears. Called inside the person's tap; may be closed while it is pending.
   */
  open(handlers: {
    onAudio: (pcm: Int16Array) => void
    /** The microphone was lost. */
    onLost: (err: unknown) => void
  }): Promise<void>
  /** Play at 24 kHz, right after what was given before. */
  play(pcm: Int16Array): void
  /** How much of what was given since the last `silence()` has been HEARD, in ms. */
  playedMs(): number
  /** Stop the sound at once and forget the rest. */
  silence(): void
  /**
   * Like `silence`, with what sounds dying away over `ms` instead of stopping mid-syllable; what is
   * played afterwards is not touched by it. Without it the transport calls `silence`.
   */
  fadeOut?(ms: number): void
  /** A provider's audio file as PCM at 24 kHz; needed for `synthesize` only. */
  decode?(audio: Blob): Promise<Int16Array>
  /** Let the microphone and everything else go, at once. */
  close(): void
}

export interface RealtimeAudioOptions {
  /**
   * The microphone (default: `getUserMedia` with echo cancellation, noise suppression and gain
   * control). Its tracks are stopped at the end: hand out a clone of a stream you keep. Without
   * echo cancellation the agent hears itself and stops.
   */
  getStream?: () => Promise<MediaStream>
  /**
   * Where your page serves the transport's capture worklet. Needed only when its
   * Content-Security-Policy has no `blob:` for scripts; by default it is loaded from a `blob:` URL.
   */
  workletUrl?: string
}

/** The AudioWorklet that turns the microphone into PCM at `rate`; `name` is what it registers. */
export const captureWorklet = (
  name: string,
  rate: number,
): string => `registerProcessor('${name}', class extends AudioWorkletProcessor {
  constructor() {
    super()
    this.step = sampleRate / ${rate}
    this.sum = 0
    this.need = this.step
    this.out = new Int16Array(${(rate * 40) / 1000})
    this.at = 0
  }
  process([input]) {
    const samples = input[0]
    for (let i = 0; i < 128; i++) {
      const value = samples ? samples[i] : 0
      let left = 1
      while (left >= this.need) {
        this.sum += value * this.need
        left -= this.need
        this.push(this.sum / this.step)
        this.sum = 0
        this.need = this.step
      }
      this.sum += value * left
      this.need -= left
    }
    return true
  }
  push(value) {
    this.out[this.at++] = Math.max(-1, Math.min(1, value)) * 32767
    if (this.at < this.out.length) return
    this.port.postMessage(this.out)
    this.at = 0
  }
})
`

export const createRealtimeAudio = (
  worklet: { name: string; code: string },
  options: RealtimeAudioOptions = {},
): RealtimeAudio => {
  let closed = false
  let stream: MediaStream | undefined
  let input: AudioContext | undefined
  let output: AudioContext | undefined
  let nodes: { node: AudioBufferSourceNode; at: number; duration: number }[] = []
  /** What has played out and is no longer in `nodes`. */
  let past = 0
  let next = 0
  const startOf = createLead()
  /** What every piece plays through; a fade turns it down and the next piece gets a new one. */
  let gain: GainNode | undefined

  const microphone = () =>
    navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    })
  const release = () => {
    stream?.getTracks().forEach((track) => track.stop())
    for (const context of [input, output])
      if (context && context.state !== 'closed') void context.close().catch(() => {})
  }
  /** The moment of the output's clock that is being heard. */
  const heardAt = () =>
    output ? output.currentTime - (output.outputLatency || output.baseLatency || 0) : 0

  const silence = () => {
    for (const { node } of nodes) {
      node.stop()
      node.disconnect()
    }
    forget()
  }
  /** Nothing of what was given is counted any more. */
  const forget = () => {
    nodes = []
    past = 0
    next = 0
  }
  const fadeOut = (ms: number) => {
    const faded = gain
    if (!output || !faded || !nodes.length || !(ms > 0)) return silence()
    const { currentTime } = output
    const end = currentTime + ms / 1000
    faded.gain.setValueAtTime(faded.gain.value, currentTime)
    faded.gain.linearRampToValueAtTime(0, end)
    // One that would begin after that is never heard.
    for (const { node } of nodes) node.stop(end)
    // The last to end: the gain is wanted until nothing plays through it.
    nodes[nodes.length - 1].node.onended = () => faded.disconnect()
    gain = undefined
    forget()
  }

  return {
    async open({ onAudio, onLost }) {
      // In the tap's own task: a context made later stays silent on iOS.
      input = new AudioContext({ latencyHint: 'interactive' })
      // At the model's rate: pieces resampled one by one would click where they meet.
      output = new AudioContext({
        latencyHint: 'interactive',
        sampleRate: REALTIME_OUTPUT_RATE,
      })
      for (const context of [input, output]) context.resume().catch(() => {})
      stream = await (options.getStream ?? microphone)()
      // Closed while the browser asked: the microphone goes at once.
      if (closed) return release()
      const url =
        options.workletUrl ??
        URL.createObjectURL(new Blob([worklet.code], { type: 'text/javascript' }))
      try {
        await input.audioWorklet.addModule(url)
      } finally {
        if (!options.workletUrl) URL.revokeObjectURL(url)
      }
      if (closed) return
      const capture = new AudioWorkletNode(input, worklet.name, {
        channelCount: 1,
        channelCountMode: 'explicit',
      })
      capture.port.onmessage = ({ data }) => {
        if (!closed) onAudio(data as Int16Array)
      }
      input.createMediaStreamSource(stream).connect(capture)
      // It writes silence; a node that leads nowhere may not run.
      capture.connect(input.destination)
      for (const track of stream.getAudioTracks())
        track.addEventListener('ended', () => {
          if (!closed) onLost(new Error('The microphone was lost'))
        })
      await keepRunning([input, output], { closed: () => closed, onLost })
    },
    play(pcm) {
      if (closed || !output || !pcm.length) return
      const buffer = output.createBuffer(1, pcm.length, REALTIME_OUTPUT_RATE)
      buffer.copyToChannel(
        Float32Array.from(pcm, (v) => v / 0x8000),
        0,
      )
      const node = output.createBufferSource()
      node.buffer = buffer
      if (!gain) {
        gain = output.createGain()
        gain.connect(output.destination)
      }
      node.connect(gain)
      const { currentTime } = output
      next = startOf(next, currentTime)
      node.start(next)
      nodes.push({ node, at: next, duration: buffer.duration })
      next += buffer.duration
    },
    playedMs() {
      const now = heardAt()
      while (nodes.length && nodes[0].at + nodes[0].duration <= now) past += nodes.shift()!.duration
      const [first] = nodes
      return (past + (first ? Math.max(0, now - first.at) : 0)) * 1000
    },
    silence,
    fadeOut,
    async decode(audio) {
      if (!output) return new Int16Array()
      // Resampled to the context's rate.
      const buffer = await output.decodeAudioData(await audio.arrayBuffer())
      return Int16Array.from(buffer.getChannelData(0), (v) => Math.max(-1, Math.min(1, v)) * 0x7fff)
    },
    close() {
      if (closed) return
      silence()
      closed = true
      release()
    },
  }
}

/** 16-bit little-endian PCM, as the realtime APIs have it both ways. */
export const encodePcm = (pcm: Int16Array): string => {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

export const decodePcm = (base64: string): Int16Array<ArrayBuffer> => {
  const text = atob(base64)
  const bytes = new Uint8Array(text.length & ~1)
  for (let i = 0; i < bytes.length; i++) bytes[i] = text.charCodeAt(i)
  return new Int16Array(bytes.buffer)
}
