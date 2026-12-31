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
    for (let i = 0; i < 128; i++) {
      const value = samples ? samples[i] : 0
      this.sum += value * value
      this.part += value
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
      })
      this.sum = 0
      this.at = 0
    }
    return true
  }
})
