import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/hr.js'

export { catalog }

/** The chat's labels in Hrvatski (`hr`). */
export const labels = labelsFromCatalog('hr', catalog)
