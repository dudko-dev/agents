/**
 * The UI languages: every European and American language with an audience of about three million
 * or more, and the regional variants of the Americas. English is the source; `en-US` is `en`.
 */
export const LOCALES = [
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

export type Locale = (typeof LOCALES)[number]

export const isLocale = (value: unknown): value is Locale =>
  typeof value === 'string' && (LOCALES as readonly string[]).includes(value)

/**
 * Languages the app does not have, mapped to the nearest one it has. Used only when nothing in the
 * browser's list matches: someone whose list also names a language we have gets that one.
 */
export const NEAREST: Record<string, Locale> = {
  bs: 'hr',
  mk: 'bg',
  gl: 'es',
  eu: 'es',
  ay: 'es',
  lb: 'de',
}

/** Spanish of Latin America and the Caribbean: CLDR's `es-419`, which `es-US` belongs to too. */
const LATAM = new Set(
  (
    '419 AR BO BR BZ CL CO CR CU DO EC GT HN MX NI PA PE PR PY SV US UY VE ' +
    'AG AI AW BB BL BM BQ BS CW DM FK GD GF GP GY HT JM KN KY LC MF MQ MS SR SX TC TT VC VG VI'
  ).split(' '),
)

/**
 * The app's locale for one BCP 47 tag, or undefined: the exact tag, then by script and region
 * (`es-MX` → `es-419`, `pt-PT` → `pt`, `sr-Latn-RS` → `sr-Latn`, `sr-ME` → `sr-Latn` by its
 * likely script, `no` / `nn` → `nb`, `en-GB` → `en`), then the language alone.
 */
export const matchLocale = (tag: string): Locale | undefined => {
  let locale: Intl.Locale
  try {
    locale = new Intl.Locale(tag)
  } catch {
    return undefined
  }
  const canonical = locale.toString()
  const exact = LOCALES.find((l) => l.toLowerCase() === canonical.toLowerCase())
  if (exact) return exact
  const { language, region } = locale
  switch (language) {
    case 'es':
      return region && LATAM.has(region) ? 'es-419' : 'es'
    case 'pt':
      return region === 'BR' ? 'pt-BR' : 'pt'
    case 'fr':
      return region === 'CA' ? 'fr-CA' : 'fr'
    case 'sr': {
      let script = locale.script
      try {
        script ??= locale.maximize().script
      } catch {
        /* no likely-subtags data: Cyrillic, the default */
      }
      return script === 'Latn' ? 'sr-Latn' : 'sr'
    }
    case 'sh':
      return 'sr-Latn'
    case 'no':
    case 'nn':
      return 'nb'
  }
  return isLocale(language) ? language : undefined
}

/**
 * The UI language for the browser's list (`navigator.languages`, in the user's order): the first
 * tag the app has, else the nearest language for a tag it does not have (`NEAREST`), else English.
 */
export const detectLocale = (languages: readonly string[]): Locale => {
  for (const tag of languages) {
    const found = matchLocale(tag)
    if (found) return found
  }
  for (const tag of languages) {
    let language: string
    try {
      language = new Intl.Locale(tag).language
    } catch {
      continue
    }
    const nearest = NEAREST[language]
    if (nearest) return nearest
  }
  return 'en'
}
