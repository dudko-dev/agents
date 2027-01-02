// The `./voice-session` entry: a hands-free conversation as a store - the session, its parts (the
// end of a turn, sentences, the speech queue, approvals by voice, the speech detector), the
// transports and `createVoiceChat`, which joins them to a chat. Its own entry: a chat without the
// voice mode carries none of it. No framework, no core; only the realtime transports (Google,
// OpenAI) and the speech of ElevenLabs open a connection, once the session is started.
export * from './voice/endpointer.js'
export * from './voice/echo-gate.js'
export * from './voice/sentences.js'
export * from './voice/speech-queue.js'
export { VOICE_FADE_OUT_MS } from './voice/fade.js'
export * from './voice/approvals.js'
export * from './voice/transport.js'
export * from './voice/chained-transport.js'
export {
  createGeminiLiveAudio,
  GEMINI_LIVE_CAPTURE_WORKLET,
  type GeminiLiveAudio,
  type GeminiLiveAudioOptions,
} from './voice/gemini-live-audio.js'
export {
  GeminiLiveError,
  type GeminiLiveCredential,
  type GeminiLiveSocket,
} from './voice/gemini-live-connection.js'
export * from './voice/gemini-live-transport.js'
export type { RealtimeAudio, RealtimeAudioOptions } from './voice/realtime-audio.js'
export {
  createOpenAIRealtimeAudio,
  OPENAI_REALTIME_CAPTURE_WORKLET,
} from './voice/openai-realtime-audio.js'
export {
  OpenAIRealtimeError,
  type OpenAIRealtimeCredential,
  type OpenAIRealtimeSocket,
} from './voice/openai-realtime-connection.js'
export * from './voice/openai-realtime-transport.js'
export {
  ElevenLabsError,
  type ElevenLabsCredential,
  type ElevenLabsRegion,
  type ElevenLabsSocket,
  type ElevenLabsUse,
} from './voice/elevenlabs-connection.js'
export * from './voice/elevenlabs-speech.js'
export { GeminiDuplexError, type GeminiDuplexCredential } from './voice/gemini-duplex-connection.js'
export * from './voice/gemini-duplex-transport.js'
export * from './voice/session.js'
export * from './voice/chat.js'
export * from './voice/chat-words.js'
export * from './voice/task-words.js'
export {
  geminiFunctionsOf,
  type VoiceChatTask,
  type VoiceTaskRun,
  type VoiceTasksOptions,
} from './voice/tasks.js'
export { cleanAssistantName, VOICE_ADDRESSED_MS } from './voice/addressed.js'
export * from './voice/autopilot.js'
export * from './voice/reply-question.js'
export * from './voice/choose.js'
export * from './voice/detector.js'
export * from './voice/view.js'
export * from './voice/turns.js'
export * from './voice/tasks-view.js'
