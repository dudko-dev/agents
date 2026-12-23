import { toSerbianLatin } from '../../i18n/translit.ts'
import type { SwitchTexts } from './en.ts'
import sr from './sr.ts'

/** The Cyrillic strings transliterated letter for letter, as the app's catalog is. */
const texts = Object.fromEntries(
  Object.entries(sr).map(([key, text]) => [key, toSerbianLatin(text)]),
) as SwitchTexts

export default texts
