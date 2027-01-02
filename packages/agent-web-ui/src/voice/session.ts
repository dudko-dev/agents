import {
  createVoiceApprovals,
  VOICE_APPROVAL_ECHO_GUARD_MS,
  type PendingVoiceApproval,
  type VoiceApprovalOptions,
  type VoiceApprovalRequest,
  type VoiceApprovalResult,
  type VoiceApprovals,
  type VoiceSource,
} from './approvals.js'
import type { SpokenText, VoiceTransport, VoiceTransportHandlers } from './transport.js'

/**
 * A hands-free conversation as a store, in the shape of this package's other controllers:
 * `getSnapshot` (frozen, the same object until something changes) and `subscribe`.
 *
 * It listens only between `start()` and its end, never by itself, and `microphone` says so at
 * every moment: a host shows it. It closes itself after a silence and at its longest, and says
 * why first (`closing`).
 */

export type VoiceSessionStatus =
  /** Not running: the microphone is off. */
  | 'idle'
  | 'listening'
  /** Recognizing what was said, or writing the answer. */
  | 'thinking'
  | 'speaking'

export type VoiceCloseReason =
  /** `stop()`. */
  | 'stopped'
  /** Nobody spoke and nothing worked for `silenceTimeoutMs`. */
  | 'silence'
  /** `maxDurationMs` is over. */
  | 'max-duration'
  /** The transport could not go on (`error`). */
  | 'error'

export interface VoiceSessionSnapshot {
  readonly status: VoiceSessionStatus
  /** Tasks are running in the background while the conversation goes on (`setWorking`). */
  readonly working: boolean
  /**
   * `opening` from `start()` on, `on` while it is listened to - also while the agent thinks and
   * speaks. Show an indicator for anything but `off`.
   */
  readonly microphone: 'off' | 'opening' | 'on'
  /** The transport is connecting again: nothing is heard meanwhile, and no silence counts. */
  readonly reconnecting: boolean
  /** Somebody is speaking right now. */
  readonly hearing: boolean
  /** The request for approval that is being asked. */
  readonly approval: PendingVoiceApproval | undefined
  /** The session is about to close, and why. */
  readonly closing: VoiceCloseReason | undefined
  /** Why the last session failed. */
  readonly error: unknown
}

export type VoiceSessionEvent =
  | { type: 'started' }
  /**
   * Somebody said something, and began to at `at` (the session's clock, `now`). `forApproval`: it
   * answered a request for approval, not the agent.
   */
  | {
      type: 'user'
      id: string
      source: VoiceSource
      text: string
      at: number
      forApproval: boolean
    }
  /**
   * An answer ended. `text` is what was written, `spoken` what was said of it: when `interrupted`,
   * the transcript should show `spoken`.
   */
  | {
      type: 'agent'
      id: string
      text: string
      spoken: string
      interrupted: boolean
      error?: unknown
    }
  /** The person spoke over the agent and it stopped; its `agent` event came just before. */
  | { type: 'barge-in' }
  | ({ type: 'approval' } & VoiceApprovalResult)
  | { type: 'function-call'; id: string; name: string; arguments: unknown }
  /** The model takes a call back: its result is not wanted. */
  | { type: 'function-call-cancelled'; id: string }
  /**
   * The session is about to close by itself. Call `say` in the handler to have the reason said
   * first (cut after `goodbyeMs`); without it the session closes at once.
   */
  | { type: 'closing'; reason: 'silence' | 'max-duration'; say: (text: string) => void }
  /** The last event of a session, exactly once. */
  | { type: 'ended'; reason: VoiceCloseReason; error?: unknown }
  /** Something failed and the session goes on (a recognition, a sentence's audio). */
  | { type: 'error'; error: unknown }

export interface VoicePartial {
  from: 'user' | 'agent'
  id: string
  text: string
}

export interface VoiceSessionOptions {
  transport: VoiceTransport
  /** Approvals by voice (`requestApproval`). Without `read` only the host's button allows. */
  approvals?: VoiceApprovalOptions
  /**
   * Close after this much silence (default 180000; 0 or Infinity: never). It counts only while
   * nobody speaks, the agent neither thinks nor speaks, no approval is asked and nothing works
   * (`setWorking`) - and from the beginning after each of these.
   */
  silenceTimeoutMs?: number
  /** Close after this much time whatever happens (default 1800000; 0 or Infinity: never). */
  maxDurationMs?: number
  /** The longest goodbye (`closing`'s `say`, default 10000). */
  goodbyeMs?: number
  onEvent?: (event: VoiceSessionEvent) => void
  /**
   * The words so far of who is speaking (`user`), where the transport has them, or of the answer
   * being written (`agent`): for the screen.
   */
  onPartial?: (partial: VoicePartial) => void
  /** A monotonic clock in ms (default `performance.now`) and its timers (tests). */
  now?: () => number
  setTimer?: (run: () => void, ms: number) => () => void
}

export interface VoiceSession {
  getSnapshot: () => VoiceSessionSnapshot
  /** Call `listener` after every change, never at once. Returns the unsubscribe. */
  subscribe: (listener: () => void) => () => void
  /**
   * Open the microphone and listen. Call it from the person's tap: nothing else ever starts a
   * session. Resolves when it listens; rejects when it cannot (or was stopped before it did).
   */
  start: () => Promise<void>
  /** End it now: the microphone off, the sound stopped, a pending approval denied. */
  stop: () => void
  /** Stop the answer under way; the session goes on. */
  interrupt: () => void
  /** `VoiceTransport.languageChanged`, while it goes. */
  languageChanged: () => void
  /** Say a text of the host's ("The report is ready") in the next pause. */
  say: (text: string) => Promise<SpokenText>
  /** `VoiceTransport.announce`; `null` with a transport that has none. */
  announce: (note: string) => { id: string } | undefined | null
  /** `VoiceTransport.note`. */
  note: (text: string) => void
  /** The agent or a subagent has begun, or all have finished, working in the background. */
  setWorking: (working: boolean) => void
  /**
   * Ask for approval by voice. Always resolves: "deny" too when nobody answers, when the session
   * ends, or when none is running.
   */
  requestApproval: (request: VoiceApprovalRequest) => Promise<VoiceApprovalResult>
  /** Answer a pending request from the host's own button. */
  answerApproval: (id: string, decision: 'allow' | 'deny') => boolean
  /** Take a request back: denied. */
  cancelApproval: (id: string) => boolean
  /** Answer a `function-call` event. */
  sendFunctionResult: (id: string, output: unknown) => void
  /** Stop, and let every listener go. It cannot be started again. */
  dispose: () => void
}

export const VOICE_SILENCE_TIMEOUT_MS = 3 * 60_000
export const VOICE_MAX_DURATION_MS = 30 * 60_000
const GOODBYE_MS = 10_000

const IDLE: VoiceSessionSnapshot = Object.freeze({
  status: 'idle',
  working: false,
  microphone: 'off',
  reconnecting: false,
  hearing: false,
  approval: undefined,
  closing: undefined,
  error: undefined,
})

/** What one run of the session holds; a new one for every `start`. */
interface Run {
  opened: boolean
  /** Its end has begun: it ends once, whatever a host's handler calls. */
  ending: boolean
  speaking: boolean
  reconnecting: boolean
  talking: Map<string, { source: VoiceSource; at: number }>
  /** Utterances whose words are being recognized. */
  recognizing: Set<string>
  turns: Set<string>
  approvals: VoiceApprovals
  closing: VoiceCloseReason | undefined
  stopSilence?: () => void
  stopMax?: () => void
  stopGoodbye?: () => void
  /** Rejects `start` while it is pending. */
  abandon?: (err: unknown) => void
}

export const createVoiceSession = (options: VoiceSessionOptions): VoiceSession => {
  const { transport } = options
  const now = options.now ?? (() => performance.now())
  const setTimer =
    options.setTimer ??
    ((run: () => void, ms: number) => {
      const timer = setTimeout(run, ms)
      return () => clearTimeout(timer)
    })
  /** A ceiling: none for 0, Infinity or more than a timer holds. */
  const ceiling = (run: () => void, ms: number) =>
    ms > 0 && ms <= 0x7fffffff ? setTimer(run, ms) : () => {}

  let snapshot = IDLE
  let working = false
  let run: Run | undefined
  let disposed = false
  let error: unknown
  const listeners = new Set<() => void>()

  /** A host's callback that throws must not leave a microphone open. */
  const safely = (call: () => void) => {
    try {
      call()
    } catch (err) {
      console.error(err)
    }
  }
  const emit = (event: VoiceSessionEvent) => safely(() => options.onEvent?.(event))

  /** Take the state into the snapshot. True: it changed. */
  const refresh = (): boolean => {
    const r = run
    const next: VoiceSessionSnapshot = {
      status: !r?.opened
        ? 'idle'
        : r.speaking
          ? 'speaking'
          : // A question for approval waits for the person, whatever answer it holds up.
            !r.approvals.pending?.waiting && (r.recognizing.size > 0 || r.turns.size > 0)
            ? 'thinking'
            : 'listening',
      working,
      microphone: !r ? 'off' : r.opened ? 'on' : 'opening',
      reconnecting: r?.reconnecting ?? false,
      hearing: !!r && r.talking.size > r.recognizing.size,
      approval: r?.approvals.pending,
      closing: r?.closing,
      error,
    }
    const same = (Object.keys(next) as (keyof VoiceSessionSnapshot)[]).every((key) =>
      key === 'approval'
        ? JSON.stringify(next.approval) === JSON.stringify(snapshot.approval)
        : next[key] === snapshot[key],
    )
    if (!same) {
      if (next.approval) Object.freeze(next.approval)
      snapshot = Object.freeze(next)
    }
    return !same
  }
  const notify = () => {
    for (const listener of [...listeners]) safely(listener)
  }
  const update = () => {
    const changed = refresh()
    watchSilence()
    if (changed) notify()
  }

  /** Count the silence while there is one; from the beginning after anything that is not. */
  const watchSilence = () => {
    const r = run
    if (!r) return
    const silent =
      r.opened &&
      !r.closing &&
      !r.reconnecting &&
      !working &&
      !r.speaking &&
      r.talking.size === 0 &&
      r.recognizing.size === 0 &&
      r.turns.size === 0 &&
      !r.approvals.pending
    if (!silent) {
      r.stopSilence?.()
      r.stopSilence = undefined
    } else
      r.stopSilence ??= ceiling(
        () => close(r, 'silence'),
        options.silenceTimeoutMs ?? VOICE_SILENCE_TIMEOUT_MS,
      )
  }

  /** The session's own end: said why, then closed. */
  const close = (r: Run, reason: 'silence' | 'max-duration') => {
    if (run !== r || r.closing) return
    r.closing = reason
    r.approvals.close()
    transport.interrupt()
    transport.hold(false)
    let goodbye: Promise<unknown> | undefined
    let open = true
    emit({
      type: 'closing',
      reason,
      say: (text) => {
        if (open && run === r) goodbye ??= transport.say(text)
      },
    })
    open = false
    if (run !== r) return
    if (!goodbye) return end(r, reason)
    r.stopGoodbye = setTimer(() => end(r, reason), options.goodbyeMs ?? GOODBYE_MS)
    update()
    void goodbye.catch(() => {}).then(() => end(r, reason))
  }

  const end = (r: Run, reason: VoiceCloseReason, failure?: unknown) => {
    if (run !== r || r.ending) return
    r.ending = true
    error = failure
    r.closing ??= reason
    r.stopSilence?.()
    r.stopMax?.()
    r.stopGoodbye?.()
    r.approvals.close()
    // The answer it cuts is still told (`onTurnEnd`), and then nothing more.
    safely(() => transport.close())
    run = undefined
    r.abandon?.(failure ?? new Error('The voice session was stopped'))
    // The event before the listeners: one that starts anew must not have it follow its `started`.
    const changed = refresh()
    emit({ type: 'ended', reason, ...(failure === undefined ? {} : { error: failure }) })
    if (changed) notify()
  }

  const handlersOf = (r: Run): VoiceTransportHandlers => {
    const live = () => run === r
    return {
      onUtteranceStart({ id, source, agoMs }) {
        if (!live()) return
        // Anything but the owner is somebody else.
        const whose = source === 'owner' ? 'owner' : 'other'
        const at = now() - Math.max(0, agoMs)
        r.talking.set(id, { source: whose, at })
        r.approvals.utteranceStarted({ id, source: whose, at })
        update()
      },
      onUtteranceEnd(id) {
        if (!live() || !r.talking.has(id)) return
        r.recognizing.add(id)
        update()
      },
      onPartialTranscript(id, text) {
        if (live() && r.talking.has(id))
          safely(() => options.onPartial?.({ from: 'user', id, text }))
      },
      onTurnText(id, text) {
        if (live() && r.turns.has(id))
          safely(() => options.onPartial?.({ from: 'agent', id, text }))
      },
      onTranscript(id, text, { incomplete = false } = {}) {
        const utterance = r.talking.get(id)
        if (!live() || !utterance) return
        const { source, at } = utterance
        r.talking.delete(id)
        r.recognizing.delete(id)
        const words = text.trim()
        const forApproval = r.approvals.utteranceEnded(id, words, incomplete)
        if (words) {
          emit({ type: 'user', id, source, text: words, at, forApproval })
          if (!forApproval && live() && !r.closing) transport.respond({ id, text: words, source })
        }
        update()
      },
      onAgentSpeech(speaking) {
        if (!live()) return
        r.speaking = speaking
        r.approvals.agentSpeaking(speaking)
        update()
      },
      onBargeIn() {
        if (live()) emit({ type: 'barge-in' })
      },
      onTurnStart(id) {
        if (!live()) return
        r.turns.add(id)
        update()
      },
      onTurnEnd(turn) {
        if (!live()) return
        r.turns.delete(turn.id)
        emit({ type: 'agent', ...turn })
        update()
      },
      onFunctionCall(call) {
        if (live() && !r.closing) emit({ type: 'function-call', ...call })
      },
      onFunctionCallCancelled(id) {
        if (live() && !r.closing) emit({ type: 'function-call-cancelled', id })
      },
      onReconnecting(reconnecting) {
        if (!live()) return
        r.reconnecting = reconnecting
        update()
      },
      onError(err, { fatal }) {
        if (!live()) return
        if (fatal) end(r, 'error', err)
        else emit({ type: 'error', error: err })
      },
    }
  }

  const running = () => run !== undefined && !run.closing

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      if (disposed) return () => {}
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    async start() {
      if (disposed) throw new Error('The voice session is disposed')
      if (run) throw new Error('The voice session is already running')
      const r: Run = {
        opened: false,
        ending: false,
        speaking: false,
        reconnecting: false,
        talking: new Map(),
        recognizing: new Set(),
        turns: new Set(),
        closing: undefined,
        approvals: createVoiceApprovals(options.approvals ?? {}, {
          ask: (text, context) => transport.ask(text, context),
          now,
          setTimer,
          onChange: (pending) => {
            if (run !== r || r.closing) return
            transport.hold(!!pending)
            update()
          },
          onResult: (result) => emit({ type: 'approval', ...result }),
        }),
      }
      run = r
      error = undefined
      const abandoned = new Promise<never>((_, reject) => (r.abandon = reject))
      abandoned.catch(() => {})
      // In this very task: the browser counts the tap only so long.
      const opening = (async () =>
        transport.open(handlersOf(r), {
          echoGuardMs: options.approvals?.echoGuardMs ?? VOICE_APPROVAL_ECHO_GUARD_MS,
        }))()
      update()
      try {
        await Promise.race([opening, abandoned])
      } catch (err) {
        end(r, 'error', err)
        throw err
      }
      r.abandon = undefined
      if (run !== r) throw new Error('The voice session was stopped')
      r.opened = true
      r.stopMax = ceiling(
        () => close(r, 'max-duration'),
        options.maxDurationMs ?? VOICE_MAX_DURATION_MS,
      )
      update()
      emit({ type: 'started' })
    },
    stop() {
      if (run) end(run, 'stopped')
    },
    interrupt() {
      if (running()) transport.interrupt()
    },
    languageChanged() {
      if (running()) transport.languageChanged?.()
    },
    announce(note) {
      if (!running()) return undefined
      return transport.announce ? transport.announce(note) : null
    },
    note(text) {
      if (running()) transport.note?.(text)
    },
    async say(text) {
      return running() ? transport.say(text) : { completed: false, spoken: '' }
    },
    setWorking(value) {
      if (disposed || working === value) return
      working = value
      update()
    },
    async requestApproval(request) {
      const r = run
      if (!r || r.closing) return { id: request.id, decision: 'deny', reason: 'closed' }
      return r.approvals.request(request)
    },
    answerApproval: (id, decision) => run?.approvals.answer(id, decision) ?? false,
    cancelApproval: (id) => run?.approvals.cancel(id) ?? false,
    sendFunctionResult(id, output) {
      if (running()) transport.sendFunctionResult?.(id, output)
    },
    dispose() {
      if (disposed) return
      disposed = true
      if (run) end(run, 'stopped')
      listeners.clear()
    },
  }
}
