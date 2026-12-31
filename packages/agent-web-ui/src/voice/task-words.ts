/**
 * What a voice conversation says of its background tasks, and what the transcript keeps of them.
 * A task's own answer may say "sent" beside a call that failed: its state and what did not work come
 * first, its answer last and as its own words.
 */

export interface VoiceTaskNews {
  title: string
  /** `unfinished`: it ended, and not all of what was asked was done. */
  state: 'done' | 'failed' | 'stopped' | 'unfinished'
  /** The beginning of its answer, in plain words; '' when it has none, failed, was stopped or had
   * trouble. For a host's own words: the default ones leave the answer on the screen. */
  answer: string
  /** Not everything in it worked, though it finished. */
  trouble: boolean
}

export interface VoiceTaskWords {
  /** One or several tasks are over; never empty. */
  tasksOver: (tasks: readonly VoiceTaskNews[]) => string
  /** These tasks wait for something only the screen can answer. */
  tasksOnScreen: (titles: readonly string[]) => string
  /** The action of a request for approval (`describe`), said with the task that asks. */
  actionOfTask: (action: string, title: string) => string
  /** A task's own question. */
  questionOfTask: (question: string, title: string) => string
  /** The message that a task which is over leaves in the chat; `text`: its answer or its error. */
  taskMessage: (task: {
    title: string
    state: 'done' | 'failed' | 'stopped' | 'unfinished'
    text: string
    trouble: boolean
  }) => string
  /**
   * The answer to a request that only started tasks: said by the app, as a model may say that all
   * is done already. `asked`: what was asked of each, in the person's own words.
   */
  onIt: (asked: readonly string[]) => string
  /** The model takes long to answer: said once, while it goes on. */
  stillThinking: string
  /**
   * The model has taken too long and was stopped. `kept`: what they asked for is tried again when
   * they next speak to the assistant.
   */
  gaveUp: (kept: boolean) => string
  /**
   * These tasks were started, and then the voice's own model failed: nothing else is known. In the
   * person's own words, as in `onIt`.
   */
  startedOnly: (titles: readonly string[]) => string
  /** The message left in the chat when the conversation ends while these tasks go on. */
  tasksGoOn: (titles: readonly string[]) => string
  /** The token budget of the tasks is used up: asked, with the two answers after it. */
  budgetUsedUp: string
  /** Its two answers: a new budget of the same size, or none. */
  budgetMore: string
  budgetEnough: string
}

const quoted = (titles: readonly string[]) => titles.map((t) => `"${t}"`).join(', ')

export const DEFAULT_VOICE_TASK_WORDS: VoiceTaskWords = {
  // The app's own words, for when no model can tell it: the state, and not the answer (that is on
  // the screen).
  tasksOver: (tasks) => {
    const sentence = ({ title, state, trouble }: VoiceTaskNews) =>
      `Background task "${title}": ${
        state === 'unfinished'
          ? 'not done, or not all of it'
          : trouble
            ? 'stopped, and not everything in it worked or is known'
            : 'stopped'
      }.`
    if (tasks.length === 1) {
      const [{ title, state, trouble }] = tasks
      if (state === 'failed') return `The task "${title}" failed. The details are in the chat.`
      if (state !== 'done') return sentence(tasks[0])
      return trouble
        ? `The task "${title}" has finished, but not everything in it worked. The details are in the chat.`
        : `The task "${title}" is finished.`
    }
    const of = (some: typeof tasks, end: string) =>
      some.length ? [`${end}: ${quoted(some.map((t) => t.title))}.`] : []
    const done = tasks.filter((t) => t.state === 'done')
    return [
      ...of(
        done.filter((t) => !t.trouble),
        'Finished',
      ),
      ...of(
        done.filter((t) => t.trouble),
        'Finished, but not everything worked',
      ),
      ...tasks.filter((t) => t.state === 'unfinished').map(sentence),
      ...of(
        tasks.filter((t) => t.state === 'failed'),
        'Failed',
      ),
      ...tasks.filter((t) => t.state === 'stopped').map(sentence),
    ].join(' ')
  },
  tasksOnScreen: (titles) => `Please answer on the screen, for: ${quoted(titles)}.`,
  actionOfTask: (action, title) => `${action}, for the task "${title}"`,
  questionOfTask: (question, title) => `The task "${title}" asks: ${question}`,
  taskMessage: ({ title, state, text, trouble }) => {
    const how =
      state === 'done'
        ? trouble
          ? 'finished, but not everything in it worked'
          : 'finished'
        : state === 'unfinished'
          ? 'not done, or not all of it'
          : state === 'failed'
            ? 'failed'
            : trouble
              ? 'stopped, and not everything in it worked or is known'
              : 'stopped'
    const own =
      state === 'failed'
        ? ''
        : `The task's own words${trouble ? ', which may leave that out' : ''}:\n\n`
    return `Background task "${title}": ${how}.${text ? `\n\n${own}${text}` : ''}`
  },
  onIt: (asked) => `I'm on it: ${quoted(asked)}.`,
  stillThinking: 'I am still thinking.',
  gaveUp: (kept) =>
    kept
      ? 'That took me too long. I have kept what you asked for: say "go on" to try again, or "never mind".'
      : 'That took me too long. If you asked for more, say it again.',
  startedOnly: (titles) =>
    `I have started: ${quoted(titles)}. Then something went wrong with my answer; if you asked for more, say it again.`,
  tasksGoOn: (titles) =>
    `Still working in the background: ${quoted(titles)}. A change that needs your approval waits for it on the screen.`,
  budgetUsedUp:
    'The token budget for the background tasks of this conversation is used up, so they ended early. Do you want to go on with a new one?',
  budgetMore: 'Yes',
  budgetEnough: 'No',
}
