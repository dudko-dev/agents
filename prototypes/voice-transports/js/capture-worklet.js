// AudioWorklet processor, used twice: on the microphone (detector + PCM out) and on what the page
// plays (detector only, a fixed threshold: "is anything audible"). Times are the context's seconds.
import { Downsampler, EnergyDetector } from './energy-detector.js'

const FRAMES = 4 // quanta of 128 samples per detector frame: about 10 ms at 48 kHz
const CHUNK_MS = 40

class TapProcessor extends AudioWorkletProcessor {
  constructor({ processorOptions: o }) {
    super()
    this.detector = new EnergyDetector(o.detector)
    this.down = o.pcmRate ? new Downsampler(sampleRate, o.pcmRate) : null
    this.chunkSamples = o.pcmRate ? (o.pcmRate * CHUNK_MS) / 1000 : 0
    this.pcm = []
    this.pcmLength = 0
    this.sumSquares = 0
    this.samples = 0
    this.quanta = 0
    this.frameStart = null
    this.sinceLevel = 0
    this.alive = true
    this.port.onmessage = ({ data }) => {
      if (data === 'close') this.alive = false
    }
  }

  process(inputs) {
    const channel = inputs[0]?.[0]
    if (this.frameStart === null) this.frameStart = currentTime
    if (channel) for (const v of channel) this.sumSquares += v * v
    this.samples += 128
    if (this.down) this.collect(this.down.process(channel ?? new Float32Array(128)))
    if (++this.quanta === FRAMES) this.frame()
    return this.alive
  }

  frame() {
    const dur = this.samples / sampleRate
    const d = this.detector
    const event = d.process(Math.sqrt(this.sumSquares / this.samples), this.frameStart, dur)
    if (event) this.port.postMessage(event)
    if (++this.sinceLevel >= 5) {
      this.sinceLevel = 0
      const { db, thresholdDb, lastVoiced, speaking } = d
      this.port.postMessage({ type: 'level', db, thresholdDb, lastVoiced, speaking })
    }
    this.sumSquares = this.samples = this.quanta = 0
    this.frameStart = null
  }

  collect(part) {
    this.pcm.push(part)
    this.pcmLength += part.length
    if (this.pcmLength < this.chunkSamples) return
    const chunk = new Int16Array(this.pcmLength)
    let at = 0
    for (const p of this.pcm) {
      chunk.set(p, at)
      at += p.length
    }
    this.pcm = []
    this.pcmLength = 0
    this.port.postMessage({ type: 'pcm', chunk }, [chunk.buffer])
  }
}

registerProcessor('tap', TapProcessor)
