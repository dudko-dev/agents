import { generateSpeech, transcribe } from 'ai'
import type { SynthesizeSpeech, TranscribeAudio } from '@dudko.dev/agent-web-react'
import type { Translate } from '../i18n/format.ts'
import type { MessageKey } from '../i18n/en.ts'
import { PROVIDERS } from '../providers/registry.ts'
import type { Credential, ProviderId } from '../providers/types.ts'
import { providerMarker, toUserError } from '../providers/user-error.ts'

/**
 * Voice outside a run - dictation and reading aloud - through the person's own provider: each
 * call with THAT provider's key, decrypted at the call and not kept (never in React state, a log,
 * an error or a URL), to THAT provider's host (the model is built with `providerFetch`: no
 * redirect). A failure is said in the catalog's words (`toUserError` of the call's marker) -
 * never the provider's text, which can quote the key. Nothing is retried: a retry is a second
 * charge.
 */

/** The speech-to-text model in use: whose it is and which. */
export interface TranscriptionChoice {
  provider: ProviderId
  modelId: string
  label?: string
  /** Changes when that provider's credential does (what the agent is keyed on - never the key). */
  credentialVersion: number
}

/** The provider's voice in use (Settings: Voice, read aloud by the provider). */
export interface SpeechChoice extends TranscriptionChoice {
  voice: string
}

export interface VoiceDeps {
  /** Decrypt the provider's credential for this call (`state/vault.ts`'s `getCredential`). */
  credential: (provider: ProviderId) => Promise<Credential | undefined>
  t: Translate
}

/** A failed voice call in words: "Speech to text did not work: the key was refused (401)." */
export const voiceErrorText = (
  t: Translate,
  what: MessageKey,
  provider: ProviderId,
  err: unknown,
): string => {
  const said = toUserError(providerMarker(provider, err))
  return t(what, { reason: t(said.key, said.params) })
}

const noKey = (t: Translate, what: MessageKey) =>
  new Error(t(what, { reason: t('err.unauthorized', { status: 401 }) }))

/** Dictation: a recording to text, by the person's transcription model (the composer's mic). */
export const transcribeWith =
  (choice: TranscriptionChoice, deps: VoiceDeps): TranscribeAudio =>
  async (audio, { signal }) => {
    const def = PROVIDERS[choice.provider].transcription
    let credential: Credential | undefined = await deps.credential(choice.provider)
    if (!credential || !def) throw noKey(deps.t, 'voice.failed')
    try {
      const model = await def.build(choice.modelId, credential)
      credential = undefined
      const { text } = await transcribe({
        model,
        audio: new Uint8Array(await audio.blob.arrayBuffer()),
        abortSignal: signal,
        maxRetries: 0,
      })
      return text
    } catch (err) {
      if (signal.aborted) throw err
      throw new Error(voiceErrorText(deps.t, 'voice.failed', choice.provider, err))
    }
  }

/** Read aloud with the provider's voice: a piece of text to audio (played from a `blob:` URL). */
export const synthesizeWith =
  (choice: SpeechChoice, deps: VoiceDeps): SynthesizeSpeech =>
  async (text, { signal }) => {
    const def = PROVIDERS[choice.provider].speech
    let credential: Credential | undefined = await deps.credential(choice.provider)
    if (!credential || !def) throw noKey(deps.t, 'voice.readFailed')
    try {
      const model = await def.build(choice.modelId, credential)
      credential = undefined
      const { audio } = await generateSpeech({
        model,
        text,
        voice: choice.voice,
        ...(def.format ? { outputFormat: def.format } : {}),
        ...(def.instructions?.(choice.modelId)
          ? { instructions: def.instructions(choice.modelId) }
          : {}),
        abortSignal: signal,
        maxRetries: 0,
      })
      return new Blob([audio.uint8Array as Uint8Array<ArrayBuffer>], { type: audio.mediaType })
    } catch (err) {
      if (signal.aborted) throw err
      throw new Error(voiceErrorText(deps.t, 'voice.readFailed', choice.provider, err))
    }
  }
