import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/sv.js'

export { catalog }

/** The chat's labels in Svenska (`sv`). */
export const labels = labelsFromCatalog('sv', catalog)
