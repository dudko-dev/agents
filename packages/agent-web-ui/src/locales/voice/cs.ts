import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Čeština (`cs`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'Už chvíli je ticho, takže přestávám poslouchat.',
  maxDuration: 'Čas rozhovoru vypršel, takže přestávám poslouchat.',
  stopped: 'Zastaveno.',
  autopilotOff: 'Autopilot je vypnutý. Každá žádost o povolení čeká na vás.',
  notReady: 'Ještě nejsem připraven.',
  failed: 'To se nepovedlo.',
  announce: 'Chystám se {action}. Ozvěte se, pokud se mám nejdřív zeptat.',
  mayI: 'Smím {action}?',
  mayICode: 'Smím {action}? Pro povolení řekněte „ano“ a {code}.',
  onScreen: 'Odpovězte prosím na obrazovce.',
  question: '{question} Možnosti jsou: {options}.',
  chooseOption: 'Vyberte prosím jednu z možností: {options}.',
  writeFile: 'zapsat soubor {path}',
  deleteFile: 'smazat soubor {path}',
  skill: 'přečíst dovednost {name} serveru {server}',
  setting: 'změnit nastavení {label} z {from} na {to}',
  settingTo: 'změnit nastavení {label} na {to}',
  action: 'provést {label}',
  address: 'na adrese {url}',
  tool: 'použít nástroj {tool}',
  serverTool: 'použít nástroj {tool} serveru {server}',
  more: 'a další, na obrazovce',
  details: 'podrobnosti jsou na obrazovce',
  on: 'zapnuto',
  off: 'vypnuto',
  autopilotOffPhrases: 'ptej se mě, vypni autopilota',
  allowPhrases:
    'ano, jo, dobře, jasně, do toho, udělej to, pošli, pošli to, odešli, odešli to, povoluji, potvrzuji, klidně',
  denyPhrases: 'ne, nedělej to, neposílej to, zamítni, odmítni, teď ne',
  quote: '„{text}“',
  please: 'prosím',
  stopPhrases:
    'stop, zastav, zastavte, zastav to, zastavte to, přestaň, přestaňte, zrušit, zruš, zruš to, zrušte to, zastav úlohu, zruš úlohu, dost, už dost, nech toho, nechte toho',
  takeBackPhrases:
    'zapomeň na to, zapomeňte na to, nech to být, nechte to být, nech to, už to není potřeba',
  taskDone: 'Úloha {title} je dokončená.',
  taskAnswer: 'Její odpověď: {answer}',
  taskTrouble:
    'Úloha {title} je dokončená, ale ne všechno se v ní podařilo. Podrobnosti jsou v chatu.',
  taskFailed: 'Úloha {title} se nepodařila. Podrobnosti jsou v chatu.',
  tasksDone: 'Dokončeno: {titles}.',
  tasksTrouble: 'Dokončeno, ale ne všechno se podařilo: {titles}.',
  tasksFailed: 'Nepodařilo se: {titles}.',
  tasksOnScreen: 'Odpovězte prosím na obrazovce. Čekají úlohy: {titles}.',
  actionOfTask: '{action}, pro úlohu {title}',
  questionOfTask: 'Úloha {title} se ptá: {question}',
  taskMessage: 'Úloha na pozadí {title}: {how}.',
  howDone: 'dokončená',
  howTrouble: 'dokončená, ale ne všechno se v ní podařilo',
  howUnfinished: 'nesplněn nebo splněn jen zčásti',
  howFailed: 'nepodařila se',
  howStopped: 'zastavená',
  howStoppedTrouble: 'zastavená; ne všechno se podařilo nebo to není známo',
  ownWords: 'Vlastní slova úlohy:',
  ownWordsTrouble: 'Vlastní slova úlohy, která o tom nemusí mluvit:',
  onIt: 'Pouštím se do toho: {titles}.',
  stillThinking: 'Ještě přemýšlím.',
  gaveUpKept:
    'Trvalo mi to příliš dlouho. Vaši prosbu mám uloženou: řekněte „pokračuj“ a zkusím to znovu, nebo {back}.',
  gaveUp: 'Trvalo mi to příliš dlouho. Pokud jste chtěli ještě něco, řekněte to prosím znovu.',
  startedOnly:
    'Práce začala: {titles}. Potom se s mou odpovědí něco pokazilo. Pokud jste chtěli ještě něco, řekněte to prosím znovu.',
  tasksGoOn:
    'Na pozadí pokračuje práce: {titles}. Změna, která potřebuje vaše povolení, na něj čeká na obrazovce.',
  budgetUsedUp:
    'Rozpočet tokenů úloh na pozadí je vyčerpán, proto skončily dříve. Pokračovat s novým?',
  budgetMore: 'Ano',
  budgetEnough: 'Ne',
}

export const words = voiceWordsFromCatalog(catalog)
