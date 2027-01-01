import { nothingFocused } from '@dudko.dev/agent-web-ui'
import {
  isVoiceTaskOver,
  voiceHintText,
  voicePhaseOf,
  voiceStatusText,
  voiceTaskOfApproval,
  voiceTaskTitle,
  type VoiceChatTask,
  type VoiceViewState,
} from '@dudko.dev/agent-web-ui/voice-session'
import {
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type MutableRefObject,
  type ReactNode,
} from 'react'
import {
  useLabels,
  type AgentChatVoice,
  type AgentChatVoiceParts,
  type AgentChatVoiceShape,
  type AgentLabels,
  type AgentLabelsOverride,
} from '../index.js'
import { VoiceApproval } from './VoiceApproval.js'
import { VoiceBar } from './VoiceBar.js'
import { VoiceButton } from './VoiceButton.js'
import { VoiceAutopilot, VoiceTimer } from './VoiceHeader.js'
import { VoiceScreen } from './VoiceScreen.js'
import { VoiceStartDialog } from './VoiceStartDialog.js'
import { microphoneHelpOf } from './controls.js'
import { HeadphonesIcon } from './icons.js'
import { tasksNeedChat, useStoppedTasks, VoiceTasks, VoiceTasksNews } from './VoiceTasks.js'
import {
  cx,
  useIsoLayoutEffect,
  type VoiceLevels,
  type VoiceLimits,
  type VoiceMicrophoneHelp,
  type VoiceStartChoice,
  type VoiceWay,
} from './shared.js'

/**
 * Where the button into a conversation stands: `'send'` - in the message box, in Send's place
 * while there is nothing to send; `'toolbar'` - in the message box, a button of its own beside the
 * voice message button (on a bar too narrow for it and the model's name, in Send's place);
 * `'header'` - in the chat's header. A chat without the message box (`composer={false}`, or a
 * `components.Composer` of your own) has it in the header.
 */
export type VoiceButtonPlace = 'send' | 'toolbar' | 'header'

const BUTTON_PLACE: VoiceButtonPlace = 'send'

/** Where the host's tasks are drawn: a column beside a wide chat, under the words of the screen,
 * or above the message box of a narrow chat. */
export type VoiceTasksPlace = 'side' | 'screen' | 'dock'

export interface UseVoiceChatOptions {
  /** The conversation now: see `voiceViewStateOf`. */
  state: VoiceViewState
  /** Called inside the tap (Start, Retry): open the microphone and the sound from here. */
  onStart: (choice: VoiceStartChoice) => void
  /** End the conversation now. */
  onEnd: () => void
  /** The person's tap on a request for approval. */
  onAnswer: (id: string, decision: 'allow' | 'deny') => void
  /** Turn the microphone off and on for a while: without it there is no such control. */
  onMute?: () => void
  onAutopilotOff?: () => void
  /** "Send" beside what it overheard (`state.overheard`): without it there is no such button. */
  onSendOverheard?: (id: string) => void
  /** After a failure. Default: `onStart` with the last choice. */
  onRetry?: () => void
  /** The person put a failure away. */
  onDismiss?: () => void
  ways?: readonly VoiceWay[]
  way?: string
  onWayChange?: (id: string) => void
  limits?: VoiceLimits
  warnAutopilot?: boolean
  approvalModeName?: string
  /** Ask before a conversation (default true). The autopilot warning is always asked. */
  confirm?: boolean
  /** Something in the transcript waits for the person that the voice view does not show (a
   * question, a form): the screen gives way to the chat. */
  needsChat?: boolean
  levels?: VoiceLevels
  /** Offered where a conversation failed because the microphone was refused. */
  microphoneHelp?: VoiceMicrophoneHelp
  /** The background tasks (`VoiceChatSnapshot.tasks`): shown by `<VoiceTasks>`, unless you draw
   * them in `renderTasks`. With none there is no list and no place for one. */
  tasks?: readonly VoiceChatTask[]
  /** The person's Stop on a task (`voice.stopTask`). */
  onStopTask?: (id: string) => boolean | void
  /** Your own list of background tasks, `null` when there is none. A running conversation keeps its
   * place either way, so what you add moves neither the circle nor the buttons; with no
   * conversation the place is there only while you return something. */
  renderTasks?: (place: VoiceTasksPlace) => ReactNode
  /** Where the button stands (default `'send'`). */
  buttonPlace?: VoiceButtonPlace
  disabled?: boolean
  labels?: AgentLabelsOverride
}

export interface VoiceChat extends AgentChatVoice {
  /** What the chat's button does, for a host's own button. Call it from a tap. */
  open: () => void
}

const NO_TASKS: readonly VoiceChatTask[] = []
const NO_IDS: ReadonlySet<string> = new Set()

/** The line a screen reader is told: the state, never each word heard or said. */
const announced = (
  state: VoiceViewState,
  L: AgentLabels,
  wasOn: boolean,
  help: VoiceMicrophoneHelp | undefined,
): string => {
  const phase = voicePhaseOf(state)
  if (phase === 'off') return wasOn ? L.voice.ended : ''
  const status = voiceStatusText(state, L)
  if (phase === 'error')
    return [status, microphoneHelpOf(state, help)?.text ?? voiceHintText(state, L)]
      .filter(Boolean)
      .join('. ')
  const asked = phase === 'waiting' ? state.approval : undefined
  return asked ? `${status}. ${asked.title ?? L.voice.allowTitle} ${asked.question}` : status
}

/** The host gave something to draw. */
const holds = (node: ReactNode): boolean =>
  node !== null && node !== undefined && typeof node !== 'boolean' && node !== ''

/** Still where it was, shown and not turned off. */
const usable = (el: HTMLElement): boolean =>
  el.isConnected &&
  !el.matches(':disabled') &&
  el.getClientRects().length > 0 &&
  getComputedStyle(el).visibility !== 'hidden'

/** Focused in its own tree (also inside a shadow root, where the document sees the host). */
const holdsFocus = (el: HTMLElement): boolean =>
  (el.getRootNode() as Document | ShadowRoot).activeElement === el

/** A view that held the focus went away: it goes to the one that took its place. */
const FocusKeeper = ({
  last,
  opened,
  on,
  to,
}: {
  last: MutableRefObject<HTMLElement | null>
  /** What in the message box started the conversation. */
  opened: MutableRefObject<HTMLElement | null>
  on: boolean
  to: MutableRefObject<HTMLElement | null>[]
}) => {
  useIsoLayoutEffect(() => {
    const pass = () =>
      to.find((ref) => ref.current?.isConnected)?.current?.focus({ preventScroll: true })
    // It began from the message box: the button there may be hidden by now, or Send and off.
    const from = opened.current
    if (on && from) {
      opened.current = null
      if (!usable(from) && (nothingFocused(from.ownerDocument) || holdsFocus(from))) pass()
      return
    }
    const was = last.current
    if (!was || was.isConnected) return
    last.current = null
    if (nothingFocused(was.ownerDocument)) pass()
  })
  return null
}

/**
 * The screen of a conversation by voice, for `<AgentChat voice={useVoiceChat(...)}>`: the button
 * in the message box and "/voice" (`buttonPlace`), the header's indicator, the bar in the message
 * box's place, the screen on a narrow or low chat and the dialog before a start. Driven by
 * `state`: no audio and no agent here.
 */
export const useVoiceChat = (options: UseVoiceChatOptions): VoiceChat => {
  const {
    state: given,
    onStart,
    onEnd,
    onAnswer,
    onMute,
    onAutopilotOff,
    onSendOverheard,
    onRetry,
    onDismiss,
    ways,
    way,
    onWayChange,
    limits,
    warnAutopilot,
    approvalModeName,
    confirm = true,
    needsChat,
    levels,
    microphoneHelp,
    tasks = NO_TASKS,
    onStopTask,
    renderTasks: ownTasks,
    buttonPlace = BUTTON_PLACE,
    disabled,
    labels,
  } = options
  const L = useLabels(labels)
  // The card of a request says which task it is of.
  const asks = voiceTaskOfApproval(tasks, given.approval)
  const state: VoiceViewState =
    asks && given.approval
      ? { ...given, approval: { ...given.approval, task: voiceTaskTitle(asks) } }
      : given
  const phase = voicePhaseOf(state)
  // The one rule of the indicator: whatever else is shown, it is there while this is true.
  const on = state.microphone !== 'off'

  const [dialog, setDialog] = useState(false)
  const [text, setText] = useState(false)
  const [chat, setChat] = useState(false)
  const [wasOn, setWasOn] = useState(on)
  // The failure the person closed; a conversation started since shows its own.
  const [closed, setClosed] = useState<unknown>(undefined)
  const failure = phase === 'error' ? (state.problem ?? state.error) : undefined
  if (on) {
    if (!wasOn) setWasOn(true)
    if (closed !== undefined) setClosed(undefined)
    // Begun by other means: the dialog does not come back when this one ends.
    if (dialog) setDialog(false)
  } else if (phase === 'off' && (text || chat)) {
    setText(false)
    setChat(false)
  }

  const [stopping, stopTask] = useStoppedTasks(onStopTask)
  // Ended tasks the person has put away; new ones are shown again.
  const [away, setAway] = useState<ReadonlySet<string>>(NO_IDS)
  const listed = tasks.filter((task) => !away.has(task.id) || !isVoiceTaskOver(task))
  const renderTasks =
    ownTasks ??
    (listed.length
      ? (place: VoiceTasksPlace) => (
          <VoiceTasks
            tasks={listed}
            {...(onStopTask ? { onStop: stopTask } : {})}
            stopping={stopping}
            compact={place === 'dock'}
            ended={!on}
            // Beside the transcript the chat's own card is in view.
            {...(place === 'screen' ? { onAnswer } : {})}
            asking={state.approval}
            onNoRoom={(id) => setNoRoom((was) => (was.has(id) ? was : new Set(was).add(id)))}
            {...(on ? {} : { onDismiss: () => setAway(new Set(tasks.map(({ id }) => id))) })}
            announce={false}
            {...(labels ? { labels } : {})}
          />
        )
      : undefined)

  // Requests whose card had no room on the screen.
  const [noRoom, setNoRoom] = useState<ReadonlySet<string>>(NO_IDS)
  // A taller window (a phone turned upright) may have it: the screen measures them again.
  const crowded = noRoom.size > 0
  useEffect(() => {
    if (!crowded) return
    let height = window.innerHeight
    const again = () => {
      if (window.innerHeight > height) setNoRoom(NO_IDS)
      height = window.innerHeight
    }
    window.addEventListener('resize', again)
    return () => window.removeEventListener('resize', again)
  }, [crowded])
  // What only the chat can show brings the chat into view, as the host's `needsChat` does.
  const chatNeeded =
    needsChat || (!ownTasks && tasksNeedChat(tasks, state.approval, stopping, noRoom))

  const active = phase !== 'off' && !(failure !== undefined && failure === closed)

  const lastChoice = useRef<VoiceStartChoice>(undefined)
  const lastFocused = useRef<HTMLElement | null>(null)
  const screenRef = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const entryRef = useRef<HTMLElement | null>(null)
  const openedFrom = useRef<HTMLElement | null>(null)
  const remember = (e: FocusEvent) => {
    lastFocused.current = e.target as HTMLElement
  }

  const start = (choice: VoiceStartChoice) => {
    lastChoice.current = choice
    setDialog(false)
    setClosed(undefined)
    // Inside the tap: nothing may be awaited before this.
    onStart(choice)
  }
  const openFrom = (from: HTMLElement | null) => {
    if (disabled || on) return
    openedFrom.current = from
    if (confirm || warnAutopilot) setDialog(true)
    else start({ way: way ?? ways?.[0]?.id, autopilot: false })
  }
  const open = () => openFrom(null)
  const opensDialog = confirm || Boolean(warnAutopilot)
  const retry =
    onRetry ?? (() => start(lastChoice.current ?? { way: way ?? ways?.[0]?.id, autopilot: false }))
  const dismiss = () => {
    setClosed(failure)
    onDismiss?.()
  }

  const parts = ({ compact, composer }: AgentChatVoiceShape): AgentChatVoiceParts => {
    const place = composer === false ? 'header' : buttonPlace
    const view = text ? 'text' : compact && !chat && !chatNeeded ? 'screen' : 'bar'
    const toggle =
      view === 'text'
        ? () => setText(false)
        : compact
          ? () => setChat(view === 'screen')
          : undefined
    const views = {
      state,
      onEnd,
      onRetry: retry,
      onDismiss: dismiss,
      ...(onMute ? { onMute } : {}),
      ...(onSendOverheard ? { onSendOverheard } : {}),
      ...(levels ? { levels } : {}),
      ...(microphoneHelp ? { microphoneHelp } : {}),
      ...(labels ? { labels } : {}),
    }
    const asked =
      phase !== 'closing' && phase !== 'error' ? (state.approval ?? undefined) : undefined
    // The host's tasks, also after a conversation: they may go on working.
    const screenShown = active && view === 'screen'
    const beside = !compact && renderTasks ? renderTasks('side') : undefined
    const above = compact && !screenShown && renderTasks ? renderTasks('dock') : undefined

    return {
      active: active && on,
      // What this view asks about is not asked a second time by the transcript.
      ...(active && asked ? { approvalId: asked.id } : {}),
      // The way in for the message box; while the microphone is on there is none, and none while
      // a conversation that failed still stands in the box's place: Close, tapped twice, begins none.
      ...(!active && place !== 'header'
        ? {
            entry: {
              place,
              onStart: openFrom,
              label: L.voice.title,
              icon: HeadphonesIcon,
              opensDialog,
              buttonRef: entryRef,
              ...(disabled !== undefined ? { disabled } : {}),
            },
          }
        : {}),
      header:
        !on && place !== 'header' ? null : (
          <div className={cx('awr-voicehead', compact && 'is-compact')} onFocus={remember}>
            {on ? (
              <>
                {state.autopilot && (
                  <VoiceAutopilot
                    compact={compact}
                    {...(onAutopilotOff ? { onOff: onAutopilotOff } : {})}
                    {...(labels ? { labels } : {})}
                  />
                )}
                <VoiceTimer
                  elapsedSeconds={state.elapsedSeconds}
                  compact={compact}
                  {...(toggle
                    ? {
                        onClick: toggle,
                        action:
                          view === 'screen'
                            ? L.voice.showChat
                            : view === 'text'
                              ? L.voice.backToVoice
                              : L.voice.showScreen,
                      }
                    : {})}
                  {...(labels ? { labels } : {})}
                />
              </>
            ) : (
              <VoiceButton
                ref={entryRef as MutableRefObject<HTMLButtonElement | null>}
                onClick={open}
                opensDialog={opensDialog}
                {...(disabled !== undefined ? { disabled } : {})}
                {...(labels ? { labels } : {})}
              />
            )}
          </div>
        ),
      screen: screenShown ? (
        <div className="awr-voiceslot" onFocus={remember}>
          <VoiceScreen
            ref={screenRef}
            {...views}
            onText={() => setText(true)}
            onAnswer={onAnswer}
            {...(renderTasks ? { tasks: renderTasks('screen') ?? null } : {})}
          />
        </div>
      ) : null,
      dock: (
        <>
          {holds(above) && (
            <div className="awr-voicetasks" onFocus={remember}>
              {above}
            </div>
          )}
          {active && view !== 'screen' && (
            <div className={cx('awr-voicedock', view === 'bar' && 'is-alone')} onFocus={remember}>
              {asked && (
                <VoiceApproval
                  // A press begun on one request never answers the next.
                  key={asked.id}
                  approval={asked}
                  onAnswer={onAnswer}
                  {...(labels ? { labels } : {})}
                />
              )}
              <VoiceBar
                ref={barRef}
                {...views}
                {...(view === 'text'
                  ? {
                      onVoice: () => {
                        setText(false)
                        setChat(false)
                      },
                    }
                  : { onText: () => setText(true) })}
              />
            </div>
          )}
        </>
      ),
      extra: (
        <>
          <VoiceStartDialog
            open={dialog && !on}
            onStart={start}
            onCancel={() => {
              openedFrom.current = null
              setDialog(false)
            }}
            {...(ways ? { ways } : {})}
            {...(way !== undefined ? { way } : {})}
            {...(onWayChange ? { onWayChange } : {})}
            {...(limits ? { limits } : {})}
            {...(warnAutopilot ? { warnAutopilot } : {})}
            {...(approvalModeName !== undefined ? { approvalModeName } : {})}
            {...(labels ? { labels } : {})}
          />
          <div className="awr-voicesr" role="status" aria-live="polite">
            {announced(state, L, wasOn, microphoneHelp)}
          </div>
          {options.tasks && !ownTasks && (
            <VoiceTasksNews tasks={tasks} stopping={stopping} {...(labels ? { labels } : {})} />
          )}
          {/* Over a side panel, which lies over the header: the indicator stays in view. */}
          {on && (
            <div className="awr-voicefloat" aria-hidden="true">
              <VoiceTimer elapsedSeconds={state.elapsedSeconds} {...(labels ? { labels } : {})} />
            </div>
          )}
          {!compact && renderTasks && (on || holds(beside)) && (
            <div className="awr-voiceside" onFocus={remember}>
              {beside}
            </div>
          )}
          <FocusKeeper
            last={lastFocused}
            opened={openedFrom}
            on={on}
            to={[screenRef, barRef, entryRef]}
          />
        </>
      ),
    }
  }

  return { parts, open }
}
