// A conversation by voice in the app's language: what is said aloud and listened for (the library's
// own words), and the sentences that say where the sound goes (tests/voice-chat.test.ts).
import type { VoiceChatWords } from '@dudko.dev/agent-web-ui/voice-session'
import { voiceWordsIn } from '../i18n/catalogs.ts'
import { localeOf, type Translate } from '../i18n/format.ts'
import { PROVIDERS } from '../providers/registry.ts'
import { isGatewayProvider, isServerProvider } from '../providers/types.ts'
import { priceOf, type ChainRoute, type MinutePrice, type VoiceWay } from './logic.ts'

/** The words of a conversation, in the language `t` translates into. */
export const voiceWordsOf = (t: Translate): VoiceChatWords => voiceWordsIn(localeOf(t))

/** What is said to stop what runs by itself: the first of the language's stop phrases. */
export const stopWord = (t: Translate): string => voiceWordsOf(t).stopPhrases[0]

/** Where the microphone's sound goes when it is held this way. */
export const soundSentence = (t: Translate, way: VoiceWay, chain: ChainRoute): string => {
  if (way === 'gemini-live') return t('talk.soundLive')
  const { stt } = chain
  if (!stt || 'device' in stt) return t('talk.soundHere')
  if (isGatewayProvider(stt.provider)) return t('talk.soundGateway')
  return t(isServerProvider(stt.provider) ? 'talk.soundServer' : 'talk.soundSent', {
    provider: PROVIDERS[stt.provider].label,
  })
}

/** Who reads the answers aloud; nothing for the streamed way, whose sentence says it. */
export const readSentence = (t: Translate, way: VoiceWay, chain: ChainRoute): string => {
  if (way === 'gemini-live' || !chain.tts) return ''
  if (chain.tts.engine === 'provider')
    return t('talk.readBy', { provider: PROVIDERS[chain.tts.choice.provider].label })
  return t(chain.tts.engine === 'device' ? 'talk.readBrowser' : 'talk.readHere')
}

/** What writes the words down and what reads the answers, as voice turn by turn names them, and
 * what it costs and where the sound goes. */
export const turnEngines = (
  t: Translate,
  chain: ChainRoute,
): { recognition: string; voice: string; note: string } => {
  const { stt, tts } = chain
  const price = priceOf('chain', chain)
  return {
    recognition: !stt ? '' : 'device' in stt ? t('od.title') : PROVIDERS[stt.provider].label,
    voice:
      tts?.engine === 'provider'
        ? PROVIDERS[tts.choice.provider].label
        : t(
            tts?.engine === 'clone'
              ? 'voice.readClone'
              : tts?.engine === 'model'
                ? 'voice.readModel'
                : 'voice.readDevice',
          ),
    note: [
      price ? `${priceText(t, price)}.` : '',
      soundSentence(t, 'chain', chain),
      readSentence(t, 'chain', chain),
    ]
      .filter(Boolean)
      .join(' '),
  }
}

/** The name a way is chosen by. */
/** A way's price, as the start dialog and the settings say it. */
export const priceText = (t: Translate, { price, under }: MinutePrice): string =>
  t(under ? 'talk.priceUnder' : 'talk.price', { price })

export const wayTitle = (t: Translate, way: VoiceWay): string =>
  t(way === 'gemini-live' ? 'talk.wayLive' : 'talk.wayChain')
