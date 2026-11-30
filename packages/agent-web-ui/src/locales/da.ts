import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/da.js'

export { catalog }

/** The chat's labels in Dansk (`da`). */
export const labels = labelsFromCatalog('da', catalog)
