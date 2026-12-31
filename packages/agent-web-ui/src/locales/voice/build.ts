import { describeVoiceCall, type VoiceChatWords } from '../../voice/chat-words.js'
import type { catalog as english } from './en.js'

/**
 * What a voice conversation says and listens for, in one language: English's keys (`en.ts`),
 * strings with `{placeholders}`. The keys that end in `Phrases`, and `please`, are lists with
 * commas. `{title}` and `{titles}` come in the language's quotes (`quote`).
 */
export type VoiceWordsCatalog = Record<keyof typeof english, string>

const listOf = (text: string): string[] =>
  text
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)

/** The words for `createVoiceChat`'s `words` from a catalog: this package's, or a host's own. */
export const voiceWordsFromCatalog = (catalog: VoiceWordsCatalog): VoiceChatWords => {
  // Filled in one pass: a value with braces in it is no placeholder.
  const say = (key: keyof VoiceWordsCatalog, values: Record<string, string> = {}): string =>
    catalog[key].replace(/\{(\w+)\}/g, (whole, name: string) =>
      Object.hasOwn(values, name) ? values[name] : whole,
    )
  const quoted = (text: string) => say('quote', { text })
  const all = (titles: readonly string[]) => ({ titles: titles.map(quoted).join(', ') })
  const please = listOf(catalog.please)
  /** The phrases, in the order of the catalog, then `always`, then each with a "please". */
  const phrases = (key: keyof VoiceWordsCatalog, ...always: string[]): string[] => {
    const plain = [...new Set([...listOf(catalog[key]), ...always])]
    return [...plain, ...plain.flatMap((p) => please.flatMap((w) => [`${p} ${w}`, `${w} ${p}`]))]
  }
  const takeBackPhrases = phrases('takeBackPhrases')

  return {
    silence: say('silence'),
    maxDuration: say('maxDuration'),
    stopped: say('stopped'),
    autopilotOff: say('autopilotOff'),
    notReady: say('notReady'),
    failed: say('failed'),
    announce: (action) => say('announce', { action }),
    mayI: (action, code) => (code ? say('mayICode', { action, code }) : say('mayI', { action })),
    onScreen: say('onScreen'),
    question: (question, options) =>
      options.length ? say('question', { question, options: options.join(', ') }) : question,
    chooseOption: (options) => say('chooseOption', { options: options.join(', ') }),
    describe: describeVoiceCall({
      skill: (name, server) => say('skill', { name, server }),
      setting: (label, from, to) =>
        from === undefined || to === undefined
          ? say('settingTo', { label, to: to ?? from ?? '' })
          : say('setting', { label, from, to }),
      action: (label) => say('action', { label }),
      address: (url) => say('address', { url }),
      tool: (tool, server) =>
        server === undefined ? say('tool', { tool }) : say('serverTool', { tool, server }),
      more: say('more'),
      details: say('details'),
      on: say('on'),
      off: say('off'),
      tools: {
        fs_write: ({ path }) => (path ? say('writeFile', { path }) : undefined),
        fs_delete: ({ path }) => (path ? say('deleteFile', { path }) : undefined),
      },
    }),
    // The app's own words, for when no model can tell it: the state, and not the answer (that is
    // on the screen).
    tasksOver: (tasks) => {
      const sentence = ({ title, state, trouble }: (typeof tasks)[number]) =>
        say('taskMessage', {
          title: quoted(title),
          how: say(
            state === 'unfinished' ? 'howUnfinished' : trouble ? 'howStoppedTrouble' : 'howStopped',
          ),
        })
      if (tasks.length === 1) {
        const [{ state, trouble }] = tasks
        const title = quoted(tasks[0].title)
        if (state === 'failed') return say('taskFailed', { title })
        if (state !== 'done') return sentence(tasks[0])
        return say(trouble ? 'taskTrouble' : 'taskDone', { title })
      }
      const of = (key: 'tasksDone' | 'tasksTrouble' | 'tasksFailed', some: typeof tasks) =>
        some.length ? [say(key, all(some.map((t) => t.title)))] : []
      const done = tasks.filter((t) => t.state === 'done')
      return [
        ...of(
          'tasksDone',
          done.filter((t) => !t.trouble),
        ),
        ...of(
          'tasksTrouble',
          done.filter((t) => t.trouble),
        ),
        ...tasks.filter((t) => t.state === 'unfinished').map(sentence),
        ...of(
          'tasksFailed',
          tasks.filter((t) => t.state === 'failed'),
        ),
        ...tasks.filter((t) => t.state === 'stopped').map(sentence),
      ].join(' ')
    },
    tasksOnScreen: (titles) => say('tasksOnScreen', all(titles)),
    actionOfTask: (action, title) => say('actionOfTask', { action, title: quoted(title) }),
    questionOfTask: (question, title) => say('questionOfTask', { question, title: quoted(title) }),
    taskMessage: ({ title, state, text, trouble }) => {
      const how =
        state === 'done'
          ? say(trouble ? 'howTrouble' : 'howDone')
          : state === 'unfinished'
            ? say('howUnfinished')
            : state === 'failed'
              ? say('howFailed')
              : say(trouble ? 'howStoppedTrouble' : 'howStopped')
      const own = state === 'failed' ? '' : `${say(trouble ? 'ownWordsTrouble' : 'ownWords')}\n\n`
      return `${say('taskMessage', { title: quoted(title), how })}${text ? `\n\n${own}${text}` : ''}`
    },
    onIt: (asked) => say('onIt', all(asked)),
    stillThinking: say('stillThinking'),
    gaveUp: (kept) =>
      kept ? say('gaveUpKept', { back: quoted(takeBackPhrases[0]) }) : say('gaveUp'),
    startedOnly: (titles) => say('startedOnly', all(titles)),
    tasksGoOn: (titles) => say('tasksGoOn', all(titles)),
    budgetUsedUp: say('budgetUsedUp'),
    budgetMore: say('budgetMore'),
    budgetEnough: say('budgetEnough'),
    // English too: the words most people say to a machine in any language.
    stopPhrases: phrases('stopPhrases', 'stop'),
    takeBackPhrases,
    autopilotOffPhrases: phrases('autopilotOffPhrases', 'autopilot off'),
    allowPhrases: phrases('allowPhrases'),
    denyPhrases: phrases('denyPhrases'),
  }
}
