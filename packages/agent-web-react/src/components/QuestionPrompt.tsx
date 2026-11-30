import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent, ReactNode } from 'react'
import type { AskUserAnswer } from '@dudko.dev/agent-web'
import { formatCountdown } from '@dudko.dev/agent-web-ui'
import { useLabels, type AgentLabels, type AgentLabelsOverride } from '../labels.js'
import {
  questionChoiceOf,
  questionOtherOf,
  type PendingQuestion,
  type QuestionOutcomeReason,
} from '@dudko.dev/agent-web-ui'
import type { QuestionView } from '@dudko.dev/agent-web-ui'
import { previewValue } from '@dudko.dev/agent-web-ui'
import { AlertIcon, CheckIcon, QuestionIcon, XIcon } from './icons.js'

export interface QuestionPromptProps {
  /**
   * The model's questions waiting for the person (`useAgent().pendingQuestions`, or the requests
   * your own `askUser.onQuestion` was given). One is shown at a time, oldest first, with a count.
   */
  questions: PendingQuestion[]
  /**
   * The person's answer: `{ choice: [label, ...] }`, `{ other: text }` or `{ declined: true }`.
   * Wire it to `useAgent().answerQuestion`. What was typed goes to this callback and nowhere else.
   */
  onAnswer: (id: string, answer: AskUserAnswer) => void
  /**
   * The run's questions as the reducer keeps them (`useAgent().questions`): the ones the agent
   * went on without (no answer in time, a failure) are said so, a helper's role is named, and
   * one asked in another tab is shown without its buttons.
   */
  outcomes?: QuestionView[]
  /** Say which questions the agent went on without (default true; needs `outcomes`). */
  showOutcomes?: boolean
  /** The note of when the agent stops waiting, with the time left (default true). */
  showExpiry?: boolean
  /** Say that a helper is the one that asks (default true). */
  showHelper?: boolean
  /** Show a question asked by the run in another tab, without buttons (default true). */
  showRemote?: boolean
  /** Keys 1-6 pick an option while the card has the focus (default true). */
  numberKeys?: boolean
  /**
   * Render a question yourself: `fallback` is the built-in card, `answer` decides it. The
   * question and its options are the MODEL's text - render them as text.
   */
  renderQuestion?: (
    question: PendingQuestion,
    fallback: ReactNode,
    answer: (answer: AskUserAnswer) => void,
  ) => ReactNode
  labels?: AgentLabelsOverride
  className?: string
}

/** Ticks once a second while `active`, so a countdown redraws. */
const useNow = (active: boolean): number => {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  return now
}

const Expiry = ({ expiresAt, L }: { expiresAt: number; L: AgentLabels }) => {
  const now = useNow(true)
  return (
    <p className="awr-question__expiry">{L.questionExpiresIn(formatCountdown(expiresAt - now))}</p>
  )
}

/** Why the agent went on without an answer, in the labels' words (the core's code otherwise). */
const reasonText = (q: QuestionView, L: AgentLabels): string => {
  const key = q.reason ?? q.status
  return Object.hasOwn(L.questionReasons, key)
    ? L.questionReasons[key as QuestionOutcomeReason]
    : key
}

/** The host's own line: who asks. A helper's role is text the model wrote: plain, shortened. */
const leadOf = (subagent: { depth: number; role?: string } | undefined, L: AgentLabels): string =>
  subagent
    ? L.questionLeadHelper(previewValue(subagent.role ?? '', 60) || undefined, subagent.depth)
    : L.questionLead

const isTyping = (target: EventTarget): boolean =>
  target instanceof HTMLElement &&
  (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)

interface CardProps {
  question: PendingQuestion
  /** Its view in the reducer: the helper's name and role. */
  view?: QuestionView
  index: number
  total: number
  answer: (answer: AskUserAnswer) => void
  showExpiry: boolean
  showHelper: boolean
  numberKeys: boolean
  L: AgentLabels
}

/**
 * One question: the model's question and one button per option (its description under it). A
 * single choice is answered by its button; several are toggled and sent with Send. "Other…" opens
 * a field for the person's own words (only when the model allowed them), Skip declines. What is
 * typed lives in this card only and goes to `answer` once.
 */
const QuestionCard = ({
  question: q,
  view,
  index,
  total,
  answer,
  showExpiry,
  showHelper,
  numberKeys,
  L,
}: CardProps) => {
  const baseId = useId()
  const textId = `${baseId}-q`
  const otherId = `${baseId}-other`
  const [picked, setPicked] = useState<string[]>([])
  const [otherOpen, setOtherOpen] = useState(false)
  const [otherText, setOtherText] = useState('')
  const otherField = useRef<HTMLInputElement>(null)
  const otherButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (otherOpen) otherField.current?.focus()
  }, [otherOpen])

  const helper = showHelper && q.subagent ? { ...q.subagent, ...view?.subagent } : undefined
  const choice = questionChoiceOf(q, picked)
  const other = questionOtherOf(q, otherText)

  const pick = (label: string) => {
    if (!q.multiple) {
      const one = questionChoiceOf(q, [label])
      if (one) answer(one)
      return
    }
    setPicked((p) => (p.includes(label) ? p.filter((l) => l !== label) : [...p, label]))
  }

  const sendOther = (e: FormEvent) => {
    e.preventDefault()
    if (other) answer(other)
  }

  // 1-6 pick an option while the focus is in the card - never while typing in a field.
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (!numberKeys || e.defaultPrevented || isTyping(e.target)) return
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
    const n = /^[1-9]$/.test(e.key) ? Number(e.key) : 0
    const option = n ? q.options[n - 1] : undefined
    if (!option) return
    e.preventDefault()
    pick(option.label)
  }

  return (
    <section
      className={`awr-question${q.multiple ? ' awr-question--multiple' : ''}${helper ? ' awr-question--helper' : ''}`}
      role="group"
      aria-labelledby={textId}
      data-question={q.id}
      data-subagent={helper?.id}
      onKeyDown={onKeyDown}
    >
      <div className="awr-question__head">
        <QuestionIcon size={16} className="awr-question__icon" />
        <span className="awr-question__lead" role="alert">
          {leadOf(helper, L)}
        </span>
        {total > 1 && <span className="awr-question__count">{L.questionCount(index, total)}</span>}
      </div>
      {/* The model's words: a text node, never markup. */}
      <p className="awr-question__text" id={textId}>
        {q.question}
      </p>
      {q.multiple && <p className="awr-question__hint">{L.questionSeveral}</p>}
      <div className="awr-question__options">
        {q.options.map((o, i) => {
          const on = picked.includes(o.label)
          return (
            <button
              key={o.label}
              type="button"
              className={`awr-question__option${on ? ' is-picked' : ''}`}
              data-option={i + 1}
              aria-pressed={q.multiple ? on : undefined}
              aria-keyshortcuts={numberKeys && i < 9 ? String(i + 1) : undefined}
              onClick={() => pick(o.label)}
            >
              {numberKeys && i < 9 && (
                <span className="awr-question__key" aria-hidden="true">
                  {i + 1}
                </span>
              )}
              <span className="awr-question__body">
                <span className="awr-question__label">{o.label}</span>
                {o.description && <span className="awr-question__desc">{o.description}</span>}
              </span>
              {q.multiple && (
                <span className="awr-question__mark" aria-hidden="true">
                  {on && <CheckIcon size={14} />}
                </span>
              )}
            </button>
          )
        })}
      </div>
      {q.allowOther && otherOpen && (
        <form className="awr-question__other" onSubmit={sendOther}>
          <label className="awr-question__otherlabel" htmlFor={otherId}>
            {L.questionOtherLabel}
          </label>
          <div className="awr-question__otherrow">
            <input
              ref={otherField}
              id={otherId}
              className="awr-question__input"
              type="text"
              value={otherText}
              autoComplete="off"
              onChange={(e) => setOtherText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Escape') return
                // Esc closes the field (and is not the page's): back to the button that opened it.
                e.preventDefault()
                e.stopPropagation()
                setOtherOpen(false)
                otherButton.current?.focus()
              }}
            />
            <button type="submit" className="awr-btn awr-btn--primary" disabled={!other}>
              {L.questionSend}
            </button>
          </div>
        </form>
      )}
      <div className="awr-question__actions">
        {q.multiple && !otherOpen && (
          <button
            type="button"
            className="awr-btn awr-btn--primary"
            disabled={!choice}
            onClick={() => choice && answer(choice)}
          >
            {L.questionSend}
          </button>
        )}
        {q.allowOther && (
          <button
            ref={otherButton}
            type="button"
            className="awr-btn"
            aria-expanded={otherOpen}
            aria-controls={otherOpen ? otherId : undefined}
            onClick={() => setOtherOpen((o) => !o)}
          >
            {L.questionOther}
          </button>
        )}
        <button
          type="button"
          className="awr-btn awr-btn--ghost"
          onClick={() => answer({ declined: true })}
        >
          {L.questionSkip}
        </button>
      </div>
      {showExpiry && q.expiresAt !== undefined && <Expiry expiresAt={q.expiresAt} L={L} />}
    </section>
  )
}

/** A question asked by the run in another tab: what it asks, and that it is answered there. */
const RemoteQuestion = ({ view, L }: { view: QuestionView; L: AgentLabels }) => {
  const textId = `${useId()}-q`
  return (
    <section
      className="awr-question awr-question--remote"
      role="group"
      aria-labelledby={textId}
      data-question={view.id}
    >
      <div className="awr-question__head">
        <QuestionIcon size={16} className="awr-question__icon" />
        <span className="awr-question__lead">{leadOf(view.subagent, L)}</span>
      </div>
      <p className="awr-question__text" id={textId}>
        {view.question}
      </p>
      <ul className="awr-question__list">
        {view.options.map((o) => (
          <li key={o.label}>
            <span className="awr-question__label">{o.label}</span>
            {o.description && <span className="awr-question__desc">{o.description}</span>}
          </li>
        ))}
      </ul>
      <p className="awr-question__remote" role="status">
        {L.questionRemote}
      </p>
    </section>
  )
}

/**
 * A question the agent's MODEL puts to the person (the core's `ask_user`, `config.askUser`): the
 * question, one button per option, "Other…" for an answer in their own words when the model
 * allowed one, and Skip. Shown in the transcript where the run is, not as a modal; keys 1-6 pick
 * an option while the card has the focus. Everything the model wrote is plain text.
 *
 * Wire it to {@link useAgent}'s `pendingQuestions` and `answerQuestion` (with `askUser` on in its
 * config); `<AgentChat>` renders it for you. What the person types is kept in the card only and
 * handed to `onAnswer` once: it is not in the agent's state, its events or the transcript.
 */
export const QuestionPrompt = ({
  questions,
  onAnswer,
  outcomes,
  showOutcomes = true,
  showExpiry = true,
  showHelper = true,
  showRemote = true,
  numberKeys = true,
  renderQuestion,
  labels,
  className,
}: QuestionPromptProps) => {
  const L = useLabels(labels)
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set())
  // The ones the agent went on without, a stop aside (the person stopped it: nothing to tell).
  const automatic = showOutcomes
    ? (outcomes ?? []).filter(
        (o) =>
          o.automatic === true &&
          o.status !== 'pending' &&
          o.status !== 'stopped' &&
          !dismissed.has(o.id),
      )
    : []
  const remote = showRemote
    ? (outcomes ?? []).filter((o) => o.remote && o.status === 'pending')
    : []
  const current = questions[0]
  if (!current && automatic.length === 0 && remote.length === 0) return null

  let card: ReactNode = null
  if (current) {
    const answer = (a: AskUserAnswer) => onAnswer(current.id, a)
    const builtIn = (
      <QuestionCard
        // Keyed by the question: the next one starts with nothing picked or typed.
        key={current.id}
        question={current}
        view={outcomes?.find((o) => o.id === current.id)}
        index={1}
        total={questions.length}
        answer={answer}
        showExpiry={showExpiry}
        showHelper={showHelper}
        numberKeys={numberKeys}
        L={L}
      />
    )
    card = renderQuestion ? renderQuestion(current, builtIn, answer) : builtIn
  }

  return (
    <div className={['awr-questions', className].filter(Boolean).join(' ')}>
      {automatic.map((o) => (
        <div
          key={o.id}
          className="awr-question-outcome"
          role="status"
          data-reason={o.reason ?? o.status}
        >
          <AlertIcon size={14} className="awr-question-outcome__icon" />
          <span className="awr-question-outcome__text">
            {L.questionAutomatic(reasonText(o, L))}{' '}
            <q className="awr-question-outcome__question">{o.question}</q>
          </span>
          <button
            type="button"
            className="awr-iconbtn awr-question-outcome__dismiss"
            aria-label={L.questionDismiss}
            title={L.questionDismiss}
            onClick={() => setDismissed((d) => new Set(d).add(o.id))}
          >
            <XIcon size={14} />
          </button>
        </div>
      ))}
      {remote.map((o) => (
        <RemoteQuestion key={o.id} view={o} L={L} />
      ))}
      {card}
    </div>
  )
}
