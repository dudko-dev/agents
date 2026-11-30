import { useEffect, useId, useRef, type ReactNode } from 'react'
import { useI18n } from '../i18n/react.tsx'

/**
 * A modal dialog: the browser's own `<dialog>` (`showModal`: focus kept inside, the page behind
 * inert, Esc closes), with a title and a Close button. Esc and Close both call `onClose`; the
 * owner unmounts it - and with it every field it holds (a passphrase is gone with its input).
 */
export const Dialog = ({
  title,
  onClose,
  children,
  busy = false,
  testId,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  /** While work goes on, Esc and Close do nothing (the work would go on without its dialog). */
  busy?: boolean
  testId?: string
}) => {
  const { t } = useI18n()
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
    return () => dialog?.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby={id}
      data-testid={testId}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) onClose()
      }}
    >
      <div className="dialog__head">
        <h2 id={id} className="dialog__title">
          {title}
        </h2>
        <button
          type="button"
          className="iconbtn dialog__close"
          aria-label={t('common.close')}
          title={t('common.close')}
          disabled={busy}
          onClick={onClose}
        >
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <path
              d="M6 6l12 12M18 6 6 18"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </div>
      <div className="dialog__body">{children}</div>
    </dialog>
  )
}
