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
