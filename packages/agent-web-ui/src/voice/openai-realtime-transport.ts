import { spokenLang, type SpokenLang } from './speak.js'
import type { VoiceSource } from './approvals.js'
import { CHARACTER, createClipPlayer, newClip, OUT, wordsUpTo, type Clip } from './clip-player.js'
import { cutNote } from './cut-note.js'
import { createHostSpeech } from './host-speech.js'
import { VOICE_FADE_OUT_MS } from './fade.js'
import { createOpeningGuard } from './opening.js'
import { createOpenAIRealtimeAudio } from './openai-realtime-audio.js'
import {
  connectOpenAIRealtime,
  type OpenAIRealtimeCredential,
  type OpenAIRealtimeSocket,
  type RealtimeConnection,
  type RealtimeConnectionDeps,
  type RealtimeOutputItem,
  type RealtimeServerEvent,
} from './openai-realtime-connection.js'
import { readAloud, READING_INSTRUCTIONS, toRead, type ReadingEvents } from './read-aloud.js'
import {
  decodePcm,
  encodePcm,
  REALTIME_OUTPUT_RATE,
  type RealtimeAudio,
  type RealtimeAudioOptions,
} from './realtime-audio.js'
import type { SynthesizeSpeech } from './speak.js'
import type { SpokenText, VoiceTransport, VoiceTransportHandlers } from './transport.js'

/** What the model does with a function's result when it comes. */
export type OpenAIRealtimeScheduling =
  /** Tells it in the next pause (the default). */
  | 'WHEN_IDLE'
  /** Stops what it is saying and tells it at once. */
  | 'INTERRUPT'
  /** Keeps it for later and says nothing. */
  | 'SILENT'

export interface OpenAIRealtimeFunction {
  name: string
  description?: string
  /** The arguments as a JSON Schema (`{ type: 'object', properties: ... }`). */
  parameters?: Record<string, unknown>
  /**
   * Default `NON_BLOCKING`: the conversation goes on while it runs. `BLOCKING`: the answer waits for
   * the result, and the call is taken back when the person asks something else meanwhile.
   */
  behavior?: 'NON_BLOCKING' | 'BLOCKING'
  /** For a `NON_BLOCKING` function; a function chooses by the result. */
  scheduling?: OpenAIRealtimeScheduling | ((output: unknown) => OpenAIRealtimeScheduling)
}

/** OpenAI's own turn detection; what is left out is OpenAI's default. */
export type OpenAIRealtimeTurnDetection =
  /** By silence (the default). */
  | {
      type?: 'server_vad'
      /** How loud a sound must be to count as speech, 0-1. */
      threshold?: number
      /** The pause that ends a turn. */
      silenceMs?: number
      /** How much sound from before the speech was noticed belongs to it (default 300). */
      prefixMs?: number
    }
  /** By what was said: it waits longer after an unfinished sentence. */
  | { type: 'semantic_vad'; eagerness?: 'low' | 'medium' | 'high' | 'auto' }

export interface OpenAIRealtimeTransportOptions extends RealtimeAudioOptions {
  /**
   * Your key or a client secret, asked for every connection (the first, and each time the
   * connection is made anew) and kept no longer than the connection.
   */
  credentials: () => Promise<OpenAIRealtimeCredential>
  /**
   * The conversation's language, BCP-47 ("ru-RU"): what the transcription listens for. A function
   * is asked at each connection, and again at `languageChanged`.
   */
  lang: SpokenLang
  /** Default `gpt-realtime-2.1`. */
  model?: string
  /** One of OpenAI's voices (default `marin`). */
  voice?: string
  /** The system instruction. */
  instructions?: string
  functions?: readonly OpenAIRealtimeFunction[]
  /** Default `low` for the models that reason (`gpt-realtime-2...`). */
  reasoningEffort?: 'minimal' | 'low' | 'medium' | 'high' | 'xhigh'
  /** What writes down the person's words (default `gpt-transcribe`). */
  transcriptionModel?: string
  turnDetection?: OpenAIRealtimeTurnDetection
  /** OpenAI's noise reduction: a microphone near the mouth, or a laptop's. Default: none. */
  noiseReduction?: 'near_field' | 'far_field'
  /**
   * Whose voice the microphone carries (default `'owner'`). `'other'` for a sound several people
   * speak in: then no spoken word approves anything.
   */
  source?: VoiceSource
  /**
   * Make the audio of `say` and of questions for approval with a text-to-speech model of yours.
   * Without it the model reads them, and a question it reads otherwise than written is refused.
   */
  synthesize?: SynthesizeSpeech
  /**
   * The first this many ms the assistant is heard in a conversation, its own sound cannot
   * interrupt it: the browser's echo canceller has not settled yet. Silence is sent in place of
   * the microphone's sound meanwhile (default 2500; 0: none).
   */
  openingGuardMs?: number
  /**
   * What the person speaks over dies away over this long instead of stopping mid-syllable (default
   * `VOICE_FADE_OUT_MS`, 150; 0: at once). `interrupt()` stops at once.
   */
  fadeOutMs?: number
  /** The microphone and the loudspeaker (default `createOpenAIRealtimeAudio(options)`). */
  createAudio?: () => RealtimeAudio
  /** Default: the page's `WebSocket`. */
  WebSocket?: new (url: string, protocols: string[]) => OpenAIRealtimeSocket
  /** A monotonic clock in ms (default `performance.now`) and its timers (tests). */
  now?: () => number
  setTimer?: (run: () => void, ms: number) => () => void
}

export const OPENAI_REALTIME_MODEL = 'gpt-realtime-2.1'

const PREFIX_MS = 300
/** The words of an utterance come after its end; without them by then there are none. */
const WORDS_MS = 15_000
/** A response that gives no sign for this long will give none. */
const ANSWER_MS = 30_000
/** One that was cancelled is over by then, whether OpenAI says so or not. */
const CANCEL_MS = 5000
/** Sound from before a lost connection that OpenAI may not have noticed, or not told of, as speech. */
const UNNOTICED_MS = 10_000
/** Speech that is sent again is noticed by then. */
const HEARD_AGAIN_MS = 3000
/** Speech kept to be sent again on another connection. */
const KEEP_AUDIO_MS = 60_000
const RECONNECT_MS = [0, 500, 1000, 2000, 4000]
/** A connection that held this long was a good one. */
const STABLE_MS = 10_000
/** A session of OpenAI's ends after 60 minutes: left in a quiet moment, or before the end. */
const LEAVE_MS = 55 * 60_000
const LEAVE_AT_LAST_MS = 4 * 60_000
/** Of the conversation, what a new connection is told, in characters. */
const HISTORY_CHARS = 60_000

/** One message or call of a response. */
interface Said {
  id: string
  text: string
  /** Where its sound begins in the turn's, and how long it is. */
  from: number
  samples: number
  done: boolean
}

/** One answer; the session's turn once `told`. */
interface Turn {
  id: string
  clip: Clip
  said: Said[]
  /** Calls that wait for the person to finish: they may take the request back. */
  calls: { item: string; id: string; name: string; args: string }[]
  /** Its calls whose result the answer goes on with. */
  blocking: Set<string>
  told: boolean
  /** It tells a function's result: nobody asked for it. */
  own: boolean
  /** A response was asked for. */
  asked: boolean
  /** No more of it will come. */
  finished: boolean
  /** The connection was lost in the middle of it. */
  cut: boolean
  over: boolean
  error?: unknown
  /** The connection it was made on. */
  epoch: number
  /** Half a sample, till the other half comes. */
  rest: string
}

interface Utterance {
  id: string
  /** OpenAI's item of it. */
  item: string
  /** When it began, at the earliest. */
  start: number
  ended: boolean
  endedAt?: number
  /** Its words so far, for the screen. */
  partial: string
  /** Its words, when they have come. */
  text?: string
  /** They may lack some. */
  incomplete: boolean
  /** The host interrupted before they came: no answer is wanted. */
  unwanted: boolean
  stopWaiting?: () => void
}

type Item = { type: string; [field: string]: unknown }

const message = (role: 'user' | 'assistant' | 'system', text: string): Item => ({
  type: 'message',
  role,
  content: [{ type: role === 'assistant' ? 'output_text' : 'input_text', text }],
})

/**
 * The transport over OpenAI's Realtime API: one model hears, thinks and speaks. The page connects
 * straight to OpenAI with the host's credential.
 *
 * OpenAI's automatic answers are off: the model says and calls something only when it is asked to,
 * and it is asked only for words the session gave to `respond`. Words it did not (the reply to a
 * question for approval) are taken out of the model's memory, and nothing is asked while such words
 * may still be in it.
 */
export const createOpenAIRealtimeTransport = (
  options: OpenAIRealtimeTransportOptions,
): VoiceTransport => {
  const now = options.now ?? (() => performance.now())
  const setTimer =
    options.setTimer ??
    ((run: () => void, ms: number) => {
      const timer = setTimeout(run, ms)
      return () => clearTimeout(timer)
    })
  const source: VoiceSource = options.source ?? 'owner'
  const model = options.model ?? OPENAI_REALTIME_MODEL
  const functions = new Map((options.functions ?? []).map((f) => [f.name, f]))
  const reasons = !!options.reasoningEffort || /^gpt-realtime-2/.test(model)
  const transcriber = options.transcriptionModel ?? 'gpt-transcribe'
  // These two switch the turn detection off: nothing would ever be heard.
  if (/^gpt-(live-transcribe|realtime-whisper)/.test(transcriber))
    throw new Error(`${transcriber} does not work with turn detection`)
  const detection = options.turnDetection ?? {}
  const semantic = detection.type === 'semantic_vad'
  const prefixMs = semantic ? undefined : Math.max(0, detection.prefixMs ?? PREFIX_MS)
  /**
   * Speech is noticed up to this long after it began. The start OpenAI tells includes the prefix:
   * only what that lacks is added.
   */
  const datedBackMs = Math.max(0, PREFIX_MS - (prefixMs ?? 0))
  const blocks = (name: string) => functions.get(name)?.behavior === 'BLOCKING'

  const langNow = () => spokenLang(options.lang) ?? 'en-US'
  const transcription = () => {
    const language = langNow().split('-')[0].toLowerCase()
    return {
      model: transcriber,
      ...(transcriber.startsWith('gpt-transcribe') ? { languages: [language] } : { language }),
    }
  }

  const sessionOf = () => {
    const format = { type: 'audio/pcm', rate: REALTIME_OUTPUT_RATE }
    return {
      type: 'realtime',
      output_modalities: ['audio'],
      ...(options.instructions && { instructions: options.instructions }),
      ...(reasons && { reasoning: { effort: options.reasoningEffort ?? 'low' } }),
      audio: {
        input: {
          format,
          transcription: transcription(),
          ...(options.noiseReduction && { noise_reduction: { type: options.noiseReduction } }),
          turn_detection: {
            ...(detection.type === 'semantic_vad'
              ? {
                  type: 'semantic_vad',
                  ...(detection.eagerness && { eagerness: detection.eagerness }),
                }
              : {
                  type: 'server_vad',
                  prefix_padding_ms: prefixMs,
                  ...(detection.threshold !== undefined && { threshold: detection.threshold }),
                  ...(detection.silenceMs && { silence_duration_ms: detection.silenceMs }),
                }),
            // Only `respond` has the model answer, and only this transport stops it.
            create_response: false,
            interrupt_response: false,
          },
        },
        output: { format, voice: options.voice ?? 'marin' },
      },
      ...(functions.size > 0 && {
        tools: [...functions.values()].map(({ name, description, parameters }) => ({
          type: 'function',
          name,
          ...(description && { description }),
          ...(parameters && { parameters }),
        })),
        tool_choice: 'auto',
      }),
    }
  }

  const listen = (handlers: VoiceTransportHandlers) => {
    const audio = (options.createAudio ?? (() => createOpenAIRealtimeAudio(options)))()
    let closed = false
    let ids = 0
    const timers = new Set<() => void>()
    /** A timer that `close` takes with it. */
    const timer = (run: () => void, ms: number) => {
      const stop = setTimer(() => {
        timers.delete(cancel)
        run()
      }, ms)
      const cancel = () => {
        timers.delete(cancel)
        stop()
      }
      timers.add(cancel)
      return cancel
    }
    const deps: RealtimeConnectionDeps = {
      credentials: options.credentials,
      WebSocket:
        options.WebSocket ??
        (globalThis.WebSocket as unknown as RealtimeConnectionDeps['WebSocket']),
      setTimer: timer,
    }

    // ── the sound ──

    let held = false
    /** The session's turns, in the order they are said. */
    let turns: Turn[] = []
    const player = createClipPlayer({
      audio,
      timer,
      closed: () => closed,
      onSpeaking: (on) => {
        handlers.onAgentSpeech(on)
        if (!on) goOn()
      },
      next: () => {
        // Never over the person.
        if (utterances.some((u) => !u.ended)) return undefined
        // An answer waits for the words too: they may replace it.
        const waits = held || utterances.length > 0
        const clip = host.question() ?? (waits ? undefined : (turns[0]?.clip ?? host.first()))
        return clip && clip.samples > clip.heard ? clip : undefined
      },
    })
    const { heardOf, pump } = player
    const openingGuard = createOpeningGuard(options.openingGuardMs)
    const fadeOutMs = options.fadeOutMs ?? VOICE_FADE_OUT_MS
    const host = createHostSpeech({
      player,
      audio,
      closed: () => closed,
      lang: langNow(),
      synthesize: options.synthesize,
      read: (text, question, output) =>
        readAloud(
          { setTimer: timer, provider: 'OpenAI Realtime' },
          text,
          output,
          (on) => read(text, on),
          question,
        ),
      note: (text) => remember(message('system', text)),
      onError: (err) => {
        handlers.onError(err, { fatal: false })
        goOn()
      },
    })

    // ── the conversation, as a new connection must be told it ──

    let history: Item[] = []
    /** `known`: OpenAI has it already. */
    const remember = (item: Item, known = false) => {
      history.push(item)
      if (!known) send({ type: 'conversation.item.create', item })
      let size = history.reduce((sum, i) => sum + JSON.stringify(i).length, 0)
      while (size > HISTORY_CHARS) {
        // The oldest, but a call that waits for its result; a call goes with its result.
        const old = history.find(
          (i) => i !== item && !(i.type === 'function_call' && called.has(i.call_id as string)),
        )
        if (!old) break
        history = history.filter((i) => {
          const goes = i === old || (!!old.call_id && i.call_id === old.call_id)
          if (goes) size -= JSON.stringify(i).length
          return !goes
        })
      }
    }
    /** Take something out of the model's memory. */
    const forget = (item: string) =>
      send({ type: 'conversation.item.delete', event_id: quiet(), item_id: item })

    // ── answers ──

    /** The response being made for the conversation; there is only ever one. */
    let active:
      | {
          turn: Turn
          event: string
          id?: string
          /** Sound or a call of it has come. */
          begun: boolean
          /** How many messages the turn had before it. */
          after: number
          cancelled: boolean
          stopWaiting?: () => void
        }
      | undefined
    /** A result was sent that the model has not spoken of. */
    let owed = false

    const newTurn = (own: boolean): Turn => {
      const turn: Turn = {
        id: `turn-${++ids}`,
        clip: newClip(() => settleTurn(turn)),
        said: [],
        calls: [],
        blocking: new Set(),
        told: false,
        own,
        asked: false,
        finished: false,
        cut: false,
        over: false,
        epoch,
        rest: '',
      }
      turns.push(turn)
      return turn
    }
    const tell = (turn: Turn) => {
      if (turn.told || turn.over) return
      turn.told = true
      handlers.onTurnStart(turn.id)
    }

    /** What was heard of each of its messages, in samples. */
    const heardIn = (turn: Turn, { from, samples }: Said) =>
      Math.max(0, Math.min(samples, heardOf(turn.clip) - from))
    const spokenOf = (turn: Turn): string => {
      let spoken = ''
      for (const part of turn.said) {
        const heard = heardIn(turn, part)
        const { text, samples, done } = part
        if (done && heard >= samples) {
          spoken += text
          continue
        }
        // Its words come before its sound: that takes at least as long as words like these take.
        const whole = done ? samples : text.length * CHARACTER
        return spoken + wordsUpTo(text, heard / Math.max(samples, whole))
      }
      return spoken
    }

    const textOf = (turn: Turn) => turn.said.map((s) => s.text).join('')
    /** Of answers the person stopped: told to the model with what they say next. */
    let unsaid: { spoken: string; rest: string } | undefined
    const leftUnsaid = (stopped: readonly Turn[]) => {
      // An answer that never began to sound was not stopped: the words take its place.
      if (!stopped.some((turn) => heardOf(turn.clip) > 0)) return
      let spoken = ''
      const rest: string[] = []
      for (const turn of stopped) {
        if (!turn.told || turn.over) continue
        const heard = spokenOf(turn)
        spoken += heard
        rest.push(textOf(turn).slice(heard.length))
      }
      const left = rest.join(' ').trim()
      if (left) unsaid = { spoken, rest: left }
    }
    const endTurn = (turn: Turn, interrupted: boolean) => {
      if (turn.over) return
      turn.over = true
      turns = turns.filter((t) => t !== turn)
      const spoken = spokenOf(turn)
      if (active?.turn === turn) cancel()
      // What was not heard was not said.
      if (turn.epoch === epoch) {
        for (const part of turn.said) {
          const heard = heardIn(turn, part)
          if (part.done && heard >= part.samples) continue
          if (heard < OUT) forget(part.id)
          else
            send({
              type: 'conversation.item.truncate',
              event_id: quiet(),
              item_id: part.id,
              content_index: 0,
              audio_end_ms: Math.floor(heard / OUT),
            })
        }
        for (const { item } of turn.calls) forget(item)
      }
      if (turn.own && interrupted && !turn.error && heardOf(turn.clip) === 0) owed = true
      if (spoken.trim()) remember(message('assistant', spoken.trim()), turn.epoch === epoch)
      if (player.clip === turn.clip) player.halt()
      if (!turn.told) {
        // An answer to a function's result: the host knows of no turn that failed.
        if (turn.error !== undefined && !closed) handlers.onError(turn.error, { fatal: false })
        return
      }
      handlers.onTurnEnd({
        id: turn.id,
        text: textOf(turn),
        spoken,
        interrupted,
        ...(turn.error === undefined ? {} : { error: turn.error }),
      })
    }
    /** End it when nothing of it is left to come, to be heard or to be called. */
    const settleTurn = (turn: Turn) => {
      if (turn.over || !turn.finished || turn.calls.length) return
      if (heardOf(turn.clip) < turn.clip.samples) return
      endTurn(turn, turn.cut || turn.error !== undefined)
      goOn()
    }
    const finishTurn = (turn: Turn, error?: unknown) => {
      if (turn.over) return
      turn.finished = true
      turn.error = error
      // Of one that broke off there may be words whose sound never came.
      if (error === undefined && !turn.cut) for (const part of turn.said) part.done = true
      player.complete(turn.clip)
      settleTurn(turn)
      if (!closed) pump()
    }

    /** Stop the response under way. */
    const cancel = () => {
      const response = active
      if (closed || !response || response.cancelled) return
      response.cancelled = true
      if (response.id) cancelResponse(response.id)
      expect(response, CANCEL_MS)
    }
    const cancelResponse = (id: string) =>
      send({ type: 'response.cancel', event_id: quiet(), response_id: id })
    /** The response gave a sign: another is due. */
    const expect = (response: NonNullable<typeof active>, ms = ANSWER_MS) => {
      response.stopWaiting?.()
      response.stopWaiting = timer(() => {
        if (active !== response) return
        if (response.cancelled) return endResponse()
        if (response.id) cancelResponse(response.id)
        endResponse(new Error('OpenAI Realtime gave no answer'))
      }, ms)
    }
    const endResponse = (error?: unknown) => {
      if (!active) return
      const { turn, stopWaiting } = active
      stopWaiting?.()
      active = undefined
      if (error !== undefined) finishTurn(turn, error)
      else finishIfDone(turn)
      goOn()
    }
    /** Unless it waits for a function, or has the result and is asked for again. */
    const finishIfDone = (turn: Turn) => {
      if (active?.turn === turn || !turn.asked) return
      if (turn.calls.length === 0 && turn.blocking.size === 0) finishTurn(turn)
    }

    /** Ask the model for what is due, one response at a time. */
    const goOn = () => {
      if (closed) return
      leaveIfQuiet()
      // Words that may never be released are in its memory while they are not settled.
      if (!live || active || utterances.length) return
      let turn = turns.find((t) => !t.asked && !t.calls.length && !t.blocking.size)
      if (!turn) {
        if (!owed || held || player.clip || turns.length || host.clips().length) return
        turn = newTurn(true)
        // Asked again what they heard none of: there is nothing left to tell it about.
        if (unsaid && !unsaid.spoken) unsaid = undefined
      }
      owed = false
      turn.asked = true
      turn.epoch = epoch
      active = {
        turn,
        event: `dd-${turn.id}-${++ids}`,
        begun: false,
        after: turn.said.length,
        cancelled: false,
      }
      expect(active)
      send({
        type: 'response.create',
        event_id: active.event,
        response: { metadata: { dd_turn: active.event } },
      })
    }

    /** Everything that may be spoken over: over. */
    const drop = () => {
      takeBack()
      for (const turn of [...turns]) endTurn(turn, true)
      host.drop()
    }

    // ── functions ──

    const called = new Map<string, { name: string; turn: Turn }>()
    const callFunctions = (turn: Turn) => {
      // The host may end the turn over any of them.
      while (turn.calls.length && !turn.over) {
        const { id, name, args } = turn.calls.shift()!
        called.set(id, { name, turn })
        if (blocks(name)) turn.blocking.add(id)
        remember(
          { type: 'function_call', call_id: id, name, arguments: args },
          turn.epoch === epoch,
        )
        tell(turn)
        let parsed: unknown = args
        try {
          parsed = JSON.parse(args || '{}')
        } catch {
          // The host is given what the model wrote.
        }
        if (called.has(id)) handlers.onFunctionCall({ id, name, arguments: parsed })
      }
      if (!closed) finishIfDone(turn)
    }
    /** Nobody speaks, and nothing they said is waited for: what waited for that goes on. */
    const callWaiting = () => {
      if (utterances.length || hearingAgain) return
      for (const turn of [...turns]) {
        callFunctions(turn)
        if (closed) return
        settleTurn(turn)
      }
    }
    const answerCall = (id: string, output: unknown) =>
      remember({
        type: 'function_call_output',
        call_id: id,
        output: typeof output === 'string' ? output : JSON.stringify(output ?? null),
      })
    /** The answer that waits for a function is not wanted any more, nor is the result. */
    const takeBack = () => {
      for (const [id, { name }] of [...called]) {
        if (!blocks(name)) continue
        called.delete(id)
        answerCall(id, { error: 'Cancelled: the person went on.' })
        if (!closed) handlers.onFunctionCallCancelled(id)
      }
    }

    // ── the person ──

    /** Those whose words have not been handed on, in the order they began. */
    let utterances: Utterance[] = []
    /** OpenAI's items of those that were; what comes of them later is nothing. */
    const settled = new Set<string>()
    /** What was heard before this has been handed on. */
    let handedOn = now()
    /** The utterance being handed on, until `respond` takes it. */
    let offered: Utterance | undefined

    const beginUtterance = (item: string, offsetMs: number | undefined): Utterance => {
      const at = offsetMs === undefined ? undefined : heardAt(offsetMs)
      const u: Utterance = {
        id: `utterance-${++ids}`,
        item,
        // Of one OpenAI did not announce nothing is known: as old as it can be.
        start: at === undefined ? handedOn : at - datedBackMs,
        ended: false,
        partial: '',
        incomplete: at !== undefined && at <= cutUntil,
        unwanted: false,
      }
      for (const earlier of utterances) endUtterance(earlier)
      utterances.push(u)
      if (closed) return u
      const { clip } = player
      const spokenOver = !!clip && !host.asking()
      const agoMs = Math.max(0, now() - u.start)
      if (held) {
        // The answer waits; so does its sound, while they speak.
        if (spokenOver) player.halt(fadeOutMs)
        if (!player.clip) player.setSpeaking(false)
        handlers.onUtteranceStart({ id: u.id, source, agoMs })
        return u
      }
      handlers.onUtteranceStart({ id: u.id, source, agoMs })
      if (closed || !spokenOver || player.clip !== clip) return u
      if (heardOf(clip) >= clip.samples) {
        // They spoke after its last sound: words will take the place of what is still to come, a
        // noise will not.
        player.halt()
        player.setSpeaking(false)
        if (clip.complete) clip.onHeard()
        return u
      }
      player.halt(fadeOutMs)
      leftUnsaid(turns)
      drop()
      player.setSpeaking(false)
      if (!closed) handlers.onBargeIn()
      return u
    }
    const endUtterance = (u: Utterance, offsetMs?: number) => {
      if (u.ended) return
      u.ended = true
      u.endedAt = (offsetMs === undefined ? undefined : heardAt(offsetMs)) ?? now()
      handlers.onUtteranceEnd(u.id)
      if (closed || !utterances.includes(u)) return
      u.stopWaiting = timer(
        () => noWords(u, new Error('OpenAI Realtime gave no transcript')),
        WORDS_MS,
      )
      pump()
    }
    const noWords = (u: Utterance, error: unknown) => {
      u.incomplete = true
      hearWords(u, '')
      if (!closed) handlers.onError(error, { fatal: false })
    }
    const hearWords = (u: Utterance, text: string) => {
      if (u.text !== undefined) return
      endUtterance(u)
      u.stopWaiting?.()
      u.text = text.trim()
      // In the order they were said, whichever is written down first.
      while (!closed && utterances[0]?.text !== undefined) handOn(utterances[0])
    }
    const handOn = (u: Utterance) => {
      const text = u.text ?? ''
      utterances = utterances.filter((other) => other !== u)
      settled.add(u.item)
      handedOn = Math.max(handedOn, u.endedAt ?? u.start)
      offered = u
      // Speech without words may have had some.
      handlers.onTranscript(u.id, text, { incomplete: u.incomplete || !text })
      if (closed) return
      // Nobody released it: the model must not know of it.
      if (offered) forget(u.item)
      offered = undefined
      callWaiting()
      if (closed) return
      goOn()
      pump()
    }

    // ── the connection ──

    let connection: RealtimeConnection | undefined
    let live = false
    /** There has been a connection. */
    let opened = false
    /** Which connection it is. */
    let epoch = 0
    let failures = 0
    let liveSince = 0
    /** The connection ends soon: leave it in the next quiet moment. */
    let leaving = false
    let stopLeaving: (() => void) | undefined
    /** What was said when the connection was lost may still be told of. */
    let hearingAgain = false
    let stopHearingAgain: (() => void) | undefined
    let opening: { resolve: () => void; reject: (err: unknown) => void } | undefined
    /** When the sound sent on this connection was heard: `endMs` of it at `at`. */
    let sent: { endMs: number; at: number }[] = []
    /** Sound that may have to be sent again. */
    let kept: { pcm: Int16Array; at: number }[] = []
    /** What a new connection has to hear begins here; `resendCut`: maybe in the middle of a word. */
    let resendFrom = 0
    let resendCut = false
    /** An utterance that began before this lost its beginning. */
    let cutUntil = -Infinity

    const send = (event: object) => {
      if (live && !closed) connection?.send(event)
    }
    /** For an event whose refusal means nothing: what it is about was over already. */
    const quiet = () => `dd-quiet-${++ids}`

    const sendAudio = (pcm: Int16Array, at: number) => {
      sent.push({ endMs: (sent.at(-1)?.endMs ?? 0) + pcm.length / OUT, at })
      // Two minutes of pieces of 40 ms.
      if (sent.length > 4000) sent.splice(0, 1000)
      send({ type: 'input_audio_buffer.append', audio: encodePcm(pcm) })
    }
    const hearMicrophone = (pcm: Int16Array) => {
      if (closed) return
      // The first words come back before the echo canceller has settled: silence goes instead.
      if (openingGuard.covers(pcm.length / OUT, player.sounding)) pcm = new Int16Array(pcm.length)
      const at = now()
      kept.push({ pcm, at })
      const from = Math.max(
        live ? (utterances[0]?.start ?? at - UNNOTICED_MS) : resendFrom,
        at - KEEP_AUDIO_MS,
      )
      while (kept[0].at < from) kept.shift()
      if (live) sendAudio(pcm, at)
    }
    /**
     * When the sound at `ms` of what was sent was heard. A page that was busy gets its pieces late
     * and many at once; none was heard later than those after it allow.
     */
    const heardAt = (ms: number): number | undefined => {
      let late = Infinity
      for (const { endMs, at } of sent) if (endMs >= ms) late = Math.min(late, at - endMs)
      return late === Infinity ? undefined : ms + late
    }

    const connect = () => {
      connection = connectOpenAIRealtime(deps, model, sessionOf(), {
        ready() {
          const again = opened
          live = opened = true
          epoch++
          liveSince = now()
          settled.clear()
          sent = []
          for (const item of history) send({ type: 'conversation.item.create', item })
          stopLeaving?.()
          stopLeaving = timer(() => {
            leaving = true
            stopLeaving = timer(leave, LEAVE_AT_LAST_MS)
            leaveIfQuiet()
          }, LEAVE_MS)
          if (again) {
            handlers.onReconnecting(false)
            if (closed) return
            const pieces = kept.filter(({ at }) => at >= resendFrom)
            const cut = resendCut || (pieces.length > 0 && pieces[0].at - resendFrom > 500)
            // What was lost may have been a refusal: no word of all this is a yes.
            cutUntil = pieces.length && cut ? now() : -Infinity
            for (const { pcm, at } of pieces) sendAudio(pcm, at)
            stopHearingAgain = timer(() => {
              hearingAgain = false
              callWaiting()
              goOn()
            }, HEARD_AGAIN_MS)
          } else handedOn = now()
          opening?.resolve()
          opening = undefined
          askReadings()
          goOn()
        },
        event: receive,
        closed(error, context) {
          if (opening) return opening.reject(error)
          lost(error, context)
        },
      })
    }

    /**
     * The connection is gone, and the conversation at OpenAI with it: a new one is told what was
     * said, and hears again what the old one had not written down.
     */
    const lost = (error: unknown, { ready, final }: { ready: boolean; final: boolean }) => {
      if (closed) return
      live = false
      leaving = false
      stopLeaving?.()
      stopHearingAgain?.()
      if (ready && now() - liveSince >= STABLE_MS) failures = 0
      const wait = RECONNECT_MS[failures++]
      if (final || wait === undefined) return handlers.onError(error, { fatal: true })
      if (ready) {
        const open = utterances
        utterances = []
        const wanted = open.find((u) => !u.unwanted)
        const over = Math.max(handedOn, ...open.map((u) => u.endedAt ?? u.start))
        const from = Math.max(over, now() - UNNOTICED_MS)
        resendFrom = wanted ? wanted.start : from
        // A connection that hangs before it is lost tells of no speech: it may be under way here.
        resendCut = wanted ? wanted.incomplete : from > over
        hearingAgain = true
        handlers.onReconnecting(true)
        for (const u of open) {
          u.stopWaiting?.()
          if (!closed && !u.ended) handlers.onUtteranceEnd(u.id)
          // It is heard again, as one that began when this did.
          if (!closed) handlers.onTranscript(u.id, '', { incomplete: true })
        }
        if (closed) return
        const response = active
        active = undefined
        response?.stopWaiting?.()
        if (response && !response.turn.over) {
          const { turn } = response
          // Words without a sound of them: they come again.
          if (!response.begun) turn.said.length = response.after
          if (response.begun) {
            // The result of its call came already: that is told by itself.
            if (!turn.asked) turn.asked = owed = true
            turn.cut = true
            finishTurn(turn)
          } else if (turn.said.length) {
            // It was to go on with a function's result: that is told by itself.
            owed = true
            finishTurn(turn)
          } else turn.asked = false
        }
        for (const reading of [...readings.values()]) if (reading.asked) reading.on.failed(error)
        if (closed) return
        // Calls that waited for the person's words go on waiting: those are heard again.
        pump()
      }
      if (!closed) timer(connect, wait)
    }
    /** Change over to a new connection. */
    const leave = () => {
      if (closed || !live || !leaving) return
      connection?.close()
      failures = 0
      lost(undefined, { ready: true, final: false })
    }
    const leaveIfQuiet = () => {
      if (!leaving || active || utterances.length || turns.length || held || player.clip) return
      if (host.clips().length === 0) leave()
    }

    // ── what OpenAI sends ──

    const receive = (event: RealtimeServerEvent) => {
      if (closed) return
      switch (event.type) {
        case 'input_audio_buffer.speech_started':
          if (event.item_id && !settled.has(event.item_id) && !utteranceOf(event.item_id))
            beginUtterance(event.item_id, event.audio_start_ms)
          return
        case 'input_audio_buffer.speech_stopped':
          return withUtterance(event, (u) => endUtterance(u, event.audio_end_ms))
        case 'input_audio_buffer.committed':
          return withUtterance(event, (u) => {
            endUtterance(u)
            // An answer that had not begun is made with these words, which nobody released yet.
            if (closed || !active || active.id || active.cancelled) return
            active.turn.asked = false
            cancel()
          })
        case 'conversation.item.input_audio_transcription.delta':
          return withUtterance(event, (u) => {
            if (!event.delta) return
            u.partial += event.delta
            handlers.onPartialTranscript?.(u.id, u.partial.trim())
          })
        case 'conversation.item.input_audio_transcription.completed':
          return withUtterance(event, (u) => hearWords(u, event.transcript ?? ''))
        case 'conversation.item.input_audio_transcription.failed':
          return withUtterance(event, (u) =>
            noWords(u, connection!.errorOf(event.error, 'OpenAI could not write down the speech')),
          )
        case 'response.created': {
          const { id, metadata } = event.response ?? {}
          if (!id) return
          const reading = readings.get(metadata?.dd_read ?? '')
          if (reading) reading.id = id
          else if (active && !active.id && metadata?.dd_turn === active.event) {
            active.id = id
            if (active.cancelled) cancelResponse(id)
            else expect(active)
            // Nobody asked for it, or nobody wants it any more.
          } else cancelResponse(id)
          return
        }
        case 'error': {
          const { event_id: about, code } = event.error ?? {}
          if (about?.startsWith('dd-quiet') || code === 'session_expired') return
          const error = connection!.errorOf(event.error, 'OpenAI Realtime refused')
          if (active && about === active.event) return endResponse(error)
          const reading = readings.get(about ?? '')
          if (reading) return reading.on.failed(error)
          return handlers.onError(error, { fatal: false })
        }
      }
      const response = event.response?.id ?? event.response_id
      if (!response) return
      const reading = [...readings.values()].find((r) => r.id === response)
      if (reading) receiveReading(reading, event)
      else if (active?.id === response) receiveAnswer(active, event)
      // Of an answer nobody waits for: the model must not think that it called something.
      else if (event.type === 'response.output_item.done' && event.item?.type === 'function_call')
        forget(event.item.id!)
    }
    const utteranceOf = (item: string) => utterances.find((u) => u.item === item)
    const withUtterance = ({ item_id: item }: RealtimeServerEvent, run: (u: Utterance) => void) => {
      if (!item || settled.has(item)) return
      const u = utteranceOf(item) ?? beginUtterance(item, undefined)
      if (!closed) run(u)
    }

    const failureOf = ({ response }: RealtimeServerEvent) => {
      const { status, status_details: details } = response ?? {}
      return status === 'completed'
        ? undefined
        : connection!.errorOf(
            details?.error,
            `OpenAI Realtime did not finish the answer (${details?.reason ?? status})`,
          )
    }
    const receiveAnswer = (response: NonNullable<typeof active>, event: RealtimeServerEvent) => {
      const { turn } = response
      const late = turn.over || response.cancelled
      if (event.type === 'response.done') return endResponse(late ? undefined : failureOf(event))
      if (!response.cancelled) expect(response)
      const id = event.item_id ?? event.item?.id
      if (!id) return
      if (late) {
        // It came too late to be stopped: the model must not think it was said, or called.
        if (event.type === 'response.output_item.done' && !turn.said.some((s) => s.id === id))
          forget(id)
        return
      }
      const part = () => {
        let said = turn.said.find((s) => s.id === id)
        if (!said) {
          for (const earlier of turn.said) earlier.done = true
          const text = turn.said.length ? ' ' : ''
          said = { id, text, from: turn.clip.samples, samples: 0, done: false }
          turn.said.push(said)
          tell(turn)
        }
        return said
      }
      switch (event.type) {
        case 'response.output_audio_transcript.delta':
          part().text += event.delta ?? ''
          if (turn.told && !turn.over) handlers.onTurnText?.(turn.id, textOf(turn))
          return
        case 'response.output_audio.delta': {
          const said = part()
          if (turn.over) return
          const pcm = soundOf(turn, event.delta)
          said.samples += pcm.length
          if (!pcm.length) return
          response.begun = true
          player.push(turn.clip, pcm)
          return
        }
        case 'response.output_item.done':
          if (event.item?.type === 'function_call') {
            response.begun = true
            return heedCall(turn, event.item)
          }
          if ((event.item?.status ?? 'completed') === 'completed')
            for (const said of turn.said) if (said.id === id) said.done = true
      }
    }
    const heedCall = (
      turn: Turn,
      { id, call_id, name, arguments: args, status }: RealtimeOutputItem,
    ) => {
      if (!id || !call_id || !name || (status && status !== 'completed')) return
      turn.calls.push({ item: id, id: call_id, name, args: args ?? '' })
      // While somebody speaks it waits: "delete it... no, wait".
      if (utterances.length === 0 && !hearingAgain) callFunctions(turn)
    }

    // ── the host's own words ──

    interface Reading {
      text: string
      on: ReadingEvents
      asked: boolean
      id?: string
      sound: { rest: string }
    }
    const readings = new Map<string, Reading>()

    /** Have the model read `text`, outside the conversation. */
    const read = (text: string, on: ReadingEvents): (() => void) => {
      const key = `dd-read-${++ids}`
      const reading: Reading = { text, on, asked: false, sound: { rest: '' } }
      readings.set(key, reading)
      askReadings()
      return () => {
        // One whose response is still to come is cancelled when it does.
        if (readings.delete(key) && reading.id) cancelResponse(reading.id)
      }
    }
    const askReadings = () => {
      if (!live) return
      for (const [key, reading] of readings) {
        if (reading.asked) continue
        reading.asked = true
        send({
          type: 'response.create',
          event_id: key,
          response: {
            conversation: 'none',
            metadata: { dd_read: key },
            output_modalities: ['audio'],
            instructions: READING_INSTRUCTIONS,
            input: [message('user', toRead(reading.text))],
            tools: [],
            tool_choice: 'none',
            ...(reasons && { reasoning: { effort: 'minimal' } }),
          },
        })
        reading.on.asked()
      }
    }
    const receiveReading = (reading: Reading, event: RealtimeServerEvent) => {
      const { on, sound } = reading
      on.alive()
      if (event.type === 'response.output_audio_transcript.delta') on.words(event.delta ?? '')
      else if (event.type === 'response.output_audio.delta') on.sound(soundOf(sound, event.delta))
      else if (event.type === 'response.done') {
        // Nothing is left to cancel.
        reading.id = undefined
        const error = failureOf(event)
        if (error) on.failed(error)
        else on.done()
      }
    }

    /** What waited for the host's words goes on after them. */
    const saying = (said: Promise<SpokenText>) => {
      void said.then(goOn)
      return said
    }

    return {
      async open() {
        // The microphone first, in the tap's own task; OpenAI only once it may listen.
        await audio.open({
          onAudio: hearMicrophone,
          onLost: (err) => {
            if (!closed) handlers.onError(err, { fatal: true })
          },
        })
        if (closed) return
        await new Promise<void>((resolve, reject) => {
          opening = { resolve, reject }
          connect()
        })
      },
      close() {
        if (closed) return
        // The microphone and the connection first, whatever a listener does.
        closed = true
        connection?.close()
        for (const cancelTimer of [...timers]) cancelTimer()
        const turnsLeft = [...turns]
        player.end([...turnsLeft.map((turn) => turn.clip), ...host.clips()])
        audio.close()
        kept = []
        for (const turn of turnsLeft) endTurn(turn, true)
        history = []
        host.end()
        player.setSpeaking(false)
        opening?.reject(new Error('The voice transport was closed'))
        opening = undefined
      },
      respond(to: { id?: string; text: string; source: VoiceSource }) {
        if (closed) return
        const mine =
          offered && (to.id === undefined ? offered.text === to.text : offered.id === to.id)
            ? offered
            : undefined
        if (mine) offered = undefined
        remember(message('user', to.text), !!mine)
        if (mine?.unwanted) return
        takeBack()
        leftUnsaid(turns)
        for (const turn of [...turns]) endTurn(turn, true)
        if (closed) return
        const about = unsaid && cutNote(unsaid.spoken, unsaid.rest)
        unsaid = undefined
        // A user item, as the other transports tell it: it quotes the model's own words, which
        // may quote a mail or a tool's result, and those are not the system's.
        if (about) remember(message('user', about))
        tell(newTurn(false))
        goOn()
        pump()
      },
      say: (text: string) => saying(host.say(text, { question: false })),
      ask: (text: string, context: { signal: AbortSignal; onStart: () => void }) =>
        saying(host.say(text, { question: true, ...context })),
      hold(on: boolean) {
        held = on
        if (!on || !host.asking()) player.pauseSoon(on)
        pump()
        if (!on) goOn()
      },
      languageChanged() {
        if (closed) return
        send({
          type: 'session.update',
          session: { type: 'realtime', audio: { input: { transcription: transcription() } } },
        })
      },
      interrupt() {
        // They have finished, and only their words are waited for: that answer is not wanted.
        if (!held) for (const u of utterances) if (u.ended) u.unwanted = true
        leftUnsaid(turns)
        drop()
        owed = false
        pump()
      },
      sendFunctionResult(id: string, output: unknown) {
        const call = called.get(id)
        if (closed || !call) return
        const { name, turn } = call
        called.delete(id)
        answerCall(id, output)
        // One that broke off is not gone on with: the result is told after it.
        if (turn.blocking.delete(id) && !turn.over && !turn.finished) {
          if (turn.blocking.size === 0) turn.asked = false
          return goOn()
        }
        const { scheduling } = functions.get(name) ?? {}
        const how =
          (typeof scheduling === 'function' ? scheduling(output) : scheduling) ?? 'WHEN_IDLE'
        if (how === 'SILENT') return
        if (how === 'INTERRUPT') for (const other of [...turns]) endTurn(other, true)
        owed = true
        pump()
        goOn()
      },
    }
  }

  let session: ReturnType<typeof listen> | undefined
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
      const old = session
      session = undefined
      old?.close()
    },
    respond: (utterance) => running().respond(utterance),
    say: (text) => running().say(text),
    ask: (text, context) => running().ask(text, context),
    hold: (on) => session?.hold(on),
    interrupt: () => session?.interrupt(),
    languageChanged: () => session?.languageChanged(),
    sendFunctionResult: (id, output) => session?.sendFunctionResult(id, output),
  }
}

/** A piece may end in the middle of a sample: that half waits for the next one. */
const soundOf = (of: { rest: string }, base64: string | undefined): Int16Array<ArrayBuffer> => {
  const bytes = of.rest + atob(base64 ?? '')
  const whole = bytes.length & ~1
  of.rest = bytes.slice(whole)
  return decodePcm(btoa(bytes.slice(0, whole)))
}
