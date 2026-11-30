import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/sk.js'

export { catalog }

/** The chat's labels in Slovenčina (`sk`). */
export const labels = labelsFromCatalog('sk', catalog)
