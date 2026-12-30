/** Which ways of a voice conversation a host can offer, from what it has. */

export type VoiceWay =
  /** Google's realtime model hears and speaks (`createGeminiLiveTransport`). */
  | 'gemini-live'
  /** Speech-to-text, the chat's agent, text-to-speech (`createChainedTransport`). */
  | 'chain'

export interface VoiceWaysInput {
  /** A Google API key (or a way to get its tokens). */
  googleKey?: boolean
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
  /** Gemini Live when there is a Google key, else the chain. */
  default: VoiceWay | undefined
}

export const voiceWays = (has: VoiceWaysInput): VoiceWays => {
  const possible: VoiceWay[] = []
  if (has.googleKey) possible.push('gemini-live')
  if (has.speechToText && has.textToSpeech) possible.push('chain')
  return {
    ways: possible.map((way) => {
      const price = has.pricePerMinute?.[way]
      return price === undefined ? { way } : { way, pricePerMinute: price }
    }),
    default: possible[0],
  }
}
