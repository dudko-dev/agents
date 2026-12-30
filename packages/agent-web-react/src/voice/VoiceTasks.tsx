import { nothingFocused, previewValue, type ApprovalView } from '@dudko.dev/agent-web-ui'
import {
  isVoiceTaskOver,
  voiceTaskPhaseOf,
  voiceTaskPhases,
  voiceTaskProgressText,
  voiceTasksNews,
  voiceTasksSummary,
  voiceTasksViewOf,
  voiceTaskStateText,
  voiceTaskTitle,
  type VoiceChatTask,
  type VoiceTaskPhase,
} from '@dudko.dev/agent-web-ui/voice-session'
import { useEffect, useId, useRef, useState, type ComponentType } from 'react'
import { useLabels, type AgentLabelsOverride } from '../index.js'
import {
  AlertIcon,
  CheckIcon,
  ChevronIcon,
  ClockIcon,
  QuestionIcon,
  ShieldIcon,
  SpinnerIcon,
  StopIcon,
  XIcon,
  type IconProps,
} from '../components/icons.js'
import { VoiceApproval } from './VoiceApproval.js'
import { cx, useIsoLayoutEffect } from './shared.js'

export interface VoiceTasksProps {
  /** `VoiceChatSnapshot.tasks`. With none of them nothing is drawn. */
  tasks: readonly VoiceChatTask[]
  /** Stop a task, at once (`voice.stopTask`): `false` when there was nothing to stop. Without it
   * there is no Stop. */
  onStop?: (id: string) => boolean | void
  /** One line that opens the list, in place of the list. */
  compact?: boolean
  /** The conversation is over: tasks that still work say that they go on. */
  ended?: boolean
  /** Draw the card of a task's request in its row: for a place where nothing else shows it. */
  onAnswer?: (id: string, decision: 'allow' | 'deny') => void
  /** The request shown elsewhere already (`state.approval`): its row gets no card. */
  asking?: { readonly id: string } | undefined
  /** A button that puts the list away, once every task is over. */
  onDismiss?: () => void
  /** Tasks the person has stopped, where the host keeps them. Default: kept here. */
  stopping?: ReadonlySet<string>
  /** Tell a screen reader of a change of state (default true). */
  announce?: boolean
  labels?: AgentLabelsOverride
  className?: string
}

const ICONS: Record<VoiceTaskPhase, ComponentType<IconProps>> = {
  approval: ShieldIcon,
  answer: QuestionIcon,
  working: SpinnerIcon,
  stopping: SpinnerIcon,
  queued: ClockIcon,
  done: CheckIcon,
  trouble: AlertIcon,
  failed: XIcon,
  stopped: StopIcon,
}

/** The tasks the person has stopped, and Stop itself: said once, until the task is over. */
export const useStoppedTasks = (
  onStop: ((id: string) => boolean | void) | undefined,
): [ReadonlySet<string>, (id: string) => void] => {
  const [stopping, setStopping] = useState<ReadonlySet<string>>(new Set())
  return [
    stopping,
    (id) => {
      if (stopping.has(id) || !onStop || onStop(id) === false) return
      setStopping((was) => new Set(was).add(id))
    },
  ]
}

/** Changes that come together are told together, and one that passes at once not at all. */
const NEWS_MS = 600

/** What a screen reader is told of the tasks: a change of state, never a step. */
export const VoiceTasksNews = ({
  tasks,
  stopping,
  labels,
}: Pick<VoiceTasksProps, 'tasks' | 'stopping' | 'labels'>) => {
  const L = useLabels(labels)
  const phases = voiceTaskPhases(tasks, stopping)
  const told = useRef(phases)
  const now = useRef({ tasks, stopping, L })
  now.current = { tasks, stopping, L }
  const [news, setNews] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => {
      const { tasks, stopping, L } = now.current
      const text = voiceTasksNews(told.current, tasks, L, stopping)
      told.current = voiceTaskPhases(tasks, stopping)
      if (text) setNews(text)
    }, NEWS_MS)
    return () => clearTimeout(timer)
  }, [JSON.stringify([...phases])])
  return (
    <div className="awr-voicesr" role="status" aria-live="polite">
      {news}
    </div>
  )
}

/** One line; when it does not fit, a button that shows the whole of it. */
const Title = ({ text }: { text: string }) => {
  const ref = useRef<HTMLElement>(null)
  const [cut, setCut] = useState(false)
  const [open, setOpen] = useState(false)
  useIsoLayoutEffect(() => {
    const el = ref.current
    if (!el || open) return
    const measure = () => setCut(el.scrollWidth > el.clientWidth + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const seen = new ResizeObserver(measure)
    seen.observe(el)
    return () => seen.disconnect()
  }, [text, open, cut])
  const words = (
    <bdi
      ref={ref}
      className={cx('awr-voicetask__title', open && 'is-open')}
      {...(cut ? { title: text } : {})}
    >
      {text}
    </bdi>
  )
  return cut || open ? (
    <button
      type="button"
      className="awr-voicetask__whole"
      aria-expanded={open}
      onClick={() => setOpen(!open)}
    >
      {words}
    </button>
  ) : (
    words
  )
}

/** The request of a task that nothing else on the screen shows. One about a skill, an app, a
 * site or a change of the app has more to say than this card can: it stays with the chat. */
const askedBy = (
  task: VoiceChatTask,
  asking: { readonly id: string } | undefined,
): ApprovalView | undefined => {
  const first = task.approvals.find(({ id }) => id !== asking?.id)
  return first && !first.skill && !first.app && !first.change && !first.site ? first : undefined
}

/**
 * The background tasks of a conversation by voice: a row for each with its state in words, how
 * far it is and Stop; what waits for the person first, ended ones folded after a few.
 * `useVoiceChat({ tasks, onStopTask })` puts it in its places; a host's own `renderTasks` may too.
 */
export const VoiceTasks = ({
  tasks,
  onStop,
  compact,
  ended,
  onAnswer,
  asking,
  onDismiss,
  stopping: given,
  announce = true,
  labels,
  className,
}: VoiceTasksProps) => {
  const L = useLabels(labels)
  const [own, stopOwn] = useStoppedTasks(onStop)
  const stopping = given ?? own
  const stop = given ? onStop : stopOwn
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState(false)
  const id = useId()

  // A row or a button that held the focus went away: the focus stays with the list.
  const root = useRef<HTMLElement>(null)
  const last = useRef<HTMLElement | null>(null)
  useIsoLayoutEffect(() => {
    const was = last.current
    if (!was || was.isConnected) return
    last.current = null
    if (nothingFocused(was.ownerDocument)) root.current?.focus({ preventScroll: true })
  })

  const news = announce && <VoiceTasksNews tasks={tasks} stopping={stopping} labels={labels} />
  // The region stays, so that what comes later is told.
  if (!tasks.length) return news || null

  const { shown, folded } = voiceTasksViewOf(tasks)
  const summary = voiceTasksSummary(tasks, L)
  const over = tasks.every(isVoiceTaskOver)
  const first = voiceTaskPhaseOf(shown[0]!, stopping)
  const Lead = ICONS[first]
  const close = over && onDismiss && (
    <button
      type="button"
      className="awr-iconbtn awr-voicetasklist__close"
      aria-label={L.close}
      title={L.close}
      onClick={onDismiss}
    >
      <XIcon size={16} />
    </button>
  )

  const row = (task: VoiceChatTask) => {
    const phase = voiceTaskPhaseOf(task, stopping)
    const Icon = ICONS[phase]
    const title = voiceTaskTitle(task)
    const live = !isVoiceTaskOver(task)
    const progress = live ? voiceTaskProgressText(task, L) : ''
    const request = onAnswer && phase === 'approval' ? askedBy(task, asking) : undefined
    const input = request && (request.summary ?? previewValue(request.input, 300))
    return (
      <li key={task.id} className={`awr-voicetask is-${phase}`} data-task={task.id}>
        <Icon size={18} className="awr-voicetask__icon" />
        <div className="awr-voicetask__copy">
          <Title text={title} />
          <span className="awr-voicetask__state">
            <bdi>{voiceTaskStateText(phase, L)}</bdi>
            {progress && <bdi className="awr-voicetask__steps">{progress}</bdi>}
          </span>
        </div>
        {live && onStop && (
          <button
            type="button"
            className="awr-btn awr-voicetask__stop"
            aria-label={`${L.voice.speakerLine(L.stop)} ${title}`}
            title={L.stop}
            // Not `disabled`: the focus stays on it.
            aria-disabled={phase === 'stopping' || undefined}
            onClick={() => phase !== 'stopping' && stop?.(task.id)}
          >
            <StopIcon size={16} />
            <span>{L.stop}</span>
          </button>
        )}
        {request && (
          <VoiceApproval
            approval={{
              id: request.id,
              question: request.name,
              detail: [request.name, input].filter(Boolean).join('\n'),
              attempt: 0,
              strict: 'off',
              waiting: false,
              taskId: task.id,
            }}
            spoken={false}
            onAnswer={onAnswer!}
            labels={labels}
          />
        )}
      </li>
    )
  }

  return (
    <section
      ref={root}
      className={cx('awr-voicetasklist', compact && 'is-compact', className)}
      aria-label={L.voice.tasks}
      tabIndex={-1}
      onFocus={(e) => {
        last.current = e.target as HTMLElement
      }}
    >
      <div className="awr-voicetasklist__head">
        {compact ? (
          <button
            type="button"
            className={`awr-voicetasklist__line is-${first}`}
            aria-expanded={open}
            aria-controls={`${id}-list`}
            onClick={() => setOpen(!open)}
          >
            <Lead size={18} className="awr-voicetask__icon" />
            <span className="awr-voicetasklist__copy">
              {/* The words the button is called by: what it opens, then how it goes. */}
              <span className="awr-voicesr">{L.voice.speakerLine(L.voice.tasks)} </span>
              <bdi className="awr-voicetasklist__sum">{summary}</bdi>
            </span>
            <ChevronIcon size={16} className="awr-voicetasklist__chevron" />
          </button>
        ) : (
          <div className="awr-voicetasklist__copy">
            <span className="awr-voicetasklist__title">{L.voice.tasks}</span>
            <bdi className="awr-voicetasklist__sum">{summary}</bdi>
          </div>
        )}
        {close}
      </div>
      {ended && !over && <p className="awr-voicetasklist__note">{L.voice.tasksGoOn}</p>}
      {(!compact || open) && (
        <div id={`${id}-list`} className="awr-voicetasklist__body">
          <ul className="awr-voicetasklist__rows">
            {shown.map(row)}
            {all && folded.map(row)}
          </ul>
          {folded.length > 0 && (
            <button
              type="button"
              className="awr-voicetasklist__more"
              aria-expanded={all}
              onClick={() => setAll(!all)}
            >
              {all ? L.fileShowLess : L.voice.tasksMore(folded.length)}
            </button>
          )}
        </div>
      )}
      {news}
    </section>
  )
}
