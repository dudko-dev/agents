import { forwardRef } from 'react'
import { useLabels, type AgentLabelsOverride } from '../index.js'
import { HeadphonesIcon } from './icons.js'
import { cx } from './shared.js'

export interface VoiceButtonProps {
  /** A conversation starts only from a tap: start it, or open the dialog, in this handler. */
  onClick: () => void
  disabled?: boolean
  /** The tap opens a dialog (default true). */
  opensDialog?: boolean
  labels?: AgentLabelsOverride
  className?: string
}

/** The header's way into a conversation by voice. */
export const VoiceButton = forwardRef<HTMLButtonElement, VoiceButtonProps>(
  ({ onClick, disabled, opensDialog = true, labels, className }, ref) => {
    const L = useLabels(labels)
    return (
      <button
        ref={ref}
        type="button"
        className={cx('awr-iconbtn awr-voiceentry', className)}
        aria-label={L.voice.title}
        title={L.voice.title}
        aria-haspopup={opensDialog ? 'dialog' : undefined}
        disabled={disabled}
        onClick={onClick}
      >
        <HeadphonesIcon size={18} />
      </button>
    )
  },
)
VoiceButton.displayName = 'VoiceButton'
