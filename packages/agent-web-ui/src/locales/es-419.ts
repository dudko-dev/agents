import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/es-419.js'

export { catalog }

/** The chat's labels in Español (Latinoamérica) (`es-419`). */
export const labels = labelsFromCatalog('es-419', catalog)
