import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/hu.js'

export { catalog }

/** The chat's labels in Magyar (`hu`). */
export const labels = labelsFromCatalog('hu', catalog)
