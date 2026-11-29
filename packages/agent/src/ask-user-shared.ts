// `config.askUser`: the `ask_user` tool, with which the MODEL asks the person ONE closed question
// with 2-6 options and waits for the answer. Pure, no imports: the same file in both packages
// (`@dudko.dev/agent` src/ask-user-shared.ts, `@dudko.dev/agent-web` src/tools/ask-user-shared.ts)
// - change both; the server's `tests/ask-user-shared.test.ts` compares them byte for byte and
// tests every guard here (each needs a mutation check).
//
// A consent-like boundary, in two directions. The question and its options are the MODEL's text
// shown to a person: checked against the bounds (a bad input is a tool error the model can
// correct, not a run failure) and cleaned of control and bidirectional-override characters before
// the host or an event sees them - a host shows them as plain text, never as markup. The answer
// is the person's: only a label that was offered, or - when the model allowed it - their own
// words, which go to the model as the tool's result and NEVER into a question event. Nobody is
// asked twice for one call, a run asks at most `maxPerRun` times (its helpers' questions count
// on the same number), and a person's wait is bounded by `timeoutMs` and by a stop of the run.
//
// The tool exists only when the host can answer (`askUser.onQuestion`, or - for a subagent - the
// handler of the run that called it): with `askUser` absent nothing of this is sent anywhere.

export const ASK_USER_TOOL = 'ask_user'

// ── limits ───────────────────────────────────────────────────────────────

/** How long one question waits for the person, by default: a human is reading it. */
export const ASK_USER_TIMEOUT_MS = 300_000
/**
 * The longest wait a timer holds (2^31 - 1 ms, about 24.8 days). `setTimeout` fires a longer one -
 * Infinity included - after about 1 ms, so a `timeoutMs` past it is taken as no limit at all.
 */
export const ASK_USER_TIMEOUT_MAX_MS = 2_147_483_647
/** The most questions one run may ask, by default (its helpers' and subagents' included). */
export const ASK_USER_MAX_PER_RUN = 3
/** A question offers at least this many options... */
export const ASK_USER_MIN_OPTIONS = 2
/** ...and at most this many. */
export const ASK_USER_MAX_OPTIONS = 6
/** The longest question, in characters (after cleaning). */
export const ASK_USER_QUESTION_MAX_CHARS = 500
/** The longest option label. */
export const ASK_USER_LABEL_MAX_CHARS = 80
/** The longest option description. */
export const ASK_USER_DESCRIPTION_MAX_CHARS = 200
/** The most of a person's own words (`{ other }`) the model is given; the rest is cut. */
export const ASK_USER_OTHER_MAX_CHARS = 2000
/** Ends a text that a cap cut. */
export const ASK_USER_TRUNCATED = '... [truncated]'

// ── types ────────────────────────────────────────────────────────────────

/** One option of a question, as the person is shown it. Both strings are the MODEL's, cleaned. */
export interface AskUserOption {
  label: string
  description?: string
}

/** A question as checked and cleaned: what a host shows and an event carries. */
export interface AskUserQuestion {
  question: string
  options: AskUserOption[]
  /** The person may pick several options. */
  multiple: boolean
  /** The person may answer in their own words instead of picking. */
  allowOther: boolean
}

/** What the host's `onQuestion` is given. Every string in it is the model's text, cleaned. */
export interface AskUserRequest<TStep = unknown> extends AskUserQuestion {
  /** Unique per question; the same id is in the two events. */
  id: string
  /** The plan step whose tool call asks. */
  step?: TStep
  runId?: string
  /** Set when a helper or a subagent of the run asks, not the run itself: its id and depth. */
  subagent?: { id: string; depth: number }
}

/**
 * The person's answer: the labels they picked (exactly as offered; one unless `multiple`), their
 * own words (only when `allowOther`), or that they would rather not answer.
 */
export type AskUserAnswer = { choice: string[] } | { other: string } | { declined: true }

export interface AskUserContext {
  /**
   * Aborted when the question ends WITHOUT the host's answer: no answer within `timeoutMs`
   * (`signal.reason` is an Error named 'TimeoutError'), the run was stopped, or the handler
   * failed. Take the prompt down then: an answer given later is ignored. Never aborted once the
   * host has answered.
   */
  signal: AbortSignal
}

/** `askUser` beside `onQuestion`, resolved: `timeoutMs` 0 = no limit of its own. */
export interface AskUserSettings {
  timeoutMs: number
  maxPerRun: number
}

/** How a question ended. `automatic`: nobody decided (a time limit, a stop, a failed handler). */
export type AskUserAction = 'choice' | 'other' | 'declined' | 'timeout' | 'stopped'

/** Why a question was closed as `declined` without the person deciding. */
export type AskUserReason = 'handler-error' | 'invalid-answer' | 'cannot-park'

/** The two events of a question. Neither ever carries the person's own words. */
export type AskUserEvent<TStep = unknown> =
  | {
      type: 'user.question-asked'
      id: string
      question: string
      options: AskUserOption[]
      multiple: boolean
      allowOther: boolean
      step?: TStep
      subagent?: { id: string; depth: number }
    }
  | {
      type: 'user.question-answered'
      id: string
      action: AskUserAction
      /** true when nobody decided: a time limit, a stop, a failed handler, an unusable answer. */
      automatic: boolean
      /** Action 'choice': the labels picked. Never the text of an `other` answer. */
      choice?: string[]
      /** Action 'declined' with `automatic`: why. */
      reason?: AskUserReason
    }

/** A bad `ask_user` input: the tool call fails with this message, which says what to fix. */
export class AskUserInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AskUserInputError'
  }

  toJSON(): string {
    return this.message
  }
}

// ── settings ─────────────────────────────────────────────────────────────

const shownValue = (value: unknown): string =>
  typeof value === 'number' ? String(value) : (JSON.stringify(value) ?? String(value))

// `timeoutMs`: 0, Infinity and anything past what a timer holds are no limit (0); a positive
// fraction waits at least 1 ms rather than becoming "no limit".
const timeoutOf = (value: unknown): number => {
  if (value === undefined || value === null) {
    return ASK_USER_TIMEOUT_MS
  }
  if (typeof value !== 'number' || Number.isNaN(value) || value < 0) {
    throw new Error(
      `askUser.timeoutMs must be a number of at least 0 (0 or Infinity: no limit) (got ${shownValue(value)})`,
    )
  }
  return value === 0 || value > ASK_USER_TIMEOUT_MAX_MS ? 0 : Math.max(1, Math.floor(value))
}

const maxPerRunOf = (value: unknown): number => {
  if (value === undefined || value === null) {
    return ASK_USER_MAX_PER_RUN
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new Error(
      `askUser.maxPerRun must be a whole number of at least 1 (got ${shownValue(value)})`,
    )
  }
  return value
}

/**
 * `config.askUser` as the agent uses it: undefined when it is off (absent, `false`); else the
 * settings and the handler, if one was given (`true` and `{}` are "on, without a handler of its
 * own": the tool then exists only for a subagent whose calling run can answer). A value that is
 * not usable is a configuration error, thrown at `createAgent`.
 */
export const resolveAskUser = (
  raw: unknown,
): (AskUserSettings & { onQuestion?: (...args: never[]) => unknown }) | undefined => {
  if (raw === undefined || raw === null || raw === false) {
    return undefined
  }
  if (raw === true) {
    return { timeoutMs: ASK_USER_TIMEOUT_MS, maxPerRun: ASK_USER_MAX_PER_RUN }
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`askUser must be true, false or { onQuestion?, timeoutMs?, maxPerRun? }`)
  }
  const o = raw as { onQuestion?: unknown; timeoutMs?: unknown; maxPerRun?: unknown }
  if (o.onQuestion !== undefined && typeof o.onQuestion !== 'function') {
    throw new Error(`askUser.onQuestion must be a function (got ${typeof o.onQuestion})`)
  }
  return {
    timeoutMs: timeoutOf(o.timeoutMs),
    maxPerRun: maxPerRunOf(o.maxPerRun),
    ...(typeof o.onQuestion === 'function'
      ? { onQuestion: o.onQuestion as (...args: never[]) => unknown }
      : {}),
  }
}

// ── the input, before a host sees it ─────────────────────────────────────

// C0 / C1 controls (tab and newline stay), zero-width and bidirectional-override characters.
const INVISIBLE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F​-‏‪-‮⁠-⁩﻿]/g

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The model's text as a person may be shown it: a string, invisible characters removed, trimmed. */
export const cleanAskUserText = (raw: unknown, oneLine = false): string => {
  if (typeof raw !== 'string') {
    return ''
  }
  const text = raw.replace(/\r\n?/g, '\n').replace(INVISIBLE, '')
  return (
    oneLine ? text.replace(/\s+/g, ' ') : text.replace(/\t/g, ' ').replace(/\n{3,}/g, '\n\n')
  ).trim()
}

const fix = (problem: string): AskUserInputError =>
  new AskUserInputError(
    `${ASK_USER_TOOL} was not asked: ${problem}. Fix the arguments and call ${ASK_USER_TOOL} again - or decide yourself, and say what you assumed.`,
  )

const flagOf = (value: unknown, name: string): boolean => {
  if (value === undefined || value === null) {
    return false
  }
  if (typeof value !== 'boolean') {
    throw fix(`"${name}" must be true or false`)
  }
  return value
}

/**
 * Check and clean the model's `ask_user` arguments: 2-6 options, no two labels alike (letter case
 * and spaces aside), each label 1-80 characters, a description at most 200, a question of 1-500 -
 * all measured after cleaning. An option may be given as a bare string (its label). Throws
 * {@link AskUserInputError} with what to fix.
 */
export const checkAskUserInput = (raw: unknown): AskUserQuestion => {
  if (!isPlainObject(raw)) {
    throw fix('the arguments must be an object { question, options, multiple?, allowOther? }')
  }
  const question = cleanAskUserText(raw.question)
  if (!question) {
    throw fix('"question" must be a non-empty text')
  }
  if (question.length > ASK_USER_QUESTION_MAX_CHARS) {
    throw fix(
      `"question" is ${question.length} characters; keep it to ${ASK_USER_QUESTION_MAX_CHARS}`,
    )
  }
  if (!Array.isArray(raw.options)) {
    throw fix(`"options" must be a list of ${ASK_USER_MIN_OPTIONS}-${ASK_USER_MAX_OPTIONS} options`)
  }
  if (raw.options.length < ASK_USER_MIN_OPTIONS || raw.options.length > ASK_USER_MAX_OPTIONS) {
    throw fix(
      `give ${ASK_USER_MIN_OPTIONS} to ${ASK_USER_MAX_OPTIONS} options (got ${raw.options.length})`,
    )
  }
  const options: AskUserOption[] = []
  const seen = new Set<string>()
  raw.options.forEach((item: unknown, i: number) => {
    const at = `option ${i + 1}`
    const o = typeof item === 'string' ? { label: item } : item
    if (!isPlainObject(o)) {
      throw fix(`${at} must be { label, description? }`)
    }
    const label = cleanAskUserText(o.label, true)
    if (!label) {
      throw fix(`${at} needs a non-empty "label"`)
    }
    if (label.length > ASK_USER_LABEL_MAX_CHARS) {
      throw fix(
        `the label of ${at} is ${label.length} characters; keep it to ${ASK_USER_LABEL_MAX_CHARS}`,
      )
    }
    const key = label.toLowerCase()
    if (seen.has(key)) {
      throw fix(`two options have the label ${JSON.stringify(label)}; labels must differ`)
    }
    seen.add(key)
    if (
      o.description !== undefined &&
      o.description !== null &&
      typeof o.description !== 'string'
    ) {
      throw fix(`the description of ${at} must be a text`)
    }
    const description = cleanAskUserText(o.description, true)
    if (description.length > ASK_USER_DESCRIPTION_MAX_CHARS) {
      throw fix(
        `the description of ${at} is ${description.length} characters; keep it to ${ASK_USER_DESCRIPTION_MAX_CHARS}`,
      )
    }
    options.push(description ? { label, description } : { label })
  })
  return {
    question,
    options,
    multiple: flagOf(raw.multiple, 'multiple'),
    allowOther: flagOf(raw.allowOther, 'allowOther'),
  }
}

// ── the answer, before the model sees it ─────────────────────────────────

/** An answer as checked: what the model is told. */
export type AskUserCheckedAnswer =
  { kind: 'choice'; choice: string[] } | { kind: 'other'; text: string } | { kind: 'declined' }

/**
 * Check the host's answer against the question: exactly one of `choice` (labels that were
 * offered, no repeats, one unless `multiple`), `other` (a non-empty text, only when `allowOther`;
 * cleaned and cut at {@link ASK_USER_OTHER_MAX_CHARS}) or `declined: true`. Anything else is not
 * an answer.
 */
export const checkAskUserAnswer = (
  q: AskUserQuestion,
  raw: unknown,
): { ok: true; value: AskUserCheckedAnswer } | { ok: false; reason: string } => {
  if (!isPlainObject(raw)) {
    return { ok: false, reason: 'the answer is not an object' }
  }
  const keys = ['choice', 'other', 'declined'].filter((k) => Object.hasOwn(raw, k))
  if (keys.length !== 1) {
    return { ok: false, reason: 'an answer holds exactly one of choice, other or declined' }
  }
  if (keys[0] === 'declined') {
    return raw.declined === true
      ? { ok: true, value: { kind: 'declined' } }
      : { ok: false, reason: 'declined must be true' }
  }
  if (keys[0] === 'other') {
    if (!q.allowOther) {
      return { ok: false, reason: 'the question did not allow an answer in the person’s own words' }
    }
    const text = cleanAskUserText(raw.other)
    if (!text) {
      return { ok: false, reason: 'other must be a non-empty text' }
    }
    return {
      ok: true,
      value: {
        kind: 'other',
        text:
          text.length > ASK_USER_OTHER_MAX_CHARS
            ? `${text.slice(0, ASK_USER_OTHER_MAX_CHARS)}${ASK_USER_TRUNCATED}`
            : text,
      },
    }
  }
  const choice = raw.choice
  if (!Array.isArray(choice) || choice.length === 0) {
    return { ok: false, reason: 'choice must be a non-empty list of labels' }
  }
  const offered = new Set(q.options.map((o) => o.label))
  const picked: string[] = []
  for (const label of choice) {
    if (typeof label !== 'string' || !offered.has(label)) {
      return { ok: false, reason: 'choice holds a label that was not offered' }
    }
    if (picked.includes(label)) {
      return { ok: false, reason: 'choice names a label twice' }
    }
    picked.push(label)
  }
  if (!q.multiple && picked.length > 1) {
    return { ok: false, reason: 'the question allowed one option only' }
  }
  return { ok: true, value: { kind: 'choice', choice: picked } }
}

/** `{ park: true }`: the Node package's "the answer comes later, from outside the run". */
export const isAskUserPark = (value: unknown): boolean =>
  isPlainObject(value) && value.park === true

// ── what the model is told ───────────────────────────────────────────────

const GO_ON =
  'Do not ask again: go on with your best judgment, and say in your answer what you assumed.'

/** The tool's result, in plain words, for each way a question can end. */
export type AskUserResult =
  | AskUserCheckedAnswer
  | { kind: 'timeout' }
  | { kind: 'no-answer' }
  | { kind: 'cap'; maxPerRun: number }

export const askUserResultText = (r: AskUserResult): string => {
  switch (r.kind) {
    case 'choice':
      return `The user chose: ${r.choice.map((c) => JSON.stringify(c)).join(', ')}. Go on with that.`
    case 'other':
      return `The user did not pick an option and answered in their own words: ${JSON.stringify(r.text)}. Go on with that.`
    case 'declined':
      return `The user chose not to answer. ${GO_ON}`
    case 'timeout':
      return `The user did not answer in time. ${GO_ON}`
    case 'no-answer':
      return `The question could not be put to the user or was not answered. ${GO_ON}`
    case 'cap':
      return `You have already asked the user ${r.maxPerRun} question(s) in this run - the most allowed. Do not ask again: decide yourself, and say in your answer what you assumed.`
  }
}

/** What a parked question's item says (the Node package's `deferResult` note): plain text. */
export const askUserNote = (q: AskUserQuestion): string =>
  [
    `Question for the user: ${q.question}`,
    ...q.options.map((o, i) => `${i + 1}. ${o.label}${o.description ? ` - ${o.description}` : ''}`),
    ...(q.multiple ? ['(several may be chosen)'] : []),
    ...(q.allowOther ? ['(an answer in their own words is allowed)'] : []),
    'Answer with { "output": { "choice": ["<label>"] } }, { "output": { "other": "<text>" } } or { "output": { "declined": true } }.',
  ].join('\n')

// ── the tool's definition ────────────────────────────────────────────────

// No `maxItems` / `minItems` / `maxLength`: Anthropic's native structured output refuses
// `maxItems`, and the bounds are enforced in `checkAskUserInput` anyway, with a message the model
// can act on.
export const ASK_USER_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    question: {
      type: 'string',
      description: `One short question for the user, at most ${ASK_USER_QUESTION_MAX_CHARS} characters.`,
    },
    options: {
      type: 'array',
      description: `${ASK_USER_MIN_OPTIONS} to ${ASK_USER_MAX_OPTIONS} options the user picks from.`,
      items: {
        type: 'object',
        properties: {
          label: {
            type: 'string',
            description: `What the user picks: short and distinct, at most ${ASK_USER_LABEL_MAX_CHARS} characters.`,
          },
          description: {
            type: 'string',
            description: `Optional: one line under the label, at most ${ASK_USER_DESCRIPTION_MAX_CHARS} characters.`,
          },
        },
        required: ['label'],
        additionalProperties: false,
      },
    },
    multiple: {
      type: 'boolean',
      description: 'true: the user may pick several options. Default false.',
    },
    allowOther: {
      type: 'boolean',
      description: 'true: the user may answer in their own words instead. Default false.',
    },
  },
  required: ['question', 'options'],
  additionalProperties: false,
} as const

/** The parameter hint a prompted-mode model reads in its tool catalogue. */
export const ASK_USER_PROMPT_HINT =
  '{ question: string, options: { label: string, description?: string }[], multiple?: boolean, allowOther?: boolean }'

export const askUserDescription = (s: Pick<AskUserSettings, 'maxPerRun'>): string =>
  `Ask the user ONE closed question with ${ASK_USER_MIN_OPTIONS}-${ASK_USER_MAX_OPTIONS} options and wait for the answer. ` +
  `Use it only when the work cannot be done well without a choice only the user can make (the options change the result, and no sensible default exists) - never for what the tools, the conversation or a sensible default can settle. ` +
  `Give one short question and short, distinct labels (a one-line description under a label is optional); "multiple": true lets the user pick several, "allowOther": true lets them answer in their own words. ` +
  `The result says what the user chose, or that they did not answer - then go on with your best judgment and say what you assumed. At most ${s.maxPerRun} question(s) per run.`

/** The planner's note while `ask_user` is mounted (run-stable). */
export const ASK_USER_PLANNER_NOTE = `The executor can ask the user ONE closed question with ${ASK_USER_MIN_OPTIONS}-${ASK_USER_MAX_OPTIONS} options (the ${ASK_USER_TOOL} tool). This is the one exception to "never ask the user": plan such a step only when the request leaves a choice that only the user can make (the options change the result, and no sensible default exists), as its own step before the work that depends on the answer. Anything the tools, the conversation or a sensible default can settle is not asked.`

/** The executor's note while `ask_user` is mounted (run-stable). */
export const ASK_USER_EXECUTOR_NOTE = `If the current step cannot be done well without a choice only the user can make, call ${ASK_USER_TOOL} with one short question and ${ASK_USER_MIN_OPTIONS}-${ASK_USER_MAX_OPTIONS} short options instead of guessing, then go on with the answer. If the user declined or did not answer, go on with your best judgment and say what you assumed. Never ask what the tools, the conversation or a sensible default can settle, and never ask the same thing twice.`

// ── asking ───────────────────────────────────────────────────────────────

/** One `ask_user` call, as far as its question is concerned. Made per call, by the tool. */
export interface AskUserCall<TStep = unknown> {
  /** A stable id for the question (the Node package's journal item id), else one is made. */
  id?: string
  step?: TStep
  runId?: string
  subagent?: { id: string; depth: number }
  /** The run's abort signal: a stop ends the wait at once. */
  signal?: AbortSignal
  /** Where the two events go; absent outside a run. */
  emit?: (event: AskUserEvent<TStep>) => void
  /** The questions asked so far in the run the host started (its helpers count on it too). */
  asked: { count: number }
  /**
   * Stops the time limits of the run (its step's, and those of the subagent tools above it) for
   * the length of the wait; returns what starts them again. The wait keeps its own bound.
   */
  pause?: () => () => void
  /** The question may park the run (`{ park: true }`): the Node package, under a call journal. */
  mayPark?: boolean
}

export interface AskUserDeps {
  /** The host's `onQuestion` (of the run itself, or of the run a subagent was called from). */
  handler: (request: AskUserRequest<never>, ctx: AskUserContext) => unknown
  settings: AskUserSettings
  log?: (message: string) => void
}

/** What a question came to: the tool's result for the model, or (Node) a park. */
export type AskUserOutcome = { text: string } | { park: { id: string; note: string } }

const newId = (): string => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  return typeof c?.randomUUID === 'function'
    ? c.randomUUID()
    : `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

const abortReason = (signal: AbortSignal | undefined): unknown => {
  if (signal?.reason !== undefined) {
    return signal.reason
  }
  const err = new Error('Aborted')
  err.name = 'AbortError'
  return err
}

const namedError = (message: string, name: string): Error =>
  Object.assign(new Error(message), { name })

/** The `user.question-answered` event (built here only: both packages emit the same shape). */
export const askUserAnsweredEvent = (
  id: string,
  action: AskUserAction,
  automatic: boolean,
  extra: { choice?: string[]; reason?: AskUserReason } = {},
): Extract<AskUserEvent, { type: 'user.question-answered' }> => ({
  type: 'user.question-answered',
  id,
  action,
  automatic,
  ...(extra.choice ? { choice: [...extra.choice] } : {}),
  ...(extra.reason ? { reason: extra.reason } : {}),
})

const answeredWith = (
  id: string,
  answer: AskUserCheckedAnswer,
): Extract<AskUserEvent, { type: 'user.question-answered' }> =>
  answer.kind === 'choice'
    ? askUserAnsweredEvent(id, 'choice', false, { choice: answer.choice })
    : askUserAnsweredEvent(id, answer.kind, false)

/**
 * Put one `ask_user` call's question to the host and wait for the answer.
 *
 * In order: the input is checked (a bad one throws {@link AskUserInputError} - nobody is asked,
 * nothing is counted); past `maxPerRun` the model is told to decide itself (nobody is asked, no
 * event); a run already stopped throws its reason. Then the question is counted, announced
 * (`user.question-asked`), the run's time limits are paused (`call.pause`) and the host's handler
 * is called, bounded by `timeoutMs` and by the run's signal. Its answer is checked against the
 * question; `user.question-answered` says how it ended - with the labels picked, never the
 * person's own words. A stop throws the run's reason (after the event); every other end is a
 * result the model reads. `{ park: true }` from the handler parks the call when `call.mayPark`
 * (no answered event: the answer comes with the resume), and is a `declined` otherwise.
 */
export const askTheUser = async <TStep>(
  deps: AskUserDeps,
  call: AskUserCall<TStep>,
  raw: unknown,
): Promise<AskUserOutcome> => {
  const q = checkAskUserInput(raw)
  const { settings } = deps
  if (call.asked.count >= settings.maxPerRun) {
    deps.log?.(
      `[ask_user] not asked: ${settings.maxPerRun} question(s) were already asked in this run (askUser.maxPerRun)`,
    )
    return { text: askUserResultText({ kind: 'cap', maxPerRun: settings.maxPerRun }) }
  }
  if (call.signal?.aborted) {
    throw abortReason(call.signal)
  }
  call.asked.count += 1
  const id = call.id ?? newId()
  const request: AskUserRequest<TStep> = {
    id,
    ...q,
    options: q.options.map((o) => ({ ...o })),
    ...(call.step !== undefined ? { step: call.step } : {}),
    ...(call.runId ? { runId: call.runId } : {}),
    ...(call.subagent ? { subagent: { ...call.subagent } } : {}),
  }
  call.emit?.({
    type: 'user.question-asked',
    id,
    question: q.question,
    options: q.options.map((o) => ({ ...o })),
    multiple: q.multiple,
    allowOther: q.allowOther,
    ...(call.step !== undefined ? { step: call.step } : {}),
    ...(call.subagent ? { subagent: { ...call.subagent } } : {}),
  })

  // The host's own signal: aborted when the question ends without its answer (the bound, a stop,
  // a failed handler), so a prompt left open can be taken down. Never after an answer.
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined
  type Wait =
    | { kind: 'answer'; value: unknown }
    | { kind: 'error'; error: unknown }
    | { kind: 'timeout' }
    | { kind: 'stopped' }
  // A person is being asked: the step's limit is about models and tools, and does not run
  // meanwhile. It goes on, with the time it had left, the moment the wait is over.
  const resume = call.pause?.()
  const wait = await new Promise<Wait>((resolve) => {
    if (settings.timeoutMs > 0) {
      timer = setTimeout(() => resolve({ kind: 'timeout' }), settings.timeoutMs)
    }
    onAbort = () => resolve({ kind: 'stopped' })
    call.signal?.addEventListener('abort', onAbort, { once: true })
    Promise.resolve()
      .then(() => deps.handler(request as AskUserRequest<never>, { signal: controller.signal }))
      .then(
        (value) => resolve({ kind: 'answer', value }),
        (error: unknown) => resolve({ kind: 'error', error }),
      )
  })
  resume?.()
  if (timer !== undefined) {
    clearTimeout(timer)
  }
  if (onAbort) {
    call.signal?.removeEventListener('abort', onAbort)
  }

  switch (wait.kind) {
    case 'stopped':
      controller.abort(namedError('the run was stopped while the question waited', 'AbortError'))
      call.emit?.(askUserAnsweredEvent(id, 'stopped', true))
      throw abortReason(call.signal)
    case 'timeout':
      controller.abort(
        namedError(`no answer within ${settings.timeoutMs} ms (askUser.timeoutMs)`, 'TimeoutError'),
      )
      call.emit?.(askUserAnsweredEvent(id, 'timeout', true))
      return { text: askUserResultText({ kind: 'timeout' }) }
    case 'error': {
      controller.abort(wait.error)
      // The handler's message is the host's own text and may quote what the person typed: only
      // the kind of error is said.
      const name = (wait.error as { name?: unknown } | null)?.name
      deps.log?.(
        `[ask_user] the host's onQuestion failed (${typeof name === 'string' ? name.slice(0, 40) : 'error'}); the question counts as not answered`,
      )
      call.emit?.(askUserAnsweredEvent(id, 'declined', true, { reason: 'handler-error' }))
      return { text: askUserResultText({ kind: 'no-answer' }) }
    }
  }
  if (isAskUserPark(wait.value)) {
    if (call.mayPark) {
      return { park: { id, note: askUserNote(q) } }
    }
    deps.log?.(
      `[ask_user] { park: true } needs the Node package's persistence.journal and a tool call of the run; the question counts as not answered`,
    )
    call.emit?.(askUserAnsweredEvent(id, 'declined', true, { reason: 'cannot-park' }))
    return { text: askUserResultText({ kind: 'no-answer' }) }
  }
  const checked = checkAskUserAnswer(q, wait.value)
  if (!checked.ok) {
    deps.log?.(`[ask_user] the host's answer was not used: ${checked.reason}`)
    call.emit?.(askUserAnsweredEvent(id, 'declined', true, { reason: 'invalid-answer' }))
    return { text: askUserResultText({ kind: 'no-answer' }) }
  }
  call.emit?.(answeredWith(id, checked.value))
  return { text: askUserResultText(checked.value) }
}

/**
 * The answer to a question the run PARKED on (the Node package: `answers[id]` on the resume, as a
 * tool result `{ output }` or `{ error }`), made into the tool's result: checked against the
 * question the model asked (`raw`, its arguments), announced (`user.question-answered`, the same
 * id) and worded for the model. A failure or an answer that does not fit is "not answered".
 */
export const answerParkedQuestion = <TStep>(
  call: Pick<AskUserCall<TStep>, 'emit'> & { id: string },
  raw: unknown,
  answer: unknown,
  log?: (message: string) => void,
): string => {
  const q = checkAskUserInput(raw)
  if (!isPlainObject(answer) || !Object.hasOwn(answer, 'output')) {
    log?.(`[ask_user] the parked question ${call.id} was answered with a failure`)
    call.emit?.(askUserAnsweredEvent(call.id, 'declined', true, { reason: 'handler-error' }))
    return askUserResultText({ kind: 'no-answer' })
  }
  const checked = checkAskUserAnswer(q, answer.output)
  if (!checked.ok) {
    log?.(`[ask_user] the answer to the parked question ${call.id} was not used: ${checked.reason}`)
    call.emit?.(askUserAnsweredEvent(call.id, 'declined', true, { reason: 'invalid-answer' }))
    return askUserResultText({ kind: 'no-answer' })
  }
  call.emit?.(answeredWith(call.id, checked.value))
  return askUserResultText(checked.value)
}
