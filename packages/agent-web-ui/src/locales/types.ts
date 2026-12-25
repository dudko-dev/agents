import type { catalog as en, more } from './catalogs/en.js'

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

/**
 * The keys `labelsFromCatalog` does not read yet (`more` in `catalogs/en.ts`): the words of parts
 * another front end draws from the catalogs. Optional in a host's own catalog. (The usage line's
 * words - `tokensIn` and its three neighbours - are read when there, English's when not.)
 */
export type AgentLabelMoreKey = keyof typeof more

/**
 * A language's catalog: every key of English's that `labelsFromCatalog` reads, the same
 * placeholders; the rest (`AgentLabelMoreKey`) optional - the catalogs of this package have them all.
 */
export type AgentLabelCatalog = Record<Exclude<AgentLabelKey, AgentLabelMoreKey>, AgentLabelEntry> &
  Partial<Record<AgentLabelMoreKey, AgentLabelEntry>>
