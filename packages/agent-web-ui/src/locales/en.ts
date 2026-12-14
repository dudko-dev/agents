import { labelsFromCatalog } from './build.js'
import { catalog, more } from './catalogs/en.js'

export { catalog }

/** The chat's labels in English (`en`). */
export const labels = labelsFromCatalog('en', catalog)
/** The keys `labelsFromCatalog` does not read yet (`AgentLabelMoreKey`), in English. */
export { more }
