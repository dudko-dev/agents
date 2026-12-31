import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Norsk bokmål (`nb`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'Det har vært stille en stund, så jeg slutter å lytte.',
  maxDuration: 'Tidsgrensen er nådd, så jeg slutter å lytte.',
  stopped: 'Stoppet.',
  autopilotOff: 'Autopiloten er av. Hver forespørsel om tillatelse venter på deg.',
  notReady: 'Jeg er ikke klar ennå.',
  failed: 'Det gikk ikke.',
  announce: 'Jeg skal til å {action}. Si noe hvis jeg skal spørre først.',
  mayI: 'Kan jeg {action}?',
  mayICode: 'Kan jeg {action}? Si «ja» og {code} for å tillate det.',
  onScreen: 'Svar på skjermen, takk.',
  question: '{question} Alternativene er: {options}.',
  chooseOption: 'Velg ett av: {options}.',
  writeFile: 'skrive filen {path}',
  deleteFile: 'slette filen {path}',
  skill: 'lese ferdigheten {name} fra serveren {server}',
  setting: 'endre innstillingen {label} fra {from} til {to}',
  settingTo: 'endre innstillingen {label} til {to}',
  action: 'utføre {label}',
  address: 'på {url}',
  tool: 'bruke verktøyet {tool}',
  serverTool: 'bruke verktøyet {tool} fra {server}',
  more: 'og mer, på skjermen',
  details: 'detaljene står på skjermen',
  on: 'på',
  off: 'av',
  autopilotOffPhrases: 'spør meg, slå av autopiloten, autopilot av',
  allowPhrases: 'ja, ok, greit, selvfølgelig, kjør, gjør det, send, send det, tillat, bekreft',
  denyPhrases: 'nei, ikke gjør det, ikke send det, avslå, avvis, ikke nå',
  quote: '«{text}»',
  please: 'takk, vær så snill',
  stopPhrases:
    'stopp, stopp det, stopp nå, slutt med det, avbryt, avbryt det, stopp oppgaven, avbryt oppgaven, slutt, slutt nå',
  takeBackPhrases:
    'glem det, bare glem det, glem alt om det, dropp det, la det være, det trengs ikke lenger',
  taskDone: 'Oppgaven {title} er ferdig.',
  taskAnswer: 'Svaret er: {answer}',
  taskTrouble: 'Oppgaven {title} er ferdig, men ikke alt lyktes. Detaljene er i chatten.',
  taskFailed: 'Oppgaven {title} mislyktes. Detaljene er i chatten.',
  tasksDone: 'Ferdig: {titles}.',
  tasksTrouble: 'Ferdig, men ikke alt lyktes: {titles}.',
  tasksFailed: 'Mislyktes: {titles}.',
  tasksOnScreen: 'Svar på skjermen, for: {titles}.',
  actionOfTask: '{action}, for oppgaven {title}',
  questionOfTask: 'Oppgaven {title} spør: {question}',
  taskMessage: 'Bakgrunnsoppgave {title}: {how}.',
  howDone: 'ferdig',
  howTrouble: 'ferdig, men ikke alt lyktes',
  howUnfinished: 'ikke utført, eller bare delvis',
  howFailed: 'mislyktes',
  howStopped: 'stoppet',
  howStoppedTrouble: 'stoppet; ikke alt lyktes, eller det er ikke kjent',
  ownWords: 'Oppgavens egne ord:',
  ownWordsTrouble: 'Oppgavens egne ord, som kanskje ikke nevner det:',
  onIt: 'Jeg setter i gang: {titles}.',
  stillThinking: 'Jeg tenker fortsatt.',
  gaveUpKept:
    'Det tok meg for lang tid. Jeg har tatt vare på det du ba om: si «fortsett» for å prøve igjen, eller {back}.',
  gaveUp: 'Det tok meg for lang tid. Hvis du ba om mer, si det igjen.',
  startedOnly:
    'Jeg har begynt: {titles}. Så gikk noe galt med svaret mitt. Hvis du ba om mer, si det igjen.',
  tasksGoOn:
    'Arbeidet fortsetter i bakgrunnen: {titles}. En endring som trenger din tillatelse, venter på den på skjermen.',
  budgetUsedUp:
    'Tokenbudsjettet for bakgrunnsoppgavene er brukt opp, så de ble avsluttet før tiden. Skal jeg fortsette med et nytt?',
  budgetMore: 'Ja',
  budgetEnough: 'Nei',
}

export const words = voiceWordsFromCatalog(catalog)
