import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/ro.js'

export { catalog }

/** The chat's labels in Română (`ro`). */
export const labels = labelsFromCatalog('ro', catalog)
