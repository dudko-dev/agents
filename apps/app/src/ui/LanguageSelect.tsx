import { useI18n } from '../i18n/react.tsx'
import { LOCALES, type Locale } from '../i18n/detect.ts'
import { LOCALE_META } from '../i18n/meta.ts'

/** The UI language: automatic (the browser's), or any of the app's, each in its own name. */
export const LanguageSelect = ({ id, compact = false }: { id: string; compact?: boolean }) => {
  const { t, language, detected, setLanguage } = useI18n()
  return (
    <select
      id={id}
      className={compact ? 'select select--compact' : 'select'}
      value={language}
      aria-label={t('set.language')}
      onChange={(e) => void setLanguage(e.target.value as 'auto' | Locale)}
    >
      <option value="auto">
        {t('set.languageAuto', { language: LOCALE_META[detected].name })}
      </option>
      {LOCALES.map((l) => (
        <option key={l} value={l} lang={l}>
          {LOCALE_META[l].name}
        </option>
      ))}
    </select>
  )
}
