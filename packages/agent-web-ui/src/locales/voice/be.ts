import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Беларуская (`be`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'Даўно ціха, таму я перастаю слухаць.',
  maxDuration: 'Час размовы скончыўся, таму я перастаю слухаць.',
  stopped: 'Спынена.',
  autopilotOff: 'Аўтапілот выключаны. Кожны запыт дазволу чакае вас.',
  notReady: 'Я яшчэ не гатовы.',
  failed: 'Не атрымалася.',
  announce: 'Зараз я збіраюся {action}. Скажыце што-небудзь, калі спачатку спытаць.',
  mayI: 'Ці можна мне {action}?',
  mayICode: 'Ці можна мне {action}? Каб дазволіць, скажыце «так» і {code}.',
  onScreen: 'Калі ласка, адкажыце на экране.',
  question: '{question} Варыянты: {options}.',
  chooseOption: 'Выберыце, калі ласка, адно з: {options}.',
  writeFile: 'запісаць файл {path}',
  deleteFile: 'выдаліць файл {path}',
  skill: 'прачытаць навык {name} сервера {server}',
  setting: 'змяніць наладу {label} з {from} на {to}',
  settingTo: 'змяніць наладу {label} на {to}',
  action: 'выканаць дзеянне {label}',
  address: 'па адрасе {url}',
  tool: 'выклікаць інструмент {tool}',
  serverTool: 'выклікаць інструмент {tool} сервера {server}',
  more: 'і яшчэ на экране',
  details: 'падрабязнасці на экране',
  on: 'уключана',
  off: 'выключана',
  autopilotOffPhrases: 'пытайся ў мяне, выключы аўтапілот, адключы аўтапілот',
  allowPhrases:
    'так, ага, добра, вядома, давай, рабі, зрабі, адпраўляй, адпраў, дасылай, дашлі, дазваляю, пацвярджаю, можна',
  denyPhrases: 'не, ні, не трэба, не рабі, не адпраўляй, адмовіць, адхіліць, не зараз',
  quote: '«{text}»',
  please: 'калі ласка',
  stopPhrases:
    'стоп, спыніся, спыніцеся, спыні, спыніце, спыні гэта, перастань, адмена, адмяні, адмяніце, адмяні гэта, спыні задачу, адмяні задачу, стой, хопіць, досыць',
  takeBackPhrases:
    'забудзь, ужо няважна, забудзьце, забудзь пра гэта, забудзьце пра гэта, ужо не трэба, пакінь гэта',
  taskDone: 'Задача {title} завершана.',
  taskAnswer: 'Вось яе адказ: {answer}',
  taskTrouble: 'Задача {title} завершана, але ў ёй атрымалася не ўсё. Падрабязнасці ў чаце.',
  taskFailed: 'Задача {title} не ўдалася. Падрабязнасці ў чаце.',
  tasksDone: 'Завершана: {titles}.',
  tasksTrouble: 'Завершана, але атрымалася не ўсё: {titles}.',
  tasksFailed: 'Не ўдалося: {titles}.',
  tasksOnScreen: 'Калі ласка, адкажыце на экране. Чакаюць задачы: {titles}.',
  actionOfTask: '{action}, для задачы {title}',
  questionOfTask: 'Задача {title} пытаецца: {question}',
  taskMessage: 'Фонавая задача {title}: {how}.',
  howDone: 'завершана',
  howTrouble: 'завершана, але ў ёй атрымалася не ўсё',
  howUnfinished: 'не выканана або выканана не цалкам',
  howFailed: 'не ўдалася',
  howStopped: 'спынена',
  howStoppedTrouble: 'спынена; атрымалася не ўсё, або гэта невядома',
  ownWords: 'Уласныя словы задачы:',
  ownWordsTrouble: 'Уласныя словы задачы, у якіх пра гэта можа не гаварыцца:',
  onIt: 'Бяруся за гэта: {titles}.',
  stillThinking: 'Я яшчэ думаю.',
  gaveUpKept:
    'Гэта заняло занадта шмат часу. Ваша просьба захавана: скажыце «працягвай», каб паспрабаваць яшчэ раз, або {back}.',
  gaveUp: 'Гэта заняло занадта шмат часу. Калі вы прасілі яшчэ пра нешта, паўтарыце, калі ласка.',
  startedOnly:
    'Праца пачата: {titles}. Потым з маім адказам нешта пайшло не так. Калі вы прасілі яшчэ пра нешта, паўтарыце, калі ласка.',
  tasksGoOn:
    'У фоне працягваецца праца: {titles}. Змяненне, якому патрэбны ваш дазвол, чакае яго на экране.',
  budgetUsedUp:
    'Бюджэт токенаў фонавых задач скончыўся, таму яны завяршыліся раней. Працягнуць з новым?',
  budgetMore: 'Так',
  budgetEnough: 'Не',
}

export const words = voiceWordsFromCatalog(catalog)
