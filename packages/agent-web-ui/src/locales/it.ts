import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/it.js'

export { catalog }

/** The chat's labels in Italiano (`it`). */
export const labels = labelsFromCatalog('it', catalog)
