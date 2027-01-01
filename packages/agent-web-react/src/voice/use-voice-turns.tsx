import {
  voiceProblemOf,
  type VoiceTurns,
  type VoiceTurnsBargeIn,
  type VoiceTurnsSnapshot,
} from '@dudko.dev/agent-web-ui/voice-session'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import {
  useLabels,
  type AgentChatTurns,
  type AgentChatTurnsParts,
  type AgentChatTurnsShape,
  type AgentLabels,
  type AgentLabelsOverride,
} from '../index.js'
import { VoiceAutopilot, VoiceTimer } from './VoiceHeader.js'
import { VoiceStartDialog } from './VoiceStartDialog.js'
import { VoiceTurnsFace, VoiceTurnsSlot, voiceTurnsTitle } from './VoiceTurnsFace.js'
import { VoiceTurnsHeading, VoiceTurnsSetupDialog } from './VoiceTurnsDialogs.js'
import { cx, type VoiceLimits, type VoiceMicrophoneHelp } from './shared.js'

/** What the person chose as they switched the mode on: spread it into `createVoiceTurns`. */
export interface VoiceTurnsChoice {
  /** The calls the agent asks about run without a question. */
  autopilot: boolean
  /** `UseVoiceTurnsOptions.bargeIn`, so that the mode does what the start dialog said. */
  bargeIn?: VoiceTurnsBargeIn
  /** The message box's way of sending what was said, with what is attached to it. */
  send?: (words: string) => boolean | Promise<boolean>
}

/** What recognises speech and what voice reads, as the start dialog names them. */
export interface VoiceTurnsEngines {
  recognition: string
  voice: string
  /** What it costs and where the sound goes. */
  note?: string
}

export interface UseVoiceTurnsOptions {
  /**
   * Make the mode, inside the person's tap: `createVoiceTurns` of
   * `@dudko.dev/agent-web-ui/voice-session` with your microphone, transcription and voice, and
   * `choice` spread into it. `undefined`: nothing here can hear the person - the button then says
   * what is missing (`onSetUp`).
   */
  create: ((choice: VoiceTurnsChoice) => VoiceTurns) | undefined
  /** With no `create`: "Set up recognition" of the dialog that says so. */
  onSetUp?: () => void
  /** Offered in the line that says the mode stopped because the microphone was refused. */
  microphoneHelp?: VoiceMicrophoneHelp
  engines?: VoiceTurnsEngines
  /** "Change in settings" of the start dialog. */
  onSettings?: () => void
  /** When the mode switches itself off, as the start dialog says it. */
  limits?: VoiceLimits
  /** What the person's voice does to a reading (`createVoiceTurns`, default `'off'`): the start
   * dialog says it, and `create` gets it. */
  bargeIn?: VoiceTurnsBargeIn
  /** The mode turns autopilot on: say so, and offer to start without. */
  warnAutopilot?: boolean
  approvalModeName?: string
  /** Ask before the first switching on in a chat (default true). The autopilot warning is always
   * asked once. */
  confirm?: boolean
  /** What the person agrees to in the start dialog (say, who gets the sound): in a chat it is
   * asked again when this changes. */
  consentKey?: string
  disabled?: boolean
  labels?: AgentLabelsOverride
  /** The waveform button of the message box (default true). */
  showButton?: boolean
  /** The message box as the mode's face (default true; `false`: the box stays as it is). */
  showFace?: boolean
  /** The wave of the face (default true). */
  showWave?: boolean
  /** The header's indicator with its time (default true). */
  showTimer?: boolean
  /** The header's "Autopilot" (default true). */
  showAutopilot?: boolean
  /** "read up to here" in an answer whose reading stopped (default true). */
  showReadMark?: boolean
  /** "Finish reading" beside Listen (default true). */
  showFinishReading?: boolean
  /** The mark on the answer being read (default true). */
  showPlayingMark?: boolean
  /** The line that says why the mode switched itself off (default true). */
  showClosed?: boolean
  /** Your own face over the message box; `built` is the standard one. */
  renderFace?: (snapshot: VoiceTurnsSnapshot, built: ReactNode) => ReactNode
}

export interface UseVoiceTurnsReturn extends AgentChatTurns {
  snapshot: VoiceTurnsSnapshot
  /** What the waveform button does, for a host's own button: call it from a tap. Gives back the
   * words not sent, when it switched the mode off. */
  toggle: () => string
  /** Switch off; gives back the words not sent. */
  stop: () => string
}

const OFF: VoiceTurnsSnapshot = {
  status: 'off',
  words: '',
  hearing: false,
  autopilot: false,
  seconds: 0,
}

const closedText = (closed: NonNullable<VoiceTurnsSnapshot['closed']>, L: AgentLabels): string => {
  if (closed.reason === 'silence') return L.turns.closedSilence
  if (closed.reason === 'time') return L.turns.closedTime
  const problem = voiceProblemOf(closed.error)
  if (problem === 'not-allowed') return L.voice.errorPermission
  if (problem === 'lost') return L.voice.errorLost
  if (problem === 'network') return L.voice.errorNetwork
  return problem === 'unknown' ? L.turns.closedError : L.voice.errorMicrophone
}

/**
 * Voice turn by turn for `<AgentChat voiceTurns={useVoiceTurns(...)}>`: the waveform button, the
 * message box as the mode's face, the header's indicator, the marks of a reading in the
 * transcript, and the dialogs. Driven by a `VoiceTurns` you make: no audio and no agent here.
 */
export const useVoiceTurns = (options: UseVoiceTurnsOptions): UseVoiceTurnsReturn => {
  const L = useLabels(options.labels)
  const latest = useRef(options)
  latest.current = options
  const [session, setSession] = useState<VoiceTurns>()
  const current = useRef<VoiceTurns>(undefined)
  const subscribe = useCallback(
    (listener: () => void) => session?.subscribe(listener) ?? (() => {}),
    [session],
  )
  const snapshot = useSyncExternalStore(
    subscribe,
    () => session?.getSnapshot() ?? OFF,
    () => OFF,
  )
  // Gone with its chat: the microphone and the voice with it.
  useEffect(() => () => current.current?.dispose(), [])

  const sender = useRef<((words: string) => boolean | Promise<boolean>) | undefined>(undefined)
  const register = useCallback((send: (words: string) => boolean | Promise<boolean>) => {
    sender.current = send
    return () => {
      if (sender.current === send) sender.current = undefined
    }
  }, [])

  const chat = useRef('')
  const agreement = () => `${chat.current}\n${latest.current.consentKey ?? ''}`
  // What each chat was asked and answered: the dialog comes once per chat.
  const consents = useRef(new Map<string, { autopilot: boolean; warned: boolean }>())
  const [dialog, setDialog] = useState<'start' | 'setup'>()
  const [dismissed, setDismissed] = useState<VoiceTurnsSnapshot['closed']>()

  const begin = (autopilot: boolean) => {
    const { create } = latest.current
    if (!create) return setDialog('setup')
    current.current?.dispose()
    const next = create({
      autopilot,
      ...(latest.current.bargeIn ? { bargeIn: latest.current.bargeIn } : {}),
      ...(sender.current ? { send: (words: string) => sender.current?.(words) ?? false } : {}),
    })
    current.current = next
    setSession(next)
    // Inside the tap: nothing was awaited before this. A failure is in the snapshot.
    next.start().catch(() => {})
  }
  const stop = (): string => current.current?.stop() ?? ''
  const toggle = (): string => {
    const running = current.current
    if (running && running.getSnapshot().status !== 'off') return running.stop()
    const o = latest.current
    if (o.disabled) return ''
    if (!o.create) {
      setDialog('setup')
      return ''
    }
    const consent = consents.current.get(agreement())
    if ((!consent && (o.confirm ?? true)) || (o.warnAutopilot && !consent?.warned))
      setDialog('start')
    else begin(Boolean(consent?.autopilot && o.warnAutopilot))
    return ''
  }

  const on = snapshot.status !== 'off'
  const [wasOn, setWasOn] = useState(false)
  if (on && !wasOn) setWasOn(true)

  const parts = ({ compact, chatId, composer }: AgentChatTurnsShape): AgentChatTurnsParts => {
    chat.current = chatId
    const {
      showButton = true,
      showFace = true,
      showWave = true,
      showTimer = true,
      showAutopilot = true,
      showReadMark = true,
      showFinishReading = true,
      showPlayingMark = true,
      showClosed = true,
      renderFace,
      engines,
      onSettings,
      onSetUp,
      limits,
      warnAutopilot,
      approvalModeName,
      disabled,
      labels,
      bargeIn = 'off',
      microphoneHelp,
    } = latest.current
    const words = labels ? { labels } : {}
    const built =
      on && showFace && session ? (
        <VoiceTurnsFace
          snapshot={snapshot}
          levels={session.subscribeLevel}
          onCancel={session.cancel}
          onResume={session.resume}
          showWave={showWave}
          {...words}
        />
      ) : null
    const face = built && renderFace ? renderFace(snapshot, built) : built
    const header =
      on && (showTimer || (showAutopilot && snapshot.autopilot)) ? (
        <div className={cx('awr-voicehead', 'is-turn', compact && 'is-compact')}>
          {showAutopilot && snapshot.autopilot && session && (
            <VoiceAutopilot compact={compact} onOff={session.autopilotOff} {...words} />
          )}
          {showTimer && (
            <VoiceTimer
              elapsedSeconds={snapshot.seconds}
              compact={compact}
              name={L.turns.title}
              {...words}
            />
          )}
        </div>
      ) : null
    const closed =
      showClosed &&
      !on &&
      snapshot.closed &&
      snapshot.closed !== dismissed &&
      (snapshot.closed.reason === 'silence' ||
        snapshot.closed.reason === 'time' ||
        snapshot.closed.reason === 'error')
        ? snapshot.closed
        : undefined
    const help =
      closed?.reason === 'error' && voiceProblemOf(closed.error) === 'not-allowed'
        ? microphoneHelp
        : undefined
    const announced = !on
      ? wasOn
        ? L.turns.ended
        : ''
      : // The countdown is said once, not every second.
        snapshot.status === 'countdown' && snapshot.countdown
        ? L.turns.sendingIn(Math.ceil(snapshot.countdown.ms / 1000))
        : voiceTurnsTitle(snapshot, L)

    return {
      active: on,
      header,
      composer:
        composer === false
          ? undefined
          : {
              status: snapshot.status,
              label: L.turns.title,
              onToggle: toggle,
              register,
              onPause: () => session?.pause() ?? '',
              onSent: () => session?.resume(),
              showButton,
              ...(disabled !== undefined ? { disabled } : {}),
              ...(face ? { face } : {}),
              ...(on && session
                ? {
                    slot: (
                      <VoiceTurnsSlot
                        snapshot={snapshot}
                        onSendNow={session.sendNow}
                        onStopReading={session.stopReading}
                        {...words}
                      />
                    ),
                  }
                : {}),
            },
      reading: {
        on,
        ...(snapshot.reading
          ? { current: { messageId: snapshot.reading.messageId, from: snapshot.reading.from } }
          : {}),
        read: (id) => session?.read(id),
        stop: () => session?.stopReading(),
        finish: (id) => session?.finishReading(id),
        showReadMark,
        showFinishReading,
        showPlayingMark,
      },
      dock: closed ? (
        <div className={cx('awr-turnsclosed', help && 'has-help')} role="status">
          <span>{closedText(closed, L)}</span>
          {help && <span className="awr-turnsclosed__help">{help.text ?? L.micDenied}</span>}
          {help && (
            <button type="button" className="awr-btn awr-btn--primary" onClick={help.onAction}>
              {help.action}
            </button>
          )}
          <button type="button" className="awr-linkbtn" onClick={() => setDismissed(closed)}>
            {L.dismiss}
          </button>
        </div>
      ) : null,
      extra: (
        <>
          {/* In the page only while asked: a chat's closed dialog is the conversation's alone. */}
          {dialog === 'start' && !on && (
            <VoiceStartDialog
              open
              onStart={({ autopilot }) => {
                consents.current.set(agreement(), {
                  autopilot,
                  warned: Boolean(latest.current.warnAutopilot),
                })
                setDialog(undefined)
                // Inside the tap: nothing may be awaited before this.
                begin(autopilot)
              }}
              onCancel={() => setDialog(undefined)}
              className="is-turn"
              title={<VoiceTurnsHeading>{L.turns.title}</VoiceTurnsHeading>}
              lead={
                bargeIn === 'off'
                  ? L.turns.lead
                  : bargeIn === 'auto'
                    ? L.turns.leadAutoBargeIn
                    : L.turns.leadBargeIn
              }
              headphones={bargeIn !== 'off'}
              about={
                engines && (
                  <div className="awr-voiceway is-on">
                    <span className="awr-voiceway__head">
                      <span className="awr-voiceway__title">
                        {L.turns.engines(engines.recognition, engines.voice)}
                      </span>
                    </span>
                    {engines.note && <span className="awr-voiceway__note">{engines.note}</span>}
                    {onSettings && (
                      <button
                        type="button"
                        className="awr-turnlink"
                        onClick={() => {
                          setDialog(undefined)
                          onSettings()
                        }}
                      >
                        {L.turns.settings}
                      </button>
                    )}
                  </div>
                )
              }
              autopilotWarning={L.turns.autopilotWarning}
              autopilotNote={L.turns.autopilotWarningNote(
                approvalModeName ?? L.modes['ask-writes'].label,
              )}
              {...(limits ? { limits } : {})}
              {...(warnAutopilot ? { warnAutopilot } : {})}
              {...words}
            />
          )}
          {dialog === 'setup' && (
            <VoiceTurnsSetupDialog
              open
              onClose={() => setDialog(undefined)}
              {...(onSetUp ? { onSetUp } : {})}
              {...words}
            />
          )}
          <div className="awr-voicesr" role="status" aria-live="polite">
            {announced}
          </div>
        </>
      ),
    }
  }

  return { parts, snapshot, toggle, stop }
}
