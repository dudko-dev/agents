import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/gn.js'

export { catalog }

/** The chat's labels in Avañe’ẽ (`gn`). Machine-made: not reviewed by a native speaker yet. */
export const labels = labelsFromCatalog('gn', catalog)
