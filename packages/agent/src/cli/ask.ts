import type { AskUserAnswer } from '../ask-user-shared.ts'
import type { IAskUserRequest } from '../types.ts'

// The agent's own question (ask_user, AGENT_ASK_USER=on) at the terminal: the model asks the person
// a closed question, and the REPL prints it with numbered choices and reads one line. Pure but for
// the `ask` it is given (the REPL's readline), so it is tested without a terminal.
//
// The question and the options are the MODEL's text: the core cleaned them already, and they are
// cleaned once more here - an escape sequence must never reach the screen.

// AGENT_ASK_USER: off (default) | on.
export type AskUserMode = 'off' | 'on'

export const parseAskUserMode = (raw: string | undefined): AskUserMode => {
  const v = raw?.trim().toLowerCase()
  if (!v || ['off', 'false', '0', 'no'].includes(v)) {
    return 'off'
  }
  if (['on', 'true', '1', 'yes'].includes(v)) {
    return 'on'
  }
  throw new Error(`AGENT_ASK_USER must be on | off, got: ${raw}`)
}

// How many times a line that is not an answer is asked for again before the question counts as
// skipped.
export const ASK_ATTEMPTS = 3

const plain = (raw: unknown): string =>
  (typeof raw === 'string' ? raw : '').replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g, '')

const oneLine = (raw: unknown): string => plain(raw).replace(/\s+/g, ' ').trim()

const PAD = '           '

/** The question as the terminal shows it: numbered options, then what may be typed. */
export const askUserPrompt = (req: IAskUserRequest): string => {
  const who = req.subagent ? `a helper (${req.subagent.id.slice(0, 8)}) asks` : 'the agent asks'
  const lines = plain(req.question).split('\n')
  const out: string[] = [
    `[question] ${who}: ${lines[0]}`,
    ...lines.slice(1).map((l) => `${PAD}${l}`),
  ]
  req.options.forEach((o, i) => {
    out.push(
      `${PAD}${i + 1}. ${oneLine(o.label)}${o.description ? ` - ${oneLine(o.description)}` : ''}`,
    )
  })
  const how = [
    req.multiple ? 'numbers (several: 1 3)' : 'a number',
    ...(req.allowOther ? ['or your own answer'] : []),
    'Enter to skip',
  ]
  out.push(`${PAD}${how.join(', ')}: `)
  return out.join('\n')
}

/**
 * What a line means for the question: an answer, or undefined when it is none (asked again).
 * Empty, `0` or `skip` declines; numbers pick options (one unless `multiple`); with `allowOther`
 * any other text is the person's own answer.
 */
export const answerOfLine = (req: IAskUserRequest, line: string): AskUserAnswer | undefined => {
  const text = line.trim()
  if (!text || text === '0' || /^(s|skip)$/i.test(text)) {
    return { declined: true }
  }
  if (/^[\d\s,]+$/.test(text)) {
    const picks = [
      ...new Set(
        text
          .split(/[\s,]+/)
          .filter(Boolean)
          .map(Number),
      ),
    ]
    const ok = picks.every((n) => Number.isInteger(n) && n >= 1 && n <= req.options.length)
    if (ok && picks.length > 0 && (req.multiple || picks.length === 1)) {
      return { choice: picks.map((n) => req.options[n - 1].label) }
    }
    return req.allowOther ? { other: text } : undefined
  }
  return req.allowOther ? { other: text } : undefined
}

/** Put the question at the prompt; a line that is no answer is asked for again, then skipped. */
export const answerQuestionAtPrompt = async (
  req: IAskUserRequest,
  ask: (prompt: string) => Promise<string>,
): Promise<AskUserAnswer> => {
  let prompt = askUserPrompt(req)
  for (let attempt = 0; attempt < ASK_ATTEMPTS; attempt++) {
    const answer = answerOfLine(req, await ask(prompt))
    if (answer) {
      return answer
    }
    prompt = `${PAD}${req.multiple ? 'numbers' : 'one number'} from 1 to ${req.options.length}${req.allowOther ? ', your own answer' : ''} or Enter to skip: `
  }
  return { declined: true }
}

/** The line printed when the agent's question is closed without an answer. */
export const questionClosedLine = (why: string): string =>
  `[question] closed: ${why} - the agent goes on with its own judgment`
