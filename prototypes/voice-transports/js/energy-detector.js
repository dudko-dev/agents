// A simple energy-based speech detector. Pure: the AudioWorklet and the Node tests share it.
// Good enough to time a prototype; NOT good enough for the product (no speech model: a door slam
// or a loud keyboard is "speech").

export const toDb = (rms) => (rms > 0 ? Math.max(-100, 20 * Math.log10(rms)) : -100)

export class EnergyDetector {
  /**
   * @param {object} o
   * @param {number} o.minDb       never call anything quieter than this speech
   * @param {number} o.ratioDb     how far above the noise floor speech must be (0: fixed threshold)
   * @param {number} o.minSpeechMs how much voiced sound makes a start
   * @param {number} o.endSilenceMs how much silence makes an end
   */
  constructor({ minDb = -50, ratioDb = 12, minSpeechMs = 120, endSilenceMs = 600 } = {}) {
    Object.assign(this, { minDb, ratioDb, minSpeechMs, endSilenceMs })
    this.floorDb = -70
    this.speaking = false
    this.lastVoiced = null
    this.onset = null
    this.voicedMs = 0
    this.db = -100
  }

  get thresholdDb() {
    return this.ratioDb ? Math.max(this.minDb, this.floorDb + this.ratioDb) : this.minDb
  }

  /**
   * One frame. `t` is the frame's start in seconds, `dur` its length in seconds.
   * Returns `{ type: 'start', t }` (t: the FIRST voiced frame), `{ type: 'end', t }` (t: the end of
   * the LAST voiced frame, so the silence waited out is not counted as speech) or null.
   */
  process(rms, t, dur) {
    const db = (this.db = toDb(rms))
    const voiced = db > this.thresholdDb
    // The floor falls fast and rises slowly; it rises slower still during speech, so a fan that
    // starts does not hold the detector open for ever.
    const rate = db < this.floorDb ? 20 : this.speaking ? 0.5 : 6
    this.floorDb += Math.sign(db - this.floorDb) * Math.min(Math.abs(db - this.floorDb), rate * dur)

    if (voiced) {
      const gapMs = this.lastVoiced === null ? Infinity : (t - this.lastVoiced) * 1000
      if (!this.speaking && gapMs > 80) {
        this.onset = t
        this.voicedMs = 0
      }
      this.voicedMs += dur * 1000
      this.lastVoiced = t + dur
      if (!this.speaking && this.voicedMs >= this.minSpeechMs - 0.001) {
        this.speaking = true
        return { type: 'start', t: this.onset }
      }
      return null
    }
    if (this.speaking && (t + dur - this.lastVoiced) * 1000 >= this.endSilenceMs) {
      this.speaking = false
      return { type: 'end', t: this.lastVoiced }
    }
    return null
  }
}

/** Streaming down-sampler: averages the input over each output sample. Mono Float32 → Int16. */
export class Downsampler {
  constructor(inRate, outRate) {
    this.step = inRate / outRate
    this.sum = 0
    this.count = 0
    this.pos = 0
    this.next = this.step
  }

  process(input) {
    const out = []
    for (let i = 0; i < input.length; i++) {
      this.sum += input[i]
      this.count++
      this.pos++
      if (this.pos >= this.next - 1e-9) {
        const v = Math.max(-1, Math.min(1, this.sum / this.count))
        out.push(v < 0 ? v * 0x8000 : v * 0x7fff)
        this.sum = 0
        this.count = 0
        this.next += this.step
      }
    }
    return Int16Array.from(out)
  }
}
