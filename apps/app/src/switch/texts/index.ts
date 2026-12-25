import type { Locale } from '../../i18n/detect.ts'
import { en, type SwitchTexts } from './en.ts'

export { en, type SwitchKey, type SwitchTexts } from './en.ts'

type Loader = () => Promise<{ default: SwitchTexts }>

/** Every locale but English, each its own chunk, as the app's catalogs are. */
export const LOADERS: Record<Exclude<Locale, 'en'>, Loader> = {
  ru: () => import('./ru.ts'),
  uk: () => import('./uk.ts'),
  be: () => import('./be.ts'),
  pl: () => import('./pl.ts'),
  cs: () => import('./cs.ts'),
  sk: () => import('./sk.ts'),
  hr: () => import('./hr.ts'),
  sr: () => import('./sr.ts'),
  'sr-Latn': () => import('./sr-Latn.ts'),
  bg: () => import('./bg.ts'),
  ro: () => import('./ro.ts'),
  hu: () => import('./hu.ts'),
  de: () => import('./de.ts'),
  fr: () => import('./fr.ts'),
  it: () => import('./it.ts'),
  es: () => import('./es.ts'),
  pt: () => import('./pt.ts'),
  nl: () => import('./nl.ts'),
  da: () => import('./da.ts'),
  sv: () => import('./sv.ts'),
  nb: () => import('./nb.ts'),
  fi: () => import('./fi.ts'),
  el: () => import('./el.ts'),
  sq: () => import('./sq.ts'),
  ca: () => import('./ca.ts'),
  tr: () => import('./tr.ts'),
  'es-419': () => import('./es-419.ts'),
  'pt-BR': () => import('./pt-BR.ts'),
  'fr-CA': () => import('./fr-CA.ts'),
  ht: () => import('./ht.ts'),
  qu: () => import('./qu.ts'),
  gn: () => import('./gn.ts'),
}

/**
 * The strings of a locale; English where its chunk does not load. `host`: what the page's host
 * words otherwise (`AppHost.switchTexts`), over them; the app's own words where that fails.
 */
export const loadSwitchTexts = async (
  locale: Locale,
  host?: (locale: Locale) => Promise<Partial<SwitchTexts>>,
): Promise<SwitchTexts> => {
  const texts =
    locale === 'en' ? en : (await LOADERS[locale]().catch(() => ({ default: en }))).default
  return host ? { ...texts, ...(await host(locale).catch(() => ({}))) } : texts
}
