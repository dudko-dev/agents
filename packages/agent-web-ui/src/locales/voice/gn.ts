import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Avañe'ẽ (`gn`). Machine-made, not reviewed by a native speaker yet. */
export const catalog: VoiceWordsCatalog = {
  silence: 'Aréma kirirĩ, upévare ndahendumo’ãvéima.',
  maxDuration: 'Ohupyty aravo paha, upévare ndahendumo’ãvéima.',
  stopped: 'Opyta.',
  autopilotOff: 'Piloto automático ogue. Opa mba’e jerure nde raarõ.',
  notReady: 'Ndaiméi gueteri ĩsyry.',
  failed: 'Upéva ndoikói.',
  announce: 'Ajapótama: {action}. Eñe’ẽ aporandu raẽ va’erãramo.',
  mayI: 'Ikatu {action}?',
  mayICode: 'Ikatu {action}? Emoneĩ hag̃ua, ere “héẽ” ha {code}.',
  onScreen: 'Embohovái mba’erechahápe, ikatúramo.',
  question: '{question} Ikatúva: {options}.',
  chooseOption: 'Eiporavo peteĩ: {options}.',
  writeFile: 'ahai pe marandurenda {path}',
  deleteFile: 'ambogue pe marandurenda {path}',
  skill: 'amoñe’ẽ pe katupyry {name} servidor {server} mba’e',
  setting: 'amoambue pe ñemboheko {label} {from}-gui {to}-pe',
  settingTo: 'amoambue pe ñemboheko {label} {to}-pe',
  action: 'ajapo {label}',
  address: '{url}-pe',
  tool: 'aipuru pe tembiporu {tool}',
  serverTool: 'aipuru pe tembiporu {tool} {server} mba’e',
  more: 'ha hetave, mba’erechahápe',
  on: 'hendy',
  off: 'ogue',
  autopilotOffPhrases: 'eporandu chéve, embogue piloto automático',
  quote: '“{text}”',
  please: 'ikatúramo, mína',
  stopPhrases: 'epyta, epytána, ejoko, ejokóna, ejoko upéva, embogue, ejoko tembiapo, anive, eheja',
  takeBackPhrases: 'eheja upéva, ehejánte, nderesaráike, nderesarái upévagui, ndaipotavéima',
  taskDone: 'Tembiapo {title} opáma.',
  taskAnswer: 'Kóva iñembohovái: {answer}',
  taskTrouble:
    'Tembiapo {title} opáma, ha katu ndaha’éi opavave osẽporãva. Umi mba’e oĩ ñomongetápe.',
  taskFailed: 'Tembiapo {title} ndoikói. Umi mba’e oĩ ñomongetápe.',
  tasksDone: 'Opáma: {titles}.',
  tasksTrouble: 'Opáma, ha katu ndaha’éi opavave osẽporãva: {titles}.',
  tasksFailed: 'Ndoikói: {titles}.',
  tasksOnScreen: 'Embohováimi mba’erechahápe, ko’ãvape g̃uarã: {titles}.',
  actionOfTask: '{action}, tembiapo {title} rehegua',
  questionOfTask: 'Tembiapo {title} oporandu: {question}',
  taskMessage: 'Tembiapo tapykuegua {title}: {how}.',
  howDone: 'opáma',
  howTrouble: 'opáma, ha katu ndaha’éi opavave osẽporãva',
  howFailed: 'ndoikói',
  howStopped: 'opyta',
  howStoppedTrouble: 'opyta; ndaha’éi opavave osẽporãva, térã ndojekuaái',
  ownWords: 'Tembiapo ñe’ẽ tee:',
  ownWordsTrouble: 'Tembiapo ñe’ẽ tee, ikatu nde’íri upéva:',
  onIt: 'Amba’apóta hese: {titles}.',
  stillThinking: 'Apensa gueteri.',
  gaveUpKept:
    'Are eterei che pyhy. Añongatu pe rejeruréva: ere “eku’e” aha’ã jey hag̃ua, térã {back}.',
  gaveUp: 'Are eterei che pyhy. Rejerurérõ ambue mba’e, ere jey.',
  startedOnly:
    'Añepyrũma: {titles}. Upéi oĩ mba’e osẽvaíva che ñembohováipe. Rejerurérõ ambue mba’e, ere jey.',
  tasksGoOn:
    'Tembiapo oku’e gueteri tapykuépe: {titles}. Pe moambue oikotevẽva ne ñemoneĩ oha’arõ mba’erechahápe.',
  budgetUsedUp:
    'Opáma token presupuesto tembiapo tapykuegua peg̃uarã, upévare opa voi. Amotenondépa peteĩ pyahúre?',
  budgetMore: 'Héẽ',
  budgetEnough: 'Nahániri',
}

export const words = voiceWordsFromCatalog(catalog)
