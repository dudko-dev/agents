import { type KeyboardEvent, type RefObject } from 'react'
import { SearchIcon, XIcon } from './icons.js'

export interface SearchFieldProps {
  value: string
  onChange: (value: string) => void
  /** The field's name and placeholder. */
  label: string
  clearLabel: string
  inputRef: RefObject<HTMLInputElement | null>
  /** ArrowDown: on to the first result. */
  onArrowDown: () => void
  /** Enter: the first result. */
  onEnter: () => void
}

/**
 * The search field at the top of a side panel: a magnifier, the text, a × that clears it (there
 * all the time, so that nothing moves when it shows), Esc clears.
 */
export const SearchField = ({
  value,
  onChange,
  label,
  clearLabel,
  inputRef,
  onArrowDown,
  onEnter,
}: SearchFieldProps) => {
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // A key that belongs to an input method being composed (Japanese, Chinese, Korean).
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape' && value) {
      // Handled here: an open panel is not closed by the same key.
      e.preventDefault()
      e.stopPropagation()
      onChange('')
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      onArrowDown()
    } else if (e.key === 'Enter') {
      e.preventDefault()
      onEnter()
    }
  }
  return (
    <div className={`awr-find__field${value ? ' has-value' : ''}`}>
      <SearchIcon size={14} className="awr-find__icon" />
      <input
        ref={inputRef}
        className="awr-find__input"
        type="search"
        value={value}
        aria-label={label}
        placeholder={label}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        enterKeyHint="search"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <button
        type="button"
        className="awr-find__clear"
        aria-label={clearLabel}
        title={clearLabel}
        tabIndex={value ? 0 : -1}
        aria-hidden={value ? undefined : true}
        onClick={() => {
          onChange('')
          inputRef.current?.focus({ preventScroll: true })
        }}
      >
        <XIcon size={14} />
      </button>
    </div>
  )
}
