import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/ca.js'

export { catalog }

/** The chat's labels in Català (`ca`). */
export const labels = labelsFromCatalog('ca', catalog)
