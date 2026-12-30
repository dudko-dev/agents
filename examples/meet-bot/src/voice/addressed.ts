import type { VoiceTransport, VoiceTransportHandlers } from '@dudko.dev/agent-web-ui/voice-session'
import type { Address } from '../address.ts'

export const NOT_ASKED = {
  ok: false,
  error: 'not-asked',
  message: 'Nobody in the call asked for this.',
}

/**
 * A transport that answers only what was said to the bot. The rule of every transport is that its
 * model must not act on words that were not released with `respond`: its answer to them is thrown
 * away, its function calls too. So an utterance that was not for the bot is simply not released.
 *
 * Gemini's keeps to it but in two cases, where it cannot tell: the connection was lost before the
 * words came, and an answer that comes before any sign of speech. Then nobody asked as far as this
 * knows, and what the model says is stopped, what it calls refused, until something is released.
 */
export const onlyWhenAddressed = (
  transport: VoiceTransport,
  address: Address,
  {
    now,
    opens,
    ready,
  }: {
    now: () => number
    opens: () => boolean
    /** Until then nothing is answered, whoever it was said to. */
    ready: () => boolean
  },
): VoiceTransport => {
  const forBot = new Set<string>()
  let asked = false
  let reconnecting = false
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
            if (address.isForBot(id, text, now()) && ready()) forBot.add(id)
            // Not after a noise: that has no words either, and takes no answer from who asked before.
            else if (more?.incomplete && reconnecting) asked = false
            handlers.onTranscript(id, text, more)
            forBot.delete(id)
          },
          onReconnecting(on) {
            reconnecting = on
            handlers.onReconnecting(on)
          },
          onTurnStart(id) {
            handlers.onTurnStart(id)
            if (!asked) transport.interrupt()
          },
          onFunctionCall(call) {
            if (asked) return handlers.onFunctionCall(call)
            transport.sendFunctionResult?.(call.id, NOT_ASKED)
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
      if (utterance.id === undefined || !forBot.has(utterance.id)) return
      asked = true
      transport.respond(utterance)
    },
  }
}
