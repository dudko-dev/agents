import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/nb.js'

export { catalog }

/** The chat's labels in Norsk bokmål (`nb`). */
export const labels = labelsFromCatalog('nb', catalog)
