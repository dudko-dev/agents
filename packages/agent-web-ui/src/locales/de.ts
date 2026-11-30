import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/de.js'

export { catalog }

/** The chat's labels in Deutsch (`de`). */
export const labels = labelsFromCatalog('de', catalog)
