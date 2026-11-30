import type { Catalog } from '../en.ts'
import es from './es.ts'

/**
 * Español (Latinoamérica): the Spanish catalog with the words and tenses of the Americas -
 * "Configuración", the simple past ("no se pudo"), "costo", "Completa", "Agregar".
 */
const es419: Catalog = {
  ...es,
  'od.errMissing':
    'No se pudo transcribir el mensaje de voz: el modelo no está en este dispositivo (descárgalo en Configuración → Voz).',
  'od.sttMissing': es['od.sttMissing'].replace('Ajustes', 'Configuración'),
  'prov.local':
    'Tu propio servidor: Ollama, LM Studio, llama.cpp, vLLM. Normalmente sin clave; si está en esta computadora, nada sale de la computadora.',
  'local.help.ollamaLinux':
    'Servicio de Linux: ejecuta systemctl edit ollama.service, agrega esta línea bajo [Service], luego systemctl daemon-reload y reinicia Ollama:',
  'voice.notTranscript':
    'El modelo no respondió con una transcripción de lo que se dijo: elige otro modelo de voz a texto en Configuración → Voz.',
  'awr.mediaReferencesUnused':
    'No se usó: este modelo de imágenes no acepta imágenes de referencia: {names}',
  'onb.more': 'Podrás conectar más proveedores después, en la configuración.',
  'key.required': 'Completa este campo.',
  'err.unauthorized': 'El proveedor no aceptó la clave (401). Verifica que la copiaste completa.',
  'err.rateLimited':
    'Por ahora el proveedor lo rechaza (429): demasiadas solicitudes o cuota agotada.',
  'err.noBalance':
    'El proveedor se negó: el saldo de la cuenta se agotó ({status}). Recárgalo en el proveedor y vuelve a intentarlo.',
  'err.contentFilter':
    'El filtro de contenido del proveedor rechazó esta solicitud ({status}). Formúlala de otra manera y vuelve a intentarlo.',
  'err.server': 'El proveedor respondió con un error ({status}). Vuelve a intentarlo en un rato.',
  'err.network':
    'No se pudo contactar al proveedor. Revisa la conexión; una extensión del navegador también puede bloquear la solicitud.',
  'err.badResponse': 'El proveedor respondió de una forma que la aplicación no esperaba.',
  'tiers.cheapHint': 'Pasos sencillos, al menor costo.',
  'chat.settings': 'Configuración',
  'set.title': 'Configuración',
  'set.recheck': 'Verificar la clave',
  'pwa.iosHint': 'Para instalarla, toca Compartir y luego «Agregar a pantalla de inicio».',
  'tabs.wiped':
    'Se borró todo lo de este dispositivo en otra pestaña de la aplicación, así que esta volvió a empezar.',
  'tabs.restored':
    'Se restauró una copia de seguridad en otra pestaña de la aplicación, así que esta volvió a empezar con ella.',
  'awr.status.error': 'No se pudo iniciar',
  'awr.compacted': 'La conversación se resumió para que quepa · {before} → {after} tokens',
  'awr.declinedReason': 'el usuario lo rechazó',
  'mem.add': 'Agregar',
  'mem.addLabel': '¿Qué debe recordar?',
  'mem.byYou': 'Lo dijiste tú · {date}',
  'bk.res.memory': 'Notas: {added} agregadas, {kept} ya estaban aquí.',
  'mem.err.full': 'Las notas están llenas. Elimina una para hacer espacio.',
  'mem.err.lessonsFull': 'Las lecciones están llenas. Elimina una para hacer espacio.',
  'bk.res.lessons': 'Lecciones: {added} agregadas, {kept} ya estaban aquí.',
  'mcp.perm.batchFull': es['mcp.perm.batchFull'].replace('No se ha cambiado', 'No se cambió'),
  'mcp.perm.batchNotListed': es['mcp.perm.batchNotListed'].replace(
    'No se ha cambiado',
    'No se cambió',
  ),
  'mcp.perm.batchBadName': es['mcp.perm.batchBadName'].replace('No se ha cambiado', 'No se cambió'),
  'mcp.groupsNote': es['mcp.groupsNote'].replace('añada', 'agregue'),
  'mcp.err.notSaved':
    'El navegador no lo guardó: su almacenamiento para este sitio está lleno o no está disponible. No se cambió nada.',
}

export default es419
