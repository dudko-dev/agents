import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/nl.js'

export { catalog }

/** The chat's labels in Nederlands (`nl`). */
export const labels = labelsFromCatalog('nl', catalog)
