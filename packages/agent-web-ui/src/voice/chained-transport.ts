import type { VoiceSource } from './approvals.js'
import {
  createEndpointer,
  type EndpointerOptions,
  type VoiceActivityDetector,
  type VoiceFrame,
} from './endpointer.js'
import type { TranscribeAudio } from './recognizer.js'
import { startRecording, type Recording } from './record.js'
import { createSentenceSegmenter } from './sentences.js'
import { languageOfText, speakableText } from './speak.js'
import {
  createSpeechQueue,
  type EnqueueOptions,
  type SpeechItem,
  type SpeechQueueOptions,
} from './speech-queue.js'
import type { SpokenText, VoiceTransport, VoiceTransportHandlers } from './transport.js'

/** One microphone (or a call's sound) the transport listens to. */
export interface VoiceInput {
  /** Whose voice comes through it (default `'owner'`). Only the owner stops the agent. */
  source?: VoiceSource
  detector: VoiceActivityDetector
  /**
   * Start recording it (default: `startRecording()`, the device's microphone). It is recorded
   * while the session listens; only an utterance's recording goes to `transcribe`, the rest is
   * thrown away every few seconds. Called often: hand out clones of ONE stream, so that the
   * microphone is asked for once.
   */
  record?: () => Promise<Recording>
}

export interface ChainedTransportOptions extends Pick<
  SpeechQueueOptions,
  'synthesize' | 'speak' | 'createAudio' | 'objectUrl' | 'bargeInMs'
> {
  inputs: VoiceInput | readonly VoiceInput[]
  /** The speech-to-text call. */
  transcribe: TranscribeAudio
  /**
   * The answer to an utterance, as it is written. Yield nothing to stay silent (somebody else in
   * a call was speaking). `signal` is aborted when the answer is stopped.
   */
  respond: (
    text: string,
    context: { source: VoiceSource; signal: AbortSignal },
  ) => AsyncIterable<string>
  /** The person's language (BCP-47): a hint for recognition, and the voice for texts in its script. */
  lang?: string
  /** When an utterance ends. */
  endpointer?: EndpointerOptions
}

/** How much quiet a recording may gather before it is started anew. */
const RENEW_MS = 10_000

interface Turn {
  id: string
  text: string
  items: SpeechItem[]
  controller: AbortController
  over: boolean
}

/**
 * The transport made of separate calls: the recording of an utterance -> `transcribe` ->
 * `respond` -> its sentences -> `synthesize` (or a browser voice, `speak`). Works with any
 * provider of each; the answer starts after its first sentence, not after its last.
 */
export const createChainedTransport = (options: ChainedTransportOptions): VoiceTransport => {
  const inputs = [options.inputs].flat() as VoiceInput[]
  let session: ReturnType<typeof listen> | undefined

  const listen = (handlers: VoiceTransportHandlers) => {
    const closing = new AbortController()
    const lang = options.lang ?? ''
    /** Utterances under way, of anybody. */
    const talking = new Set<string>()
    let ids = 0
    let held = false
    let turn: Turn | undefined
    /** Utterances of others waiting for their answer. */
    const waiting: { text: string; source: VoiceSource }[] = []
    const closed = () => closing.signal.aborted

    const queue = createSpeechQueue({
      ...options,
      canStart: ({ urgent }) => !closed() && talking.size === 0 && (urgent || !held),
      onSpeaking: (speaking) => {
        handlers.onAgentSpeech(speaking)
        // What the microphones heard of it must not be in the next utterance's recording.
        if (!speaking) for (const channel of channels) channel.forget()
      },
      onBargeIn: () => {
        stopTurn()
        handlers.onBargeIn()
      },
      onFailed: (item, err) => {
        if (turn?.items.includes(item)) stopTurn(err)
        else handlers.onError(err, { fatal: false })
      },
    })

    const optionsOf = (text: string): EnqueueOptions => ({
      speech: speakableText(text),
      lang: languageOfText(text, [options.lang]),
    })

    // ── answers ──

    const endTurn = (t: Turn, interrupted: boolean, error?: unknown) => {
      if (t.over) return
      t.over = true
      if (turn === t) turn = undefined
      t.controller.abort()
      queue.remove(...t.items)
      let spoken = ''
      for (const item of t.items) {
        spoken += item.heard
        if (item.status !== 'spoken') break
      }
      handlers.onTurnEnd({
        id: t.id,
        text: t.text,
        spoken,
        interrupted,
        ...(error === undefined ? {} : { error }),
      })
    }
    const stopTurn = (error?: unknown) => {
      if (!turn) return
      endTurn(turn, true, error)
      nextTurn()
    }
    const nextTurn = () => {
      if (turn || closed()) return
      const utterance = waiting.shift()
      if (utterance) void runTurn(utterance)
    }

    const runTurn = async (utterance: { text: string; source: VoiceSource }) => {
      const t: Turn = {
        id: `turn-${++ids}`,
        text: '',
        items: [],
        controller: new AbortController(),
        over: false,
      }
      turn = t
      handlers.onTurnStart(t.id)
      const segmenter = createSentenceSegmenter()
      const say = (sentences: string[]) => {
        for (const s of sentences) if (!t.over) t.items.push(queue.enqueue(s, optionsOf(s)))
      }
      const { signal } = t.controller
      const stopped = new Promise<undefined>((resolve) =>
        signal.addEventListener('abort', () => resolve(undefined), { once: true }),
      )
      try {
        const answer = options
          .respond(utterance.text, { source: utterance.source, signal })
          [Symbol.asyncIterator]()
        for (;;) {
          const pending = answer.next()
          pending.catch(() => {})
          const chunk = await Promise.race([pending, stopped])
          if (t.over || !chunk) {
            // An answer that does not hear its signal is told, not waited for.
            void answer.return?.().catch(() => {})
            return
          }
          if (chunk.done) break
          t.text += chunk.value
          say(segmenter.push(chunk.value))
        }
        say(segmenter.flush())
      } catch (err) {
        endTurn(t, true, err)
        return nextTurn()
      }
      await Promise.race([Promise.all(t.items.map((i) => i.done)), stopped])
      endTurn(t, false)
      nextTurn()
    }

    // ── listening ──

    const channelOf = (input: VoiceInput) => {
      const source = input.source ?? 'owner'
      const record = input.record ?? (() => startRecording())
      const endpointer = createEndpointer(options.endpointer)
      let recording: Promise<Recording> | undefined
      let utterance: { id: string; ignore: boolean } | undefined
      let quietMs = 0
      let opened = false
      /** The recording holds something that must not be read with the next utterance. */
      let stale = false
      /** Recognition in order: the second utterance never answers before the first. */
      let reading: Promise<void> = Promise.resolve()

      const drop = (old: Promise<Recording> | undefined) =>
        void old?.then(
          (r) => r.cancel(),
          () => {},
        )
      /** Start a new recording; gives the old one. */
      const renew = () => {
        const old = recording
        quietMs = 0
        stale = false
        recording = record()
        recording.catch((err) => {
          // While it opens, `open` rejects with it.
          if (opened && !closed()) handlers.onError(err, { fatal: true })
        })
        return old
      }

      const read = async (id: string, taken: Promise<Recording>) => {
        let text = ''
        try {
          const audio = await (await taken).stop()
          if (!closed() && audio.blob.size > 0)
            text = (await options.transcribe(audio, { lang, signal: closing.signal })).trim()
        } catch (err) {
          if (!closed()) handlers.onError(err, { fatal: false })
          text = ''
        }
        if (!closed()) handlers.onTranscript(id, text)
      }

      const push = (frame: VoiceFrame) => {
        if (closed()) return
        if (source === 'owner') queue.hear(frame)
        const event = endpointer.push(frame)
        if (event?.type === 'start') {
          utterance = {
            id: `utterance-${++ids}`,
            ignore: source === 'owner' && queue.interruptible,
          }
          talking.add(utterance.id)
          handlers.onUtteranceStart({ id: utterance.id, source, agoMs: event.agoMs })
        } else if (event?.type === 'end' && utterance) {
          const { id } = utterance
          // Said under the agent's voice and too short to stop it - its echo, an "uh-huh": not a
          // question. An utterance that did stop it, or spoke over an approval, is read.
          const ignored = utterance.ignore && queue.interruptible
          utterance = undefined
          talking.delete(id)
          const taken = renew()
          handlers.onUtteranceEnd(id)
          if (ignored) {
            drop(taken)
            handlers.onTranscript(id, '')
          } else reading = reading.then(() => read(id, taken!))
          queue.kick()
        } else if (endpointer.state === 'quiet') {
          quietMs = frame.speech ? 0 : quietMs + frame.ms
          if (stale || quietMs >= RENEW_MS) drop(renew())
        }
      }

      return {
        /** Nothing recorded so far may be read with a later utterance. */
        forget() {
          if (closed()) return
          if (endpointer.state === 'quiet') drop(renew())
          else stale = true
        },
        async open() {
          renew()
          await Promise.all([
            recording,
            input.detector.start(push, (err) => {
              if (!closed()) handlers.onError(err, { fatal: true })
            }),
          ])
          opened = true
        },
        close() {
          input.detector.stop()
          drop(recording)
        },
      }
    }
    const channels = inputs.map(channelOf)

    const spokenOf = (items: SpeechItem[]): SpokenText => ({
      completed: items.length > 0 && items.every((i) => i.status === 'spoken'),
      spoken: items.map((i) => i.heard).join(''),
    })

    return {
      async open() {
        // At once, while the tap still counts.
        queue.unlock()
        await Promise.all(channels.map((c) => c.open()))
      },
      close() {
        if (closed()) return
        closing.abort()
        if (turn) endTurn(turn, true)
        queue.dispose()
        for (const channel of channels) channel.close()
      },
      respond(utterance: { text: string; source: VoiceSource }) {
        if (closed()) return
        if (utterance.source === 'owner') {
          if (turn) endTurn(turn, true)
          waiting.unshift(utterance)
        } else waiting.push(utterance)
        nextTurn()
      },
      async say(text: string) {
        const segmenter = createSentenceSegmenter()
        const items = [...segmenter.push(text), ...segmenter.flush()].map((s) =>
          queue.enqueue(s, optionsOf(s)),
        )
        await Promise.all(items.map((i) => i.done))
        return spokenOf(items)
      },
      async ask(text: string, { signal, onStart }: { signal: AbortSignal; onStart: () => void }) {
        // The text as it is, not `speakableText`: a question must not lose a word of its action.
        const item = queue.enqueue(text, {
          lang: languageOfText(text, [options.lang]),
          urgent: true,
          interruptible: false,
          onStart,
        })
        const stop = () => queue.remove(item)
        if (signal.aborted) stop()
        else signal.addEventListener('abort', stop, { once: true })
        await item.done
        signal.removeEventListener('abort', stop)
        return spokenOf([item])
      },
      hold(on: boolean) {
        held = on
        queue.kick()
      },
      interrupt() {
        stopTurn()
        queue.interrupt()
      },
    }
  }

  const running = () => {
    if (!session) throw new Error('The voice transport is not open')
    return session
  }
  return {
    async open(handlers) {
      if (session) throw new Error('The voice transport is already open')
      const mine = (session = listen(handlers))
      try {
        await mine.open()
      } catch (err) {
        mine.close()
        if (session === mine) session = undefined
        throw err
      }
    },
    close() {
      session?.close()
      session = undefined
    },
    respond: (utterance) => running().respond(utterance),
    say: (text) => running().say(text),
    ask: (text, context) => running().ask(text, context),
    hold: (on) => session?.hold(on),
    interrupt: () => session?.interrupt(),
  }
}
