import { isProviderId, type ProviderId } from './providers/types.ts'

/**
 * The screens of the app. `home` is the chat when a provider is connected and the start screen
 * when none is; every other screen is opened above it, one history entry per level, so the
 * browser's Back (the Android gesture, the iOS swipe) goes one level up, as the Back button does.
 */
export type Screen =
  | { name: 'home' }
  | { name: 'connect'; provider: ProviderId }
  /**
   * Models: the three roles across every connected provider ("Auto across providers", each
   * role's choice of any provider's model); `provider`'s models are listed first.
   */
  | { name: 'tiers'; provider: ProviderId }
  /**
   * One provider's models (its card's Models): what it gives each role and a choice among its
   * own models. With one provider connected it is the same screen as `tiers`.
   */
  | { name: 'models'; provider: ProviderId }
  /** Which of one of the person's servers' models the app may use (`ui/ModelsInUseScreen.tsx`). */
  | { name: 'inuse'; provider: ProviderId }
  | { name: 'settings' }
  /**
   * One model's fine settings (`ui/ModelTuneScreen.tsx`): its window, thinking, output cap and
   * tool way. `focus`: the field to put the cursor in (a run error that names the window or the
   * cap opens it there).
   */
  | { name: 'tune'; provider: ProviderId; model: string; focus?: TuneFocus }

/** The fields of a model's fine settings a link may focus. */
export const TUNE_FOCUS = ['window', 'thinking', 'outputCap', 'tools'] as const
export type TuneFocus = (typeof TUNE_FOCUS)[number]

/** A history entry of the app: its screen, and how many entries it is above the first one. */
export interface Entry {
  screen: Screen
  depth: number
}

export const HOME: Screen = { name: 'home' }

/**
 * What a history entry's state says, checked: it comes back from the browser (a reload, Back
 * after an update of the app), so nothing in it is trusted. An earlier version's `start` and
 * `chat` are `home`; a screen of a provider the app does not have is `home` too.
 */
export const entryOf = (state: unknown): Entry | undefined => {
  if (!state || typeof state !== 'object') return undefined
  const { screen, depth } = state as { screen?: unknown; depth?: unknown }
  if (!screen || typeof screen !== 'object') return undefined
  const { name, provider } = screen as { name?: unknown; provider?: unknown }
  const at = typeof depth === 'number' && Number.isInteger(depth) && depth > 0 ? depth : 0
  if (name === 'settings') return { screen: { name }, depth: at }
  if (name === 'tune' && isProviderId(provider)) {
    const { model, focus } = screen as { model?: unknown; focus?: unknown }
    if (typeof model === 'string' && model.length > 0 && model.length <= 200)
      return {
        screen: {
          name,
          provider,
          model,
          ...(TUNE_FOCUS.includes(focus as TuneFocus) ? { focus: focus as TuneFocus } : {}),
        },
        depth: at,
      }
    return { screen: HOME, depth: at }
  }
  if (
    (name === 'connect' || name === 'tiers' || name === 'models' || name === 'inuse') &&
    isProviderId(provider)
  )
    return { screen: { name, provider }, depth: at }
  return { screen: HOME, depth: at }
}

const TYPED =
  'input:not([type]), input[type="text"], input[type="password"], input[type="url"], textarea'

/**
 * Whether a form under `root` holds text that was typed and not saved (a key, an address, a
 * draft). Not one of the chat kept under the screen: it is still there afterwards.
 */
export const hasUnsavedInput = (root: ParentNode): boolean =>
  [...root.querySelectorAll('form:not([hidden] *)')].some((form) =>
    [...form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(TYPED)].some(
      (field) => field.value.trim() !== '',
    ),
  )
