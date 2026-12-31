import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Slovenčina (`sk`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'Už chvíľu je ticho, takže prestávam počúvať.',
  maxDuration: 'Čas rozhovoru uplynul, takže prestávam počúvať.',
  stopped: 'Zastavené.',
  autopilotOff: 'Autopilot je vypnutý. Každá žiadosť o povolenie čaká na vás.',
  notReady: 'Ešte nie som pripravený.',
  failed: 'Nepodarilo sa.',
  announce: 'Chystám sa {action}. Ozvite sa, ak sa mám najprv opýtať.',
  mayI: 'Smiem {action}?',
  mayICode: 'Smiem {action}? Ak to povoľujete, povedzte „áno“ a {code}.',
  onScreen: 'Odpovedzte, prosím, na obrazovke.',
  question: '{question} Možnosti sú: {options}.',
  chooseOption: 'Vyberte si, prosím, jednu z možností: {options}.',
  writeFile: 'zapísať súbor {path}',
  deleteFile: 'vymazať súbor {path}',
  skill: 'prečítať zručnosť {name} servera {server}',
  setting: 'zmeniť nastavenie {label} z {from} na {to}',
  settingTo: 'zmeniť nastavenie {label} na {to}',
  action: 'vykonať {label}',
  address: 'na adrese {url}',
  tool: 'použiť nástroj {tool}',
  serverTool: 'použiť nástroj {tool} servera {server}',
  more: 'a ďalšie, na obrazovke',
  details: 'podrobnosti sú na obrazovke',
  on: 'zapnuté',
  off: 'vypnuté',
  autopilotOffPhrases: 'pýtaj sa ma, vypni autopilota',
  allowPhrases:
    'áno, hej, dobre, jasné, do toho, urob to, pošli, pošli to, odošli, odošli to, povoľujem, potvrdzujem',
  denyPhrases: 'nie, nerob to, neposielaj to, zamietni, odmietni, teraz nie',
  quote: '„{text}“',
  please: 'prosím',
  stopPhrases:
    'stop, zastav, zastavte, zastav to, zastavte to, prestaň, prestaňte, zrušiť, zruš, zruš to, zrušte to, zastav úlohu, zruš úlohu, stoj, dosť, už dosť',
  takeBackPhrases:
    'zabudni na to, zabudnite na to, nechaj to tak, nechajte to tak, nechaj to, už netreba',
  taskDone: 'Úloha {title} je dokončená.',
  taskAnswer: 'Jej odpoveď: {answer}',
  taskTrouble:
    'Úloha {title} je dokončená, ale nie všetko sa v nej podarilo. Podrobnosti sú v chate.',
  taskFailed: 'Úloha {title} sa nepodarila. Podrobnosti sú v chate.',
  tasksDone: 'Dokončené: {titles}.',
  tasksTrouble: 'Dokončené, ale nie všetko sa podarilo: {titles}.',
  tasksFailed: 'Nepodarilo sa: {titles}.',
  tasksOnScreen: 'Odpovedzte, prosím, na obrazovke. Čakajú úlohy: {titles}.',
  actionOfTask: '{action}, pre úlohu {title}',
  questionOfTask: 'Úloha {title} sa pýta: {question}',
  taskMessage: 'Úloha na pozadí {title}: {how}.',
  howDone: 'dokončená',
  howTrouble: 'dokončená, ale nie všetko sa v nej podarilo',
  howUnfinished: 'nesplnená alebo splnená len sčasti',
  howFailed: 'nepodarila sa',
  howStopped: 'zastavená',
  howStoppedTrouble: 'zastavená; nie všetko sa podarilo alebo to nie je známe',
  ownWords: 'Vlastné slová úlohy:',
  ownWordsTrouble: 'Vlastné slová úlohy, ktoré o tom nemusia hovoriť:',
  onIt: 'Púšťam sa do toho: {titles}.',
  stillThinking: 'Ešte premýšľam.',
  gaveUpKept:
    'Trvalo mi to príliš dlho. Vašu prosbu mám uloženú: povedzte „pokračuj“ a skúsim to znova, alebo {back}.',
  gaveUp: 'Trvalo mi to príliš dlho. Ak ste chceli ešte niečo, povedzte to, prosím, znova.',
  startedOnly:
    'Práca sa začala: {titles}. Potom sa s mojou odpoveďou niečo pokazilo. Ak ste chceli ešte niečo, povedzte to, prosím, znova.',
  tasksGoOn:
    'Na pozadí pokračuje práca: {titles}. Zmena, ktorá potrebuje vaše povolenie, naň čaká na obrazovke.',
  budgetUsedUp:
    'Rozpočet tokenov úloh na pozadí sa minul, preto skončili skôr. Pokračovať s novým?',
  budgetMore: 'Áno',
  budgetEnough: 'Nie',
}

export const words = voiceWordsFromCatalog(catalog)
