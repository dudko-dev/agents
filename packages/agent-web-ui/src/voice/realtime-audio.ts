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

/** A context that does not run for this long hears and says nothing: the session must end. */
const STUCK_MS = 5000

/** Sound given now starts this much later, so that the next piece arrives in time. */
const LEAD_S = 0.05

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

  const microphone = () =>
    navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    })
  /**
   * Keep a context running: a phone call or the system suspends it, and nothing would be heard while
   * the page shows an open microphone. Settles when it runs, or with an error when it does not.
   */
  const run = (context: AudioContext) =>
    new Promise<void>((resolve, reject) => {
      const look = () => {
        if (!closed && context.state !== 'running') return
        clearTimeout(timer)
        context.removeEventListener('statechange', look)
        resolve()
      }
      const timer = setTimeout(() => {
        context.removeEventListener('statechange', look)
        reject(new Error('The sound was stopped by the browser or the system'))
      }, STUCK_MS)
      context.addEventListener('statechange', look)
      context.resume().then(look, () => {})
      look()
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
    nodes = []
    past = 0
    next = 0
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
      const contexts = [input, output]
      await Promise.all(contexts.map(run))
      if (closed) return
      for (const context of contexts) {
        let trying = false
        context.addEventListener('statechange', () => {
          if (closed || trying || context.state === 'running') return
          trying = true
          run(context)
            .catch((err) => {
              if (!closed) onLost(err)
            })
            .finally(() => (trying = false))
        })
      }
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
      node.connect(output.destination)
      const { currentTime } = output
      if (next < currentTime) next = currentTime + LEAD_S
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
