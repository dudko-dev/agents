// A call for speech that failed while a voice mode listens or reads, in the app's words.
import { useI18n } from '../i18n/react.tsx'

export const ProblemNotice = ({ words, onDismiss }: { words: string; onDismiss: () => void }) => {
  const { t } = useI18n()
  return (
    <p className="notice notice--bar" role="status" data-testid="talk-problem">
      <span>{words}</span>
      <button type="button" className="btn btn--small" onClick={onDismiss}>
        {t('common.dismiss')}
      </button>
    </p>
  )
}
