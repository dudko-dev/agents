import { nothingFocused } from '@dudko.dev/agent-web-ui'
import {
  voiceHintText,
  voicePhaseOf,
  voiceStatusText,
  type VoiceViewState,
} from '@dudko.dev/agent-web-ui/voice-session'
import { useRef, useState, type FocusEvent, type MutableRefObject, type ReactNode } from 'react'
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
import {
  cx,
  useIsoLayoutEffect,
  type VoiceLevels,
  type VoiceLimits,
  type VoiceStartChoice,
  type VoiceWay,
} from './shared.js'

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
  /** Your list of background tasks, `null` when there is none. A running conversation keeps its
   * place either way, so what you add moves neither the circle nor the buttons; with no
   * conversation the place is there only while you return something. */
  renderTasks?: (place: VoiceTasksPlace) => ReactNode
  disabled?: boolean
  labels?: AgentLabelsOverride
}

export interface VoiceChat extends AgentChatVoice {
  /** What the header's button does, for a host's own button. Call it from a tap. */
  open: () => void
}

/** The line a screen reader is told: the state, never each word heard or said. */
const announced = (state: VoiceViewState, L: AgentLabels, wasOn: boolean): string => {
  const phase = voicePhaseOf(state)
  if (phase === 'off') return wasOn ? L.voice.ended : ''
  const status = voiceStatusText(state, L)
  if (phase === 'error') return [status, voiceHintText(state, L)].filter(Boolean).join('. ')
  const asked = phase === 'waiting' ? state.approval : undefined
  return asked ? `${status}. ${asked.title ?? L.voice.allowTitle} ${asked.question}` : status
}

/** The host gave something to draw. */
const holds = (node: ReactNode): boolean =>
  node !== null && node !== undefined && typeof node !== 'boolean' && node !== ''

/** A view that held the focus went away: it goes to the one that took its place. */
const FocusKeeper = ({
  last,
  to,
}: {
  last: MutableRefObject<HTMLElement | null>
  to: MutableRefObject<HTMLElement | null>[]
}) => {
  useIsoLayoutEffect(() => {
    const was = last.current
    if (!was || was.isConnected) return
    last.current = null
    if (nothingFocused(was.ownerDocument))
      to.find((ref) => ref.current?.isConnected)?.current?.focus({ preventScroll: true })
  })
  return null
}

/**
 * The screen of a conversation by voice, for `<AgentChat voice={useVoiceChat(...)}>`: the header's
 * button and indicator, the bar in the message box's place, the screen on a narrow or low chat and
 * the dialog before a start. Driven by `state`: no audio and no agent here.
 */
export const useVoiceChat = (options: UseVoiceChatOptions): VoiceChat => {
  const {
    state,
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
    renderTasks,
    disabled,
    labels,
  } = options
  const L = useLabels(labels)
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
  const active = phase !== 'off' && !(failure !== undefined && failure === closed)

  const lastChoice = useRef<VoiceStartChoice>(undefined)
  const lastFocused = useRef<HTMLElement | null>(null)
  const screenRef = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const entryRef = useRef<HTMLButtonElement>(null)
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
  const open = () => {
    if (disabled || on) return
    if (confirm || warnAutopilot) setDialog(true)
    else start({ way: way ?? ways?.[0]?.id, autopilot: false })
  }
  const retry =
    onRetry ?? (() => start(lastChoice.current ?? { way: way ?? ways?.[0]?.id, autopilot: false }))
  const dismiss = () => {
    setClosed(failure)
    onDismiss?.()
  }

  const parts = ({ compact }: AgentChatVoiceShape): AgentChatVoiceParts => {
    const view = text ? 'text' : compact && !chat && !needsChat ? 'screen' : 'bar'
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
      header: (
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
              ref={entryRef}
              onClick={open}
              opensDialog={confirm || Boolean(warnAutopilot)}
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
          {holds(above) && <div className="awr-voicetasks">{above}</div>}
          {active && view !== 'screen' && (
            <div className={cx('awr-voicedock', view === 'bar' && 'is-alone')} onFocus={remember}>
              {asked && (
                <VoiceApproval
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
            onCancel={() => setDialog(false)}
            {...(ways ? { ways } : {})}
            {...(way !== undefined ? { way } : {})}
            {...(onWayChange ? { onWayChange } : {})}
            {...(limits ? { limits } : {})}
            {...(warnAutopilot ? { warnAutopilot } : {})}
            {...(approvalModeName !== undefined ? { approvalModeName } : {})}
            {...(labels ? { labels } : {})}
          />
          <div className="awr-voicesr" role="status" aria-live="polite">
            {announced(state, L, wasOn)}
          </div>
          {/* Over a side panel, which lies over the header: the indicator stays in view. */}
          {on && (
            <div className="awr-voicefloat" aria-hidden="true">
              <VoiceTimer elapsedSeconds={state.elapsedSeconds} {...(labels ? { labels } : {})} />
            </div>
          )}
          {!compact && renderTasks && (on || holds(beside)) && (
            <div className="awr-voiceside">{beside}</div>
          )}
          <FocusKeeper last={lastFocused} to={[screenRef, barRef, entryRef]} />
        </>
      ),
    }
  }

  return { parts, open }
}
