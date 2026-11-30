import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/en.js'

export { catalog }

/** The chat's labels in English (`en`). */
export const labels = labelsFromCatalog('en', catalog)
