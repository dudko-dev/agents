import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/cs.js'

export { catalog }

/** The chat's labels in Čeština (`cs`). */
export const labels = labelsFromCatalog('cs', catalog)
