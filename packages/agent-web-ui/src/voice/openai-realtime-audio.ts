import {
  captureWorklet,
  createRealtimeAudio,
  REALTIME_OUTPUT_RATE,
  type RealtimeAudio,
  type RealtimeAudioOptions,
} from './realtime-audio.js'

const NAME = 'dd-openai-realtime-capture'

/** The AudioWorklet that turns the microphone into the 24 kHz PCM OpenAI hears; for `workletUrl`. */
export const OPENAI_REALTIME_CAPTURE_WORKLET = captureWorklet(NAME, REALTIME_OUTPUT_RATE)

/** The microphone and the loudspeaker of the OpenAI Realtime transport, both at 24 kHz. */
export const createOpenAIRealtimeAudio = (options: RealtimeAudioOptions = {}): RealtimeAudio =>
  createRealtimeAudio({ name: NAME, code: OPENAI_REALTIME_CAPTURE_WORKLET }, options)
