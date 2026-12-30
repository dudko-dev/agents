import type { Catalog, MessageKey } from './en.ts'
import type { Entry, Params } from './types.ts'

/** `t(key, params)`: the entry of the UI language, its plural form, its placeholders filled. */
export type Translate = (key: MessageKey, params?: Params) => string

const PLACEHOLDER = /\{(\w+)\}/g

/** The names of the placeholders a text uses, sorted (the tests hold every locale to English's). */
export const placeholdersOf = (text: string): string[] =>
  [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1]))].sort()

/** The plural form of `entry` for `count` in `locale` (`other` when the form is missing). */
export const pluralForm = (entry: Entry, count: number, rules: Intl.PluralRules): string => {
  if (typeof entry === 'string') return entry
  const category = rules.select(count) as keyof typeof entry
  return entry[category] ?? entry.other
}

const LOCALES = new WeakMap<Translate, string>()

/** The language a translator made here translates into; English for any other. */
export const localeOf = (t: Translate): string => LOCALES.get(t) ?? 'en'

/**
 * A translator over a catalog. Plural entries are chosen by `params.count` through
 * `Intl.PluralRules`, numbers are formatted with `Intl.NumberFormat`, and a key a catalog
 * lacks (never, by the tests) falls back to English.
 */
export const createTranslator = (
  locale: string,
  catalog: Catalog,
  fallback: Catalog,
): Translate => {
  const rules = new Intl.PluralRules(locale)
  const numbers = new Intl.NumberFormat(locale)
  const translate: Translate = (key, params) => {
    const entry: Entry = catalog[key] ?? fallback[key]
    const text = pluralForm(entry, Number(params?.count ?? 0), rules)
    if (!params) return text
    return text.replace(PLACEHOLDER, (whole, name: string) => {
      const value = params[name]
      if (value === undefined) return whole
      return typeof value === 'number' ? numbers.format(value) : value
    })
  }
  LOCALES.set(translate, locale)
  return translate
}

/** A token count the way a person reads it: 12 345 → "12K" (or the locale's own short form). */
export const formatTokens = (locale: string, tokens: number): string =>
  new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(tokens)

/** A date and time in the locale's medium form. */
export const formatDateTime = (locale: string, ms: number): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(ms)

/**
 * A file's size the way a person reads it: bytes, kB, MB or GB in the locale's own form - every
 * step 1,024 of the one before (as Chrome's and Firefox's storage pages count), so a size never
 * reads as four digits of MB: 1,024 MB and over is GB ("2.1 GB").
 */
export const formatBytes = (locale: string, bytes: number): string => {
  const [value, unit] =
    bytes < 1024
      ? [bytes, 'byte']
      : bytes < 1024 ** 2
        ? [bytes / 1024, 'kilobyte']
        : bytes < 1024 ** 3
          ? [bytes / 1024 ** 2, 'megabyte']
          : [bytes / 1024 ** 3, 'gigabyte']
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit,
    // Bytes in full: the short form is "25 byte" in English (and "byte" in Japanese) - the long
    // one is "25 bytes", "25 байт", "25 バイト". kB, MB and GB stay short.
    unitDisplay: unit === 'byte' ? 'long' : 'short',
    maximumFractionDigits: unit === 'megabyte' || unit === 'gigabyte' ? 1 : 0,
  }).format(value)
}
