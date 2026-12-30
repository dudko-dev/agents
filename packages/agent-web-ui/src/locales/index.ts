import type { AgentLabelsOverride } from '../labels.js'
import { agentLabelLocaleOf, type AgentLabelLocale } from './tags.js'
import type { AgentLabelCatalog } from './types.js'

export { labelsFromCatalog } from './build.js'
export * from './tags.js'
export type * from './types.js'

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

/**
 * The chat's labels in the language of `tag` (`agentLabelLocaleOf`), loaded on demand - pass them
 * to `<AgentLabelsProvider labels>` or a component's `labels` prop. Anything they do not cover
 * stays `defaultLabels`' English.
 */
export const loadAgentLabels = async (tag: string): Promise<AgentLabelsOverride> =>
  (await LOADERS[agentLabelLocaleOf(tag)]()).labels
