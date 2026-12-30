import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useI18n } from '../../i18n/react.tsx'
import { checkNumber, type NumberField as Bounded } from '../../agent/tuning.ts'

/**
 * A number of the fine settings (a model's or the agent's): empty is Auto, the value Auto gives
 * said beside it (`auto`), a typed value checked against its bounds (`agent/tuning.ts`' `BOUNDS`)
 * and refused in words, "Reset to Auto" while one is set, and what the run takes instead of it
 * when the model cannot take it (`clamped`).
 */
export const TuneNumber = ({
  field,
  label,
  note,
  auto,
  value,
  onSave,
  testId,
  focus = false,
  clamped,
}: {
  field: Bounded
  label: string
  note?: ReactNode
  auto: ReactNode
  value: number | undefined
  onSave: (value: number | undefined) => void
  testId: string
  focus?: boolean
  clamped?: ReactNode
}) => {
  const { t, locale } = useI18n()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState(value === undefined ? '' : String(value))
  const [error, setError] = useState<string | undefined>()
  // Another tab's change (or a reset) is shown as it is stored.
  useEffect(() => {
    setText(value === undefined ? '' : String(value))
    setError(undefined)
  }, [value])
  useEffect(() => {
    if (focus) input.current?.focus()
  }, [focus])
  const save = () => {
    if (text.trim() === '') {
      setError(undefined)
      onSave(undefined)
      return
    }
    const checked = checkNumber(field, text)
    if ('value' in checked) {
      setError(undefined)
      onSave(checked.value)
      return
    }
    const n = (v: number) => v.toLocaleString(locale)
    setError(
      checked.error === 'number'
        ? t('tune.errNumber')
        : t('tune.errRange', { min: n(checked.min), max: n(checked.max) }),
    )
  }
  return (
    <div className="field tune" data-testid={testId}>
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      {note && <p className="hint">{note}</p>}
      <div className="tune__row">
        <input
          ref={input}
          id={id}
          className="input tune__input"
          inputMode="numeric"
          autoComplete="off"
          placeholder={t('tune.optAuto')}
          value={text}
          // Saved in place: what is stored is no longer unsaved (`state/reload-safety.ts`).
          data-saved={value ?? ''}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-auto`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              save()
            }
          }}
        />
        <button type="button" className="btn btn--small" onClick={save}>
          {t('tune.save')}
        </button>
        {value !== undefined && (
          <button
            type="button"
            className="btn btn--small btn--ghost"
            onClick={() => {
              setText('')
              setError(undefined)
              onSave(undefined)
            }}
          >
            {t('tune.reset')}
          </button>
        )}
      </div>
      <p id={`${id}-auto`} className="muted small" data-auto>
        {auto}
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {clamped && (
        <p className="note" data-clamped>
          {clamped}
        </p>
      )}
    </div>
  )
}

/** A choice of the fine settings: Auto first (empty), the value Auto gives said under it. */
export const TuneSelect = <V extends string>({
  label,
  note,
  auto,
  value,
  options,
  onChange,
  testId,
  focus = false,
}: {
  label: string
  note?: ReactNode
  auto: ReactNode
  value: V | ''
  options: readonly { value: V; label: string }[]
  onChange: (value: V | undefined) => void
  testId: string
  focus?: boolean
}) => {
  const { t } = useI18n()
  const id = useId()
  const select = useRef<HTMLSelectElement>(null)
  useEffect(() => {
    if (focus) select.current?.focus()
  }, [focus])
  return (
    <div className="field tune" data-testid={testId}>
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      {note && <p className="hint">{note}</p>}
      <select
        ref={select}
        id={id}
        className="select"
        value={value}
        onChange={(e) => onChange((e.target.value || undefined) as V | undefined)}
      >
        <option value="">{t('tune.optAuto')}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <p className="muted small" data-auto>
        {auto}
      </p>
    </div>
  )
}
