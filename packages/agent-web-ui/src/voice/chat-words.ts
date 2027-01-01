/**
 * What a voice conversation says aloud and listens for, with English defaults: a host gives its
 * own (`createVoiceChat`'s `words`), in the person's language.
 */

import type { ApprovalView } from '../types.js'
import { DEFAULT_VOICE_TASK_WORDS, type VoiceTaskWords } from './task-words.js'

export { hasVoicePhrase, isMadeOfVoicePhrases, isVoicePhrase } from './phrases.js'

export interface VoiceChatWords extends VoiceTaskWords {
  /** Said before the conversation closes for silence; '' says nothing. */
  silence: string
  /** Said before it closes at its longest. */
  maxDuration: string
  /** The person said to stop the task, and it was stopped. */
  stopped: string
  /** The person switched autopilot off by a phrase. */
  autopilotOff: string
  /** The agent cannot take a request yet. */
  notReady: string
  /** A run ended with an error (the screen has it). */
  failed: string
  /** Before a call that cannot be undone runs on autopilot; `action` is `describe`'s. */
  announce: (action: string) => string
  /** A question for approval. When `code` is given it must say it. */
  mayI: (action: string, code?: string) => string
  /** The question got no clear answer, or nothing spoken can answer it: the card is the way. */
  onScreen: string
  /** The model's own question (`ask_user`). */
  question: (question: string, options: string[]) => string
  /** The spoken answer is none of the options. */
  chooseOption: (options: string[]) => string
  /**
   * What a call would do, to follow "I am about to" and "May I": short, to be heard. With `full`,
   * everything about it, for a card.
   */
  describe: (call: ApprovalView, how?: VoiceCallDetail) => string
  /** An utterance that is exactly one of these stops the run. */
  stopPhrases: readonly string[]
  /**
   * With background tasks, an utterance that is exactly one of these takes back what the person
   * asked just before and nobody has done yet, or the one task just started from it; no other task
   * is stopped by it. With nothing to take back it is for the model, like any words.
   */
  takeBackPhrases: readonly string[]
  /** An utterance with one of these in it switches autopilot off. */
  autopilotOffPhrases: readonly string[]
  /**
   * What says yes and nothing else. While a request for approval is pending, words made of these
   * that are no answer to the question are never given to the run: it is asked again.
   */
  allowPhrases: readonly string[]
  /**
   * What says no and nothing else. Voice turn by turn takes it for a "no" to a request for
   * approval where there is no model to read the reply.
   */
  denyPhrases: readonly string[]
}

/** How a call is said: short (the default), or all of it. */
export interface VoiceCallDetail {
  /** The tool's own title, where it has one: said instead of its name. */
  title?: string
  /** Every argument: for a screen, not to be heard. */
  full?: boolean
}

/** The longest value and title said aloud; of a value and of all of a call on a card. */
const VALUE_CHARS = 100
const TITLE_CHARS = 60
const CARD_VALUE_CHARS = 4000
const CARD_CHARS = 12_000

/**
 * The names of the arguments that tell one call from another, the most telling first: who gets it,
 * which file, which address, what it is called. Compared without case, `_` and `-`.
 */
const TELLING: readonly (readonly string[])[] = [
  ['to', 'recipient', 'recipients', 'email', 'emails'],
  ['path', 'filepath', 'file', 'filename', 'files', 'paths'],
  ['url', 'uri', 'address', 'host', 'domain'],
  ['title', 'subject', 'name'],
]

/** A text, a number, or a list of them: what can be said as it is. */
const isSaid = (value: unknown): boolean =>
  Array.isArray(value)
    ? value.every((one) => typeof one === 'string' || typeof one === 'number')
    : typeof value === 'string' || typeof value === 'number'

const textOf = (value: unknown): string =>
  typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value))

/** One line, without the characters that hide or reorder text: what is said. */
const plain = (value: unknown): string =>
  textOf(value)
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * What a card shows: the same characters gone, the lines and their indentation kept. Code read as
 * one line can say something else - a comment then seems to cover what follows it. Every kind of
 * line break a script ends a line with is one here.
 */
const kept = (value: unknown): string => {
  const text = textOf(value)
    .replace(/\r\n?|[\u2028\u2029]/g, '\n')
    .replace(
      /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]+/g,
      ' ',
    )
    .replace(/^(?:[^\S\n]*\n)+/, '')
    .trimEnd()
  return text.includes('\n') ? text : text.trimStart()
}

const isBlock = (text: string): boolean => text.includes('\n')

/** A value of several lines stands under its name, set in: none of its lines passes for another. */
const underName = (name: string, value: string): string =>
  isBlock(value) ? `${name}\n  ${value.replaceAll('\n', '\n  ')}` : `${name} ${value}`

/** In one line while each is one; else each on its own. */
const listed = (items: string[], apart: string): string =>
  items.join(items.some(isBlock) ? '\n' : apart)

/** What a call is said with: a host gives its own to say one in the person's language. */
export interface VoiceCallPhrases {
  skill: (name: string, server: string) => string
  /** A change of a setting; `from` and `to` where they are known. */
  setting: (label: string, from: string | undefined, to: string | undefined) => string
  action: (label: string) => string
  /** The address a change is made at. */
  address: (url: string) => string
  /** A tool; `server` for a tool of one. What it is given follows after a colon. */
  tool: (tool: string, server: string | undefined) => string
  /** Said where a long value is cut: what is left out is on the screen. */
  more: string
  /** Said when not all of a call was said: the rest is on the screen (default `more`). */
  details?: string
  on: string
  off: string
  /**
   * Tools the host says whole, by name: `args` are the call's text arguments, cleaned and cut as
   * they are said. `undefined`: said as any tool.
   */
  tools?: Readonly<Record<string, (args: Readonly<Record<string, string>>) => string | undefined>>
}

const ENGLISH: VoiceCallPhrases = {
  skill: (name, server) => `read the skill "${name}" of the server ${server}`,
  setting: (label, from, to) =>
    `change the setting "${label}"${from ? ` from ${from}` : ''}${to ? ` to ${to}` : ''}`,
  action: (label) => `do "${label}"`,
  address: (url) => `at ${url}`,
  tool: (tool, server) => `use ${tool}${server ? ` of ${server}` : ''}`,
  more: 'and more, on the screen',
  details: 'details on the screen',
  on: 'on',
  off: 'off',
}

/**
 * What a call would do, in words, without the characters that hide or reorder text. Said aloud it
 * is one short line - what is done, and the one argument that tells which - and says when something
 * was left out, as a yes covers all of the call. With `full`, for a card: every argument, its lines
 * kept (show it preformatted).
 */
export const describeVoiceCall = (phrases: VoiceCallPhrases = ENGLISH) => {
  /** What is left out is said to be: an ellipsis is not heard. */
  const clip = (text: string, max: number, left = phrases.more): string =>
    text.length <= max ? text : `${Array.from(text).slice(0, max).join('')} ${left}`

  const entriesOf = (input: unknown): [string, unknown][] | undefined =>
    input && typeof input === 'object' && !Array.isArray(input)
      ? Object.entries(input).filter(([, value]) => value !== undefined)
      : undefined

  const argumentsOf = (input: unknown): string => {
    if (input === undefined || input === null) return ''
    const entries = entriesOf(input)
    if (!entries) return clip(kept(input), CARD_VALUE_CHARS)
    return listed(
      entries.map(([key, value]) => underName(plain(key), clip(kept(value), CARD_VALUE_CHARS))),
      ', ',
    )
  }

  /** The one argument that tells which, and whether it is all the call is given. */
  const telling = (input: unknown): { value: string; whole: boolean } => {
    if (input === undefined || input === null) return { value: '', whole: true }
    const entries = entriesOf(input)
    if (!entries) {
      const value = plain(input)
      return { value: clip(value, VALUE_CHARS, ''), whole: value.length <= VALUE_CHARS }
    }
    for (const name of TELLING.flat()) {
      const found = entries.find(
        ([key, value]) => key.replace(/[_-]/g, '').toLowerCase() === name && isSaid(value),
      )
      if (!found) continue
      const value = plain(Array.isArray(found[1]) ? found[1].join(', ') : found[1])
      if (!value) continue
      const whole = entries.length === 1 && value.length <= VALUE_CHARS
      return { value: clip(value, VALUE_CHARS, '').trim(), whole }
    }
    return { value: '', whole: entries.length === 0 }
  }

  const settingOf = (side?: { value: string | number | boolean; text?: string }) =>
    side &&
    plain(
      side.text ??
        (typeof side.value === 'boolean' ? phrases[side.value ? 'on' : 'off'] : side.value),
    )

  return (call: ApprovalView, how: VoiceCallDetail = {}): string => {
    const full = how.full === true
    const left = phrases.details ?? phrases.more
    const whole = (said: string, all: boolean): string => (all ? said : `${said}, ${left}`)
    if (call.skill) return phrases.skill(plain(call.skill.name), plain(call.skill.server))
    const { change } = call
    if (change) {
      const label = plain(change.label)
      const note = change.note ? `. ${plain(change.note)}` : ''
      if (change.kind === 'setting')
        return `${phrases.setting(label, settingOf(change.from), settingOf(change.to))}${note}`
      const shown = full
        ? (change.lines ?? []).map((l) => underName(plain(l.label), kept(l.value)))
        : []
      // After a value of several lines, what follows starts a line of its own.
      const block = shown.some(isBlock)
      const apart = block ? '\n' : ', '
      const lines = shown.map((line) => `${apart}${line}`).join('')
      const url = change.url ? `${apart}${phrases.address(plain(change.url))}` : ''
      const said = whole(`${phrases.action(label)}${lines}${url}`, full || !change.lines?.length)
      return `${said}${block && change.note ? `\n${plain(change.note)}` : note}`
    }
    const entries = entriesOf(call.input)
    const own = phrases.tools && Object.hasOwn(phrases.tools, call.name) && phrases.tools[call.name]
    // On a card, only when it cannot leave anything out, nor make one line of several.
    const fits =
      entries &&
      entries.length <= 1 &&
      !entries.some(([, value]) => typeof value === 'string' && isBlock(kept(value)))
    if (own && entries && (!full || fits)) {
      const args: Record<string, string> = {}
      for (const [key, value] of entries)
        if (typeof value === 'string') args[key] = clip(plain(value), VALUE_CHARS)
      const said = own(args)
      if (said) return whole(said, full || entries.length <= 1)
    }
    // "server__tool" is the tool "tool" of the server "server".
    const at = call.name.indexOf('__')
    const named = (at > 0 ? call.name.slice(at + 2) : call.name).replace(/_+/g, ' ')
    const server = at > 0 ? plain(call.name.slice(0, at)) : undefined
    const title = full ? '' : plain(how.title ?? '')
    const tool = phrases.tool(title ? clip(title, TITLE_CHARS, '').trim() : plain(named), server)
    if (full) {
      const what = listed([kept(call.summary ?? ''), argumentsOf(call.input)].filter(Boolean), '. ')
      return `${tool}${what ? `:${isBlock(what) ? '\n' : ' '}${clip(what, CARD_CHARS)}` : ''}`
    }
    const summary = plain(call.summary ?? '')
    const write = call.siteWrite
    if (write)
      return whole(
        `${tool}: ${plain(write.method)} ${clip(plain(write.url), VALUE_CHARS, '')}`,
        false,
      )
    if (summary)
      return whole(
        `${tool}: ${clip(summary, VALUE_CHARS, '').trim()}`,
        summary.length <= VALUE_CHARS && (entries?.length ?? 0) <= 1,
      )
    const one = telling(call.input)
    return whole(one.value ? `${tool}: ${one.value}` : tool, one.whole)
  }
}

export const DEFAULT_VOICE_CHAT_WORDS: VoiceChatWords = {
  ...DEFAULT_VOICE_TASK_WORDS,
  silence: 'It has been quiet for a while, so I will stop listening.',
  maxDuration: 'We have reached the time limit, so I will stop listening.',
  stopped: 'Stopped.',
  autopilotOff: 'Autopilot is off. Every request for approval waits for you.',
  notReady: 'I am not ready yet.',
  failed: 'That did not work.',
  announce: (action) => `I am about to ${action}. Speak now if I should ask first.`,
  mayI: (action, code) =>
    code ? `May I ${action}? To allow it, say yes and ${code}.` : `May I ${action}?`,
  onScreen: 'Please answer on the screen.',
  question: (question, options) =>
    options.length ? `${question} The options are: ${options.join(', ')}.` : question,
  chooseOption: (options) => `Please choose one of: ${options.join(', ')}.`,
  describe: describeVoiceCall(),
  stopPhrases: [
    'stop',
    'stop it',
    'stop that',
    'stop the task',
    'cancel',
    'cancel it',
    'cancel that',
    'cancel the task',
  ],
  takeBackPhrases: [
    'never mind',
    'nevermind',
    'forget it',
    'forget that',
    'forget about it',
    'drop it',
    'leave it',
  ],
  allowPhrases: [
    'yes',
    'yeah',
    'yep',
    'sure',
    'ok',
    'okay',
    'of course',
    'go ahead',
    'go on',
    'do it',
    'send it',
    'send',
    'send that',
    'allow',
    'allow it',
    'confirm',
    'approved',
    'fine',
  ],
  denyPhrases: [
    'no',
    'nope',
    'no thanks',
    'don’t',
    "don't",
    'do not',
    'don’t do it',
    "don't do it",
    'decline',
    'deny',
    'reject',
    'not now',
  ],
  autopilotOffPhrases: [
    'autopilot off',
    'turn off autopilot',
    'turn autopilot off',
    'switch off autopilot',
    'switch autopilot off',
    'disable autopilot',
    'stop autopilot',
    'ask me first',
  ],
}
