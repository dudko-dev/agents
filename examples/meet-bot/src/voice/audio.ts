import type { GeminiLiveAudio } from '@dudko.dev/agent-web-ui/voice-session'
import { HEARD_RATE, SPOKEN_RATE } from '../page/audio.ts'

/**
 * One call's sound between Meet's page and the voice's transport: the tracks of the call mixed into
 * one stream in even pieces, silence too, and what is spoken handed to the page, which plays it in
 * real time. Nothing is stored.
 */
export interface CallAudio {
  /** A block of one track (mono 16-bit PCM of `HEARD_RATE`). */
  heard(track: number, pcm: Buffer): void
  audio: GeminiLiveAudio
}

const PIECE_MS = 40
const PIECE = (HEARD_RATE * PIECE_MS) / 1000
/** More of a track than this waits: the machine fell behind, the oldest goes. */
const BACKLOG = HEARD_RATE

export const createCallAudio = (
  speak: (pcm: Buffer | undefined) => void,
  now: () => number = () => performance.now(),
): CallAudio => {
  const tracks = new Map<number, Int16Array>()
  let timer: ReturnType<typeof setInterval> | undefined
  /** When what was given to be played will have been heard. */
  let endsAt = 0
  let given = 0

  const piece = (): Int16Array => {
    const mix = new Int32Array(PIECE)
    for (const [id, samples] of tracks) {
      const n = Math.min(PIECE, samples.length)
      for (let i = 0; i < n; i += 1) mix[i]! += samples[i]!
      if (samples.length > n) tracks.set(id, samples.slice(n))
      else tracks.delete(id)
    }
    return Int16Array.from(mix, (v) => Math.max(-32768, Math.min(32767, v)))
  }

  return {
    heard(track, pcm) {
      if (!timer) return
      const waiting = tracks.get(track) ?? new Int16Array(0)
      const all = new Int16Array(waiting.length + (pcm.length >> 1))
      all.set(waiting)
      for (let i = 0; i < pcm.length >> 1; i += 1) all[waiting.length + i] = pcm.readInt16LE(i * 2)
      tracks.set(track, all.length > BACKLOG ? all.slice(-BACKLOG) : all)
    },
    audio: {
      async open({ onAudio }) {
        const begun = now()
        let pieces = 0
        timer = setInterval(() => {
          while (timer && pieces * PIECE_MS < now() - begun) {
            pieces += 1
            onAudio(piece())
          }
        }, PIECE_MS)
      },
      play(pcm) {
        const ms = (pcm.length * 1000) / SPOKEN_RATE
        endsAt = Math.max(endsAt, now()) + ms
        given += ms
        speak(Buffer.from(Int16Array.from(pcm).buffer))
      },
      playedMs: () => given - Math.max(0, endsAt - now()),
      silence() {
        endsAt = given = 0
        speak(undefined)
      },
      close() {
        clearInterval(timer)
        timer = undefined
        tracks.clear()
        speak(undefined)
      },
    },
  }
}
