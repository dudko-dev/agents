import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Svenska (`sv`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'Det har varit tyst en stund, så jag slutar lyssna.',
  maxDuration: 'Tidsgränsen är nådd, så jag slutar lyssna.',
  stopped: 'Stoppat.',
  autopilotOff: 'Autopiloten är av. Varje begäran om tillstånd väntar på dig.',
  notReady: 'Jag är inte redo än.',
  failed: 'Det gick inte.',
  announce: 'Jag tänker {action}. Säg något om jag ska fråga först.',
  mayI: 'Får jag {action}?',
  mayICode: 'Får jag {action}? Säg ”ja” och {code} för att tillåta.',
  onScreen: 'Svara på skärmen, tack.',
  question: '{question} Alternativen är: {options}.',
  chooseOption: 'Välj ett av: {options}.',
  writeFile: 'skriva filen {path}',
  deleteFile: 'ta bort filen {path}',
  skill: 'läsa färdigheten {name} från servern {server}',
  setting: 'ändra inställningen {label} från {from} till {to}',
  settingTo: 'ändra inställningen {label} till {to}',
  action: 'utföra {label}',
  address: 'på {url}',
  tool: 'använda verktyget {tool}',
  serverTool: 'använda verktyget {tool} från {server}',
  more: 'och mer, på skärmen',
  details: 'detaljerna finns på skärmen',
  on: 'på',
  off: 'av',
  autopilotOffPhrases: 'fråga mig, stäng av autopiloten, autopilot av',
  allowPhrases:
    'ja, okej, ok, visst, självklart, kör, gör det, skicka, skicka det, tillåt, jag tillåter, bekräfta',
  denyPhrases: 'nej, gör det inte, skicka inte, neka, avvisa, inte nu',
  quote: '”{text}”',
  please: 'tack, snälla',
  stopPhrases:
    'stopp, stopp nu, stoppa, stoppa det, sluta, sluta med det, avbryt, avbryt det, avbryt det där, stoppa uppgiften, avbryt uppgiften, sluta nu, lägg av',
  takeBackPhrases: 'glöm det, glöm det där, strunta i det, låt det vara, det behövs inte längre',
  taskDone: 'Uppgiften {title} är klar.',
  taskAnswer: 'Så här lyder svaret: {answer}',
  taskTrouble:
    'Uppgiften {title} är klar, men allt i den lyckades inte. Detaljerna finns i chatten.',
  taskFailed: 'Uppgiften {title} misslyckades. Detaljerna finns i chatten.',
  tasksDone: 'Klart: {titles}.',
  tasksTrouble: 'Klart, men allt lyckades inte: {titles}.',
  tasksFailed: 'Misslyckades: {titles}.',
  tasksOnScreen: 'Svara på skärmen, för: {titles}.',
  actionOfTask: '{action}, för uppgiften {title}',
  questionOfTask: 'Uppgiften {title} frågar: {question}',
  taskMessage: 'Bakgrundsuppgift {title}: {how}.',
  howDone: 'klar',
  howTrouble: 'klar, men allt i den lyckades inte',
  howUnfinished: 'inte gjord, eller bara delvis',
  howFailed: 'misslyckades',
  howStopped: 'stoppad',
  howStoppedTrouble: 'stoppad; allt lyckades inte, eller så är det inte känt',
  ownWords: 'Uppgiftens egna ord:',
  ownWordsTrouble: 'Uppgiftens egna ord, som kanske inte nämner det:',
  onIt: 'Jag tar hand om det: {titles}.',
  stillThinking: 'Jag tänker fortfarande.',
  gaveUpKept:
    'Det tog mig för lång tid. Jag har sparat det du bad om: säg ”fortsätt” för att försöka igen, eller {back}.',
  gaveUp: 'Det tog mig för lång tid. Om du bad om mer, säg det igen.',
  startedOnly:
    'Jag har börjat: {titles}. Sedan gick något fel med mitt svar. Om du bad om mer, säg det igen.',
  tasksGoOn:
    'Arbetet fortsätter i bakgrunden: {titles}. En ändring som behöver ditt godkännande väntar på det på skärmen.',
  budgetUsedUp:
    'Tokenbudgeten för bakgrundsuppgifterna är slut, så de avslutades i förtid. Fortsätta med en ny?',
  budgetMore: 'Ja',
  budgetEnough: 'Nej',
}

export const words = voiceWordsFromCatalog(catalog)
