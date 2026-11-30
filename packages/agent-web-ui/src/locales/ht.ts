import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/ht.js'

export { catalog }

/** The chat's labels in Kreyòl ayisyen (`ht`). Machine-made: not reviewed by a native speaker yet. */
export const labels = labelsFromCatalog('ht', catalog)
