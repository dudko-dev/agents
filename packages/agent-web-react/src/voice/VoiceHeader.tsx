import { formatVoiceClock } from '@dudko.dev/agent-web-ui/voice-session'
import { useLabels, type AgentLabelsOverride } from '../index.js'
import { ShieldIcon } from '../components/icons.js'
import { cx } from './shared.js'

export interface VoiceTimerProps {
  elapsedSeconds: number
  /** The dot and the time alone (a narrow header). */
  compact?: boolean
  /** A tap, and what it does (the button's name). Without them it is a plain indicator. */
  onClick?: () => void
  action?: string
  /** What the indicator is of (default: the conversation). */
  name?: string
  labels?: AgentLabelsOverride
  className?: string
}

/** The header's indicator of a running conversation, with its time. */
export const VoiceTimer = ({
  elapsedSeconds,
  compact,
  onClick,
  action,
  name,
  labels,
  className,
}: VoiceTimerProps) => {
  const L = useLabels(labels)
  const content = (
    <span className="awr-voicechip__face">
      <span className="awr-voicechip__dot" aria-hidden="true" />
      {!compact && (
        <>
          <span className="awr-voicechip__word">{name ?? L.voice.conversation}</span>
          <span aria-hidden="true">·</span>
        </>
      )}
      <bdi className="awr-voicechip__time">{formatVoiceClock(elapsedSeconds)}</bdi>
    </span>
  )
  const names = cx('awr-voicechip', className)
  return onClick ? (
    <button
      type="button"
      className={names}
      aria-label={
        action ? `${name ?? L.voice.conversation}: ${action}` : (name ?? L.voice.conversation)
      }
      title={action}
      onClick={onClick}
    >
      {content}
    </button>
  ) : (
    <span className={names} role="timer" aria-label={name ?? L.voice.title}>
      {content}
    </span>
  )
}

export interface VoiceAutopilotProps {
  /** Switch it off. Without it the badge only says that it is on. */
  onOff?: () => void
  /** The shield alone (a narrow header). */
  compact?: boolean
  labels?: AgentLabelsOverride
  className?: string
}

/** "Autopilot" in the header while a conversation runs actions without questions. */
export const VoiceAutopilot = ({ onOff, compact, labels, className }: VoiceAutopilotProps) => {
  const L = useLabels(labels)
  const content = (
    <>
      <ShieldIcon size={14} />
      {!compact && <span className="awr-voiceauto__word">{L.voice.autopilot}</span>}
    </>
  )
  const names = cx('awr-voiceauto', className)
  return onOff ? (
    <button
      type="button"
      className={names}
      aria-label={L.voice.autopilotOff}
      title={L.voice.autopilotOff}
      onClick={onOff}
    >
      {content}
    </button>
  ) : (
    <span className={names} role="img" aria-label={L.voice.autopilot} title={L.voice.autopilot}>
      {content}
    </span>
  )
}
