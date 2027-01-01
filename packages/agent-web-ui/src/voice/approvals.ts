import { isSameWord, wordsOf } from './own-words.js'

/**
 * "Yes" by voice: whether a spoken reply is ACCEPTED as the answer to a request for approval.
 * A SECURITY BOUNDARY. What a reply means is read by a model (`read`, a seam); whether it counts
 * is decided here, in code, and an "allow" counts only when all of these hold:
 *
 * - the utterance BEGAN after the agent had finished saying the question (and a moment more, for
 *   the echo of its own voice), with no other speech of the agent since: neither echo nor
 *   something said earlier ever counts;
 * - it came from the owner's own microphone (`source: 'owner'`), never from another participant;
 * - the request is still pending and in time when the reader answers, and the owner is not saying
 *   anything else and has not since ("yes... no, wait");
 * - `strict` is satisfied.
 *
 * A "deny" of the owner is accepted always. Silence is a deny; so is a question that could not be
 * said, and one that stays unclear. Anything the reader answers but the three words is unclear.
 *
 * No clock of its own beyond the ones handed in, no audio: the session feeds it.
 */

/** Whose voice it is: the owner's own microphone, or anybody else's channel (a call). */
export type VoiceSource = 'owner' | 'other'

/** `'none'`: the words were no answer, they were said to somebody else: it goes on waiting. */
export type VoiceApprovalVerdict = 'allow' | 'deny' | 'unclear' | 'none'

/**
 * Read what a reply means: the host's call to a model. The reply is what a microphone heard -
 * hand it to the model as data. Give it no tool and no other question. It is anything somebody near
 * the microphone said after the question, also to somebody else: tell the model so
 * (`createApprovalReader` does).
 */
export type ReadApprovalReply = (
  input: { question: string; reply: string },
  context: { signal: AbortSignal },
) => Promise<VoiceApprovalVerdict>

export type VoiceApprovalStrictness =
  /** An explicit spoken yes to the question is enough. */
  | 'off'
  /** The reply must also hold the two-digit code the question said. */
  | 'code'
  /** Voice only refuses; allowing takes `answer()` - a button of the host. */
  | 'button-only'

export interface VoiceApprovalRequest {
  id: string
  /**
   * What the agent asks, naming the whole action ("Send the report to Ivan by e-mail?"). A
   * function is called for every time it is asked; with `strict: 'code'` it must say `code`.
   */
  question: string | ((context: { attempt: number; code?: string }) => string)
  /** Everything about it, for a screen: the question says it short. */
  detail?: string
  /**
   * How this one request is answered, where it is stricter than the conversation's `strict`
   * (`'button-only'`: no spoken yes allows it, a spoken no still refuses). It never loosens it.
   */
  strict?: VoiceApprovalStrictness
}

export type VoiceApprovalReason =
  /** The owner said so. */
  | 'spoken'
  /** The host's button. */
  | 'button'
  /** No answer in time. */
  | 'timeout'
  /** Asked `maxAsks` times and never clear. */
  | 'unclear'
  /** The question could not be said (or not to its end). */
  | 'not-spoken'
  /** Taken back by the host. */
  | 'cancelled'
  /** The session is over, or was not running. */
  | 'closed'

export interface VoiceApprovalResult {
  id: string
  decision: 'allow' | 'deny'
  reason: VoiceApprovalReason
  /** The words it was decided on. */
  reply?: string
}

export interface VoiceApprovalOptions {
  /** Without a reader no reply is read: approvals are the button's only. */
  read?: ReadApprovalReply
  /** Default `'off'`. */
  strict?: VoiceApprovalStrictness
  /** How long the answer is waited for after the question was said (default 30000). */
  timeoutMs?: number
  /** How often it is asked in all while the reply is unclear (default 3). */
  maxAsks?: number
  /** A reply counts only when it began this long after the agent fell silent (default 250). */
  echoGuardMs?: number
  /** The two-digit code of `strict: 'code'` (default: random, a new one for every ask). */
  createCode?: () => string
}

/** The request being asked now. */
export interface PendingVoiceApproval {
  id: string
  /** The question as it was last asked. */
  question: string
  /** The request's `detail`. */
  detail?: string
  attempt: number
  strict: VoiceApprovalStrictness
  /** The question has been said: the answer is waited for. */
  waiting: boolean
}

export interface VoiceApprovalsDeps {
  /** Say the question, now, not to be spoken over. `completed`: it was said to its end. */
  ask: (
    text: string,
    context: { signal: AbortSignal; onStart: () => void },
  ) => Promise<{ completed: boolean }>
  /** A monotonic clock, ms. */
  now: () => number
  setTimer: (run: () => void, ms: number) => () => void
  onChange?: (pending: PendingVoiceApproval | undefined) => void
  /** A request was decided: called before its promise resolves. */
  onResult?: (result: VoiceApprovalResult) => void
}

export interface VoiceApprovals {
  /** Ask; one request at a time, in order. Never rejects for what the person did. */
  request(request: VoiceApprovalRequest): Promise<VoiceApprovalResult>
  /** The host's own button (on screen, trusted): counts whenever the request is pending. */
  answer(id: string, decision: 'allow' | 'deny'): boolean
  cancel(id: string): boolean
  /** Everything pending is denied. */
  close(): void
  /** The agent began or stopped making sound. */
  agentSpeaking(speaking: boolean): void
  /** Somebody began to speak at `at` (`now`'s clock; when the speech BEGAN, not when noticed). */
  utteranceStarted(utterance: { id: string; source: VoiceSource; at: number }): void
  /**
   * What they said ('' for nothing); `incomplete`: words of it may be missing. True: it was the
   * answer's, not the conversation's.
   */
  utteranceEnded(id: string, text: string, incomplete?: boolean): boolean
  readonly pending: PendingVoiceApproval | undefined
}

export const VOICE_APPROVAL_TIMEOUT_MS = 30_000
export const VOICE_APPROVAL_MAX_ASKS = 3
export const VOICE_APPROVAL_ECHO_GUARD_MS = 250
/** A question that has not been said to its end by then never will be. */
const ASK_CAP_MS = 60_000
/** Fewer words than this are never taken for an echo: "no" stands, whatever the question says. */
const ECHO_WORDS = 4
const ECHO_SHARE = 0.8

/** Whether a reply is the question heard again: nearly all of its words, in the question's order. */
const isEcho = (reply: string, question: string): boolean => {
  const heard = wordsOf(reply)
  if (heard.length < ECHO_WORDS) return false
  const asked = wordsOf(question)
  let from = 0
  let found = 0
  for (const { word } of heard) {
    const at = asked.findIndex((q, i) => i >= from && isSameWord(q.word, word))
    if (at < 0) continue
    found++
    from = at + 1
  }
  return found >= heard.length * ECHO_SHARE
}

const randomCode = (): string => {
  // 180 = 2 x 90: every code as likely as any other.
  const byte = new Uint8Array(1)
  do crypto.getRandomValues(byte)
  while (byte[0] >= 180)
  return String(10 + (byte[0] % 90))
}

/**
 * Whether a reply says `code`: as a number of its own ("47", "4 7"), and no other number with it -
 * a list of guesses is not the code.
 */
export const saysCode = (reply: string, code: string): boolean => {
  const joined = reply.replace(/(?<!\d)(\d)[\s,.-]+(\d)(?!\d)/g, '$1$2')
  const numbers = new Set(joined.match(/\d+/g) ?? [])
  return numbers.size === 1 && numbers.has(code)
}

interface Current {
  request: VoiceApprovalRequest
  resolve: (result: VoiceApprovalResult) => void
  question: string
  attempt: number
  code?: string
  /** When the question was first begun: an earlier utterance is the conversation's. */
  startedAt?: number
  /** When it was said to its end - the last time it was asked. */
  askedAt?: number
  deadline: number
  /** What the owner has said since. */
  said: string[]
  /** Words of it may be missing: only a refusal is taken from it. */
  incomplete: boolean
  /** Counts what the owner says, begun and ended: an "allow" read before the last is out of date. */
  version: number
  earlyAsked: boolean
  /** A "yes" was said over it: asked again as soon as it has been said. */
  again?: boolean
  /** Aborts the asking and the reading. */
  controller: AbortController
  clearTimer?: () => void
}

export const createVoiceApprovals = (
  options: VoiceApprovalOptions,
  deps: VoiceApprovalsDeps,
): VoiceApprovals => {
  const ranks: readonly VoiceApprovalStrictness[] = ['off', 'code', 'button-only']
  /** The conversation's strictness, or the request's where that is stricter. */
  const strictOf = (request: VoiceApprovalRequest): VoiceApprovalStrictness => {
    const own = request.strict ?? 'off'
    const all = options.strict ?? 'off'
    return ranks.indexOf(own) > ranks.indexOf(all) ? own : all
  }
  const timeoutMs = options.timeoutMs ?? VOICE_APPROVAL_TIMEOUT_MS
  const maxAsks = Math.max(1, options.maxAsks ?? VOICE_APPROVAL_MAX_ASKS)
  const echoGuardMs = Math.max(0, options.echoGuardMs ?? VOICE_APPROVAL_ECHO_GUARD_MS)
  const queue: { request: VoiceApprovalRequest; resolve: Current['resolve'] }[] = []
  const live = new Map<string, { source: VoiceSource; at: number }>()
  let current: Current | undefined
  let speaking = false
  let quietAt = -Infinity
  let closed = false

  const pendingOf = (c: Current | undefined): PendingVoiceApproval | undefined =>
    c && {
      id: c.request.id,
      question: c.question,
      ...(c.request.detail ? { detail: c.request.detail } : {}),
      attempt: c.attempt,
      strict: strictOf(c.request),
      waiting: c.askedAt !== undefined,
    }
  const changed = () => deps.onChange?.(pendingOf(current))

  const settle = (
    c: Current,
    decision: 'allow' | 'deny',
    reason: VoiceApprovalReason,
    reply?: string,
  ) => {
    if (current !== c) return
    current = undefined
    c.clearTimer?.()
    c.controller.abort()
    decide(c, { decision, reason, ...(reply ? { reply } : {}) })
    // A listener of the abort or the result may have asked for the next one already.
    if (!current && !next()) changed()
  }

  const decide = (
    { request, resolve }: Pick<Current, 'request' | 'resolve'>,
    result: Omit<VoiceApprovalResult, 'id'>,
  ) => {
    const whole = { id: request.id, ...result }
    deps.onResult?.(whole)
    resolve(whole)
  }

  const next = (): boolean => {
    const waiting = queue.shift()
    if (!waiting) return false
    current = {
      ...waiting,
      question: '',
      attempt: 0,
      deadline: Infinity,
      said: [],
      incomplete: false,
      version: 0,
      earlyAsked: false,
      controller: new AbortController(),
    }
    ask(current)
    return true
  }

  const ask = (c: Current) => {
    c.attempt++
    c.askedAt = undefined
    c.again = false
    c.deadline = Infinity
    c.said = []
    c.incomplete = false
    c.version++
    if (strictOf(c.request) === 'code') {
      const last = c.code
      do c.code = (options.createCode ?? randomCode)()
      while (!options.createCode && c.code === last)
    }
    const { question } = c.request
    try {
      c.question =
        typeof question === 'function' ? question({ attempt: c.attempt, code: c.code }) : question
    } catch {
      c.question = ''
    }
    // A question that cannot be answered as asked is not asked.
    if (!c.question.trim() || (c.code && !c.question.includes(c.code)))
      return settle(c, 'deny', 'not-spoken')
    c.clearTimer?.()
    c.clearTimer = deps.setTimer(() => settle(c, 'deny', 'not-spoken'), ASK_CAP_MS)
    changed()
    const { attempt } = c
    void deps
      .ask(c.question, {
        signal: c.controller.signal,
        onStart: () => {
          c.startedAt ??= deps.now()
        },
      })
      .catch(() => ({ completed: false }))
      .then(({ completed }) => {
        if (current !== c || c.attempt !== attempt) return
        if (!completed) return settle(c, 'deny', 'not-spoken')
        if (c.again) return ask(c)
        c.askedAt = deps.now()
        c.deadline = c.askedAt + timeoutMs
        c.clearTimer?.()
        c.clearTimer = deps.setTimer(() => settle(c, 'deny', 'timeout'), timeoutMs)
        changed()
      })
  }

  /** An utterance of the owner is under way, or its words are still being recognized. */
  const ownerIsSpeaking = () => [...live.values()].some((u) => u.source === 'owner')

  /** Read a reply. `counts`: it may allow; else only a refusal is taken from it. */
  const read = async (c: Current, reply: string, counts: boolean) => {
    const version = c.version
    const { attempt } = c
    let verdict: VoiceApprovalVerdict
    try {
      verdict = await options.read!(
        { question: c.question, reply },
        { signal: c.controller.signal },
      )
    } catch {
      verdict = 'unclear'
    }
    // Settled meanwhile (a button, the time, the host): the answer comes too late.
    if (current !== c) return
    if (deps.now() >= c.deadline) return settle(c, 'deny', 'timeout')
    if (verdict === 'deny') return settle(c, 'deny', 'spoken', reply)
    // Said to somebody else: read no more. Words that came after them are read by themselves.
    if (verdict === 'none') {
      if (counts && c.attempt === attempt && c.said.join(' ').startsWith(reply))
        c.said = [c.said.join(' ').slice(reply.length).trim()].filter(Boolean)
      return
    }
    // The owner is saying something else, or has since, or was asked again: that decides.
    if (c.version !== version || c.attempt !== attempt || ownerIsSpeaking()) return
    if (!counts) {
      // "Yes" over the end of the question: it never counts, but the person thinks they have
      // answered - asked again, once.
      if (verdict === 'allow' && !c.earlyAsked && c.attempt < maxAsks) {
        c.earlyAsked = true
        // A question still being said is said to its end first.
        if (c.askedAt !== undefined) ask(c)
        else c.again = true
      }
      return
    }
    const strict = strictOf(c.request)
    if (verdict === 'allow' && strict === 'button-only') return
    // "Send it" may have been "don't send it": asked again.
    if (verdict === 'allow' && !c.incomplete && (strict !== 'code' || saysCode(reply, c.code!)))
      return settle(c, 'allow', 'spoken', reply)
    if (c.attempt >= maxAsks) return settle(c, 'deny', 'unclear', reply)
    ask(c)
  }

  return {
    get pending() {
      return pendingOf(current)
    },
    request(request) {
      return new Promise((resolve) => {
        if (closed) return resolve({ id: request.id, decision: 'deny', reason: 'closed' })
        queue.push({ request, resolve })
        if (!current) next()
      })
    },
    answer(id, decision) {
      if (current?.request.id === id) {
        settle(current, decision, 'button')
        return true
      }
      const at = queue.findIndex((q) => q.request.id === id)
      if (at < 0) return false
      decide(queue.splice(at, 1)[0], { decision, reason: 'button' })
      return true
    },
    cancel(id) {
      if (current?.request.id === id) {
        settle(current, 'deny', 'cancelled')
        return true
      }
      const at = queue.findIndex((q) => q.request.id === id)
      if (at < 0) return false
      decide(queue.splice(at, 1)[0], { decision: 'deny', reason: 'cancelled' })
      return true
    },
    close() {
      closed = true
      for (const waiting of queue.splice(0)) decide(waiting, { decision: 'deny', reason: 'closed' })
      if (current) settle(current, 'deny', 'closed')
    },
    agentSpeaking(now) {
      if (speaking && !now) quietAt = deps.now()
      speaking = now
    },
    utteranceStarted({ id, source, at }) {
      live.set(id, { source, at })
      if (source === 'owner' && current) current.version++
    },
    utteranceEnded(id, text, incomplete = false) {
      const utterance = live.get(id)
      live.delete(id)
      const c = current
      if (!utterance || !c || !options.read) return false
      if (utterance.source !== 'owner') return false
      c.version++
      // Begun before the question was: it answers something else.
      const mine = c.startedAt !== undefined && utterance.at >= c.startedAt
      const reply = text.trim()
      const counts =
        mine && !speaking && utterance.at >= Math.max(c.askedAt ?? Infinity, quietAt) + echoGuardMs
      // The agent's own question, come back through the microphone, answers nothing: not even "no".
      // (What begins once the echo guard is over is the person's, whatever it repeats.)
      const echo = !counts && isEcho(reply, c.question)
      // Also when nothing is left of it: a lost "no" must not leave the "yes" before it standing.
      if (incomplete && (counts || (mine && c.said.length))) c.incomplete = true
      if (counts && reply) c.said.push(reply)
      else if (mine && reply && !echo) void read(c, reply, false)
      // Read as a whole, and again after a noise: "yes" is not lost by a cough.
      if (c.said.length) void read(c, c.said.join(' '), true)
      return mine
    },
  }
}
