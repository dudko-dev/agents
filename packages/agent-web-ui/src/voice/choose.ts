/** Which ways of a voice conversation a host can offer, from what it has. */

export type VoiceWay =
  /** Google's realtime model hears and speaks (`createGeminiLiveTransport`). */
  | 'gemini-live'
  /** OpenAI's realtime model does (`createOpenAIRealtimeTransport`). */
  | 'openai-realtime'
  /** Speech-to-text, the chat's agent, text-to-speech (`createChainedTransport`). */
  | 'chain'
  /** Google's model that listens while it speaks, paid by the minute (`createGeminiDuplexTransport`). */
  | 'gemini-duplex'

export interface VoiceWaysInput {
  /** A Google API key (or a way to get its tokens). */
  googleKey?: boolean
  /** An OpenAI API key (or a way to get client secrets). */
  openaiKey?: boolean
  /** Offer Google's duplex model too, with a Google key: the last way, never the default. */
  duplex?: boolean
  speechToText?: boolean
  /** A provider's voice or the device's. */
  textToSpeech?: boolean
  /** What a minute costs each way, in the host's own money and words. */
  pricePerMinute?: Partial<Record<VoiceWay, number>>
}

export interface VoiceWayChoice {
  way: VoiceWay
  pricePerMinute?: number
}

export interface VoiceWays {
  /** The ways that can work, the default first. Empty: no voice conversation. */
  ways: VoiceWayChoice[]
  /** Gemini Live with a Google key, else OpenAI Realtime with an OpenAI key, else the chain. */
  default: VoiceWay | undefined
}

export const voiceWays = (has: VoiceWaysInput): VoiceWays => {
  const possible: VoiceWay[] = []
  if (has.googleKey) possible.push('gemini-live')
  if (has.openaiKey) possible.push('openai-realtime')
  if (has.speechToText && has.textToSpeech) possible.push('chain')
  if (has.googleKey && has.duplex) possible.push('gemini-duplex')
  return {
    ways: possible.map((way) => {
      const price = has.pricePerMinute?.[way]
      return price === undefined ? { way } : { way, pricePerMinute: price }
    }),
    default: possible[0],
  }
}
