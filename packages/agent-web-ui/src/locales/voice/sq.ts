import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Shqip (`sq`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'Ka pak kohë që ka heshtje, ndaj po ndaloj së dëgjuari.',
  maxDuration: 'Arritëm kufirin e kohës, ndaj po ndaloj së dëgjuari.',
  stopped: 'U ndal.',
  autopilotOff: 'Autopiloti është fikur. Çdo kërkesë për leje ju pret.',
  notReady: 'Nuk jam ende gati.',
  failed: 'Nuk funksionoi.',
  announce: 'Do {action}. Flisni nëse duhet të pyes më parë.',
  mayI: 'A mund {action}?',
  mayICode: 'A mund {action}? Për ta lejuar, thoni «po» dhe {code}.',
  onScreen: 'Ju lutem përgjigjuni në ekran.',
  question: '{question} Mundësitë janë: {options}.',
  chooseOption: 'Zgjidhni një nga këto: {options}.',
  writeFile: 'të shkruaj skedarin {path}',
  deleteFile: 'të fshij skedarin {path}',
  skill: 'të lexoj aftësinë {name} të serverit {server}',
  setting: 'të ndryshoj cilësimin {label} nga {from} në {to}',
  settingTo: 'të ndryshoj cilësimin {label} në {to}',
  action: 'të kryej {label}',
  address: 'te {url}',
  tool: 'të përdor mjetin {tool}',
  serverTool: 'të përdor mjetin {tool} të {server}',
  more: 'dhe më shumë, në ekran',
  details: 'hollësitë janë në ekran',
  on: 'ndezur',
  off: 'fikur',
  autopilotOffPhrases: 'më pyet, fike autopilotin',
  allowPhrases: 'po, në rregull, sigurisht, vazhdo, bëje, dërgo, dërgoje, lejoj, konfirmoj, ok',
  denyPhrases: 'jo, mos, mos e bëj, mos e dërgo, refuzo, jo tani',
  quote: '«{text}»',
  please: 'të lutem, ju lutem',
  stopPhrases:
    'stop, ndalo, ndaloni, ndaloje, ndale, ndalo tani, anulo, anuloje, anulojeni, ndërprite, ndalo detyrën, anulo detyrën, mjaft',
  takeBackPhrases: 'harroje, harrojeni, harroje fare, lëre, lëre fare, lëreni, nuk duhet më',
  taskDone: 'Detyra {title} përfundoi.',
  taskAnswer: 'Përgjigjja e saj: {answer}',
  taskTrouble:
    'Detyra {title} përfundoi, por jo gjithçka doli me sukses. Hollësitë janë në bisedë.',
  taskFailed: 'Detyra {title} dështoi. Hollësitë janë në bisedë.',
  tasksDone: 'Përfunduan: {titles}.',
  tasksTrouble: 'Përfunduan, por jo gjithçka doli me sukses: {titles}.',
  tasksFailed: 'Dështuan: {titles}.',
  tasksOnScreen: 'Ju lutem përgjigjuni në ekran, për: {titles}.',
  actionOfTask: '{action}, për detyrën {title}',
  questionOfTask: 'Detyra {title} pyet: {question}',
  taskMessage: 'Detyra në sfond {title}: {how}.',
  howDone: 'përfundoi',
  howTrouble: 'përfundoi, por jo gjithçka doli me sukses',
  howUnfinished: 'e pakryer, ose vetëm pjesërisht',
  howFailed: 'dështoi',
  howStopped: 'u ndal',
  howStoppedTrouble: 'u ndal; jo gjithçka doli me sukses, ose nuk dihet',
  ownWords: 'Fjalët e vetë detyrës:',
  ownWordsTrouble: 'Fjalët e vetë detyrës, që mund të mos e përmendin këtë:',
  onIt: 'Po merrem me të: {titles}.',
  stillThinking: 'Ende po mendoj.',
  gaveUpKept:
    'Kjo më mori shumë kohë. E ruajta kërkesën tuaj: thoni «vazhdo» për të provuar përsëri, ose {back}.',
  gaveUp: 'Kjo më mori shumë kohë. Nëse kërkuat diçka tjetër, thojeni përsëri.',
  startedOnly:
    'E nisa: {titles}. Pastaj diçka shkoi keq me përgjigjen time. Nëse kërkuat diçka tjetër, thojeni përsëri.',
  tasksGoOn:
    'Puna vazhdon në sfond: {titles}. Një ndryshim që kërkon lejen tuaj po e pret në ekran.',
  budgetUsedUp:
    'Buxheti i tokenëve të detyrave në sfond mbaroi, prandaj ato përfunduan më herët. Të vazhdoj me një të ri?',
  budgetMore: 'Po',
  budgetEnough: 'Jo',
}

export const words = voiceWordsFromCatalog(catalog)
