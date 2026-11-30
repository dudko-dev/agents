import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/pl.js'

export { catalog }

/** The chat's labels in Polski (`pl`). */
export const labels = labelsFromCatalog('pl', catalog)
