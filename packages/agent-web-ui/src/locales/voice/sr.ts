import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Српски (`sr`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'Већ неко време је тихо, па престајем да слушам.',
  maxDuration: 'Време за разговор је истекло, па престајем да слушам.',
  stopped: 'Заустављено.',
  autopilotOff: 'Аутопилот је искључен. Сваки захтев за дозволу чека вас.',
  notReady: 'Још нисам спреман.',
  failed: 'Није успело.',
  announce: 'Сада намеравам да {action}. Реците нешто ако прво да питам.',
  mayI: 'Да ли смем да {action}?',
  mayICode: 'Да ли смем да {action}? Да дозволите, реците „да“ и {code}.',
  onScreen: 'Одговорите на екрану.',
  question: '{question} Могућности су: {options}.',
  chooseOption: 'Изаберите једно од: {options}.',
  writeFile: 'упишем датотеку {path}',
  deleteFile: 'обришем датотеку {path}',
  skill: 'прочитам вештину {name} сервера {server}',
  setting: 'променим подешавање {label} са {from} на {to}',
  settingTo: 'променим подешавање {label} на {to}',
  action: 'извршим {label}',
  address: 'на адреси {url}',
  tool: 'употребим алат {tool}',
  serverTool: 'употребим алат {tool} сервера {server}',
  more: 'и још на екрану',
  details: 'детаљи су на екрану',
  on: 'укључено',
  off: 'искључено',
  autopilotOffPhrases: 'питај ме, искључи аутопилот',
  allowPhrases:
    'да, може, добро, наравно, хајде, уради то, пошаљи, пошаљи то, дозвољавам, потврђујем',
  denyPhrases: 'не, немој, немој то да радиш, немој да шаљеш, одбиј, не сада',
  quote: '„{text}“',
  please: 'молим, молим те, молим вас',
  stopPhrases:
    'стоп, стани, станите, заустави, зауставите, заустави то, престани, престаните, откажи, откажи то, прекини, прекини то, заустави задатак, откажи задатак, стој, доста',
  takeBackPhrases:
    'заборави то, више није важно, заборави, заборавите, заборави на то, пусти то, остави то, не треба више',
  taskDone: 'Задатак {title} је завршен.',
  taskAnswer: 'Одговор задатка: {answer}',
  taskTrouble: 'Задатак {title} је завршен, али није све у њему успело. Појединости су у ћаскању.',
  taskFailed: 'Задатак {title} није успео. Појединости су у ћаскању.',
  tasksDone: 'Завршено: {titles}.',
  tasksTrouble: 'Завршено, али није све успело: {titles}.',
  tasksFailed: 'Није успело: {titles}.',
  tasksOnScreen: 'Одговорите, молим, на екрану. Чекају задаци: {titles}.',
  actionOfTask: '{action}, за задатак {title}',
  questionOfTask: 'Задатак {title} пита: {question}',
  taskMessage: 'Позадински задатак {title}: {how}.',
  howDone: 'завршен',
  howTrouble: 'завршен, али није све у њему успело',
  howUnfinished: 'није обављен или није у целини',
  howFailed: 'није успео',
  howStopped: 'заустављен',
  howStoppedTrouble: 'заустављен; није све успело или то није познато',
  ownWords: 'Сопствене речи задатка:',
  ownWordsTrouble: 'Сопствене речи задатка, које то можда не помињу:',
  onIt: 'Крећем са тим: {titles}.',
  stillThinking: 'Још размишљам.',
  gaveUpKept:
    'То је трајало предуго. Ваш захтев је сачуван: реците „настави“ за нови покушај или {back}.',
  gaveUp: 'То је трајало предуго. Ако сте тражили још нешто, реците то поново.',
  startedOnly:
    'Рад је започет: {titles}. Затим је нешто пошло наопако са мојим одговором. Ако сте тражили још нешто, реците то поново.',
  tasksGoOn:
    'У позадини се наставља рад: {titles}. Промена којој треба ваша дозвола чека је на екрану.',
  budgetUsedUp:
    'Буџет токена за задатке у позадини је потрошен, па су завршили раније. Наставити са новим?',
  budgetMore: 'Да',
  budgetEnough: 'Не',
}

export const words = voiceWordsFromCatalog(catalog)
