import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/sr-Latn.js'

export { catalog }

/** The chat's labels in Srpski (latinica) (`sr-Latn`). */
export const labels = labelsFromCatalog('sr-Latn', catalog)
