import { loadVoiceWords } from '@dudko.dev/agent-web-ui/locales/voice'
import { words as english } from '@dudko.dev/agent-web-ui/locales/voice/en'
import type { VoiceChatWords } from '@dudko.dev/agent-web-ui/voice-session'
import { en, type Catalog } from './en.ts'
import type { Locale } from './detect.ts'

type Loader = () => Promise<{ default: Catalog }>

/**
 * Every locale but English, each its own chunk: a literal `import()` per file, so the bundler
 * splits them and the page downloads only the one it shows (English is in the main bundle).
 */
export const LOADERS: Record<Exclude<Locale, 'en'>, Loader> = {
  ru: () => import('./locales/ru.ts'),
  uk: () => import('./locales/uk.ts'),
  be: () => import('./locales/be.ts'),
  pl: () => import('./locales/pl.ts'),
  cs: () => import('./locales/cs.ts'),
  sk: () => import('./locales/sk.ts'),
  hr: () => import('./locales/hr.ts'),
  sr: () => import('./locales/sr.ts'),
  'sr-Latn': () => import('./locales/sr-Latn.ts'),
  bg: () => import('./locales/bg.ts'),
  ro: () => import('./locales/ro.ts'),
  hu: () => import('./locales/hu.ts'),
  de: () => import('./locales/de.ts'),
  fr: () => import('./locales/fr.ts'),
  it: () => import('./locales/it.ts'),
  es: () => import('./locales/es.ts'),
  pt: () => import('./locales/pt.ts'),
  nl: () => import('./locales/nl.ts'),
  da: () => import('./locales/da.ts'),
  sv: () => import('./locales/sv.ts'),
  nb: () => import('./locales/nb.ts'),
  fi: () => import('./locales/fi.ts'),
  el: () => import('./locales/el.ts'),
  sq: () => import('./locales/sq.ts'),
  ca: () => import('./locales/ca.ts'),
  tr: () => import('./locales/tr.ts'),
  'es-419': () => import('./locales/es-419.ts'),
  'pt-BR': () => import('./locales/pt-BR.ts'),
  'fr-CA': () => import('./locales/fr-CA.ts'),
  ht: () => import('./locales/ht.ts'),
  qu: () => import('./locales/qu.ts'),
  gn: () => import('./locales/gn.ts'),
}

/** What a voice conversation says and listens for, of the languages loaded so far. */
const voices = new Map<string, VoiceChatWords>([['en', english]])

/** The library's words of a voice conversation in a locale, loaded with its catalog. */
export const voiceWordsIn = (locale: string): VoiceChatWords => voices.get(locale) ?? english

/**
 * The catalog of a locale (English at once; the rest from their chunks), and the words of a voice
 * conversation in it: without those the conversation speaks English.
 */
export const loadCatalog = async (locale: Locale): Promise<Catalog> => {
  if (locale === 'en') return en
  const [catalog, words] = await Promise.all([
    LOADERS[locale](),
    loadVoiceWords(locale).catch(() => undefined),
  ])
  if (words) voices.set(locale, words)
  return catalog.default
}
