import type { AgentLabelCatalog } from '../types.js'
import { catalog as es } from './es.js'

/**
 * Español (Latinoamérica) (`es-419`): the Spanish catalog with the words and tenses of the Americas.
 */
export const catalog: AgentLabelCatalog = {
  ...es,
  'status.error': 'No se pudo iniciar',
  hostSettingsTitle: 'Configuración de la aplicación',
  compacted: 'La conversación se resumió para que quepa · {before} → {after} tokens',
  declinedReason: 'el usuario lo rechazó',
  mediaReferencesUnused:
    'No se usó: este modelo de imágenes no acepta imágenes de referencia: {names}',
  notSentFailed: 'No se envió: el asistente no pudo iniciarse. Tu mensaje sigue en el cuadro.',
  notSentUnavailable: 'No se envió: el asistente no está listo. Tu mensaje sigue en el cuadro.',
  notSentDisabled: 'No se envió: el envío está desactivado. Tu mensaje sigue en el cuadro.',
  elicitUrlDone: 'Ya terminé allí',
  mcpToolsChanged: 'Sus herramientas cambiaron',
  notebookEmpty: 'El asistente aún no anotó ninguna lección.',
  'voice.ended': 'La conversación terminó',
  'voice.errorLost': 'Se perdió el micrófono',
  'voice.errorUnknown': 'La conversación se interrumpió',
  siteAlwaysNote: '«Siempre» agrega el sitio a la lista en la configuración.',
  'voice.taskFailed': 'Falló',
  'voice.tasksGoOn': 'La conversación terminó, las tareas continúan',
}
