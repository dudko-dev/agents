import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { AgentLabelsOverride } from '@dudko.dev/agent-web-react'
import { host } from '#app-host'
import { agentLabelsOf, loadChatLabels } from './agent-labels.ts'
import { loadCatalog } from './catalogs.ts'
import { detectLocale, type Locale } from './detect.ts'
import { en, type Catalog } from './en.ts'
import { createTranslator, type Translate } from './format.ts'
import { setServerKindName } from '../providers/servers.ts'
import { setOnDeviceName } from '../providers/webllm.ts'

export interface I18n {
  /** The UI language in effect. */
  locale: Locale
  /** The setting: 'auto' (the browser's languages) or a language the user chose. */
  language: 'auto' | Locale
  /** The language 'auto' resolves to. */
  detected: Locale
  t: Translate
  /** The chat components' labels in this language. */
  labels: AgentLabelsOverride
  setLanguage: (language: 'auto' | Locale) => Promise<void>
}

const I18nContext = createContext<I18n | undefined>(undefined)

export const browserLocale = (): Locale =>
  detectLocale(
    typeof navigator === 'undefined'
      ? []
      : navigator.languages?.length
        ? navigator.languages
        : [navigator.language],
  )

/** `<html lang>` follows the UI language (screen readers, hyphenation, fonts). */
const applyDocumentLanguage = (locale: Locale) => {
  document.documentElement.lang = locale
}

/** The language shown: its catalog and the chat's labels (`loadChatLabels`), loaded. */
interface Words {
  language: 'auto' | Locale
  locale: Locale
  catalog: Catalog
  chat: AgentLabelsOverride
}

export const I18nProvider = ({
  initial,
  onLanguage,
  followLanguage,
  children,
}: {
  /** `late`: the language chosen, where it was not there in time and `initial` is English. */
  initial: Words & { late?: Promise<Words> }
  /** The person chose a language here: kept. */
  onLanguage: (language: 'auto' | Locale) => void
  /** The language chosen in another tab, as it changes: shown here too (and not kept again). */
  followLanguage?: (apply: (language: 'auto' | Locale) => void) => () => void
  children: ReactNode
}) => {
  const [state, setState] = useState<Words>(initial)
  useEffect(() => {
    let live = true
    void initial.late?.then((words) => {
      if (!live) return
      // Not over a language picked while it was on its way.
      setState((now) => {
        if (now !== initial) return now
        applyDocumentLanguage(words.locale)
        return words
      })
    })
    return () => {
      live = false
    }
  }, [initial])
  const detected = useMemo(browserLocale, [])
  const t = useMemo(() => {
    const translate = createTranslator(state.locale, state.catalog, en)
    // The providers whose names are words, not brands ("Your server", "On this device"): read in
    // this language wherever a provider's name is shown (`PROVIDERS.local.label` - and a server
    // the person did not name -, `.webllm.label`).
    setServerKindName(translate('prov.localName'))
    setOnDeviceName(translate('prov.webllmName'))
    return translate
  }, [state])
  // The host's own wording over them (`AppHost.chatLabels`: none on the web).
  const labels = useMemo(
    () => ({ ...agentLabelsOf(t, state.chat), ...host.chatLabels }),
    [t, state.chat],
  )
  const show = useCallback(
    async (language: 'auto' | Locale) => {
      const locale = language === 'auto' ? detected : language
      const [catalog, chat] = await Promise.all([
        loadCatalog(locale).catch(() => en),
        loadChatLabels(locale).catch(() => ({})),
      ])
      applyDocumentLanguage(locale)
      setState({ language, locale, catalog, chat })
    },
    [detected],
  )
  const setLanguage = useCallback(
    async (language: 'auto' | Locale) => {
      await show(language)
      onLanguage(language)
    },
    [show, onLanguage],
  )
  const shown = useRef(state.language)
  shown.current = state.language
  useEffect(
    () =>
      followLanguage?.((language) => {
        if (language !== shown.current) void show(language)
      }),
    [followLanguage, show],
  )
  const value = useMemo<I18n>(
    () => ({ locale: state.locale, language: state.language, detected, t, labels, setLanguage }),
    [state, detected, t, labels, setLanguage],
  )
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export const useI18n = (): I18n => {
  const ctx = useContext(I18nContext)
  if (!ctx) throw new Error('useI18n outside <I18nProvider>')
  return ctx
}

export { applyDocumentLanguage }
