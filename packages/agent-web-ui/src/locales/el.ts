import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/el.js'

export { catalog }

/** The chat's labels in Ελληνικά (`el`). */
export const labels = labelsFromCatalog('el', catalog)
