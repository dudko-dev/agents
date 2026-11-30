import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/fr.js'

export { catalog }

/** The chat's labels in Français (`fr`). */
export const labels = labelsFromCatalog('fr', catalog)
