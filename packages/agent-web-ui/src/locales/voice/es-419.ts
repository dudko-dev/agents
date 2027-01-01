import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'
import { catalog as es } from './es.js'

/**
 * What a voice conversation says and listens for in Español (Latinoamérica) (`es-419`): the Spanish
 * catalog with the tenses of the Americas.
 */
export const catalog: VoiceWordsCatalog = {
  ...es,
  denyPhrases: 'no, no lo hagas, no lo envíes, no lo mandes, rechaza, deniega, ahora no',
  taskDone: 'La tarea {title} terminó.',
  taskTrouble: 'La tarea {title} terminó, pero no todo funcionó. Los detalles están en el chat.',
  taskFailed: 'La tarea {title} falló. Los detalles están en el chat.',
  tasksTrouble: 'Terminadas, pero no todo funcionó: {titles}.',
  tasksFailed: 'Fallaron: {titles}.',
  howTrouble: 'terminada, pero no todo funcionó',
  howStoppedTrouble: 'detenida; no todo funcionó, o no se sabe',
  onIt: 'Me encargo de eso: {titles}.',
  gaveUpKept:
    'Tardé demasiado. Guardé su petición: diga «continúa» para intentarlo de nuevo, o {back}.',
  gaveUp: 'Tardé demasiado. Si pidió algo más, repítalo.',
  startedOnly:
    'Empecé: {titles}. Después algo salió mal con mi respuesta. Si pidió algo más, repítalo.',
}

export const words = voiceWordsFromCatalog(catalog)
