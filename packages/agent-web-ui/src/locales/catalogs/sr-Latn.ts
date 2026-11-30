import type { AgentLabelCatalog } from '../types.js'
import { mapCatalog, toSerbianLatin } from '../translit.js'
import { catalog as sr } from './sr.js'

/**
 * Srpski (latinica) (`sr-Latn`): the Cyrillic catalog transliterated letter for letter (the two scripts
 * correspond one to one), so the two can never drift apart.
 */
export const catalog: AgentLabelCatalog = mapCatalog(sr, toSerbianLatin)
