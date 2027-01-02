/**
 * Voice turn by turn, in the ordinary chat: the microphone listens, a pause ends the phrase, after
 * a short countdown what was said goes as the person's text message, the agent works with the
 * microphone closed, and the answer is read aloud, with the microphone closed too unless `bargeIn`
 * says that the person's voice may stop the reading. No model talks here: speech to text, the
 * chat's own run, text to speech, in strict order.
 *
 * The listening, the recording, the echo guards and the sentence-by-sentence reading are those of
 * the chained transport; this file decides only whose turn it is. No React, no DOM but the screen
 * wake lock.
 */

import type { IClosedQuestion } from '@dudko.dev/agent-web'
import type { AgentController, AgentControllerSnapshot } from '../controller.js'
import type { ApprovalView, ChatMessage } from '../types.js'
import { createVoiceApprovals, type ReadApprovalReply } from './approvals.js'
import {
  voiceAutopilotStep,
  voiceNeedsPress,
  VOICE_UNDOABLE_TOOLS,
  type VoiceApprovalLimits,
} from './autopilot.js'
import { createChainedTransport, type VoiceInput } from './chained-transport.js'
import { DEFAULT_VOICE_CHAT_WORDS, type VoiceChatWords } from './chat-words.js'
import {
  bandFrames,
  createEchoGate,
  ECHO_GATE_DUCK_VOLUME,
  ECHO_GATE_FRAME_MS,
  ECHO_GATE_STRIKE_READINGS,
  ECHO_GATE_STRIKES,
  ECHO_GATE_VOICED_MS,
  type EchoGate,
  type EchoGateOptions,
  type EchoGateVerdict,
} from './echo-gate.js'
import { lagOf, type EndpointerOptions, type VoiceFrame } from './endpointer.js'
import { isSameWord, wordsOf } from './own-words.js'
import { isMadeOfVoicePhrases, isVoicePhrase } from './phrases.js'
import { resumeOffset } from './read-position.js'
import type { TranscribeAudio } from './recognizer.js'
import { approvalReplyQuestion } from './reply-question.js'
import { VOICE_FADE_OUT_MS } from './fade.js'
import { langOfChat, speakableText, type SpokenLang } from './speak.js'
import type { SpeechQueueOptions } from './speech-queue.js'
import type { VoiceTransportHandlers } from './transport.js'

/** The pause before what was said is sent. */
export const VOICE_TURNS_COUNTDOWN_MS = 2000
/** A dictated message has pauses of its own: the phrase ends a little later than in a talk. */
const TURN_ENDPOINTER: EndpointerOptions = { silenceMs: 900, minSilenceMs: 600 }
const ECHO_GUARD_MS = 250
/** With `bargeIn: 'off'`: the wait after a reading before the microphone is opened again. */
export const VOICE_TURNS_ECHO_TAIL_MS = 600
/**
 * With `bargeIn: 'auto'`, after the person's voice stopped a reading, or where something they said
 * was not taken: it records again only after this much quiet, so that the rest of their sentence,
 * after a pause, is not taken by itself.
 */
export const VOICE_TURNS_AFRESH_MS = 2000
/**
 * With `bargeIn: 'auto'`: this long after a reading, a sound with no voice in it holds the
 * recording off no longer. A voice does: what somebody is saying then is not taken, they are asked
 * to say it again, and it records from their next pause - one of `VOICE_TURNS_AFRESH_MS`, and after
 * twice this long one that ends a phrase.
 */
export const VOICE_TURNS_SETTLE_MOST_MS = 10_000
/** With `bargeIn: 'auto'`: this much of what they said was not taken, and they are asked again. */
const SPOKE_MS = 200
/** Until it is that long, a sound adds up only with what follows it this closely: knocks or a
 * ticking clock, one now and then, are not something said. */
const SPOKE_GAP_MS = 500

/** What was heard of the person's voice: how long, how long of it with a tone, and when last. */
interface Spoken {
  spoke: number
  tone: number
  at: number
}

const unheard = (): Spoken => ({ spoke: 0, tone: 0, at: -Infinity })

/** One frame more of it. Once it is something said, it is kept over longer pauses. */
const heardOf = (said: Spoken, frame: VoiceFrame, at: number) => {
  if (at - said.at > (said.spoke < SPOKE_MS ? SPOKE_GAP_MS : VOICE_TURNS_AFRESH_MS))
    said.spoke = said.tone = 0
  said.spoke += frame.ms
  // (A detector that does not tell of a tone: any sound may be a voice.)
  if (frame.voiced !== false) said.tone += frame.ms
  said.at = at
}

const DECIDE_TIMEOUT_MS = 4000

export type VoiceTurnsStatus =
  | 'off'
  | 'opening'
  /** The microphone is open and it is the person's turn. */
  | 'listening'
  /** What was said is about to be sent. */
  | 'countdown'
  /** The agent's turn: the microphone is closed. */
  | 'working'
  /** A request for approval: the microphone is open for a yes or a no. */
  | 'asking'
  /** The answer is read aloud (`bargeIn`: what stops it). */
  | 'reading'
  /** The person writes in the message box: the microphone is closed until they send or go on. */
  | 'paused'

/**
 * What the person's voice does to a reading: nothing (`'off'`), a voice that is more than the
 * reading's own echo stops it, and no more (`'auto'`), recognised words stop it (`'confirmed'`),
 * any speech stops it (`'instant'`).
 */
export type VoiceTurnsBargeIn = 'off' | 'auto' | 'confirmed' | 'instant'

/** `bargeIn: 'auto'`: the echo gate's thresholds, and what the mode does with its verdicts. */
export interface VoiceTurnsEchoGateOptions extends EchoGateOptions {
  /** `ECHO_GATE_STRIKES`, 2. */
  strikes?: number
  /** `ECHO_GATE_DUCK_VOLUME`, 0.25; 1: a reading is not turned down. */
  duckVolume?: number
  /**
   * The samples of a reading's audio, mono: the gate's reference. Default: Web Audio's
   * `decodeAudioData`. Undefined or a rejection: they cannot be had, and `'auto'` is `'off'`.
   */
  decodeReference?: (
    audio: Blob,
  ) => Promise<{ samples: ArrayLike<number>; sampleRate: number } | undefined>
  /**
   * Calls `changed` when the sound may go out or come in by another way; returns how to stop.
   * The gate then lets go of what it learned of the echo. Default: the browser's `devicechange`
   * of `navigator.mediaDevices`, where it has one.
   */
  onDeviceChange?: (changed: () => void) => () => void
}

export type VoiceTurnsCloseReason = 'stopped' | 'silence' | 'time' | 'left' | 'error'

/** What an utterance said over or after a reading is for. */
export type VoiceTurnIntent = 'finish' | 'stop' | 'message'

export interface VoiceTurnsSnapshot {
  readonly status: VoiceTurnsStatus
  /** The person's words so far that are not sent yet. */
  readonly words: string
  /** Somebody is speaking. */
  readonly hearing: boolean
  /** With `countdown`: how long it runs, and the whole seconds left. */
  readonly countdown?: { readonly ms: number; readonly secondsLeft: number }
  /** With `reading`: the answer, the offset it was begun at, and whether a phrase asked for it. */
  readonly reading?: {
    readonly messageId: string
    readonly from: number
    readonly byVoice: boolean
  }
  /** The person's voice can stop a reading (`bargeIn`); absent: only `stopReading` does. */
  readonly bargeIn?: 'auto' | 'confirmed' | 'instant'
  /**
   * `bargeIn: 'auto'` gave up for this session, and the microphone is closed over readings:
   * `echoGate.strikes` times it turned one down for what proved to be the reading itself.
   */
  readonly bargeInFallback?: true
  /**
   * With `bargeIn: 'auto'`, just after a reading: nothing said is taken yet - the reading's echo is
   * waited out, and a moment of quiet.
   */
  readonly settling?: true
  /**
   * `bargeIn: 'auto'` cannot work here, and is `'off'`: the audio cannot be turned down
   * (`'volume'`: iOS), or there are no samples of it or of the microphone to compare
   * (`'reference'`).
   */
  readonly bargeInUnavailable?: 'volume' | 'reference' | 'speaker'
  /** The last answer's reading stopped before its end (`ChatMessage.heardUpTo`). */
  readonly unfinished?: boolean
  /** The agent waits for the person, and only a card can answer. */
  readonly waiting?: 'card' | 'question'
  /** With `asking`: the request the voice may answer. */
  readonly approvalId?: string
  readonly autopilot: boolean
  /** Seconds since it was switched on. */
  readonly seconds: number
  /**
   * What did not work last; gone at the next words. `'transcribe'`: what was said could not be
   * made out - or, with `bargeIn: 'auto'`, was not taken, having begun before it listened.
   */
  readonly problem?: 'transcribe' | 'speech'
  /** Why it was switched off. */
  readonly closed?: { readonly reason: VoiceTurnsCloseReason; readonly error?: unknown }
}

/** What of the chat's controller the mode drives. */
export type VoiceTurnsChat = Pick<
  AgentController,
  'getSnapshot' | 'subscribe' | 'run' | 'approve' | 'deny' | 'decide' | 'askAboutWrites'
> &
  Partial<Pick<AgentController, 'markHeard' | 'disposed'>>

export interface VoiceTurnsOptions
  extends
    Pick<
      SpeechQueueOptions,
      'synthesize' | 'speak' | 'createAudio' | 'objectUrl' | 'bargeInMs' | 'fadeOutMs'
    >,
    VoiceApprovalLimits {
  chat: VoiceTurnsChat
  /** The microphone (`createBrowserVoiceDetector` and its `record`); `partials` for live words. */
  input: VoiceInput
  transcribe: TranscribeAudio
  /** The person's language (BCP-47); a function is asked at each use (a chat's may change). */
  lang?: SpokenLang
  endpointer?: EndpointerOptions
  openingGuardMs?: number
  /**
   * What the person's voice does to a reading. `'off'` (default): nothing - the microphone is
   * closed while an answer is read, as while the agent works, and `stopReading` ends it. `'auto'`:
   * the detector goes on and what is played is the reference (`createEchoGate`): a voice that is
   * more than its echo turns the reading down and, where the microphone does not follow it down,
   * STOPS it - and no more. Nothing said while a reading sounds, or before its echo is gone, is
   * ever written down or sent: the person says their request once it listens
   * (`VOICE_TURNS_AFRESH_MS`). It needs the
   * reading's samples, the microphone's speech bands and a volume that can be set: with `speak`
   * (the browser's or the platform's own voices), audio that cannot be decoded, a detector without
   * `VoiceFrame.bands`, or on iOS, `'auto'` behaves exactly like `'off'`. `'confirmed'`, for
   * headphones: the microphone stays open, sound alone stops nothing, recognised words stop the
   * reading, and words of the sentences being read are taken for its echo and dropped.
   * `'instant'`: speech of `bargeInMs` stops it at once, whatever it says.
   */
  bargeIn?: VoiceTurnsBargeIn
  /** With `bargeIn: 'auto'`: the echo gate's options. */
  echoGate?: VoiceTurnsEchoGateOptions
  /**
   * The host's word that the person cannot be heard over a reading here: its microphone is
   * silenced then, or hears the loudspeaker with nothing to take it out. Asked as each reading
   * begins: where it says so, that reading is as with `'off'`, and the snapshot has
   * `bargeInUnavailable: 'speaker'`. A host that finds it out while a reading goes on says so by
   * `reviewBargeIn()`.
   */
  bargeInBlocked?: () => boolean
  /**
   * How long after a reading its tail (the loudspeaker's, the room's) may still be heard (default
   * `VOICE_TURNS_ECHO_TAIL_MS`, 600). With `bargeIn: 'off'` the microphone opens after it; with
   * `'confirmed'` what begins within it is judged as heard over the reading. `'auto'`, where it
   * can work, goes by the gate instead: it records again at a quiet moment once the echo can no
   * longer come.
   */
  echoTailMs?: number
  /** The wait before a phrase is sent (default 2000). */
  countdownMs?: number
  /** The calls the agent asks about run without a question, as in a conversation (default false). */
  autopilot?: boolean
  /** `'card'`: a request for approval takes a press, never a spoken yes (default `'voice'`). */
  approvals?: 'voice' | 'card'
  /** `stopPhrases`, `allowPhrases`, `denyPhrases`, `describe`, `mayI`: in the person's language. */
  words?: Partial<VoiceChatWords>
  /** Switched off after this long with nothing said while it listens (default: never). */
  silenceTimeoutMs?: number
  /** Switched off after this long in all (default: never). */
  maxDurationMs?: number
  /**
   * Send the words another way (default: `chat.run(words, { byVoice: true })`): the message box's,
   * with what is attached to it. `false`, now or later, when they did not go - the mode then waits
   * for the person.
   */
  send?: (words: string) => void | boolean | Promise<boolean>
  /** Keeps the screen on while the mode is (default: `navigator.wakeLock`); tests. */
  wakeLock?: () => Promise<{ release: () => Promise<void> } | undefined>
  /** A monotonic clock in ms and its timers (tests). */
  now?: () => number
  setTimer?: (run: () => void, ms: number) => () => void
}

export interface VoiceTurns {
  getSnapshot(): VoiceTurnsSnapshot
  subscribe(listener: () => void): () => void
  /** How loud the microphone is, 0 to 1, frame by frame. */
  subscribeLevel(listener: (level: number) => void): () => void
  /** Switch on: call it inside the person's tap. Rejects when it cannot listen. */
  start(): Promise<void>
  /** Switch off; gives back the words not sent. */
  stop(): string
  /** The countdown: drop what was said. */
  cancel(): void
  /** The countdown: send at once. */
  sendNow(): void
  /** The person taps the message box; gives back the words not sent, to put there. */
  pause(): string
  /** They sent what they wrote, or go on. */
  resume(): void
  /** Stop the reading; where it stopped is kept. The microphone then listens. */
  stopReading(): void
  /** From here on the calls the agent asks about wait for the person. */
  autopilotOff(): void
  /**
   * Ask `bargeInBlocked` again while a reading goes on: the host has found that nobody can be heard
   * over it after all. The snapshot says so at once, and what began over the reading is not taken.
   * The microphone is the host's to silence.
   */
  reviewBargeIn(): void
  /** Read an answer aloud, from its start. */
  read(messageId: string): void
  /** Read on from where the reading stopped (`ChatMessage.heardUpTo`). */
  finishReading(messageId?: string): void
  /** Stop, and take nothing more. */
  dispose(): void
}

/** Whether an utterance after or over a reading asks for the rest of it, only to stop, or more. */
export const turnIntentQuestion = (words: string): IClosedQuestion => ({
  question:
    'An assistant was reading its last answer aloud to the person, and was interrupted or stopped before its end. The person now said the words below. What do they want?',
  options: [
    { id: 'finish', description: 'To hear the rest of that answer: go on, finish reading it.' },
    { id: 'stop', description: 'Only that the reading stops: quiet, enough, wait. Nothing else.' },
    {
      id: 'message',
      description:
        'Anything else: a question, a request or a remark for the assistant, also about that answer.',
    },
  ],
  context: `The words (JSON): ${JSON.stringify(words)}`,
})

/**
 * Whether what was heard over a reading is that reading, come back through the microphone: four
 * words or more, nearly all of them found close together and in order in what was being read.
 */
export const isOwnReading = (said: string, read: string): boolean => {
  const heard = wordsOf(said)
  if (heard.length < 4) return false
  const text = wordsOf(read)
  const span = Math.ceil(heard.length * 1.25)
  for (let start = 0; start < text.length; start++) {
    const end = Math.min(text.length, start + span)
    let at = start
    let found = 0
    for (const { word } of heard) {
      let k = at
      while (k < end && !isSameWord(text[k]!.word, word)) k++
      if (k === end) continue
      found++
      at = k + 1
    }
    if (found >= heard.length * 0.8) return true
  }
  return false
}

/** The same word as an echo may give it back: another form, or a short one with an ending. */
const isEchoWord = (a: string, b: string): boolean => {
  if (isSameWord(a, b)) return true
  if (/\p{N}/u.test(a + b)) return false
  const [short, long] = a.length < b.length ? [a, b] : [b, a]
  return short.length === 3 && long.startsWith(short) && long.length - short.length < 3
}

/**
 * The tolerant test of `bargeIn: 'confirmed'`, against the sentences being read: a recognizer gives
 * an echo back with other endings and with words of its own, so half of the words found there is
 * enough. It takes half of all the words and half of the telling ones: the little words any
 * sentence has are not enough by themselves, and one telling word does not claim a phrase.
 */
export const isReadingEcho = (said: string, read: string): boolean => {
  const heard = wordsOf(said)
  const text = wordsOf(read)
  const half = (words: typeof heard) => {
    const found = words.filter(({ word }) => text.some((t) => isEchoWord(t.word, word))).length
    return found > 0 && found * 2 >= words.length
  }
  return half(heard) && half(heard.filter((w) => w.telling))
}

interface Segment {
  text: string
  /** Being decided: nothing is sent before it is. */
  intent?: Promise<void>
}

/** Where the browser tells that the sound devices changed. */
const browserDeviceChange = (changed: () => void) => {
  const media = globalThis.navigator?.mediaDevices
  media?.addEventListener?.('devicechange', changed)
  return () => media?.removeEventListener?.('devicechange', changed)
}

const defaultWakeLock: NonNullable<VoiceTurnsOptions['wakeLock']> = async () => {
  const lock = (
    globalThis.navigator as {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> }
    }
  )?.wakeLock
  return lock?.request('screen')
}

/** The samples of a reading's audio, where Web Audio decodes it. */
const webAudioSamples = (): VoiceTurnsEchoGateOptions['decodeReference'] => {
  const { OfflineAudioContext: Context } = globalThis
  if (!Context) return undefined
  return async (audio) => {
    const buffer = await new Context(1, 1, 24000).decodeAudioData(await audio.arrayBuffer())
    return { samples: buffer.getChannelData(0), sampleRate: buffer.sampleRate }
  }
}

/** The reference in the bands `ms` into a reading, at the volume it is played. */
const referenceAt = (frames: readonly number[][], ms: number, volume: number) =>
  frames[Math.round(ms / ECHO_GATE_FRAME_MS) - 1]?.map((power) => power * volume * volume)

export const createVoiceTurns = (options: VoiceTurnsOptions): VoiceTurns => {
  const { chat } = options
  const words: VoiceChatWords = { ...DEFAULT_VOICE_CHAT_WORDS, ...options.words }
  const now = options.now ?? (() => performance.now())
  const timer =
    options.setTimer ??
    ((run: () => void, ms: number) => {
      const id = setTimeout(run, ms)
      return () => clearTimeout(id)
    })
  const countdownMs = options.countdownMs ?? VOICE_TURNS_COUNTDOWN_MS
  const bargeIn = options.bargeIn ?? 'off'
  const echoTailMs = options.echoTailMs ?? VOICE_TURNS_ECHO_TAIL_MS
  const listeners = new Set<() => void>()
  const meters = new Set<(level: number) => void>()

  let status: VoiceTurnsStatus = 'off'
  let segments: Segment[] = []
  let partial = ''
  const talking = new Set<string>()
  /** Utterances that began while an answer was read: what of it was being read. */
  const overReading = new Map<string, string>()
  // `bargeIn: 'auto'`: nothing of it without a voice whose samples can be had.
  const decode =
    bargeIn === 'auto' && options.synthesize
      ? (options.echoGate?.decodeReference ?? webAudioSamples())
      : undefined
  const duckVolume = options.echoGate?.duckVolume ?? ECHO_GATE_DUCK_VOLUME
  const strikeLimit = options.echoGate?.strikes ?? ECHO_GATE_STRIKES
  /** Each reading's audio in the speech bands. */
  const references = new WeakMap<Blob, number[][]>()
  let gate: EchoGate | undefined
  /** The detector tells the speech bands. */
  let banded = false
  /** The host says nobody can be heard over this reading (`bargeInBlocked`). */
  let blocked = false
  /** Utterances begun over a reading that the host then called unheard (`reviewBargeIn`). */
  const unheardOver = new Set<string>()
  /** A reading's samples could not be had. */
  let unreadable = false
  /** `'auto'` was given up for this session. */
  let fellBack = false
  /** The detector told no speech bands. */
  let unbanded = false
  let strikes = 0
  /** A strike was counted in the reading going on, and how many readings had none since. */
  let struck = false
  let clean = 0
  /** The reading is turned down, and the gate watches whether the microphone follows it. */
  let probing = false
  /** What the gate heard over a reading that is more than echo and room explain. */
  let spokenOver = unheard()
  /**
   * With `'auto'`, after a reading, while it does not record yet: when the reading `ended` and how
   * long after that what is heard may still be it (`echoed`), the `last` moment something like
   * speech was heard and the last one with the tone of a voice (`toned`), and what of the person's
   * voice is not taken.
   */
  let settle:
    | (Spoken & {
        ended: number
        echoed: number
        last: number
        toned: number
        stop: () => void
      })
    | undefined
  /** The microphone is closed, or not open again yet: what its detector gives is not the room. */
  let deaf = false
  /** Counts `mute` and `unmute`: an opening that was overtaken opens nothing. */
  let ears = 0
  let opened: Promise<unknown> = Promise.resolve()
  /** The microphone is closed and not asked for since: the next `unmute` opens it again. */
  let shut = false
  /** Counts `mute`. */
  let mutes = 0
  /** How long it last took to open again: what `'off'` waits after a reading's tail, besides. */
  let reopenMs: number | undefined
  let stopDevices: (() => void) | undefined
  let countdown: { secondsLeft: number; clear: () => void } | undefined
  /** The countdown ran out while an intent was still being decided. */
  let due = false
  let reading: { messageId: string; from: number; byVoice: boolean } | undefined
  let readingText = ''
  /** Resolves once the last reading's place is marked. */
  let marked: Promise<void> = Promise.resolve()
  /** When the last reading's sound ended. */
  let soundEnded = -Infinity
  /** The microphone waits out that sound's tail (`bargeIn: 'off'`). */
  let opening: (() => void) | undefined
  let waiting: VoiceTurnsSnapshot['waiting']
  let asked: string | undefined
  let autopilot = false
  let startedAt = 0
  let seconds = 0
  let problem: VoiceTurnsSnapshot['problem']
  let closed: VoiceTurnsSnapshot['closed']
  let disposed = false
  let snapshot: VoiceTurnsSnapshot = {
    status,
    words: '',
    hearing: false,
    autopilot: false,
    seconds: 0,
  }

  // What one switched-on period holds; a later one must not be touched by an earlier one.
  let session = 0
  let transport: ReturnType<typeof createChainedTransport> | undefined
  let approvals: ReturnType<typeof createVoiceApprovals> | undefined
  let decisions = new AbortController()
  let unsubscribe = () => {}
  let release = () => {}
  let lock: Promise<{ release: () => Promise<void> } | undefined> | undefined
  let chatId = ''
  let running = false
  const handled = new Set<string>()
  const earlier = new Set<string>()
  /** Answers that are not to be read again by themselves. */
  const seen = new Set<string>()
  let silence: (() => void) | undefined
  let ending: (() => void) | undefined
  let ticking: (() => void) | undefined

  const on = () => status !== 'off'
  /**
   * `'auto'` can work here: there are samples of the reading and of the microphone to compare, and
   * it can be turned down to tell its echo from a voice.
   */
  const gated = () =>
    bargeIn === 'auto' &&
    !blocked &&
    !fellBack &&
    !!decode &&
    banded &&
    !unreadable &&
    !!transport?.duckable
  /** What the person's voice does to a reading now. */
  const mode = (): VoiceTurnsBargeIn => {
    if (blocked) return 'off'
    if (bargeIn !== 'auto') return bargeIn
    return gated() ? 'auto' : 'off'
  }
  /** Why the person's voice is not to stop a reading here, though that was asked for. */
  const unavailable = () =>
    bargeIn === 'off'
      ? undefined
      : blocked
        ? ('speaker' as const)
        : bargeIn !== 'auto'
          ? undefined
          : !decode || unreadable || unbanded
            ? ('reference' as const)
            : transport?.duckable === false
              ? ('volume' as const)
              : undefined
  const wordsNow = () =>
    [...segments.map((s) => s.text), partial].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()

  const publish = () => {
    const unfinished = status !== 'off' && lastAnswer()?.heardUpTo !== undefined
    const next: VoiceTurnsSnapshot = {
      status,
      words: wordsNow(),
      hearing: talking.size > 0,
      autopilot,
      seconds,
      ...(status !== 'off' && mode() !== 'off'
        ? { bargeIn: mode() as 'auto' | 'confirmed' | 'instant' }
        : {}),
      ...(status !== 'off' && fellBack ? { bargeInFallback: true as const } : {}),
      ...(status !== 'off' && unavailable() ? { bargeInUnavailable: unavailable()! } : {}),
      ...(status === 'listening' && settle ? { settling: true as const } : {}),
      ...(countdown ? { countdown: { ms: countdownMs, secondsLeft: countdown.secondsLeft } } : {}),
      ...(reading ? { reading } : {}),
      ...(unfinished ? { unfinished } : {}),
      ...(waiting ? { waiting } : {}),
      ...(asked ? { approvalId: asked } : {}),
      ...(problem ? { problem } : {}),
      ...(closed ? { closed } : {}),
    }
    if (JSON.stringify(next) === JSON.stringify(snapshot)) return
    snapshot = next
    for (const listener of [...listeners]) listener()
  }

  const to = (next: VoiceTurnsStatus) => {
    status = next
    watchSilence()
    publish()
  }

  const watchSilence = () => {
    silence?.()
    silence = undefined
    const ms = options.silenceTimeoutMs
    if (!ms || status !== 'listening' || talking.size || segments.length) return
    silence = timer(() => end('silence'), ms)
  }

  const tick = () => {
    ticking?.()
    ticking = timer(() => {
      seconds = Math.floor((now() - startedAt) / 1000)
      publish()
      tick()
    }, 1000)
  }

  // ── the microphone ──

  const stopOpening = () => {
    opening?.()
    opening = undefined
  }
  const mute = () => {
    stopOpening()
    deaf = true
    ears++
    shut = true
    mutes++
    // (An opening asked for before this opens nothing, and is not waited for.)
    opened = Promise.resolve()
    void transport?.mute(true)
    for (const meter of meters) meter(0)
    // What had not ended is dropped.
    talking.clear()
    // (`overReading` stays: a recognition still going is judged when it comes.)
    partial = ''
  }
  /** Nothing said is taken from here on; the detector goes on, for the gate. */
  const standBy = () => {
    transport?.standBy(true)
    talking.clear()
    partial = ''
  }
  const unmute = async () => {
    stopOpening()
    // With nothing heard over a reading, its tail is not heard either: the microphone waits. Where
    // the gate says when the echo is gone, the microphone opens for it at once, and stands by.
    // (`'auto'` given up waits as `'off'` does.)
    const wait = mode() === 'off' ? soundEnded + echoTailMs - now() : 0
    if (wait > 0) {
      opening = timer(() => {
        opening = undefined
        void unmute()
      }, wait)
      return
    }
    const mine = session
    const turn = ++ears
    const reopens = shut
    const since = mutes
    const from = now()
    shut = false
    try {
      const asked = transport?.mute(false)
      // One asked for while another opens it: what the microphone gives is the room once both have.
      const all = (opened = Promise.all([opened, asked]))
      // Open, and not closed since. (Whoever asked goes on with its own answer: a microphone that
      // never answers an earlier one holds up no reading.)
      void all.then(
        () => void (turn === ears && (deaf = false)),
        () => {},
      )
      await asked
      if (reopens && since === mutes && mine === session) reopenMs = now() - from
    } catch (err) {
      opened = Promise.resolve()
      if (mine === session) end('error', err)
    }
  }

  // ── what is sent ──

  const stopCountdown = () => {
    countdown?.clear()
    countdown = undefined
    due = false
  }

  const startCountdown = () => {
    stopCountdown()
    if (!segments.length || talking.size) return to('listening')
    let clear = () => {}
    const second = (left: number) => {
      countdown = { secondsLeft: left, clear: () => clear() }
      clear = timer(
        () => {
          if (left > 1) {
            second(left - 1)
            publish()
          } else sendNow()
        },
        left > 1 ? 1000 : countdownMs - (Math.ceil(countdownMs / 1000) - 1) * 1000,
      )
    }
    second(Math.max(1, Math.ceil(countdownMs / 1000)))
    to('countdown')
  }

  const sendNow = () => {
    if (!on() || status === 'working' || status === 'asking' || status === 'paused') return
    if (segments.some((s) => s.intent)) {
      due = true
      return
    }
    const text = segments
      .map((s) => s.text)
      .join(' ')
      .trim()
    stopCountdown()
    segments = []
    if (!text) return to('listening')
    mute()
    reading = undefined
    to('working')
    const mine = session
    // Refused: the chat says why and has the words; the person has to act.
    const refused = () => {
      if (mine === session && status === 'working' && !chat.getSnapshot().isRunning && !running)
        to('paused')
    }
    if (!options.send) {
      void chat.run(text, { byVoice: true }).catch(() => {})
      return refused()
    }
    const sent = options.send(text)
    if (sent === false) refused()
    else if (typeof sent === 'object') void sent.then((went) => went || refused(), refused)
  }

  // ── reading aloud ──

  const messageOf = (id: string): ChatMessage | undefined =>
    chat.getSnapshot().messages.find((m) => m.id === id)

  const lastAnswer = (): ChatMessage | undefined => {
    const { messages } = chat.getSnapshot()
    for (let i = messages.length - 1; i >= 0; i--)
      if (messages[i]!.role === 'assistant') return messages[i]
    return undefined
  }

  const clearSettle = () => {
    settle?.stop()
    settle = undefined
  }

  /** What they said and was not recorded is not taken: they are asked to say it again. Nothing is
   * asked where no voice of theirs was heard. */
  const askAgain = ({ spoke, tone }: Spoken) => {
    const listens = status === 'listening' || status === 'countdown' || status === 'asking'
    if (listens && spoke >= SPOKE_MS && tone >= ECHO_GATE_VOICED_MS) problem = 'transcribe'
  }

  const recordAgain = () => {
    const said = settle!
    clearSettle()
    transport?.standBy(false)
    askAgain(said)
    publish()
  }

  /** The quiet it waits for, at `at`, before it records again after a reading. */
  const quietFor = (s: NonNullable<typeof settle>, at: number) =>
    Math.max(
      options.endpointer?.silenceMs ?? TURN_ENDPOINTER.silenceMs!,
      // Something of theirs was not taken: the long quiet, until it has been waited for too long.
      s.spoke >= SPOKE_MS && at < s.ended + 2 * VOICE_TURNS_SETTLE_MOST_MS
        ? VOICE_TURNS_AFRESH_MS
        : 0,
    )

  /**
   * `VOICE_TURNS_SETTLE_MOST_MS` after a reading: it records all the same, but never from the
   * middle of what somebody is saying. That is not taken, and it records from their next pause.
   */
  const settledLong = () => {
    const s = settle!
    if (now() - s.toned >= quietFor(s, now())) return recordAgain()
    askAgain(s)
    publish()
  }

  /** A reading's sound is over, or dies away for `fadeMs`: what follows is its echo first. */
  const readingOver = (fadeMs: number) => {
    probing = false
    clearSettle()
    if (!gated()) return transport?.standBy(false)
    // Heard over the reading just before it ended (their voice that stopped it, or over the end of
    // one that ran out): where what they say began is not recorded.
    const mine = {
      ...(now() - spokenOver.at < VOICE_TURNS_AFRESH_MS ? spokenOver : unheard()),
      ended: now() + fadeMs,
      // By what this reading showed of its echo: a microphone closed after it forgets that.
      echoed: gate!.echoedMs,
      last: spokenOver.at,
      toned: -Infinity,
      stop: timer(settledLong, fadeMs + VOICE_TURNS_SETTLE_MOST_MS),
    }
    settle = mine
  }

  /** `fade`: the person's words or voice stop it, so it dies away (`fadeOutMs`). */
  const stopSound = (fade = false) => {
    if (!reading) return
    reading = undefined
    soundEnded = now()
    transport?.interrupt({ fade })
    readingOver(fade ? (options.fadeOutMs ?? VOICE_FADE_OUT_MS) : 0)
  }

  const read = async (messageId: string, from: number, byVoice: boolean) => {
    const message = messageOf(messageId)
    const text = message?.content.slice(from) ?? ''
    // Nothing to say: a reading that goes on is left as it is, and its microphone with it.
    if (!transport || !message || !speakableText(text).trim()) return reading ? undefined : listen()
    stopSound()
    stopCountdown()
    const mine = { messageId, from, byVoice }
    const over = transport
    const id = chat.getSnapshot().sessionId
    reading = mine
    readingText = speakableText(text)
    seen.add(messageId)
    // Another reading: that nothing of it comes back is to be shown anew, and a strike of long
    // ago is forgotten.
    gate?.newReading()
    clearSettle()
    probing = false
    spokenOver = unheard()
    if (strikes) {
      clean = struck ? 0 : clean + 1
      if (clean >= ECHO_GATE_STRIKE_READINGS) strikes = clean = 0
    }
    struck = false
    blocked = options.bargeInBlocked?.() ?? false
    const closedOver = mode() === 'off'
    // `'auto'`: nothing said while it sounds is ever taken, whether the microphone is open or not.
    if (gated()) standBy()
    else transport.standBy(false)
    // `'auto'` records after it no sooner than `'off'` would, which closes the microphone here and
    // opens it after: how long that takes is to be known, so the first time it does the same.
    if (closedOver || (gated() && reopenMs === undefined)) mute()
    to('reading')
    if (!closedOver) {
      await unmute()
      if (reading !== mine) return
    }
    chat.markHeard?.(messageId, undefined)
    const written = message.lang ? { lang: message.lang } : undefined
    marked = over.say(text, written).then((result) => {
      // Where it stopped is kept, whatever stopped it.
      if (!result.completed)
        chat.markHeard?.(messageId, resumeOffset(message.content, from + result.spoken.length), id)
    })
    await marked
    if (reading !== mine) return
    reading = undefined
    soundEnded = now()
    readingOver(0)
    listen()
  }

  /** The person's turn. */
  const listen = () => {
    if (!on() || status === 'paused') return
    if (running) return work()
    waiting = undefined
    asked = undefined
    void unmute()
    if (segments.length) startCountdown()
    else to('listening')
  }

  // ── the reading as the reference (`bargeIn: 'auto'`) ──

  /** `'auto'` is `'off'` from now on: the microphone is closed over a reading that goes on. */
  const closeOverReading = () => {
    if (status === 'reading') {
      probing = false
      transport?.duck(1)
      mute()
    }
    publish()
  }

  /** A reading was turned down for what the gate then found to be the reading itself. */
  const strike = () => {
    struck = true
    if (fellBack || ++strikes < strikeLimit) return
    fellBack = true
    closeOverReading()
  }

  /**
   * Over a reading, all the gate may do is stop it: where it takes what is heard for the person the
   * reading is turned down, and stopped where the microphone does not follow it down.
   */
  const watch = (verdict: EchoGateVerdict) => {
    if (!probing) {
      if (verdict !== 'voice') return
      probing = true
      gate!.probe(options.fadeOutMs ?? VOICE_FADE_OUT_MS)
      transport?.duck(duckVolume)
      return
    }
    const told = gate!.probed
    if (!told && gate!.probing) return
    probing = false
    // Each verdict is acted on once. One that could not tell leaves it to what is heard now.
    if (told === 'person' || (!told && verdict === 'voice')) {
      stopSound(true)
      return listen()
    }
    transport?.duck(1)
    // The microphone followed: it was the reading.
    if (told === 'echo') strike()
  }

  /**
   * After a reading: the microphone records again at a quiet moment once its echo can no longer
   * come, and no sooner than `'off'` would: `echoTailMs`, and what the microphone takes to open.
   * Anything like speech before that starts the quiet anew, whether it is the echo or not: what
   * began then is not taken. Where something they said was not taken, or their voice stopped the
   * reading, the quiet is longer and they are asked to say it again: a sentence with a pause in it
   * is not taken from the pause on. After `VOICE_TURNS_SETTLE_MOST_MS` only a voice holds it off
   * (`settledLong`).
   */
  const settling = (frame: VoiceFrame, at: number, verdict: EchoGateVerdict | undefined) => {
    const s = settle!
    const long = at >= s.ended + VOICE_TURNS_SETTLE_MOST_MS
    if (frame.speech) {
      s.last = at
      if (frame.voiced !== false) s.toned = at
      // What the reading's echo cannot be was said by them, and is not taken.
      if (verdict === 'voice' || gate!.louder || at >= s.ended + s.echoed) heardOf(s, frame, at)
      if (!long) return
    }
    if (at < s.ended + Math.max(echoTailMs + (reopenMs ?? 0), gate!.tailMs)) return
    if (at - (long ? s.toned : s.last) >= quietFor(s, at)) recordAgain()
  }

  /** A reading's audio as the gate takes it: had before it sounds, or `'auto'` is given up. */
  const keepReference = async (audio: Blob) => {
    const mine = session
    try {
      const sound = await decode!(audio)
      if (!sound) throw new Error('No samples')
      references.set(audio, bandFrames(sound.samples, sound.sampleRate))
    } catch {
      if (mine !== session || unreadable) return
      unreadable = true
      closeOverReading()
    }
  }

  const synthesize: VoiceTurnsOptions['synthesize'] =
    decode && options.synthesize
      ? async (text, context) => {
          const audio = await options.synthesize!(text, context)
          if (!unreadable && !fellBack) await keepReference(audio)
          return audio
        }
      : options.synthesize

  /** A frame of the microphone through the echo gate. */
  const judge = (frame: VoiceFrame): VoiceFrame => {
    if (!gate || deaf) return frame
    const lag = lagOf(frame)
    const at = now() - lag
    let verdict: EchoGateVerdict | undefined
    if (frame.bands) {
      const sounding = transport?.sounding
      const played = sounding && references.get(sounding.audio)
      verdict = gate.push({
        ms: frame.ms,
        at,
        mic: frame.bands,
        ref:
          played && sounding.ms !== undefined
            ? referenceAt(played, sounding.ms - lag, sounding.volume)
            : undefined,
        // A player that has stopped telling where it is: what it plays cannot be told.
        ...(sounding && sounding.ms === undefined ? { unknown: true } : {}),
        voiced: frame.voiced,
      })
      if (!banded) {
        banded = true
        publish()
      }
    } else if (!unbanded && !banded) {
      unbanded = true
      publish()
    }
    if (verdict && reading && mode() === 'auto') {
      if (verdict === 'voice' || gate.louder) heardOf(spokenOver, frame, at)
      watch(verdict)
    }
    if (settle) settling(frame, at, verdict)
    return frame
  }

  // ── the agent's turn ──

  const work = () => {
    if (status !== 'working' && status !== 'asking') {
      stopSound()
      stopCountdown()
      mute()
      to('working')
    }
    approvalsStep(chat.getSnapshot())
  }

  const byVoiceAllowed = (request: ApprovalView) =>
    options.approvals !== 'card' &&
    !request.skill &&
    !request.app &&
    !request.change &&
    !voiceNeedsPress(options, request)

  const approvalsStep = (s: AgentControllerSnapshot) => {
    if (!on() || status === 'paused') return
    const pending = s.pendingApprovals
    if (asked && !pending.some((a) => a.id === asked)) {
      const gone = asked
      asked = undefined
      approvals?.cancel(gone)
    }
    // Another card came while one is asked about: a yes would no longer say which, so the asking ends.
    if (asked && pending.some((a) => a.id !== asked && !handled.has(a.id))) {
      const gone = asked
      asked = undefined
      handled.delete(gone)
      approvals?.cancel(gone)
    }
    for (const request of pending) {
      if (handled.has(request.id)) continue
      const step = voiceAutopilotStep(request, {
        autopilot,
        mode: s.approvalMode,
        needsPress: voiceNeedsPress(options, request),
        undoable: VOICE_UNDOABLE_TOOLS.includes(request.name),
        earlier: earlier.has(request.id),
      })
      if (step !== 'run') continue
      handled.add(request.id)
      const mine = session
      // Not from inside the chat's own notification.
      queueMicrotask(() => {
        if (mine !== session) return
        if (chat.getSnapshot().pendingApprovals.some((a) => a.id === request.id))
          chat.approve(request.id)
      })
    }
    // A spoken yes answers the one card on the screen. With several the person cannot say which,
    // so each waits for its buttons.
    const open = pending.filter((a) => !handled.has(a.id))
    const next = open.length === 1 && byVoiceAllowed(open[0]!) ? open[0] : undefined
    if (!asked && next) void ask(next)
    waiting = s.pendingQuestions.length
      ? 'question'
      : !asked && pending.some((a) => !handled.has(a.id) || !byVoiceAllowed(a))
        ? 'card'
        : undefined
    if (asked) to('asking')
    else if (status === 'asking') {
      mute()
      to('working')
    } else publish()
  }

  const ask = async (request: ApprovalView) => {
    const mine = session
    asked = request.id
    handled.add(request.id)
    to('asking')
    await unmute()
    if (mine !== session || asked !== request.id || !approvals) return
    const result = await approvals.request({
      id: request.id,
      // Never said aloud: the card shows it, the mode only listens for the answer.
      question: words.mayI(words.describe(request)),
    })
    if (mine !== session) return
    if (result.reason === 'spoken') {
      if (result.decision === 'allow') chat.approve(request.id)
      else chat.deny(request.id, 'denied by voice')
    }
  }

  const readReply: ReadApprovalReply = async ({ question, reply }, { signal }) => {
    const verdict = await chat.decide(approvalReplyQuestion({ question, reply }), { signal })
    if (verdict === 'allow' || verdict === 'deny' || verdict === 'none') return verdict
    if (verdict !== undefined) return 'unclear'
    // No model to ask: a plain yes, a plain no or a stop, and nothing else.
    if (isMadeOfVoicePhrases(reply, words.allowPhrases)) return 'allow'
    return isMadeOfVoicePhrases(reply, [...words.denyPhrases, ...words.stopPhrases])
      ? 'deny'
      : 'unclear'
  }

  // ── what was heard ──

  /** `interrupting`: these words stop the reading going on (`'confirmed'`, `'auto'`). */
  const heard = (text: string, interrupting: boolean) => {
    // The answer whose reading these words stop, or the last one where its reading stopped.
    const answer = lastAnswer()
    const unfinished = interrupting
      ? reading?.messageId
      : answer?.heardUpTo !== undefined
        ? answer.id
        : undefined
    if (isVoicePhrase(text, words.stopPhrases)) {
      stopSound(true)
      stopCountdown()
      segments = []
      return listen()
    }
    const segment: Segment = { text }
    segments.push(segment)
    if (unfinished !== undefined) {
      const mine = session
      segment.intent = chat
        .decide(turnIntentQuestion(text), {
          signal: decisions.signal,
          timeoutMs: DECIDE_TIMEOUT_MS,
        })
        .catch(() => undefined)
        .then(async (intent) => {
          // The place of the reading these words stopped.
          await marked
          delete segment.intent
          if (mine !== session || !segments.includes(segment)) return
          if (intent === 'finish' || intent === 'stop') {
            segments.splice(segments.indexOf(segment), 1)
            if (!segments.length) {
              stopCountdown()
              if (intent === 'finish') return finish(unfinished, true)
              return listen()
            }
          }
          if (due) sendNow()
          else publish()
        })
    }
    if (status === 'listening' || status === 'countdown' || status === 'reading') {
      // Said over the reading, or heard just before it was to sound: it does not sound over what
      // is to be sent. A reading stopped so leaves the microphone open: the countdown is held by
      // speaking.
      const stopped = reading !== undefined
      stopSound(true)
      startCountdown()
      if (stopped) void unmute()
    } else publish()
  }

  const finish = (messageId: string | undefined, byVoice: boolean) => {
    if (!on() || status === 'working' || status === 'asking') return
    const message = messageId ? messageOf(messageId) : lastAnswer()
    if (!message || message.heardUpTo === undefined) return
    if (status === 'paused') status = 'listening'
    void read(message.id, message.heardUpTo, byVoice)
  }

  /** Whether what was heard over a reading (`near`: its sentences then) is the reading. */
  const isOwn = (said: string, read: string, near: string | undefined): boolean => {
    if (bargeIn !== 'confirmed' || near === undefined) return isOwnReading(said, read)
    // "Stop" must stop: it is the reading's only where the very word is being read.
    if (isVoicePhrase(said, words.stopPhrases)) {
      const text = new Set(wordsOf(near).map((w) => w.word))
      return wordsOf(said).every((w) => text.has(w.word))
    }
    return isOwnReading(said, read) || isReadingEcho(said, near)
  }

  const handlers: VoiceTransportHandlers = {
    onUtteranceStart({ id, source, agoMs }) {
      talking.add(id)
      const tail = mode() === 'confirmed' && now() - agoMs < soundEnded + echoTailMs
      if (reading || tail) overReading.set(id, readingText)
      problem = undefined
      approvals?.utteranceStarted({ id, source, at: now() - agoMs })
      if (status === 'countdown') {
        stopCountdown()
        status = 'listening'
      }
      watchSilence()
      publish()
    },
    onUtteranceEnd() {},
    onPartialTranscript(_id, text) {
      partial = text
      publish()
    },
    onTranscript(id, raw, context) {
      talking.delete(id)
      partial = ''
      const over = overReading.get(id)
      overReading.delete(id)
      // Its own voice through the loudspeaker is nobody's message.
      const dropped = unheardOver.delete(id)
      const own = dropped || (over !== undefined && isOwn(raw, over, context?.over))
      const text = own ? '' : raw.trim()
      // A yes or a no belongs to the request; nothing said meanwhile becomes a message.
      if (status === 'asking') {
        approvals?.utteranceEnded(id, text, context?.incomplete)
        return publish()
      }
      approvals?.utteranceEnded(id, '')
      const interrupting = status === 'reading' && over !== undefined && mode() === 'confirmed'
      if (text && status !== 'paused') heard(text, interrupting)
      else if (status === 'listening' && segments.length) startCountdown()
      else {
        watchSilence()
        publish()
      }
    },
    onAgentSpeech(speaking) {
      approvals?.agentSpeaking(speaking)
    },
    // The reading ends by itself then: `say` returns what was said, and `read` takes the turn back.
    onBargeIn() {},
    onTurnStart() {},
    onTurnEnd() {},
    onFunctionCall() {},
    onFunctionCallCancelled() {},
    onReconnecting() {},
    onError(err, { fatal, utterance }) {
      if (fatal) return end('error', err)
      // A recognition that failed says nothing of a reading: it goes on.
      const speech = utterance === undefined && reading !== undefined
      problem = speech ? 'speech' : 'transcribe'
      if (speech) transport?.interrupt()
      publish()
    },
  }

  // ── the chat ──

  const onChat = () => {
    if (!on()) return
    const s = chat.getSnapshot()
    if (chat.disposed || s.sessionId !== chatId) return void end('left')
    const was = running
    running = s.isRunning
    // (Looked at again once the microphone is open.)
    if (status === 'opening' || status === 'paused') return
    if (running) return work()
    if (!was) return publish()
    // The agent's turn is over: its answer is read, unless it was stopped or failed.
    const answer = lastAnswer()
    const fresh = answer && !seen.has(answer.id)
    for (const message of s.messages) if (!message.pending) seen.add(message.id)
    waiting = undefined
    if (asked) {
      approvals?.cancel(asked)
      asked = undefined
    }
    status = 'listening'
    if (fresh && !answer.pending && !answer.error && !answer.stopped && answer.content.trim())
      void read(answer.id, 0, false)
    else listen()
  }

  // ── on and off ──

  const hold = () => {
    lock = (options.wakeLock ?? defaultWakeLock)().catch(() => undefined)
  }
  const letGo = () => {
    void lock?.then((l) => l?.release()).catch(() => {})
    lock = undefined
  }
  const onVisibility = () => {
    letGo()
    if (on() && globalThis.document?.visibilityState === 'visible') hold()
  }

  const end = (reason: VoiceTurnsCloseReason, error?: unknown): string => {
    if (!on()) return ''
    const left = wordsNow()
    session++
    status = 'off'
    closed = { reason, ...(error === undefined ? {} : { error }) }
    stopCountdown()
    stopOpening()
    silence?.()
    ending?.()
    ticking?.()
    segments = []
    partial = ''
    talking.clear()
    overReading.clear()
    clearSettle()
    stopDevices?.()
    stopDevices = undefined
    gate = undefined
    reading = undefined
    waiting = undefined
    asked = undefined
    autopilot = false
    decisions.abort()
    approvals?.close()
    approvals = undefined
    // Stops the reading first, which tells where it stopped.
    transport?.close()
    transport = undefined
    unsubscribe()
    release()
    letGo()
    globalThis.document?.removeEventListener('visibilitychange', onVisibility)
    publish()
    return left
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    subscribeLevel(listener) {
      meters.add(listener)
      return () => void meters.delete(listener)
    },
    reviewBargeIn() {
      if (!on() || blocked || !options.bargeInBlocked?.()) return
      blocked = true
      for (const id of overReading.keys()) unheardOver.add(id)
      closeOverReading()
    },
    async start() {
      if (disposed) throw new Error('The voice mode is disposed')
      if (on()) return
      const mine = ++session
      const s = chat.getSnapshot()
      chatId = s.sessionId
      running = s.isRunning
      segments = []
      closed = undefined
      problem = undefined
      seconds = 0
      soundEnded = -Infinity
      gate = decode ? createEchoGate(options.echoGate) : undefined
      stopDevices?.()
      stopDevices = gate
        ? (options.echoGate?.onDeviceChange ?? browserDeviceChange)(() => gate?.newRoute())
        : undefined
      deaf = false
      opened = Promise.resolve()
      shut = false
      reopenMs = undefined
      banded = unbanded = unreadable = fellBack = blocked = false
      unheardOver.clear()
      strikes = clean = 0
      struck = probing = false
      spokenOver = unheard()
      clearSettle()
      startedAt = now()
      decisions = new AbortController()
      handled.clear()
      earlier.clear()
      for (const a of s.pendingApprovals) earlier.add(a.id)
      seen.clear()
      for (const message of s.messages) if (!message.pending) seen.add(message.id)
      const writes = chat.askAboutWrites()
      release = writes ?? (() => {})
      autopilot = options.autopilot === true && !!writes
      approvals = createVoiceApprovals(
        {
          read: readReply,
          // The card waits as long as it likes; an unclear reply is no answer.
          timeoutMs: Infinity,
          maxAsks: Infinity,
          echoGuardMs: ECHO_GUARD_MS,
        },
        {
          ask: (_text, { onStart }) => {
            onStart()
            return Promise.resolve({ completed: true })
          },
          now,
          setTimer: (run, ms) => (Number.isFinite(ms) ? timer(run, ms) : () => {}),
        },
      )
      const input = options.input
      const detector = input.detector
      const mic = createChainedTransport({
        inputs: {
          ...input,
          detector: {
            start: (onFrame, onError) =>
              detector.start((frame) => {
                for (const meter of meters) meter(frame.level ?? 0)
                onFrame(judge(frame))
              }, onError),
            stop: () => detector.stop(),
            ...(detector.pause && detector.resume
              ? { pause: () => detector.pause!(), resume: () => detector.resume!() }
              : {}),
          },
        },
        transcribe: options.transcribe,
        respond: async function* () {},
        lang: langOfChat(options.lang, () => chat.getSnapshot().chatLanguage),
        endpointer: { ...TURN_ENDPOINTER, ...options.endpointer },
        openingGuardMs: options.openingGuardMs,
        bargeInMs: options.bargeInMs,
        ...(bargeIn === 'confirmed' || decode ? { stopOn: 'words' as const } : {}),
        fadeOutMs: options.fadeOutMs,
        ...(options.setTimer ? { setTimer: options.setTimer } : {}),
        synthesize,
        speak: options.speak,
        createAudio: options.createAudio,
        objectUrl: options.objectUrl,
        now,
      })
      transport = mic
      status = 'opening'
      publish()
      hold()
      globalThis.document?.addEventListener('visibilitychange', onVisibility)
      unsubscribe = chat.subscribe(onChat)
      if (options.maxDurationMs) ending = timer(() => end('time'), options.maxDurationMs)
      tick()
      try {
        // Inside the tap: nothing was awaited before this.
        await mic.open(handlers, { echoGuardMs: ECHO_GUARD_MS })
      } catch (err) {
        if (mine === session) end('error', err)
        throw err
      }
      if (mine !== session || status !== 'opening') return
      status = 'listening'
      if (running) work()
      else to('listening')
    },
    stop: () => end('stopped'),
    cancel() {
      if (status !== 'countdown') return
      stopCountdown()
      segments = []
      to('listening')
    },
    sendNow() {
      if (status === 'countdown' || status === 'listening') sendNow()
    },
    pause() {
      if (!on() || status === 'paused') return ''
      const left = wordsNow()
      stopCountdown()
      segments = []
      status = 'paused'
      stopSound()
      if (asked) {
        const gone = asked
        asked = undefined
        handled.delete(gone)
        approvals?.cancel(gone)
      }
      waiting = undefined
      mute()
      to('paused')
      return left
    },
    resume() {
      if (status !== 'paused') return
      running = chat.getSnapshot().isRunning
      status = 'listening'
      listen()
    },
    stopReading() {
      if (status !== 'reading') return
      stopSound()
      listen()
    },
    autopilotOff() {
      if (!autopilot) return
      autopilot = false
      publish()
    },
    read(messageId) {
      if (!on() || status === 'working' || status === 'asking' || status === 'opening') return
      if (status === 'paused') status = 'listening'
      segments = []
      void read(messageId, 0, false)
    },
    finishReading(messageId) {
      finish(messageId, false)
    },
    dispose() {
      end('stopped')
      disposed = true
      listeners.clear()
      meters.clear()
    },
  }
}
