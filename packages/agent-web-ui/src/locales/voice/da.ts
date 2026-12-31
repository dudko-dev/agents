import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Dansk (`da`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'Der har været stille et stykke tid, så jeg holder op med at lytte.',
  maxDuration: 'Tidsgrænsen er nået, så jeg holder op med at lytte.',
  stopped: 'Stoppet.',
  autopilotOff: 'Autopiloten er slået fra. Hver anmodning om tilladelse venter på dig.',
  notReady: 'Jeg er ikke klar endnu.',
  failed: 'Det lykkedes ikke.',
  announce: 'Jeg vil nu {action}. Sig noget, hvis jeg skal spørge først.',
  mayI: 'Må jeg {action}?',
  mayICode: 'Må jeg {action}? Sig „ja“ og {code} for at tillade det.',
  onScreen: 'Svar venligst på skærmen.',
  question: '{question} Mulighederne er: {options}.',
  chooseOption: 'Vælg en af: {options}.',
  writeFile: 'skrive filen {path}',
  deleteFile: 'slette filen {path}',
  skill: 'læse færdigheden {name} fra serveren {server}',
  setting: 'ændre indstillingen {label} fra {from} til {to}',
  settingTo: 'ændre indstillingen {label} til {to}',
  action: 'udføre {label}',
  address: 'på {url}',
  tool: 'bruge værktøjet {tool}',
  serverTool: 'bruge værktøjet {tool} fra {server}',
  more: 'og mere, på skærmen',
  details: 'detaljerne står på skærmen',
  on: 'til',
  off: 'fra',
  autopilotOffPhrases: 'spørg mig, slå autopiloten fra, autopilot fra',
  allowPhrases: 'ja, okay, ok, selvfølgelig, kør, gør det, send, send det, afsend, tillad, bekræft',
  denyPhrases: 'nej, lad være, gør det ikke, send det ikke, afvis, ikke nu',
  quote: '„{text}“',
  please: 'tak, vær så venlig',
  stopPhrases:
    'stop, stop det, stop nu, hold op med det, annuller, annuller det, afbryd, afbryd det, stop opgaven, annuller opgaven, hold op, stop så',
  takeBackPhrases:
    'glem det, glem det igen, glem alt om det, drop det, lad det være, det behøves ikke længere',
  taskDone: 'Opgaven {title} er færdig.',
  taskAnswer: 'Dens svar: {answer}',
  taskTrouble: 'Opgaven {title} er færdig, men ikke alt lykkedes. Detaljerne er i chatten.',
  taskFailed: 'Opgaven {title} mislykkedes. Detaljerne er i chatten.',
  tasksDone: 'Færdig: {titles}.',
  tasksTrouble: 'Færdig, men ikke alt lykkedes: {titles}.',
  tasksFailed: 'Mislykkedes: {titles}.',
  tasksOnScreen: 'Svar venligst på skærmen, for: {titles}.',
  actionOfTask: '{action}, til opgaven {title}',
  questionOfTask: 'Opgaven {title} spørger: {question}',
  taskMessage: 'Baggrundsopgave {title}: {how}.',
  howDone: 'færdig',
  howTrouble: 'færdig, men ikke alt lykkedes',
  howUnfinished: 'ikke udført eller kun delvist',
  howFailed: 'mislykkedes',
  howStopped: 'stoppet',
  howStoppedTrouble: 'stoppet; ikke alt lykkedes, eller det vides ikke',
  ownWords: 'Opgavens egne ord:',
  ownWordsTrouble: 'Opgavens egne ord, som måske ikke nævner det:',
  onIt: 'Jeg går i gang: {titles}.',
  stillThinking: 'Jeg tænker stadig.',
  gaveUpKept:
    'Det tog mig for lang tid. Jeg har gemt det, du bad om: sig „fortsæt“ for at prøve igen, eller {back}.',
  gaveUp: 'Det tog mig for lang tid. Hvis du bad om mere, så sig det igen.',
  startedOnly:
    'Jeg er begyndt: {titles}. Så gik der noget galt med mit svar. Hvis du bad om mere, så sig det igen.',
  tasksGoOn:
    'Arbejdet fortsætter i baggrunden: {titles}. En ændring, der kræver din tilladelse, venter på den på skærmen.',
  budgetUsedUp:
    'Token-budgettet for baggrundsopgaverne er brugt op, så de sluttede før tid. Skal jeg fortsætte med et nyt?',
  budgetMore: 'Ja',
  budgetEnough: 'Nej',
}

export const words = voiceWordsFromCatalog(catalog)
