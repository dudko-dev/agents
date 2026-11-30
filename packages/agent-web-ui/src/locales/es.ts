import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/es.js'

export { catalog }

/** The chat's labels in Español (España) (`es`). */
export const labels = labelsFromCatalog('es', catalog)
