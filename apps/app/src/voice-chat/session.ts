// Chrome's build reads this file with its own settings, which do not name Vite's `?url` imports.
/// <reference types="vite/client" />
// What one conversation by voice is made of: the chat it drives and how it hears and speaks.
// The keys stay where they are kept: read at each call, never put in an event or a message.
import type { AgentController } from '@dudko.dev/agent-web-ui/controller'
import {
  createBrowserVoiceDetector,
  type VoiceChatController,
  type VoiceChatTransport,
  type VoiceTurnsChat,
  type VoiceTurnsOptions,
} from '@dudko.dev/agent-web-ui/voice-session'
import { deviceSpeakerOf } from '../agent/speaker.ts'
import { synthesizeWith, transcribeWith } from '../agent/voice.ts'
import { transcribeOnDeviceWith } from '../device-models/adapters.ts'
import type { Locale } from '../i18n/detect.ts'
import type { Translate } from '../i18n/format.ts'
import { modelsStore, voiceModelsOf } from '../models/store.ts'
import { PROVIDERS } from '../providers/registry.ts'
import { getCredential } from '../state/vault.ts'
import { withContext } from '../providers/transcription-hints.ts'
import { liveLang, speechLang, type ChainRoute, type VoiceWay } from './logic.ts'
// The audio worklets as files of the app's own origin: the page's policy runs no `blob:` script
// (tests/voice-chat.test.ts holds them to the library's).
import captureUrl from './worklets/capture.js?url&no-inline'
import detectorUrl from './worklets/detector.js?url&no-inline'

/** The shown chat as the conversation drives it; a run goes the way a typed message's does. */
export const chatOf = (
  controller: AgentController,
  run: AgentController['run'],
): VoiceChatController => ({
  getSnapshot: () => controller.getSnapshot(),
  subscribe: (listener) => controller.subscribe(listener),
  run,
  stop: () => controller.stop(),
  send: (text, options) => controller.send(text, options),
  sendRemote: (text) => controller.sendRemote(text),
  stopRemote: () => controller.stopRemote(),
  approve: (id, options) => controller.approve(id, options),
  deny: (id, reason) => controller.deny(id, reason),
  answerQuestion: (id, answer) => controller.answerQuestion(id, answer),
  record: (exchange, sessionId) => controller.record(exchange, sessionId),
  showSpoken: (messageId, spoken, sessionId) => controller.showSpoken(messageId, spoken, sessionId),
  askAboutWrites: () => controller.askAboutWrites(),
  decide: (question, how) => controller.decide(question, how),
  forgetSession: (id, options) => controller.forgetSession(id, options),
  get taskHost() {
    return controller.taskHost
  },
  get agent() {
    return controller.agent
  },
  get disposed() {
    return controller.disposed
  },
})

/** The shown chat as voice turn by turn drives it. */
export const turnsChatOf = (
  controller: AgentController,
  run: AgentController['run'],
): VoiceTurnsChat => ({
  getSnapshot: () => controller.getSnapshot(),
  subscribe: (listener) => controller.subscribe(listener),
  run,
  approve: (id, options) => controller.approve(id, options),
  deny: (id, reason) => controller.deny(id, reason),
  askAboutWrites: () => controller.askAboutWrites(),
  decide: (question, how) => controller.decide(question, how),
  markHeard: (messageId, offset, sessionId) => controller.markHeard(messageId, offset, sessionId),
  get disposed() {
    return controller.disposed
  },
})

interface Speech {
  chain: ChainRoute
  locale: Locale
  t: Translate
  /** A call for speech failed, in the app's words; `undefined`: one worked again. */
  onProblem: (words: string | undefined) => void
}

/** Speech to text and read aloud of their own: a provider's, or this device's. */
const chainOf = ({
  chain,
  locale,
  t,
  onProblem,
}: Speech): Pick<VoiceTurnsOptions, 'input' | 'transcribe' | 'synthesize' | 'speak'> => {
  const { stt, tts } = chain
  if (!stt || !tts) throw new Error(t('talk.errorStart'))
  const models = voiceModelsOf(
    (provider, ids) => void modelsStore.refused(provider, ids).catch(() => {}),
  )
  const deps = { credential: getCredential, t, models }
  /** The same call, telling what failed in the app's words. */
  const told =
    <A, B extends { signal: AbortSignal }, R>(call: (a: A, b: B) => Promise<R>) =>
    async (a: A, b: B): Promise<R> => {
      try {
        const result = await call(a, b)
        onProblem(undefined)
        return result
      } catch (err) {
        if (!b.signal.aborted && err instanceof Error) onProblem(err.message)
        throw err
      }
    }
  const detector = createBrowserVoiceDetector({ workletUrl: detectorUrl })
  // Every call is told the chat's language, which the mode gives with the recording.
  const recognise =
    'device' in stt
      ? transcribeOnDeviceWith(stt.device, locale, t)
      : withContext((context) => transcribeWith(stt, deps, { context }))
  return {
    input: { detector, record: detector.record },
    transcribe: told(recognise),
    // A provider's audio plays through the queue, on an element the tap unlocks.
    ...(tts.engine === 'provider'
      ? { synthesize: told(synthesizeWith(tts.choice, deps)) }
      : { speak: deviceSpeakerOf(tts, { t, locale, onOtherLanguage: () => {} }) }),
  }
}

export const transportOf = ({
  way,
  chatLanguage,
  ...speech
}: Speech & {
  way: VoiceWay
  /** The language the chat in view has of its own (`'app'`: none), as it is now. */
  chatLanguage: () => string
}): VoiceChatTransport => {
  const { locale, t } = speech
  const lang = speechLang(locale, navigator.languages, way)
  if (way === 'gemini-live')
    return {
      kind: 'gemini-live',
      // A live model takes only the languages of Google's list.
      lang: () => {
        const own = chatLanguage()
        return own === 'app' ? lang : liveLang(own)
      },
      workletUrl: captureUrl,
      credentials: async () => {
        const apiKey = (await getCredential('google'))?.apiKey
        if (!apiKey) throw new Error(t('talk.errorKey', { provider: PROVIDERS.google.label }))
        return { apiKey }
      },
    }
  const { input, ...voice } = chainOf(speech)
  return { kind: 'chain', lang, inputs: input, ...voice }
}

/** What voice turn by turn hears and speaks with: the chain's. */
export const turnsAudioOf = (speech: Speech) => ({
  lang: speechLang(speech.locale, navigator.languages, 'chain'),
  ...chainOf(speech),
})
