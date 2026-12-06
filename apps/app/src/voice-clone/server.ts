import { ProviderError, errorOfStatus } from '../providers/errors.ts'
import {
  guardedFetch,
  localVoiceBaseOf,
  localVoiceKeyOf,
  unreachableError,
  type AnyFetch,
} from '../providers/local.ts'
import { providerFetch } from '../providers/http.ts'
import type { Credential } from '../providers/types.ts'
import { CLIP_LIMITS, VOICE_NAME, type VoiceApi } from './own.ts'

/**
 * A voice of the person's own, made and deleted on THEIR server - the only place a clip goes.
 * Two shapes, as the servers document them (read 2026-12-06):
 * - `vllm` - vLLM-Omni's speech API: `POST {base}/audio/voices` (multipart: `audio_sample`, `name`,
 *   `consent` - "a consent recording ID, stored as metadata"), `DELETE {base}/audio/voices/{name}`;
 *   `/audio/speech` then takes `voice: <name>` (Qwen3-TTS Base, VoxCPM2, Fish Speech).
 * - `chatterbox` - Chatterbox TTS API (travisvn/chatterbox-tts-api): `POST {base}/voices`
 *   (multipart: `voice_file`, `voice_name`), `DELETE {base}/voices/{name}`; `voice: <name>`.
 * - `named` - a voice the server already holds (openedai-speech's `voice_to_speaker.yaml` with an
 *   XTTS v2 clip, Chatterbox TTS Server's predefined voices, a CosyVoice speaker): nothing is sent;
 *   deleting it only forgets it here.
 *
 * Every request goes through the server's guarded fetch (under the voice server's address only,
 * no redirect), with the key only when the voice server IS the server (`localVoiceKeyOf`).
 * THE CONSENT GATE: nothing - no request at all - before the person confirmed that the voice is
 * theirs or that they have the speaker's permission (`consent === true`, checked first).
 */

/** The person did not confirm the consent: nothing was sent. */
export class VoiceConsentError extends Error {
  override readonly name = 'VoiceConsentError'
  constructor() {
    super('The person did not confirm that the voice is theirs or that they may use it.')
  }
}

/** Why a clip or a name is refused before anything is sent. */
export type VoiceInputProblem = 'name' | 'empty' | 'too-big' | 'not-audio'

export class VoiceInputRefused extends Error {
  override readonly name = 'VoiceInputRefused'
  readonly problem: VoiceInputProblem
  constructor(problem: VoiceInputProblem) {
    super(`The voice was refused before anything was sent: ${problem}`)
    this.problem = problem
  }
}

/** What the server is told of the consent (vLLM-Omni keeps it with the voice). */
export const consentNote = (now: number): string =>
  `confirmed-in-app:${new Date(now).toISOString().slice(0, 10)}`

/** The file name a clip goes under (the servers read the format from it when the type is missing). */
const fileNameOf = (clip: Blob): string => {
  const type = clip.type.split(';')[0]
  const ext =
    type === 'audio/wav' || type === 'audio/x-wav' || type === 'audio/wave'
      ? 'wav'
      : type === 'audio/mpeg'
        ? 'mp3'
        : type === 'audio/ogg'
          ? 'ogg'
          : type === 'audio/flac'
            ? 'flac'
            : type === 'audio/mp4' || type === 'audio/x-m4a'
              ? 'm4a'
              : 'webm'
  return `clip.${ext}`
}

/** The voice server's fetch: under its address only; its key only when it is the server itself. */
const voiceFetch = (
  credential: Credential,
  fetchImpl: AnyFetch,
): { base: string; send: AnyFetch; headers: Record<string, string> } => {
  const base = localVoiceBaseOf(credential)
  const key = localVoiceKeyOf(credential)
  return {
    base,
    send: guardedFetch(base, fetchImpl),
    headers: key ? { authorization: `Bearer ${key}` } : {},
  }
}

const sendOrSay = async (
  base: string,
  send: AnyFetch,
  url: string,
  init: RequestInit,
  fetchImpl: AnyFetch,
): Promise<Response> => {
  try {
    return await send(url, { ...init, redirect: 'error', credentials: 'omit' })
  } catch (err) {
    if (err instanceof ProviderError) throw err
    // No answer at all: CORS, the browser's permission, or nothing listening - said which.
    throw await unreachableError(base, fetchImpl)
  }
}

/**
 * Make a voice on the person's server from their clip. `consent` must be `true` - else nothing is
 * sent (`VoiceConsentError`). A `named` voice sends nothing at all (the server has it already).
 */
export const createServerVoice = async (input: {
  credential: Credential
  api: VoiceApi
  name: string
  clip: Blob | undefined
  consent: boolean
  now?: number
  fetchImpl?: AnyFetch
}): Promise<void> => {
  if (input.consent !== true) throw new VoiceConsentError()
  if (!VOICE_NAME.test(input.name)) throw new VoiceInputRefused('name')
  if (input.api === 'named') return
  const clip = input.clip
  if (!clip || clip.size === 0) throw new VoiceInputRefused('empty')
  if (clip.size > CLIP_LIMITS.maxBytes) throw new VoiceInputRefused('too-big')
  if (clip.type && !clip.type.startsWith('audio/')) throw new VoiceInputRefused('not-audio')
  const fetchImpl = input.fetchImpl ?? providerFetch
  const { base, send, headers } = voiceFetch(input.credential, fetchImpl)
  const form = new FormData()
  if (input.api === 'vllm') {
    form.append('audio_sample', clip, fileNameOf(clip))
    form.append('name', input.name)
    form.append('consent', consentNote(input.now ?? Date.now()))
  } else {
    form.append('voice_file', clip, fileNameOf(clip))
    form.append('voice_name', input.name)
  }
  const url = input.api === 'vllm' ? `${base}/audio/voices` : `${base}/voices`
  const res = await sendOrSay(base, send, url, { method: 'POST', headers, body: form }, fetchImpl)
  if (!res.ok) throw errorOfStatus(res.status)
}

/**
 * Ask the server to delete a voice made there. `deleted`: it did (or it had none of that name:
 * 404); `kept`: a named voice - the app never made it and asks nothing. A failure throws in words.
 */
export const deleteServerVoice = async (input: {
  credential: Credential
  api: VoiceApi
  name: string
  fetchImpl?: AnyFetch
}): Promise<'deleted' | 'kept'> => {
  if (input.api === 'named') return 'kept'
  if (!VOICE_NAME.test(input.name)) throw new VoiceInputRefused('name')
  const fetchImpl = input.fetchImpl ?? providerFetch
  const { base, send, headers } = voiceFetch(input.credential, fetchImpl)
  const path = input.api === 'vllm' ? 'audio/voices' : 'voices'
  const url = `${base}/${path}/${encodeURIComponent(input.name)}`
  const res = await sendOrSay(base, send, url, { method: 'DELETE', headers }, fetchImpl)
  if (!res.ok && res.status !== 404) throw errorOfStatus(res.status)
  return 'deleted'
}
