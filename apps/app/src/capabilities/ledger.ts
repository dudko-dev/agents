/**
 * What the PERSON said in the run that is going on, read from the agent's own events: the message
 * they sent (`run.start`'s goal, and `message.delivered` - what they sent while it ran) and the options they picked in a question card (`ask_user`: a
 * `user.question-answered` with `action: 'choice'` that is NOT `automatic`, matched with its
 * `user.question-asked` for the option's words). Nothing the model writes reaches it - a step's
 * text that says "you chose X" is not a choice. A helper's events (wrapped in `subagent.event`)
 * are not the run's. The policy (`policy.ts`) reads it.
 *
 * A background task's goal and messages are NOT the person's words: they quote other tasks and the
 * exchange before, where a page may have been read out. Its ledger is given those words (`said`)
 * and reads none from the events.
 */

interface AskedOption {
  label: string
  description?: string
}

type LedgerEvent =
  | { type: 'run.start'; goal: string }
  | { type: 'message.delivered'; text: string }
  | { type: 'user.question-asked'; id: string; options: AskedOption[] }
  | {
      type: 'user.question-answered'
      id: string
      action: string
      automatic: boolean
      choice?: string[]
    }
  | { type: string }

export interface RunLedger {
  /** Feed every event of the agent (`useAgent`'s `onEvent`). */
  observe: (event: unknown) => void
  /** The person's message of the run going on ('' before any). */
  goal: () => string
  /** Everything the person wrote in this run: the message, then any sent while it ran. */
  said: () => readonly string[]
  /** The options the person picked in this run, each as its label and description. */
  choices: () => readonly string[]
}

export const createRunLedger = (said?: () => readonly string[]): RunLedger => {
  let goal = ''
  let later: string[] = []
  let asked = new Map<string, AskedOption[]>()
  let picked: string[] = []
  return {
    observe: (raw) => {
      const event = raw as LedgerEvent
      if (!event || typeof event !== 'object') return
      if (event.type === 'run.start') {
        const e = event as Extract<LedgerEvent, { type: 'run.start' }>
        goal = typeof e.goal === 'string' ? e.goal : ''
        later = []
        asked = new Map()
        picked = []
      } else if (event.type === 'message.delivered') {
        const e = event as Extract<LedgerEvent, { type: 'message.delivered' }>
        if (typeof e.text === 'string') later.push(e.text)
      } else if (event.type === 'user.question-asked') {
        const e = event as Extract<LedgerEvent, { type: 'user.question-asked' }>
        if (Array.isArray(e.options)) asked.set(e.id, e.options)
      } else if (event.type === 'user.question-answered') {
        const e = event as Extract<LedgerEvent, { type: 'user.question-answered' }>
        // Only a person's click: a time limit, a stop or a failed handler decided nothing.
        if (e.automatic !== false || e.action !== 'choice' || !Array.isArray(e.choice)) return
        const options = asked.get(e.id) ?? []
        for (const label of e.choice) {
          const option = options.find((o) => o.label === label)
          // A label the question did not offer is not a pick.
          if (!option) continue
          picked.push(`${option.label} ${option.description ?? ''}`.trim())
        }
      }
    },
    goal: () => (said ? (said()[0] ?? '') : goal),
    said: () => said?.() ?? (goal ? [goal, ...later] : later),
    choices: () => picked,
  }
}
