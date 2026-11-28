import type { Locale } from './detect.ts'

export interface LocaleMeta {
  /** The language's own name, as the language picker shows it. */
  name: string
  /**
   * False until a native speaker has read the catalog: written by the author with care, but for
   * a language with few UI conventions to lean on.
   */
  reviewed: boolean
}

export const LOCALE_META: Record<Locale, LocaleMeta> = {
  en: { name: 'English', reviewed: true },
  ru: { name: 'Русский', reviewed: true },
  uk: { name: 'Українська', reviewed: true },
  be: { name: 'Беларуская', reviewed: true },
  pl: { name: 'Polski', reviewed: true },
  cs: { name: 'Čeština', reviewed: true },
  sk: { name: 'Slovenčina', reviewed: true },
  hr: { name: 'Hrvatski', reviewed: true },
  sr: { name: 'Српски', reviewed: true },
  'sr-Latn': { name: 'Srpski (latinica)', reviewed: true },
  bg: { name: 'Български', reviewed: true },
  ro: { name: 'Română', reviewed: true },
  hu: { name: 'Magyar', reviewed: true },
  de: { name: 'Deutsch', reviewed: true },
  fr: { name: 'Français', reviewed: true },
  it: { name: 'Italiano', reviewed: true },
  es: { name: 'Español (España)', reviewed: true },
  pt: { name: 'Português (Portugal)', reviewed: true },
  nl: { name: 'Nederlands', reviewed: true },
  da: { name: 'Dansk', reviewed: true },
  sv: { name: 'Svenska', reviewed: true },
  nb: { name: 'Norsk bokmål', reviewed: true },
  fi: { name: 'Suomi', reviewed: true },
  el: { name: 'Ελληνικά', reviewed: true },
  sq: { name: 'Shqip', reviewed: true },
  ca: { name: 'Català', reviewed: true },
  tr: { name: 'Türkçe', reviewed: true },
  'es-419': { name: 'Español (Latinoamérica)', reviewed: true },
  'pt-BR': { name: 'Português (Brasil)', reviewed: true },
  'fr-CA': { name: 'Français (Canada)', reviewed: true },
  ht: { name: 'Kreyòl ayisyen', reviewed: false },
  qu: { name: 'Runa Simi', reviewed: false },
  gn: { name: 'Avañe’ẽ', reviewed: false },
}
