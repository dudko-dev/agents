import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Hrvatski (`hr`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'Već je neko vrijeme tiho pa prestajem slušati.',
  maxDuration: 'Vrijeme razgovora je isteklo pa prestajem slušati.',
  stopped: 'Zaustavljeno.',
  autopilotOff: 'Autopilot je isključen. Svaki zahtjev za dopuštenje čeka vas.',
  notReady: 'Još nisam spreman.',
  failed: 'Nije uspjelo.',
  announce: 'Upravo ću {action}. Recite nešto ako prvo trebam pitati.',
  mayI: 'Smijem li {action}?',
  mayICode: 'Smijem li {action}? Da dopustite, recite „da” i {code}.',
  onScreen: 'Odgovorite na zaslonu.',
  question: '{question} Mogućnosti su: {options}.',
  chooseOption: 'Odaberite jednu od mogućnosti: {options}.',
  writeFile: 'zapisati datoteku {path}',
  deleteFile: 'izbrisati datoteku {path}',
  skill: 'pročitati vještinu {name} poslužitelja {server}',
  setting: 'promijeniti postavku {label} s {from} na {to}',
  settingTo: 'promijeniti postavku {label} na {to}',
  action: 'izvršiti {label}',
  address: 'na adresi {url}',
  tool: 'upotrijebiti alat {tool}',
  serverTool: 'upotrijebiti alat {tool} poslužitelja {server}',
  more: 'i još na zaslonu',
  details: 'pojedinosti su na zaslonu',
  on: 'uključeno',
  off: 'isključeno',
  autopilotOffPhrases: 'pitaj me, isključi autopilot',
  allowPhrases:
    'da, može, dobro, naravno, samo daj, napravi to, pošalji, pošalji to, dopuštam, potvrđujem, ok',
  denyPhrases: 'ne, nemoj, nemoj to napraviti, nemoj poslati, odbij, ne sada',
  quote: '„{text}”',
  please: 'molim, molim te, molim vas',
  stopPhrases:
    'stop, stani, stanite, zaustavi, zaustavite, zaustavi to, prestani, prestanite, otkaži, otkaži to, prekini, prekini to, zaustavi zadatak, otkaži zadatak, stoj, dosta',
  takeBackPhrases:
    'zaboravi to, više nije važno, zaboravi, zaboravite, zaboravi na to, pusti to, ostavi to, ne treba više',
  taskDone: 'Zadatak {title} je završen.',
  taskAnswer: 'Odgovor zadatka: {answer}',
  taskTrouble:
    'Zadatak {title} je završen, ali nije sve u njemu uspjelo. Pojedinosti su u čavrljanju.',
  taskFailed: 'Zadatak {title} nije uspio. Pojedinosti su u čavrljanju.',
  tasksDone: 'Završeno: {titles}.',
  tasksTrouble: 'Završeno, ali nije sve uspjelo: {titles}.',
  tasksFailed: 'Nije uspjelo: {titles}.',
  tasksOnScreen: 'Odgovorite, molim, na zaslonu. Čekaju zadaci: {titles}.',
  actionOfTask: '{action}, za zadatak {title}',
  questionOfTask: 'Zadatak {title} pita: {question}',
  taskMessage: 'Pozadinski zadatak {title}: {how}.',
  howDone: 'završen',
  howTrouble: 'završen, ali nije sve u njemu uspjelo',
  howUnfinished: 'nije obavljen ili nije u cijelosti',
  howFailed: 'nije uspio',
  howStopped: 'zaustavljen',
  howStoppedTrouble: 'zaustavljen; nije sve uspjelo ili to nije poznato',
  ownWords: 'Vlastite riječi zadatka:',
  ownWordsTrouble: 'Vlastite riječi zadatka, koje to možda ne spominju:',
  onIt: 'Krećem s tim: {titles}.',
  stillThinking: 'Još razmišljam.',
  gaveUpKept:
    'To je trajalo predugo. Vaš je zahtjev sačuvan: recite „nastavi” za novi pokušaj ili {back}.',
  gaveUp: 'To je trajalo predugo. Ako ste tražili još nešto, recite to ponovno.',
  startedOnly:
    'Rad je započeo: {titles}. Zatim je nešto pošlo po zlu s mojim odgovorom. Ako ste tražili još nešto, recite to ponovno.',
  tasksGoOn:
    'U pozadini se nastavlja rad: {titles}. Promjena koja treba vaše dopuštenje čeka ga na zaslonu.',
  budgetUsedUp:
    'Proračun tokena za pozadinske zadatke je potrošen pa su završili ranije. Nastaviti s novim?',
  budgetMore: 'Da',
  budgetEnough: 'Ne',
}

export const words = voiceWordsFromCatalog(catalog)
