import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/ru.js'

export { catalog }

/** The chat's labels in Русский (`ru`). */
export const labels = labelsFromCatalog('ru', catalog)
