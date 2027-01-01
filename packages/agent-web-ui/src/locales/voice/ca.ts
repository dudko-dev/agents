import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Català (`ca`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'Fa una estona que no se sent res, així que deixo d’escoltar.',
  maxDuration: 'S’ha arribat al límit de temps, així que deixo d’escoltar.',
  stopped: 'Aturat.',
  autopilotOff: 'El pilot automàtic està desactivat. Cada petició de permís us espera.',
  notReady: 'Encara no estic a punt.',
  failed: 'No ha funcionat.',
  announce: 'Ara vull {action}. Digueu alguna cosa si primer ho he de preguntar.',
  mayI: 'Puc {action}?',
  mayICode: 'Puc {action}? Per permetre-ho, digueu «sí» i {code}.',
  onScreen: 'Responeu a la pantalla, si us plau.',
  question: '{question} Les opcions són: {options}.',
  chooseOption: 'Trieu-ne una: {options}.',
  writeFile: 'escriure el fitxer {path}',
  deleteFile: 'suprimir el fitxer {path}',
  skill: 'llegir l’habilitat {name} del servidor {server}',
  setting: 'canviar el paràmetre {label} de {from} a {to}',
  settingTo: 'canviar el paràmetre {label} a {to}',
  action: 'fer {label}',
  address: 'a {url}',
  tool: 'fer servir l’eina {tool}',
  serverTool: 'fer servir l’eina {tool} de {server}',
  more: 'i més, a la pantalla',
  details: 'els detalls són a la pantalla',
  on: 'activat',
  off: 'desactivat',
  autopilotOffPhrases: 'pregunteu-m’ho, pregunta-m’ho, desactiva el pilot automàtic',
  allowPhrases:
    'sí, d’acord, és clar, endavant, fes-ho, envia, envia-ho, envia’l, envieu-ho, ho permeto, confirmo, val',
  denyPhrases: 'no, no ho facis, no ho enviïs, denega, rebutja, ara no',
  quote: '«{text}»',
  please: 'si us plau, sisplau',
  stopPhrases:
    'para, pareu, para això, atura, atura’t, atureu-vos, atura-ho, stop, cancel·la, cancella, cancel·la-ho, cancel·lar, cancel·leu, atura la tasca, cancel·la la tasca, prou',
  takeBackPhrases:
    'deixa-ho estar, deixeu-ho estar, deixa-ho córrer, oblida-ho, oblideu-ho, ja no cal',
  taskDone: 'La tasca {title} ha acabat.',
  taskAnswer: 'Aquesta és la seva resposta: {answer}',
  taskTrouble: 'La tasca {title} ha acabat, però no tot ha funcionat. Els detalls són al xat.',
  taskFailed: 'La tasca {title} ha fallat. Els detalls són al xat.',
  tasksDone: 'Acabades: {titles}.',
  tasksTrouble: 'Acabades, però no tot ha funcionat: {titles}.',
  tasksFailed: 'Han fallat: {titles}.',
  tasksOnScreen: 'Responeu a la pantalla, si us plau, per a: {titles}.',
  actionOfTask: '{action}, per a la tasca {title}',
  questionOfTask: 'La tasca {title} pregunta: {question}',
  taskMessage: 'Tasca en segon pla {title}: {how}.',
  howDone: 'acabada',
  howTrouble: 'acabada, però no tot ha funcionat',
  howUnfinished: 'sense fer, o feta només en part',
  howFailed: 'fallida',
  howStopped: 'aturada',
  howStoppedTrouble: 'aturada; no tot ha funcionat, o no se sap',
  ownWords: 'Les paraules de la tasca:',
  ownWordsTrouble: 'Les paraules de la tasca, que poden no esmentar-ho:',
  onIt: 'M’hi poso: {titles}.',
  stillThinking: 'Encara estic pensant.',
  gaveUpKept:
    'He trigat massa. He guardat la vostra petició: digueu «continua» per tornar-ho a provar, o {back}.',
  gaveUp: 'He trigat massa. Si heu demanat alguna cosa més, repetiu-ho.',
  startedOnly:
    'He començat: {titles}. Després alguna cosa ha anat malament amb la meva resposta. Si heu demanat alguna cosa més, repetiu-ho.',
  tasksGoOn:
    'La feina continua en segon pla: {titles}. Un canvi que necessita el vostre permís l’espera a la pantalla.',
  budgetUsedUp:
    'El pressupost de tokens de les tasques en segon pla s’ha esgotat i han acabat abans d’hora. Voleu continuar amb un de nou?',
  budgetMore: 'Sí',
  budgetEnough: 'No',
}

export const words = voiceWordsFromCatalog(catalog)
