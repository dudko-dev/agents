import type {
  AgentEvent,
  AskUserAnswer,
  AskUserConfig,
  AskUserContext,
  AskUserHandler,
  AskUserRequest,
} from '@dudko.dev/agent-web'

/**
 * The model asks the person ONE closed question (the core's `ask_user`, `config.askUser`): the
 * part of it that is not React - the queue the hook hands the core as `askUser.onQuestion`, the
 * answer a prompt builds, and what of a question's tool result may be kept.
 *
 * Pure: no React, no clock of its own (the queue takes `now`), no import of the core at run time
 * (types only), so the main entry still loads next to an older core.
 *
 * Nothing here keeps, logs or returns what the person typed (`{ other }`) except to the one caller
 * that hands it to the core: the queue passes an answer straight to the core's resolver, and
 * {@link withoutOwnWords} takes the person's words out of the events before a view keeps them.
 */

/** The core's tool name (`ASK_USER_TOOL`). */
export const ASK_USER_TOOL_NAME = 'ask_user'

/** The core's default for `askUser.timeoutMs` (`ASK_USER_TIMEOUT_MS`). */
export const QUESTION_TIMEOUT_MS = 300_000

/** The longest wait a timer holds (2^31 - 1 ms); the core takes a longer `timeoutMs` as none. */
const TIMER_MAX_MS = 2_147_483_647

// ── a question waiting for the person ────────────────────────────────────

/**
 * A question waiting for the person: the core's request (the question and every option are the
 * MODEL's text, cleaned - show them as plain text), and when the core stops waiting for it.
 */
export interface PendingQuestion extends AskUserRequest {
  /** Epoch ms after which the core answers it by itself ("did not answer in time"); absent: no limit. */
  expiresAt?: number
}

/**
 * How long the core waits for an answer with this `askUser`; `undefined` = no limit of its own
 * (`0`, `Infinity`, more than a timer holds - the core's own rules).
 */
export const questionTimeoutOf = (
  askUser: boolean | AskUserConfig | undefined,
): number | undefined => {
  if (!askUser) return undefined
  const raw = askUser === true ? undefined : askUser.timeoutMs
  if (raw === undefined || raw === null) return QUESTION_TIMEOUT_MS
  if (typeof raw !== 'number' || !(raw > 0) || raw > TIMER_MAX_MS) return undefined
  return Math.max(1, Math.floor(raw))
}

/**
 * `config.askUser` as `useAgent` builds the agent with it: on without a handler of its own
 * (`true`, `{ timeoutMs, maxPerRun }`) it gets `handler`; a host's own `onQuestion` wins, and off
 * (absent, `false`) stays off - nothing is added, so the core mounts no tool.
 */
export const askUserWith = (
  askUser: boolean | AskUserConfig | undefined,
  handler: AskUserHandler,
): boolean | AskUserConfig | undefined => {
  if (!askUser) return askUser
  if (askUser === true) return { onQuestion: handler }
  return askUser.onQuestion ? askUser : { ...askUser, onQuestion: handler }
}

export interface QuestionQueueOptions {
  /**
   * How long the core waits (ms), for `expiresAt`; `undefined` = no limit. A function is read when
   * a question arrives (the settings of the agent that asks).
   */
  timeoutMs?: number | (() => number | undefined)
  /** Called whenever the list of waiting questions changed. */
  onChange?: (pending: PendingQuestion[]) => void
  /** The clock (tests). */
  now?: () => number
}

export interface QuestionQueue {
  /** The core's `askUser.onQuestion`: resolves when the person answers, or as `{ declined: true }`. */
  handler: (request: AskUserRequest, ctx?: AskUserContext) => Promise<AskUserAnswer>
  /** The questions waiting, oldest first. */
  pending: () => PendingQuestion[]
  /** Answer one. False when no such question is waiting (answered, expired, cancelled). */
  answer: (id: string, answer: AskUserAnswer) => boolean
  /**
   * Take the waiting questions down - all of them, or those `match` picks - as declined (the run
   * ended, it was stopped). The core has usually stopped waiting already; this only makes sure no
   * resolver is left.
   */
  cancel: (match?: (question: PendingQuestion) => boolean) => void
  /** Cancel everything and stop reporting: the owner is gone. A later question is declined at once. */
  dispose: () => void
}

const DECLINED: AskUserAnswer = { declined: true }

/**
 * The questions the model is waiting on: `request.id → resolver`. A question leaves the queue
 * exactly once - answered by the person, dropped because the core no longer wants the answer
 * (`ctx.signal`: its time ran out, the run stopped), or cancelled by its owner (the run ended, an
 * unmount) - and the queue never holds an answer: `answer` passes it straight to the resolver.
 */
export const createQuestionQueue = (options: QuestionQueueOptions = {}): QuestionQueue => {
  const now = options.now ?? Date.now
  const waiting = new Map<
    string,
    { question: PendingQuestion; settle: (answer: AskUserAnswer) => void }
  >()
  let disposed = false

  const list = (): PendingQuestion[] => [...waiting.values()].map((w) => w.question)
  const changed = (): void => {
    if (!disposed) options.onChange?.(list())
  }

  const handler: QuestionQueue['handler'] = (request, ctx) =>
    new Promise<AskUserAnswer>((resolve) => {
      const signal = ctx?.signal
      // Nobody to ask, nobody wants the answer any more, or the core asks the same id twice.
      if (disposed || signal?.aborted || waiting.has(request.id)) {
        resolve(DECLINED)
        return
      }
      // The core no longer wants the answer: its time ran out, or the run stopped.
      const onAbort = (): void => {
        if (waiting.get(request.id)?.settle !== settle) return
        settle(DECLINED)
        changed()
      }
      // Called only for the question in the map (every caller looks it up first, and it leaves
      // the map here): exactly once - a second answer finds nothing to resolve.
      const settle = (answer: AskUserAnswer): void => {
        waiting.delete(request.id)
        signal?.removeEventListener('abort', onAbort)
        resolve(answer)
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      const timeoutMs =
        typeof options.timeoutMs === 'function' ? options.timeoutMs() : options.timeoutMs
      waiting.set(request.id, {
        question: {
          ...request,
          options: request.options.map((o) => ({ ...o })),
          ...(timeoutMs !== undefined ? { expiresAt: now() + timeoutMs } : {}),
        },
        settle,
      })
      changed()
    })

  return {
    handler,
    pending: list,
    answer: (id, answer) => {
      const entry = waiting.get(id)
      if (!entry) return false
      entry.settle(answer)
      changed()
      return true
    },
    cancel: (match) => {
      let any = false
      for (const entry of [...waiting.values()]) {
        if (match && !match(entry.question)) continue
        entry.settle(DECLINED)
        any = true
      }
      if (any) changed()
    },
    dispose: () => {
      disposed = true
      for (const entry of [...waiting.values()]) entry.settle(DECLINED)
    },
  }
}

/**
 * Why a question ended without the person deciding: the core's `AskUserReason`
 * (`handler-error`, `invalid-answer`, `cannot-park`), or its action (`timeout`, `stopped`).
 */
export type QuestionOutcomeReason =
  | 'timeout'
  | 'stopped'
  | 'handler-error'
  | 'invalid-answer'
  | 'cannot-park'

// ── the answer a prompt builds ───────────────────────────────────────────

/**
 * The person's picks as the core's answer: the labels that were offered, in the order they were
 * offered, each once - and one only unless the question allows several. `undefined` when nothing
 * that was offered is picked (Send stays off).
 */
export const questionChoiceOf = (
  question: Pick<AskUserRequest, 'options' | 'multiple'>,
  picked: readonly string[],
): AskUserAnswer | undefined => {
  const chosen = question.options.map((o) => o.label).filter((label) => picked.includes(label))
  if (chosen.length === 0) return undefined
  return { choice: question.multiple ? chosen : chosen.slice(0, 1) }
}

/**
 * The person's own words as the core's answer, when the question allows them and there is
 * anything but spaces; `undefined` otherwise (Send stays off). The text goes to the caller only.
 */
export const questionOtherOf = (
  question: Pick<AskUserRequest, 'allowOther'>,
  text: string,
): AskUserAnswer | undefined =>
  question.allowOther && typeof text === 'string' && text.trim()
    ? { other: text.trim() }
    : undefined

// ── what of a question's tool result a view may keep ─────────────────────

/**
 * The beginnings of the `ask_user` results that hold no word of the person's: a choice (the
 * labels, which are the model's own text), a decline, no answer in time, not asked, the cap. An
 * answer in the person's own words ("...answered in their own words: ...") is none of them - and
 * neither is anything a later core may say: a result that is not one of these is not kept.
 */
const LABELS_ONLY = [
  'The user chose: ',
  'The user chose not to answer.',
  'The user did not answer in time.',
  'The question could not be put to the user',
  'You have already asked the user ',
]

/** Whether an `ask_user` result may be kept by a view: it holds no word the person typed. */
export const askUserOutputKept = (output: unknown, ok: boolean): boolean =>
  // A failed call is about the model's own arguments (a bad question): nobody was asked.
  !ok || (typeof output === 'string' && LABELS_ONLY.some((start) => output.startsWith(start)))

type ToolCallLike = { name: string; output?: unknown; ok: boolean }

const withoutOutput = <T extends ToolCallLike>(call: T): T => {
  if (call.name !== ASK_USER_TOOL_NAME || askUserOutputKept(call.output, call.ok)) return call
  const { output: _dropped, ...rest } = call
  void _dropped
  return rest as T
}

/**
 * The event with the person's own words taken out: the result of an `ask_user` call that is not
 * known to hold labels only (an answer in their own words) loses its `output` - in
 * `step.tool-result`, in `step.complete`'s tool calls, and in a subagent's events at any depth.
 * Everything else comes back as it was (the same object). The model was given the words; the
 * view, the saved chat and the event log are not.
 */
export const withoutOwnWords = (event: AgentEvent): AgentEvent => {
  switch (event.type) {
    case 'step.tool-result': {
      const cleaned = withoutOutput(event)
      return cleaned === event ? event : ({ ...cleaned, output: undefined } as AgentEvent)
    }
    case 'step.complete': {
      const calls = event.result.toolCalls
      const cleaned = calls.map(withoutOutput)
      return cleaned.every((c, i) => c === calls[i])
        ? event
        : { ...event, result: { ...event.result, toolCalls: cleaned } }
    }
    case 'subagent.event': {
      const inner = withoutOwnWords(event.event)
      return inner === event.event ? event : { ...event, event: inner }
    }
    default:
      return event
  }
}
