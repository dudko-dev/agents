import type { VoiceTransport, VoiceTransportHandlers } from '@dudko.dev/agent-web-ui/voice-session'
import type { Address } from '../address.ts'

/**
 * A transport that answers only what was said to the bot. The rule of every transport is that its
 * model must not act on words that were not released with `respond`: its answer to them is thrown
 * away, its function calls too. So an utterance that was not for the bot is simply not released.
 */
export const onlyWhenAddressed = (
  transport: VoiceTransport,
  address: Address,
  { now, opens }: { now: () => number; opens: () => boolean },
): VoiceTransport => {
  const forBot = new Set<string>()
  return {
    ...transport,
    open(handlers: VoiceTransportHandlers, context) {
      return transport.open(
        {
          ...handlers,
          onUtteranceStart(utterance) {
            address.began(utterance.id, now() - Math.max(0, utterance.agoMs))
            handlers.onUtteranceStart(utterance)
          },
          onTranscript(id, text, more) {
            if (address.isForBot(id, text, now())) forBot.add(id)
            handlers.onTranscript(id, text, more)
            forBot.delete(id)
          },
          onAgentSpeech(speaking) {
            address.speaking(speaking, now(), opens())
            handlers.onAgentSpeech(speaking)
          },
        },
        context,
      )
    },
    respond(utterance) {
      if (utterance.id !== undefined && forBot.has(utterance.id)) transport.respond(utterance)
    },
  }
}
