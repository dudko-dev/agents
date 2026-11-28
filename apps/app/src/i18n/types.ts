/** The plural categories of `Intl.PluralRules`. */
export type PluralCategory = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other'

/**
 * A plural entry: one form for each category the language has (`Intl.PluralRules(locale)
 * .resolvedOptions().pluralCategories`), `other` always among them. `{count}` is the number.
 */
export type Plural = Partial<Record<Exclude<PluralCategory, 'other'>, string>> & { other: string }

/** A catalog entry: a string with `{placeholders}`, or plural forms. */
export type Entry = string | Plural

/** Values a placeholder takes: numbers are formatted for the locale. */
export type Params = Record<string, string | number>
