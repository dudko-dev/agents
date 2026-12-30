registerProcessor('dd-voice-detector', class extends AudioWorkletProcessor {
  constructor() {
    super()
    this.size = Math.round((sampleRate * 20) / 1000)
    this.sum = 0
    this.at = 0
  }
  process([input]) {
    const samples = input[0]
    for (let i = 0; i < 128; i++) {
      const value = samples ? samples[i] : 0
      this.sum += value * value
      if (++this.at < this.size) continue
      this.port.postMessage({
        rms: Math.sqrt(this.sum / this.at),
        ms: (this.at * 1000) / sampleRate,
        end: currentTime + (i + 1) / sampleRate,
      })
      this.sum = 0
      this.at = 0
    }
    return true
  }
})
