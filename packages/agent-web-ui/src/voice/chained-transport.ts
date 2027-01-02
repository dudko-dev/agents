import type { VoiceSource } from './approvals.js'
import {
  createEndpointer,
  lagOf,
  type EndpointerOptions,
  type VoiceActivityDetector,
  type VoiceFrame,
} from './endpointer.js'
import type { TranscribeAudio } from './recognizer.js'
import { createOpeningGuard, OPENING_GUARD_MS } from './opening.js'
import { MicError, startRecording, type RecordedAudio, type Recording } from './record.js'
import { createSentenceSegmenter } from './sentences.js'
import { languageOfText, speakableText, spokenLang, type SpokenLang } from './speak.js'
import {
  BARGE_IN_MS,
  createSpeechQueue,
  type EnqueueOptions,
  type SpeechItem,
  type SpeechQueue,
  type SpeechQueueOptions,
} from './speech-queue.js'
import type { SpokenText, VoiceTransport, VoiceTransportHandlers } from './transport.js'

/** One microphone (or a call's sound) the transport listens to. */
export interface VoiceInput {
  /**
   * Whose voice comes through it. Only the owner stops the agent and answers a request for
   * approval. `'owner'` when it is the only input; with several, each must say.
   */
  source?: VoiceSource
  detector: VoiceActivityDetector
  /**
   * Start recording it (default: the device's microphone, asked for once). It is recorded while
   * the session listens; only an utterance's recording goes to `transcribe`, with a few seconds
   * of quiet before it at most, the rest is thrown away. Called every two seconds, and two run
   * side by side for a moment: hand out clones of ONE stream, and let that stream go in the
   * detector's `stop`.
   */
  record?: () => Promise<Recording>
  /**
   * Words recognized while they are spoken, for the screen alone: they reach `onPartial` while an
   * utterance is open, and `transcribe` gives the words that count. Called once, as the transport
   * opens; what is told between utterances or after the end is ignored.
   */
  partials?: (onWords: (text: string) => void) => void
}

export interface ChainedTransportOptions extends Pick<
  SpeechQueueOptions,
  | 'synthesize'
  | 'speak'
  | 'createAudio'
  | 'objectUrl'
  | 'bargeInMs'
  | 'bargeInVoicedMs'
  | 'fadeOutMs'
  | 'setTimer'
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
  /**
   * The person's language (BCP-47): a hint for recognition, and the voice for texts in its script.
   * A function is asked at each use.
   */
  lang?: SpokenLang
  /**
   * What stops what is being said when somebody speaks over it: their sound, once it is long enough
   * (`'sound'`, the default), or nothing by itself (`'words'`): every utterance over it is written
   * down, and the host stops it (`interrupt`) when the words say so - an echo that the recognizer
   * makes nothing of stops nothing. For a host that reads texts (`say`).
   */
  stopOn?: 'sound' | 'words'
  /** When an utterance ends. */
  endpointer?: EndpointerOptions
  /**
   * The first this many ms the assistant is heard in a conversation, its own sound cannot
   * interrupt it: the browser's echo canceller has not settled yet. What the owner's microphone
   * hears meanwhile is not taken for speech (default 2500; 0: none).
   */
  openingGuardMs?: number
  /** A monotonic clock in ms (default `performance.now`; tests). */
  now?: () => number
}

/** After the microphone was opened again (`mute(false)`) the echo canceller settles anew. */
const REOPEN_GUARD_MS = 800
/** With `stopOn: 'words'`: a sentence that ended this long before an utterance began is "just before". */
const JUST_BEFORE_MS = 1500

/** A chained transport whose microphone can be closed for a while. */
export interface ChainedTransport extends VoiceTransport {
  /**
   * Close the microphone, or open it again: while closed nothing is heard, recorded or kept, and
   * what was heard of an utterance that had not ended is dropped. Of an open session. A detector
   * with `pause`/`resume` lets the device's microphone go meanwhile. Rejects when it cannot be had
   * again.
   */
  mute(on: boolean): Promise<void>
  /**
   * Stand by, or stop standing by: the detector goes on, and nothing of what it hears is taken for
   * an utterance, recorded or kept. An utterance under way is dropped; what was recorded is thrown
   * away. Afterwards the recording is a new one, with nothing from before in it.
   */
  standBy(on: boolean): void
  /** `fade`: what is being said dies away (`fadeOutMs`), as when somebody speaks over it. */
  interrupt(options?: { fade?: boolean }): void
  /** `SpeechQueue.duck`: turn what is said down to this part of its volume (1: back up). */
  duck(to: number): void
  /** `SpeechQueue.sounding`: the audio heard now, how far into it, and at what volume. */
  readonly sounding: SpeechQueue['sounding']
  /** `SpeechQueue.duckable`: whether it can be turned down. */
  readonly duckable: SpeechQueue['duckable']
}

/** In quiet a new recording is started this often: how much of it an utterance can bring along. */
const RENEW_MS = 2000
/**
 * A recording has the beginning of an utterance only when it ran this long before the utterance was
 * noticed; with less, words may be missing. A detector may be 300 ms late without saying so
 * (`lagMs`), and a recorder captures a moment after it says that it runs.
 */
const ONSET_MS = 300 + 50

interface Take {
  recording: Promise<Recording>
  /** When it was asked for: it holds nothing older. */
  asked: number
  /** When it ran. */
  from?: number
}

/** The device's microphone as `record`: one stream, a clone of it for every recording. */
const microphone = () => {
  let stream: Promise<MediaStream> | undefined
  const open = async () => {
    const media = globalThis.navigator?.mediaDevices
    if (!media?.getUserMedia) throw new MicError('unsupported')
    return media.getUserMedia({ audio: { echoCancellation: true } })
  }
  return {
    record: () => startRecording({ getUserMedia: async () => (await (stream ??= open())).clone() }),
    close: () => {
      // The next recording asks for the microphone anew.
      void stream?.then(
        (s) => s.getTracks().forEach((t) => t.stop()),
        () => {},
      )
      stream = undefined
    },
  }
}

interface Turn {
  id: string
  text: string
  items: SpeechItem[]
  controller: AbortController
  over: boolean
}

/** How a recognizer's interim text begins: the same while it is the same phrase. */
const firstWords = (text: string) => text.toLowerCase().trim().split(/\s+/).slice(0, 2).join(' ')

/**
 * The transport made of separate calls: the recording of an utterance -> `transcribe` ->
 * `respond` -> its sentences -> `synthesize` (or a browser voice, `speak`). Works with any
 * provider of each; the answer starts after its first sentence, not after its last.
 */
export const createChainedTransport = (options: ChainedTransportOptions): ChainedTransport => {
  const inputs = [options.inputs].flat() as VoiceInput[]
  // Nobody is taken for the owner by an omission.
  if (inputs.length > 1 && inputs.some((i) => i.source !== 'owner' && i.source !== 'other'))
    throw new TypeError('createChainedTransport: with several inputs each needs its source')
  const now = options.now ?? (() => performance.now())
  const bargeInMs = options.bargeInMs ?? BARGE_IN_MS
  const byWords = options.stopOn === 'words'
  let session: ReturnType<typeof listen> | undefined

  const listen = (handlers: VoiceTransportHandlers, echoGuardMs: number) => {
    const closing = new AbortController()
    const lang = () => spokenLang(options.lang) ?? ''
    /** Utterances under way, of anybody. */
    const talking = new Set<string>()
    let ids = 0
    let held = false
    let turn: Turn | undefined
    let openingGuard = createOpeningGuard(options.openingGuardMs)
    let muted = false
    let standing = false
    /** Utterances of others waiting for their answer. */
    const waiting: { text: string; source: VoiceSource }[] = []
    const closed = () => closing.signal.aborted
    /** With `byWords`: the last sentences that sounded, and when each was last heard. */
    let sounded: { text: string; at: number }[] = []

    const queue = createSpeechQueue({
      ...options,
      canStart: ({ urgent }) => !closed() && talking.size === 0 && (urgent || !held),
      onSpeaking: (speaking) => {
        handlers.onAgentSpeech(speaking)
        // What the microphones hear of it must not be in the recording of a later utterance.
        if (!speaking) for (const channel of channels) channel.forget(now() + echoGuardMs)
      },
      onBargeIn: () => {
        for (const channel of channels) channel.bargedIn()
        stopTurn()
        handlers.onBargeIn()
      },
      onFailed: (item, err) => {
        if (turn?.items.includes(item)) stopTurn(err)
        else handlers.onError(err, { fatal: false })
      },
    })

    // `written`: the language the text was written in, where known.
    const optionsOf = (text: string, written?: string): EnqueueOptions => ({
      speech: speakableText(text),
      lang: languageOfText(text, [written, lang()]),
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
          handlers.onTurnText?.(t.id, t.text)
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
      // The only input may leave it out: then it is the owner's.
      const source: VoiceSource = (input.source ?? 'owner') === 'owner' ? 'owner' : 'other'
      const mic = input.record ? undefined : microphone()
      const record = input.record ?? mic!.record
      let endpointer = createEndpointer(options.endpointer)
      /** What runs now, the oldest first: in quiet two for a moment, so that none begins too late. */
      let takes: Take[] = []
      /** The recordings of utterances that ended, until they have stopped: `close` lets them go. */
      const stopping = new Set<Take>()
      let opened = false
      /** The first words of what `partials` made while it stood by: the reading's, not theirs. */
      let stale: string | undefined
      /** Whether it ever stood by (`'auto'`). */
      let stood = false
      /** When the speech heard now began, as far as is known. */
      let began = 0
      /** Sound before this must not be read with an utterance that began after it. */
      let clean = -Infinity
      let utterance:
        | {
            id: string
            at: number
            take?: Take
            over: boolean
            turn?: Turn
            bargedIn: boolean
            /** It was long enough to stop the agent, and had no voice in it. */
            doubted: boolean
            /** With `byWords`: the sentences that sounded while it was heard, or just before. */
            under: Set<string>
          }
        | undefined
      /** Recognition in order: the second utterance never answers before the first. */
      let reading: Promise<void> = Promise.resolve()

      const drop = (dropped: readonly (Take | undefined)[]) => {
        takes = takes.filter((t) => !dropped.includes(t))
        for (const take of dropped)
          void take?.recording.then(
            (r) => r.cancel(),
            () => {},
          )
      }
      const start = () => {
        const take: Take = { recording: record(), asked: now() }
        takes.push(take)
        take.recording.then(
          () => {
            take.from = now()
          },
          (err) => {
            // While it opens, `open` rejects with it. A take that was let go may fail.
            if (opened && !closed() && takes.includes(take)) handlers.onError(err, { fatal: true })
          },
        )
      }

      /** In quiet: keep a recording that has whatever begins `at` or later, and little before. */
      const roll = (at: number) => {
        const last = takes.at(-1)
        const time = now()
        if (!last || time - last.asked >= RENEW_MS || (time >= clean && last.asked < clean)) start()
        const enough = [...takes]
          .reverse()
          .find((t) => t.from !== undefined && t.from <= at - ONSET_MS)
        if (enough) drop(takes.slice(0, takes.indexOf(enough)))
      }

      /** The recording for an utterance that began at `at`. */
      const takeFor = (at: number): Take | undefined => {
        // One that began after `clean` gets a recording with nothing older - or none.
        // (A millisecond more: the session reads its clock a moment after this one.)
        const allowed = at + 1 >= clean ? takes.filter((t) => t.asked >= clean) : takes
        return (
          [...allowed].reverse().find((t) => t.from !== undefined && t.from <= at - ONSET_MS) ??
          allowed[0]
        )
      }

      /** `confirm`: it has not stopped the agent; words in it do. */
      const read = async (
        id: string,
        audio: Promise<RecordedAudio> | undefined,
        clipped: boolean,
        confirm: boolean,
        under: string,
      ) => {
        let text = ''
        let incomplete = clipped || !audio
        try {
          const recorded = await audio
          if (recorded && !closed() && recorded.blob.size > 0)
            text = (
              await options.transcribe(recorded, { lang: lang(), signal: closing.signal })
            ).trim()
        } catch (err) {
          if (!closed()) handlers.onError(err, { fatal: false, utterance: id })
          text = ''
          incomplete = true
        }
        if (closed()) return
        if (confirm && /[\p{L}\p{N}]/u.test(text)) queue.bargeIn()
        handlers.onTranscript(id, text, { incomplete, ...(under ? { over: under } : {}) })
      }

      const begin = (agoMs: number) => {
        const at = Math.min(began, now() - agoMs)
        const take = takeFor(at)
        drop(takes.filter((t) => t !== take))
        utterance = {
          id: `utterance-${++ids}`,
          at,
          take,
          // Others in a call are not the agent's echo: they are always heard.
          over: source === 'owner' && queue.interruptible,
          turn,
          bargedIn: false,
          doubted: false,
          under: new Set(sounded.filter((s) => s.at >= at - JUST_BEFORE_MS).map((s) => s.text)),
        }
        talking.add(utterance.id)
        handlers.onUtteranceStart({ id: utterance.id, source, agoMs: now() - at })
      }

      /** What the agent is heard to say now. */
      const noteSounding = () => {
        const text = queue.speaking ? queue.current?.text : undefined
        if (text === undefined) return
        const last = sounded.at(-1)
        if (last?.text === text) last.at = now()
        else sounded = [...sounded.slice(-2), { text, at: now() }]
        utterance?.under.add(text)
      }

      const finish = (durationMs: number) => {
        const { id, at, take, over, turn: under, bargedIn, doubted } = utterance!
        const heardOver = [...utterance!.under].join(' ')
        // Said under the agent's voice and too short to stop it - its echo, an "uh-huh": not a
        // question, also when the sentence it was said under has ended since. Not so when it did
        // stop the agent, went on for long, or the answer is over.
        const goesOn = under ? turn === under : queue.pending
        // Long enough, but no voice in it (a breath, or a whisper): the recognizer says which.
        const confirm = over && !bargedIn && goesOn && doubted
        // By words, what may be spoken over is written down too: only a click or an "uh" is not.
        const ignored =
          !confirm &&
          over &&
          !bargedIn &&
          goesOn &&
          ((queue.interruptible && !byWords) || durationMs < bargeInMs)
        // The recording began after the words did, or too close to tell.
        const clipped = take?.from === undefined || take.from > at - ONSET_MS
        utterance = undefined
        talking.delete(id)
        start()
        // Stopped now, not when its turn to be recognized comes: it must not hear the next one.
        const audio =
          ignored || !take
            ? undefined
            : take.recording.then((r) => {
                if (!closed()) return r.stop()
                r.cancel()
                throw new MicError('failed', 'cancelled')
              })
        if (audio) {
          takes = takes.filter((t) => t !== take)
          stopping.add(take!)
          const stopped = () => void stopping.delete(take!)
          audio.then(stopped, stopped)
        } else drop([take])
        handlers.onUtteranceEnd(id)
        if (ignored) handlers.onTranscript(id, '')
        else reading = reading.then(() => read(id, audio, clipped, confirm, heardOver))
        queue.kick()
      }

      const push = (frame: VoiceFrame) => {
        if (closed() || muted || standing) return
        // The first words come back before the echo canceller has settled: not speech.
        if (source === 'owner' && openingGuard.covers(frame.ms, queue.speaking))
          frame = { ...frame, speech: false }
        if (byWords) noteSounding()
        else if (source === 'owner') {
          queue.hear(frame)
          if (utterance && queue.doubted) utterance.doubted = true
        }
        // When the frame was heard, not when it came.
        const end = now() - lagOf(frame)
        if (endpointer.state === 'quiet') began = end - (frame.ms > 0 ? frame.ms : 0)
        const event = endpointer.push(frame)
        if (event?.type === 'start') begin(event.agoMs)
        else if (event?.type === 'end') finish(event.durationMs)
        else {
          // Too short to be an utterance; it must not be read with the next one.
          if (event?.type === 'discard') clean = Math.max(clean, end)
          if (endpointer.state === 'quiet') roll(end)
        }
      }

      /** Drop the utterance under way and every recording. */
      const clear = () => {
        if (utterance) talking.delete(utterance.id)
        utterance = undefined
        endpointer = createEndpointer(options.endpointer)
        drop([...takes])
      }

      return {
        /** Nothing heard before `until` may be read with an utterance that begins after it. */
        forget(until: number) {
          clean = Math.max(clean, until)
        },
        bargedIn() {
          if (utterance) utterance.bargedIn = true
        },
        mute() {
          clear()
          mic?.close()
          input.detector.pause?.()
        },
        async unmute() {
          await input.detector.resume?.()
          // Closed again, or for good, while the microphone was asked for; or it stands by.
          if (muted || closed() || standing || takes.length) return
          clean = now()
          start()
          await takes.at(-1)!.recording
        },
        standBy(on: boolean) {
          if (on) {
            stood = true
            return clear()
          }
          endpointer = createEndpointer(options.endpointer)
          // Closed: `unmute` starts the recording.
          if (muted || takes.length || !opened) return
          clean = now()
          start()
        },
        async open() {
          input.partials?.((text) => {
            // What a recognizer begins to make while nothing is taken is the reading. It goes on
            // coming afterwards, and is not what the person says then.
            if (standing || (muted && stood)) return void (stale = firstWords(text))
            if (stale !== undefined) {
              if (firstWords(text) === stale) return
              stale = undefined
            }
            if (utterance && !closed()) handlers.onPartialTranscript?.(utterance.id, text)
          })
          // The detector first: a `record` of its own stream needs it running.
          const listening = input.detector.start(push, (err) => {
            if (!closed()) handlers.onError(err, { fatal: true })
          })
          start()
          await Promise.all([takes[0].recording, listening])
          opened = true
        },
        close() {
          input.detector.stop()
          drop([...takes, ...stopping])
          mic?.close()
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
      async say(text: string, said?: { lang?: string }) {
        const segmenter = createSentenceSegmenter()
        const items = [...segmenter.push(text), ...segmenter.flush()].map((s) =>
          queue.enqueue(s, optionsOf(s, said?.lang)),
        )
        await Promise.all(items.map((i) => i.done))
        return spokenOf(items)
      },
      async ask(text: string, { signal, onStart }: { signal: AbortSignal; onStart: () => void }) {
        // The text as it is, not `speakableText`: a question must not lose a word of its action.
        const item = queue.enqueue(text, {
          lang: languageOfText(text, [lang()]),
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
      async mute(on: boolean) {
        if (closed() || on === muted) return
        muted = on
        if (on) {
          for (const channel of channels) channel.mute()
          return
        }
        openingGuard = createOpeningGuard(
          Math.max(
            openingGuard.left,
            Math.min(options.openingGuardMs ?? OPENING_GUARD_MS, REOPEN_GUARD_MS),
          ),
        )
        await Promise.all(channels.map((c) => c.unmute()))
      },
      standBy(on: boolean) {
        if (closed() || on === standing) return
        standing = on
        for (const channel of channels) channel.standBy(on)
        if (on) queue.kick()
      },
      interrupt(fade?: boolean) {
        waiting.length = 0
        stopTurn()
        queue.interrupt(fade)
      },
      duck: (to: number) => queue.duck(to),
      get sounding() {
        return queue.sounding
      },
      get duckable() {
        return queue.duckable
      },
    }
  }

  const running = () => {
    if (!session) throw new Error('The voice transport is not open')
    return session
  }
  return {
    async open(handlers, { echoGuardMs }) {
      if (session) throw new Error('The voice transport is already open')
      const mine = (session = listen(handlers, echoGuardMs))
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
    say: (text, said) => running().say(text, said),
    ask: (text, context) => running().ask(text, context),
    hold: (on) => session?.hold(on),
    mute: (on) => running().mute(on),
    standBy: (on) => session?.standBy(on),
    interrupt: (how) => session?.interrupt(how?.fade),
    duck: (to) => session?.duck(to),
    get sounding() {
      return session?.sounding
    },
    get duckable() {
      return session?.duckable
    },
  }
}
