import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/bg.js'

export { catalog }

/** The chat's labels in Български (`bg`). */
export const labels = labelsFromCatalog('bg', catalog)
