import type { ToolApprovalMode } from '@dudko.dev/agent-web'
import { useLabels } from '../labels.js'

export interface ApprovalModeSwitchProps {
  mode: ToolApprovalMode
  onChange: (mode: ToolApprovalMode) => void
  /** Which modes to offer, in order (default: all four). */
  modes?: ToolApprovalMode[]
  /** Override the button labels. */
  labels?: Partial<Record<ToolApprovalMode, string>>
  /** Override the hints (each button's title; default: the labels' `modes[mode].hint`). */
  hints?: Partial<Record<ToolApprovalMode, string>>
  disabled?: boolean
  className?: string
}

const DEFAULT_LABELS: Record<ToolApprovalMode, string> = {
  autopilot: 'Autopilot',
  'ask-writes': 'Ask before changes',
  'ask-all': 'Ask always',
  'read-only': 'Read-only',
}

/**
 * A segmented control for the tool-consent policy — the "autopilot" switch.
 * Pair it with {@link useAgent}'s `approvalMode` / `setApprovalMode`.
 */
export const ApprovalModeSwitch = ({
  mode,
  onChange,
  modes = ['autopilot', 'ask-writes', 'ask-all', 'read-only'],
  labels,
  hints,
  disabled,
  className,
}: ApprovalModeSwitchProps) => {
  const L = useLabels()
  return (
    <div
      className={['awr-modeswitch', className].filter(Boolean).join(' ')}
      role="radiogroup"
      aria-label="Tool consent"
    >
      {modes.map((m) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={mode === m}
          title={hints?.[m] ?? L.modes[m].hint}
          className={`awr-modeswitch__opt${mode === m ? ' is-active' : ''}`}
          onClick={() => onChange(m)}
          disabled={disabled}
        >
          {labels?.[m] ?? DEFAULT_LABELS[m]}
        </button>
      ))}
    </div>
  )
}
