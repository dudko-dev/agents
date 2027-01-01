import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Magyar (`hu`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'Egy ideje csend van, ezért abbahagyom a figyelést.',
  maxDuration: 'Elértük az időkorlátot, ezért abbahagyom a figyelést.',
  stopped: 'Leállítva.',
  autopilotOff: 'A robotpilóta ki van kapcsolva. Minden engedélykérés Önre vár.',
  notReady: 'Még nem vagyok kész.',
  failed: 'Ez nem sikerült.',
  announce: 'Következik: {action}. Szóljon, ha előbb kérdezzek.',
  mayI: 'Szabad ez: {action}?',
  mayICode: 'Szabad ez: {action}? Az engedélyezéshez mondja: „igen” és {code}.',
  onScreen: 'Kérem, a képernyőn válaszoljon.',
  question: '{question} A lehetőségek: {options}.',
  chooseOption: 'Válasszon ezek közül: {options}.',
  writeFile: 'a(z) {path} fájl írása',
  deleteFile: 'a(z) {path} fájl törlése',
  skill: 'a(z) {server} kiszolgáló {name} készségének elolvasása',
  setting: 'a(z) {label} beállítás módosítása erről: {from}, erre: {to}',
  settingTo: 'a(z) {label} beállítás módosítása erre: {to}',
  action: '{label} végrehajtása',
  address: 'ezen a címen: {url}',
  tool: 'a(z) {tool} eszköz használata',
  serverTool: 'a(z) {server} {tool} eszközének használata',
  more: 'és még több, a képernyőn',
  details: 'a részletek a képernyőn',
  on: 'be',
  off: 'ki',
  autopilotOffPhrases: 'kérdezz meg, robotpilóta ki, kapcsold ki a robotpilótát',
  allowPhrases:
    'igen, jó, rendben, persze, mehet, csináld, küldd, küldd el, engedélyezem, megerősítem, oké',
  denyPhrases: 'nem, ne tedd, ne küldd el, utasítsd el, elutasítom, most nem',
  quote: '„{text}”',
  please: 'kérlek, légy szíves, kérem',
  stopPhrases:
    'stop, állj, állj le, álljon le, állítsd le, állítsa le, hagyd abba, hagyja abba, szakítsd meg, vesd el, állítsd le a feladatot, mégse, mégsem, állj meg, álljon meg, elég legyen',
  takeBackPhrases: 'felejtsd el, felejtse el, hagyd, hagyd csak, hagyjuk, már nem kell',
  taskDone: 'A feladat elkészült: {title}.',
  taskAnswer: 'A válasza: {answer}',
  taskTrouble:
    'A feladat befejeződött, de nem minden sikerült benne: {title}. A részletek a csevegésben vannak.',
  taskFailed: 'A feladat nem sikerült: {title}. A részletek a csevegésben vannak.',
  tasksDone: 'Elkészült: {titles}.',
  tasksTrouble: 'Befejeződött, de nem minden sikerült: {titles}.',
  tasksFailed: 'Nem sikerült: {titles}.',
  tasksOnScreen: 'Kérem, válaszoljon a képernyőn. Várakozó feladatok: {titles}.',
  actionOfTask: '{action}, ehhez a feladathoz: {title}',
  questionOfTask: 'Ez a feladat kérdez: {title}. {question}',
  taskMessage: 'Háttérfeladat {title}: {how}.',
  howDone: 'befejeződött',
  howTrouble: 'befejeződött, de nem minden sikerült benne',
  howUnfinished: 'nincs elvégezve, vagy csak részben',
  howFailed: 'nem sikerült',
  howStopped: 'leállítva',
  howStoppedTrouble: 'leállítva; nem minden sikerült, vagy ez nem ismert',
  ownWords: 'A feladat saját szavai:',
  ownWordsTrouble: 'A feladat saját szavai, amelyekből ez kimaradhat:',
  onIt: 'Hozzálátok: {titles}.',
  stillThinking: 'Még gondolkodom.',
  gaveUpKept:
    'Ez túl sokáig tartott. A kérését megőriztem: mondja azt, hogy „folytasd”, és újra megpróbálom, vagy azt, hogy {back}.',
  gaveUp: 'Ez túl sokáig tartott. Ha mást is kért, mondja el újra.',
  startedOnly:
    'A munka elkezdődött: {titles}. Aztán valami hiba történt a válaszommal. Ha mást is kért, mondja el újra.',
  tasksGoOn:
    'A háttérben folytatódik a munka: {titles}. Az engedélyre váró módosítás a képernyőn várja a döntését.',
  budgetUsedUp:
    'A háttérfeladatok tokenkerete elfogyott, ezért korábban befejeződtek. Folytassam egy újjal?',
  budgetMore: 'Igen',
  budgetEnough: 'Nem',
}

export const words = voiceWordsFromCatalog(catalog)
