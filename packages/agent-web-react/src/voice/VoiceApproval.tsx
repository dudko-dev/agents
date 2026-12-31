import { useId, type ReactNode } from 'react'
import { voiceApprovalSayText, type VoiceViewApproval } from '@dudko.dev/agent-web-ui/voice-session'
import { useLabels, type AgentLabelsOverride } from '../index.js'
import { ShieldIcon } from '../components/icons.js'
import { SettledButton } from './SettledButton.js'
import { cx } from './shared.js'

/** What is quoted in the "Say ..." line, in the quotes of each language. */
const QUOTED = /(«[^«»]*»|„[^„“”]*[“”]|“[^“”]*”|‘[^‘’]*’|”[^”]*”)/

const withQuoted = (line: string): ReactNode[] =>
  line.split(QUOTED).map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part))

export interface VoiceApprovalProps {
  approval: VoiceViewApproval
  /** The person's own tap. What was said is decided by the session, never here. */
  onAnswer: (id: string, decision: 'allow' | 'deny') => void
  /** Whether an answer said aloud counts now (default true): without it, no line of what to say. */
  spoken?: boolean
  labels?: AgentLabelsOverride
  className?: string
}

/** A request for approval in a conversation: what is asked, what to say, and both buttons. */
export const VoiceApproval = ({
  approval,
  onAnswer,
  spoken = true,
  labels,
  className,
}: VoiceApprovalProps) => {
  const L = useLabels(labels)
  const titleId = useId()
  return (
    <div className={cx('awr-voiceask', className)} role="group" aria-labelledby={titleId}>
      <div className="awr-voiceask__title" id={titleId}>
        <ShieldIcon size={18} />
        <span dir="auto">{approval.title ?? L.voice.allowTitle}</span>
      </div>
      {approval.task && (
        <p className="awr-voiceask__task" title={approval.task}>
          {L.voice.taskOf(`\u2068${approval.task}\u2069`)}
        </p>
      )}
      {approval.detail !== undefined ? (
        <code className="awr-voiceask__detail" dir="auto">
          {approval.detail}
        </code>
      ) : (
        <p className="awr-voiceask__question" dir="auto">
          {approval.question}
        </p>
      )}
      {(spoken || approval.auto) && (
        <p className="awr-voiceask__say">
          {approval.auto ? approval.auto.line : withQuoted(voiceApprovalSayText(approval, L))}
        </p>
      )}
      <div className="awr-voiceask__actions">
        {!approval.auto && (
          <SettledButton
            key={approval.id}
            className="awr-btn awr-btn--primary"
            onClick={() => onAnswer(approval.id, 'allow')}
          >
            {L.voice.allow}
          </SettledButton>
        )}
        <button type="button" className="awr-btn" onClick={() => onAnswer(approval.id, 'deny')}>
          {approval.auto?.stop ?? L.deny}
        </button>
      </div>
    </div>
  )
}
