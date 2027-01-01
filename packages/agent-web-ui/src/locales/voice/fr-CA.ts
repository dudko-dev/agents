import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'
import { catalog as fr } from './fr.js'

/**
 * What a voice conversation says and listens for in Français (Canada) (`fr-CA`): the French
 * catalog without a space before « ; », « ? » and « ! ».
 */
export const catalog = Object.fromEntries(
  Object.entries(fr).map(([key, text]) => [key, text.replace(/\s([;?!])/g, '$1')]),
) as VoiceWordsCatalog

export const words = voiceWordsFromCatalog(catalog)
