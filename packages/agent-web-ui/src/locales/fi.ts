import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/fi.js'

export { catalog }

/** The chat's labels in Suomi (`fi`). */
export const labels = labelsFromCatalog('fi', catalog)
