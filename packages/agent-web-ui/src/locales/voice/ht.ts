import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Kreyòl ayisyen (`ht`). Machine-made, not reviewed by a native speaker yet. */
export const catalog: VoiceWordsCatalog = {
  silence: 'Sa fè yon ti tan pa gen bri, kidonk m ap sispann koute.',
  maxDuration: 'Nou rive nan limit tan an, kidonk m ap sispann koute.',
  stopped: 'Sispann.',
  autopilotOff: 'Pilòt otomatik la etenn. Chak demann pèmisyon ap tann ou.',
  notReady: 'Mwen poko pare.',
  failed: 'Sa pa mache.',
  announce: 'Mwen pral {action}. Pale si m dwe mande anvan.',
  mayI: 'Èske m ka {action}?',
  mayICode: 'Èske m ka {action}? Pou pèmèt li, di “wi” ak {code}.',
  onScreen: 'Tanpri reponn sou ekran an.',
  question: '{question} Chwa yo se: {options}.',
  chooseOption: 'Tanpri chwazi youn nan: {options}.',
  writeFile: 'ekri fichye {path}',
  deleteFile: 'efase fichye {path}',
  skill: 'li konpetans {name} sou sèvè {server}',
  setting: 'chanje reglaj {label} soti {from} pou {to}',
  settingTo: 'chanje reglaj {label} pou {to}',
  action: 'fè {label}',
  address: 'nan {url}',
  tool: 'sèvi ak zouti {tool}',
  serverTool: 'sèvi ak zouti {tool} sou {server}',
  more: 'ak plis toujou, sou ekran an',
  details: 'detay yo sou ekran an',
  on: 'limen',
  off: 'etenn',
  autopilotOffPhrases: 'mande mwen, etenn pilòt otomatik la',
  allowPhrases: 'wi, dakò, dako, byen sur, ale, fè li, voye, voye li, mwen dakò, konfime',
  denyPhrases: 'non, pa fè l, pa voye l, refize, pa kounye a',
  quote: '“{text}”',
  please: 'tanpri, silvouplè',
  stopPhrases:
    'sispann, sispann sa, kanpe, kanpe la, rete la, anile, anile l, anile sa, sispann travay la, anile travay la',
  takeBackPhrases: 'bliye sa, bliye l, kite sa, kite l, pa okipe w, pa bezwen ankò',
  taskDone: 'Travay {title} la fini.',
  taskAnswer: 'Men repons li: {answer}',
  taskTrouble:
    'Travay {title} la fini, men se pa tout bagay ki mache. Detay yo nan konvèsasyon an.',
  taskFailed: 'Travay {title} la pa mache. Detay yo nan konvèsasyon an.',
  tasksDone: 'Fini: {titles}.',
  tasksTrouble: 'Fini, men se pa tout bagay ki mache: {titles}.',
  tasksFailed: 'Pa mache: {titles}.',
  tasksOnScreen: 'Tanpri reponn sou ekran an, pou: {titles}.',
  actionOfTask: '{action}, pou travay {title}',
  questionOfTask: 'Travay {title} la mande: {question}',
  taskMessage: 'Travay an background {title}: {how}.',
  howDone: 'fini',
  howTrouble: 'fini, men se pa tout bagay ki mache',
  howUnfinished: 'pa fèt, oswa sèlman an pati',
  howFailed: 'pa mache',
  howStopped: 'sispann',
  howStoppedTrouble: 'sispann; se pa tout bagay ki mache, oswa nou pa konnen',
  ownWords: 'Pwòp mo travay la:',
  ownWordsTrouble: 'Pwòp mo travay la, ki ka pa di sa:',
  onIt: 'M ap okipe sa: {titles}.',
  stillThinking: 'M ap reflechi toujou.',
  gaveUpKept:
    'Sa pran m twòp tan. Mwen kenbe sa ou te mande a: di “kontinye” pou eseye ankò, oswa {back}.',
  gaveUp: 'Sa pran m twòp tan. Si ou te mande lòt bagay, di l ankò.',
  startedOnly:
    'Mwen kòmanse: {titles}. Apre sa, te gen yon pwoblèm ak repons mwen. Si ou te mande lòt bagay, di l ankò.',
  tasksGoOn:
    'Travay la ap kontinye an background: {titles}. Yon chanjman ki bezwen pèmisyon ou ap tann li sou ekran an.',
  budgetUsedUp:
    'Bidjè token travay nan background yo fini, kidonk yo te fini pi bonè. Èske m kontinye ak yon nouvo?',
  budgetMore: 'Wi',
  budgetEnough: 'Non',
}

export const words = voiceWordsFromCatalog(catalog)
