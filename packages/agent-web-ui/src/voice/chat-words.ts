/**
 * What a voice conversation says aloud and listens for, with English defaults: a host gives its
 * own (`createVoiceChat`'s `words`), in the person's language.
 */

import type { ApprovalView } from '../types.js'
import { DEFAULT_VOICE_TASK_WORDS, type VoiceTaskWords } from './task-words.js'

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
  /** What a call would do, to follow "I am about to" and "May I". */
  describe: (call: ApprovalView) => string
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
}

/** The longest value of an argument, and all of a call, as they are read aloud. */
const VALUE_CHARS = 100
const CALL_CHARS = 300

/** One line, without the characters that hide or reorder text. */
const plain = (value: unknown): string =>
  (typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value)))
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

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
  on: 'on',
  off: 'off',
}

/**
 * What a call would do, in words that are said aloud: one line per value, without the characters
 * that hide or reorder text, and a long one cut and said to be.
 */
export const describeVoiceCall = (phrases: VoiceCallPhrases = ENGLISH) => {
  /** What is left out is said to be: an ellipsis is not heard, and a yes would cover it. */
  const clip = (text: string, max: number): string =>
    text.length <= max ? text : `${Array.from(text).slice(0, max).join('')} ${phrases.more}`

  const argumentsOf = (input: unknown): string => {
    if (input === undefined || input === null) return ''
    if (typeof input !== 'object' || Array.isArray(input)) return plain(input)
    return Object.entries(input)
      .map(([key, value]) => `${plain(key)} ${clip(plain(value), VALUE_CHARS)}`)
      .join(', ')
  }

  const settingOf = (side?: { value: string | number | boolean; text?: string }) =>
    side &&
    plain(
      side.text ??
        (typeof side.value === 'boolean' ? phrases[side.value ? 'on' : 'off'] : side.value),
    )

  return (call: ApprovalView): string => {
    if (call.skill) return phrases.skill(plain(call.skill.name), plain(call.skill.server))
    const { change } = call
    if (change) {
      const label = plain(change.label)
      const note = change.note ? `. ${plain(change.note)}` : ''
      if (change.kind === 'setting')
        return `${phrases.setting(label, settingOf(change.from), settingOf(change.to))}${note}`
      const lines = (change.lines ?? [])
        .map((l) => `, ${plain(l.label)} ${plain(l.value)}`)
        .join('')
      const url = change.url ? `, ${phrases.address(plain(change.url))}` : ''
      return `${phrases.action(label)}${lines}${url}${note}`
    }
    const own = phrases.tools && Object.hasOwn(phrases.tools, call.name) && phrases.tools[call.name]
    if (own && call.input && typeof call.input === 'object' && !Array.isArray(call.input)) {
      const args: Record<string, string> = {}
      for (const [key, value] of Object.entries(call.input))
        if (typeof value === 'string') args[key] = clip(plain(value), CALL_CHARS)
      const said = own(args)
      if (said) return said
    }
    // "server__tool" is the tool "tool" of the server "server".
    const at = call.name.indexOf('__')
    const tool = (at > 0 ? call.name.slice(at + 2) : call.name).replace(/_+/g, ' ')
    const server = at > 0 ? plain(call.name.slice(0, at)) : undefined
    const what = plain(call.summary ?? '') || argumentsOf(call.input)
    return `${phrases.tool(plain(tool), server)}${what ? `: ${clip(what, CALL_CHARS)}` : ''}`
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

/** Letters whose plain form is no accent away; the Greek sigma has one more at a word's end. */
const PLAIN: Record<string, string> = {
  ø: 'o',
  ł: 'l',
  đ: 'd',
  ħ: 'h',
  ı: 'i',
  ß: 'ss',
  æ: 'ae',
  ς: 'σ',
}

/**
 * Words alone, small, without "please" and "the", and without accents: a recognizer leaves them
 * out, or writes them another way.
 */
const bare = (text: string): string =>
  ` ${text.normalize('NFKC').toLowerCase()} `
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .replace(/ (?:please|the)(?= )/g, '')
    .trim()
    .normalize('NFD')
    // Only the accents: in other scripts a mark may be a vowel.
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[øłđħıßæς]/g, (letter) => PLAIN[letter])

/** These scripts put no spaces between words. */
const UNSPACED = /[\p{sc=Han}\p{sc=Hira}\p{sc=Kana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmr}\p{sc=Mymr}]/u
const joined = (text: string): string => text.replace(/ /g, '')

/** Whether all of an utterance is one of the phrases. */
export const isVoicePhrase = (utterance: string, phrases: readonly string[]): boolean => {
  const said = bare(utterance)
  const same = UNSPACED.test(said) ? joined : (text: string) => text
  return !!said && phrases.some((phrase) => same(bare(phrase)) === same(said))
}

/** Whether one of the phrases is in an utterance, as whole words where the script has them. */
export const hasVoicePhrase = (utterance: string, phrases: readonly string[]): boolean => {
  const said = bare(utterance)
  return phrases.some((phrase) => {
    const wanted = bare(phrase)
    if (UNSPACED.test(wanted)) return joined(said).includes(joined(wanted))
    return !!wanted && ` ${said} `.includes(` ${wanted} `)
  })
}
