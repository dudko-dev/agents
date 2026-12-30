import { toSerbianLatin } from '../translit.js'
import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'
import { catalog as sr } from './sr.js'

/**
 * What a voice conversation says and listens for in Srpski (latinica) (`sr-Latn`): the Cyrillic
 * catalog letter for letter.
 */
export const catalog = Object.fromEntries(
  Object.entries(sr).map(([key, text]) => [key, toSerbianLatin(text)]),
) as VoiceWordsCatalog

export const words = voiceWordsFromCatalog(catalog)
