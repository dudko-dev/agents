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
  'voice.duplexBilling':
    'Se cobra cada minuto de conexión, también el silencio: cuesta mucho más que una conversación en vivo normal.',
  'voice.ended': 'La conversación terminó',
  'voice.errorLost': 'Se perdió el micrófono',
  'voice.errorUnknown': 'La conversación se interrumpió',
  siteAlwaysNote: '«Siempre» agrega el sitio a la lista en la configuración.',
  'turns.hintAsking': 'O toque en la tarjeta',
  'voice.taskFailed': 'Falló',
  'voice.tasksGoOn': 'La conversación terminó, las tareas continúan',
  mcpGroupsNote:
    'Cada herramienta está en un solo grupo, el primero que le corresponde: «Solo para la app», «Cambian o borran datos» (con interfaz o sin ella), «Interactivas», «Solo lectura». Por eso «Permitir siempre» en «Interactivas» o «Solo lectura» nunca cubre una herramienta que escribe. El permiso de un grupo se pone en cada una de sus herramientas; una herramienta cambiada por separado deja el grupo en «Personalizado», y una que el servidor agregue después empieza «Según el modo».',
}
