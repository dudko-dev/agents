import { spokenLang, type SpokenLang } from './speak.js'
import type { VoiceSource } from './approvals.js'
import {
  createGeminiLiveAudio,
  type GeminiLiveAudio,
  type GeminiLiveAudioOptions,
} from './gemini-live-audio.js'
import {
  connectGeminiLive,
  decodePcm,
  encodePcm,
  GeminiLiveError,
  type GeminiLiveCredential,
  type GeminiLiveSocket,
  type LiveConnection,
  type LiveConnectionDeps,
  type LiveServerMessage,
} from './gemini-live-connection.js'
import { cutNote } from './cut-note.js'
import { readWithGeminiLive } from './gemini-live-reader.js'
import { VOICE_FADE_OUT_MS } from './fade.js'
import { createOpeningGuard } from './opening.js'
import type { SynthesizeSpeech } from './speak.js'
import type { SpokenText, VoiceTransport, VoiceTransportHandlers } from './transport.js'

/** What the model does with a function's result when it comes. */
export type GeminiLiveScheduling =
  /** Tells it once it has finished what it is saying (the default). */
  | 'WHEN_IDLE'
  /** Stops and tells it at once. */
  | 'INTERRUPT'
  /** Keeps it for later and says nothing. */
  | 'SILENT'

export interface GeminiLiveFunction {
  name: string
  description?: string
  /** The arguments as an OpenAPI schema of Google's (`{ type: 'OBJECT', properties: ... }`). */
  parameters?: Record<string, unknown>
  /**
   * Default `NON_BLOCKING`: the model goes on talking while it runs. `BLOCKING`: it waits for the
   * result, and takes the call back when it is spoken over.
   */
  behavior?: 'NON_BLOCKING' | 'BLOCKING'
  /** For a `NON_BLOCKING` function; a function chooses by the result. */
  scheduling?: GeminiLiveScheduling | ((output: unknown) => GeminiLiveScheduling)
}

export interface GeminiLiveTransportOptions extends GeminiLiveAudioOptions {
  /**
   * Your key or a token, asked for every connection (the first, each time the connection is made
   * anew, each text said by `say` or a question for approval) and kept no longer than it takes to
   * open it. A token must be a new one or have uses left.
   */
  credentials: () => Promise<GeminiLiveCredential>
  /**
   * The conversation's language, BCP-47 with a region ("ru-RU"). Without it the voice is American.
   * A function is asked at each connection (`languageChanged` makes a new one).
   */
  lang: SpokenLang
  /** Default `gemini-live-1`. */
  model?: string
  /** One of Google's prebuilt voices ("Kore"); default: the model's. */
  voice?: string
  /** The system instruction. */
  instructions?: string
  functions?: readonly GeminiLiveFunction[]
  /** Above `minimal` (the default) functions never block and `scheduling` is not supported. */
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high'
  /** Google's own turn detection; what is left out is the model's default. */
  turnDetection?: {
    /** How easily a sound counts as speech. */
    startSensitivity?: 'low' | 'high'
    /** How soon a pause ends the turn. */
    endSensitivity?: 'low' | 'high'
    /** The pause that ends a turn. */
    silenceMs?: number
    /** How much sound from before the speech was noticed belongs to it (default 300). */
    prefixMs?: number
  }
  /**
   * Whose voice the microphone carries (default `'owner'`). `'other'` for a sound several people
   * speak in: then no spoken word approves anything.
   */
  source?: VoiceSource
  /**
   * Make the audio of `say` and of questions for approval with a text-to-speech model of yours.
   * Without it Gemini reads them, and a question it reads otherwise than written is refused.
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
  /** The microphone and the loudspeaker (default `createGeminiLiveAudio(options)`). */
  createAudio?: () => GeminiLiveAudio
  /** Default: the page's `WebSocket`. */
  WebSocket?: new (url: string) => GeminiLiveSocket
  /** A monotonic clock in ms (default `performance.now`) and its timers (tests). */
  now?: () => number
  setTimer?: (run: () => void, ms: number) => () => void
}

export const GEMINI_LIVE_MODEL = 'gemini-live-1'

/** Samples in a ms, of the microphone and of the model's voice. */
const IN = 16
const OUT = 24
const PREFIX_MS = 300
/** Samples a written character takes, about. */
const CHARACTER = 70 * OUT
/** The words of an utterance come with its end; without them by then there are none. */
const WORDS_MS = 3000
/** An answer that has not begun by then never will. */
const ANSWER_MS = 20_000
/**
 * More words may come after the end of an utterance: Google promises no order. Waited for until the
 * model answers - and, while a question for approval is open, this long whatever it does.
 */
const TAIL_MS = 300
const APPROVAL_TAIL_MS = 800
/** Words that come this soon after an utterance may still be its last ones. */
const LATE_MS = 1500
/** The same for what was said since a question for approval began: a wrong "yes" is worse. */
const APPROVAL_LATE_MS = 5000
/** For a model that tells when speech begins, words without that are the last utterance's. */
const REST_MS = 10_000
/** Google does not always tell that the model has finished: silent for this long, it has. */
const IDLE_MS = 10_000
/** No sound for this long: the agent is not heard any more, though more may come. */
const DRAINED_MS = 300
/** Held up, the voice stops at its next pause within this. */
const PAUSE_WITHIN_MS = 2000
/** Speech kept while the connection is made anew. */
const KEEP_AUDIO_MS = 15_000
const RECONNECT_MS = [0, 500, 1000, 2000, 4000]
/** A connection that held this long was a good one. */
const STABLE_MS = 10_000
/** Before the announced end of the connection. */
const LEAVE_EARLY_MS = 5000

/** Sound in the order it is said. */
interface Clip {
  pcm: Int16Array[]
  samples: number
  /** Heard before it was held up. */
  heard: number
  /** No more will come. */
  complete: boolean
  onStart?: () => void
  /** Heard to its end. */
  onHeard: () => void
}

/** What the model says between two silences of its own; the session's turn once `told`. */
interface Turn {
  id: string
  clip: Clip
  /** Its words, each with the sample its sound begins at. */
  words: { text: string; at: number }[]
  calls: { id: string; name: string; args: unknown }[]
  /** The session knows of it: it answers something the session gave to the agent. */
  told: boolean
  /** The model speaks on its own account: nobody asked for it. */
  own?: boolean
  /** What it calls is refused: it may answer words that were not said to it. */
  noCalls?: boolean
  /** A call was refused before the words it answers were known. */
  refused?: boolean
  /** It may be of a function's result. */
  owed?: boolean
  /** The model has begun it. */
  begun: boolean
  /** Google stopped it. */
  cut: boolean
  over: boolean
  stopWaiting?: () => void
}

interface Saying {
  text: string
  clip: Clip
  settle: (completed: boolean) => void
}

interface Utterance {
  id: string
  text: string
  /** When it began, at the earliest. */
  start: number
  /** Its words may be older than its sound. */
  doubtful: boolean
  /** Said while a question for approval was open. */
  approval: boolean
  /** Its words came after it had been given up. */
  late: boolean
  ended: boolean
  /** Google tells when it ends. */
  bounded: boolean
  stopWaiting?: () => void
}

const newClip = (onHeard: () => void): Clip => ({
  pcm: [],
  samples: 0,
  heard: 0,
  complete: false,
  onHeard,
})

/** `text` up to the last whole word before `part` (0-1) of it. */
const wordsUpTo = (text: string, part: number): string => {
  if (part >= 1) return text
  let end = Math.floor(text.length * Math.max(0, part))
  while (end > 0 && !/\s/.test(text[end]) && !/[\u3040-\u30ff\u3400-\u9fff]/.test(text[end - 1]))
    end--
  return text.slice(0, end)
}

/**
 * The sample of the first pause in the voice after `from`, or of the latest moment to stop;
 * `Infinity` while the sound that has come shows neither.
 */
const pauseAfter = (clip: Clip, from: number): number => {
  const window = 80 * OUT
  const last = from + PAUSE_WITHIN_MS * OUT
  let at = 0
  let quiet = 0
  for (const pcm of clip.pcm) {
    if (at + pcm.length > from)
      for (let i = Math.max(0, from - at); i < pcm.length; i++) {
        quiet = Math.abs(pcm[i]) < 400 ? quiet + 1 : 0
        if (quiet >= window || at + i >= last) return at + i
      }
    at += pcm.length
  }
  return Infinity
}

/**
 * The transport over Google's Live API: one model hears, thinks and speaks. The page connects
 * straight to Google with the host's credential.
 *
 * The model answers whatever it hears, at once, and cannot be told to wait. So what it says to an
 * utterance is kept until the session gives that utterance to `respond`, and thrown away when it
 * does not (the reply to a question for approval) - its function calls too. Only what it says on
 * its own account, the result of a function, needs no `respond`.
 */
export const createGeminiLiveTransport = (options: GeminiLiveTransportOptions): VoiceTransport => {
  const now = options.now ?? (() => performance.now())
  const setTimer =
    options.setTimer ??
    ((run: () => void, ms: number) => {
      const timer = setTimeout(run, ms)
      return () => clearTimeout(timer)
    })
  const source: VoiceSource = options.source ?? 'owner'
  const functions = new Map((options.functions ?? []).map((f) => [f.name, f]))
  const thinks = !!options.thinkingLevel && options.thinkingLevel !== 'minimal'
  const prefixMs = Math.max(0, options.turnDetection?.prefixMs ?? PREFIX_MS)
  /** Speech is noticed late whatever Google is asked to look back. */
  const datedBackMs = Math.max(PREFIX_MS, prefixMs)
  /** The model says nothing until it has the result. */
  const blocks = (name: string) => !thinks && functions.get(name)?.behavior === 'BLOCKING'

  const langNow = () => spokenLang(options.lang) ?? 'en-US'

  /** What the conversation and a reading of a text have in common. */
  const voiceSetup = (lang: string = langNow()) => ({
    model: `models/${options.model ?? GEMINI_LIVE_MODEL}`,
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        languageCode: lang,
        ...(options.voice && {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: options.voice } },
        }),
      },
    },
    outputAudioTranscription: {},
  })
  /** The language the connection was last set up with. */
  let configured: string | undefined
  const setupOf = (handle: string | undefined) => {
    const { startSensitivity, endSensitivity, silenceMs } = options.turnDetection ?? {}
    configured = langNow()
    const { generationConfig, ...setup } = voiceSetup(configured)
    return {
      ...setup,
      generationConfig: {
        ...generationConfig,
        ...(options.thinkingLevel && {
          thinkingConfig: { thinkingLevel: options.thinkingLevel.toUpperCase() },
        }),
      },
      ...(options.instructions && {
        systemInstruction: { parts: [{ text: options.instructions }] },
      }),
      ...(functions.size > 0 && {
        tools: [
          {
            functionDeclarations: [...functions.values()].map(
              ({ name, description, parameters, behavior }) => ({
                name,
                ...(description && { description }),
                ...(parameters && { parameters }),
                behavior: (!thinks && behavior) || 'NON_BLOCKING',
              }),
            ),
          },
        ],
      }),
      inputAudioTranscription: { languageCodes: [configured] },
      realtimeInputConfig: {
        automaticActivityDetection: {
          prefixPaddingMs: prefixMs,
          ...(startSensitivity && {
            startOfSpeechSensitivity: `START_SENSITIVITY_${startSensitivity.toUpperCase()}`,
          }),
          ...(endSensitivity && {
            endOfSpeechSensitivity: `END_SENSITIVITY_${endSensitivity.toUpperCase()}`,
          }),
          ...(silenceMs && { silenceDurationMs: silenceMs }),
        },
      },
      // Without it a session ends after 15 minutes; with a handle one goes on over connections.
      // https://aistudio.google.com/docs/live-api/session-management
      contextWindowCompression: { slidingWindow: {} },
      sessionResumption: handle ? { handle } : {},
    }
  }

  const listen = (handlers: VoiceTransportHandlers) => {
    const audio = (options.createAudio ?? (() => createGeminiLiveAudio(options)))()
    const deps: LiveConnectionDeps = {
      credentials: options.credentials,
      WebSocket:
        options.WebSocket ?? (globalThis.WebSocket as unknown as LiveConnectionDeps['WebSocket']),
      setTimer: (run, ms) => timer(run, ms),
    }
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

    // ── the sound ──

    /** The clip being played, `base` samples into it. */
    let playing: { clip: Clip; base: number; pauseFrom?: number } | undefined
    let speaking = false
    let stopTick: (() => void) | undefined
    let held = false
    /** The session's turns, in the order they are said. */
    let turns: Turn[] = []
    let sayings: Saying[] = []
    let questions: Saying[] = []

    /** What plays now is a question for approval: nobody speaks over it. */
    const asking = () => questions.some((q) => q.clip === playing?.clip)
    const setSpeaking = (on: boolean) => {
      if (speaking === on) return
      speaking = on
      handlers.onAgentSpeech(on)
    }
    const heardOf = (clip: Clip) =>
      playing?.clip === clip
        ? Math.min(clip.samples, playing.base + Math.round(audio.playedMs() * OUT))
        : clip.heard

    /** Something of the assistant's comes out of the loudspeaker now. */
    const sounding = () => !!playing && heardOf(playing.clip) < playing.clip.samples
    /** Something that may be spoken over is being heard right now. */
    const audible = () => sounding() && !asking()
    const openingGuard = createOpeningGuard(options.openingGuardMs)
    const fadeOutMs = options.fadeOutMs ?? VOICE_FADE_OUT_MS
    /** What was halted still dies away: this ends its count. */
    let fading: (() => void) | undefined

    /**
     * Stop what plays, to go on from there or not at all. With `fadeMs` what sounds dies away over
     * that long, where the audio can do it.
     */
    const halt = (fadeMs = 0) => {
      if (!playing) return
      stopTick?.()
      const { clip } = playing
      clip.heard = heardOf(clip)
      playing = undefined
      if (!(fadeMs > 0 && clip.heard < clip.samples && audio.fadeOut)) return audio.silence()
      audio.fadeOut(fadeMs)
      fading?.()
      const cancel = timer(() => (fading = undefined), fadeMs)
      fading = () => {
        cancel()
        fading = undefined
      }
    }

    const start = (clip: Clip) => {
      playing = { clip, base: clip.heard }
      setSpeaking(true)
      const begin = clip.onStart
      clip.onStart = undefined
      begin?.()
      // A listener may have stopped it.
      if (playing?.clip !== clip) return
      let at = 0
      for (const pcm of clip.pcm) {
        if (at + pcm.length > clip.heard) audio.play(pcm.subarray(Math.max(0, clip.heard - at)))
        at += pcm.length
      }
      tick()
    }

    /** Look at the clip that plays again when something is due. */
    const tick = () => {
      stopTick?.()
      stopTick = undefined
      if (!playing) return
      const { clip, pauseFrom } = playing
      const heard = heardOf(clip)
      const pauseAt = pauseFrom === undefined ? Infinity : pauseAfter(clip, pauseFrom)
      if (
        heard >= pauseAt ||
        (pauseFrom !== undefined && heard >= clip.samples && !clip.complete)
      ) {
        halt()
        return pump()
      }
      const left = (Math.min(clip.samples, pauseAt) - heard) / OUT
      if (left > 0) stopTick = timer(tick, Math.max(5, Math.ceil(left)))
      else if (clip.complete) {
        halt()
        clip.onHeard()
        pump()
      } else stopTick = timer(() => setSpeaking(false), DRAINED_MS)
    }

    const push = (clip: Clip, pcm: Int16Array) => {
      clip.pcm.push(pcm)
      clip.samples += pcm.length
      if (playing?.clip !== clip) return pump()
      audio.play(pcm)
      setSpeaking(true)
      tick()
    }
    const complete = (clip: Clip) => {
      if (clip.complete) return
      clip.complete = true
      if (playing?.clip === clip) tick()
      else pump()
    }

    /** Say what may be said next. */
    const pump = () => {
      if (closed || playing) return
      // Never over the person.
      if (!utterance || utterance.ended) {
        const ready = (clip: Clip | undefined) => clip && clip.samples > clip.heard
        const [question] = questions
        if (question) {
          if (ready(question.clip)) return start(question.clip)
        } else if (!held) {
          const [turn] = turns
          if (turn) {
            if (ready(turn.clip)) return start(turn.clip)
          } else if (sayings[0] && ready(sayings[0].clip)) return start(sayings[0].clip)
        }
      }
      setSpeaking(false)
    }

    // ── answers ──

    /** What the model is saying now. */
    let current: Turn | undefined
    /**
     * What the model begins to say now, unasked, answers - whenever it comes, in however many parts:
     * - `kept`: an utterance the session did not give it, or a question that was called off. It is
     *   dropped.
     * - `result`: a function's result, after such an utterance. It is said, but it may still act on
     *   what it overheard: its calls are refused.
     * - `free`: what it was given.
     */
    let answers: 'kept' | 'result' | 'free' = 'free'
    /** A result was sent that the model has not spoken of. */
    let owed = false
    let owedAt = 0
    /** The model heard a reply to a question for approval, and nothing was said to it since. */
    let overheard = false
    /**
     * The connection was lost with a question whose words had not come. Google has heard it: it
     * answers once resumed, without a transcript of the question and at times of the answer.
     */
    let lostQuestion = false
    /** Finished answers to an utterance whose words have not come: kept in case they do. */
    let parked: Turn[] = []
    let stopIdle: (() => void) | undefined

    const newTurn = (): Turn => {
      const turn: Turn = {
        id: `turn-${++ids}`,
        clip: newClip(() => {
          endTurn(turn, turn.cut)
          leaveIfQuiet()
        }),
        words: [],
        calls: [],
        told: false,
        begun: false,
        cut: false,
        over: false,
      }
      return turn
    }
    /** From here on it is the session's. */
    /** The words of a turn the session knows of, as far as they have come. */
    const showWords = (turn: Turn) => {
      if (turn.told && !turn.over && turn.words.length)
        handlers.onTurnText?.(turn.id, turn.words.map((w) => w.text).join(''))
    }
    const tell = (turn: Turn) => {
      turn.told = true
      turns.push(turn)
      handlers.onTurnStart(turn.id)
      showWords(turn)
      if (turn.noCalls) refuseHeld(turn)
      for (const call of turn.calls.splice(0)) if (!turn.over) callFunction(call)
      if (turn.clip.complete && turn.clip.samples === 0) endTurn(turn, turn.cut)
    }

    /**
     * What the model says on its own account is a turn once it has words or calls something: sound
     * without either (seen after a resumption) is nothing anybody could be told of.
     */
    const tellOwn = (turn: Turn) => {
      if (!turn.own || turn.told || turn.over) return
      tell(turn)
      pump()
    }

    const spokenOf = ({ words, clip }: Turn): string => {
      const heard = heardOf(clip)
      if (clip.complete && heard >= clip.samples) return words.map((w) => w.text).join('')
      let spoken = ''
      for (const [i, { text, at }] of words.entries()) {
        // The sound of the last words has not all come: as long as words like these take.
        const end =
          words[i + 1]?.at ??
          (clip.complete ? clip.samples : Math.max(clip.samples, at + text.length * CHARACTER))
        if (heard < end) return spoken + wordsUpTo(text, (heard - at) / (end - at))
        spoken += text
      }
      return spoken
    }

    /** What of these the person did not hear, as the model is told it when they stop them. */
    const unsaidOf = (stopped: readonly Turn[]): string | undefined => {
      // An answer that never began to sound was not stopped: the words take its place.
      if (!stopped.some((turn) => heardOf(turn.clip) > 0)) return
      let spoken = ''
      const rest: string[] = []
      for (const turn of stopped) {
        if (!turn.told || turn.over) continue
        const heard = spokenOf(turn)
        spoken += heard
        rest.push(
          turn.words
            .map((w) => w.text)
            .join('')
            .slice(heard.length),
        )
      }
      return cutNote(spoken, rest.join(' '))
    }

    const endTurn = (turn: Turn, interrupted: boolean, error?: unknown) => {
      if (turn.over) return
      turn.over = true
      turn.stopWaiting?.()
      // Its answer may still come: it is nobody's.
      if (turn.told && !turn.begun) answers = 'kept'
      refuseHeld(turn)
      if (!turn.told) return
      const spoken = spokenOf(turn)
      turns = turns.filter((t) => t !== turn)
      if (playing?.clip === turn.clip) halt()
      handlers.onTurnEnd({
        id: turn.id,
        text: turn.words.map((w) => w.text).join(''),
        spoken,
        interrupted,
        ...(error === undefined ? {} : { error }),
      })
    }

    const endSaying = (saying: Saying, completed: boolean) => {
      sayings = sayings.filter((s) => s !== saying)
      questions = questions.filter((s) => s !== saying)
      if (playing?.clip === saying.clip) halt()
      saying.settle(completed)
    }

    const dropParked = () => {
      for (const turn of parked.splice(0)) endTurn(turn, true)
    }

    /** Everything that may be spoken over: over. */
    const drop = () => {
      dropParked()
      // The rest of it may still come.
      if (current || lostQuestion) answers = 'kept'
      lostQuestion = false
      for (const turn of [...turns]) endTurn(turn, true)
      for (const saying of [...sayings]) endSaying(saying, false)
      if (current && !current.told) endTurn(current, true)
    }

    /** What the model says now, begun with its first sign. */
    const speech = (): Turn => {
      if (current) return current
      const [asked] = turns.filter((t) => !t.begun)
      current = asked ?? newTurn()
      if (!asked) {
        current.own = !utterance && answers !== 'kept'
        current.noCalls = answers === 'result'
        current.owed = owed
        // An answer before the words it answers: they are not a new request when they come.
        if (current.own && !owed && !bounds) lastSaid().endedAt = now()
      }
      owed = false
      current.begun = true
      current.stopWaiting?.()
      const turn = current
      if (lostQuestion && turn.own) tell(turn)
      lostQuestion = false
      const u = utterance
      // A model that does not tell when they stopped has begun to answer: they have.
      if (u && (!u.bounded || (u.ended && u.text.trim() && !held))) finishUtterance()
      return turn
    }
    const finishSpeech = (cut: boolean) => {
      const turn = current
      if (!turn) return
      current = undefined
      stopIdle?.()
      turn.cut ||= cut
      // Nobody asked for it.
      if (!turn.told) {
        if (!cut && !turn.over && !turn.own && (utterance || wasNoise())) {
          turn.clip.complete = true
          parked.push(turn)
        } else endTurn(turn, true)
      } else if (!turn.over) {
        if (turn.clip.samples === 0) endTurn(turn, turn.cut)
        else complete(turn.clip)
      }
      sendNotes()
      leaveIfQuiet()
    }
    /** The model gave a sign: another is due, unless it waits for a result. */
    const awaitMore = () => {
      stopIdle?.()
      if (current)
        stopIdle = timer(() => {
          if ([...called.values()].some(blocks)) return awaitMore()
          finishSpeech(false)
          pump()
        }, IDLE_MS)
    }
    /** Google stopped what it was saying. */
    const cutSpeech = () => {
      const byResult = resultInterrupts
      resultInterrupts = false
      const heard = !held && !!current && playing?.clip === current.clip && audible()
      // A function's result stops it without anybody speaking: nothing to be gentle with.
      if (heard && !byResult) halt(fadeOutMs)
      const about = heard && !byResult ? unsaidOf([current!]) : undefined
      // What has come of a held answer is still to be said.
      if (heard) endTurn(current!, true)
      finishSpeech(true)
      if (about) note(about)
      pump()
      if (heard && !byResult && !closed) handlers.onBargeIn()
    }

    // ── functions ──

    const called = new Map<string, string>()
    /** A result was sent that stops what the model says: that is no barge-in. */
    let resultInterrupts = false
    const callFunction = ({ id, name, args }: Turn['calls'][number]) => {
      called.set(id, name)
      handlers.onFunctionCall({ id, name, arguments: args })
    }
    const respondTo = (
      id: string,
      name: string,
      response: unknown,
      scheduling: GeminiLiveScheduling,
    ) => {
      // It must be an object: https://ai.google.dev/api/generate-content#FunctionResponse
      const object =
        typeof response === 'object' && response !== null && !Array.isArray(response)
          ? response
          : { result: response ?? null }
      send({
        toolResponse: {
          functionResponses: [
            { id, name, response: object, ...(!thinks && !blocks(name) && { scheduling }) },
          ],
        },
      })
    }
    const refuse = (id: string, name: string) =>
      respondTo(id, name, { error: 'Not run: this was not said to the assistant.' }, 'SILENT')
    /** At once: a model whose function blocks says nothing until then. */
    const refuseHeld = (turn: Turn) => {
      if (turn.calls.length) turn.refused = true
      for (const { id, name } of turn.calls.splice(0)) refuse(id, name)
    }

    // ── the person ──

    let utterance: Utterance | undefined
    /** The last thing they said: the model has heard it, `respond` need not send it. */
    let said: Utterance | undefined
    /**
     * The utterances before, the last one last: words that come late may be theirs. `answered`:
     * the model's answer to a wordless one is being said.
     */
    let recent = [
      { start: now(), endedAt: -Infinity, words: true, approval: false, answered: false },
    ]
    const lastSaid = () => recent[recent.length - 1]
    /** The last thing heard was a sound without words, and no reply to a question for approval. */
    const wasNoise = () => !lastSaid().words && !lastSaid().approval
    /** The model tells when speech begins. */
    let bounds = false
    /** Words that came after their utterance was given to the model, and end what waits for more. */
    let rest: { text: string; stopWaiting: () => void } | undefined
    let restId: string | undefined
    /** When the question for approval that is open began to be heard. */
    let askedAt: number | undefined

    /**
     * When an utterance began whose sound was heard at `at`. Transcripts come in no promised order,
     * and nothing says whose they are: words without an utterance, and those of one that follows
     * others too soon or one that has no words yet, may be as old as the utterances BEFORE.
     */
    const datedAt = (at: number | undefined) => {
      const last = lastSaid()
      const older = recent.filter(
        (u) =>
          (u === last && (at === undefined || !u.words)) ||
          (at ?? now()) - u.endedAt <
            (askedAt !== undefined && u.endedAt > askedAt ? APPROVAL_LATE_MS : LATE_MS),
      )
      // Dated to before the question, noticed after it began: the session takes it for a request,
      // and it may be a hasty reply.
      const hasty = askedAt !== undefined && at !== undefined && at + datedBackMs >= askedAt
      if (at !== undefined && !older.length) return { start: at, doubtful: at < askedAt! && hasty }
      const start = Math.min(at ?? Infinity, ...older.map((u) => u.start))
      // Heard after the question began, it is no request to the model either: dated to the
      // question's start it approves nothing, a "no" counts, and a "yes" has it asked again.
      return {
        start: askedAt !== undefined && (at ?? now()) >= askedAt ? Math.max(start, askedAt) : start,
        doubtful: true,
      }
    }

    const beginUtterance = (at: number | undefined, bounded: boolean) => {
      if (utterance) finishUtterance()
      sayRest()
      lostQuestion = false
      const late = at === undefined && wasNoise()
      if (!late) dropParked()
      utterance = {
        id: `utterance-${++ids}`,
        text: '',
        ended: false,
        bounded,
        approval: held || (at === undefined && lastSaid().approval),
        late,
        ...datedAt(at),
      }
      const { id, start: began } = utterance
      const agoMs = Math.max(0, now() - began)
      if (bounded && current && !current.told) endTurn(current, true)
      if (held) {
        // What they asked before is answered together with this, if at all.
        for (const turn of turns.filter((t) => !t.begun)) endTurn(turn, true)
        // The answer waits; so does its sound, while they speak.
        if (playing && !asking()) halt(fadeOutMs)
        if (!playing) setSpeaking(false)
        // What the model says from here on answers this, whether Google tells of the end or not.
        if (bounded || !bounds) finishSpeech(true)
        return handlers.onUtteranceStart({ id, source, agoMs })
      }
      const stopped = audible()
      handlers.onUtteranceStart({ id, source, agoMs })
      // Words of an utterance that is over: nobody speaks now.
      if (late) return
      if (closed) return
      if (stopped) {
        halt(fadeOutMs)
        const about = unsaidOf(turns)
        drop()
        if (about) note(about)
        pump()
        if (!closed) handlers.onBargeIn()
      } else {
        // All that came of it was heard, and only the model's silence after it was left.
        const [turn] = turns
        if (turn?.begun && turn.clip.samples > 0 && heardOf(turn.clip) >= turn.clip.samples)
          endTurn(turn, false)
        pump()
      }
      if (!bounded || closed) return
      if (current) endTurn(current, true)
      finishSpeech(true)
    }
    const waitForWords = (u: Utterance) => {
      u.stopWaiting?.()
      const ms = !u.text.trim() ? WORDS_MS : held ? APPROVAL_TAIL_MS : current ? 0 : TAIL_MS
      if (ms) u.stopWaiting = timer(() => finishUtterance(), ms)
      else finishUtterance()
    }
    const endUtterance = () => {
      const u = utterance
      if (!u || u.ended) return
      u.ended = true
      handlers.onUtteranceEnd(u.id)
      if (utterance !== u) return
      waitForWords(u)
      pump()
    }
    /** `cut`: the connection was lost, and what it had still to bring. */
    const finishUtterance = (cut = false) => {
      const u = utterance
      if (!u) return
      u.stopWaiting?.()
      if (!u.ended) {
        u.ended = true
        handlers.onUtteranceEnd(u.id)
      }
      if (utterance !== u) return
      utterance = undefined
      const text = u.text.trim()
      recent = recent.filter((r) => now() - r.endedAt < APPROVAL_LATE_MS)
      const { start, approval } = u
      recent.push({ start, endedAt: now(), words: !!text, approval, answered: false })
      said = { ...u, text }
      // Until `respond` says otherwise.
      answers = 'kept'
      // Speech without words may have had some.
      handlers.onTranscript(u.id, text, { incomplete: cut || !text })
      if (closed) return
      if (answers === 'kept') {
        if (wasNoise()) passNoise()
        else {
          overheard = true
          if (current && !current.told) refuseHeld(current)
          dropParked()
        }
      }
      pump()
      leaveIfQuiet()
    }
    /** A noise takes nothing back from what the model was given before it. */
    const passNoise = () => {
      if (owed) answers = overheard ? 'result' : 'free'
      const untold = [...parked, ...(current && !current.told ? [current] : [])]
      for (const turn of untold)
        if (!turn.over && (turn.owed || (turn.calls.length && !overheard))) goOn(turn)
        else refuseHeld(turn)
    }
    /** The model goes on with what it was given, though a noise came between. */
    const goOn = (turn: Turn) => {
      parked = parked.filter((t) => t !== turn)
      turn.own = true
      turn.noCalls = overheard
      lastSaid().answered = true
      tellOwn(turn)
    }
    /**
     * Whether words without an utterance end the last one, which the model has answered or was
     * given: then they change nothing of the answer.
     */
    const isRest = () => {
      const { words, answered, endedAt } = lastSaid()
      return !held && (words || answered) && now() - endedAt < (bounds ? REST_MS : LATE_MS)
    }
    const sayRest = () => {
      if (!rest) return
      const { text, stopWaiting } = rest
      rest = undefined
      stopWaiting()
      const last = lastSaid()
      last.endedAt = now()
      last.words = true
      if (!text.trim()) return
      const id = (restId = `utterance-${++ids}`)
      handlers.onUtteranceStart({ id, source, agoMs: Math.max(0, now() - last.start) })
      if (!closed) handlers.onUtteranceEnd(id)
      if (!closed) handlers.onTranscript(id, text.trim())
    }
    const hearWords = (text: string) => {
      if (!utterance && isRest()) {
        rest?.stopWaiting()
        rest = { text: (rest?.text ?? '') + text, stopWaiting: timer(sayRest, TAIL_MS) }
        return
      }
      if (!utterance) beginUtterance(undefined, false)
      const u = utterance
      if (!u) return
      u.text += text
      handlers.onPartialTranscript?.(u.id, u.text.trim())
      // Its sound is long over.
      if (u.late) u.ended = true
      if (u.ended) waitForWords(u)
      else if (!u.bounded) {
        u.stopWaiting?.()
        u.stopWaiting = timer(() => finishUtterance(), WORDS_MS)
      }
    }

    // ── the connection ──

    let connection: LiveConnection | undefined
    let live = false
    /** There has been a connection. */
    let opened = false
    let handle: string | undefined
    let failures = 0
    let liveSince = 0
    /** The connection ends soon: leave it in the next quiet moment. */
    let leaving = false
    /** The language changed: leave it once quiet and no call of the model waits. */
    let relanguage = false
    let stopLeaving: (() => void) | undefined
    /** What waits for a connection, and notes for the model that wait for its silence. */
    let outbox: object[] = []
    let notes: string[] = []
    let kept: { pcm: Int16Array; at: number }[] = []
    /** When the sound sent on this connection was heard: `endMs` of it at `at`. */
    let sent: { endMs: number; at: number }[] = []
    /** How much was sent on the connections before it. */
    let sentBefore = 0
    let opening: { resolve: () => void; reject: (err: unknown) => void } | undefined

    const send = (message: object) => {
      if (closed) return
      if (live) connection?.send(message)
      else outbox.push(message)
    }
    const sendAudio = (pcm: Int16Array, at: number) => {
      const endMs = (sent.at(-1)?.endMs ?? 0) + pcm.length / IN
      sent.push({ endMs, at })
      // Two minutes of pieces of 40 ms.
      if (sent.length > 4000) sent.splice(0, 1000)
      connection?.send({
        realtimeInput: { audio: { data: encodePcm(pcm), mimeType: 'audio/pcm;rate=16000' } },
      })
    }
    const hearMicrophone = (pcm: Int16Array) => {
      if (closed) return
      // The first words come back before the echo canceller has settled: silence goes instead.
      if (openingGuard.covers(pcm.length / IN, sounding() || !!fading))
        pcm = new Int16Array(pcm.length)
      if (live) return sendAudio(pcm, now())
      // Nobody was told yet that it listens.
      if (!opened) return
      kept.push({ pcm, at: now() })
      while (kept.length && now() - kept[0].at > KEEP_AUDIO_MS) kept.shift()
    }
    /**
     * When the speech Google noticed at `offset` ("1.5s" of the sound it was sent) began, at the
     * earliest: it notices late, and the transcript has the sound before it too.
     */
    const heardWhen = (offset: string | undefined): number | undefined => {
      let ms = parseFloat(offset ?? '') * 1000
      // A resumed session counts on from the connections before. What was lost with them makes
      // this too early, never too late.
      if (ms >= sentBefore) ms -= sentBefore
      ms -= datedBackMs
      const piece = sent.find((s) => s.endMs >= ms)
      return piece && piece.at - Math.max(0, piece.endMs - ms)
    }

    /** What the app said itself: the model knows of it, and does not answer. */
    const note = (text: string) => {
      notes.push(text)
      sendNotes()
    }
    const sendNotes = () => {
      // It may stop the model (https://ai.google.dev/api/live#BidiGenerateContentClientContent).
      if (closed || current || turns.some((t) => !t.begun)) return
      for (const text of notes.splice(0))
        send({
          clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: false },
        })
    }

    const connect = () => {
      // Set up with the language of now.
      relanguage = false
      const mine = connectGeminiLive(deps, setupOf(handle), {
        ready() {
          const resumed = opened
          live = opened = true
          liveSince = now()
          sentBefore += sent.at(-1)?.endMs ?? 0
          sent = []
          for (const message of outbox.splice(0)) connection?.send(message)
          if (resumed) {
            handlers.onReconnecting(false)
            for (const { pcm, at } of kept.splice(0)) if (!closed) sendAudio(pcm, at)
          }
          opening?.resolve()
          opening = undefined
        },
        message: receive,
        closed(error, { ready }) {
          if (opening) return opening.reject(error)
          lost(error, ready)
        },
      })
      connection = mine
    }

    /**
     * The connection is gone. The session lives on at Google, which goes on from where it was: an
     * answer not begun is still waited for, the rest of one cut short is a turn of its own.
     */
    const lost = (error: unknown, wasLive: boolean) => {
      if (closed) return
      live = false
      leaving = false
      stopLeaving?.()
      if (wasLive && now() - liveSince >= STABLE_MS) failures = 0
      const gone =
        error instanceof GeminiLiveError &&
        (error.code === 1007 || /not found/i.test(error.message))
      const wait = RECONNECT_MS[failures++]
      if (!handle || wait === undefined || (!wasLive && gone))
        return handlers.onError(error, { fatal: true })
      if (wasLive) handlers.onReconnecting(true)
      if (closed) return
      sayRest()
      if (utterance) {
        finishUtterance(true)
        // Never what may be a reply to a question for approval.
        if (wasNoise() && !overheard) {
          lostQuestion = true
          answers = 'free'
        }
      }
      finishSpeech(true)
      if (closed) return
      pump()
      timer(connect, wait)
    }
    /** Change over to a new connection. */
    const leave = () => {
      if (closed || !live || !(leaving || relanguage) || !handle) return
      connection?.close()
      failures = 0
      lost(undefined, true)
    }
    const leaveIfQuiet = () => {
      if (utterance || current || turns.length) return
      // A resumed session may not know a call that is not answered yet.
      if (leaving || (relanguage && !called.size)) leave()
    }

    const receive = (message: LiveServerMessage) => {
      const { serverContent: content, voiceActivity, sessionResumptionUpdate: resumption } = message
      // The handle of a moment that can be gone back to; at another the last one stays good.
      if (resumption?.newHandle && resumption.resumable) handle = resumption.newHandle
      // Before what it interrupts: the barge-in is the person's.
      if (voiceActivity) bounds = true
      if (voiceActivity?.type === 'ACTIVITY_START')
        beginUtterance(heardWhen(voiceActivity.audioOffset), true)
      if (closed) return
      if (content?.interrupted) {
        // Somebody spoke: the next words are theirs.
        if (!bounds) lastSaid().endedAt = -Infinity
        cutSpeech()
      }
      if (content?.inputTranscription?.text) hearWords(content.inputTranscription.text)
      if (closed) return
      if (voiceActivity?.type === 'ACTIVITY_END') endUtterance()
      if (closed) return
      // Words before the sound that comes with them.
      if (content?.outputTranscription?.text) {
        const turn = speech()
        turn.words.push({ text: content.outputTranscription.text, at: turn.clip.samples })
        if (turn.told) showWords(turn)
        else tellOwn(turn)
      }
      for (const { inlineData } of content?.modelTurn?.parts ?? [])
        if (inlineData?.data && !closed) {
          const turn = speech()
          const pcm = decodePcm(inlineData.data)
          if (!turn.over && pcm.length) push(turn.clip, pcm)
        }
      for (const { id, name, args } of message.toolCall?.functionCalls ?? []) {
        if (!id || !name || closed) continue
        const turn = speech()
        // A noise, not a reply to a question: the model goes on with what it was given.
        if (!turn.told && !turn.over && !turn.own && !utterance && wasNoise() && !overheard)
          goOn(turn)
        if (!turn.noCalls) tellOwn(turn)
        // Held only while the session may still give the model what it answers.
        if (turn.over || turn.noCalls || (!turn.told && !utterance)) {
          turn.refused = true
          refuse(id, name)
        } else if (turn.told) callFunction({ id, name, args: args ?? {} })
        else turn.calls.push({ id, name, args: args ?? {} })
      }
      for (const id of message.toolCallCancellation?.ids ?? []) {
        if (current) current.calls = current.calls.filter((c) => c.id !== id)
        if (called.delete(id) && !closed) handlers.onFunctionCallCancelled(id)
      }
      if (closed) return
      if (content?.generationComplete || content?.turnComplete) finishSpeech(false)
      else if (content || message.toolCall) awaitMore()
      if (message.goAway) {
        leaving = true
        const left = parseFloat(message.goAway.timeLeft ?? '') * 1000 || 0
        stopLeaving?.()
        stopLeaving = timer(leave, Math.max(0, left - LEAVE_EARLY_MS))
        leaveIfQuiet()
      }
    }

    // ── the host's own words ──

    /** Have `saying` spoken into its clip; gives what stops the making. */
    const voice = ({ text, clip }: Saying, failed: (err: unknown) => void): (() => void) => {
      if (options.synthesize) {
        const controller = new AbortController()
        void (async () => {
          const blob = await options.synthesize!(text, {
            lang: langNow(),
            signal: controller.signal,
          })
          if (!audio.decode) throw new Error('This audio cannot decode what synthesize gives')
          const pcm = await audio.decode(blob)
          if (controller.signal.aborted) return
          if (!pcm.length) throw new Error('synthesize gave no sound')
          push(clip, pcm)
          complete(clip)
        })().catch((err) => {
          if (!controller.signal.aborted) failed(err)
        })
        return () => controller.abort()
      }
      return readWithGeminiLive(deps, voiceSetup(), text, {
        push: (pcm) => push(clip, pcm),
        end: (exact, err) => (exact ? complete(clip) : failed(err)),
      })
    }

    const sayText = (
      text: string,
      {
        question,
        onStart,
        signal,
      }: { question: boolean; onStart?: () => void; signal?: AbortSignal },
    ): Promise<SpokenText> =>
      new Promise((resolve) => {
        if (closed || signal?.aborted || !text.trim())
          return resolve({ completed: !text.trim() && !question, spoken: '' })
        const stop = () => {
          endSaying(saying, false)
          pump()
        }
        const saying: Saying = {
          text,
          clip: newClip(() => endSaying(saying, true)),
          settle: (completed) => {
            saying.settle = () => {}
            stopMaking()
            signal?.removeEventListener('abort', stop)
            const { heard, samples } = saying.clip
            const spoken = completed
              ? text
              : wordsUpTo(text, samples ? (heard / samples) * 0.99 : 0)
            if (completed)
              note(
                question
                  ? `[The app asked the person aloud: "${text}". The app itself hears their reply; do not act on it.]`
                  : `[The app said to the person aloud: "${text}"]`,
              )
            resolve({ completed, spoken })
          },
        }
        saying.clip.onStart = () => {
          if (question) askedAt = now()
          onStart?.()
        }
        ;(question ? questions : sayings).push(saying)
        signal?.addEventListener('abort', stop, { once: true })
        const stopMaking = voice(saying, (err) => {
          endSaying(saying, false)
          if (closed) return
          if (err !== undefined) handlers.onError(err, { fatal: false })
          pump()
        })
      })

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
        // The microphone and the connection first, whatever a listener does.
        closed = true
        connection?.close()
        for (const cancel of [...timers]) cancel()
        const turnsLeft = [...turns]
        const sayingsLeft = [...sayings, ...questions]
        for (const turn of turnsLeft) turn.clip.heard = heardOf(turn.clip)
        for (const { clip } of sayingsLeft) clip.heard = heardOf(clip)
        playing = undefined
        audio.close()
        for (const turn of turnsLeft) endTurn(turn, true)
        for (const saying of sayingsLeft) endSaying(saying, false)
        setSpeaking(false)
        opening?.reject(new Error('The voice transport was closed'))
        opening = undefined
      },
      respond(to: { id?: string; text: string; source: VoiceSource }) {
        if (closed) return
        // The end of what it is answering already.
        if (to.id !== undefined && to.id === restId) return
        const mine = said && (to.id === undefined ? said.text === to.text : said.id === to.id)
        // While a question is open, words of uncertain age may be the reply to it.
        const noCalls = !!(mine && said?.doubtful && (held || (said.late && said.approval)))
        const untold = [...parked, ...(current && !current.told ? [current] : [])].filter(
          (turn) => !turn.over,
        )
        // Late words may find their answer given up: then it is asked for again.
        const heard =
          mine && !(said?.late && (!untold.length || untold.some((turn) => turn.refused)))
        said = undefined
        const about = unsaidOf(turns)
        for (const turn of [...turns]) endTurn(turn, true)
        if (closed) return
        if (about) note(about)
        answers = noCalls ? 'result' : 'free'
        overheard = noCalls
        if (heard && untold.length) {
          parked = []
          for (const turn of untold) {
            turn.noCalls = noCalls
            if (!closed) tell(turn)
          }
        } else {
          dropParked()
          // Text the model has not heard stops what it says (`interrupted` follows).
          if (!heard) send({ realtimeInput: { text: to.text } })
          const asked = newTurn()
          asked.noCalls = noCalls
          tell(asked)
          asked.stopWaiting = timer(() => {
            endTurn(asked, true, new Error('Gemini Live gave no answer'))
            sendNotes()
            pump()
          }, ANSWER_MS)
        }
        pump()
      },
      announce(text: string) {
        if (closed || !live) return undefined
        // Never over the person, nor into an answer that goes or is still to come.
        if (utterance || current || held || playing || turns.length) return undefined
        if (sayings.length || questions.length || (owed && now() - owedAt < ANSWER_MS))
          return undefined
        answers = 'free'
        overheard = false
        send({ realtimeInput: { text } })
        const asked = newTurn()
        // It tells: whatever the note quotes, it starts and stops nothing.
        asked.noCalls = true
        tell(asked)
        asked.stopWaiting = timer(() => {
          endTurn(asked, true, new Error('Gemini Live gave no answer'))
          sendNotes()
          pump()
        }, ANSWER_MS)
        pump()
        return { id: asked.id }
      },
      note,
      say: (text: string) => sayText(text, { question: false }),
      ask: (text: string, context: { signal: AbortSignal; onStart: () => void }) =>
        sayText(text, { question: true, ...context }),
      hold(on: boolean) {
        if (on && !held) {
          sayRest()
          if (utterance) utterance.approval = true
          else dropParked()
        }
        held = on
        if (!on) askedAt = undefined
        if (on && playing && !asking()) {
          playing.pauseFrom ??= heardOf(playing.clip)
          tick()
        } else if (!on && playing) {
          playing.pauseFrom = undefined
          tick()
        }
        pump()
      },
      languageChanged() {
        if (closed) return
        // A connection is told its language once: as at `goAway`, another is made once nobody
        // speaks, and the conversation goes on from the handle.
        relanguage = langNow() !== configured
        leaveIfQuiet()
      },
      interrupt() {
        // Only more words were waited for: this is the answer that is not wanted.
        if (utterance?.ended && utterance.text.trim() && !held) finishUtterance()
        const about = unsaidOf(turns)
        drop()
        if (about) note(about)
        pump()
      },
      sendFunctionResult(id: string, output: unknown) {
        const name = called.get(id)
        if (closed || name === undefined) return
        called.delete(id)
        const { scheduling } = functions.get(name) ?? {}
        const how =
          (typeof scheduling === 'function' ? scheduling(output) : scheduling) ?? 'WHEN_IDLE'
        if (how !== 'SILENT') {
          owed = true
          owedAt = now()
          if (answers === 'kept') answers = overheard ? 'result' : 'free'
        }
        resultInterrupts = how === 'INTERRUPT' && !!current
        respondTo(id, name, output, how)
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
    announce: (text) => session?.announce(text),
    note: (text) => session?.note(text),
    say: (text) => running().say(text),
    ask: (text, context) => running().ask(text, context),
    hold: (on) => session?.hold(on),
    interrupt: () => session?.interrupt(),
    languageChanged: () => session?.languageChanged(),
    sendFunctionResult: (id, output) => session?.sendFunctionResult(id, output),
  }
}
