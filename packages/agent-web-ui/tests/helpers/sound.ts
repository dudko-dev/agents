import type { RealtimeAudio } from '../../dist/voice-session.js'
import { settled, type fakeClock } from './voice.ts'

/** The microphone and the loudspeaker on the test's clock; a piece of the microphone is 40 ms. */
export const fakeSound = (clock: ReturnType<typeof fakeClock>, pieceSamples: number) => {
  let onAudio: ((pcm: Int16Array) => void) | undefined
  let onLost: ((err: unknown) => void) | undefined
  let played: { at: number; ms: number }[] = []
  let next = 0
  let allowed: Promise<void> = Promise.resolve()
  const audio = {
    opened: 0,
    closed: 0,
    /** Every sound that was given, in ms. */
    given: [] as number[],
    silences: 0,
    /** The times the sound was let die away, in ms each. */
    fades: [] as number[],
    refuse: (err: unknown) => {
      allowed = Promise.reject(err)
      allowed.catch(() => {})
    },
    wait: (until: Promise<void>) => void (allowed = until),
    lose: (err: unknown) => onLost?.(err),
    /** Sound is coming out right now. */
    sounding: () => played.some((p) => p.at <= clock.now() && clock.now() < p.at + p.ms),
  }
  const createAudio = (): RealtimeAudio => ({
    async open(handlers) {
      audio.opened++
      onAudio = handlers.onAudio
      onLost = handlers.onLost
      await allowed
    },
    play(pcm) {
      const ms = pcm.length / 24
      audio.given.push(ms)
      next = Math.max(next, clock.now())
      played.push({ at: next, ms })
      next += ms
    },
    playedMs: () =>
      played.reduce((sum, p) => sum + Math.max(0, Math.min(p.ms, clock.now() - p.at)), 0),
    silence() {
      audio.silences++
      played = []
      next = 0
    },
    fadeOut(ms) {
      audio.fades.push(ms)
      played = []
      next = 0
    },
    decode: async (blob) => new Int16Array(blob.size * 24).fill(9000),
    close() {
      audio.closed++
      played = []
    },
  })

  return {
    audio,
    createAudio,
    /** The microphone hears `ms` of something, while the clock runs. */
    async hear(ms: number, level = 0) {
      for (let t = 0; t < ms; t += 40) {
        await clock.advance(40)
        onAudio?.(new Int16Array(pieceSamples).fill(level))
      }
      await settled()
    },
    /** The same, but the page was too busy to be given it before the end. */
    async hearLate(ms: number) {
      await clock.advance(ms)
      for (let t = 0; t < ms; t += 40) onAudio?.(new Int16Array(pieceSamples))
      await settled()
    },
  }
}
