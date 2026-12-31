import { voiceWordsFromCatalog } from './build.js'

/** What a voice conversation says and listens for in English (`en`). */
export const catalog = {
  silence: 'It has been quiet for a while, so I will stop listening.',
  maxDuration: 'We have reached the time limit, so I will stop listening.',
  stopped: 'Stopped.',
  autopilotOff: 'Autopilot is off. Every request for approval waits for you.',
  notReady: 'I am not ready yet.',
  failed: 'That did not work.',
  announce: 'I am about to {action}. Speak now if I should ask first.',
  mayI: 'May I {action}?',
  mayICode: 'May I {action}? To allow it, say yes and {code}.',
  onScreen: 'Please answer on the screen.',
  question: '{question} The options are: {options}.',
  chooseOption: 'Please choose one of: {options}.',
  writeFile: 'write the file {path}',
  deleteFile: 'delete the file {path}',
  skill: 'read the skill {name} of the server {server}',
  setting: 'change the setting {label} from {from} to {to}',
  settingTo: 'change the setting {label} to {to}',
  action: 'do {label}',
  address: 'at {url}',
  tool: 'use the tool {tool}',
  serverTool: 'use the tool {tool} of {server}',
  more: 'and more, on the screen',
  details: 'details on the screen',
  on: 'on',
  off: 'off',
  autopilotOffPhrases:
    'ask me, ask me first, autopilot off, turn off autopilot, turn autopilot off, switch off autopilot, switch autopilot off, disable autopilot, stop autopilot',
  allowPhrases:
    'yes, yeah, yep, sure, ok, okay, of course, go ahead, go on, do it, send it, send, send that, allow, allow it, confirm, approved, fine',
  denyPhrases: 'no, nope, no thanks, don’t, do not, don’t do it, decline, deny, reject, not now',
  quote: '"{text}"',
  please: 'please',
  stopPhrases:
    'stop, stop it, stop that, stop the task, stop now, cancel, cancel it, cancel that, cancel the task, stop right there',
  takeBackPhrases:
    'never mind, nevermind, forget it, forget that, forget about it, drop it, leave it, scratch that',
  taskDone: 'The task {title} is finished.',
  taskAnswer: 'It answers: {answer}',
  taskTrouble:
    'The task {title} has finished, but not everything in it worked. The details are in the chat.',
  taskFailed: 'The task {title} failed. The details are in the chat.',
  tasksDone: 'Finished: {titles}.',
  tasksTrouble: 'Finished, but not everything worked: {titles}.',
  tasksFailed: 'Failed: {titles}.',
  tasksOnScreen: 'Please answer on the screen, for: {titles}.',
  actionOfTask: '{action}, for the task {title}',
  questionOfTask: 'The task {title} asks: {question}',
  taskMessage: 'Background task {title}: {how}.',
  howDone: 'finished',
  howTrouble: 'finished, but not everything in it worked',
  howUnfinished: 'not done, or not all of it',
  howFailed: 'failed',
  howStopped: 'stopped',
  howStoppedTrouble: 'stopped, and not everything in it worked or is known',
  ownWords: "The task's own words:",
  ownWordsTrouble: "The task's own words, which may leave that out:",
  onIt: "I'm on it: {titles}.",
  stillThinking: 'I am still thinking.',
  gaveUpKept:
    'That took me too long. I have kept what you asked for: say "go on" to try again, or {back}.',
  gaveUp: 'That took me too long. If you asked for more, say it again.',
  startedOnly:
    'I have started: {titles}. Then something went wrong with my answer; if you asked for more, say it again.',
  tasksGoOn:
    'Still working in the background: {titles}. A change that needs your approval waits for it on the screen.',
  budgetUsedUp:
    'The token budget for the background tasks of this conversation is used up, so they ended early. Do you want to go on with a new one?',
  budgetMore: 'Yes',
  budgetEnough: 'No',
}

export const words = voiceWordsFromCatalog(catalog)
