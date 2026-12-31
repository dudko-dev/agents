import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Deutsch (`de`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'Es ist schon eine Weile still, deshalb höre ich nicht weiter zu.',
  maxDuration: 'Die Gesprächszeit ist um, deshalb höre ich nicht weiter zu.',
  stopped: 'Gestoppt.',
  autopilotOff: 'Der Autopilot ist aus. Jede Bitte um Erlaubnis wartet auf Sie.',
  notReady: 'Ich bin noch nicht bereit.',
  failed: 'Das hat nicht geklappt.',
  announce: 'Ich will jetzt {action}. Sagen Sie etwas, wenn ich erst fragen soll.',
  mayI: 'Darf ich {action}?',
  mayICode: 'Darf ich {action}? Zum Erlauben sagen Sie „ja“ und {code}.',
  onScreen: 'Bitte antworten Sie auf dem Bildschirm.',
  question: '{question} Zur Wahl stehen: {options}.',
  chooseOption: 'Bitte wählen Sie: {options}.',
  writeFile: 'die Datei {path} schreiben',
  deleteFile: 'die Datei {path} löschen',
  skill: 'den Skill {name} des Servers {server} lesen',
  setting: 'die Einstellung {label} von {from} auf {to} ändern',
  settingTo: 'die Einstellung {label} auf {to} ändern',
  action: '{label} ausführen',
  address: 'unter {url}',
  tool: 'das Werkzeug {tool} benutzen',
  serverTool: 'das Werkzeug {tool} von {server} benutzen',
  more: 'und mehr, auf dem Bildschirm',
  details: 'Details auf dem Bildschirm',
  on: 'ein',
  off: 'aus',
  autopilotOffPhrases: 'frag mich, autopilot aus, autopilot ausschalten',
  allowPhrases:
    'ja, okay, ok, klar, natürlich, gerne, los, mach, mach das, mach es, sende, sende es, schick, schick es, schick ab, abschicken, senden, erlaubt, ich erlaube es, bestätigt, einverstanden',
  denyPhrases: 'nein, nee, mach das nicht, nicht senden, ablehnen, verweigern, jetzt nicht',
  quote: '„{text}“',
  please: 'bitte',
  stopPhrases:
    'stopp, stop, halt, anhalten, hör auf, hören Sie auf, abbrechen, brich ab, brich das ab, brechen Sie ab, stopp das, stoppe die Aufgabe, brich die Aufgabe ab, aufhören, hör auf damit, stopp jetzt, Schluss, Schluss jetzt',
  takeBackPhrases:
    'vergiss es, vergiss das, vergessen Sie es, vergessen Sie das, lass es, lass das, lassen Sie es, lass gut sein, nicht mehr nötig',
  taskDone: 'Die Aufgabe {title} ist fertig.',
  taskAnswer: 'Ihre Antwort: {answer}',
  taskTrouble:
    'Die Aufgabe {title} ist beendet, aber nicht alles darin hat geklappt. Die Einzelheiten stehen im Chat.',
  taskFailed: 'Die Aufgabe {title} ist fehlgeschlagen. Die Einzelheiten stehen im Chat.',
  tasksDone: 'Fertig: {titles}.',
  tasksTrouble: 'Beendet, aber nicht alles hat geklappt: {titles}.',
  tasksFailed: 'Fehlgeschlagen: {titles}.',
  tasksOnScreen: 'Bitte antworten Sie auf dem Bildschirm, für: {titles}.',
  actionOfTask: '{action}, für die Aufgabe {title}',
  questionOfTask: 'Die Aufgabe {title} fragt: {question}',
  taskMessage: 'Hintergrundaufgabe {title}: {how}.',
  howDone: 'fertig',
  howTrouble: 'beendet, aber nicht alles darin hat geklappt',
  howUnfinished: 'nicht oder nicht vollständig erledigt',
  howFailed: 'fehlgeschlagen',
  howStopped: 'gestoppt',
  howStoppedTrouble: 'gestoppt; nicht alles hat geklappt, oder es ist nicht bekannt',
  ownWords: 'Die eigenen Worte der Aufgabe:',
  ownWordsTrouble: 'Die eigenen Worte der Aufgabe, in denen das fehlen kann:',
  onIt: 'Ich kümmere mich darum: {titles}.',
  stillThinking: 'Ich denke noch nach.',
  gaveUpKept:
    'Das hat zu lange gedauert. Ihre Bitte habe ich behalten: Sagen Sie „weiter“ für einen neuen Versuch, oder {back}.',
  gaveUp: 'Das hat zu lange gedauert. Wenn Sie noch etwas wollten, sagen Sie es bitte noch einmal.',
  startedOnly:
    'Ich habe angefangen: {titles}. Dann ging bei meiner Antwort etwas schief. Wenn Sie noch etwas wollten, sagen Sie es bitte noch einmal.',
  tasksGoOn:
    'Im Hintergrund geht die Arbeit weiter: {titles}. Eine Änderung, die Ihre Erlaubnis braucht, wartet auf dem Bildschirm darauf.',
  budgetUsedUp:
    'Das Token-Budget der Hintergrundaufgaben ist aufgebraucht, deshalb endeten sie vorzeitig. Mit einem neuen weitermachen?',
  budgetMore: 'Ja',
  budgetEnough: 'Nein',
}

export const words = voiceWordsFromCatalog(catalog)
