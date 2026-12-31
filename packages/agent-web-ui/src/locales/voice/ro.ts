import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Română (`ro`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'De ceva vreme e liniște, așa că nu mai ascult.',
  maxDuration: 'Am ajuns la limita de timp, așa că nu mai ascult.',
  stopped: 'Oprit.',
  autopilotOff: 'Pilotul automat este oprit. Fiecare cerere de aprobare vă așteaptă.',
  notReady: 'Încă nu sunt gata.',
  failed: 'Nu a mers.',
  announce: 'Urmează {action}. Spuneți ceva dacă trebuie să întreb mai întâi.',
  mayI: 'Pot {action}?',
  mayICode: 'Pot {action}? Ca să permiteți, spuneți „da” și {code}.',
  onScreen: 'Răspundeți, vă rog, pe ecran.',
  question: '{question} Variantele sunt: {options}.',
  chooseOption: 'Alegeți, vă rog, una dintre: {options}.',
  writeFile: 'să scriu fișierul {path}',
  deleteFile: 'să șterg fișierul {path}',
  skill: 'să citesc abilitatea {name} a serverului {server}',
  setting: 'să schimb setarea {label} din {from} în {to}',
  settingTo: 'să schimb setarea {label} în {to}',
  action: 'să fac {label}',
  address: 'la adresa {url}',
  tool: 'să folosesc instrumentul {tool}',
  serverTool: 'să folosesc instrumentul {tool} al serverului {server}',
  more: 'și altele, pe ecran',
  details: 'detaliile sunt pe ecran',
  on: 'pornit',
  off: 'oprit',
  autopilotOffPhrases: 'întreabă-mă, oprește pilotul automat',
  allowPhrases:
    'da, bine, sigur, desigur, dă-i drumul, fă-o, trimite, trimite-l, permit, confirm, ok',
  denyPhrases: 'nu, nu face asta, nu trimite, respinge, refuz, nu acum',
  quote: '„{text}”',
  please: 'te rog, vă rog',
  stopPhrases:
    'stop, oprește, oprește-te, opriți, opriți-vă, oprește asta, anulează, anulați, anulează asta, renunță, oprește sarcina, anulează sarcina, încetează, încetați',
  takeBackPhrases:
    'uită de asta, nu mai contează, uită, uitați de asta, las-o baltă, las-o așa, nu mai e nevoie',
  taskDone: 'Sarcina {title} s-a încheiat.',
  taskAnswer: 'Răspunsul ei: {answer}',
  taskTrouble:
    'Sarcina {title} s-a încheiat, dar nu totul a reușit. Detaliile sunt în conversație.',
  taskFailed: 'Sarcina {title} a eșuat. Detaliile sunt în conversație.',
  tasksDone: 'Încheiate: {titles}.',
  tasksTrouble: 'Încheiate, dar nu totul a reușit: {titles}.',
  tasksFailed: 'Au eșuat: {titles}.',
  tasksOnScreen: 'Vă rog să răspundeți pe ecran, pentru: {titles}.',
  actionOfTask: '{action}, pentru sarcina {title}',
  questionOfTask: 'Sarcina {title} întreabă: {question}',
  taskMessage: 'Sarcina din fundal {title}: {how}.',
  howDone: 'încheiată',
  howTrouble: 'încheiată, dar nu totul a reușit',
  howUnfinished: 'neîndeplinită sau doar parțial',
  howFailed: 'eșuată',
  howStopped: 'oprită',
  howStoppedTrouble: 'oprită; nu totul a reușit sau nu se știe',
  ownWords: 'Cuvintele sarcinii:',
  ownWordsTrouble: 'Cuvintele sarcinii, în care acest lucru poate lipsi:',
  onIt: 'Mă ocup de asta: {titles}.',
  stillThinking: 'Încă mă gândesc.',
  gaveUpKept:
    'A durat prea mult. Cererea dumneavoastră este păstrată: spuneți „continuă” ca să încerc din nou sau {back}.',
  gaveUp: 'A durat prea mult. Dacă ați cerut și altceva, spuneți din nou.',
  startedOnly:
    'Am început: {titles}. Apoi ceva nu a mers cu răspunsul meu. Dacă ați cerut și altceva, spuneți din nou.',
  tasksGoOn:
    'Lucrul continuă în fundal: {titles}. O modificare care are nevoie de aprobarea dumneavoastră o așteaptă pe ecran.',
  budgetUsedUp:
    'Bugetul de tokeni al sarcinilor din fundal s-a terminat, așa că s-au încheiat mai devreme. Continui cu unul nou?',
  budgetMore: 'Da',
  budgetEnough: 'Nu',
}

export const words = voiceWordsFromCatalog(catalog)
