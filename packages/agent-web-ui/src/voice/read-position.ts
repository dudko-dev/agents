/**
 * Where reading an answer aloud stopped: the start of the sentence it was in, so that "finish
 * reading" says it again from there, and where the text is cut to show it. Pure.
 */

import { createSentenceSegmenter } from './sentences.js'
import { speakableText } from './speak.js'

/**
 * The offset to read on from, when the first `heard` characters of `text` were said: the start of
 * the sentence the reading was in. `undefined`: nothing is left to say.
 */
export const resumeOffset = (text: string, heard: number): number | undefined => {
  const segmenter = createSentenceSegmenter()
  let at = 0
  for (const piece of [...segmenter.push(text), ...segmenter.flush()]) {
    if (at + piece.length > heard) break
    at += piece.length
  }
  // Blanks between two sentences belong to neither.
  while (at < text.length && /\s/.test(text[at]!)) at++
  return speakableText(text.slice(at)).trim() ? at : undefined
}

/** What of a text was said, for the model: the last words before `offset`, at most `max`. */
export const heardTail = (text: string, offset: number, max = 200): string => {
  const said = text.slice(0, Math.max(0, offset)).trimEnd()
  if (said.length <= max) return said
  const tail = said.slice(-max)
  const space = tail.indexOf(' ')
  return `…${space >= 0 && space < max / 2 ? tail.slice(space + 1) : tail}`
}

/**
 * Markdown cut at `offset` into what was read and what was not, without breaking a table or a
 * code block apart, and a list item only at its start.
 */
export const splitAtHeard = (text: string, offset: number): [read: string, unread: string] => {
  if (offset <= 0) return ['', text]
  if (offset >= text.length) return [text, '']
  const head = text.slice(0, offset)
  const lineStart = head.lastIndexOf('\n') + 1
  const blank = head.lastIndexOf('\n\n')
  const blockStart = blank < 0 ? 0 : blank + 2
  const fences = [...head.matchAll(/^[ \t]*(`{3,}|~{3,})/gm)]
  let at = offset
  if (fences.length % 2 === 1) at = fences[fences.length - 1]!.index
  else if (/^[ \t]*\|/.test(text.slice(blockStart))) at = blockStart
  else if (/^[ \t]*(?:[-*+]|\d+[.)]|#{1,6}|>)[ \t]/.test(text.slice(lineStart))) at = lineStart
  return [text.slice(0, at).trimEnd(), text.slice(at).replace(/^(?:[ \t]*\n)+/, '')]
}
