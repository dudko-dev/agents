// A conversation by voice in the app's language: what is said aloud and listened for, and the
// sentences that say where the sound goes (tests/voice-chat.test.ts).
import { describeVoiceCall, type VoiceChatWords } from '@dudko.dev/agent-web-ui/voice-session'
import type { Translate } from '../i18n/format.ts'
import { PROVIDERS } from '../providers/registry.ts'
import { isGatewayProvider, isServerProvider } from '../providers/types.ts'
import type { ChainRoute, MinutePrice, VoiceWay } from './logic.ts'

/** A list of phrases a catalog gives as one string. */
const phrases = (text: string, ...always: string[]): string[] => [
  ...text
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean),
  ...always,
]

/** What is said to stop what runs by itself: the first of the catalog's stop phrases. */
export const stopWord = (t: Translate): string => phrases(t('talk.stopPhrases'))[0]

/** Without the words for background tasks, which the app does not run by voice. */
export const voiceWordsOf = (t: Translate) =>
  ({
    silence: t('talk.saySilence'),
    maxDuration: t('talk.sayTime'),
    stopped: t('talk.sayStopped'),
    autopilotOff: t('talk.sayAutopilotOff'),
    notReady: t('talk.sayNotReady'),
    failed: t('talk.sayFailed'),
    announce: (action) => t('talk.sayAnnounce', { action }),
    mayI: (action, code) =>
      code ? t('talk.sayMayICode', { action, code }) : t('talk.sayMayI', { action }),
    onScreen: t('talk.sayOnScreen'),
    question: (question, options) =>
      options.length ? t('talk.sayQuestion', { question, options: options.join(', ') }) : question,
    chooseOption: (options) => t('talk.sayChoose', { options: options.join(', ') }),
    describe: describeVoiceCall({
      skill: (name, server) => t('talk.saySkill', { name, server }),
      setting: (label, from, to) =>
        from === undefined || to === undefined
          ? t('talk.saySettingTo', { label, to: to ?? from ?? '' })
          : t('talk.saySetting', { label, from, to }),
      action: (label) => t('talk.sayAction', { label }),
      address: (url) => t('talk.sayAddress', { url }),
      tool: (tool, server) =>
        server === undefined
          ? t('talk.sayTool', { tool })
          : t('talk.sayServerTool', { tool, server }),
      more: t('talk.sayMore'),
      on: t('talk.sayOn'),
      off: t('talk.sayOff'),
      tools: {
        fs_write: ({ path }) => (path ? t('talk.sayWrite', { path }) : undefined),
        fs_delete: ({ path }) => (path ? t('talk.sayDelete', { path }) : undefined),
      },
    }),
    // English too: the words most people say to a machine in any language.
    stopPhrases: phrases(t('talk.stopPhrases'), 'stop'),
    autopilotOffPhrases: phrases(t('talk.askPhrases'), 'autopilot off'),
  }) satisfies Partial<VoiceChatWords>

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

/** The name a way is chosen by. */
/** A way's price, as the start dialog and the settings say it. */
export const priceText = (t: Translate, { price, under }: MinutePrice): string =>
  t(under ? 'talk.priceUnder' : 'talk.price', { price })

export const wayTitle = (t: Translate, way: VoiceWay): string =>
  t(way === 'gemini-live' ? 'talk.wayLive' : 'talk.wayChain')
