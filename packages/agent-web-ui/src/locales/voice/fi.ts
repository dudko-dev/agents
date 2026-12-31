import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Suomi (`fi`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'On ollut hetken hiljaista, joten lopetan kuuntelun.',
  maxDuration: 'Aikaraja tuli täyteen, joten lopetan kuuntelun.',
  stopped: 'Pysäytetty.',
  autopilotOff: 'Autopilotti on pois päältä. Jokainen lupapyyntö odottaa sinua.',
  notReady: 'En ole vielä valmis.',
  failed: 'Se ei onnistunut.',
  announce: 'Aion {action}. Sano jotain, jos kysyn ensin.',
  mayI: 'Saanko {action}?',
  mayICode: 'Saanko {action}? Salli sanomalla ”kyllä” ja {code}.',
  onScreen: 'Vastaa näytöllä.',
  question: '{question} Vaihtoehdot ovat: {options}.',
  chooseOption: 'Valitse jokin näistä: {options}.',
  writeFile: 'kirjoittaa tiedoston {path}',
  deleteFile: 'poistaa tiedoston {path}',
  skill: 'lukea palvelimen {server} taidon {name}',
  setting: 'muuttaa asetuksen {label} arvosta {from} arvoon {to}',
  settingTo: 'muuttaa asetuksen {label} arvoon {to}',
  action: 'tehdä toiminnon {label}',
  address: 'osoitteessa {url}',
  tool: 'käyttää työkalua {tool}',
  serverTool: 'käyttää palvelimen {server} työkalua {tool}',
  more: 'ja lisää näytöllä',
  details: 'tiedot näytöllä',
  on: 'päällä',
  off: 'pois',
  autopilotOffPhrases: 'kysy minulta, autopilotti pois',
  allowPhrases:
    'kyllä, joo, selvä, toki, anna mennä, tee se, lähetä, lähetä se, sallin, vahvistan, ok',
  denyPhrases: 'ei, älä, älä tee sitä, älä lähetä, hylkää, ei nyt',
  quote: '”{text}”',
  please: 'kiitos, ole hyvä',
  stopPhrases:
    'seis, pysäytä, pysäytä se, lopeta, lopeta se, lopeta nyt, peruuta, peruuta se, peru se, keskeytä, keskeytä se, pysäytä tehtävä, peruuta tehtävä, lopeta jo',
  takeBackPhrases:
    'unohda se, unohda koko juttu, ei sittenkään, anna olla, jätä se, ei tarvitse enää',
  taskDone: 'Tehtävä {title} on valmis.',
  taskAnswer: 'Sen vastaus: {answer}',
  taskTrouble:
    'Tehtävä {title} on päättynyt, mutta kaikki siinä ei onnistunut. Tiedot ovat keskustelussa.',
  taskFailed: 'Tehtävä {title} epäonnistui. Tiedot ovat keskustelussa.',
  tasksDone: 'Valmiit: {titles}.',
  tasksTrouble: 'Päättyneet, mutta kaikki ei onnistunut: {titles}.',
  tasksFailed: 'Epäonnistuneet: {titles}.',
  tasksOnScreen: 'Vastaa näytöllä. Odottavat tehtävät: {titles}.',
  actionOfTask: '{action}, tehtävää {title} varten',
  questionOfTask: 'Tehtävä {title} kysyy: {question}',
  taskMessage: 'Taustatehtävä {title}: {how}.',
  howDone: 'valmis',
  howTrouble: 'päättynyt, mutta kaikki siinä ei onnistunut',
  howUnfinished: 'ei tehty tai vain osittain',
  howFailed: 'epäonnistui',
  howStopped: 'pysäytetty',
  howStoppedTrouble: 'pysäytetty; kaikki ei onnistunut tai sitä ei tiedetä',
  ownWords: 'Tehtävän omat sanat:',
  ownWordsTrouble: 'Tehtävän omat sanat, joista tämä voi puuttua:',
  onIt: 'Ryhdyn siihen: {titles}.',
  stillThinking: 'Mietin vielä.',
  gaveUpKept:
    'Siinä kesti liian kauan. Pyyntösi on tallessa: sano ”jatka”, niin yritän uudelleen, tai {back}.',
  gaveUp: 'Siinä kesti liian kauan. Jos pyysit muutakin, sano se uudelleen.',
  startedOnly:
    'Työ on alkanut: {titles}. Sitten vastauksessani meni jokin pieleen. Jos pyysit muutakin, sano se uudelleen.',
  tasksGoOn: 'Työ jatkuu taustalla: {titles}. Lupaasi tarvitseva muutos odottaa sitä näytöllä.',
  budgetUsedUp:
    'Taustatehtävien tokenibudjetti on käytetty, joten ne päättyivät ennen aikojaan. Jatketaanko uudella?',
  budgetMore: 'Kyllä',
  budgetEnough: 'Ei',
}

export const words = voiceWordsFromCatalog(catalog)
