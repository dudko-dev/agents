// The look and the language for a start's first moments, before it has its store: after the move
// the settings are in the new store, and what `localStorage` holds of them is the old copy.
import { isLocale } from '../i18n/detect.ts'
import { appearanceOf, readLocalSettings, type AppSettings } from '../state/settings.ts'
import { storageKey } from '../storage.ts'

export type Look = Pick<AppSettings, 'appearance' | 'language'>

// The key is removed by "Delete everything" with the app's others. Named where it is used: a
// constant of the module would be left in a build without the switch.

/** What was kept where the old copy says otherwise; nothing where it says the same. */
export const readLook = (): Look | undefined => {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey('look')) ?? 'null') as Record<
      string,
      unknown
    > | null
    if (!value) return undefined
    const { appearance, language } = value
    return {
      appearance: appearanceOf(appearance),
      language: isLocale(language) ? language : 'auto',
    }
  } catch {
    return undefined
  }
}

export const keepLook = ({ appearance, language }: Look): void => {
  try {
    const copy = readLocalSettings()
    if (copy.appearance === appearance && copy.language === language)
      localStorage.removeItem(storageKey('look'))
    else localStorage.setItem(storageKey('look'), JSON.stringify({ appearance, language }))
  } catch {
    /* the next start opens in the old copy's look until it has its store */
  }
}
