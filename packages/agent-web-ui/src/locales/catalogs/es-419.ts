import type { AgentLabelCatalog } from '../types.js'
import { catalog as es } from './es.js'

/**
 * Español (Latinoamérica) (`es-419`): the Spanish catalog with the words and tenses of the Americas.
 */
export const catalog: AgentLabelCatalog = {
  ...es,
  'status.error': 'No se pudo iniciar',
  compacted: 'La conversación se resumió para que quepa · {before} → {after} tokens',
  declinedReason: 'el usuario lo rechazó',
  mediaReferencesUnused:
    'No se usó: este modelo de imágenes no acepta imágenes de referencia: {names}',
}
