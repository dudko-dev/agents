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
    'Tus propios servidores compatibles con OpenAI - Ollama, LM Studio, llama.cpp, vLLM, LocalAI, una pasarela: uno o varios, para chat, imágenes o voz. Normalmente sin clave; en esta computadora, nada sale de la computadora.',
  'prov.localName': 'Tu servidor (compatible con OpenAI)',
  'srv.add': 'Añadir un servidor',
  'srv.edit': 'Editar',
  'srv.editTitle': 'Editar {server}',
  'srv.rowBlurb': 'Tu propio servidor compatible con OpenAI.',
  'srv.removeConfirm':
    '¿Quitar {server}? Su dirección, clave, cabeceras adicionales, lista de modelos y sus propias voces se borran de este dispositivo, y las voces creadas en él se borran en el servidor cuando su API lo permite.',
  'srv.name': 'Nombre',
  'srv.nameHint': 'Cómo llama la app a este servidor, por ejemplo «Ollama» o «Imágenes».',
  'srv.nameTaken': 'Otro de tus servidores tiene este nombre.',
  'srv.addressHelp':
    'https:// funciona con cualquier host. El http:// simple solo funciona con localhost y 127.0.0.1: esta página se sirve por https y el navegador bloquea sus solicitudes a cualquier otra dirección http (contenido mixto).',
  'srv.keepSecret':
    'Déjalo vacío para conservar el valor guardado. Solo se conserva mientras la dirección sea la misma.',
  'srv.headerName': 'Nombre de la cabecera',
  'srv.headerValue': 'Valor',
  'srv.headerAdd': 'Añadir una cabecera',
  'srv.headerRemove': 'Quitar esta cabecera',
  'local.help.ollamaLinux':
    'Servicio de Linux: ejecuta systemctl edit ollama.service, agrega esta línea bajo [Service], luego systemctl daemon-reload y reinicia Ollama:',
  'voice.notTranscript':
    'El modelo no respondió con una transcripción de lo que se dijo: elige otro modelo de voz a texto en Configuración → Voz.',
  'onb.more': 'Podrás conectar más proveedores después, en la configuración.',
  'key.required': 'Completa este campo.',
  'err.unauthorized':
    'El proveedor no aceptó la clave ({status}). Verifica que la copiaste completa.',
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
  'outdated.data':
    'Tus datos siguen aquí, en este dispositivo. Una versión más reciente de la aplicación se hizo cargo de ellos y esta página antigua no puede leerlos. Recarga para obtener la versión nueva.',
  'mem.add': 'Agregar',
  'set.hostsFull': 'La lista está llena. Quita un sitio para agregar otro.',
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
  'err.runCutAssumed': es['err.runCutAssumed'].replace('Ajustes', 'Configuración'),
  'err.toolsRefused': es['err.toolsRefused'].replace('Ajustes', 'Configuración'),
  'voice.pendingSetup':
    '{model}, elegido en Configuración → Voz, no puede funcionar en este dispositivo: elige otro modelo ahí.',
  'voice.pendingAction': 'Configuración de voz',
  'self.connectMcpText':
    'Agrega un servidor por su dirección. La clave o el inicio de sesión los escribes tú, en la app.',
  'self.openSettings': 'Abrir una página de Configuración',
  'self.toolsWhere':
    'Ves cada cambio antes de que se haga. Se configura en la pestaña «Servidores MCP», en «Configuración de la aplicación».',
  'set.siteFromChat': 'agregado desde el chat',
  'set.keyAdd': 'Agregar una clave',
  'set.keyAddSite': 'Agregar un sitio con clave',
  'set.keyHeaders': 'Clave agregada: {names}',
  'set.keyMoreHeader': 'Agregar otra cabecera',
  'set.siteListFull':
    'La lista de sitios está llena, así que {host} no se guardó. Por ahora el asistente puede leerlo, y más adelante volverá a preguntar.',
  'set.siteNotSaved':
    'No se pudo agregar {host} a la lista de sitios. Por ahora el asistente puede leerlo, y más adelante volverá a preguntar.',
}

export default es419
