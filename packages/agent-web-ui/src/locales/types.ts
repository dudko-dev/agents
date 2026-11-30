import type { catalog as en } from './catalogs/en.js'

/** The plural categories of `Intl.PluralRules`. */
export type AgentLabelPluralCategory = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other'

/**
 * A plural entry: one form for each category the language has (`Intl.PluralRules(tag)
 * .resolvedOptions().pluralCategories`), `other` always among them. `{count}` is the number.
 */
export type AgentLabelPlural = Partial<
  Record<Exclude<AgentLabelPluralCategory, 'other'>, string>
> & { other: string }

/** A catalog entry: a string with `{placeholders}`, or plural forms. */
export type AgentLabelEntry = string | AgentLabelPlural

/** The keys of a language's catalog: English's (`catalogs/en.ts`). */
export type AgentLabelKey = keyof typeof en

/** A language's catalog: every key of English's, the same placeholders. */
export type AgentLabelCatalog = Record<AgentLabelKey, AgentLabelEntry>
