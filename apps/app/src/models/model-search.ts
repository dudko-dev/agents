import type { ModelInfo, ProviderId } from '../providers/types.ts'
import type { UnfitReason } from './fitness.ts'
import type { RoleModel } from './roles.ts'

/**
 * The model picker's list (`ui/ModelPicker.tsx`), pure: the search, the groups, pinned and recent
 * on top. A catalogue may hold thousands of models (a gateway lists ~3,500), so this only builds
 * the rows; the picker draws the ones on screen.
 */

/** Separators a person types or leaves out: spaces, dashes, underscores, dots, colons, slashes, `@`. */
const SEPARATOR = /[\s\-_.:/@]/

/** The text with separators left out and lower case, and where each kept character came from. */
const folded = (text: string): { chars: string; at: number[] } => {
  let chars = ''
  const at: number[] = []
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]
    if (SEPARATOR.test(c)) continue
    chars += c.toLowerCase()
    at.push(i)
  }
  return { chars, at }
}

/** The query's words, each folded (`gpt 5`, `GPT-5` and `gpt5` are the same word list). */
export const queryWords = (query: string): string[] =>
  query
    .trim()
    .split(/\s+/)
    .map((w) => folded(w).chars)
    .filter(Boolean)

/**
 * Where a word is in a text, ignoring case and separators: the range `[start, end)` in the text as
 * written (to highlight), or undefined.
 */
export const findIn = (text: string, word: string): [number, number] | undefined => {
  if (!word) return undefined
  const { chars, at } = folded(text)
  const i = chars.indexOf(word)
  return i < 0 ? undefined : [at[i], at[i + word.length - 1] + 1]
}

/** Whether every word of the query is in the model's name, its id or its provider's name. */
export const matchesModel = (
  words: readonly string[],
  model: ModelInfo,
  providerLabel: string,
): boolean =>
  words.every(
    (w) =>
      findIn(model.label, w) !== undefined ||
      findIn(model.id, w) !== undefined ||
      findIn(providerLabel, w) !== undefined,
  )

/** The ranges of the label to highlight: each word where it is in the label. */
export const highlightsOf = (label: string, words: readonly string[]): [number, number][] =>
  words
    .flatMap((w): [number, number][] => {
      const r = findIn(label, w)
      return r ? [r] : []
    })
    .sort((a, b) => a[0] - b[0])

/**
 * A model's group: the vendor its id names (`anthropic/claude…` → `anthropic`, `workers-ai/@cf/meta/
 * llama…` → `workers-ai`), else its provider's name.
 */
export const groupOf = (id: string, providerLabel: string): string => {
  const slash = id.indexOf('/')
  return slash > 0 ? id.slice(0, slash) : providerLabel
}

/** One model the picker may list. */
export interface PickerModel {
  provider: ProviderId
  providerLabel: string
  model: ModelInfo
  reason?: UnfitReason
}

export type PickerRow =
  | { kind: 'head'; key: string; label: string; special?: 'pinned' | 'recent' }
  | { kind: 'model'; key: string; item: PickerModel; group: string }

const keyOf = (m: { provider: ProviderId; id: string }) => `${m.provider}|${m.id}`

/**
 * The rows: the pinned models, the recent ones, then every group (vendors by name, models as
 * listed), each under its heading; a query keeps the models every word of it is in. A model is
 * listed once in its group even when it is pinned or recent too.
 */
export const pickerRows = (
  models: readonly PickerModel[],
  opts: { query: string; pinned: readonly RoleModel[]; recent: readonly RoleModel[] },
): PickerRow[] => {
  const words = queryWords(opts.query)
  const shown = words.length
    ? models.filter((m) => matchesModel(words, m.model, m.providerLabel))
    : models
  const byKey = new Map(shown.map((m) => [keyOf({ provider: m.provider, id: m.model.id }), m]))
  const rows: PickerRow[] = []
  const special = (list: readonly RoleModel[], which: 'pinned' | 'recent') => {
    const found = list.flatMap((c) => byKey.get(keyOf(c)) ?? [])
    if (!found.length) return
    rows.push({ kind: 'head', key: `h:${which}`, label: which, special: which })
    for (const item of found)
      rows.push({
        kind: 'model',
        key: `${which}:${keyOf({ provider: item.provider, id: item.model.id })}`,
        item,
        group: which,
      })
  }
  special(opts.pinned, 'pinned')
  special(
    opts.recent.filter((r) => !opts.pinned.some((p) => keyOf(p) === keyOf(r))),
    'recent',
  )
  const groups = new Map<string, PickerModel[]>()
  for (const m of shown) {
    const g = groupOf(m.model.id, m.providerLabel)
    groups.set(g, [...(groups.get(g) ?? []), m])
  }
  for (const g of [...groups.keys()].sort((a, b) => a.localeCompare(b))) {
    rows.push({ kind: 'head', key: `h:${g}`, label: g })
    for (const item of groups.get(g)!)
      rows.push({
        kind: 'model',
        key: keyOf({ provider: item.provider, id: item.model.id }),
        item,
        group: g,
      })
  }
  return rows
}

/** The heading above a row: the last heading at or before it (the picker's sticky heading). */
export const headingAt = (rows: readonly PickerRow[], index: number): PickerRow | undefined => {
  for (let i = Math.min(index, rows.length - 1); i >= 0; i -= 1)
    if (rows[i].kind === 'head') return rows[i]
  return undefined
}

/** A pin toggled in the list kept (newest first, at most `max`). */
export const togglePin = (
  pinned: readonly RoleModel[],
  choice: RoleModel,
  max: number,
): RoleModel[] =>
  pinned.some((p) => keyOf(p) === keyOf(choice))
    ? pinned.filter((p) => keyOf(p) !== keyOf(choice))
    : [choice, ...pinned].slice(0, max)

/** A choice put first in the recent list (newest first, at most `max`). */
export const withRecent = (
  recent: readonly RoleModel[],
  choice: RoleModel,
  max: number,
): RoleModel[] => [choice, ...recent.filter((r) => keyOf(r) !== keyOf(choice))].slice(0, max)
