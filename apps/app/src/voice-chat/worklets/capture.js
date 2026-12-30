registerProcessor('dd-gemini-live-capture', class extends AudioWorkletProcessor {
  constructor() {
    super()
    this.step = sampleRate / 16000
    this.sum = 0
    this.need = this.step
    this.out = new Int16Array(640)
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
