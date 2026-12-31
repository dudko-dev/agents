import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Nederlands (`nl`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'Het is al een tijdje stil, dus ik stop met luisteren.',
  maxDuration: 'De tijdslimiet is bereikt, dus ik stop met luisteren.',
  stopped: 'Gestopt.',
  autopilotOff: 'De automatische piloot staat uit. Elk verzoek om toestemming wacht op u.',
  notReady: 'Ik ben nog niet klaar.',
  failed: 'Dat is niet gelukt.',
  announce: 'Ik ga nu {action}. Zeg iets als ik eerst moet vragen.',
  mayI: 'Mag ik {action}?',
  mayICode: 'Mag ik {action}? Zeg „ja” en {code} om het toe te staan.',
  onScreen: 'Antwoord op het scherm, alstublieft.',
  question: '{question} De keuzes zijn: {options}.',
  chooseOption: 'Kies een van deze: {options}.',
  writeFile: 'het bestand {path} schrijven',
  deleteFile: 'het bestand {path} verwijderen',
  skill: 'de vaardigheid {name} van de server {server} lezen',
  setting: 'de instelling {label} van {from} in {to} veranderen',
  settingTo: 'de instelling {label} in {to} veranderen',
  action: '{label} uitvoeren',
  address: 'op {url}',
  tool: 'het hulpmiddel {tool} gebruiken',
  serverTool: 'het hulpmiddel {tool} van {server} gebruiken',
  more: 'en meer, op het scherm',
  details: 'details op het scherm',
  on: 'aan',
  off: 'uit',
  autopilotOffPhrases: 'vraag het me, automatische piloot uit',
  allowPhrases:
    'ja, oké, ok, goed, natuurlijk, ga je gang, doe maar, doe het, verstuur, verstuur het, stuur, stuur het, toestaan, ik sta het toe, bevestig, akkoord',
  denyPhrases: 'nee, doe het niet, niet versturen, weiger, afwijzen, nu niet',
  quote: '„{text}”',
  please: 'alsjeblieft, alstublieft',
  stopPhrases:
    'stop, stop maar, stop daarmee, hou daarmee op, stop ermee, annuleer, annuleren, annuleer het, annuleer dat, breek af, stop de taak, annuleer de taak, hou op, stop nu, hou op daarmee, kap ermee',
  takeBackPhrases:
    'laat maar, laat maar zitten, vergeet het, vergeet het maar, vergeet dat, het hoeft niet meer',
  taskDone: 'De taak {title} is klaar.',
  taskAnswer: 'Dit is het antwoord: {answer}',
  taskTrouble: 'De taak {title} is klaar, maar niet alles is gelukt. De details staan in de chat.',
  taskFailed: 'De taak {title} is mislukt. De details staan in de chat.',
  tasksDone: 'Klaar: {titles}.',
  tasksTrouble: 'Klaar, maar niet alles is gelukt: {titles}.',
  tasksFailed: 'Mislukt: {titles}.',
  tasksOnScreen: 'Antwoord op het scherm, voor: {titles}.',
  actionOfTask: '{action}, voor de taak {title}',
  questionOfTask: 'De taak {title} vraagt: {question}',
  taskMessage: 'Achtergrondtaak {title}: {how}.',
  howDone: 'klaar',
  howTrouble: 'klaar, maar niet alles is gelukt',
  howUnfinished: 'niet of niet helemaal gedaan',
  howFailed: 'mislukt',
  howStopped: 'gestopt',
  howStoppedTrouble: 'gestopt; niet alles is gelukt, of dat is niet bekend',
  ownWords: 'De eigen woorden van de taak:',
  ownWordsTrouble: 'De eigen woorden van de taak, waarin dat kan ontbreken:',
  onIt: 'Ik ga ermee aan de slag: {titles}.',
  stillThinking: 'Ik denk nog na.',
  gaveUpKept:
    'Dat duurde te lang. Ik heb je verzoek bewaard: zeg „ga door” om het opnieuw te proberen, of {back}.',
  gaveUp: 'Dat duurde te lang. Als je nog iets vroeg, zeg het dan opnieuw.',
  startedOnly:
    'Ik ben begonnen: {titles}. Daarna ging er iets mis met mijn antwoord. Als je nog iets vroeg, zeg het dan opnieuw.',
  tasksGoOn:
    'Op de achtergrond gaat het werk door: {titles}. Een wijziging die je toestemming nodig heeft, wacht daarop op het scherm.',
  budgetUsedUp:
    'Het tokenbudget van de achtergrondtaken is op, dus ze zijn eerder gestopt. Doorgaan met een nieuw budget?',
  budgetMore: 'Ja',
  budgetEnough: 'Nee',
}

export const words = voiceWordsFromCatalog(catalog)
