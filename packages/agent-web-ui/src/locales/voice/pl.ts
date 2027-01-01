import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Polski (`pl`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'Od dłuższej chwili jest cicho, więc przestaję słuchać.',
  maxDuration: 'Czas rozmowy minął, więc przestaję słuchać.',
  stopped: 'Zatrzymano.',
  autopilotOff: 'Autopilot jest wyłączony. Każda prośba o zgodę czeka na Ciebie.',
  notReady: 'Jeszcze nie jestem gotowy.',
  failed: 'Nie udało się.',
  announce: 'Zaraz zamierzam {action}. Odezwij się, jeśli najpierw zapytać.',
  mayI: 'Czy mogę {action}?',
  mayICode: 'Czy mogę {action}? Aby zezwolić, powiedz „tak” i {code}.',
  onScreen: 'Odpowiedz na ekranie.',
  question: '{question} Możliwości: {options}.',
  chooseOption: 'Wybierz jedną z opcji: {options}.',
  writeFile: 'zapisać plik {path}',
  deleteFile: 'usunąć plik {path}',
  skill: 'przeczytać umiejętność {name} serwera {server}',
  setting: 'zmienić ustawienie {label} z {from} na {to}',
  settingTo: 'zmienić ustawienie {label} na {to}',
  action: 'wykonać {label}',
  address: 'pod adresem {url}',
  tool: 'użyć narzędzia {tool}',
  serverTool: 'użyć narzędzia {tool} serwera {server}',
  more: 'i więcej, na ekranie',
  details: 'szczegóły na ekranie',
  on: 'włączone',
  off: 'wyłączone',
  autopilotOffPhrases: 'pytaj mnie, wyłącz autopilota, autopilot wyłącz',
  allowPhrases:
    'tak, dobrze, jasne, oczywiście, zrób to, działaj, wyślij, wyślij to, zezwalam, potwierdzam, ok, dawaj',
  denyPhrases: 'nie, nie rób tego, nie wysyłaj, odrzuć, odmawiam, nie teraz',
  quote: '„{text}”',
  please: 'proszę',
  stopPhrases:
    'stop, zatrzymaj się, zatrzymaj, zatrzymaj to, przestań, przerwij, przerwij to, anuluj, anuluj to, zatrzymaj zadanie, anuluj zadanie, stój, dość, dość tego, przestań już',
  takeBackPhrases: 'zapomnij o tym, już nieważne, zapomnij, zostaw to, daj spokój, już nie trzeba',
  taskDone: 'Zadanie {title} jest zakończone.',
  taskAnswer: 'Oto jego odpowiedź: {answer}',
  taskTrouble:
    'Zadanie {title} jest zakończone, ale nie wszystko się w nim udało. Szczegóły są w czacie.',
  taskFailed: 'Zadanie {title} nie powiodło się. Szczegóły są w czacie.',
  tasksDone: 'Zakończone: {titles}.',
  tasksTrouble: 'Zakończone, ale nie wszystko się udało: {titles}.',
  tasksFailed: 'Nie powiodło się: {titles}.',
  tasksOnScreen: 'Proszę odpowiedzieć na ekranie. Czekają zadania: {titles}.',
  actionOfTask: '{action}, dla zadania {title}',
  questionOfTask: 'Zadanie {title} pyta: {question}',
  taskMessage: 'Zadanie w tle {title}: {how}.',
  howDone: 'zakończone',
  howTrouble: 'zakończone, ale nie wszystko się w nim udało',
  howUnfinished: 'niewykonane lub wykonane częściowo',
  howFailed: 'nie powiodło się',
  howStopped: 'zatrzymane',
  howStoppedTrouble: 'zatrzymane; nie wszystko się udało albo tego nie wiadomo',
  ownWords: 'Własne słowa zadania:',
  ownWordsTrouble: 'Własne słowa zadania, które mogą o tym nie wspominać:',
  onIt: 'Zajmuję się tym: {titles}.',
  stillThinking: 'Jeszcze myślę.',
  gaveUpKept:
    'To trwało zbyt długo. Prośba jest zapamiętana: powiedz „kontynuuj”, aby spróbować ponownie, albo {back}.',
  gaveUp: 'To trwało zbyt długo. Jeśli chodziło o coś jeszcze, powiedz to ponownie.',
  startedOnly:
    'Praca rozpoczęta: {titles}. Potem coś poszło nie tak z moją odpowiedzią. Jeśli chodziło o coś jeszcze, powiedz to ponownie.',
  tasksGoOn: 'W tle trwa praca: {titles}. Zmiana, która wymaga zgody, czeka na nią na ekranie.',
  budgetUsedUp:
    'Budżet tokenów zadań w tle się wyczerpał, więc zakończyły się wcześniej. Kontynuować z nowym?',
  budgetMore: 'Tak',
  budgetEnough: 'Nie',
}

export const words = voiceWordsFromCatalog(catalog)
