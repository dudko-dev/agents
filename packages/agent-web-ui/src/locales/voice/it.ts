import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Italiano (`it`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'C’è silenzio da un po’, quindi smetto di ascoltare.',
  maxDuration: 'Il tempo è scaduto, quindi smetto di ascoltare.',
  stopped: 'Fermato.',
  autopilotOff: 'Il pilota automatico è disattivato. Ogni richiesta di permesso la aspetta.',
  notReady: 'Non sono ancora pronto.',
  failed: 'Non ha funzionato.',
  announce: 'Sto per {action}. Parli se devo chiedere prima.',
  mayI: 'Posso {action}?',
  mayICode: 'Posso {action}? Per consentirlo, dica «sì» e {code}.',
  onScreen: 'Risponda sullo schermo, per favore.',
  question: '{question} Le opzioni sono: {options}.',
  chooseOption: 'Scelga una di queste: {options}.',
  writeFile: 'scrivere il file {path}',
  deleteFile: 'eliminare il file {path}',
  skill: 'leggere la competenza {name} del server {server}',
  setting: 'cambiare l’impostazione {label} da {from} a {to}',
  settingTo: 'cambiare l’impostazione {label} in {to}',
  action: 'eseguire {label}',
  address: 'all’indirizzo {url}',
  tool: 'usare lo strumento {tool}',
  serverTool: 'usare lo strumento {tool} di {server}',
  more: 'e altro, sullo schermo',
  details: 'i dettagli sono sullo schermo',
  on: 'attivo',
  off: 'disattivato',
  autopilotOffPhrases: 'chiedimi, disattiva il pilota automatico',
  allowPhrases:
    'sì, va bene, d’accordo, certo, vai, fallo, invia, invialo, manda, mandalo, consento, autorizzo, confermo, ok',
  denyPhrases: 'no, non farlo, non inviare, rifiuta, nega, non adesso',
  quote: '«{text}»',
  please: 'per favore, per piacere',
  stopPhrases:
    'stop, fermati, si fermi, ferma, ferma tutto, fermalo, smettila, annulla, annullare, annullalo, annulli, ferma l’attività, annulla l’attività, basta, basta così, fermati subito',
  takeBackPhrases:
    'lascia stare, lasci stare, lascia perdere, lasci perdere, dimenticalo, lo dimentichi, non serve più',
  taskDone: 'L’attività {title} è terminata.',
  taskAnswer: 'Ecco la sua risposta: {answer}',
  taskTrouble:
    'L’attività {title} è terminata, ma non tutto è riuscito. I dettagli sono nella chat.',
  taskFailed: 'L’attività {title} non è riuscita. I dettagli sono nella chat.',
  tasksDone: 'Terminate: {titles}.',
  tasksTrouble: 'Terminate, ma non tutto è riuscito: {titles}.',
  tasksFailed: 'Non riuscite: {titles}.',
  tasksOnScreen: 'Risponda sullo schermo, per: {titles}.',
  actionOfTask: '{action}, per l’attività {title}',
  questionOfTask: 'L’attività {title} chiede: {question}',
  taskMessage: 'Attività in background {title}: {how}.',
  howDone: 'terminata',
  howTrouble: 'terminata, ma non tutto è riuscito',
  howUnfinished: 'non completata, o solo in parte',
  howFailed: 'non riuscita',
  howStopped: 'fermata',
  howStoppedTrouble: 'fermata; non tutto è riuscito, o non si sa',
  ownWords: 'Le parole dell’attività:',
  ownWordsTrouble: 'Le parole dell’attività, che potrebbero non dirlo:',
  onIt: 'Me ne occupo: {titles}.',
  stillThinking: 'Sto ancora pensando.',
  gaveUpKept:
    'Ci ho messo troppo. Ho conservato la sua richiesta: dica «continua» per riprovare, oppure {back}.',
  gaveUp: 'Ci ho messo troppo. Se aveva chiesto altro, lo ripeta.',
  startedOnly:
    'Ho avviato: {titles}. Poi qualcosa è andato storto con la mia risposta. Se aveva chiesto altro, lo ripeta.',
  tasksGoOn:
    'Il lavoro continua in background: {titles}. Una modifica che richiede la sua approvazione la attende sullo schermo.',
  budgetUsedUp:
    'Il budget di token delle attività in background è esaurito, quindi sono terminate prima. Continuare con uno nuovo?',
  budgetMore: 'Sì',
  budgetEnough: 'No',
}

export const words = voiceWordsFromCatalog(catalog)
