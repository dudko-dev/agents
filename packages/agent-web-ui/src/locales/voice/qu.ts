import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Runa Simi (`qu`). Machine-made, not reviewed by a native speaker yet. */
export const catalog: VoiceWordsCatalog = {
  silence: 'Unayña upallalla, chayrayku manaña uyarisaqchu.',
  maxDuration: 'Pacha tukurqun, chayrayku manaña uyarisaqchu.',
  stopped: 'Sayasqa.',
  autopilotOff: 'Piloto automático wichqasqa. Sapa saqillay mañakuy suyasunki.',
  notReady: 'Manaraqmi listochu kani.',
  failed: 'Chayqa mana llamk’arqanchu.',
  announce: 'Kunan ruwasaq: {action}. Ñawpaqta tapunayta munaspaqa rimay.',
  mayI: 'Ruwayta atiymanchu: {action}?',
  mayICode: 'Ruwayta atiymanchu: {action}? Saqillanaykipaq “arí” nispa {code} niy.',
  onScreen: 'Ama hina kaspa pantallapi kutichiy.',
  question: '{question} Akllanakuna: {options}.',
  chooseOption: 'Hukta akllay: {options}.',
  writeFile: '{path} willañiqita qillqay',
  deleteFile: '{path} willañiqita qichuy',
  skill: '{server} servidorpa {name} yachayninta ñawinchay',
  setting: '{label} allichayta {from}-manta {to}-man tikray',
  settingTo: '{label} allichayta {to}-man tikray',
  action: '{label} ruway',
  address: '{url}-pi',
  tool: '{tool} llamk’anata llamk’achiy',
  serverTool: '{server}-pa {tool} llamk’ananta llamk’achiy',
  more: 'hinaspa aswan, pantallapi',
  details: 'tukuy imaymana pantallapi',
  on: 'kichasqa',
  off: 'wichqasqa',
  autopilotOffPhrases: 'tapuway, piloto automático wichqay',
  allowPhrases: 'arí, ari, allinmi, ruway, apachiy, kachay',
  denyPhrases: 'mana, ama, ama ruwaychu, ama apachiychu, mana kunanchu',
  quote: '“{text}”',
  please: 'allichu, ama hina kaychu',
  stopPhrases:
    'sayay, sayachiy, kayta sayachiy, chayta sayachiy, sayariy, ruwanata sayachiy, saqiy, ama',
  takeBackPhrases: 'qunqay, qunqay chayta, qunqapuy, saqiy chayta, saqipuy, manañan munanichu',
  taskDone: '{title} ruwana tukusqa.',
  taskAnswer: 'Kayqa kutichiynin: {answer}',
  taskTrouble:
    '{title} ruwana tukusqa, ichaqa manan llapanchu allin lluqsirqan. Aswan willakuykuna rimanakuypi kachkan.',
  taskFailed: '{title} ruwana mana atikurqachu. Aswan willakuykuna rimanakuypi kachkan.',
  tasksDone: 'Tukusqakuna: {titles}.',
  tasksTrouble: 'Tukusqakuna, ichaqa manan llapanchu allin lluqsirqan: {titles}.',
  tasksFailed: 'Mana atikuqkuna: {titles}.',
  tasksOnScreen: 'Ama hina kaychu, pantallapi kutichiy, kaykunapaq: {titles}.',
  actionOfTask: '{action}, {title} ruwanapaq',
  questionOfTask: '{title} ruwana tapukun: {question}',
  taskMessage: 'Qhipapi ruwana {title}: {how}.',
  howDone: 'tukusqa',
  howTrouble: 'tukusqa, ichaqa manan llapanchu allin lluqsirqan',
  howUnfinished: 'mana ruwasqa, utaq huk parteyllam ruwasqa',
  howFailed: 'mana atikurqachu',
  howStopped: 'sayasqa',
  howStoppedTrouble: 'sayasqa; manan llapanchu allin lluqsirqan, utaq mana yachakunchu',
  ownWords: 'Ruwanaq kikin rimayninkuna:',
  ownWordsTrouble: 'Ruwanaq kikin rimayninkuna, icha chayta mana willanchu:',
  onIt: 'Kaypi llamkasaq: {titles}.',
  stillThinking: 'Yuyaychakuchkaniraqmi.',
  gaveUpKept:
    'Unayta tardarquni. Mañakusqaykita waqaychani: “hinalla” niy huk kutita ruwanaypaq, utaq {back}.',
  gaveUp: 'Unayta tardarquni. Hukta mañakurqanki chayqa, huk kutita niy.',
  startedOnly:
    'Qallarirqani: {titles}. Chaymanta kutichiyniy pantarqan. Hukta mañakurqanki chayqa, huk kutita niy.',
  tasksGoOn:
    'Llamkay qhipapi puririchkanraqmi: {titles}. Saqillasqaykita munaq tikrayqa pantallapi suyachkan.',
  budgetUsedUp:
    'Qhipapi ruwaykunapa token qullqin tukurqunña, chayrayku ñawpaqraq tukurqanku. Musuqwanchu qatisaq?',
  budgetMore: 'Arí',
  budgetEnough: 'Manam',
}

export const words = voiceWordsFromCatalog(catalog)
