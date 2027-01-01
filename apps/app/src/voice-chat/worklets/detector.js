registerProcessor('dd-voice-detector', class extends AudioWorkletProcessor {
  constructor() {
    super()
    this.size = Math.round((sampleRate * 20) / 1000)
    this.sum = 0
    this.at = 0
    this.step = Math.max(1, Math.round(sampleRate / 8000))
    this.rate = sampleRate / this.step
    this.ring = new Float32Array(Math.round((this.rate * 40) / 1000))
    this.part = 0
    this.taken = 0
    this.before = 0
    this.next = 0
    // The speech bands, for the echo gate: the filters of the library's createBandMeter.
    this.filters = [[300,600],[600,1200],[1200,2200],[2200,3400]].map(([low, high]) => {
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
      if (lag >= shortest && alike > 0.45 && alike - dip > 0.2) return true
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
