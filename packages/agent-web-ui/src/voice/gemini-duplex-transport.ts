import { spokenLang, type SpokenLang } from './speak.js'
import type { VoiceSource } from './approvals.js'
import { CHARACTER, createClipPlayer, newClip, OUT, wordsUpTo, type Clip } from './clip-player.js'
import { cutNote } from './cut-note.js'
import { createEnergyVad } from './detector.js'
import { createEndpointer, type EndpointerOptions } from './endpointer.js'
import {
  connectGeminiDuplex,
  GeminiDuplexError,
  type DuplexConnection,
  type DuplexConnectionDeps,
  type DuplexInteraction,
  type DuplexServerEvent,
  type GeminiDuplexCredential,
} from './gemini-duplex-connection.js'
import {
  createGeminiLiveAudio,
  type GeminiLiveAudio,
  type GeminiLiveAudioOptions,
} from './gemini-live-audio.js'
import type {
  GeminiLiveCredential,
  GeminiLiveSocket,
  LiveConnectionDeps,
} from './gemini-live-connection.js'
import { readWithGeminiLive } from './gemini-live-reader.js'
import { createGeminiLiveTransport, GEMINI_LIVE_MODEL } from './gemini-live-transport.js'
import { VOICE_FADE_OUT_MS } from './fade.js'
import { createHostSpeech } from './host-speech.js'
import { createOpeningGuard } from './opening.js'
import { decodePcm, encodePcm } from './realtime-audio.js'
import type { SynthesizeSpeech } from './speak.js'
import type { SpokenText, VoiceTransport, VoiceTransportHandlers } from './transport.js'

export interface GeminiDuplexFunction {
  name: string
  description?: string
  /** The arguments as a JSON Schema (`{ type: 'object', properties: ... }`). */
  parameters?: Record<string, unknown>
  /**
   * A call that only says something of the words before it ("that was not for me") and does
   * nothing: it is told as soon as those words are, though the person has gone on to the next ones.
   * Not sent to Google, whose duplex model has no scheduling.
   */
  scheduling?: 'SILENT'
}

export interface GeminiDuplexTransportOptions extends GeminiLiveAudioOptions {
  /**
   * Your key, or an interaction and its token made by your server. Asked for when the conversation
   * begins, and again when it has to be begun anew. A server makes the interaction with exactly
   * `interaction`, the body of `POST /v1beta/interactions`.
   */
  credentials: (interaction: Record<string, unknown>) => Promise<GeminiDuplexCredential>
  /**
   * The conversation's language, BCP-47 ("en-US"). The model is made for English. A function is
   * asked at each connection.
   */
  lang: SpokenLang
  /** Default `gemini-live-duplex-1`. */
  model?: string
  /** One of Google's prebuilt voices (default `Fola`). */
  voice?: string
  /** The system instruction. */
  instructions?: string
  functions?: readonly GeminiDuplexFunction[]
  /** Default: Google's (`medium`). */
  thinkingLevel?: 'low' | 'medium' | 'high'
  /**
   * How long an answer stays open once the model has fallen silent (default 8000): it may call a
   * function late, and what the person said is still the matter then.
   */
  turnEndMs?: number
  /** When the person has finished speaking, by the sound of the microphone. */
  endpointing?: EndpointerOptions
  /**
   * Questions for approval, their replies and `say` go through short connections to
   * `gemini-live-1`: this model hears none of them. With a key they use that key. With a token of
   * yours they need one of their own from here; without it a question cannot be asked aloud.
   */
  questions?: {
    credentials?: () => Promise<GeminiLiveCredential>
    model?: string
    voice?: string
  }
  /**
   * Whose voice the microphone carries (default `'owner'`). `'other'` for a sound several people
   * speak in: then no spoken word approves anything.
   */
  source?: VoiceSource
  /** Make the audio of `say` and of questions for approval with a text-to-speech model of yours. */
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
  /** What Google has counted so far, about every 15 seconds: every second is paid for. */
  onUsage?: (usage: { audioSeconds: number }) => void
  /** The microphone and the loudspeaker (default `createGeminiLiveAudio(options)`). */
  createAudio?: () => GeminiLiveAudio
  /** Default: the page's `WebSocket` and `fetch`. */
  WebSocket?: new (url: string) => GeminiLiveSocket
  fetch?: typeof fetch
  /** A monotonic clock in ms (default `performance.now`) and its timers (tests). */
  now?: () => number
  setTimer?: (run: () => void, ms: number) => () => void
}

export const GEMINI_DUPLEX_MODEL = 'gemini-live-duplex-1'

/**
 * What Google asked for the audio when this was written: every connected minute, silence too. The
 * model's thinking is paid for by the token besides. For a price to show; check it with Google.
 */
export const GEMINI_DUPLEX_PRICE = { asOf: '2026-12', audioUsdPerMinute: 0.09 } as const

/** Samples in a ms of the microphone. */
const IN = 16
const TURN_END_MS = 8000
/** The words of an utterance come soon after it, or there are none. */
const WORDS_MS = 3000
/**
 * A sound that goes on - music, a fan, a call - would keep an utterance open for ever: it is over
 * when no more words come for this long, or none at all.
 */
const NOISE_MS = 3000
const WORDLESS_NOISE_MS = 6000
/** Words of speech that goes on are at most this late. */
const WORDS_LAG_MS = 1500
/** No more words for this long after its end: these were all. */
const LAST_WORDS_MS = 600
/** Sound of an answer that was cut off may still be on its way. */
const CUT_MS = 600
/** Sound without words for this long is an answer whose words are late. */
const WORDLESS_MS = 1500
/** The rest of a speech that was cut goes on within this. */
const REST_MS = 700
/** Of a pause in the voice, what is played. */
const PAUSE_MS = 400
/** Without sound the model stalls: silence is sent when the microphone gives nothing. */
const KEEP_ALIVE_MS = 500
/** Speech kept while the connection is made anew. */
const KEEP_AUDIO_MS = 15_000
const RECONNECT_MS = [0, 500, 1000, 2000, 4000]
/** An interaction nobody is connected to ends after a minute: no use to ask for it for longer. */
const RESUME_TRIES = 3
/** A connection that held this long was a good one. */
const STABLE_MS = 10_000
/** After a question was answered its connection waits this long for the person to finish. */
const QUESTION_END_MS = 15_000
/** The words of a speech from before a question may come this long after it. */
const LATE_WORDS_MS = 5000
/** Sound this close before an answer is what it answers, not speech it was said over. */
const TURN_GAP_MS = 200
/** Of the conversation, what a new interaction is told, in characters. */
const HISTORY_CHARS = 20_000

/** Sounds that say only "I am listening". */
const SOUND = /^(?:m+h*m*|h+m+|hu+h+|u+h+(?:hu+h+)?|a+h+(?:ha+h*)?|o+h+|э+|а+га+|у+гу+|а+х*|м+)$/u
/** Words that say the same when they are said over somebody. */
const LISTENING = new Set(
  (
    'yeah yep yes right okay ok sure alright really wow i see got it go on go ahead ' +
    'да ну так ок окей ясно понятно хорошо продолжай'
  ).split(' '),
)
const wordsIn = (text: string) => text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
/** Nothing but "mm-hm"; `over` somebody's speech, "yeah, right" too. */
const isCue = (text: string, over: boolean) =>
  wordsIn(text).every((word) => SOUND.test(word) || (over && LISTENING.has(word)))

/** What was written down of somebody's speech: words for good, and a guess at the next ones. */
interface Written {
  final: string
  guess: string
}
const write = (written: Written, text: string, type: string | undefined) => {
  if (type === 'interim') written.guess = text
  else {
    written.final += text
    written.guess = ''
  }
}
const textOf = ({ final, guess }: Written) => (final + guess).trim()

/** What the model says, until it has been silent for a while. */
interface Turn extends Written {
  id: string
  clip: Clip
  startedAt: number
  /** Its last words or sound came. */
  lastAt: number
  /** Samples of quiet at its end. */
  pause: number
  /** More than "mm-hm" was said. */
  real: boolean
  told: boolean
  /** What comes now is another answer. */
  sealed: boolean
  over: boolean
  /** When it was cut off. */
  cutAt?: number
  stopWaiting?: () => void
}

interface Utterance extends Written {
  id: string
  /** When it began, at the earliest. */
  start: number
  /** When its words began, as far as is known: a sound may have been there before them. */
  spokeAt: number
  ended: boolean
  /** The agent was being heard meanwhile. */
  over: boolean
  /** The last sound of it, once it has ended. */
  quietSince: number
  /** More than "mm-hm" has been heard of it. */
  real: boolean
  /** Its words may be of before a question: they ask for nothing. */
  doubtful: boolean
  incomplete: boolean
  done: boolean
  stopWaiting?: () => void
}

/** The connection a question for approval and its reply go through. */
interface Question {
  transport: VoiceTransport
  hear: (pcm: Int16Array) => void
  /** The session's id of an utterance of its. */
  id: (utterance: string) => string
  ready: Promise<boolean>
  failed: boolean
  /** Questions being asked, and utterances whose words are still to come. */
  asking: number
  open: Set<string>
  leaveBy?: number
}

/**
 * The transport over `gemini-live-duplex-1`: a model that listens while it speaks, through Google's
 * Live Interactions API.
 *
 * The one exception to the rule that a model must not act on words before `respond`: this one
 * cannot be told to wait, so it answers and calls functions for the words it hears. What stands in
 * for the rule: from the moment a question for approval is open until the person has spoken anew
 * after it, the model hears silence and its calls are refused; the reply goes to another
 * connection, so this model never hears it. A call waits for the words the person is still saying.
 */
export const createGeminiDuplexTransport = (
  options: GeminiDuplexTransportOptions,
): VoiceTransport => {
  const now = options.now ?? (() => performance.now())
  const setTimer =
    options.setTimer ??
    ((run: () => void, ms: number) => {
      const timer = setTimeout(run, ms)
      return () => clearTimeout(timer)
    })
  const source: VoiceSource = options.source ?? 'owner'
  const turnEndMs = Math.max(0, options.turnEndMs ?? TURN_END_MS)
  const LiveSocket =
    options.WebSocket ?? (globalThis.WebSocket as unknown as DuplexConnectionDeps['WebSocket'])

  const langNow = () => spokenLang(options.lang) ?? 'en-US'
  const interactionOf = (history: readonly { role: 'user' | 'model'; text: string }[]) => ({
    model: options.model ?? GEMINI_DUPLEX_MODEL,
    // Google keeps nothing of it; the only value it takes.
    store: false,
    ...(options.instructions && { system_instruction: options.instructions }),
    generation_config: {
      ...(options.thinkingLevel && { thinking_level: options.thinkingLevel }),
      speech_config: [{ voice: options.voice ?? 'Fola', language: langNow() }],
      audio_config: { input_stream: `audio/pcm;rate=${IN * 1000}` },
    },
    ...(options.functions?.length && {
      tools: options.functions.map(({ name, description, parameters }) => ({
        type: 'function',
        name,
        ...(description && { description }),
        ...(parameters && { parameters }),
      })),
    }),
    ...(history.length > 0 && {
      input: history.map(({ role, text }) => ({
        type: role === 'user' ? 'user_input' : 'model_output',
        content: [{ type: 'text', text }],
      })),
      input_mode: 'silent',
    }),
  })

  const listen = (handlers: VoiceTransportHandlers, context: { echoGuardMs: number }) => {
    const audio = (options.createAudio ?? (() => createGeminiLiveAudio(options)))()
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

    // ── what the model may do ──

    /** A question for approval is open. */
    let held = false
    let question: Question | undefined
    /** The model is given silence. */
    const apart = () => held || !!question
    /** Calls are refused until the person says something that began after this. */
    let refusedSince: number | undefined
    /** The host interrupted: the model is not heard until then either, or until a result. */
    let muted = false

    // ── the sound ──

    let turns: Turn[] = []
    const unheard = (clip: Clip) => clip.samples - player.heardOf(clip)
    let onceQuiet: (() => void)[] = []
    const player = createClipPlayer({
      audio,
      timer,
      closed: () => closed,
      onSpeaking(on) {
        handlers.onAgentSpeech(on)
        // It may go on, but nothing waits for that.
        if (on || closed || !player.clip || unheard(player.clip) > 0) return
        player.halt()
        pump()
      },
      next: () => {
        if (question) {
          // The loudspeaker is the question's now.
          for (const run of onceQuiet.splice(0)) run()
          return undefined
        }
        if (held) return undefined
        const turn = muted ? undefined : turns.find(({ clip }) => clip.samples > clip.heard)
        if (turn) return turn.clip
        const clip = utterances.length ? undefined : host.first()
        return clip && clip.samples > clip.heard ? clip : undefined
      },
    })
    const { pump } = player
    const openingGuard = createOpeningGuard(options.openingGuardMs)
    const fadeOutMs = options.fadeOutMs ?? VOICE_FADE_OUT_MS

    /** The host's own words go through a connection of their own. */
    const voice = options.questions?.voice ?? options.voice
    const liveDeps = (): LiveConnectionDeps | undefined => {
      const given = options.questions?.credentials
      if (!given && !byKey) return undefined
      return {
        credentials:
          given ??
          (async () => {
            const credential = await options.credentials(interactionOf([]))
            if ('apiKey' in credential) return credential
            throw new TypeError('Gemini Duplex: questions.credentials must give a token for these')
          }),
        WebSocket: LiveSocket,
        setTimer: timer,
      }
    }
    /** The host gave a key: it opens these connections too. */
    let byKey = false
    const host = createHostSpeech({
      player,
      audio,
      closed: () => closed,
      lang: langNow(),
      synthesize: options.synthesize,
      read: (text, _question, output) => {
        const deps = liveDeps()
        if (!deps) {
          // As late as any other failure: the caller has not got its way to stop it yet.
          void Promise.resolve().then(() =>
            output.end(false, new Error('Gemini Duplex: nothing can read this aloud')),
          )
          return () => {}
        }
        return readWithGeminiLive(
          deps,
          {
            model: `models/${options.questions?.model ?? GEMINI_LIVE_MODEL}`,
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                languageCode: langNow(),
                ...(voice && { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } }),
              },
            },
            outputAudioTranscription: {},
          },
          text,
          output,
        )
      },
      // It cannot be told in the middle of a conversation.
      note: (text) => remember('user', text),
      onError: (err) => handlers.onError(err, { fatal: false }),
    })

    /** The conversation, as a new interaction must be told it. */
    let history: { role: 'user' | 'model'; text: string }[] = []
    const remember = (role: 'user' | 'model', text: string) => {
      history.push({ role, text })
      let size = history.reduce((sum, h) => sum + h.text.length, 0)
      while (size > HISTORY_CHARS && history.length > 1) size -= history.shift()!.text.length
    }

    // ── what the model says ──

    /** The turns of its transcripts, over or not. */
    let saidIn = new Map<string, Turn>()
    let cutAt: number | undefined
    /** Its last sound that was not dropped. */
    let soundAt = -Infinity
    /** Its newest transcript. */
    let sayingIn = ''

    /** The answer that goes on, or a new one. */
    const turnNow = (): Turn => {
      const last = turns.at(-1)
      if (last && !last.sealed) return last
      const turn: Turn = {
        id: `turn-${++ids}`,
        clip: newClip(() => endTurn(turn, false)),
        final: '',
        guess: '',
        startedAt: now(),
        lastAt: now(),
        pause: 0,
        real: false,
        told: false,
        sealed: false,
        over: false,
      }
      turns.push(turn)
      unjudged = false
      return turn
    }
    /** After an interruption: an answer to something said since is kept until that is settled. */
    const unwanted = () => muted && utterances.length === 0
    const goesOn = (turn: Turn) => {
      turn.lastAt = now()
      waitForMore(turn)
      tell(turn)
    }
    const waitForMore = (turn: Turn) => {
      turn.stopWaiting?.()
      turn.stopWaiting = timer(
        () => {
          if (apart() || muted || unheard(turn.clip) > 0) return waitForMore(turn)
          tell(turn, true)
          player.complete(turn.clip)
        },
        turnEndMs + unheard(turn.clip) / OUT,
      )
    }
    /** An answer once it is more than "mm-hm", and after the words it answers. */
    const tell = (turn: Turn, ending = false) => {
      if (turn.told || turn.over) return
      const text = textOf(turn)
      if (text ? !turn.real : turn.clip.samples < WORDLESS_MS * OUT) return
      if (!ending && utterances.some((u) => u.spokeAt <= turn.startedAt)) return
      for (const earlier of [...turns]) if (earlier !== turn) endTurn(earlier, false)
      if (closed || turn.over) return
      turn.told = true
      handlers.onTurnStart(turn.id)
      if (text && !turn.over) handlers.onTurnText?.(turn.id, text)
    }
    /** What was said of a turn as it ends now; `whole`: all of it. */
    const spokenOf = (turn: Turn, interrupted: boolean) => {
      const text = textOf(turn)
      const { samples } = turn.clip
      const heard = player.heardOf(turn.clip)
      const whole = !interrupted || (heard >= samples && now() - turn.lastAt > CUT_MS)
      // The sound of the last words may still be on its way: they take about as long as these.
      const spoken = whole
        ? text
        : wordsUpTo(text, heard / Math.max(samples, text.length * CHARACTER, 1))
      return { text, spoken, whole }
    }
    /**
     * What of these the person does not hear. The server keeps all it generated and cannot be told
     * in the middle of a conversation: one that is told anew is told this.
     */
    const unsaidOf = (stopped: readonly Turn[]): string | undefined => {
      // An answer that never began to sound was not stopped: the words take its place.
      if (!stopped.some((turn) => player.heardOf(turn.clip) > 0)) return
      let spoken = ''
      const rest: string[] = []
      for (const turn of stopped) {
        const said = spokenOf(turn, true)
        spoken += said.spoken
        rest.push(said.text.slice(said.spoken.length))
      }
      return cutNote(spoken, rest.join(' '))
    }
    const endTurn = (turn: Turn, interrupted: boolean) => {
      if (turn.over) return
      turn.over = true
      if (interrupted) turn.cutAt = now()
      turn.stopWaiting?.()
      turns = turns.filter((t) => t !== turn)
      const { text, spoken, whole } = spokenOf(turn, interrupted)
      if (player.clip === turn.clip) player.halt()
      // An hour of sound is a lot of memory.
      turn.clip.pcm = []
      if (!turn.told) return
      if (spoken.trim()) remember('model', spoken.trim())
      handlers.onTurnEnd({ id: turn.id, text, spoken, interrupted: !whole })
    }

    const hearModel = (pcm: Int16Array) => {
      if (unwanted() || (cutAt !== undefined && now() - cutAt < CUT_MS)) return
      const quiet = pcm.every((sample) => Math.abs(sample) < 150)
      const last = turns.at(-1)
      // It may send its silence too.
      if (quiet && (!last || last.sealed || last.pause >= PAUSE_MS * OUT)) return
      if (!quiet) soundAt = now()
      const turn = turnNow()
      turn.pause = quiet ? turn.pause + pcm.length : 0
      player.push(turn.clip, pcm)
      if (!turn.over && !quiet) goesOn(turn)
    }
    const readModel = (id: string, text: string, type: string | undefined) => {
      let turn = saidIn.get(id)
      if (!turn && !text) return
      if (turn && (turn.over || turn.sealed)) {
        // It went on after a pause or after the person's words. What was cut off does not, unless
        // it is heard again.
        if (id !== sayingIn || (turn.cutAt !== undefined && soundAt <= turn.cutAt)) return
        if (turn.guess) {
          // These are the words it was closed with.
          if (type === 'final') turn.guess = ''
          return
        }
        if (!text) return
        turn = undefined
      }
      if (!turn && unwanted()) return
      if (!turn) {
        turn = turnNow()
        saidIn.set(id, turn)
        // The words of another transcript.
        write(turn, turn.final && !/\s$/.test(turn.final) ? ' ' : '', 'final')
      }
      write(turn, text, type)
      // "Yeah, right" while they speak is no more than "mm-hm".
      const over = utterances.some((u) => !u.ended)
      if (!isCue(textOf(turn), over)) turn.real = true
      const { told } = turn
      goesOn(turn)
      if (told && !turn.over) handlers.onTurnText?.(turn.id, textOf(turn))
    }

    // ── functions ──

    /** Calls whose result is waited for, and calls that wait for the person's words. */
    const calls = new Map<string, string>()
    let waiting: { id: string; name: string; args: unknown; free: () => boolean }[] = []
    /** Words were handed on that the model has neither answered nor called for. */
    let unjudged = false
    const seen = new Set<string>()

    const giveResult = (id: string, name: string, result: unknown, failed: boolean) =>
      send({ event_type: 'function_result', call_id: id, name, is_error: failed, result }, true)
    const refuse = (id: string, name: string) =>
      giveResult(
        id,
        name,
        { error: 'Not run. Only what the person asks for from now on can be done.' },
        true,
      )
    const refuseWaiting = () => {
      for (const { id, name } of waiting.splice(0)) refuse(id, name)
    }
    const heedCall = ({ call_id: id, name, arguments: args = {} }: DuplexServerEvent) => {
      if (!id || !name || seen.has(id)) return
      seen.add(id)
      // It may be for words of before.
      if (refusedSince !== undefined) return refuse(id, name)
      waiting.push({ id, name, args, free: judgement(name) })
      callWaiting()
    }
    /** Whether a silent call can be told: the words that were over when it came have been. */
    const judgement = (name: string) => {
      if (!options.functions?.some((f) => f.name === name && f.scheduling === 'SILENT'))
        return () => false
      const over = utterances.filter((u) => u.ended).at(-1)
      const about = over ?? (unjudged ? undefined : utterances.at(-1))
      return () => !about || !utterances.includes(about)
    }
    /**
     * Nobody speaks, and nothing they said is waited for: "delete it... no, wait". A silent call
     * does not wait for words that are none of its business.
     */
    const callWaiting = () => {
      while (!closed && waiting.length && (!utterances.length || waiting[0].free())) {
        const { id, name, args } = waiting.shift()!
        calls.set(id, name)
        unjudged = false
        handlers.onFunctionCall({ id, name, arguments: args })
      }
    }

    // ── the person ──

    const vad = createEnergyVad()
    const endpointer = createEndpointer(options.endpointing)
    /** Those whose words have not been handed on, in the order they began. */
    let utterances: Utterance[] = []
    let writtenIn = new Map<string, Utterance>()
    let handedOn = now()
    /** Speech that begins before this is the rest of one whose beginning went elsewhere. */
    let restUntil = -Infinity
    /** Forget the speech that is under way. */
    const cutSpeech = () => {
      if (endpointer.state !== 'quiet') restUntil = now() + REST_MS
      endpointer.reset()
    }
    /** The microphone's last speech. */
    let heardAt = -Infinity
    /** The utterance being handed on. */
    let offered: Utterance | undefined

    const beginUtterance = (start: number, { ended = false, incomplete = false } = {}) => {
      const u: Utterance = {
        id: `utterance-${++ids}`,
        start,
        spokeAt: start,
        ended,
        over: !!player.clip,
        quietSince: Infinity,
        real: false,
        doubtful: false,
        incomplete,
        done: false,
        final: '',
        guess: '',
      }
      for (const earlier of utterances) endUtterance(earlier)
      utterances.push(u)
      for (const turn of turns) if (!unheard(turn.clip)) turn.sealed = true
      handlers.onUtteranceStart({ id: u.id, source, agoMs: Math.max(0, now() - start) })
      if (closed) return u
      // The host's own words are never said over the person.
      const { clip } = player
      if (clip && !turns.some((turn) => turn.clip === clip)) {
        player.halt(fadeOutMs)
        host.drop()
        player.setSpeaking(false)
        handlers.onBargeIn()
        pump()
      }
      if (ended) u.quietSince = heardAt
      if (ended && !u.done) handlers.onUtteranceEnd(u.id)
      waitForWords(u)
      return u
    }
    const endUtterance = (u: Utterance) => {
      if (u.ended) return
      u.ended = true
      u.quietSince = heardAt
      handlers.onUtteranceEnd(u.id)
      waitForWords(u)
    }
    const waitForWords = (u: Utterance) => {
      u.stopWaiting?.()
      if (closed || u.done) return
      const words = !!textOf(u)
      u.stopWaiting = u.ended
        ? timer(() => settle(u), words ? LAST_WORDS_MS : WORDS_MS)
        : timer(() => endUtterance(u), words ? NOISE_MS : WORDLESS_NOISE_MS)
    }
    /** These were all its words; in the order they were said. */
    const settle = (u: Utterance) => {
      u.done = true
      u.stopWaiting?.()
      while (!closed && utterances[0]?.done) handOn(utterances[0])
    }
    const handOn = (u: Utterance) => {
      utterances = utterances.filter((other) => other !== u)
      const heard = textOf(u)
      // "Mm-hm" while the agent speaks asks for nothing.
      const text = u.over && isCue(heard, false) ? '' : heard
      if (u.guess) u.incomplete = true
      handedOn = now()
      if (u.real) {
        const before = turns.filter((turn) => turn.startedAt < u.spokeAt)
        const cut = before.filter((turn) => unheard(turn.clip) > 0)
        const about = unsaidOf(cut)
        if (cut.some((turn) => turn.clip === player.clip)) player.halt(fadeOutMs)
        for (const turn of before) endTurn(turn, cut.includes(turn))
        if (about) remember('user', about)
      }
      if (closed) return
      offered = u
      handlers.onTranscript(u.id, text, { incomplete: u.incomplete || !text })
      offered = undefined
      if (text) unjudged = !turns.length
      if (closed) return
      if (unwanted()) for (const turn of [...turns]) endTurn(turn, true)
      for (const turn of [...turns]) {
        // "Yes" right after a question is an answer; while they went on speaking it was not.
        if (!turn.real && turn.startedAt >= u.quietSince - TURN_GAP_MS)
          turn.real = !isCue(textOf(turn), false)
        tell(turn)
      }
      if (closed) return
      callWaiting()
      pump()
    }
    /** Whose words these are. */
    const writerOf = (id: string): Utterance => {
      const known = writtenIn.get(id)
      if (known && !known.done) return known
      const from = known
        ? utterances.at(-1)
        : (utterances.find((u) => !textOf(u)) ?? utterances.at(-1))
      // Of speech nobody noticed, or the rest of what was handed on: as old as it can be.
      const u =
        from ??
        beginUtterance(Math.min(known?.start ?? handedOn, apartSince), {
          ended: endpointer.state !== 'speech' || apart(),
          incomplete: !!known || apart(),
        })
      writtenIn.set(id, u)
      return u
    }
    let apartSince = Infinity
    /** Until then words may be of before the last question. */
    let doubtUntil = -Infinity
    const readPerson = (id: string, text: string, type: string | undefined) => {
      if (!text && !writtenIn.has(id)) return
      const before = writtenIn.get(id)
      const u = writerOf(id)
      if (closed || u.done) return
      // The words of another transcript.
      if (before !== u && u.final && !/\s$/.test(u.final) && !/^\s/.test(text)) u.final += ' '
      if (!u.ended && !textOf(u)) u.spokeAt = Math.max(u.start, now() - WORDS_LAG_MS)
      if (!textOf(u) && now() < doubtUntil) u.doubtful = true
      write(u, text, type)
      waitForWords(u)
      const words = textOf(u)
      if (words) handlers.onPartialTranscript?.(u.id, words)
      if (closed || u.done || u.real || isCue(words, u.over)) return
      u.real = true
      // Spoken over by words, not by a cough: the model goes on through those itself.
      const cut = turns.filter((turn) => turn.startedAt < u.spokeAt && unheard(turn.clip) > 0)
      if (!cut.length || apart()) return
      cutAt = now()
      const audible = cut.some((turn) => turn.clip === player.clip)
      if (audible) player.halt(fadeOutMs)
      const about = unsaidOf(cut)
      for (const turn of cut) {
        // Not told yet when only a sound was in its way.
        tell(turn)
        endTurn(turn, true)
      }
      if (about) remember('user', about)
      if (closed || !audible) return
      player.setSpeaking(false)
      handlers.onBargeIn()
    }

    const hearMicrophone = (pcm: Int16Array) => {
      if (closed) return
      // The first words come back before the echo canceller has settled: silence is heard instead.
      if (openingGuard.covers(pcm.length / IN, player.sounding)) pcm = new Int16Array(pcm.length)
      let sum = 0
      for (const sample of pcm) sum += (sample / 32768) ** 2
      const ms = pcm.length / IN
      const speech = vad(10 * Math.log10(sum / pcm.length + 1e-10), ms)
      const event = endpointer.push({ speech, ms })
      if (speech) heardAt = now()
      if (apart()) {
        question?.hear(pcm)
        sendAudio(new Int16Array(pcm.length))
        return leaveQuestion()
      }
      sendAudio(pcm)
      if (!opened) return
      if (event?.type === 'start') {
        const start = now() - event.agoMs
        const u = utterances.at(-1)
        // Its words were here first.
        const rest = start < restUntil
        if (!u || u.ended)
          // The rest of a reply to a question asks for nothing by itself.
          beginUtterance(rest ? Math.min(start, (refusedSince ?? start) - 1) : start, {
            incomplete: rest,
          })
      } else if (event?.type === 'end') {
        const u = utterances.at(-1)
        if (u) endUtterance(u)
      }
      leaveIfQuiet()
    }

    // ── questions for approval ──

    const beginQuestion = () => {
      if (closed) return
      if (question?.failed) {
        const old = question
        question = undefined
        closeQuestion(old)
        if (closed) return
      }
      if (question) return question.transport.hold(true)
      player.pauseSoon(true)
      const deps = liveDeps()
      if (!deps) return
      let hear: Question['hear'] = () => {}
      const n = ++ids
      const id = (utterance: string) => `question-${n}-${utterance}`
      /** It has played something. */
      let played = false
      const transport = createGeminiLiveTransport({
        credentials: deps.credentials,
        lang: langNow(),
        model: options.questions?.model,
        voice,
        source,
        synthesize: options.synthesize,
        WebSocket: LiveSocket,
        // What is left of the conversation's, for a question said at its very beginning.
        openingGuardMs: openingGuard.left,
        now,
        setTimer,
        // The microphone and the loudspeaker stay open: it only borrows them.
        createAudio: () => ({
          open: async ({ onAudio }) => void (hear = onAudio),
          play(pcm) {
            played = true
            audio.play(pcm)
          },
          playedMs: () => audio.playedMs(),
          silence: () => audio.silence(),
          decode: audio.decode && ((blob) => audio.decode!(blob)),
          close: () => void (played && audio.silence()),
        }),
      })
      const mine: Question = (question = {
        transport,
        hear: (pcm) => hear(pcm),
        id,
        failed: false,
        asking: 0,
        open: new Set(),
        ready: transport
          .open(
            {
              onUtteranceStart(u) {
                mine.open.add(u.id)
                handlers.onUtteranceStart({ ...u, id: id(u.id) })
              },
              onUtteranceEnd: (u) => handlers.onUtteranceEnd(id(u)),
              onPartialTranscript: (u, text) => handlers.onPartialTranscript?.(id(u), text),
              onTranscript(u, text, about) {
                mine.open.delete(u)
                handlers.onTranscript(id(u), text, about)
              },
              onAgentSpeech: (on) => handlers.onAgentSpeech(on),
              // It answers nothing: no word is ever released to it.
              onBargeIn: () => {},
              onTurnStart: () => {},
              onTurnEnd: () => {},
              onFunctionCall: () => {},
              onFunctionCallCancelled: () => {},
              onReconnecting: () => {},
              onError(err, { fatal }) {
                if (fatal) mine.failed = true
                if (!closed) handlers.onError(err, { fatal: false })
                if (fatal) closeQuestion(mine)
              },
            },
            context,
          )
          .then(
            () => true,
            (err: unknown) => {
              if (!closed && question === mine && !mine.failed)
                handlers.onError(err, { fatal: false })
              mine.failed = true
              return false
            },
          ),
      })
      transport.hold(true)
    }
    const closeQuestion = (mine: Question) => {
      mine.transport.close()
      for (const run of onceQuiet.splice(0)) run()
      for (const u of [...mine.open]) {
        mine.open.delete(u)
        if (!closed) handlers.onUtteranceEnd(mine.id(u))
        // What it did not write down any more may have been a refusal.
        if (!closed) handlers.onTranscript(mine.id(u), '', { incomplete: true })
      }
    }
    /** The microphone goes back to the model once the question and its reply are over. */
    const leaveQuestion = () => {
      if (!question || held) return
      const { asking, open, leaveBy, failed } = question
      const over = !asking && !open.size && endpointer.state === 'quiet'
      if (!over && !failed && now() < (leaveBy ?? Infinity)) return
      const old = question
      question = undefined
      closeQuestion(old)
      if (!closed) backToTalk()
    }
    const backToTalk = () => {
      refusedSince = now()
      apartSince = Infinity
      // The rest of a word is no utterance's beginning.
      cutSpeech()
      player.pauseSoon(false)
      pump()
    }
    const ask = async (
      text: string,
      about: { signal: AbortSignal; onStart: () => void },
    ): Promise<SpokenText> => {
      const none = { completed: false, spoken: '' }
      if (closed) return none
      goApart()
      const mine = question
      if (!mine) {
        if (!held && !closed) backToTalk()
        return none
      }
      mine.asking++
      try {
        if (!(await mine.ready)) return none
        // What is being said comes to its next pause first.
        if (player.clip) await new Promise<void>((resolve) => onceQuiet.push(resolve))
        if (closed || mine.failed || question !== mine || about.signal.aborted) return none
        return await mine.transport.ask(text, about)
      } finally {
        mine.asking--
        mine.leaveBy ??= now() + QUESTION_END_MS
      }
    }
    /** From here on the model hears nothing, and nothing it asks for is done: what waited neither. */
    const goApart = () => {
      if (!apart()) {
        apartSince = now()
        doubtUntil = heardAt + LATE_WORDS_MS
      }
      refusedSince = Infinity
      refuseWaiting()
      beginQuestion()
      // The rest of what is being said goes to the other connection.
      for (const u of [...utterances]) {
        if (!u.ended) handlers.onUtteranceEnd(u.id)
        u.ended = u.incomplete = true
        if (closed) return
        settle(u)
      }
    }

    // ── the connection ──

    const deps: DuplexConnectionDeps = {
      credentials: options.credentials,
      WebSocket: LiveSocket,
      fetch: options.fetch ?? ((...args) => globalThis.fetch(...args)),
      setTimer: timer,
      secrets: new Set(),
    }
    let connection: DuplexConnection | undefined
    let interaction: DuplexInteraction | undefined
    let live = false
    let opened = false
    let failures = 0
    let liveSince = 0
    /** Google wants the connection made anew: in the next quiet moment. */
    let leaving = false
    let opening: { resolve: () => void; reject: (err: unknown) => void } | undefined
    let kept: Int16Array[] = []
    /** Results that wait for the connection. */
    let unsent: object[] = []
    let sentAt = 0
    let seconds = { before: 0, now: 0 }

    const send = (event: object, keep = false) => {
      if (closed) return
      if (live) connection?.send(event)
      else if (keep) unsent.push(event)
    }
    const sendAudio = (pcm: Int16Array) => {
      sentAt = now()
      if (live) return send({ event_type: 'input.audio.append', data: encodePcm(pcm) })
      if (!opened) return
      kept.push(pcm)
      let samples = kept.reduce((sum, piece) => sum + piece.length, 0)
      while (samples > KEEP_AUDIO_MS * IN) samples -= kept.shift()!.length
    }
    const keepAlive = () => {
      timer(keepAlive, KEEP_ALIVE_MS)
      if (live && now() - sentAt >= KEEP_ALIVE_MS) sendAudio(new Int16Array(KEEP_ALIVE_MS * IN))
      leaveQuestion()
    }

    /** The conversation with the answers that are still open. */
    const toldSoFar = () => [
      ...history,
      ...turns
        .filter((turn) => turn.real)
        .map((turn) => ({ role: 'model' as const, text: textOf(turn) })),
    ]
    const connect = () => {
      const resumed = interaction
      connection = connectGeminiDuplex(deps, interactionOf(resumed ? [] : toldSoFar()), resumed, {
        ready(made) {
          interaction = made
          byKey ||= !!made.byKey
          live = true
          liveSince = now()
          for (const event of unsent.splice(0)) send(event)
          // Of before a question, but while one is open the model hears nothing.
          for (const pcm of kept.splice(0)) sendAudio(apart() ? new Int16Array(pcm.length) : pcm)
          if (opened) handlers.onReconnecting(false)
          else {
            handedOn = now()
            cutSpeech()
            keepAlive()
          }
          opened = true
          opening?.resolve()
          opening = undefined
        },
        event: receive,
        closed(error, how) {
          if (opening) return opening.reject(error)
          lost(error, {
            ...how,
            over: how.over || (!!resumed && !how.ready && failures >= RESUME_TRIES),
          })
        },
      })
    }
    const lost = (
      error: unknown,
      { ready, final, over }: { ready: boolean; final: boolean; over: boolean },
    ) => {
      if (closed) return
      live = leaving = false
      if (ready && now() - liveSince >= STABLE_MS) failures = 0
      const wait = RECONNECT_MS[failures++]
      if (final || wait === undefined) return handlers.onError(error, { fatal: true })
      for (const u of utterances) u.incomplete = true
      if (ready) handlers.onReconnecting(true)
      if (over && interaction) forgetInteraction()
      if (!closed) timer(connect, wait)
    }
    /** It is gone, and with it what it had called and was saying. */
    const forgetInteraction = () => {
      interaction = undefined
      unsent = []
      waiting = []
      seen.clear()
      sources.clear()
      saidIn = new Map()
      writtenIn = new Map()
      seconds = { before: seconds.before + seconds.now, now: 0 }
      for (const id of [...calls.keys()]) {
        calls.delete(id)
        if (!closed) handlers.onFunctionCallCancelled(id)
      }
    }
    const leaveIfQuiet = () => {
      if (!leaving || !live || utterances.length || player.clip) return
      live = leaving = false
      failures = 0
      liveSince = -Infinity
      connection?.leave()
    }

    // ── what Google sends ──

    const sources = new Map<string, string | undefined>()
    const receive = (event: DuplexServerEvent) => {
      if (closed) return
      const { transcript_id: id = '' } = event
      switch (event.event_type) {
        case 'output.audio.append':
          return hearModel(decodePcm(event.data ?? ''))
        case 'output.transcript.start':
          sources.set(id, event.source)
          // Another thing it says: not the sound of what was cut off.
          if (event.source === 'model') {
            cutAt = undefined
            sayingIn = id
          }
          return
        case 'output.transcript.stop':
          sources.delete(id)
          saidIn.delete(id)
          writtenIn.delete(id)
          return
        case 'output.transcript.delta': {
          const read = sources.get(id) === 'model' ? readModel : readPerson
          if (sources.has(id)) read(id, event.text ?? '', event.transcription_type)
          return
        }
        case 'function_call':
          return heedCall(event)
        case 'interaction.status_update': {
          const audioSeconds = event.usage?.total_audio_seconds
          if (typeof audioSeconds !== 'number') return
          seconds.now = Math.max(seconds.now, audioSeconds)
          try {
            options.onUsage?.({ audioSeconds: seconds.before + seconds.now })
          } catch (err) {
            handlers.onError(err, { fatal: false })
          }
          return
        }
        case 'interaction.requires_reconnection':
          leaving = true
          return
        case 'error':
          handlers.onError(connection!.errorOf(event.error, 'Gemini Duplex'), { fatal: false })
      }
    }

    return {
      async open() {
        // The microphone first, in the tap's own task; Google only once it may listen.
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
        // The microphone and the connections first, whatever a listener does.
        closed = true
        connection?.close()
        for (const cancelTimer of [...timers]) cancelTimer()
        const turnsLeft = [...turns]
        player.end([...turnsLeft.map((turn) => turn.clip), ...host.clips()])
        question?.transport.close()
        audio.close()
        for (const run of onceQuiet.splice(0)) run()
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
        if (offered && offered.id === to.id) {
          remember('user', to.text)
          // The model heard them and answers by itself.
          if (refusedSince === undefined) return
          if (offered.start < refusedSince || offered.doubtful) return
          refusedSince = undefined
          muted = false
          return
        }
        // It takes no text, and these words it did not hear.
        const id = `turn-${++ids}`
        handlers.onTurnStart(id)
        const error = new GeminiDuplexError(
          'Gemini Duplex did not hear this, and cannot be told in writing: say it again',
          'not_heard',
        )
        handlers.onTurnEnd({ id, text: '', spoken: '', interrupted: true, error })
      },
      say: (text: string) => host.say(text, { question: false }),
      ask,
      hold(on: boolean) {
        if (closed || on === held) return
        if (on) {
          goApart()
          held = true
          player.pauseSoon(true)
          pump()
          return
        }
        held = false
        if (!question) return backToTalk()
        question.leaveBy = now() + QUESTION_END_MS
        question.transport.hold(false)
      },
      interrupt() {
        if (closed) return
        muted = true
        refusedSince = Math.max(refusedSince ?? 0, now())
        refuseWaiting()
        if (utterances.some((u) => !textOf(u))) doubtUntil = heardAt + LATE_WORDS_MS
        const about = unsaidOf(turns)
        for (const turn of [...turns]) endTurn(turn, true)
        if (about) remember('user', about)
        host.drop()
        question?.transport.interrupt()
        pump()
      },
      sendFunctionResult(id: string, output: unknown) {
        const name = calls.get(id)
        if (closed || name === undefined) return
        calls.delete(id)
        muted = false
        giveResult(id, name, output ?? null, false)
        pump()
      },
    }
  }

  let session: ReturnType<typeof listen> | undefined
  const running = () => {
    if (!session) throw new Error('The voice transport is not open')
    return session
  }
  return {
    async open(handlers, context) {
      if (session) throw new Error('The voice transport is already open')
      const mine = (session = listen(handlers, context))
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
    sendFunctionResult: (id, output) => session?.sendFunctionResult(id, output),
  }
}
