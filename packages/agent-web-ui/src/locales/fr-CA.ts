import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/fr-CA.js'

export { catalog }

/** The chat's labels in Français (Canada) (`fr-CA`). */
export const labels = labelsFromCatalog('fr-CA', catalog)
