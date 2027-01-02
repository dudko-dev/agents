import type { VoiceSource } from './approvals.js'

/**
 * How a voice session hears and speaks. The session decides WHAT happens - who is answered, when
 * it closes, which "yes" counts; a transport carries it: audio in, words and audio out.
 *
 * `createChainedTransport` is one of separate calls: speech to text, the host's answer, text to
 * speech. A realtime model (Gemini Live, OpenAI Realtime) is another implementation.
 *
 * The rule for every one: the model must not ACT on words the session has not released with
 * `respond` - no answer heard, no function called. The session sees an utterance first; a "yes" to
 * a request for approval is never released, and a model that hears it anyway could run the very
 * action that is being asked about. What a realtime one needs:
 * - its connection, and a short-lived key or a server of the host's for it;
 * - the provider's automatic answers OFF (OpenAI: `turn_detection.create_response: false`). A model
 *   that answers by itself and cannot be told not to (Gemini Live) has its audio AND its function
 *   calls held until `respond` (which names the utterance, `id`), and thrown away when none comes;
 * - `onUtteranceStart` from the provider's own speech events, with the time the speech BEGAN;
 * - `onTranscript` with `incomplete` when words may be missing;
 * - `onAgentSpeech` from what is PLAYED, not from what has arrived: a model sends audio faster
 *   than it is heard - and, on barge-in, the provider told how much was played
 *   (`conversation.item.truncate`);
 * - `ask` as a response outside the conversation, its words exactly the text given, checked
 *   against the transcript: `completed: false` when they differ;
 * - its released function calls through `onFunctionCall` / `sendFunctionResult`, those it takes
 *   back through `onFunctionCallCancelled`; none of them may approve;
 * - reconnecting within the provider's session limit: `onReconnecting` while it does.
 */
export interface VoiceTransport {
  /**
   * Open the microphone and listen. Called inside the person's tap, once per session; the
   * transport may ask for the permission here and nowhere else. Rejects when it cannot listen.
   *
   * Sound heard until `echoGuardMs` after the agent fell silent must never be in the transcript of
   * an utterance that began later: an echo would answer a request for approval.
   */
  open(handlers: VoiceTransportHandlers, context: { echoGuardMs: number }): Promise<void>
  /**
   * Stop everything at once: the microphone let go, sound stopped, calls aborted. An answer under
   * way ends first (`onTurnEnd`, before `close` returns). May be called while `open` is pending.
   */
  close(): void
  /**
   * Answer an utterance, by its `id` where the transport holds its audio, or any text. A later one
   * of the owner replaces an answer under way.
   */
  respond(utterance: { id?: string; text: string; source: VoiceSource }): void
  /** Say a text of the host's, after what is being said, never over the person. */
  say(text: string, options?: { lang?: string }): Promise<SpokenText>
  /**
   * The conversation's language changed (`lang` gives another one now): a model that was told it
   * once is told again, without losing the conversation. A transport that asks at each use has none.
   */
  languageChanged?(): void
  /**
   * Say a question for approval: before anything else that waits, never over the person, and not
   * to be spoken over. `completed` only when it was said to its end.
   */
  ask(text: string, context: { signal: AbortSignal; onStart: () => void }): Promise<SpokenText>
  /** While on, nothing but `ask` is said: the answer under way waits. */
  hold(on: boolean): void
  /**
   * A model that talks only: hand it what the app has to tell - a task has ended - as
   * data, for it to say in its own words. A turn like any other (`onTurnStart`, `onTurnEnd`) with
   * the `id` given back; no function of it is run. `undefined`: not now (somebody speaks, an answer
   * goes, a question waits), ask again later. A transport without it has the text said by `say`.
   */
  announce?(note: string): { id: string } | undefined
  /** What such a model is to know and say nothing about. */
  note?(text: string): void
  /**
   * Stop the answer under way, those that wait and what is being said (but a question for
   * approval). Nothing new starts by itself.
   */
  interrupt(): void
  /** Answer `onFunctionCall`. A transport whose model calls no functions has none. */
  sendFunctionResult?(id: string, output: unknown): void
}

export interface SpokenText {
  completed: boolean
  /** The part of the text that was said. */
  spoken: string
}

/** One answer of the agent. */
export interface VoiceTurn {
  id: string
  /** The answer as far as it was written. */
  text: string
  /**
   * The part of it the person was given: what the transcript should show when `interrupted`. In
   * the answer's own characters; a code block, which is not read out, counts once it was passed.
   */
  spoken: string
  /** Stopped before its end: spoken over, replaced by the next question, or the session ended. */
  interrupted: boolean
  error?: unknown
}

export interface VoiceTransportHandlers {
  /** Somebody began to speak, `agoMs` ago. Every start is followed by one `onTranscript`. */
  onUtteranceStart(utterance: { id: string; source: VoiceSource; agoMs: number }): void
  /** They stopped; the words are being recognized. */
  onUtteranceEnd(id: string): void
  /** Their words so far, where the transport has them before they end. Shown, never acted on. */
  onPartialTranscript?(id: string, text: string): void
  /** The text of a turn so far, as it is written. */
  onTurnText?(id: string, text: string): void
  /**
   * What they said; '' when nothing was (a noise, a failed recognition). `incomplete`: words may
   * be missing, at either end - the recording began after the speech did, the recognition failed,
   * the connection was lost, words were still to come. A transport must say so: "don't send it"
   * without its first word is a yes. An approval takes only a refusal from such a reply, and asks
   * again for anything else.
   *
   * `over`, where the transport knows it (the chain with `stopOn: 'words'`): the sentences of the
   * agent that sounded while these words were heard, or just before.
   */
  onTranscript(id: string, text: string, context?: { incomplete?: boolean; over?: string }): void
  /** The agent began or stopped being HEARD. */
  onAgentSpeech(speaking: boolean): void
  /** The person spoke over the agent and it stopped. The turn it stopped ends just before. */
  onBargeIn(): void
  onTurnStart(id: string): void
  onTurnEnd(turn: VoiceTurn): void
  /**
   * The model asks the host to run a function; answer with `sendFunctionResult`. Only for words
   * released with `respond`: a call made before that is held.
   */
  onFunctionCall(call: { id: string; name: string; arguments: unknown }): void
  /** The model no longer wants the result of a call (it was spoken over). */
  onFunctionCallCancelled(id: string): void
  /** The connection is being made anew: nothing is heard until it is `false` again. */
  onReconnecting(reconnecting: boolean): void
  /**
   * `fatal`: the transport cannot go on (the microphone was lost); the session ends. `utterance`:
   * it is the recognition of that utterance that failed.
   */
  onError(err: unknown, context: { fatal: boolean; utterance?: string }): void
}
