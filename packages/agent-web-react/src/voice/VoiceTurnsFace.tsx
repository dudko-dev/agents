import type { VoiceTurnsSnapshot } from '@dudko.dev/agent-web-ui/voice-session'
import { useLabels, type AgentLabels, type AgentLabelsOverride } from '../index.js'
import { MicIcon, SendIcon, SpeakerIcon, StopIcon } from '../components/icons.js'
import { MicOffIcon } from './icons.js'
import { SettledButton } from './SettledButton.js'
import { TurnsWave, type TurnsWaveKind } from './TurnsWave.js'
import { cx, type VoiceLevels } from './shared.js'

/** Whose turn it is, in words. */
export const voiceTurnsTitle = (snapshot: VoiceTurnsSnapshot, L: AgentLabels): string => {
  switch (snapshot.status) {
    case 'opening':
      return L.voice.opening
    case 'listening':
      return snapshot.settling ? L.turns.settling : L.voice.listening
    case 'countdown':
      return L.turns.sendingIn(snapshot.countdown?.secondsLeft ?? 0)
    case 'working':
      return L.turns.working
    case 'asking':
      return L.voice.sayYesOrNo
    case 'reading':
      return snapshot.reading?.from ? L.turns.readingOn : L.turns.reading
    case 'paused':
      return L.turns.paused
    default:
      return ''
  }
}

/** What the person may do now, while there are no words of theirs to show. */
const hintOf = (snapshot: VoiceTurnsSnapshot, L: AgentLabels): string => {
  if (snapshot.problem === 'transcribe') return L.turns.problemTranscribe
  if (snapshot.problem === 'speech') return L.turns.problemSpeech
  switch (snapshot.status) {
    case 'opening':
      return L.voice.hintOpening
    case 'listening':
      if (snapshot.settling) return L.turns.hintSettling
      return snapshot.unfinished ? L.turns.hintUnfinished : L.turns.hintListening
    case 'working':
      if (snapshot.waiting === 'question') return L.turns.hintQuestion
      return snapshot.waiting === 'card' ? L.turns.hintCard : L.turns.hintWorking
    case 'asking':
      return L.turns.hintAsking
    case 'reading':
      if (snapshot.reading?.byVoice && snapshot.reading.from) return L.turns.hintResumed
      if (snapshot.bargeInFallback) return L.turns.hintReadingFallback
      if (snapshot.bargeInUnavailable) return L.turns.hintReadingNoVoice
      if (snapshot.bargeIn === 'auto') return L.turns.hintReadingStop
      return snapshot.bargeIn ? L.turns.hintReadingBargeIn : L.turns.hintReading
    default:
      return ''
  }
}

const waveOf = (snapshot: VoiceTurnsSnapshot): TurnsWaveKind =>
  snapshot.status === 'working' ? 'work' : snapshot.status === 'reading' ? 'answer' : 'person'

export interface VoiceTurnsFaceProps {
  snapshot: VoiceTurnsSnapshot
  /** The microphone's level, for the bars (`VoiceTurns.subscribeLevel`). */
  levels?: VoiceLevels
  /** The countdown's Cancel. */
  onCancel: () => void
  /** "Continue" of a paused mode. */
  onResume: () => void
  /** The wave (default true). */
  showWave?: boolean
  labels?: AgentLabelsOverride
  className?: string
}

/**
 * The message box while voice turn by turn is on: whose turn it is, the wave, and the person's
 * words or what they may do; paused, a line with "Continue" under the box's own text.
 */
export const VoiceTurnsFace = ({
  snapshot,
  levels,
  onCancel,
  onResume,
  showWave = true,
  labels,
  className,
}: VoiceTurnsFaceProps) => {
  const L = useLabels(labels)
  const { status } = snapshot
  if (status === 'off') return null
  if (status === 'paused')
    return (
      <div className={cx('awr-turnspause', className)}>
        <span>
          <b>{L.turns.paused}</b> <span>{L.turns.pausedHint}</span>
        </span>
        <button type="button" className="awr-btn" onClick={onResume}>
          {L.turns.resume}
        </button>
      </div>
    )
  const Icon = status === 'working' ? MicOffIcon : status === 'reading' ? SpeakerIcon : MicIcon
  const words = status === 'listening' || status === 'countdown' ? snapshot.words : ''
  return (
    <div className={cx('awr-face', className)}>
      <div className="awr-face__head">
        <Icon size={16} />
        <b>{voiceTurnsTitle(snapshot, L)}</b>
        {status === 'countdown' ? (
          // In the head, not the toolbar: the toolbar keeps its buttons in every state.
          <button type="button" className="awr-face__cancel" onClick={onCancel}>
            {L.voice.cancel}
          </button>
        ) : (
          <span className="awr-face__mode">{L.turns.title}</span>
        )}
      </div>
      {showWave && <TurnsWave kind={waveOf(snapshot)} {...(levels ? { levels } : {})} />}
      {words ? (
        <p className="awr-face__words" dir="auto">
          <span>{words}</span>
        </p>
      ) : (
        <p className="awr-face__hint">{hintOf(snapshot, L)}</p>
      )}
    </div>
  )
}

export interface VoiceTurnsSlotProps {
  snapshot: VoiceTurnsSnapshot
  onSendNow: () => void
  onStopReading: () => void
  labels?: AgentLabelsOverride
}

/** The ring of the countdown's length. */
const RING = 138.2

/**
 * What stands in Send's place while voice turn by turn is on: "send now" (ringed by the
 * countdown), "stop reading", or an empty place of the same size. While the agent works the
 * message box's own Stop is there, and paused its own Send.
 */
export const VoiceTurnsSlot = ({
  snapshot,
  onSendNow,
  onStopReading,
  labels,
}: VoiceTurnsSlotProps) => {
  const L = useLabels(labels)
  const { status, countdown, words } = snapshot
  if (status === 'working' || status === 'asking' || status === 'paused' || status === 'off')
    return null
  const send = status === 'countdown' || (status === 'listening' && Boolean(words))
  return (
    <span className="awr-face__slot">
      {status === 'countdown' && countdown && (
        <svg className="awr-face__ring" viewBox="0 0 48 48" aria-hidden="true">
          <circle cx="24" cy="24" r="22" />
          <circle
            cx="24"
            cy="24"
            r="22"
            className="awr-face__ringrun"
            strokeDasharray={RING}
            style={{ animationDuration: `${countdown.ms}ms` }}
          />
        </svg>
      )}
      {send && (
        <SettledButton className="awr-sendbtn" onClick={onSendNow} aria-label={L.turns.sendNow}>
          <SendIcon size={16} />
        </SettledButton>
      )}
      {status === 'reading' && (
        <button
          type="button"
          className="awr-sendbtn awr-sendbtn--stop"
          onClick={onStopReading}
          aria-label={L.readAloudStop}
          title={L.readAloudStop}
        >
          <StopIcon size={16} />
        </button>
      )}
    </span>
  )
}
