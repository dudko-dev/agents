// What a transcription is told of the speech it is given: the chat's language and, for a model
// that takes context, the phrases heard before. Each provider's own words for it.
import type { TranscribeAudio } from '@dudko.dev/agent-web-react'
import type { ProviderId } from './types.ts'

/** BCP-47 of a language, as every hint here takes its tag from. */
const TAG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/

/** The ISO 639-1 code Whisper and OpenAI take (`nb` is `no` to them); none for a longer one. */
const isoOf = (lang: string): string | undefined => {
  const code = lang.split('-')[0]!
  return code === 'nb' ? 'no' : code.length === 2 ? code : undefined
}

export type TranscriptionHints = Record<string, Record<string, string | string[]>>

export const transcriptionHints = (
  provider: ProviderId,
  modelId: string,
  lang: string | undefined,
  context: string | undefined,
): TranscriptionHints | undefined => {
  if (!lang || !TAG.test(lang)) return undefined
  const code = isoOf(lang)
  if (provider === 'google') return { google: { languageCodes: [lang] } }
  // A chat model asked for the words: told the language in its instructions; no context, which
  // would be words of the speaker's in what the model is told to do.
  if (provider === 'openrouter') return { openrouter: { language: lang } }
  if (provider === 'cloudflare-gateway')
    return code ? { 'cloudflare-gateway': { language: code } } : undefined
  if (provider !== 'openai') return undefined
  const gpt = modelId.startsWith('gpt-')
  const hints: Record<string, string | string[]> = {}
  if (code && modelId.startsWith('gpt-transcribe')) hints.languages = [code]
  else if (code) hints.language = code
  // `whisper-1` continues what a prompt says where the sound says nothing: none for it.
  if (gpt && context) hints.prompt = context
  return Object.keys(hints).length ? { openai: hints } : undefined
}

/** How much of what was heard before a transcription is told of (`withContext`). */
const CONTEXT_PHRASES = 3
const CONTEXT_CHARS = 300

/**
 * A transcription that is told the last phrases it heard in this conversation, for a model that
 * takes them as context (`transcriptionHints`). Nothing else of the chat goes with the sound:
 * these words went to the same service already, as sound.
 */
export const withContext = (
  make: (context: () => string | undefined) => TranscribeAudio,
): TranscribeAudio => {
  const heard: string[] = []
  const context = () => heard.slice(-CONTEXT_PHRASES).join(' ').slice(-CONTEXT_CHARS) || undefined
  const call = make(context)
  return async (audio, options) => {
    const before = context()
    const text = await call(audio, options)
    // The whole of what it was told, back again: the model read its context, not the sound.
    if (heard.length > 1 && text.trim() === before) return ''
    if (text.trim()) {
      heard.push(text.trim())
      heard.splice(0, heard.length - CONTEXT_PHRASES)
    }
    return text
  }
}
