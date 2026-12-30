import {
  captureWorklet,
  createRealtimeAudio,
  type RealtimeAudio,
  type RealtimeAudioOptions,
} from './realtime-audio.js'

/** What the Live API hears: 16-bit PCM, mono, at this rate. */
const GEMINI_LIVE_INPUT_RATE = 16_000
const NAME = 'dd-gemini-live-capture'

/** The microphone (pieces at 16 kHz) and the loudspeaker (24 kHz) of the Gemini Live transport. */
export type GeminiLiveAudio = RealtimeAudio

export type GeminiLiveAudioOptions = RealtimeAudioOptions

/** The AudioWorklet that turns the microphone into 16 kHz PCM; for `workletUrl`. */
export const GEMINI_LIVE_CAPTURE_WORKLET = captureWorklet(NAME, GEMINI_LIVE_INPUT_RATE)

export const createGeminiLiveAudio = (options: GeminiLiveAudioOptions = {}): GeminiLiveAudio =>
  createRealtimeAudio({ name: NAME, code: GEMINI_LIVE_CAPTURE_WORKLET }, options)
