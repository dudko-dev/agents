/** Why a recording was not transcribed - said in the catalog's words (`user-error.ts`). */
export type VoiceInputReason = 'no-transcript' | 'unreadable' | 'too-long'

/**
 * A recording the app's own speech-to-text step refused or could not use (`openrouter-voice.ts`):
 * the model's answer was not a transcript, the device could not decode the audio, or it was too
 * long. Its own module: `user-error.ts` reads it without loading the transcription code.
 */
export class VoiceInputError extends Error {
  readonly reason: VoiceInputReason
  constructor(reason: VoiceInputReason) {
    super(`voice input: ${reason}`)
    this.name = 'VoiceInputError'
    this.reason = reason
  }
}
