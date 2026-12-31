import { voiceWordsFromCatalog } from './build.js'
import type { VoiceWordsCatalog } from './build.js'

/** What a voice conversation says and listens for in Українська (`uk`). */
export const catalog: VoiceWordsCatalog = {
  silence: 'Давно тихо, тож я припиняю слухати.',
  maxDuration: 'Час розмови вийшов, тож я припиняю слухати.',
  stopped: 'Зупинено.',
  autopilotOff: 'Автопілот вимкнено. Кожен запит дозволу чекає на вас.',
  notReady: 'Я ще не готовий.',
  failed: 'Не вийшло.',
  announce: 'Зараз я збираюся {action}. Скажіть щось, якщо спочатку запитати.',
  mayI: 'Чи можна мені {action}?',
  mayICode: 'Чи можна мені {action}? Щоб дозволити, скажіть «так» і {code}.',
  onScreen: 'Будь ласка, відповідайте на екрані.',
  question: '{question} Варіанти: {options}.',
  chooseOption: 'Виберіть, будь ласка, одне з: {options}.',
  writeFile: 'записати файл {path}',
  deleteFile: 'видалити файл {path}',
  skill: 'прочитати навичку {name} сервера {server}',
  setting: 'змінити налаштування {label} з {from} на {to}',
  settingTo: 'змінити налаштування {label} на {to}',
  action: 'виконати дію {label}',
  address: 'за адресою {url}',
  tool: 'викликати інструмент {tool}',
  serverTool: 'викликати інструмент {tool} сервера {server}',
  more: 'і ще на екрані',
  details: 'подробиці на екрані',
  on: 'увімкнено',
  off: 'вимкнено',
  autopilotOffPhrases: 'питай мене, вимкни автопілот, автопілот вимкнути',
  allowPhrases:
    'так, ага, добре, звичайно, давай, роби, зроби, надсилай, надішли, відправляй, відправ, дозволяю, підтверджую, можна',
  denyPhrases: 'ні, не треба, не роби, не надсилай, відхили, відхилити, заборони, не зараз',
  quote: '«{text}»',
  please: 'будь ласка, прошу',
  stopPhrases:
    'стоп, зупинись, зупиніться, зупини, зупиніть, зупини це, припини, припиніть, скасуй, скасуйте, скасуй це, відміна, зупини завдання, скасуй завдання, стій, стійте, досить, годі, перестань',
  takeBackPhrases:
    'забудь, вже неважливо, забудьте, забудь про це, забудьте про це, вже не треба, вже не потрібно, облиш це, залиш це',
  taskDone: 'Завдання {title} завершено.',
  taskAnswer: 'Ось його відповідь: {answer}',
  taskTrouble: 'Завдання {title} завершено, але в ньому вдалося не все. Подробиці в чаті.',
  taskFailed: 'Завдання {title} не вдалося. Подробиці в чаті.',
  tasksDone: 'Завершено: {titles}.',
  tasksTrouble: 'Завершено, але вдалося не все: {titles}.',
  tasksFailed: 'Не вдалося: {titles}.',
  tasksOnScreen: 'Будь ласка, дайте відповідь на екрані. Чекають завдання: {titles}.',
  actionOfTask: '{action}, для завдання {title}',
  questionOfTask: 'Завдання {title} запитує: {question}',
  taskMessage: 'Фонове завдання {title}: {how}.',
  howDone: 'завершено',
  howTrouble: 'завершено, але в ньому вдалося не все',
  howUnfinished: 'не виконано або виконано не повністю',
  howFailed: 'не вдалося',
  howStopped: 'зупинено',
  howStoppedTrouble: 'зупинено; вдалося не все, або це невідомо',
  ownWords: 'Власні слова завдання:',
  ownWordsTrouble: 'Власні слова завдання, у яких про це може не йтися:',
  onIt: 'Беруся за це: {titles}.',
  stillThinking: 'Я ще думаю.',
  gaveUpKept:
    'Це забрало забагато часу. Ваше прохання збережено: скажіть «продовжуй», щоб спробувати ще раз, або {back}.',
  gaveUp: 'Це забрало забагато часу. Якщо ви просили ще про щось, повторіть, будь ласка.',
  startedOnly:
    'Роботу розпочато: {titles}. Потім із моєю відповіддю щось пішло не так. Якщо ви просили ще про щось, повторіть, будь ласка.',
  tasksGoOn:
    'У фоні триває робота: {titles}. Зміна, яка потребує вашого дозволу, чекає на нього на екрані.',
  budgetUsedUp:
    'Бюджет токенів фонових завдань закінчився, тому вони завершилися раніше. Продовжити з новим?',
  budgetMore: 'Так',
  budgetEnough: 'Ні',
}

export const words = voiceWordsFromCatalog(catalog)
