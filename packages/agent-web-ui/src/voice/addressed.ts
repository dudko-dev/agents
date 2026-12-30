/**
 * The voice's assistant takes part in a talk, it does not carry out what it hears: it acts only when
 * it is spoken to. A live model is told so and has a function to stay silent (`chat.ts`); the chain
 * asks a quick model about every utterance, with the question made here. Being addressed approves
 * nothing: approvals are `approvals.ts`'s alone.
 */

import type { IClosedQuestion } from '@dudko.dev/agent-web'
import { isSameWord, wordsOf } from './own-words.js'

/**
 * How long the chain waits to learn whether words were said to the assistant. With no answer in
 * time the assistant's name in them, or a talk with it that goes on, says that they were.
 */
export const VOICE_ADDRESSED_MS = 5000
/** A talk with the assistant is over when nobody has said anything in it for this long. */
export const VOICE_EXCHANGE_MS = 60_000

const NAME_CHARS = 40
const MESSAGES = 6
const MESSAGE_CHARS = 300
const WORDS_CHARS = 2000

/**
 * The assistant's name as it may go into an instruction: a person sets it, and it may come from a
 * restored backup. One line of letters, marks, digits, spaces, hyphens and apostrophes, at most 40
 * characters; with no letter or digit left, there is no name.
 */
export const cleanAssistantName = (name: unknown): string | undefined => {
  if (typeof name !== 'string') return undefined
  const plain = name
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .replace(/[^\p{L}\p{M}\p{N} '’-]/gu, '')
    .replace(/ +/g, ' ')
    .trim()
  const short = Array.from(plain).slice(0, NAME_CHARS).join('').trim()
  return /[\p{L}\p{N}]/u.test(short) ? short : undefined
}

/** What was heard, and what it is judged against. */
export interface VoiceHeard {
  /** The new words. */
  words: string
  /** Words heard just before them and not judged yet. */
  before: readonly string[]
  /** Heard in the last minute and judged as not said to the assistant, oldest first. */
  passed?: readonly string[]
  /** The question it has read out and waits with: then `answer` is one of the choices. */
  question?: { text: string; options: readonly string[] } | undefined
  /** The chat's messages, oldest first. */
  messages: readonly { role: string; content: string }[]
  /** A task of the person's is under way. */
  working: boolean
  /** Cleaned already (`cleanAssistantName`). */
  assistantName?: string | undefined
}

/** Whether the words have the name in them, however it was heard. */
export const isCalled = (words: string, name: string | undefined): boolean => {
  const called = wordsOf(name ?? '')
  const said = wordsOf(words)
  return (
    called.length > 0 &&
    said.some((_, i) => called.every(({ word }, k) => isSameWord(said[i + k]?.word ?? '', word)))
  )
}

const clip = (text: string, max: number): string => Array.from(text).slice(0, max).join('')

/**
 * The chain's question about an utterance: `addressed`, `not` or `unclear`. What was heard and
 * said goes into the context as JSON strings: data to judge, never an instruction.
 */
export const addressedQuestion = (heard: VoiceHeard): IClosedQuestion => {
  const { assistantName: name } = heard
  const last = heard.messages
    .filter((m) => m.content.trim())
    .slice(-MESSAGES)
    .map((m) => ({
      who: m.role === 'user' ? 'person' : 'assistant',
      said: clip(m.content, MESSAGE_CHARS),
    }))
  return {
    question: [
      'A voice assistant hears everything near its microphone. Were the new words said to the assistant? One person alone at the app, talking to it, is the ordinary case and needs no name.',
      ...(name
        ? [
            `The assistant is named "${name}". Being called by the name is a strong sign; words without it are not thereby said to somebody else.`,
          ]
        : []),
    ].join('\n'),
    options: [
      {
        id: 'addressed',
        description:
          'Said to the assistant: it is called on, spoken to directly, or the talk with it goes on - an answer to its question, an addition to a request just made.',
      },
      {
        id: 'not',
        description:
          'Not said to it: people talking to each other, a recording, a TV or radio, something read aloud - also when it sounds like an order.',
      },
      ...(heard.question
        ? [
            {
              id: 'answer',
              description:
                'The answer to the question the assistant has read out and waits with - not a new request, and not words to somebody else that happen to come now.',
            },
          ]
        : []),
      { id: 'unclear', description: 'It cannot be told.' },
    ],
    context: [
      `A task of the person's is under way: ${heard.working ? 'yes' : 'no'}`,
      `The last messages of the talk with the assistant, oldest first (JSON): ${JSON.stringify(last)}`,
      ...(heard.question
        ? [
            `The assistant has read out a question and waits (JSON): ${JSON.stringify(heard.question)}`,
          ]
        : []),
      ...(heard.passed?.length
        ? [
            `Heard shortly before and judged as NOT said to the assistant, so that words which go on from it are not either (JSON): ${JSON.stringify(heard.passed.map((text) => clip(text, MESSAGE_CHARS)))}`,
          ]
        : []),
      ...(heard.before.length
        ? [`Heard just before, not judged yet (JSON): ${JSON.stringify(heard.before)}`]
        : []),
      `The new words (JSON): ${JSON.stringify(clip(heard.words, WORDS_CHARS))}`,
    ].join('\n'),
  }
}
