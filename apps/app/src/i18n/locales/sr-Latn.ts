import type { Catalog } from '../en.ts'
import { mapCatalog, toSerbianLatin } from '../translit.ts'
import sr from './sr.ts'

/**
 * Srpski (latinica): the Cyrillic catalog transliterated letter for letter (the two scripts
 * correspond one to one), so the two can never drift apart.
 */
const srLatn: Catalog = mapCatalog(sr, toSerbianLatin)

export default srLatn
