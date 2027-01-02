// What of a conversation by voice is the app's to decide, with no sound and no React: the ways
// that can work, who gets the sound, whether autopilot applies (tests/voice-chat.test.ts).
import type { IClosedQuestion, ToolApprovalMode } from '@dudko.dev/agent-web'
import { voiceWays, type VoiceWay } from '@dudko.dev/agent-web-ui/voice-session'
import type { Locale } from '../i18n/detect.ts'
import { isServerProvider, type ProviderId } from '../providers/types.ts'
import type { ChatVoice, SttChoice } from '../state/use-voice.ts'

export type { VoiceWay }

/**
 * What the recognition-and-read-aloud way runs on: the routed speech to text and read aloud, as
 * if both were on (the chat's own microphone and Listen switches are no part of it).
 */
export interface ChainRoute {
  stt: SttChoice | undefined
  tts: ChatVoice['readAloud']
}

/** A minute's price, about (USD); `under`: only that it is less. */
export interface MinutePrice {
  price: string
  under?: true
}

/** What a minute costs at cloud providers, about (their public prices). */
export const VOICE_CHAT_PRICES = {
  live: '$0.012',
  /** A provider writes the sound down and another reads the answers. */
  chain: '$0.02–0.03',
  /** The answers alone are read by a provider. */
  reading: '$0.015–0.03',
} as const

/** Speech to text alone. None where the price is that of whichever model was chosen. */
const HEARING_PRICES: Partial<Record<ProviderId, MinutePrice>> = {
  openai: { price: '$0.0045' },
  'cloudflare-gateway': { price: '$0.0005' },
  google: { price: '$0.01', under: true },
}

/** The ways that can work, the default first: streaming with a Google key, else the chain. */
export const waysFor = ({
  googleKey,
  chain,
  canSpeak,
}: {
  googleKey: boolean
  chain: ChainRoute
  /** The browser has voices of its own (`speechSynthesis`). */
  canSpeak: boolean
}): VoiceWay[] =>
  voiceWays({
    googleKey,
    speechToText: chain.stt !== undefined,
    textToSpeech: chain.tts !== undefined && (chain.tts.engine !== 'device' || canSpeak),
  }).ways.map((w) => w.way)

/** The person's choice while it can work, else the default. */
export const wayOf = (
  chosen: VoiceWay | undefined,
  ways: readonly VoiceWay[],
): VoiceWay | undefined => (chosen && ways.includes(chosen) ? chosen : ways[0])

/** The providers that get the sound of the microphone held this way; none: it stays here. */
export const soundTo = (way: VoiceWay, stt: SttChoice | undefined): ProviderId[] =>
  way === 'gemini-live' ? ['google'] : stt && !('device' in stt) ? [stt.provider] : []

/** Which of them the person has not agreed to yet. */
export const notAgreed = (to: readonly ProviderId[], agreed: readonly ProviderId[]) =>
  to.filter((provider) => !agreed.includes(provider))

/**
 * The price a way is shown with, of what it really uses: none where neither side is a provider
 * that bills (the browser's voices, a model on this device, your own server).
 */
export const priceOf = (way: VoiceWay, chain: ChainRoute): MinutePrice | undefined => {
  if (way === 'gemini-live') return { price: VOICE_CHAT_PRICES.live }
  const billed = (provider: ProviderId) => !isServerProvider(provider)
  const hearing =
    chain.stt && !('device' in chain.stt) && billed(chain.stt.provider)
      ? chain.stt.provider
      : undefined
  const reading = chain.tts?.engine === 'provider' && billed(chain.tts.choice.provider)
  if (hearing) return reading ? { price: VOICE_CHAT_PRICES.chain } : HEARING_PRICES[hearing]
  return reading ? { price: VOICE_CHAT_PRICES.reading } : undefined
}

/** The chat modes a conversation may run actions in by itself; a stricter one is kept. */
export const carries = (mode: ToolApprovalMode): boolean =>
  mode === 'autopilot' || mode === 'ask-writes'

/**
 * Which warning about autopilot this build shows. Raised when what it says changes, so it is shown
 * again to people who accepted an earlier one: 2 - actions that cannot be undone run too.
 */
export const AUTOPILOT_WARNING = 2

/**
 * Whether the start dialog warns that autopilot will be on: the setting is on, the chat asks
 * about changes, and this warning was not accepted before (`seen` is the one that was, 0 none).
 */
export const warnsAutopilot = ({
  setting,
  mode,
  seen,
}: {
  setting: boolean
  mode: ToolApprovalMode
  seen: number
}): boolean => setting && mode === 'ask-writes' && seen < AUTOPILOT_WARNING

/**
 * The `autopilot` of `createVoiceChat`, always given (its own default is on). On only with the
 * setting on and the person's word for it: the chat is on autopilot already, the warning shown
 * now was accepted (`accepted`, the dialog's choice), or one before it was.
 */
export const autopilotFor = ({
  setting,
  mode,
  seen,
  accepted,
}: {
  setting: boolean
  mode: ToolApprovalMode
  seen: number
  accepted: boolean
}): boolean => {
  if (!setting || !carries(mode)) return false
  return warnsAutopilot({ setting, mode, seen }) ? accepted : true
}

/** Where each of the app's languages is spoken, for a locale the browser names no region of. */
const REGIONS: Record<Locale, string> = {
  en: 'en-US',
  be: 'be-BY',
  bg: 'bg-BG',
  ca: 'ca-ES',
  cs: 'cs-CZ',
  da: 'da-DK',
  de: 'de-DE',
  el: 'el-GR',
  'es-419': 'es-US',
  es: 'es-ES',
  fi: 'fi-FI',
  'fr-CA': 'fr-CA',
  fr: 'fr-FR',
  gn: 'gn-PY',
  hr: 'hr-HR',
  ht: 'ht-HT',
  hu: 'hu-HU',
  it: 'it-IT',
  nb: 'nb-NO',
  nl: 'nl-NL',
  pl: 'pl-PL',
  'pt-BR': 'pt-BR',
  pt: 'pt-PT',
  qu: 'qu-PE',
  ro: 'ro-RO',
  ru: 'ru-RU',
  sk: 'sk-SK',
  sq: 'sq-AL',
  'sr-Latn': 'sr-RS',
  sr: 'sr-RS',
  sv: 'sv-SE',
  tr: 'tr-TR',
  uk: 'uk-UA',
}

/** The codes Google's Live API lists for its speech; another one it may refuse. */
const LIVE_LANGUAGES = new Set([
  'de-DE',
  'en-AU',
  'en-GB',
  'en-IN',
  'en-US',
  'es-ES',
  'es-US',
  'fr-CA',
  'fr-FR',
  'it-IT',
  'nl-NL',
  'pl-PL',
  'pt-BR',
  'ru-RU',
  'tr-TR',
])

/** The person's language with a region (BCP-47): the browser's own region of it where it has one. */
export const speechLang = (locale: Locale, languages: readonly string[], way: VoiceWay): string => {
  const base = locale.split('-')[0]
  const same = languages.filter((l) => /^[a-z]{2,3}-[A-Z]{2}$/.test(l) && l.split('-')[0] === base)
  if (way === 'chain') return same[0] ?? REGIONS[locale]
  return (
    same.find((l) => LIVE_LANGUAGES.has(l)) ??
    (LIVE_LANGUAGES.has(REGIONS[locale]) ? REGIONS[locale] : 'en-US')
  )
}

/** The languages a chat can be given (`chat_language`): the app's speech regions and Google's. */
export const CHAT_LANGUAGES: readonly string[] = [
  ...new Set([...Object.values(REGIONS), ...LIVE_LANGUAGES]),
].sort()

/** What a live model is sent for a chat's language: one of Google's list, American else. */
export const liveLang = (lang: string): string => {
  if (LIVE_LANGUAGES.has(lang)) return lang
  const base = lang.split('-')[0]
  return [...LIVE_LANGUAGES].find((l) => l.split('-')[0] === base) ?? 'en-US'
}

/** Whether what was said may be answered only with a network: the sound goes to a cloud. */
export const needsNetwork = (way: VoiceWay, stt: SttChoice | undefined): boolean =>
  soundTo(way, stt).some((provider) => !isServerProvider(provider))

/** Why a conversation failed, where the app knows better than its views; else undefined. */
export const failureOf = (error: unknown, online: boolean): 'offline' | 'key' | undefined => {
  if (!online) return 'offline'
  const { name, message } = (error && typeof error === 'object' ? error : {}) as {
    name?: unknown
    message?: unknown
  }
  // Google closes the socket of a key it refuses, saying why.
  return name === 'GeminiLiveError' &&
    /api[ _-]?key|unauthenticated|permission[ _-]?denied|credential|\b40[13]\b/i.test(
      String(message),
    )
    ? 'key'
    : undefined
}

/**
 * The reader of a spoken answer to a request for approval: a quick model, asked about the reply
 * ALONE - what the request is about (a file's text, a page) is no part of what it judges.
 */
export const replyReaderOf =
  (
    decide: (
      question: IClosedQuestion,
      how: { signal: AbortSignal },
    ) => Promise<string | undefined>,
  ) =>
  async (
    { reply }: { reply: string },
    { signal }: { signal: AbortSignal },
  ): Promise<'allow' | 'deny' | 'unclear'> => {
    const verdict = await decide(
      {
        question:
          'A voice assistant asked the person to allow an action, and this is what was said next. Does it allow it?',
        options: [
          { id: 'allow', description: 'It plainly allows the action.' },
          { id: 'deny', description: 'It refuses, or asks to stop or to wait.' },
          {
            id: 'unclear',
            description:
              'Anything else: another request, a question, talk among people, or it cannot be told.',
          },
        ],
        context: `The words (JSON): ${JSON.stringify(reply)}`,
      },
      { signal },
    )
    return verdict === 'allow' || verdict === 'deny' ? verdict : 'unclear'
  }
