import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Español (`es`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'Lleva un rato en silencio, así que dejo de escuchar.',
  maxDuration: 'Se ha cumplido el tiempo, así que dejo de escuchar.',
  stopped: 'Detenido.',
  autopilotOff: 'El piloto automático está desactivado. Cada petición de permiso le espera.',
  notReady: 'Todavía no estoy listo.',
  failed: 'No ha funcionado.',
  announce: 'Voy a {action}. Diga algo si debo preguntar antes.',
  mayI: '¿Puedo {action}?',
  mayICode: '¿Puedo {action}? Para permitirlo, diga «sí» y {code}.',
  onScreen: 'Responda en la pantalla, por favor.',
  question: '{question} Las opciones son: {options}.',
  chooseOption: 'Elija una de estas: {options}.',
  writeFile: 'escribir el archivo {path}',
  deleteFile: 'borrar el archivo {path}',
  skill: 'leer la habilidad {name} del servidor {server}',
  setting: 'cambiar el ajuste {label} de {from} a {to}',
  settingTo: 'cambiar el ajuste {label} a {to}',
  action: 'hacer {label}',
  address: 'en {url}',
  tool: 'usar la herramienta {tool}',
  serverTool: 'usar la herramienta {tool} de {server}',
  more: 'y más, en la pantalla',
  details: 'los detalles están en la pantalla',
  on: 'activado',
  off: 'desactivado',
  autopilotOffPhrases: 'pregúnteme, pregúntame, desactiva el piloto automático',
  allowPhrases:
    'sí, vale, claro, de acuerdo, adelante, hazlo, envíalo, envía, mándalo, manda, permitido, lo permito, confirmo, confirmado, dale',
  denyPhrases: 'no, no lo hagas, no lo envíes, rechaza, deniega, ahora no',
  quote: '«{text}»',
  please: 'por favor',
  stopPhrases:
    'para, pare, stop, detente, deténgase, detén eso, detenlo, cancela, cancele, cancelar, cancélalo, cancela eso, cancela la tarea, detén la tarea, basta, basta ya, ya basta, detente ahora',
  takeBackPhrases:
    'olvídalo, olvídelo, olvida eso, olvídate de eso, déjalo, déjelo, déjalo estar, ya no hace falta',
  taskDone: 'La tarea {title} ha terminado.',
  taskAnswer: 'Esta es su respuesta: {answer}',
  taskTrouble:
    'La tarea {title} ha terminado, pero no todo ha funcionado. Los detalles están en el chat.',
  taskFailed: 'La tarea {title} ha fallado. Los detalles están en el chat.',
  tasksDone: 'Terminadas: {titles}.',
  tasksTrouble: 'Terminadas, pero no todo ha funcionado: {titles}.',
  tasksFailed: 'Han fallado: {titles}.',
  tasksOnScreen: 'Responda en la pantalla, por favor, para: {titles}.',
  actionOfTask: '{action}, para la tarea {title}',
  questionOfTask: 'La tarea {title} pregunta: {question}',
  taskMessage: 'Tarea en segundo plano {title}: {how}.',
  howDone: 'terminada',
  howTrouble: 'terminada, pero no todo ha funcionado',
  howUnfinished: 'sin hacer, o hecha solo en parte',
  howFailed: 'fallida',
  howStopped: 'detenida',
  howStoppedTrouble: 'detenida; no todo ha funcionado, o no se sabe',
  ownWords: 'Las palabras de la tarea:',
  ownWordsTrouble: 'Las palabras de la tarea, que pueden no mencionarlo:',
  onIt: 'Me pongo con ello: {titles}.',
  stillThinking: 'Sigo pensando.',
  gaveUpKept:
    'He tardado demasiado. He guardado su petición: diga «continúa» para intentarlo de nuevo, o {back}.',
  gaveUp: 'He tardado demasiado. Si pidió algo más, repítalo.',
  startedOnly:
    'He empezado: {titles}. Después algo ha ido mal con mi respuesta. Si pidió algo más, repítalo.',
  tasksGoOn:
    'El trabajo sigue en segundo plano: {titles}. Un cambio que necesita su permiso lo espera en la pantalla.',
  budgetUsedUp:
    'El presupuesto de tokens de las tareas en segundo plano se ha agotado y terminaron antes de tiempo. ¿Continúo con uno nuevo?',
  budgetMore: 'Sí',
  budgetEnough: 'No',
}

export const words = voiceWordsFromCatalog(catalog)
