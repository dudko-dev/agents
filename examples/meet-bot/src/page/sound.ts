import { SPOKEN_RATE } from './audio.ts'

/** How loud a block of 16-bit PCM is, in dB of full scale (-100: silence). */
export const loudness = (pcm: Buffer): number => {
  const samples = pcm.length >> 1
  let sum = 0
  for (let i = 0; i < samples; i += 1) sum += (pcm.readInt16LE(i * 2) / 32768) ** 2
  return Math.max(-100, Math.round(10 * Math.log10(sum / Math.max(1, samples) + 1e-10)))
}

export const tone = (hz: number, ms: number, rate: number = SPOKEN_RATE): Buffer => {
  const samples = Math.round((ms * rate) / 1000)
  const pcm = Buffer.alloc(samples * 2)
  for (let i = 0; i < samples; i += 1) {
    pcm.writeInt16LE(Math.round(6000 * Math.sin((2 * Math.PI * hz * i) / rate)), i * 2)
  }
  return pcm
}
