// The quick model switch under the message box: the composer's model chip (`<dd-agent-chat>`'s
// `composer.model`) - the main model's name on the chip; its menu the connected providers as
// sections with their models, and "All models…" (the settings panel's Models). A pick changes the
// main model exactly as ⚙ → Models does (`set-model`, role 'main'). Pure - no DOM, no `vscode`:
// the webview bundles it, `tests/quick-model.test.ts` tests it.
import { PROVIDER_LABELS, isProvider, type ProviderId, type RoleModel } from './setup-names.ts'

/** The menu's last row: opens ⚙ → Models. */
export const QUICK_ALL = 'all'
/** Models listed per provider before "All models…". */
export const QUICK_LIMIT_EACH = 6

export interface ListedModel {
  id: string
  label: string
}

/** One row of the chip's menu (the element's `ComposerModelOption`). */
export interface QuickOption {
  id: string
  label: string
  section?: string
}

/** The chip (the element's `ComposerModelChip`, without its handler). */
export interface QuickChip {
  label: string
  shortLabel?: string
  options: QuickOption[]
  value?: string
}

/** A row's id: the provider and the model. */
export const quickValue = (m: RoleModel): string => `${m.provider}|${m.model}`

/** A row's id back to the model; undefined for "All models…" or anything else. */
export const quickChoiceOf = (id: string): RoleModel | undefined => {
  const at = id.indexOf('|')
  if (at <= 0) return undefined
  const provider = id.slice(0, at)
  const model = id.slice(at + 1)
  return isProvider(provider) && model ? { provider, model } : undefined
}

/**
 * The model's name for the chip: the listing's display name (a local server's is the name it
 * reports), else the id's last path segment (`vendor/model`, `models/gemini-…`).
 */
export const modelDisplayName = (id: string, listed?: readonly ListedModel[]): string => {
  const label = listed?.find((m) => m.id === id)?.label.trim()
  if (label) return label
  return id.split('/').filter(Boolean).pop() || id
}

/**
 * The chip: the main model's name (or "Choose a model"); the menu every connected provider's
 * models under its name (the chosen one first, then the listing's, at most `QUICK_LIMIT_EACH`),
 * then "All models…".
 */
export const quickModelChip = (
  main: RoleModel | undefined,
  connected: readonly ProviderId[],
  listing: (provider: ProviderId) => readonly ListedModel[] | undefined,
): QuickChip => {
  const options: QuickOption[] = []
  for (const provider of connected) {
    const section = PROVIDER_LABELS[provider]
    const listed = listing(provider) ?? []
    const ids: string[] = []
    if (main?.provider === provider && main.model) ids.push(main.model)
    for (const m of listed) {
      if (ids.length >= QUICK_LIMIT_EACH) break
      if (!ids.includes(m.id)) ids.push(m.id)
    }
    for (const id of ids)
      options.push({
        id: quickValue({ provider, model: id }),
        label: modelDisplayName(id, listed),
        section,
      })
  }
  options.push({ id: QUICK_ALL, label: 'All models…' })
  if (!main?.model) return { label: 'Choose a model', options }
  const name = modelDisplayName(main.model, listing(main.provider))
  return {
    label: name,
    ...(name.length > 24 ? { shortLabel: `${name.slice(0, 23)}…` } : {}),
    options,
    value: quickValue(main),
  }
}
