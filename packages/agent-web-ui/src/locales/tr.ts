import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/tr.js'

export { catalog }

/** The chat's labels in Türkçe (`tr`). */
export const labels = labelsFromCatalog('tr', catalog)
