import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Русский (`ru`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'Давно тихо, поэтому я перестаю слушать.',
  maxDuration: 'Время разговора вышло, поэтому я перестаю слушать.',
  stopped: 'Остановлено.',
  autopilotOff: 'Автопилот выключен. Каждый запрос разрешения ждёт вас.',
  notReady: 'Я ещё не готов.',
  failed: 'Не получилось.',
  announce: 'Сейчас я собираюсь {action}. Скажите что-нибудь, если сначала спросить.',
  mayI: 'Можно мне {action}?',
  mayICode: 'Можно мне {action}? Чтобы разрешить, скажите «да» и {code}.',
  onScreen: 'Пожалуйста, ответьте на экране.',
  question: '{question} Варианты: {options}.',
  chooseOption: 'Выберите, пожалуйста, одно из: {options}.',
  writeFile: 'записать файл {path}',
  deleteFile: 'удалить файл {path}',
  skill: 'прочитать навык {name} сервера {server}',
  setting: 'изменить настройку {label} с {from} на {to}',
  settingTo: 'изменить настройку {label} на {to}',
  action: 'выполнить действие {label}',
  address: 'по адресу {url}',
  tool: 'вызвать инструмент {tool}',
  serverTool: 'вызвать инструмент {tool} сервера {server}',
  more: 'и ещё на экране',
  on: 'включено',
  off: 'выключено',
  autopilotOffPhrases: 'спрашивай меня, автопилот выключить, выключи автопилот, отключи автопилот',
  quote: '«{text}»',
  please: 'пожалуйста',
  stopPhrases:
    'стоп, остановись, остановитесь, останови, остановите, останови это, прекрати, прекратите, отмена, отмени, отмените, отмени это, останови задачу, отмени задачу, стой, стойте, хватит, хватит уже, перестань, перестаньте',
  takeBackPhrases:
    'забудь, уже неважно, забудьте, забудь об этом, забудьте об этом, уже не надо, уже не нужно, оставь это, оставьте это, проехали',
  taskDone: 'Задача {title} завершена.',
  taskAnswer: 'Вот её ответ: {answer}',
  taskTrouble: 'Задача {title} завершена, но в ней получилось не всё. Подробности в чате.',
  taskFailed: 'Задача {title} не удалась. Подробности в чате.',
  tasksDone: 'Завершено: {titles}.',
  tasksTrouble: 'Завершено, но получилось не всё: {titles}.',
  tasksFailed: 'Не удалось: {titles}.',
  tasksOnScreen: 'Пожалуйста, ответьте на экране. Ждут задачи: {titles}.',
  actionOfTask: '{action}, для задачи {title}',
  questionOfTask: 'Задача {title} спрашивает: {question}',
  taskMessage: 'Фоновая задача {title}: {how}.',
  howDone: 'завершена',
  howTrouble: 'завершена, но в ней получилось не всё',
  howFailed: 'не удалась',
  howStopped: 'остановлена',
  howStoppedTrouble: 'остановлена; получилось не всё, или это неизвестно',
  ownWords: 'Собственные слова задачи:',
  ownWordsTrouble: 'Собственные слова задачи, в которых об этом может не говориться:',
  onIt: 'Берусь за это: {titles}.',
  stillThinking: 'Я ещё думаю.',
  gaveUpKept:
    'Это заняло слишком много времени. Ваша просьба сохранена: скажите «продолжай», чтобы попробовать ещё раз, или {back}.',
  gaveUp: 'Это заняло слишком много времени. Если вы просили о чём-то ещё, повторите, пожалуйста.',
  startedOnly:
    'Работа начата: {titles}. Потом с моим ответом что-то пошло не так. Если вы просили о чём-то ещё, повторите, пожалуйста.',
  tasksGoOn:
    'В фоне продолжается работа: {titles}. Изменение, которому нужно ваше разрешение, ждёт его на экране.',
  budgetUsedUp:
    'Бюджет токенов фоновых задач закончился, поэтому они завершились раньше. Продолжить с новым?',
  budgetMore: 'Да',
  budgetEnough: 'Нет',
}

export const words = voiceWordsFromCatalog(catalog)
