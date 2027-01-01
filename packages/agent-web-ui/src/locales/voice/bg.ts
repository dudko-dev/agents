import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Български (`bg`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'Отдавна е тихо, затова спирам да слушам.',
  maxDuration: 'Времето за разговор изтече, затова спирам да слушам.',
  stopped: 'Спряно.',
  autopilotOff: 'Автопилотът е изключен. Всяка заявка за разрешение ви чака.',
  notReady: 'Още не съм готов.',
  failed: 'Не се получи.',
  announce: 'Сега смятам {action}. Кажете нещо, ако първо да попитам.',
  mayI: 'Може ли {action}?',
  mayICode: 'Може ли {action}? За да разрешите, кажете „да“ и {code}.',
  onScreen: 'Моля, отговорете на екрана.',
  question: '{question} Възможностите са: {options}.',
  chooseOption: 'Моля, изберете едно от: {options}.',
  writeFile: 'да запиша файла {path}',
  deleteFile: 'да изтрия файла {path}',
  skill: 'да прочета умението {name} на сървъра {server}',
  setting: 'да променя настройката {label} от {from} на {to}',
  settingTo: 'да променя настройката {label} на {to}',
  action: 'да изпълня {label}',
  address: 'на адрес {url}',
  tool: 'да използвам инструмента {tool}',
  serverTool: 'да използвам инструмента {tool} на {server}',
  more: 'и още на екрана',
  details: 'подробностите са на екрана',
  on: 'включено',
  off: 'изключено',
  autopilotOffPhrases: 'питай ме, изключи автопилота, автопилот изключен',
  allowPhrases:
    'да, добре, разбира се, давай, направи го, изпрати, изпрати го, пращай, разрешавам, потвърждавам, може',
  denyPhrases: 'не, недей, не го прави, не изпращай, откажи, отхвърли, не сега',
  quote: '„{text}“',
  please: 'моля, моля те, моля ви',
  stopPhrases:
    'стоп, спри, спрете, спри се, спри това, прекрати, прекратете, отказ, откажи, откажи го, откажете, спри задачата, откажи задачата, стига, стига вече',
  takeBackPhrases:
    'забрави, вече няма значение, забравете, забрави за това, забрави го, остави го, остави това, вече не е нужно',
  taskDone: 'Задачата {title} е завършена.',
  taskAnswer: 'Ето отговора ѝ: {answer}',
  taskTrouble:
    'Задачата {title} е завършена, но не всичко в нея е успяло. Подробностите са в чата.',
  taskFailed: 'Задачата {title} е неуспешна. Подробностите са в чата.',
  tasksDone: 'Завършено: {titles}.',
  tasksTrouble: 'Завършено, но не всичко е успяло: {titles}.',
  tasksFailed: 'Неуспешно: {titles}.',
  tasksOnScreen: 'Моля, отговорете на екрана. Чакат задачи: {titles}.',
  actionOfTask: '{action}, за задачата {title}',
  questionOfTask: 'Задачата {title} пита: {question}',
  taskMessage: 'Фонова задача {title}: {how}.',
  howDone: 'завършена',
  howTrouble: 'завършена, но не всичко в нея е успяло',
  howUnfinished: 'не е изпълнена или не изцяло',
  howFailed: 'неуспешна',
  howStopped: 'спряна',
  howStoppedTrouble: 'спряна; не всичко е успяло или това не е известно',
  ownWords: 'Собствените думи на задачата:',
  ownWordsTrouble: 'Собствените думи на задачата, в които това може да липсва:',
  onIt: 'Заемам се с това: {titles}.',
  stillThinking: 'Още мисля.',
  gaveUpKept:
    'Това отне твърде много време. Молбата ви е запазена: кажете „продължи“, за да опитам отново, или {back}.',
  gaveUp: 'Това отне твърде много време. Ако сте искали още нещо, кажете го отново.',
  startedOnly:
    'Работата е започната: {titles}. След това нещо се обърка с отговора ми. Ако сте искали още нещо, кажете го отново.',
  tasksGoOn:
    'Във фонов режим продължава работата: {titles}. Промяна, която изисква разрешението ви, го чака на екрана.',
  budgetUsedUp:
    'Бюджетът от токени за фоновите задачи свърши и те приключиха по-рано. Да продължа ли с нов?',
  budgetMore: 'Да',
  budgetEnough: 'Не',
}

export const words = voiceWordsFromCatalog(catalog)
