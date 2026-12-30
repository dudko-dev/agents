import type { VoiceChatWords } from '../voice/chat-words.js'
import { agentLabelLocaleOf, type AgentLabelLocale } from './tags.js'

export { voiceWordsFromCatalog, type VoiceWordsCatalog } from './voice/build.js'

/**
 * One literal `import()` per language, as the chat's labels have: a file of its own, so a page that
 * never talks downloads none of them.
 */
const LOADERS: Record<AgentLabelLocale, () => Promise<{ words: VoiceChatWords }>> = {
  en: () => import('./voice/en.js'),
  ru: () => import('./voice/ru.js'),
  uk: () => import('./voice/uk.js'),
  be: () => import('./voice/be.js'),
  pl: () => import('./voice/pl.js'),
  cs: () => import('./voice/cs.js'),
  sk: () => import('./voice/sk.js'),
  hr: () => import('./voice/hr.js'),
  sr: () => import('./voice/sr.js'),
  'sr-Latn': () => import('./voice/sr-Latn.js'),
  bg: () => import('./voice/bg.js'),
  ro: () => import('./voice/ro.js'),
  hu: () => import('./voice/hu.js'),
  de: () => import('./voice/de.js'),
  fr: () => import('./voice/fr.js'),
  it: () => import('./voice/it.js'),
  es: () => import('./voice/es.js'),
  pt: () => import('./voice/pt.js'),
  nl: () => import('./voice/nl.js'),
  da: () => import('./voice/da.js'),
  sv: () => import('./voice/sv.js'),
  nb: () => import('./voice/nb.js'),
  fi: () => import('./voice/fi.js'),
  el: () => import('./voice/el.js'),
  sq: () => import('./voice/sq.js'),
  ca: () => import('./voice/ca.js'),
  tr: () => import('./voice/tr.js'),
  'es-419': () => import('./voice/es-419.js'),
  'pt-BR': () => import('./voice/pt-BR.js'),
  'fr-CA': () => import('./voice/fr-CA.js'),
  ht: () => import('./voice/ht.js'),
  qu: () => import('./voice/qu.js'),
  gn: () => import('./voice/gn.js'),
}

/**
 * What a voice conversation says and listens for in the language of `tag` (`agentLabelLocaleOf`):
 * the `words` of `createVoiceChat`. "Stop" in English is heard in every language.
 */
export const loadVoiceWords = async (tag: string): Promise<VoiceChatWords> =>
  (await LOADERS[agentLabelLocaleOf(tag)]()).words
