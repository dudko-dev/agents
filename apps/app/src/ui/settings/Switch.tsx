/** An on / off switch: a checkbox with the switch role, 44 px to touch, named by `label`. */
export const Switch = ({
  checked,
  label,
  disabled,
  describedBy,
  onChange,
}: {
  checked: boolean
  /** What it switches, for a screen reader (the row shows the name beside it). */
  label: string
  disabled?: boolean
  /** The id of what else a screen reader says of it. */
  describedBy?: string
  onChange: (on: boolean) => void
}) => (
  <label className="switch" title={label}>
    <input
      type="checkbox"
      role="switch"
      aria-label={label}
      aria-describedby={describedBy}
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
    />
    <span className="switch__track" aria-hidden="true" />
  </label>
)
