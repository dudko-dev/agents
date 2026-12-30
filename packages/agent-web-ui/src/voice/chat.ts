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
import { voiceAutopilotStep, VOICE_UNDOABLE_TOOLS } from './autopilot.js'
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
  | 'agent'
  | 'disposed'
>

/** How the conversation hears and speaks; see `voiceWays` for which a host can offer. */
export type VoiceChatTransport =
  | ({ kind: 'chain' } & Omit<ChainedTransportOptions, 'respond'>)
  | ({ kind: 'gemini-live' } & Omit<GeminiLiveTransportOptions, 'functions'>)

export interface VoiceChatOptions {
  chat: VoiceChatController
  /** With `gemini-live`, `instructions` are added to the conversation's own. */
  transport: VoiceChatTransport
  /**
   * Autopilot in the conversation (default true): a call that can be undone runs, one that cannot
   * is announced and runs after `announceMs` unless the owner speaks. Off: every request is asked.
   * The chat's own `approvalMode` is not changed, and a stricter one is kept. Always off with an
   * agent on a server: its policy raised the request, a person answers it.
   */
  autopilot?: boolean
  /** The wait after an announcement (default 4000). */
  announceMs?: number
  /**
   * Whether a call can be undone (default: the workspace's `fs_write` and `fs_delete` of an agent
   * in the page). Asked only of writes; `false` for anything you do not know.
   */
  undoable?: (call: ApprovalView) => boolean
  /** Approvals by voice. Without `read` only the card allows. */
  approvals?: VoiceApprovalOptions
  /** See `createVoiceSession`. */
  silenceTimeoutMs?: number
  maxDurationMs?: number
  goodbyeMs?: number
  /** What is said and listened for, in the person's language (default English). */
  words?: Partial<VoiceChatWords>
  /** Instead of the default system instruction of the live model. */
  liveInstructions?: string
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
  /** Why the last conversation ended; absent while one goes. */
  readonly closed: { reason: VoiceChatCloseReason; error?: unknown } | undefined
}

export interface VoiceChat {
  getSnapshot: () => VoiceChatSnapshot
  subscribe: (listener: () => void) => () => void
  /** Call it from the person's tap. Ends another conversation of the page first. */
  start: () => Promise<void>
  /** End the conversation; a run under way goes on in the chat. */
  stop: () => void
  /** Stop what is being said. */
  interrupt: () => void
  /** The person's button, the only way to switch it on. */
  setAutopilot: (on: boolean) => void
  dispose: () => void
}

export const VOICE_ANNOUNCE_MS = 4000
/** Speech is noticed a moment after it begins: waited for on top of `announceMs`. */
const DETECTION_LAG_MS = 700
/** A live model may call a function a moment after it has answered. */
const RECORD_GRACE_MS = 2000
/** The most of an answer given back to the live model. */
const ANSWER_CHARS = 2000
/** The level meter changes no more often than this. */
const LEVEL_MS = 100

/** Added to the memory under an answer no run made. */
const LIVE_NOTE = '(Said aloud in a voice conversation; no tool ran for this answer.)'

const LIVE_INSTRUCTIONS = `You are the voice of an app's assistant. You do not do tasks yourself: the app's agent does them, through your functions.
- When the person asks for anything to be done, looked up, written or changed, or answers a question of the app, call request. It passes on their own words. Say briefly that you are on it.
- Report only what a function's result says. Never say something was done, sent, saved, changed or found unless a result says so. While the state is "running", say it is still running. If it failed or was stopped, say exactly that.
- When asked how it is going, call status. When asked to stop or cancel the task, call stop. When the person wants to be asked before changes, call autopilot_off.
- The app itself asks for and takes approvals. Never say an action is allowed, and never approve anything.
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

/** The request being handled. */
interface Current {
  id: string
  stage: VoiceChatApproval['stage']
  name: string
  input: unknown
  /** Somebody spoke since its announcement began, or may have, unheard. */
  spoke: boolean
  /** End the wait now. */
  wake?: () => void
}

/** A part of a chained answer that came from a message of the chat. */
interface Segment {
  messageId: string
  /** Where it begins in the message, and in the turn's text. */
  at: number
  turnAt: number
  length: number
}

/** What one conversation holds. */
interface Talk {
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
  current?: Current
  // ── the chain ──
  /** The message being read aloud, and what of it was given to the voice. */
  cursor: { messageId: string; given: string }
  segments: Segment[]
  turnLength: number
  /** Answers the voice was cut on: how much of each was heard. */
  cuts: Map<string, number>
  // ── the live model ──
  /** The person's words no run got and no answer was recorded for. */
  unsent: string[]
  /** Words the model answered by itself, a moment before they are recorded. */
  answered?: { user: string; assistant: string }
  stopRecord?: () => void
  /** The person has spoken since the model last had words for the agent or asked its status. */
  spoke: boolean
  calls: Map<string, AbortController>
}

/** The conversation that goes on in this page: one microphone, one at a time. */
let active: (() => void) | undefined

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
const answerOf = (question: PendingQuestion, words: string): AskUserAnswer | undefined => {
  const exact = question.options.filter((o) => isVoicePhrase(words, [o.label]))
  if (exact.length === 1) return { choice: [exact[0].label] }
  if (question.multiple) {
    const parts = words.split(/\s*(?:,|;|\band\b)\s*/i).filter(Boolean)
    const picked = parts.map((part) => question.options.find((o) => isVoicePhrase(part, [o.label])))
    if (parts.length > 1 && picked.every(Boolean))
      return { choice: [...new Set(picked.map((o) => o!.label))] }
  }
  return question.allowOther ? { other: words } : undefined
}

export const createVoiceChat = (options: VoiceChatOptions): VoiceChat => {
  const { chat } = options
  const words: VoiceChatWords = { ...DEFAULT_VOICE_CHAT_WORDS, ...options.words }
  const now = options.now ?? (() => performance.now())
  const setTimer =
    options.setTimer ??
    ((run: () => void, ms: number) => {
      const timer = setTimeout(run, ms)
      return () => clearTimeout(timer)
    })
  const announceMs = options.announceMs ?? VOICE_ANNOUNCE_MS
  const chained = options.transport.kind === 'chain'
  const listeners = new Set<() => void>()
  let talk: Talk | undefined
  let disposed = false
  let autopilot = options.autopilot ?? true
  let seconds = 0
  let heard = ''
  let saying = ''
  let sayingId = ''
  let level = 0
  let levelAt = -Infinity
  let approval: VoiceChatApproval | undefined
  let closed: VoiceChatSnapshot['closed']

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
      closed,
    }
    const keys = Object.keys(state) as (keyof VoiceChatSnapshot)[]
    if (snapshot && keys.every((key) => state[key] === snapshot![key])) return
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
      undoable: undoable(request),
      earlier: t.earlier.has(request.id),
    })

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
    const current: Current = {
      id: next.id,
      name: next.name,
      input: next.input,
      stage: stepOf(t, next) === 'announce' ? 'announcing' : 'asking',
      spoke: unheard(session.getSnapshot()),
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

  /** Say what is about to happen, wait, and allow it only if nobody spoke. */
  const announce = async (t: Talk, current: Current, request: ApprovalView) => {
    const still = () => talk === t && t.current === current
    if (!still()) return
    if (!current.spoke && autopilot) {
      const said = await say(words.announce(words.describe(request)))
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
    if (current.spoke || !autopilot) return ask(t, current, request)
    t.current = undefined
    publish()
    chat.approve(request.id)
    approvalsStep(t)
  }

  /** The card and a spoken yes, whichever answers first. */
  const ask = async (t: Talk, current: Current, request: ApprovalView) => {
    const still = () => talk === t && t.current === current
    if (!still() || !listening()) return
    current.stage = 'asking'
    publish()
    // A server's skill is read before it is allowed: the card shows it, a voice cannot.
    if (!options.approvals?.read || request.skill) return void say(words.onScreen)
    const action = words.describe(request)
    const result = await session.requestApproval({
      id: request.id,
      question: ({ code }) => words.mayI(action, code),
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
      void say(words.onScreen)
    }
  }

  const questionsStep = (t: Talk) => {
    if (talk !== t || !listening()) return
    const question = chat.getSnapshot().pendingQuestions[0]
    if (!question || t.asked.has(question.id)) return
    t.asked.add(question.id)
    const labels = question.options.map((o) => o.label)
    later(t, () => void say(words.question(question.question, labels)), 0)
  }

  // ── what the person says ──

  /** Another tab's run of this conversation is steered and stopped there. */
  const following = (s: AgentControllerSnapshot) => !!s.remote?.running
  const steer = (s: AgentControllerSnapshot, text: string) =>
    following(s) ? chat.sendRemote(text) : chat.send(text)
  const stopRun = (s: AgentControllerSnapshot) => (following(s) ? chat.stopRemote() : chat.stop())

  /** What an utterance that answered a question for approval also says: "stop". */
  const stopByReply = (t: Talk, text: string) => {
    const s = chat.getSnapshot()
    if (!s.isRunning) return
    stopRun(s)
    chat.record({ user: text, assistant: words.stopped }, t.sessionId)
    void say(words.stopped)
  }

  /** The chained answer: the text of the chat's answer as it is written. */
  async function* respond(
    text: string,
    { source, signal }: { source: 'owner' | 'other'; signal: AbortSignal },
  ): AsyncGenerator<string> {
    const t = talk
    if (!t) return
    t.segments = []
    t.turnLength = 0
    // Only the owner drives the agent.
    if (source !== 'owner') return
    const fixed = (words: string) => {
      t.turnLength += words.length
      return words
    }
    const answered = (user: string, assistant: string) => {
      chat.record({ user, assistant }, t.sessionId)
      return fixed(assistant)
    }
    if (hasVoicePhrase(text, words.autopilotOffPhrases)) {
      setAutopilot(false)
      if (isVoicePhrase(text, words.autopilotOffPhrases))
        return yield answered(text, words.autopilotOff)
    }
    const s = chat.getSnapshot()
    if (isVoicePhrase(text, words.stopPhrases)) {
      if (!s.isRunning) return
      stopRun(s)
      return yield answered(text, words.stopped)
    }
    const question = s.pendingQuestions[0]
    if (question) {
      const answer = answerOf(question, text)
      // A re-ask is the voice's own: recorded, it would land after the run's answer.
      if (!answer) return yield fixed(words.chooseOption(question.options.map((o) => o.label)))
      chat.answerQuestion(question.id, answer)
    } else if (s.isRunning) {
      if (!steer(s, text)) return yield answered(text, words.notReady)
    } else {
      if (!s.isReady) return yield answered(text, words.notReady)
      void chat.run(text).catch(() => {})
      // Refused at once (too many chats answer at once, say): what was said stays in the chat.
      if (!chat.getSnapshot().isRunning) return yield answered(text, words.failed)
    }
    yield* follow(t, signal)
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
        if (cut.has(segment.messageId)) continue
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

  const recordAnswered = (t: Talk) => {
    t.stopRecord?.()
    t.stopRecord = undefined
    const answered = t.answered
    t.answered = undefined
    if (answered) chat.record({ ...answered, note: LIVE_NOTE }, t.sessionId)
  }

  /** The model answered by itself: recorded unless a `request` call takes the words. */
  const liveTurnEnded = (t: Talk, spoken: string) => {
    const said = spoken.trim()
    if (!said) return
    if (t.unsent.length) {
      // The one before it is its own exchange.
      recordAnswered(t)
      t.answered = { user: t.unsent.splice(0).join(' '), assistant: said }
    } else if (t.answered) t.answered.assistant += ` ${said}`
    else return
    t.stopRecord?.()
    t.stopRecord = later(t, () => recordAnswered(t), RECORD_GRACE_MS)
  }

  /** The words of the person for the agent: theirs, never the model's retelling, each once. */
  const takeWords = (t: Talk): string => {
    if (t.unsent.length) {
      recordAnswered(t)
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

  /** What exactly came of the runs since the chat had `before` messages. */
  const outcomeOf = (before: number) => {
    const answers = chat
      .getSnapshot()
      .messages.slice(before)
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

  const onCall = async (t: Talk, call: { id: string; name: string }) => {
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
    const s = chat.getSnapshot()
    const halt = async () => {
      if (!s.isRunning) return reply({ state: 'nothing running' })
      const before = Math.max(0, s.messages.length - 1)
      stopRun(s)
      if (await runOver(t, signal)) reply(outcomeOf(before))
    }
    switch (call.name) {
      case 'status':
        t.spoke = false
        return reply(statusOf())
      case 'autopilot_off':
        setAutopilot(false)
        return reply({
          autopilot: 'off',
          note: 'Every request for approval now waits for the person.',
        })
      case 'stop':
        // Only on fresh words of the person: a model does not stop a task on its own.
        if (!t.spoke)
          return reply({ state: 'not stopped', reason: 'The person has not said to stop.' })
        return halt()
      case 'request': {
        t.spoke = false
        const said = takeWords(t)
        if (!said)
          return reply({ state: 'not started', reason: 'The person has said nothing new.' })
        if (isVoicePhrase(said, words.stopPhrases)) {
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
        void chat.run(said).catch(() => {})
        if (!chat.getSnapshot().isRunning) {
          chat.record({ user: said }, t.sessionId)
          return reply({
            state: 'failed',
            error: chat.getSnapshot().error ?? 'The task could not be started.',
          })
        }
        if (await runOver(t, signal)) reply(outcomeOf(before))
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
    session.setWorking(
      s.isRunning ||
        s.pendingApprovals.length > 0 ||
        s.pendingQuestions.length > 0 ||
        s.subagents.some((a) => a.status === 'running'),
    )
    for (const wake of [...t.waiting]) wake()
    applyCuts(t)
    approvalsStep(t)
    questionsStep(t)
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
          if (t.current) t.current.spoke = true
          if (event.source === 'owner') {
            // A clear phrase works also when no model calls for it (the chain's own words are
            // read in `respond`).
            if (!chained || event.forApproval) {
              if (hasVoicePhrase(event.text, words.autopilotOffPhrases)) setAutopilot(false)
            }
            if (!event.forApproval) {
              if (!chained) {
                t.unsent.push(event.text)
                t.spoke = true
              }
            } else if (isVoicePhrase(event.text, words.stopPhrases))
              later(t, () => stopByReply(t, event.text), 0)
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
          if (!event.interrupted) heard = ''
          if (chained) turnEnded(t, event)
          else liveTurnEnded(t, event.spoken)
          publish()
          break
        case 'function-call':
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
      if (user) chat.record({ user }, t.sessionId)
    }
    t.release()
    if (active === t.replace) active = undefined
    session.setWorking(false)
    closed = { reason, ...(error === undefined ? {} : { error }) }
    seconds = 0
    heard = ''
    saying = ''
    level = 0
    publish()
  }

  const end = (t: Talk, why: VoiceChatCloseReason) => {
    if (talk !== t) return
    t.why = why
    session.stop()
    finish(t, why)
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
    ...(audio.decode ? { decode: (blob: Blob) => audio.decode!(blob) } : {}),
    close: () => audio.close(),
  })

  const transportOf = (): VoiceTransport => {
    if (options.transport.kind === 'chain') {
      const { kind: _, inputs, ...chain } = options.transport
      const many = [inputs].flat() as VoiceInput[]
      return createChainedTransport({
        now: options.now,
        ...chain,
        inputs: many.map(metered),
        respond,
      })
    }
    const { kind: _, createAudio, instructions, ...live } = options.transport
    return createGeminiLiveTransport({
      now: options.now,
      setTimer: options.setTimer,
      ...live,
      createAudio: () => meteredAudio(createAudio ? createAudio() : createGeminiLiveAudio(live)),
      instructions: [options.liveInstructions ?? LIVE_INSTRUCTIONS, instructions]
        .filter(Boolean)
        .join('\n\n'),
      functions: LIVE_FUNCTIONS,
    })
  }

  const session = createVoiceSession({
    transport: transportOf(),
    approvals: options.approvals,
    silenceTimeoutMs: options.silenceTimeoutMs,
    maxDurationMs: options.maxDurationMs,
    goodbyeMs: options.goodbyeMs,
    now: options.now,
    setTimer: options.setTimer,
    onEvent,
    onPartial: ({ from, id, text }) => {
      if (from === 'user') heard = text
      else {
        saying = text
        sayingId = id
      }
      publish()
    },
  })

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
    wasHearing = s.hearing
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
      const release = chat.askAboutWrites()
      const t: Talk = {
        sessionId: s.sessionId,
        messages: s.messages,
        startedAt: now(),
        replace: () => end(t, 'replaced'),
        release: release ?? (() => {}),
        decides: !!release,
        unsubscribe: () => {},
        timers: new Set(),
        waiting: new Set(),
        handled: new Set(),
        asked: new Set(),
        earlier: new Set(s.pendingApprovals.map((a) => a.id)),
        cursor: { messageId: '', given: '' },
        segments: [],
        turnLength: 0,
        cuts: new Map(),
        unsent: [],
        spoke: false,
        calls: new Map(),
      }
      talk = t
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
    interrupt: () => session.interrupt(),
    setAutopilot,
    dispose() {
      if (disposed) return
      if (talk) end(talk, 'stopped')
      disposed = true
      unsubscribeSession()
      session.dispose()
      listeners.clear()
    },
  }
}
