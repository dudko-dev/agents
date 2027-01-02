/**
 * When the person has finished speaking: a voice activity detector says "speech" or "not speech"
 * for each short frame of audio, and the endpointer turns the frames into utterances. Pure: its
 * only clock is the length of the frames.
 */

/** One frame of audio, as a voice activity detector heard it. */
export interface VoiceFrame {
  speech: boolean
  /** How long the frame is. Frames follow one another: none left out, none twice. */
  ms: number
  /**
   * How long ago the frame ENDED when it is handed over (default 0). A detector that works in
   * batches, looks back or runs behind must say so: when an utterance began is counted from here,
   * and a reply dated too late would count as an answer to a question it was said before.
   */
  lagMs?: number
  /** How loud it was, 0 to 1: only for a level meter. */
  level?: number
  /**
   * It has the tone of a voice, which a breath, a hiss or a knock has not. It decides only what
   * stops the agent at once (`bargeInVoicedMs`); absent: the detector does not tell.
   */
  voiced?: boolean
  /**
   * Its mean square in each speech band (`ECHO_GATE_BANDS_HZ`, `createBandMeter`): what
   * `bargeIn: 'auto'` tells a voice from an echo by. Absent: the detector does not tell, and
   * `'auto'` behaves like `'off'`.
   */
  bands?: readonly number[]
}

/**
 * The seam of a voice activity detector (Silero in a worker, an energy meter, a provider's own).
 * No model is bundled here. It hands over every frame as soon as it is judged, or says how late it
 * is (`VoiceFrame.lagMs`): approvals by voice depend on it. It owns its audio stream: `stop` must let the microphone go.
 */
export interface VoiceActivityDetector {
  /** Start listening. Resolves once frames flow; rejects when the microphone cannot be had. */
  start(onFrame: (frame: VoiceFrame) => void, onError: (err: unknown) => void): Promise<void> | void
  /** Stop listening and let the microphone go. Called once, also while `start` is pending. */
  stop(): void
  /**
   * Let the device's microphone go and keep the rest ready, so that `resume` needs no tap of the
   * person (iOS). Without them the microphone stays open while it is not listened to.
   */
  pause?(): void
  /** Take the microphone again after `pause`. Rejects when it cannot be had. */
  resume?(): Promise<void>
}

export interface EndpointerOptions {
  /** Speech shorter than this is a click or a cough, not an utterance (default 150). */
  minSpeechMs?: number
  /** The pause that ends a SHORT utterance (default 700): "yes" may go on with "but not now". */
  silenceMs?: number
  /** The pause that ends a long one (default 350): the threshold falls to it as the person talks. */
  minSilenceMs?: number
  /** The length of an utterance at which the pause is down to `minSilenceMs` (default 5000). */
  shortenOverMs?: number
  /** The longest utterance (default 60000): cut there, what follows is the next one. */
  maxUtteranceMs?: number
}

export type EndpointerEvent =
  /** An utterance began `agoMs` ago (it is known to be one only after `minSpeechMs` of speech). */
  | { type: 'start'; agoMs: number }
  /** It ended. `durationMs` is from its first speech to its last. */
  | { type: 'end'; reason: 'silence' | 'max-length'; durationMs: number }
  /** What was heard was too short to be an utterance. */
  | { type: 'discard' }

export interface Endpointer {
  /** Take the next frame; what it changed, if anything. */
  push(frame: VoiceFrame): EndpointerEvent | undefined
  /** `quiet`, something heard that may become an utterance (`maybe`), or an utterance (`speech`). */
  readonly state: 'quiet' | 'maybe' | 'speech'
  /** Forget what was heard. */
  reset(): void
}

export const ENDPOINTER_DEFAULTS: Readonly<Required<EndpointerOptions>> = {
  minSpeechMs: 150,
  silenceMs: 700,
  minSilenceMs: 350,
  shortenOverMs: 5000,
  maxUtteranceMs: 60_000,
}

/** The pause that ends an utterance of `durationMs`. */
export const silenceThreshold = (durationMs: number, options: EndpointerOptions = {}): number => {
  const o = { ...ENDPOINTER_DEFAULTS, ...options }
  const floor = Math.min(o.minSilenceMs, o.silenceMs)
  const part = o.shortenOverMs > 0 ? Math.min(1, Math.max(0, durationMs) / o.shortenOverMs) : 1
  return o.silenceMs - (o.silenceMs - floor) * part
}

/** How late a frame is; nothing for a nonsense value. */
export const lagOf = (frame: VoiceFrame): number =>
  frame.lagMs !== undefined && frame.lagMs > 0 && Number.isFinite(frame.lagMs) ? frame.lagMs : 0

export const createEndpointer = (options: EndpointerOptions = {}): Endpointer => {
  const o = { ...ENDPOINTER_DEFAULTS, ...options }
  let state: Endpointer['state'] = 'quiet'
  /** Since the first speech frame, this one included. */
  let elapsed = 0
  let speech = 0
  let silence = 0
  const reset = () => {
    state = 'quiet'
    elapsed = speech = silence = 0
  }
  return {
    get state() {
      return state
    },
    reset,
    push(frame) {
      const ms = frame.ms
      if (!(ms > 0) || !Number.isFinite(ms)) return undefined
      if (state === 'quiet') {
        if (!frame.speech) return undefined
        state = 'maybe'
      }
      elapsed += ms
      if (frame.speech) {
        speech += ms
        silence = 0
      } else silence += ms
      const durationMs = elapsed - silence
      if (state === 'maybe') {
        if (speech >= o.minSpeechMs) {
          state = 'speech'
          return { type: 'start', agoMs: elapsed + lagOf(frame) }
        }
        if (silence < silenceThreshold(durationMs, o)) return undefined
        reset()
        return { type: 'discard' }
      }
      const reason =
        silence >= silenceThreshold(durationMs, o)
          ? 'silence'
          : elapsed >= o.maxUtteranceMs
            ? 'max-length'
            : undefined
      if (!reason) return undefined
      reset()
      return { type: 'end', reason, durationMs }
    },
  }
}
