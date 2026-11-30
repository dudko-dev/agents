import type { AgentLabelsOverride } from '../labels.js'
import type { AgentLabelCatalog } from './types.js'

export { labelsFromCatalog } from './build.js'
export type * from './types.js'

/**
 * The languages the chat's labels come in: the tags of `@dudko.dev/agent-web-ui/locales/<tag>`.
 * `ht`, `qu` and `gn` are machine-made, not reviewed by a native speaker yet.
 */
export const AGENT_LABEL_LOCALES = [
  'en',
  'ru',
  'uk',
  'be',
  'pl',
  'cs',
  'sk',
  'hr',
  'sr',
  'sr-Latn',
  'bg',
  'ro',
  'hu',
  'de',
  'fr',
  'it',
  'es',
  'pt',
  'nl',
  'da',
  'sv',
  'nb',
  'fi',
  'el',
  'sq',
  'ca',
  'tr',
  'es-419',
  'pt-BR',
  'fr-CA',
  'ht',
  'qu',
  'gn',
] as const

export type AgentLabelLocale = (typeof AGENT_LABEL_LOCALES)[number]

/**
 * One literal `import()` per language: a bundler splits each into a chunk of its own, and a page
 * downloads only the one it loads (and the small builder they share).
 */
const LOADERS: Record<
  AgentLabelLocale,
  () => Promise<{ labels: AgentLabelsOverride; catalog: AgentLabelCatalog }>
> = {
  en: () => import('./en.js'),
  ru: () => import('./ru.js'),
  uk: () => import('./uk.js'),
  be: () => import('./be.js'),
  pl: () => import('./pl.js'),
  cs: () => import('./cs.js'),
  sk: () => import('./sk.js'),
  hr: () => import('./hr.js'),
  sr: () => import('./sr.js'),
  'sr-Latn': () => import('./sr-Latn.js'),
  bg: () => import('./bg.js'),
  ro: () => import('./ro.js'),
  hu: () => import('./hu.js'),
  de: () => import('./de.js'),
  fr: () => import('./fr.js'),
  it: () => import('./it.js'),
  es: () => import('./es.js'),
  pt: () => import('./pt.js'),
  nl: () => import('./nl.js'),
  da: () => import('./da.js'),
  sv: () => import('./sv.js'),
  nb: () => import('./nb.js'),
  fi: () => import('./fi.js'),
  el: () => import('./el.js'),
  sq: () => import('./sq.js'),
  ca: () => import('./ca.js'),
  tr: () => import('./tr.js'),
  'es-419': () => import('./es-419.js'),
  'pt-BR': () => import('./pt-BR.js'),
  'fr-CA': () => import('./fr-CA.js'),
  ht: () => import('./ht.js'),
  qu: () => import('./qu.js'),
  gn: () => import('./gn.js'),
}

const BY_LOWER = new Map<string, AgentLabelLocale>(
  AGENT_LABEL_LOCALES.map((t) => [t.toLowerCase(), t]),
)

/**
 * The language of the labels for a BCP 47 tag: the exact tag (`pt-BR`), then its language and
 * script (`sr-Latn-RS` → `sr-Latn`), then its language alone (`de-AT` → `de`, `no` → `nb`),
 * then English - also for a tag that is not one.
 */
export const agentLabelLocaleOf = (tag: string): AgentLabelLocale => {
  let locale: Intl.Locale
  try {
    locale = new Intl.Locale(tag)
  } catch {
    return 'en'
  }
  const language = locale.language === 'no' ? 'nb' : locale.language
  const candidates = [
    locale.toString(),
    locale.script ? `${language}-${locale.script}` : '',
    language,
  ]
  for (const candidate of candidates) {
    const found = BY_LOWER.get(candidate.toLowerCase())
    if (found) return found
  }
  return 'en'
}

/**
 * The chat's labels in the language of `tag` (`agentLabelLocaleOf`), loaded on demand - pass them
 * to `<AgentLabelsProvider labels>` or a component's `labels` prop. Anything they do not cover
 * stays `defaultLabels`' English.
 */
export const loadAgentLabels = async (tag: string): Promise<AgentLabelsOverride> =>
  (await LOADERS[agentLabelLocaleOf(tag)]()).labels
