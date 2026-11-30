import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/uk.js'

export { catalog }

/** The chat's labels in Українська (`uk`). */
export const labels = labelsFromCatalog('uk', catalog)
