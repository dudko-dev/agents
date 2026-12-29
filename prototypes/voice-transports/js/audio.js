// The microphone, the player and the two detectors. Every time that leaves this file is in
// milliseconds of performance.now().

const PLAY_AHEAD_S = 0.03
// What counts as "the agent is audible": a fixed, low threshold on the page's own output.
const OUTPUT_DETECTOR = { minDb: -50, ratioDb: 0, minSpeechMs: 20, endSilenceMs: 300 }

export class Player {
  constructor(ctx, destination) {
    Object.assign(this, { ctx, destination, nodes: new Set(), next: 0, played: new Map() })
  }
  /** `tag` groups the chunks of one answer, for `playedMs`. */
  enqueue(int16, { rate = 24000, tag = '' } = {}) {
    if (!int16.length) return
    const buffer = this.ctx.createBuffer(1, int16.length, rate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < int16.length; i++) data[i] = int16[i] / 0x8000
    const node = this.ctx.createBufferSource()
    node.buffer = buffer
    node.connect(this.destination)
    if (this.next < this.ctx.currentTime + PLAY_AHEAD_S) {
      this.next = this.ctx.currentTime + PLAY_AHEAD_S
    }
    node.start(this.next)
    if (!this.played.has(tag)) this.played.set(tag, [])
    this.played.get(tag).push({ at: this.next, duration: buffer.duration })
    this.next += buffer.duration
    this.nodes.add(node)
    node.onended = () => this.nodes.delete(node)
  }
  get busy() {
    return this.nodes.size > 0
  }
  playedMs(tag, at = this.ctx.currentTime) {
    let s = 0
    for (const p of this.played.get(tag) ?? []) s += Math.min(p.duration, Math.max(0, at - p.at))
    return Math.round(s * 1000)
  }
  stop() {
    for (const node of this.nodes) {
      node.onended = null
      node.stop()
      node.disconnect()
    }
    this.nodes.clear()
    this.next = 0
  }
}

export class AudioEngine extends EventTarget {
  constructor(log) {
    super()
    this.log = log
  }

  #emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }))
  }

  async open({ echo, pcmRate, detector }) {
    this.stream = await this.#microphone(echo)
    const track = this.stream.getAudioTracks()[0]
    const settings = track.getSettings()
    const capabilities = track.getCapabilities?.() ?? {}
    this.info = {
      echoCancellationAsked: String(echo),
      echoCancellationGot: settings.echoCancellation ?? null,
      echoCancellationSupported: capabilities.echoCancellation ?? null,
      noiseSuppression: settings.noiseSuppression ?? null,
      autoGainControl: settings.autoGainControl ?? null,
      microphoneRate: settings.sampleRate ?? null,
    }
    if (String(settings.echoCancellation) !== String(echo)) {
      this.log.error(
        `Echo cancellation: asked for ${echo}, the browser runs with ${settings.echoCancellation}`,
      )
    }
    this.ctx = new AudioContext({ latencyHint: 'interactive' })
    await this.ctx.audioWorklet.addModule(new URL('./capture-worklet.js', import.meta.url))
    await this.ctx.resume()

    const mic = (this.mic = this.#tap({ pcmRate, detector }))
    this.ctx.createMediaStreamSource(this.stream).connect(mic)
    mic.port.onmessage = ({ data }) => {
      if (data.type === 'pcm') return this.#emit('mic', data.chunk)
      if (data.type === 'level') {
        const lastVoiced = data.lastVoiced === null ? null : this.#inputTime(data.lastVoiced)
        return this.#emit('level', { ...data, lastVoiced })
      }
      this.#emit(data.type === 'start' ? 'userstart' : 'userend', this.#inputTime(data.t))
    }

    this.output = this.ctx.createGain()
    this.meter = this.#tap({ detector: OUTPUT_DETECTOR })
    this.output.connect(this.ctx.destination)
    this.output.connect(this.meter)
    this.meter.port.onmessage = ({ data }) => {
      if (data.type === 'level') return
      this.#emit(data.type === 'start' ? 'agentstart' : 'agentend', this.#outputTime(data.t))
    }
    this.player = new Player(this.ctx, this.output)
    this.info.contextRate = this.ctx.sampleRate
    this.info.outputLatencyMs = Math.round((this.ctx.outputLatency || 0) * 1000)
  }

  async #microphone(echo) {
    const ask = (echoCancellation) =>
      navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      })
    if (typeof echo !== 'string') return ask(echo)
    try {
      return await ask({ exact: echo })
    } catch (e) {
      if (e.name !== 'OverconstrainedError' && e.name !== 'TypeError') throw e
      this.log.error(`echoCancellation: "${echo}" is refused by this browser: ${e.name}`)
      return ask(true)
    }
  }

  #tap(processorOptions) {
    const node = new AudioWorkletNode(this.ctx, 'tap', {
      numberOfInputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: 'explicit',
      processorOptions,
    })
    node.connect(this.ctx.destination) // writes silence; a node that leads nowhere may not run
    return node
  }

  /** When the page got the sample (the microphone's own latency is not known to a page). */
  #inputTime(t) {
    return performance.now() - (this.ctx.currentTime - t) * 1000
  }

  /** When the sample is heard: the browser's estimate, the device's latency included. */
  #outputTime(t) {
    const { contextTime, performanceTime } = this.ctx.getOutputTimestamp()
    if (performanceTime > 0) return performanceTime + (t - contextTime) * 1000
    const latency = (this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0)
    return this.#inputTime(t) + latency * 1000
  }

  /** WebRTC: the browser plays the remote track itself; the meter only listens to a copy. */
  attachRemote(stream) {
    this.element = new Audio()
    this.element.autoplay = true
    this.element.srcObject = stream
    this.ctx.createMediaStreamSource(stream).connect(this.meter)
    this.element.play().catch((e) => this.log.error(`The remote audio does not play: ${e.message}`))
  }

  async close() {
    this.player?.stop()
    this.mic?.port.postMessage('close')
    this.meter?.port.postMessage('close')
    if (this.element) this.element.srcObject = null
    this.stream?.getTracks().forEach((t) => t.stop())
    if (this.ctx && this.ctx.state !== 'closed') await this.ctx.close()
  }
}
