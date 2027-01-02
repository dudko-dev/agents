// A detector that hears no speech while an answer is read, for a conversation with
// `dudkoAgent.voice.bargeIn` at `off`: neither the person's voice nor an echo of the reading stops
// it or is taken for something said. The microphone itself stays open. No DOM
// (`tests/voice-link.test.ts`).
import type { VoiceFrame } from '@dudko.dev/agent-web-ui/voice-session'

/** The end of a reading is still in the room, and in the echo canceller, for this long. */
export const READING_TAIL_MS = 300

interface Detector {
  start: (
    onFrame: (frame: VoiceFrame) => void,
    onError: (err: unknown) => void,
  ) => void | Promise<void>
  stop: () => void
}

export const createReadingGate = (
  detector: Detector,
  /** An answer is sounding now. */
  reading: () => boolean,
  now: () => number = () => Date.now(),
): Detector => ({
  start: (onFrame, onError) => {
    let until = -Infinity
    return detector.start((frame) => {
      if (reading()) until = now() + READING_TAIL_MS
      // (The frame keeps its length and its level: the clock and the meter go on.)
      onFrame(now() < until ? { ...frame, speech: false, voiced: false } : frame)
    }, onError)
  },
  stop: () => detector.stop(),
})
