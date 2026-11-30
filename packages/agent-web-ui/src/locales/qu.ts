import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/qu.js'

export { catalog }

/** The chat's labels in Runa Simi (`qu`). Machine-made: not reviewed by a native speaker yet. */
export const labels = labelsFromCatalog('qu', catalog)
