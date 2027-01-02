/**
 * What a screen of a hands-free conversation is drawn from, and what follows from it: the state
 * shown, why it failed, the running time. Pure data and functions: no sound, no agent.
 */
import type { AgentLabels } from '../labels.js'
import { MicError, micProblemOf } from './record.js'
import type { VoiceSessionSnapshot } from './session.js'

/** A request for approval as a screen draws it: the session's, with the host's own words. */
export interface VoiceViewApproval {
  id: string
  /** The question as it was last asked. */
  question: string
  attempt: number
  strict: 'off' | 'code' | 'button-only'
  /** The question has been said: the answer is waited for. */
  waiting: boolean
  /** What is asked, in short ("Create the file?"); without it the card says so itself. */
  title?: string
  /** What it is about (a path and a size, an address); without it the question. */
  detail?: string
  /** What to say ("yes, create it" / "no"); without it the language's yes and no. */
  say?: { allow: string; deny: string }
  /**
   * It runs by itself after a wait (autopilot announcing it): `line` stands where what to say
   * does, and the card has one button, `stop`, which answers `deny`.
   */
  auto?: { line: string; stop: string }
  /** The background task that asks (`VoiceChatApproval.taskId`). */
  taskId?: string
  /** Its title, said on the card; `useVoiceChat` puts it there from its `tasks`. */
  task?: string
}

/**
 * Why a conversation could not go on: the permission refused, no microphone, one held by another
 * app, a page that cannot record, one lost in the middle, no connection, or something else.
 */
export type VoiceProblem =
  'not-allowed' | 'no-microphone' | 'busy' | 'unsupported' | 'lost' | 'network' | 'unknown'

/**
 * The state of a conversation as the views draw it: a `VoiceSessionSnapshot` (the same names and
 * values) and what its host knows besides.
 */
export interface VoiceViewState {
  readonly status: 'idle' | 'listening' | 'thinking' | 'speaking'
  /** Tasks run in the background while the conversation goes on. */
  readonly working: boolean
  readonly microphone: 'off' | 'opening' | 'on'
  readonly reconnecting: boolean
  /** Somebody is speaking right now. */
  readonly hearing: boolean
  readonly approval: VoiceViewApproval | undefined
  /** About to close by itself, and why. */
  readonly closing: 'stopped' | 'silence' | 'max-duration' | 'error' | undefined
  /** Why the last conversation failed. */
  readonly error: unknown
  readonly elapsedSeconds: number
  /** What is heard of the person: the words that are settled. */
  readonly heard: string
  /** The words still being recognised, after `heard`. */
  readonly heardInterim?: string
  /** What the agent says. */
  readonly said: string
  /** The microphone's level, 0 to 1. */
  readonly level: number
  /** Actions run without questions in this conversation. */
  readonly autopilot: boolean
  /** The person turned the microphone off for a while (a host that can mute). */
  readonly muted?: boolean
  /** `false`: the person's voice cannot stop what is said here (default: it can). */
  readonly voiceInterrupts?: boolean
  /** Why it failed, when the host knows better than `voiceProblemOf(error)`. */
  readonly problem?: VoiceProblem
  /** What the assistant is called, for the person to call it by. Without it the label. */
  readonly assistantName?: string
  /** Words it heard and judged not said to it, until they are sent or dropped. */
  readonly overheard?: { readonly id: string; readonly text: string } | undefined
}

/**
 * A session's snapshot and the host's part of the state, as one. The compiler holds the two shapes
 * to each other here.
 */
export const voiceViewStateOf = (
  snapshot: VoiceSessionSnapshot,
  host: Pick<
    VoiceViewState,
    | 'elapsedSeconds'
    | 'heard'
    | 'heardInterim'
    | 'said'
    | 'level'
    | 'autopilot'
    | 'muted'
    | 'voiceInterrupts'
    | 'problem'
    | 'assistantName'
    | 'overheard'
  >,
): VoiceViewState => ({ ...snapshot, ...host })

/** The one thing a view says the conversation is doing. */
export type VoicePhase =
  /** No conversation, and nothing to say about one. */
  | 'off'
  | 'opening'
  | 'listening'
  | 'thinking'
  | 'speaking'
  /** On the line while the agent works in the background. */
  | 'working'
  /** A question for approval was said: the answer is waited for. */
  | 'waiting'
  | 'reconnecting'
  | 'closing'
  | 'error'

export const voicePhaseOf = (state: VoiceViewState): VoicePhase => {
  if (state.microphone === 'off')
    return state.error !== undefined || state.problem ? 'error' : 'off'
  if (state.closing) return 'closing'
  if (state.microphone === 'opening') return 'opening'
  if (state.reconnecting) return 'reconnecting'
  if (state.status === 'speaking') return 'speaking'
  if (state.approval?.waiting && state.status !== 'thinking') return 'waiting'
  if (state.status === 'thinking') return 'thinking'
  if (state.working && !state.hearing) return 'working'
  return 'listening'
}

/** Why a conversation failed, from the error its session kept. */
export const voiceProblemOf = (error: unknown): VoiceProblem => {
  const { name, message } = (error && typeof error === 'object' ? error : {}) as {
    name?: unknown
    message?: unknown
  }
  const text = typeof message === 'string' ? message : ''
  if (/microphone was lost|sound was stopped/i.test(text)) return 'lost'
  if (name === 'GeminiLiveError' || name === 'NetworkError' || name === 'TimeoutError')
    return 'network'
  // A connection that failed has no code, a WebSocket's close code or a server's 5xx (OpenAI
  // says `server_error`). A refused key or request (4xx, the API's own code word) is not the
  // connection.
  if (name === 'OpenAIRealtimeError' || name === 'GeminiDuplexError') {
    const { code } = error as { code?: unknown }
    if (code === undefined || code === 'server_error') return 'network'
    return typeof code === 'number' && code >= 500 ? 'network' : 'unknown'
  }
  // A `fetch` that never reached its server rejects with a TypeError naming it in each engine.
  if (name === 'TypeError' && /fetch|network|load failed/i.test(text)) return 'network'
  // Any other TypeError is a fault of the code, not of the microphone.
  if (!(error instanceof MicError) && name === 'TypeError') return 'unknown'
  switch (micProblemOf(error)) {
    case 'not-allowed':
      return 'not-allowed'
    case 'audio-capture':
      return 'no-microphone'
    case 'busy':
      // An `AbortError` of anything else than the microphone is not "busy".
      return error instanceof MicError || name !== 'AbortError' ? 'busy' : 'unknown'
    case 'unsupported':
      return 'unsupported'
    default:
      return 'unknown'
  }
}

/** The running time of a conversation: `0:07`, `12:40`, `1:02:03`. */
export const formatVoiceClock = (seconds: number): string => {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  const two = (n: number) => String(n).padStart(2, '0')
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  return hours ? `${hours}:${two(minutes)}:${two(total % 60)}` : `${minutes}:${two(total % 60)}`
}

/** The state line: what the conversation is doing, or why it could not go on. */
export const voiceStatusText = (state: VoiceViewState, labels: AgentLabels): string => {
  const L = labels.voice
  switch (voicePhaseOf(state)) {
    case 'off':
      return ''
    case 'listening':
      return state.muted ? L.muted : L.listening
    case 'closing':
      if (state.closing === 'silence') return L.closingSilence
      return state.closing === 'max-duration' ? L.closingTime : L.closing
    case 'error':
      switch (state.problem ?? voiceProblemOf(state.error)) {
        case 'not-allowed':
          return L.errorPermission
        case 'no-microphone':
        case 'busy':
        case 'unsupported':
          return L.errorMicrophone
        case 'lost':
          return L.errorLost
        case 'network':
          return L.errorNetwork
        default:
          return L.errorUnknown
      }
    case 'opening':
      return L.opening
    case 'thinking':
      return L.thinking
    case 'speaking':
      return L.speaking
    case 'working':
      return L.working
    case 'waiting':
      return L.waiting
    case 'reconnecting':
      return L.reconnecting
  }
}

/** The line under it: what the person may do now, or how to put it right. */
export const voiceHintText = (state: VoiceViewState, labels: AgentLabels): string => {
  const L = labels.voice
  switch (voicePhaseOf(state)) {
    case 'opening':
      return L.hintOpening
    case 'listening':
      return state.muted ? '' : L.hintListening
    case 'thinking':
      return L.hintThinking
    case 'speaking':
      return state.voiceInterrupts === false ? L.hintSpeakingNoVoice : L.hintSpeaking
    case 'reconnecting':
      return L.hintReconnecting
    case 'error':
      switch (state.problem ?? voiceProblemOf(state.error)) {
        case 'not-allowed':
          return labels.micDenied
        case 'no-microphone':
          return labels.micMissing
        case 'busy':
          return labels.micBusy
        case 'unsupported':
          return labels.micUnsupported
        case 'network':
          return L.networkHint
        default:
          return ''
      }
    default:
      return ''
  }
}

/** What the assistant is called here. */
export const voiceAssistantName = (state: VoiceViewState, labels: AgentLabels): string =>
  state.assistantName?.trim() || labels.voice.assistantName

/** The words shown: what the agent says, else what is heard of the person. */
export const voiceCaption = (state: VoiceViewState): { text: string; interim: string } => {
  switch (voicePhaseOf(state)) {
    case 'speaking':
    case 'closing':
      return { text: state.said, interim: '' }
    case 'listening':
    case 'thinking':
      return { text: state.heard, interim: state.heardInterim ?? '' }
    default:
      return { text: '', interim: '' }
  }
}

/** What to say to a request for approval. With a code, or by the button only, the host's phrases
 * do not apply. */
export const voiceApprovalSayText = (approval: VoiceViewApproval, labels: AgentLabels): string => {
  const L = labels.voice
  if (approval.strict === 'button-only') return L.buttonOnly
  if (approval.strict === 'code') return L.sayCode
  return approval.say ? L.say(approval.say.allow, approval.say.deny) : L.sayYesOrNo
}
