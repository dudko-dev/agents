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

/** The catalog of a locale (English at once; the rest from their chunks). */
export const loadCatalog = async (locale: Locale): Promise<Catalog> =>
  locale === 'en' ? en : (await LOADERS[locale]()).default
