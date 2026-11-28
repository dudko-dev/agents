import { useI18n } from '../i18n/react.tsx'
import { BackIcon, CloseIcon } from './Mark.tsx'

/**
 * The header of every screen above the chat (Settings, a provider's models, a key form). It
 * stays in view while the screen scrolls: Back goes one level up, and Close - there whenever
 * there is a chat to go to - leaves every level at once.
 */
export const ScreenHead = ({
  title,
  onBack,
  onClose,
}: {
  title: string
  onBack: () => void
  /** Straight to the chat. Absent when no provider is connected: Back leads to the start screen. */
  onClose?: () => void
}) => {
  const { t } = useI18n()
  return (
    <header className="screenhead">
      <div className="screenhead__row">
        <button
          type="button"
          className="iconbtn"
          onClick={onBack}
          aria-label={t('key.back')}
          title={t('key.back')}
        >
          <BackIcon />
        </button>
        <h1 className="screenhead__title">{title}</h1>
        {onClose && (
          <button
            type="button"
            className="iconbtn screenhead__close"
            onClick={onClose}
            aria-label={t('set.back')}
            title={t('set.back')}
          >
            <CloseIcon />
          </button>
        )}
      </div>
    </header>
  )
}
