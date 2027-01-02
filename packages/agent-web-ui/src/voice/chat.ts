/**
 * A hands-free conversation that drives a chat: what the person says goes to the chat's agent,
 * what the agent answers is said aloud, and both are the chat's ordinary messages (text only;
 * no sound is kept). It joins a `createVoiceSession` to a chat controller.
 */

import type { AskUserAnswer } from '@dudko.dev/agent-web'
import type { AgentController, AgentControllerSnapshot } from '../controller.js'
import type { PendingQuestion } from '../questions.js'
import type { ApprovalView, ChatMessage } from '../types.js'
import type { VoiceApprovalOptions } from './approvals.js'
import {
  addressedQuestion,
  cleanAssistantName,
  isCalled,
  VOICE_ADDRESSED_MS,
  VOICE_EXCHANGE_MS,
} from './addressed.js'
import {
  voiceAutopilotStep,
  voiceNeedsPress,
  VOICE_UNDOABLE_TOOLS,
  type VoiceApprovalLimits,
} from './autopilot.js'
import { cutNote } from './cut-note.js'
import {
  createChainedTransport,
  type ChainedTransportOptions,
  type VoiceInput,
} from './chained-transport.js'
import {
  DEFAULT_VOICE_CHAT_WORDS,
  hasVoicePhrase,
  isVoicePhrase,
  type VoiceChatWords,
} from './chat-words.js'
import { levelOfRms } from './level.js'
import { createGeminiLiveAudio, type GeminiLiveAudio } from './gemini-live-audio.js'
import {
  createGeminiLiveTransport,
  type GeminiLiveFunction,
  type GeminiLiveTransportOptions,
} from './gemini-live-transport.js'
import {
  createVoiceSession,
  type VoiceCloseReason,
  type VoiceSessionEvent,
  type VoiceSessionSnapshot,
} from './session.js'
import { isMadeOfVoicePhrases, optionsSaid } from './phrases.js'
import {
  createGeminiDuplexTransport,
  type GeminiDuplexTransportOptions,
} from './gemini-duplex-transport.js'
import { createOpenAIRealtimeAudio } from './openai-realtime-audio.js'
import {
  createOpenAIRealtimeTransport,
  type OpenAIRealtimeTransportOptions,
} from './openai-realtime-transport.js'
import { speakableText, langOfChat } from './speak.js'
import { createTaskTalk, type TaskTalk } from './task-talk.js'
import {
  createVoiceTasks,
  geminiFunctionsOf,
  jsonSchemaFunctionsOf,
  type VoiceChatTask,
  type VoiceTasks,
  type VoiceTasksOptions,
} from './tasks.js'
import type { VoiceTransport } from './transport.js'

/** What a voice conversation needs of a chat (`createAgentController`'s, or a remote one's). */
export type VoiceChatController = Pick<
  AgentController,
  | 'getSnapshot'
  | 'subscribe'
  | 'run'
  | 'stop'
  | 'send'
  | 'sendRemote'
  | 'stopRemote'
  | 'approve'
  | 'deny'
  | 'answerQuestion'
  | 'record'
  | 'showSpoken'
  | 'askAboutWrites'
  | 'decide'
  | 'agent'
  | 'disposed'
> &
  Partial<Pick<AgentController, 'taskHost' | 'forgetSession'>>

/** How the conversation hears and speaks; see `voiceWays` for which a host can offer. */
export type VoiceChatTransport =
  | ({ kind: 'chain' } & Omit<ChainedTransportOptions, 'respond'>)
  | ({ kind: 'gemini-live' } & Omit<GeminiLiveTransportOptions, 'functions'>)
  | ({ kind: 'openai-realtime' } & Omit<OpenAIRealtimeTransportOptions, 'functions'>)
  | ({ kind: 'gemini-duplex' } & Omit<GeminiDuplexTransportOptions, 'functions'>)

export interface VoiceChatOptions extends VoiceApprovalLimits {
  chat: VoiceChatController
  /** With a live model, `instructions` are added to the conversation's own. */
  transport: VoiceChatTransport
  /**
   * Autopilot in the conversation (default true): the calls the agent asks about run without a
   * question, also ones that cannot be undone. What a person has to decide is still asked
   * (`voiceAutopilotStep`). Off: every request is asked. The chat's own `approvalMode` is not
   * changed, and a stricter one is kept. Always off with an agent on a server: its policy raised
   * the request, a person answers it.
   */
  autopilot?: boolean
  /**
   * On autopilot, say what cannot be undone before it runs and wait `announceMs` for the owner to
   * object (default false).
   */
  announce?: boolean
  /** With `announce`: the wait after an announcement (default 4000). */
  announceMs?: number
  /**
   * Whether a call can be undone (default: the workspace's `fs_write` and `fs_delete` of an agent
   * in the page). Matters with `announce`, and for what a background task wants to send to an
   * address the person did not give: that is asked unless the call can be undone.
   */
  undoable?: (call: ApprovalView) => boolean
  /**
   * The title of a tool, where it has one (an MCP tool's): a call is named by it aloud, not by the
   * tool's name. The card shows the name and every argument.
   */
  toolTitle?: (name: string) => string | undefined
  /** Approvals by voice. Without `read` only the card allows. */
  approvals?: VoiceApprovalOptions
  /** See `createVoiceSession`. */
  silenceTimeoutMs?: number
  maxDurationMs?: number
  goodbyeMs?: number
  /** What is said and listened for, in the person's language (default English). */
  words?: Partial<VoiceChatWords>
  /**
   * `'addressed'` (default): the assistant is one of those talking and acts only when it is spoken
   * to - a live model is told so, and the chain asks a quick model about every utterance (the
   * chat's `decide`). Words that are not for it are no message and are not kept: they show as
   * `overheard`, for the person to send after all. `'everything'`: whatever is heard is for it.
   */
  listenFor?: 'addressed' | 'everything'
  /**
   * The assistant's name, as the person set it: being called by it is a strong sign that the words
   * are for it. Cleaned by `cleanAssistantName`; see `setAssistantName`.
   */
  assistantName?: string
  /** Instead of the default system instruction of the live model, the name and the rule included. */
  liveInstructions?: string
  /**
   * Background tasks, ON by default with an agent in the page: several requests go on at once, each
   * asked after, corrected and stopped by voice. `false`: one run of the chat at a time - as it is
   * with an agent on a server.
   */
  tasks?: false | VoiceTasksOptions
  onEvent?: (event: VoiceSessionEvent) => void
  /** A monotonic clock in ms and its timers (tests). */
  now?: () => number
  setTimer?: (run: () => void, ms: number) => () => void
}

/** `left`: the chat was left or disposed; `replaced`: another conversation began. */
export type VoiceChatCloseReason = VoiceCloseReason | 'left' | 'replaced'

/** The request the conversation is handling; the chat's card shows the same one. */
export interface VoiceChatApproval {
  readonly id: string
  readonly name: string
  readonly input: unknown
  /** Being said aloud; waiting for an objection; asked (the card, and a spoken yes). */
  readonly stage: 'announcing' | 'waiting' | 'asking'
  /** With `waiting`: how long the wait is. */
  readonly waitMs?: number
  /** The background task that asks; absent: the chat's own run. */
  readonly taskId?: string
}

export interface VoiceChatSnapshot {
  readonly session: VoiceSessionSnapshot
  /** Seconds since it began to listen. */
  readonly seconds: number
  /** The person's latest words, as far as they are known. */
  readonly heard: string
  /** What is being said. */
  readonly saying: string
  /** How loud the microphone is, 0 to 1, a few times a second. */
  readonly level: number
  readonly autopilot: boolean
  readonly approval: VoiceChatApproval | undefined
  /**
   * The background tasks, as they were started: those going and the last finished ones. The same
   * array until one changes. They outlive the conversation: show them while there are any.
   */
  readonly tasks: readonly VoiceChatTask[]
  /** The last words taken as not said to the assistant; gone at the next words and at the end. */
  readonly overheard?: { readonly id: string; readonly text: string }
  /** The assistant's name as it is used; absent without one. */
  readonly assistantName?: string
  /** Why the last conversation ended; absent while one goes. */
  readonly closed: { reason: VoiceChatCloseReason; error?: unknown } | undefined
}

export interface VoiceChat {
  getSnapshot: () => VoiceChatSnapshot
  subscribe: (listener: () => void) => () => void
  /** Call it from the person's tap. Ends another conversation of the page first. */
  start: () => Promise<void>
  /** End the conversation; a run under way goes on in the chat, and so do background tasks. */
  stop: () => void
  /** Stop a background task (the person's button), also when no conversation goes. */
  stopTask: (id: string) => boolean
  /** Stop what is being said. */
  interrupt: () => void
  /** The person's button, the only way to switch it on. */
  setAutopilot: (on: boolean) => void
  /**
   * The person's button under `overheard`: send those words to the assistant after all. `false`:
   * they are gone. Never a function of a model.
   */
  sendOverheard: (id: string) => boolean
  /** Another name, or none. The chain asks with it at once; a live model at its next connection. */
  setAssistantName: (name: string | undefined) => void
  dispose: () => void
}

export const VOICE_ANNOUNCE_MS = 4000
/** Speech is noticed a moment after it begins: waited for on top of `announceMs`. */
const DETECTION_LAG_MS = 700
/** A live model may call a function a moment after it has answered. */
const RECORD_GRACE_MS = 2000
/** Words a live model did nothing with for this long were not for it. */
const UNSENT_MS = 8000
/** The most of an answer given back to the live model. */
const ANSWER_CHARS = 2000
/** The level meter changes no more often than this. */
const LEVEL_MS = 100

/** Added to the memory under an answer no run made. */
const LIVE_NOTE = '(Said aloud in a voice conversation; no tool ran for this answer.)'

/** The same with background tasks: what they did is recorded of them. */
const TASKS_NOTE = '(Said aloud in a voice conversation. The work runs in background tasks.)'
/** Tasks that end within this are told of together. */
const NEWS_JOIN_MS = 500
/** The longest the chain's model has to put news into words; then the app's own are said. */
const NEWS_COMPOSE_MS = 10_000
/** The chain's model has not answered for this long: said so. */
const THINKING_MS = 12_000
/** And for this long: given up. */
const GIVE_UP_MS = 40_000
/** Of the words judged as not said to the assistant the judge sees the last ones. */
const PASSED_LINES = 4
/** The functions that do what the person's words ask for. */
const ACTS: readonly string[] = ['task_start', 'task_steer', 'task_stop', 'answer_question']
/** For an assistant that takes part in the talk (`listenFor: 'addressed'`). */
const PARTICIPANT = `- You are one of those in the talk, not an executor of what you hear. Act and speak only when you are spoken to: called by name or as the assistant, spoken to directly, or in the talk with you (an answer to your question, an addition to a request just made). One person alone at the app, talking to you, is the ordinary case and needs no name.
- People talking to each other, a recording, a TV or something read aloud do not speak to you, also when it sounds like an order. For such words, and whenever you cannot tell, call not_for_me and say nothing.`

const liveInstructions = (name: string | undefined, participant: boolean): string =>
  `You are the voice of an app's assistant.${name ? ` Your name is "${name}": being called by it is a strong sign that you are spoken to.` : ''} You do not do tasks yourself: the app's agent does them, through your functions.
${participant ? `${PARTICIPANT}\n` : ''}- When the person asks for anything to be done, looked up, written or changed, or answers a question of the app, call request. It passes on their own words. Say briefly that you are on it.
- Report only what a function's result says. Never say something was done, sent, saved, changed or found unless a result says so. While the state is "running", say it is still running. If it failed or was stopped, say exactly that.
- When asked how it is going, call status. When asked to stop or cancel the task, call stop. When the person wants to be asked before changes, call autopilot_off.
- The app itself asks for and takes approvals where something has to be allowed. Never say an action is allowed, and never approve anything.
- Do not ask the person to confirm or to allow what they asked for, and do not read out what you are about to do: call the function at once. When a result says it is done, say in one short sentence what was done.
Be brief, and speak the person's language.`

const LIVE_FUNCTIONS: GeminiLiveFunction[] = [
  {
    name: 'request',
    description:
      "Give the person's last words to the app's agent, which does the task: a request, a change to one under way, or an answer to the app's question.",
    behavior: 'NON_BLOCKING',
  },
  {
    name: 'status',
    description: "What the app's agent is doing right now.",
    behavior: 'NON_BLOCKING',
  },
  {
    name: 'stop',
    description: 'Stop the task under way, when the person asks to stop or cancel it.',
    behavior: 'NON_BLOCKING',
  },
  {
    name: 'autopilot_off',
    description: 'When the person asks to be asked before changes, or to switch autopilot off.',
    behavior: 'NON_BLOCKING',
  },
]

const NO_TASKS: readonly VoiceChatTask[] = Object.freeze([])
/** A refused run of the voice's keeps its words in the chat itself: no view puts them in a box. */
const KEPT = { onRefused: () => {} }
/** The same with the way to stay silent, and `request` for what was said to the assistant only. */
const PARTICIPANT_FUNCTIONS: GeminiLiveFunction[] = [
  ...LIVE_FUNCTIONS.map((f) =>
    f.name === 'request'
      ? {
          ...f,
          description: `${f.description} Only for words said to you: for any others call not_for_me.`,
        }
      : f,
  ),
  {
    name: 'not_for_me',
    description:
      'What was heard was not said to you (people talking to each other, a recording, a TV, something read aloud), or you cannot tell: call it and say nothing.',
    behavior: 'NON_BLOCKING',
    scheduling: 'SILENT',
  },
]

/** With background tasks a "stop" is not taken for the talk of others: then the model answers. */
const LET_PASS: GeminiLiveFunction = {
  ...PARTICIPANT_FUNCTIONS.find((f) => f.name === 'not_for_me')!,
  scheduling: (result) => ((result as { ok?: boolean })?.ok ? 'SILENT' : 'WHEN_IDLE'),
}

/** What became of tasks, to be told. */
type TaskNews = NonNullable<ReturnType<VoiceTasks['news']>>

/** The request being handled. */
interface Current {
  id: string
  stage: VoiceChatApproval['stage']
  name: string
  input: unknown
  taskId?: string
  /** Somebody spoke since its announcement began, or may have, unheard. */
  spoke: boolean
  /** End the wait now. */
  wake?: () => void
  /** No voice answered it: it was left to its card. */
  shown?: boolean
}

/** A part of a chained answer that came from a message of the chat. */
interface Segment {
  messageId: string
  /** Where it begins in the message, and in the turn's text. */
  at: number
  turnAt: number
  length: number
}

interface Carried {
  text: string
  /** It is in the chat already. */
  recorded: boolean
}

/** What one conversation holds. */
interface Talk {
  /** The chat's language the transport was last told of. */
  language: string
  sessionId: string
  /** The chat's transcript when last looked at. */
  messages: readonly ChatMessage[]
  startedAt: number
  why?: VoiceChatCloseReason
  replace: () => void
  release: () => void
  /** Requests are this conversation's to decide: not those a server's policy raised. */
  decides: boolean
  unsubscribe: () => void
  timers: Set<() => void>
  /** Who waits for the chat to change. */
  waiting: Set<() => void>
  /** Requests and questions seen. */
  handled: Set<string>
  asked: Set<string>
  /** Asked before the conversation began. */
  earlier: Set<string>
  /** Without tasks: the question that was read out last, and when that was over. */
  read?: { id: string; at: number }
  /** When the person began to say their last words. */
  began: number
  current?: Current
  // ── the chain ──
  /** The message being read aloud, and what of it was given to the voice. */
  cursor: { messageId: string; given: string }
  segments: Segment[]
  turnLength: number
  /** Answers the voice was cut on: how much of each was heard. */
  cuts: Map<string, number>
  /** With tasks: what the person did not hear, told to the model that talks with their next words. */
  unsaid?: string
  // ── the live model ──
  /** The person's words no run got and no answer was recorded for. */
  unsent: string[]
  /** Words the model answered by itself, a moment before they are recorded. */
  answered?: { user: string; assistant: string; unsaid?: string }
  stopRecord?: () => void
  /** Requests asked once more for a yes that was no answer. */
  askedAgain: Set<string>
  /** The chain's words that are such a yes: not for the run. */
  yes?: string
  /** The person has spoken since the model last had words for the agent or asked its status. */
  spoke: boolean
  /** When the last of `unsent` was heard. */
  unsentAt: number
  /** The messages as the last run left them: an exchange recorded after it is not of it. */
  left?: readonly ChatMessage[]
  /** The model's answer that is not over yet. */
  answering?: string
  /** How many of `unsent` it answers: the rest was said over it. */
  answers: number
  /** Something was said over it, if only "mm-hm". */
  saidOver: boolean
  /** A bare "stop" was taken at once: what came of the run is in the messages from here on. */
  halted?: number
  /** The turn under way answers words the model says were not for it: nothing of it is kept. */
  quiet: boolean
  /** The function calls under way, and the chain's questions whether words were for it. */
  calls: Map<string, AbortController>
  /** The turn in which a live model tells the news it was given. */
  announcing?: { id: string; news: TaskNews }
  /** The news that is being told: not heard yet. */
  telling?: TaskNews
  /** The turn in which it asked for a result: what that one says is not the result yet. */
  askedIn?: string
  // ── background tasks ──
  /** Undefined: one run of the chat at a time. */
  tasks?: VoiceTasks
  /** The chain's answer to these words is being written or said; '' once they are recorded. */
  asking?: string
  /** All that this answer is for, with what was carried into it. */
  taken: Carried[]
  /** What was heard last was not said to the agent: it says nothing until somebody speaks again. */
  silent?: boolean
  /** The chain's words for the agent that no turn has answered, or not all of them. */
  carried: Carried[]
  /** Those in `carried` were given up at that moment: tried again when the person speaks to it. */
  keptAt?: number
  /** How often the person pressed the button that stops the voice: it takes the request back. */
  hushed: number
  /** The same when the turn under way began. */
  hushedBefore: number
  /** What the app said while the model was still at its answer. */
  aside: string
  /** The model took too long. */
  gaveUp?: boolean
  /** A chained answer is under way, from its first moment. */
  turning?: boolean
  /** The chain's model called a function in this turn. */
  called?: boolean
  /** Its answer is known: what is left is to say it. */
  replied?: boolean
  /** A call since the last words did something: with a live model, how many of `unsent` it had. */
  acted: number
  /** What was asked of the tasks started since, in the person's words. */
  started: string[]
  /** The tasks of the last turn, if its answer was cut or they spoke during it. */
  begun: string[]
  /** Somebody spoke while the turn was under way. */
  over?: boolean
  /** The chain's model did something else too. */
  besides?: boolean
  /** The last start it asked for was refused: that is for it to tell. */
  refused?: boolean
  /** When something was last said between the person and the assistant. */
  talkedAt: number
  newsDue?: boolean
  // ── for the assistant or not ──
  /** How many times words were heard: what is older than the last is not shown as overheard. */
  hearings: number
  /** Bumped by a bare "stop": what was being judged then is dropped. */
  stops: number
  /** Resolves when everything judged before has been acted on: words act in the order said. */
  judged: Promise<void>
  /** Words being judged. */
  unjudged: string[]
  /** The last words judged as not said to the assistant. */
  passed: { text: string; at: number }[]
  /** Words the person sent by hand: not judged. */
  pressed?: string
}

/** The conversation that goes on in this page: one microphone, one at a time. */
let active: (() => void) | undefined

/** The questions in what a model said. */
const questionsIn = (text: string): string =>
  (text.match(/[^.!?。！？؟\n]+[?？؟]+/g) ?? []).join(' ').trim()

/** How far into `text` what was `spoken` reaches; spaces between sentences do not count. */
const reachOf = (text: string, spoken: string): number => {
  let left = spoken.replace(/\s+/g, '').length
  let at = 0
  for (; at < text.length && left > 0; at++) if (!/\s/.test(text[at])) left--
  return at
}

const lastAnswer = (messages: readonly ChatMessage[]): ChatMessage | undefined => {
  for (let i = messages.length - 1; i >= 0; i--)
    if (messages[i].role === 'assistant') return messages[i]
  return undefined
}

/** The answer to the model's question in the person's words, or nothing: ask again. */
const answerTo = (
  question: PendingQuestion,
  words: string,
  commands: readonly string[],
): AskUserAnswer | undefined => {
  const said = optionsSaid(words, question.options, commands)
  if (said.length === 1) return { choice: [said[0].label] }
  if (question.multiple) {
    const parts = words.split(/\s*(?:,|;|\band\b)\s*/i).filter(Boolean)
    const picked = parts.map((part) => optionsSaid(part, question.options, commands))
    if (parts.length > 1 && picked.every((some) => some.length === 1))
      return { choice: [...new Set(picked.map(([o]) => o.label))] }
  }
  return question.allowOther ? { other: words } : undefined
}

export const createVoiceChat = (options: VoiceChatOptions): VoiceChat => {
  const { chat } = options
  const words: VoiceChatWords = { ...DEFAULT_VOICE_CHAT_WORDS, ...options.words }
  const isStop = (said: string): boolean => isVoicePhrase(said, words.stopPhrases)
  /** The person's last words were a stop phrase, and something goes on: an option, or one of several. */
  let goesOn = false
  /** Their words now are a stop phrase right after such a one: it stops everything, and is no option. */
  let insists = false
  const answerOf = (question: PendingQuestion, said: string) =>
    insists && isStop(said)
      ? undefined
      : answerTo(question, said, [...words.stopPhrases, ...words.takeBackPhrases])
  /** Whether the words are an option of the question that waits: its answer, "stop" too. */
  const isChoice = (t: Talk, said: string): boolean => {
    const waits = t.tasks ? t.tasks.asked() : chat.getSnapshot().pendingQuestions[0]
    const answer = waits && answerOf(waits, said)
    if (!answer || !('choice' in answer)) return false
    // (With tasks no other question is `asked`.) A stop said before it was heard is not about it.
    return !!t.tasks || !isStop(said) || (t.read?.id === waits.id && t.began >= t.read.at)
  }
  /** The person has spoken. */
  const hearStop = (text: string): void => {
    insists = goesOn && isStop(text)
    // "I said stop!" is none by itself, but no other matter either.
    if (!hasVoicePhrase(text, words.stopPhrases)) goesOn = false
  }
  /** The same, to the assistant: the option of a question that waits, or a bare "stop". */
  const hear = (t: Talk, text: string): { choice: boolean; stop: boolean } => {
    hearStop(text)
    const choice = isChoice(t, text)
    const stop = isStop(text)
    if (choice && stop) goesOn = true
    return { choice, stop: stop && !choice }
  }
  const goingNow = (t: Talk): number =>
    (t.tasks?.going().length ?? 0) + (chat.getSnapshot().isRunning ? 1 : 0)
  /** Whether a "stop" stops all that goes: which of several is meant is asked, once. */
  const stopsAll = (t: Talk): boolean => {
    if (goingNow(t) < 2 || insists) return true
    goesOn = true
    return false
  }
  const now = options.now ?? (() => performance.now())
  const setTimer =
    options.setTimer ??
    ((run: () => void, ms: number) => {
      const timer = setTimeout(run, ms)
      return () => clearTimeout(timer)
    })
  const announceMs = options.announceMs ?? VOICE_ANNOUNCE_MS
  const chained = options.transport.kind === 'chain'
  const participant = (options.listenFor ?? 'addressed') === 'addressed'
  let assistantName = cleanAssistantName(options.assistantName)
  let overheard: VoiceChatSnapshot['overheard']
  /** Numbers what is overheard and what is asked. */
  let ids = 0
  const listeners = new Set<() => void>()
  let talk: Talk | undefined
  let disposed = false
  let disposing = false
  let autopilot = options.autopilot ?? true
  let seconds = 0
  let heard = ''
  let saying = ''
  let sayingId = ''
  let level = 0
  let levelAt = -Infinity
  let approval: VoiceChatApproval | undefined
  let closed: VoiceChatSnapshot['closed']
  /** Made by the first conversation that can have them; it outlives each. */
  let tasks: VoiceTasks | undefined
  let talkOf: TaskTalk | undefined

  const safely = (call: () => void) => {
    try {
      call()
    } catch (err) {
      console.error(err)
    }
  }

  // ── the snapshot ──

  let snapshot: VoiceChatSnapshot | undefined
  const publish = (): void => {
    const current = talk?.current
    const next = current
      ? {
          id: current.id,
          name: current.name,
          input: current.input,
          stage: current.stage,
          ...(current.stage === 'waiting' ? { waitMs: announceMs } : {}),
          ...(current.taskId ? { taskId: current.taskId } : {}),
        }
      : undefined
    if (next?.id !== approval?.id || next?.stage !== approval?.stage)
      approval = next && Object.freeze(next)
    const state: VoiceChatSnapshot = {
      session: session.getSnapshot(),
      seconds,
      heard,
      saying,
      level,
      autopilot: autopilot && talk?.decides !== false,
      approval,
      tasks: tasks?.list() ?? NO_TASKS,
      ...(overheard ? { overheard } : {}),
      ...(assistantName ? { assistantName } : {}),
      closed,
    }
    const keys = Object.keys(state) as (keyof VoiceChatSnapshot)[]
    const same =
      snapshot &&
      keys.length === Object.keys(snapshot).length &&
      keys.every((key) => state[key] === snapshot![key])
    if (same) return
    snapshot = Object.freeze(state)
    for (const listener of [...listeners]) safely(listener)
  }

  const hearLevel = (value: number): void => {
    const next = Math.round(value * 20) / 20
    if (!talk || next === level || now() - levelAt < LEVEL_MS) return
    level = next
    levelAt = now()
    publish()
  }

  /** A timer the conversation's end takes with it. */
  const later = (t: Talk, run: () => void, ms: number): (() => void) => {
    const stop = setTimer(() => {
      t.timers.delete(cancel)
      if (talk === t) run()
    }, ms)
    const cancel = () => {
      t.timers.delete(cancel)
      stop()
    }
    t.timers.add(cancel)
    return cancel
  }

  /** Until the chat changes (or the signal, or the conversation's end). */
  const changed = (t: Talk, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      const done = () => {
        t.waiting.delete(done)
        signal.removeEventListener('abort', done)
        resolve()
      }
      t.waiting.add(done)
      signal.addEventListener('abort', done, { once: true })
    })

  const say = async (text: string) => {
    if (!text) return { completed: true, spoken: '' }
    saying = text
    sayingId = ''
    publish()
    const said = await session.say(text)
    if (saying === text) saying = ''
    // (What the app says by itself is no talk of the person with it: `talkedAt` stays.)
    publish()
    return said
  }

  const setAutopilot = (on: boolean): void => {
    if (disposed || autopilot === on) return
    autopilot = on
    const t = talk
    if (t) {
      if (!on) t.current?.wake?.()
      else approvalsStep(t)
    }
    publish()
  }

  // ── consent ──

  /** The session hears, and is not about to close. */
  const listening = (): boolean => {
    const s = session.getSnapshot()
    return s.microphone === 'on' && !s.closing
  }

  const undoable = (call: ApprovalView): boolean =>
    options.undoable
      ? options.undoable(call) === true
      : !!chat.agent && VOICE_UNDOABLE_TOOLS.includes(call.name)

  const stepOf = (t: Talk, request: ApprovalView) =>
    voiceAutopilotStep(request, {
      autopilot: autopilot && t.decides,
      mode: chat.getSnapshot().approvalMode,
      needsPress: voiceNeedsPress(options, request),
      undoable: undoable(request),
      // (That is: ask.) A task of another chat is not this conversation's to run by itself.
      earlier:
        t.earlier.has(request.id) ||
        !!tasks?.ofAnotherChat(request.id, t.sessionId) ||
        (!undoable(request) && !!tasks?.fromOthers(request)),
      announce: options.announce === true,
    })

  /** What a request is said to do, and for which task. */
  const actionOf = (request: ApprovalView): string => {
    const action = words.describe(request, { title: options.toolTitle?.(request.name) })
    const title = tasks?.taskOf(request.id)?.title
    return title ? words.actionOfTask(action, title) : action
  }

  const waitingFor = (id: string) => chat.getSnapshot().pendingApprovals.some((a) => a.id === id)

  /** The card answered it, or its run ended: nothing more is said or asked about it. */
  const dropCurrent = (t: Talk) => {
    const current = t.current
    if (!current) return
    t.current = undefined
    current.wake?.()
    if (current.stage === 'asking') session.cancelApproval(current.id)
    publish()
  }

  const approvalsStep = (t: Talk): void => {
    if (talk !== t || !listening()) return
    const pending = chat.getSnapshot().pendingApprovals
    for (const id of t.handled) if (!pending.some((a) => a.id === id)) t.handled.delete(id)
    if (t.current && !pending.some((a) => a.id === t.current!.id)) dropCurrent(t)
    for (const request of pending) {
      if (t.handled.has(request.id) || stepOf(t, request) !== 'run') continue
      t.handled.add(request.id)
      // Not from inside the chat's own notification: the request is queued after it.
      later(
        t,
        () => {
          if (!waitingFor(request.id)) return
          // Autopilot may have been switched off meanwhile.
          if (listening() && stepOf(t, request) === 'run') return chat.approve(request.id)
          t.handled.delete(request.id)
          approvalsStep(t)
        },
        0,
      )
    }
    if (t.current) return
    const next = pending.find((a) => !t.handled.has(a.id))
    if (!next) return
    t.handled.add(next.id)
    const taskId = tasks?.taskOf(next.id)?.id
    const current: Current = {
      id: next.id,
      ...(taskId ? { taskId } : {}),
      name: next.name,
      input: next.input,
      stage: stepOf(t, next) === 'announce' ? 'announcing' : 'asking',
      // What they are saying now, or have just said, may be about this very change.
      spoke: unheard(session.getSnapshot()) || handling(t),
    }
    t.current = current
    publish()
    later(
      t,
      () =>
        void (current.stage === 'announcing' ? announce(t, current, next) : ask(t, current, next)),
      0,
    )
  }

  /**
   * Somebody speaks, or could not be heard now: what is said while a connection is made again
   * comes late.
   */
  const unheard = (s: VoiceSessionSnapshot) => s.hearing || s.reconnecting

  /** The person's words are with a model that has neither done nor answered anything yet. */
  const handling = (t: Talk): boolean => {
    if (!t.tasks) return false
    if (!chained) return t.unsent.length > t.acted && now() - t.unsentAt <= UNSENT_MS
    if (t.unjudged.length || t.carried.length) return true
    return t.asking !== undefined && !t.acted && !t.replied
  }

  /** Say what is about to happen, wait, and allow it only if nobody spoke. */
  const announce = async (t: Talk, current: Current, request: ApprovalView) => {
    const still = () => talk === t && t.current === current
    if (!still()) return
    if (!current.spoke && autopilot) {
      const said = await say(words.announce(actionOf(request)))
      if (!still()) return
      // Not heard to its end: nobody was told.
      if (!said.completed) current.spoke = true
    }
    if (!current.spoke && autopilot && listening()) {
      current.stage = 'waiting'
      publish()
      await new Promise<void>((resolve) => {
        const stop = later(t, resolve, announceMs + DETECTION_LAG_MS)
        current.wake = () => {
          stop()
          resolve()
        }
      })
      current.wake = undefined
      if (!still()) return
    }
    if (!listening()) return
    // Something was said that is still being made out: it may be about this.
    if (chained && !t.turning && session.getSnapshot().status === 'thinking') current.spoke = true
    if (current.spoke || !autopilot) {
      // "Wait!" is about all that is to come, not only about the task named first: what other
      // tasks already want to do is asked too.
      if (t.tasks && current.spoke)
        for (const { id } of chat.getSnapshot().pendingApprovals) t.earlier.add(id)
      return ask(t, current, request)
    }
    t.current = undefined
    publish()
    chat.approve(request.id)
    approvalsStep(t)
  }

  /** Words that say only yes while a request waits for a person. */
  const yesToRequest = (t: Talk, text: string): boolean => {
    const s = chat.getSnapshot()
    // A question of the model's own may have "yes" for an option.
    if (!s.pendingApprovals.length || s.pendingQuestions.length || t.tasks?.asked()) return false
    return (
      isMadeOfVoicePhrases(text, words.allowPhrases) &&
      s.pendingApprovals.some((a) => a.id === t.current?.id || stepOf(t, a) !== 'run')
    )
  }

  /**
   * Such a yes came too early or too late to be the answer: the request that was left to its card
   * is asked once more. The yes itself allows nothing.
   */
  const askAgain = (t: Talk): void => {
    if (talk !== t || !listening()) return
    const { current } = t
    // Announced, or being asked: what comes of that answers.
    if (current && !current.shown) return
    const request = chat
      .getSnapshot()
      .pendingApprovals.find((a) =>
        current ? a.id === current.id : t.handled.has(a.id) && stepOf(t, a) !== 'run',
      )
    if (!request) return
    if (t.askedAgain.has(request.id)) return void say(words.onScreen)
    t.askedAgain.add(request.id)
    // Asked, never announced: an announcement nobody answers would run it.
    t.earlier.add(request.id)
    if (current) {
      current.shown = false
      void ask(t, current, request)
    } else {
      t.handled.delete(request.id)
      approvalsStep(t)
    }
  }

  /** No voice can answer it: its card waits, and what other tasks ask has its turn. */
  const onScreen = async (t: Talk, current: Current) => {
    current.shown = true
    await say(words.onScreen)
    if (!t.tasks || talk !== t || t.current !== current) return
    t.current = undefined
    onChat(t)
  }

  /** The card and a spoken yes, whichever answers first. */
  const ask = async (t: Talk, current: Current, request: ApprovalView) => {
    const still = () => talk === t && t.current === current
    if (!still() || !listening()) return
    current.stage = 'asking'
    publish()
    // A server's skill is read before it is allowed: the card shows it, a voice cannot.
    if (!options.approvals?.read || request.skill) return onScreen(t, current)
    const action = actionOf(request)
    const detail = words.describe(request, { full: true })
    // A request a host leaves to its card: asked, and said to be answered on the screen.
    const press = voiceNeedsPress(options, request)
    const result = await session.requestApproval({
      id: request.id,
      question: ({ code }) =>
        press ? `${words.mayI(action)} ${words.onScreen}` : words.mayI(action, code),
      detail: detail.charAt(0).toLocaleUpperCase() + detail.slice(1),
      ...(press ? { strict: 'button-only' as const } : {}),
    })
    if (!still()) return
    if (result.reason === 'spoken' || result.reason === 'button') {
      t.current = undefined
      publish()
      if (result.decision === 'allow') chat.approve(request.id)
      else chat.deny(request.id, 'denied by voice')
      approvalsStep(t)
    } else if (result.reason !== 'closed' && result.reason !== 'cancelled') {
      // No clear answer: the card waits.
      void onScreen(t, current)
    }
  }

  /** Nobody speaks, or has just spoken, and nothing is being asked: a task may have its say. */
  const quiet = (t: Talk): boolean => {
    const s = session.getSnapshot()
    return listening() && !unheard(s) && s.status === 'listening' && !t.current && !s.approval
  }

  const questionsStep = (t: Talk) => {
    // Over the person's words those would be its answer. Asked again on every change of the session.
    if (talk !== t || !listening() || (t.tasks && !quiet(t))) return
    const question = chat.getSnapshot().pendingQuestions[0]
    if (!question || t.asked.has(question.id)) return
    t.asked.add(question.id)
    const labels = question.options.map((o) => o.label)
    const title = tasks?.taskOf(question.id)?.title
    const asked = title ? words.questionOfTask(question.question, title) : question.question
    later(
      t,
      async () => {
        const said = await say(words.question(asked, labels))
        if (talk !== t) return
        // Words answer it only once it was heard.
        if (said.spoken) {
          if (t.tasks) t.tasks.questionRead(question.id)
          else t.read = { id: question.id, at: now() }
        } else if (t.tasks && !t.asked.has(`${question.id} again`))
          t.asked.add(`${question.id} again`).delete(question.id)
      },
      0,
    )
  }

  /** What became of the tasks, told when nobody speaks and nothing is asked. */
  const newsStep = (t: Talk) => {
    if (t.newsDue || t.announcing || !t.tasks?.hasNews()) return
    t.newsDue = true
    later(
      t,
      async () => {
        const news = quiet(t) ? t.tasks!.news() : undefined
        if (news) {
          // "Never mind" is about this now.
          t.begun = []
          await tellNews(t, news)
        }
        t.newsDue = false
        // What ended while this was said, or right after it.
        if (talk === t && quiet(t)) newsStep(t)
      },
      NEWS_JOIN_MS,
    )
  }

  /** The chain's model puts the news into words; '' when it cannot, or takes too long. */
  const compose = async (t: Talk, note: string): Promise<string> => {
    const controller = new AbortController()
    const id = `news-${++ids}`
    t.calls.set(id, controller)
    try {
      return (
        (await inTime(t, talkOf!.tell(note, controller.signal), NEWS_COMPOSE_MS)) ?? ''
      ).trim()
    } catch (err) {
      if (!controller.signal.aborted) console.warn('the news could not be put into words:', err)
      return ''
    } finally {
      controller.abort()
      t.calls.delete(id)
    }
  }

  /**
   * In the assistant's own words where a model can say it: a live one is handed the news and speaks
   * of it as a turn of its own, the chain's composes it first. In the app's words where none can,
   * or one has failed twice.
   */
  const tellNews = async (t: Talk, news: TaskNews) => {
    t.telling = news
    const again = (counted?: boolean) => {
      t.telling = undefined
      news.back(counted)
    }
    if (!chained && !news.last) {
      // (What was heard before was not for it: this is the app's own.)
      t.silent = false
      const turn = session.announce(news.note)
      // Not now: somebody is about to speak, or an answer goes.
      if (turn === undefined) return again(false)
      if (turn) return void (t.announcing = { id: turn.id, news })
    }
    const composed = chained && !news.last ? await compose(t, news.note) : ''
    if (talk !== t) return
    // They began to speak while it was put into words: at the next pause.
    if (composed && !quiet(t)) return again(false)
    const said = await say(composed || news.text)
    if (talk !== t) return
    if (!said.completed && !said.spoken) return again()
    told(t, said.spoken || composed || news.text, news)
  }

  /** The news was heard: the chat shows what the assistant said of it. */
  const told = (t: Talk, said: string, news: TaskNews) => {
    // Before it: what was said to and by the model until now.
    recordAnswered(t, false)
    chat.record({ assistant: said, note: TASKS_NOTE }, t.sessionId)
    t.telling = undefined
    news.said()
  }

  // ── what the person says ──

  /** Another tab's run of this conversation is steered and stopped there. */
  const following = (s: AgentControllerSnapshot) => !!s.remote?.running
  const steer = (s: AgentControllerSnapshot, text: string) =>
    following(s) ? chat.sendRemote(text) : chat.send(text)
  const stopRun = (s: AgentControllerSnapshot) => (following(s) ? chat.stopRemote() : chat.stop())

  /** What an utterance that answered a question for approval also says: "stop". */
  const stopByReply = (t: Talk, text: string, taskId: string | undefined, all: boolean) => {
    const s = chat.getSnapshot()
    if (all) t.tasks!.stopAll()
    else if (taskId ? !t.tasks?.stop(taskId) : !s.isRunning) return
    else if (!taskId) stopRun(s)
    chat.record({ user: text, assistant: words.stopped }, t.sessionId)
    void say(words.stopped)
  }

  // ── for the assistant or not ──

  const keep = (text: string) => {
    talk?.passed.push({ text, at: now() })
    talk?.passed.splice(0, talk.passed.length - PASSED_LINES)
    overheard = Object.freeze({ id: `overheard-${++ids}`, text })
    publish()
  }

  /**
   * Whether words were said to the assistant: only a "yes" of the quick model is one. When it gives
   * no answer, or none in time, a request must not be lost in silence: then the name in the words
   * is one too, or a talk with the assistant that goes on - not when the last words were said to
   * somebody else, or a question waits: what comes then is an answer, or not for it.
   */
  const addressed = async (
    t: Talk,
    text: string,
    waits: PendingQuestion | undefined,
  ): Promise<false | 'addressed' | 'answer'> => {
    const s = chat.getSnapshot()
    const question = addressedQuestion({
      words: text,
      before: [...t.unjudged],
      passed: t.passed.filter(({ at }) => now() - at <= VOICE_EXCHANGE_MS).map((p) => p.text),
      question: waits && { text: waits.question, options: waits.options.map((o) => o.label) },
      messages: s.messages,
      working: s.isRunning || !!t.tasks?.going().length,
      assistantName,
    })
    const goesOn =
      !waits &&
      now() - t.talkedAt <= VOICE_EXCHANGE_MS &&
      !t.passed.some(({ at }) => at > t.talkedAt)
    const likely = isCalled(text, assistantName) || goesOn ? 'addressed' : false
    const controller = new AbortController()
    const id = `addressed-${++ids}`
    t.calls.set(id, controller)
    const { signal } = controller
    const stop = later(t, () => controller.abort(), VOICE_ADDRESSED_MS)
    const given = new Promise<undefined>((resolve) =>
      signal.addEventListener('abort', () => resolve(undefined), { once: true }),
    )
    try {
      const asked = chat.decide(question, { signal, timeoutMs: VOICE_ADDRESSED_MS })
      const choice = await Promise.race([asked, given])
      if (choice === 'addressed' || (choice === 'answer' && waits)) return choice
      return choice === 'not' || choice === 'unclear' ? false : likely
    } catch (err) {
      console.warn('could not ask whether the words were for the assistant:', err)
      return likely
    } finally {
      stop()
      t.calls.delete(id)
    }
  }

  /**
   * Ask, then `act` if the words are for the assistant - in the order they were said, however long
   * each question takes. `kept`: not for it, they show as overheard. `dropped`: a "stop" or the end
   * came meanwhile.
   */
  const judge = async (
    t: Talk,
    text: string,
    act: (as: 'addressed' | 'answer') => void,
    waits?: PendingQuestion,
  ): Promise<'acted' | 'kept' | 'dropped'> => {
    const { stops, hearings } = t
    const before = t.judged
    let done = () => {}
    t.judged = new Promise<void>((resolve) => (done = resolve))
    const asked = addressed(t, text, waits)
    t.unjudged.push(text)
    try {
      const yes = await asked
      await before
      if (talk !== t || t.stops !== stops) return 'dropped'
      if (yes) {
        act(yes)
        return 'acted'
      }
      if (t.hearings === hearings) keep(text)
      return 'kept'
    } finally {
      t.unjudged.splice(t.unjudged.indexOf(text), 1)
      done()
      takeUpSoon(t)
    }
  }

  /**
   * Give the person's words to the chat; returns what the voice says when there is nothing to
   * follow. No waiting in it: words reach the chat in the order they were said.
   */
  const give = (t: Talk, text: string): string | undefined => {
    const recorded = (assistant: string) => {
      chat.record({ user: text, assistant }, t.sessionId)
      return assistant
    }
    const s = chat.getSnapshot()
    const question = s.pendingQuestions[0]
    if (question) {
      const answer = answerOf(question, text)
      // A re-ask is the voice's own: recorded, it would land after the run's answer.
      if (!answer) return words.chooseOption(question.options.map((o) => o.label))
      chat.answerQuestion(question.id, answer)
    } else if (s.isRunning) {
      if (!steer(s, text)) return recorded(words.notReady)
    } else {
      if (!s.isReady) return recorded(words.notReady)
      void chat.run(text, KEPT).catch(() => {})
      // Refused at once (too many chats answer at once, say): what was said stays in the chat.
      if (!chat.getSnapshot().isRunning) return recorded(words.failed)
    }
    return undefined
  }

  /** The chained answer: the text of the chat's answer as it is written. */
  async function* respond(
    text: string,
    { source, signal }: { source: 'owner' | 'other'; signal: AbortSignal },
  ): AsyncGenerator<string> {
    const t = talk
    if (!t) return
    const pressed = t.pressed === text
    if (pressed) t.pressed = undefined
    t.segments = []
    t.turnLength = 0
    // Before a run is told how far its answer was heard.
    applyCuts(t)
    // Only the owner drives the agent.
    if (source !== 'owner') return
    t.turning = true
    t.over = false
    if (t.yes !== undefined && t.yes === text) {
      t.yes = undefined
      // The answer it was said over goes on being told.
      if (!t.tasks && chat.getSnapshot().isRunning) yield* follow(t, signal)
      return
    }
    const fixed = (words: string) => {
      t.turnLength += words.length
      return words
    }
    // (With tasks, words that were not handled yet stay for the next turn.)
    const answered = (user: string, assistant: string) => {
      chat.record({ user, assistant }, t.sessionId)
      return fixed(assistant)
    }
    const { choice, stop } = text ? hear(t, text) : { choice: false, stop: false }
    if (text && hasVoicePhrase(text, words.autopilotOffPhrases)) {
      setAutopilot(false)
      if (!choice && isVoicePhrase(text, words.autopilotOffPhrases))
        return yield answered(text, words.autopilotOff)
    }
    const s = chat.getSnapshot()
    if (t.tasks) return yield* converse(t, t.tasks, { text, choice, stop, pressed }, signal)
    // A bare "stop" is taken at once: no name is waited for.
    if (stop) {
      t.stops++
      if (!s.isRunning) return
      stopRun(s)
      return yield answered(text, words.stopped)
    }
    let reply: string | undefined
    const act = () => void (reply = give(t, text))
    // Not asked when the assistant waits for an answer of theirs: what comes is it.
    if (participant && !pressed && !s.pendingQuestions.length) {
      const judged = await judge(t, text, act)
      // Another turn began meanwhile: it says what there is to say.
      if (judged === 'dropped' || signal.aborted) return
      // Not for the assistant: it goes on telling of a task under way.
      if (judged === 'kept' && !chat.getSnapshot().isRunning) return
    } else act()
    if (reply !== undefined) return yield fixed(reply)
    yield* follow(t, signal)
  }

  /** The chained answer with background tasks: a fast model's; no `text`: to what was carried. */
  async function* converse(
    t: Talk,
    of: VoiceTasks,
    said: { text: string; choice: boolean; stop: boolean; pressed: boolean },
    signal: AbortSignal,
  ): AsyncGenerator<string> {
    const { text, choice, stop, pressed } = said
    const { hushed } = t
    const waits = of.asked()
    if (!choice && isVoicePhrase(text, words.takeBackPhrases) && takenBack(t, of)) {
      t.asking = text
      if (t.begun.length) yield words.stopped
      return
    }
    if (text) t.begun = []
    if (stop) {
      t.stops++
      t.carried = []
      t.keptAt = undefined
      of.own.mark()
      of.own.forget()
      const going = goingNow(t)
      if (stopsAll(t)) {
        t.asking = text
        of.stopAll()
        if (going) yield words.stopped
        return
      }
    }
    let ask: string | undefined
    let more = !text
    // Only now are they words a task may get; those of an answer are for the question only.
    const act = (as: 'addressed' | 'answer') => {
      t.talkedAt = now()
      if (as === 'addressed') {
        // Taken back by the button while it was judged.
        if (t.hushed !== hushed) return chat.record({ user: text }, t.sessionId)
        more = true
        of.own.heard(text)
        return void t.carried.push({ text, recorded: false })
      }
      // (It may be answered on the screen, or be over, by now.)
      if (of.asked() && !of.answered(text))
        ask = words.chooseOption(waits!.options.map((o) => o.label))
      chat.record({ user: text, ...(ask ? { assistant: ask } : {}) }, t.sessionId)
      of.exchanged(text, ask ?? '')
    }
    // The very words of an option need no judge and no model.
    if (choice) act('answer')
    else if (text && participant && !pressed && !stop) {
      if ((await judge(t, text, act, waits)) === 'dropped') return
    } else if (text) act('addressed')
    // More was said meanwhile: the next turn takes these words along.
    if (signal.aborted) return
    if (ask) yield ask
    // What was given up is not tried again at each word of others.
    if (!t.carried.length || (t.keptAt !== undefined && !more)) return
    t.keptAt = undefined
    t.hushedBefore = hushed
    t.taken = t.carried.splice(0)
    t.asking = t.taken.flatMap((c) => (c.recorded ? [] : [c.text])).join(' ')
    t.called = false
    t.replied = false
    t.acted = 0
    t.started = []
    t.begun = []
    t.besides = false
    t.refused = false
    t.aside = ''
    t.gaveUp = false
    if (!chat.taskHost?.current()) return yield words.notReady
    const asked = new AbortController()
    const cut = () => asked.abort()
    signal.addEventListener('abort', cut, { once: true })
    try {
      const taken = t.taken.map((c) => c.text).join(' ')
      const answer = talkOf!.reply(taken, asked.signal, t.unsaid)
      t.unsaid = undefined
      let reply = await inTime(t, answer, THINKING_MS)
      if (reply === undefined && !signal.aborted) {
        t.aside = words.stillThinking
        if (t.aside) yield `${t.aside}\n`
        reply = await inTime(t, answer, GIVE_UP_MS - THINKING_MS)
      }
      if (signal.aborted || talk !== t) return
      t.replied = true
      if (reply === undefined) {
        asked.abort()
        // What it did is done: only a request nothing was done of is tried again.
        t.gaveUp = !t.acted
        yield t.started.length ? words.startedOnly(t.started) : words.gaveUp(t.gaveUp)
      } else if (t.started.length && !t.besides && !t.refused) {
        // Nothing is done yet, whatever the model says; what it asks back is asked.
        yield [words.onIt(t.started), questionsIn(reply)].filter(Boolean).join(' ')
      } else if (reply.trim()) yield reply
      // Nothing done and nothing said: the model let it pass.
      else if (participant && !pressed && !stop && !t.called) letPass(t, of)
    } catch (err) {
      if (signal.aborted) return
      t.replied = true
      console.error(err)
      yield t.started.length ? words.startedOnly(t.started) : words.failed
    } finally {
      signal.removeEventListener('abort', cut)
    }
  }

  /** What the work gives, or undefined after `ms`. */
  const inTime = async <T>(t: Talk, work: Promise<T>, ms: number): Promise<T | undefined> => {
    let stop = () => {}
    const late = new Promise<undefined>((resolve) => {
      stop = later(t, () => resolve(undefined), ms)
    })
    // Given up or cut: how it fails then is nobody's to hear.
    work.catch(() => {})
    try {
      return await Promise.race([work, late])
    } finally {
      stop()
    }
  }

  /** The person takes back what no turn has answered yet: it stays in the chat, nobody does it. */
  const takeBack = (t: Talk) => {
    const user = t.carried.flatMap((c) => (c.recorded ? [] : [c.text])).join(' ')
    t.carried = []
    t.keptAt = undefined
    t.tasks?.own.mark()
    t.tasks?.own.forget()
    if (user) chat.record({ user }, t.sessionId)
  }

  /**
   * "Never mind", said alone: what they asked just before is not done, and the one task just
   * started from it is stopped. False: there is nothing of the kind, or it is not clear which.
   */
  const takenBack = (t: Talk, of: VoiceTasks): boolean => {
    const begun = of.going().filter(({ id }) => t.begun.includes(id))
    t.begun = []
    const waited = t.carried.length > 0 || t.unjudged.length > 0
    if (begun.length > 1 || !(begun.length || waited)) return false
    t.stops++
    takeBack(t)
    t.begun = begun.map(({ id }) => id).filter((id) => of.stop(id))
    return true
  }

  /**
   * Words that a turn left - it was cut before they were handled, by a noise too or by another
   * phrase - are taken up as soon as nobody speaks.
   */
  const takeUp = (t: Talk) => {
    const s = session.getSnapshot()
    if (
      talk !== t ||
      !chained ||
      !t.tasks ||
      !t.carried.length ||
      t.keptAt !== undefined ||
      t.turning ||
      t.unjudged.length ||
      !listening() ||
      unheard(s) ||
      s.status === 'thinking'
    )
      return
    transport.respond({ text: '', source: 'owner' })
  }

  const takeUpSoon = (t: Talk) => {
    // Not from inside the session's own event; checked again then.
    if (t.carried.length && !t.turning) later(t, () => takeUp(t), 0)
  }

  /** What was said, and what of the answer was heard: messages of the chat. */
  /** `text`: all of the answer; `said`: what was heard of it. */
  const conversed = (t: Talk, said: string, text: string, interrupted: boolean) => {
    const user = t.asking
    t.asking = undefined
    if (!interrupted && !t.over) t.begun = []
    if (user === undefined) return
    // "Still thinking" answers nothing.
    const heard = said.trim()
    const spoken = t.aside.startsWith(heard)
      ? ''
      : heard.startsWith(t.aside)
        ? heard.slice(t.aside.length).trim()
        : heard
    const { gaveUp } = t
    t.aside = ''
    t.gaveUp = false
    const carry = (recorded: boolean) =>
      void t.carried.unshift(...t.taken.map((c) => ({ ...c, recorded: c.recorded || recorded })))
    const back = t.hushed !== t.hushedBefore
    if (gaveUp && !back) {
      if (user) chat.record({ user, assistant: spoken, note: TASKS_NOTE }, t.sessionId)
      carry(true)
      const at = (t.keptAt = now())
      later(t, () => t.keptAt === at && takeBack(t), VOICE_EXCHANGE_MS)
      return
    }
    // Cut before all of it was handled: the next turn answers it too. What a task has of it is not
    // given again. Not when they cut it themselves, by the button, nor when all was handled and
    // only the answer was not heard.
    if (interrupted && !spoken && !back && !(t.replied && t.acted) && t.tasks?.own.left())
      return carry(!user)
    t.tasks?.own.mark()
    t.tasks?.own.forget()
    t.tasks?.exchanged(user, spoken)
    t.unsaid = interrupted ? cutNote(spoken, text.slice(reachOf(text, said))) : undefined
    // Its words may be in the chat already (`beforeRecord`).
    const note = [TASKS_NOTE, t.unsaid].filter(Boolean).join('\n')
    if (user || spoken) chat.record({ user, assistant: spoken, note }, t.sessionId)
  }

  async function* follow(t: Talk, signal: AbortSignal): AsyncGenerator<string> {
    // The message this turn reads: its end is read before the next one, though the change that
    // finishes it may be the one that begins the next.
    let reading: string | undefined
    let failed: string | undefined
    while (!signal.aborted && talk === t) {
      const s = chat.getSnapshot()
      if (s.sessionId !== t.sessionId) return
      const latest = lastAnswer(s.messages)
      const next = latest?.pending && latest.id !== t.cursor.messageId ? latest : undefined
      const message = s.messages.find((m) => m.id === t.cursor.messageId)
      if (message && (!next || reading === message.id)) {
        if (message.pending) reading = message.id
        if (message.error && !message.pending) {
          if (failed !== message.id) {
            failed = message.id
            t.turnLength += words.failed.length
            yield words.failed
            continue
          }
        } else {
          const content = message.written ?? message.content
          const given = t.cursor.given.trimEnd()
          // What was rewritten is a new answer.
          const from = content.startsWith(given) ? given.length : 0
          if (content.length > from && content !== t.cursor.given) {
            const rest = content.slice(from)
            t.cursor.given = content
            t.segments.push({
              messageId: message.id,
              at: from,
              turnAt: t.turnLength,
              length: rest.length,
            })
            t.turnLength += rest.length
            yield rest
            continue
          }
        }
      }
      // The next answer (the first one, or a follow-up run's).
      if (next) {
        if (t.turnLength) {
          t.turnLength += 1
          yield '\n'
        }
        t.cursor = { messageId: next.id, given: '' }
        reading = next.id
        continue
      }
      if (!s.isRunning && !message?.pending) return
      await changed(t, signal)
    }
  }

  /** A chained answer ended: note how far the voice got. */
  const turnEnded = (t: Talk, event: Extract<VoiceSessionEvent, { type: 'agent' }>) => {
    const reach = reachOf(event.text, event.spoken)
    const cut = new Set<string>()
    for (const segment of t.segments) {
      const got = Math.max(0, Math.min(segment.length, reach - segment.turnAt))
      const before = t.cuts.get(segment.messageId)
      if (event.interrupted && got < segment.length) {
        // The voice failed: nobody stopped it, and what it did not say is not cut.
        if (event.error !== undefined || cut.has(segment.messageId)) continue
        cut.add(segment.messageId)
        t.cuts.set(segment.messageId, segment.at + got)
        // Still being written: a later utterance goes on from what was heard. A finished answer
        // is not read again.
        const message = chat.getSnapshot().messages.find((m) => m.id === segment.messageId)
        if (message?.pending && t.cursor.messageId === segment.messageId)
          t.cursor.given = t.cursor.given.slice(0, segment.at + got)
      } else if (before !== undefined && segment.at + segment.length >= before) {
        t.cuts.delete(segment.messageId)
      }
    }
    t.segments = []
    // Not at once: a conversation that ends by itself cuts the voice too, and trims nothing.
    later(t, () => applyCuts(t), 0)
  }

  /** An answer that is written and will not be read on shows what was said of it. */
  const applyCuts = (t: Talk) => {
    for (const [id, at] of t.cuts) {
      // Being read on right now.
      if (t.segments.some((segment) => segment.messageId === id)) continue
      const message = chat.getSnapshot().messages.find((m) => m.id === id)
      if (message?.pending) continue
      t.cuts.delete(id)
      if (message) chat.showSpoken(id, message.content.slice(0, at).trimEnd(), t.sessionId)
    }
  }

  // ── the live model ──

  const keepAnswered = (t: Talk) => {
    const { answered } = t
    t.answered = undefined
    if (!answered) return
    const { user, assistant, unsaid } = answered
    const note = [t.tasks ? TASKS_NOTE : LIVE_NOTE, unsaid].filter(Boolean).join('\n')
    chat.record({ user, assistant, note }, t.sessionId)
  }
  const recordAnswered = (t: Talk, forget = true) => {
    t.stopRecord?.()
    t.stopRecord = undefined
    keepAnswered(t)
    if (forget) t.tasks?.own.forget()
  }

  /** The person's words, as a live model has them too. */
  const liveHeard = (t: Talk, text: string) => {
    // What a task has got is over: what comes now is apart from it.
    if (t.acted) {
      recordAnswered(t, false)
      const user = t.unsent.splice(0, t.acted).join(' ')
      t.acted = 0
      if (user) {
        chat.record({ user }, t.sessionId)
        t.tasks?.exchanged(user, '')
      }
    }
    // What the model did not act on in a while was not for it, unless it is answering just that.
    if (participant && !t.answering && t.unsent.length && now() - t.unsentAt > UNSENT_MS) {
      t.unsent.length = 0
      t.tasks?.overheard()
    }
    // A model that said nothing with `not_for_me` had no turn to end.
    if (!t.answering) t.quiet = false
    const s = chat.getSnapshot()
    // A bare "stop" takes back what was said before it: a call still on its way starts nothing.
    const { stop } = hear(t, text)
    if (t.tasks && (stop || isVoicePhrase(text, words.takeBackPhrases))) {
      t.tasks.own.mark()
      t.tasks.own.forget()
    }
    t.tasks?.own.heard(text)
    t.spoke = true
    t.halted = undefined
    // It is taken at once: neither a name nor the model's call is waited for.
    if (t.tasks) {
      if (stop && goingNow(t) && stopsAll(t)) later(t, () => t.tasks!.stopAll(), 0)
    } else if (s.isRunning && stop) {
      t.halted = Math.max(0, s.messages.length - 1)
      // Not from inside the session's event.
      later(t, () => stopAtOnce(t, text), 0)
      return
    }
    t.unsent.push(text)
    t.unsentAt = now()
  }

  const stopAtOnce = (t: Talk, text: string) => {
    const s = chat.getSnapshot()
    if (s.isRunning) stopRun(s)
    chat.record({ user: text }, t.sessionId)
  }

  /** The live model says what it heard was not said to it: nothing of it is kept or sent. */
  const notForIt = (t: Talk) => {
    t.spoke = false
    // Said over an answer: that answer and what it is to stay.
    if (t.answering && t.saidOver) {
      const over = t.unsent.splice(t.answers).join(' ')
      return over ? keep(over) : undefined
    }
    // Its turn may still say something: that is no answer to record.
    t.quiet = true
    if (t.unsent.length) keep(t.unsent.splice(0).join(' '))
  }

  /** The model answered by itself: recorded unless a `request` call takes the words. */
  const liveTurnEnded = (t: Talk, spoken: string, unsaid: string | undefined) => {
    const said = spoken.trim()
    const { quiet } = t
    t.quiet = false
    if (!said || quiet) return
    if (t.unsent.length) {
      // The one before it is its own exchange.
      recordAnswered(t)
      t.answered = { user: t.unsent.splice(0).join(' '), assistant: said, unsaid }
      t.acted = 0
      t.tasks?.own.mark()
      t.tasks?.exchanged(t.answered.user, said)
    } else if (t.answered) {
      t.answered.assistant += ` ${said}`
      t.answered.unsaid = unsaid
      t.tasks?.exchanged('', said)
    } else return
    t.stopRecord?.()
    t.stopRecord = later(t, () => recordAnswered(t), RECORD_GRACE_MS)
  }

  /** The words of the person for the agent: theirs, never the model's retelling, each once. */
  const takeWords = (t: Talk): string => {
    if (t.unsent.length) {
      recordAnswered(t)
      t.answers = 0
      return t.unsent.splice(0).join(' ')
    }
    // The model said "on it" before it called.
    const said = t.answered?.user ?? ''
    t.stopRecord?.()
    t.stopRecord = undefined
    t.answered = undefined
    return said
  }

  const callsOf = (message: ChatMessage | undefined) =>
    (message?.steps ?? [])
      .flatMap((step) => step.toolCalls)
      .slice(-20)
      .map((call) => ({
        tool: call.name,
        result: call.status === 'calling' ? 'running' : call.ok === false ? 'failed' : 'done',
      }))

  const leftBy = (t: Talk) => t.left ?? chat.getSnapshot().messages

  /** What exactly came of the runs since the chat had `before` messages. */
  const outcomeOf = (t: Talk, before: number) => {
    const answers = leftBy(t)
      .slice(before)
      .filter((m) => m.role === 'assistant')
    const last = answers.at(-1)
    const calls = answers.flatMap(callsOf)
    const done = calls.length ? calls : 'no tool ran'
    if (!last) return { state: 'failed', done, error: 'The task gave nothing back.' }
    if (last.error) return { state: 'failed', done, error: last.content.slice(0, ANSWER_CHARS) }
    const state = last.stopped ? 'stopped' : 'finished'
    return { state, done, answer: last.content.slice(0, ANSWER_CHARS) }
  }

  const statusOf = () => {
    const s = chat.getSnapshot()
    const waiting = s.pendingApprovals.length
      ? 'approval'
      : s.pendingQuestions.length
        ? 'an answer of the person'
        : undefined
    return {
      state: s.isRunning ? 'running' : 'not running',
      ...(waiting ? { waiting_for: waiting } : {}),
      ...(s.isRunning ? { tool_calls_so_far: callsOf(lastAnswer(s.messages)) } : {}),
    }
  }

  /** Until no run of the chat goes; false when the call is not wanted any more. */
  const runOver = async (t: Talk, signal: AbortSignal): Promise<boolean> => {
    while (!signal.aborted && talk === t) {
      // A follow-up run starts in the same task as the one before ends.
      if (!chat.getSnapshot().isRunning) return true
      await changed(t, signal)
    }
    return false
  }

  const autopilotOff = () => {
    setAutopilot(false)
    return { autopilot: 'off', note: 'Every request for approval now waits for the person.' }
  }

  /** What was heard was not said to the agent: not kept, not answered, never a task's. */
  const letPass = (t: Talk, of: VoiceTasks) => {
    if (isStop(of.own.latest()))
      return { ok: false, message: 'They said to stop: that is always for you.' }
    // What a task has got was said to the agent, whatever came after it.
    const got = chained ? '' : t.unsent.splice(0, t.acted).join(' ')
    t.acted = 0
    if (got) chat.record({ user: got }, t.sessionId)
    const passed = chained ? t.asking : t.unsent.join(' ') || t.answered?.user
    // The words before these were answered; without newer ones it is what the model just said.
    if (t.unsent.length) recordAnswered(t)
    t.answered = undefined
    t.unsent = []
    t.asking = undefined
    of.overheard()
    t.silent = true
    if (passed) keep(passed)
    hush(t)
    return { ok: true }
  }

  /** The model's voice, not the app's own words. */
  const hush = (t: Talk) => {
    if (!t.silent) return
    // Not from inside the transport's own callback.
    void Promise.resolve().then(() => {
      const s = session.getSnapshot()
      if (
        talk === t &&
        t.silent &&
        s.status === 'speaking' &&
        !(saying && !sayingId) &&
        !s.approval
      )
        session.interrupt()
    })
  }

  /** A function of a conversation with background tasks, called by either model. */
  const taskCall = async (name: string, args: unknown, signal: AbortSignal) => {
    if (signal.aborted) return { ok: false }
    const t = talk
    if (t) t.called = true
    if (name === 'autopilot_off') {
      if (t) t.besides = true
      return autopilotOff()
    }
    if (name === 'not_for_me' && participant && t?.tasks) return letPass(t, t.tasks)
    const had = chained ? 1 : (t?.unsent.length ?? 0)
    // A live model may say a word before it calls: that turn has not told the result.
    if (t && !chained && name === 'task_result') t.askedIn = t.answering
    const result = await tasks!.execute(name, args, signal)
    if (t && ACTS.includes(name) && result.ok === true) {
      t.acted = chained ? 1 : Math.min(had, t.unsent.length)
      const asked = name === 'task_start' && t.tasks?.askedOf(result.id)
      if (asked) t.started.push(asked)
      if (chained && name === 'task_start' && result.id) t.begun.push(result.id)
    }
    if (t && name !== 'task_start') t.besides = true
    // (That a task has that part already is nothing to tell of.)
    else if (t && result.error !== 'already-given') t.refused = result.ok !== true
    return result
  }

  const onCall = async (t: Talk, call: { id: string; name: string; arguments: unknown }) => {
    const controller = new AbortController()
    t.calls.set(call.id, controller)
    const { signal } = controller
    // Not from inside the transport's own callback.
    await Promise.resolve()
    // Only reached while the call is wanted: a cancelled one, or one of an ended conversation,
    // returns before.
    const reply = (output: unknown) => {
      t.calls.delete(call.id)
      session.sendFunctionResult(call.id, output)
    }
    if (talk !== t || signal.aborted) return
    if (t.tasks) {
      const result = await taskCall(call.name, call.arguments, signal)
      if (talk !== t || signal.aborted) return
      // As below: an answer to it would be spoken to.
      if (call.name === 'not_for_me' && t.silent && !silentAnswers) t.calls.delete(call.id)
      else reply(result)
      return
    }
    const s = chat.getSnapshot()
    const halt = async () => {
      // Stopped already, when "stop" was heard: what came of it is what is told.
      const { halted } = t
      t.halted = undefined
      if (halted === undefined && !s.isRunning) return reply({ state: 'nothing running' })
      const before = halted ?? Math.max(0, s.messages.length - 1)
      if (s.isRunning) stopRun(s)
      if (await runOver(t, signal)) reply(outcomeOf(t, before))
    }
    switch (call.name) {
      case 'not_for_me':
        // Silently. Above `minimal` thinking Google takes no scheduling, and an answer would be
        // spoken to: then it gets none.
        if (silentAnswers) return reply({ state: 'ignored' })
        t.calls.delete(call.id)
        return
      case 'status':
        t.spoke = false
        return reply(statusOf())
      case 'autopilot_off':
        return reply(autopilotOff())
      case 'stop':
        // Only on fresh words of the person: a model does not stop a task on its own.
        if (!t.spoke)
          return reply({ state: 'not stopped', reason: 'The person has not said to stop.' })
        if (!isChoice(t, t.unsent.join(' ') || (t.answered?.user ?? ''))) return halt()
      // Those words answer the question that waits.
      // falls through
      case 'request': {
        t.spoke = false
        // A "stop" taken at once: this call is of it, not of the words before it.
        if (t.halted !== undefined) return halt()
        const said = takeWords(t)
        if (!said)
          return reply(
            s.pendingApprovals.length
              ? { state: 'waiting for approval', note: 'The app asks the person itself.' }
              : { state: 'not started', reason: 'The person has said nothing new.' },
          )
        if (!isChoice(t, said) && isStop(said)) {
          chat.record({ user: said }, t.sessionId)
          return halt()
        }
        const question = s.pendingQuestions[0]
        if (question) {
          const answer = answerOf(question, said)
          if (!answer)
            return reply({
              state: 'waiting for an answer',
              question: question.question,
              options: question.options.map((o) => o.label),
            })
          chat.answerQuestion(question.id, answer)
          return reply({ state: 'running', note: 'The answer was passed to the task.' })
        }
        if (s.isRunning) {
          if (steer(s, said))
            return reply({
              state: 'running',
              note: 'Passed to the task under way. It has not finished.',
            })
          chat.record({ user: said }, t.sessionId)
          return reply({ state: 'not passed', reason: 'The task did not take the words.' })
        }
        if (!s.isReady) {
          chat.record({ user: said }, t.sessionId)
          return reply({ state: 'not started', reason: 'The agent is not ready.' })
        }
        const before = s.messages.length
        void chat.run(said, KEPT).catch(() => {})
        if (!chat.getSnapshot().isRunning) {
          chat.record({ user: said }, t.sessionId)
          return reply({
            state: 'failed',
            error: chat.getSnapshot().error ?? 'The task could not be started.',
          })
        }
        if (await runOver(t, signal)) reply(outcomeOf(t, before))
        return
      }
      default:
        return reply({ error: 'There is no such function.' })
    }
  }

  // ── the session ──

  const onChat = (t: Talk) => {
    if (talk !== t) return
    const s = chat.getSnapshot()
    // Another conversation is in view, or this one was cleared (a new, empty transcript).
    if (s.sessionId !== t.sessionId || (s.messages !== t.messages && s.messages.length === 0))
      return end(t, 'left')
    t.messages = s.messages
    if (s.chatLanguage !== t.language) {
      t.language = s.chatLanguage
      session.languageChanged()
    }
    t.left = s.isRunning ? undefined : (t.left ?? s.messages)
    session.setWorking(
      s.isRunning ||
        s.pendingApprovals.length > 0 ||
        s.pendingQuestions.length > 0 ||
        !!t.tasks?.going().length ||
        s.subagents.some((a) => a.status === 'running'),
    )
    for (const wake of [...t.waiting]) wake()
    applyCuts(t)
    approvalsStep(t)
    questionsStep(t)
    newsStep(t)
    publish()
  }

  const tick = (t: Talk) => {
    // A disposed chat tells nobody.
    if (chat.disposed) return end(t, 'left')
    seconds = Math.floor((now() - t.startedAt) / 1000)
    publish()
    later(t, () => tick(t), 1000)
  }

  const onEvent = (event: VoiceSessionEvent) => {
    const t = talk
    if (t) {
      switch (event.type) {
        case 'started':
          t.startedAt = now()
          tick(t)
          onChat(t)
          break
        case 'user':
          heard = event.text
          // The next words: what was not for the assistant before them is gone.
          overheard = undefined
          t.tasks?.unconveyed()
          t.hearings++
          if (t.current) t.current.spoke = true
          if (event.source === 'owner') {
            t.began = event.at
            if (!event.forApproval) t.silent = false
            // A clear phrase works also when no model calls for it (the chain's own words are
            // read in `respond`).
            if (!chained || event.forApproval) {
              if (hasVoicePhrase(event.text, words.autopilotOffPhrases)) setAutopilot(false)
            }
            if (!event.forApproval) {
              if (yesToRequest(t, event.text)) {
                // Never a word for the run.
                if (chained) t.yes = event.text
                later(t, () => askAgain(t), 0)
              } else if (!chained) liveHeard(t, event.text)
            } else {
              hearStop(event.text)
              if (isStop(event.text)) {
                const all = stopsAll(t) && !!t.tasks && goingNow(t) > 1
                later(t, stopByReply.bind(undefined, t, event.text, t.current?.taskId, all), 0)
              }
            }
          }
          publish()
          break
        case 'barge-in':
          if (t.current) {
            t.current.spoke = true
            t.current.wake?.()
          }
          break
        case 'agent':
          if (event.id === sayingId) saying = ''
          if (event.id === t.answering) t.answering = undefined
          if (!event.interrupted) heard = ''
          if (event.spoken.trim()) t.talkedAt = now()
          t.turning = false
          if (t.announcing && event.id === t.announcing.id) {
            const { news } = t.announcing
            t.announcing = undefined
            const said = event.spoken.trim()
            if (said) told(t, said, news)
            else {
              t.telling = undefined
              news.back()
            }
            publish()
            // What ended meanwhile, or what was not heard.
            newsStep(t)
            break
          }
          // The answer that says a result which was read for them.
          if (event.spoken.trim() && event.id !== t.askedIn) t.tasks?.conveyed()
          if (event.id === t.askedIn) t.askedIn = undefined
          // (Not said for want of a voice is not cut: asked again it would fail again.)
          if (chained && t.tasks) {
            const cut = event.interrupted && event.error === undefined
            conversed(t, event.spoken, event.text, cut)
          } else if (chained) turnEnded(t, event)
          else {
            const cut = event.interrupted && event.error === undefined
            const rest = cut ? event.text.slice(reachOf(event.text, event.spoken)) : ''
            liveTurnEnded(t, event.spoken, cutNote(event.spoken, rest))
          }
          publish()
          break
        case 'function-call':
          // At once: its turn may end before anything else is done.
          if (participant && !t.tasks && event.name === 'not_for_me') notForIt(t)
          void onCall(t, event)
          break
        case 'function-call-cancelled':
          t.calls.get(event.id)?.abort()
          t.calls.delete(event.id)
          break
        case 'closing': {
          const text = event.reason === 'silence' ? words.silence : words.maxDuration
          if (text) {
            saying = text
            event.say(text)
            publish()
          }
          break
        }
        case 'ended':
          finish(t, t.why ?? event.reason, event.error)
          break
      }
    }
    safely(() => options.onEvent?.(event))
  }

  const finish = (t: Talk, reason: VoiceChatCloseReason, error?: unknown) => {
    if (talk !== t) return
    talk = undefined
    t.unsubscribe()
    for (const stop of [...t.timers]) stop()
    t.current?.wake?.()
    t.current = undefined
    for (const controller of t.calls.values()) controller.abort()
    t.calls.clear()
    for (const wake of [...t.waiting]) wake()
    // A cleared conversation gets nothing more.
    if (!(reason === 'left' && chat.getSnapshot().sessionId === t.sessionId)) {
      recordAnswered(t)
      const user = t.unsent.splice(0).join(' ')
      const cut = t.carried.splice(0).flatMap((c) => (c.recorded ? [] : [c.text]))
      if (cut.length) chat.record({ user: cut.join(' ') }, t.sessionId)
      // Words nothing showed to be for the assistant are not kept.
      if (user && !participant) chat.record({ user }, t.sessionId)
    }
    const cleared = reason === 'left' && chat.getSnapshot().sessionId === t.sessionId
    t.telling?.back(false)
    t.tasks?.left(t.sessionId, cleared || (disposing && !t.tasks.hosted))
    t.release()
    if (active === t.replace) active = undefined
    session.setWorking(false)
    closed = { reason, ...(error === undefined ? {} : { error }) }
    seconds = 0
    heard = ''
    saying = ''
    level = 0
    overheard = undefined
    publish()
  }

  const end = (t: Talk, why: VoiceChatCloseReason) => {
    if (talk !== t) return
    t.why = why
    session.stop()
    finish(t, why)
  }

  // ── what was overheard, sent after all ──

  /** To a live conversation: the model is not asked again; the agent's answer is said. */
  const deliver = async (t: Talk, text: string) => {
    if (t.tasks) {
      chat.record({ user: text }, t.sessionId)
      if (!(await t.tasks.sent(text))) void say(words.failed)
      return
    }
    const { isRunning, messages } = chat.getSnapshot()
    const reply = give(t, text)
    if (reply !== undefined) return void say(reply)
    // A task already under way is told of by whoever waits for it.
    if (isRunning || !(await runOver(t, new AbortController().signal))) return
    const last = lastAnswer(leftBy(t).slice(messages.length))
    if (last && !last.stopped) void say(last.error ? words.failed : speakableText(last.content))
  }

  const sendOverheard = (id: string): boolean => {
    const t = talk
    if (!t || overheard?.id !== id || session.getSnapshot().closing) return false
    const { text } = overheard
    overheard = undefined
    publish()
    if (chained) {
      t.pressed = text
      transport.respond({ text, source: 'owner' })
    } else void deliver(t, text)
    return true
  }

  // ── the transport ──

  const metered = (input: VoiceInput): VoiceInput => ({
    ...input,
    detector: {
      start: (onFrame, onError) =>
        input.detector.start((frame) => {
          hearLevel(frame.level ?? (frame.speech ? 1 : 0))
          onFrame(frame)
        }, onError),
      stop: () => input.detector.stop(),
    },
  })

  const meteredAudio = (audio: GeminiLiveAudio): GeminiLiveAudio => ({
    open: ({ onAudio, onLost }) =>
      audio.open({
        onAudio: (pcm) => {
          let sum = 0
          for (const v of pcm) sum += v * v
          hearLevel(levelOfRms(Math.sqrt(sum / (pcm.length || 1)) / 0x8000))
          onAudio(pcm)
        },
        onLost,
      }),
    play: (pcm) => audio.play(pcm),
    playedMs: () => audio.playedMs(),
    silence: () => audio.silence(),
    ...(audio.fadeOut ? { fadeOut: (ms: number) => audio.fadeOut!(ms) } : {}),
    ...(audio.decode ? { decode: (blob: Blob) => audio.decode!(blob) } : {}),
    close: () => audio.close(),
  })

  /** The language the chat in view has of its own, as the conversation hears it. */
  const chatLanguage = () => chat.getSnapshot().chatLanguage

  const transportOf = (of?: VoiceTasks): VoiceTransport => {
    if (options.transport.kind === 'chain') {
      const { kind: _, inputs, lang, ...chain } = options.transport
      const many = [inputs].flat() as VoiceInput[]
      return createChainedTransport({
        now: options.now,
        setTimer: options.setTimer,
        ...chain,
        lang: langOfChat(lang, chatLanguage),
        inputs: many.map(metered),
        respond,
      })
    }
    const { kind, createAudio, instructions, ...live } = options.transport
    const deviceAudio =
      kind === 'openai-realtime' ? createOpenAIRealtimeAudio : createGeminiLiveAudio
    const all = {
      now: options.now,
      setTimer: options.setTimer,
      ...live,
      lang: langOfChat(live.lang, chatLanguage),
      createAudio: () => meteredAudio(createAudio ? createAudio() : deviceAudio(live)),
      // Read at every connection: the name of the moment.
      get instructions() {
        const own =
          options.liveInstructions ??
          (of ? undefined : liveInstructions(assistantName, participant))
        return [own, of?.prompt(participant), instructions].filter(Boolean).join('\n\n')
      },
      functions: of
        ? [
            ...(kind === 'gemini-live' ? geminiFunctionsOf : jsonSchemaFunctionsOf)(of.tools),
            ...(participant ? [LET_PASS] : []),
          ]
        : participant
          ? PARTICIPANT_FUNCTIONS
          : LIVE_FUNCTIONS,
    }
    // Which options go with which kind is lost above.
    if (kind === 'openai-realtime')
      return createOpenAIRealtimeTransport(all as OpenAIRealtimeTransportOptions)
    if (kind === 'gemini-duplex')
      return createGeminiDuplexTransport(all as GeminiDuplexTransportOptions)
    return createGeminiLiveTransport(all as GeminiLiveTransportOptions)
  }
  const live = options.transport
  // The duplex model has no scheduling at all.
  const silentAnswers =
    live.kind === 'gemini-live'
      ? !live.thinkingLevel || live.thinkingLevel === 'minimal'
      : live.kind !== 'gemini-duplex'

  /** The live transport is told its functions when it is made: made anew when these change. */
  const liveTransport = (): VoiceTransport => {
    let made = transportOf()
    let of: VoiceTasks | undefined
    return {
      open: (handlers, context) => {
        if (of !== talk?.tasks) made = transportOf((of = talk?.tasks))
        return made.open(handlers, context)
      },
      close: () => made.close(),
      respond: (utterance) => made.respond(utterance),
      say: (text, said) => made.say(text, said),
      languageChanged: () => made.languageChanged?.(),
      // The realtime transport's alone: with another the app's own words are said.
      ...(made.announce
        ? {
            announce: (note: string) => made.announce!(note),
            note: (text: string) => made.note?.(text),
          }
        : {}),
      ask: (text, context) => made.ask(text, context),
      hold: (on) => made.hold(on),
      interrupt: () => made.interrupt(),
      sendFunctionResult: (id, output) => made.sendFunctionResult?.(id, output),
    }
  }

  const transport = chained ? transportOf() : liveTransport()
  const session = createVoiceSession({
    transport,
    approvals: options.approvals,
    silenceTimeoutMs: options.silenceTimeoutMs,
    maxDurationMs: options.maxDurationMs,
    goodbyeMs: options.goodbyeMs,
    now: options.now,
    setTimer: options.setTimer,
    onEvent,
    onPartial: ({ from, id, text }) => {
      if (from === 'user') {
        heard = text
        if (talk?.answering) talk.saidOver = true
      } else {
        saying = text
        sayingId = id
        if (talk && talk.answering !== id) {
          talk.answering = id
          talk.answers = talk.unsent.length
          talk.saidOver = false
        }
      }
      publish()
    },
  })

  // ── background tasks ──

  /** The tasks this conversation can have, or none: then the chat has one run at a time. */
  const tasksNow = (): VoiceTasks | undefined => {
    const host = chat.taskHost
    if (options.tasks === false || !host) return undefined
    tasks ??= createVoiceTasks({
      chat,
      host,
      options: options.tasks ?? {},
      assistantName: () => assistantName,
      words,
      now,
      judged: chained || !participant,
      answerOf,
      // (The chain's model is told at the start of each turn.)
      know: (note) => {
        if (talk && !chained) session.note(note)
      },
      beforeRecord: () => {
        if (!talk) return
        keepAnswered(talk)
        // The answer is still being said: the words that began the task go before its end.
        if (chained && talk.called && talk.asking) {
          chat.record({ user: talk.asking }, talk.sessionId)
          talk.tasks?.exchanged(talk.asking, '')
          talk.asking = ''
        }
      },
      onChange: () => {
        if (talk) onChat(talk)
        else publish()
      },
    })
    if (!tasks || (chained && !tasks.canTalk())) return undefined
    talkOf ??= createTaskTalk({
      host,
      tasks,
      fast: (options.tasks ?? {}).fast,
      chat: () => chat.getSnapshot(),
      call: taskCall,
      assistantName: () => assistantName,
    })
    return tasks
  }

  let wasHearing = false
  const unsubscribeSession = session.subscribe(() => {
    const t = talk
    const s = session.getSnapshot()
    // New words: what was heard before is over.
    if (t && s.hearing && !wasHearing) heard = ''
    if (t?.current && unheard(s)) {
      t.current.spoke = true
      t.current.wake?.()
    }
    if (t?.turning && s.hearing) t.over = true
    wasHearing = s.hearing
    if (t) {
      hush(t)
      if (t.tasks) questionsStep(t)
      newsStep(t)
      takeUpSoon(t)
    }
    publish()
  })
  publish()

  return {
    getSnapshot: () => snapshot!,
    subscribe(listener) {
      if (disposed) return () => {}
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    async start() {
      if (disposed) throw new Error('The voice chat is disposed')
      if (talk) throw new Error('The voice conversation is already running')
      if (chat.disposed) throw new Error('The chat is disposed')
      // Another conversation lets the microphone go first.
      active?.()
      const s = chat.getSnapshot()
      const several = tasksNow()
      const release = chat.askAboutWrites()
      const t: Talk = {
        sessionId: s.sessionId,
        messages: s.messages,
        language: s.chatLanguage,
        startedAt: now(),
        replace: () => end(t, 'replaced'),
        release: release ?? (() => {}),
        decides: !!release,
        unsubscribe: () => {},
        timers: new Set(),
        waiting: new Set(),
        handled: new Set(),
        askedAgain: new Set(),
        asked: new Set(),
        earlier: new Set(s.pendingApprovals.map((a) => a.id)),
        began: 0,
        cursor: { messageId: '', given: '' },
        segments: [],
        turnLength: 0,
        cuts: new Map(),
        unsent: [],
        answers: 0,
        saidOver: false,
        unsentAt: now(),
        spoke: false,
        quiet: false,
        carried: [],
        hushed: 0,
        hushedBefore: 0,
        aside: '',
        taken: [],
        started: [],
        begun: [],
        acted: 0,
        talkedAt: -Infinity,
        passed: [],
        calls: new Map(),
        ...(several ? { tasks: several } : {}),
        hearings: 0,
        stops: 0,
        judged: Promise.resolve(),
        unjudged: [],
      }
      talk = t
      several?.begin(s.messages)
      active = t.replace
      closed = undefined
      t.unsubscribe = chat.subscribe(() => onChat(t))
      // In this very task: the browser counts the tap only so long.
      const opening = session.start()
      publish()
      try {
        await opening
      } catch (err) {
        finish(t, 'error', err)
        throw err
      }
    },
    stop() {
      if (talk) end(talk, 'stopped')
    },
    stopTask: (id) => !disposed && !!tasks?.stop(id, true),
    interrupt() {
      if (talk) {
        talk.hushed++
        if (talk.carried.length) takeBack(talk)
      }
      session.interrupt()
    },
    setAutopilot,
    sendOverheard,
    setAssistantName(name) {
      if (disposed) return
      assistantName = cleanAssistantName(name)
      publish()
    },
    dispose() {
      if (disposed) return
      disposing = true
      if (talk) end(talk, 'stopped')
      disposed = true
      unsubscribeSession()
      session.dispose()
      tasks?.dispose()
      listeners.clear()
    },
  }
}
