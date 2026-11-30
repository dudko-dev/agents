import { labelsFromCatalog } from './build.js'
import { catalog } from './catalogs/pt-BR.js'

export { catalog }

/** The chat's labels in Português (Brasil) (`pt-BR`). */
export const labels = labelsFromCatalog('pt-BR', catalog)
