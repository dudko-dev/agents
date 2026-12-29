/**
 * A streamed answer cut into sentences, so that the first one is spoken while the rest is still
 * being written. Pure, and linear in the length of the text.
 *
 * The pieces joined are the text itself (but for blanks at its end), so "what was spoken" can be
 * said in the answer's own characters. The text is Markdown: a line break ends a piece, and a
 * fenced code block is a piece of its own (`speakableText` makes nothing of it).
 */

export interface SentenceSegmenterOptions {
  /** A sentence longer than this is cut after a comma or a word (default 300). */
  maxChars?: number
}

export interface SentenceSegmenter {
  /** Take the next piece of the stream; the sentences it completed. */
  push(chunk: string): string[]
  /** The stream has ended: what is left. The segmenter then starts anew. */
  flush(): string[]
}

/** Stops written with no blank after them. */
const WIDE_STOP = /[。！？｡]/
/** Stops that end a sentence only before a blank. */
const STOP = /[.!?…؟۔।॥]/
/** What may stand between a stop and the blank: closing quotes and brackets, Markdown's marks. */
const CLOSER = /["'”’»)\]}*_~`」』）】》〉］]/
/** What may stand between the blank and the next word. */
const OPENER = /["'“‘„«([{*_~`¿¡—–-]/
/** How far past a stop the next word is looked for. */
const LOOKAHEAD = 48

const words = (list: string): ReadonlySet<string> => new Set(list.split(' '))

/** A name or a word always follows: the stop is never the end - unless a number stands before. */
const TITLES = words(
  'mr mrs ms dr prof st gen col lt capt sgt rev hon vs cf viz им ул просп пл пер наб гр акад проф доц напр см тов гос',
)
/** The stop belongs to the word when a number follows (`No. 5`, `рис. 2`); else it may be the end. */
const BEFORE_NUMBER = words(
  'no nos p pp fig figs vol ch sec eq art approx ca jan feb mar apr jun jul aug sep sept oct nov dec стр рис гл табл ст илл разд кв корп тел ок ср п дек янв фев авг сент окт нояб',
)

const isBlank = (c: string): boolean => /\s/.test(c)

/** Whether the `.` at `at` belongs to the word before it. `next` is the next word's first letter. */
const isAbbreviation = (text: string, at: number, next: string): boolean => {
  let from = at
  while (from > 0 && at - from < 16 && /[\p{L}\p{N}.]/u.test(text[from - 1])) from--
  const word = text.slice(from, at)
  if (!word) return false
  const before = text.slice(Math.max(0, from - 12), from)
  // `1. First`: a list's marker, at the start of a line.
  if (/^\d+$/.test(word)) return /(^|\n)[ \t>]*$/.test(text.slice(Math.max(0, from - 24), from))
  const number = /\p{N}/u.test(next)
  const afterNumber = /\p{N}\s*$/u.test(before)
  const low = word.toLowerCase()
  if (/^\p{L}$/u.test(word)) {
    // An initial (`J. Smith`), `г. Москва`, `д. 5` - but `в 2024 г. Потом`, `и т. д. Потом`.
    if (afterNumber && !number) return false
    return !(word === low && /(^|[^\p{L}])\p{L}\.\s*$/u.test(before))
  }
  // `т.д.`, `т.п.`, `p.m.`, `a.m.` end a sentence before a capital; `т.е.`, `U.S.`, `e.g.` do not.
  if (/^(\p{L}\.)+\p{L}$/u.test(word)) return number || !/^(т\.[дп]|[ap]\.m)$/.test(low)
  if (BEFORE_NUMBER.has(low)) return number
  return TITLES.has(low) && !afterNumber
}

/**
 * Whether the stop at `at` ends a sentence, and the index just after it (the stops and closers
 * that follow with it); `undefined` while the text does not say yet.
 */
const sentenceEnd = (text: string, at: number): { to: number; ends: boolean } | undefined => {
  let i = at + 1
  /** The whole run of stops is passed: none of its stops is looked at again. */
  const goesOn = () => ({ to: i, ends: false })
  let wide = WIDE_STOP.test(text[at])
  while (i < text.length && (STOP.test(text[i]) || WIDE_STOP.test(text[i]))) {
    wide ||= WIDE_STOP.test(text[i])
    i++
  }
  while (i < text.length && CLOSER.test(text[i])) i++
  // Dots without end are no sentence (and are not waited for).
  if (i - at >= LOOKAHEAD) return goesOn()
  if (i >= text.length) return undefined
  if (wide) return { to: i, ends: true }
  if (!isBlank(text[i])) return goesOn()
  // The next word: in lower case, the sentence goes on (`"Really?" he asked`, `approx. five`).
  let j = i
  while (j < text.length && j - i < LOOKAHEAD && (isBlank(text[j]) || OPENER.test(text[j]))) {
    if (text[j] === '\n') return { to: i, ends: true }
    j++
  }
  if (j - i >= LOOKAHEAD) return { to: i, ends: true }
  if (j >= text.length) return undefined
  const next = String.fromCodePoint(text.codePointAt(j)!)
  if (/\p{Ll}/u.test(next)) return goesOn()
  if (text[at] === '.' && text[at + 1] !== '.' && isAbbreviation(text, at, next)) return goesOn()
  return { to: i, ends: true }
}

const FENCE = /^[ \t]*(`{3,}|~{3,})/

export const createSentenceSegmenter = (
  options: SentenceSegmenterOptions = {},
): SentenceSegmenter => {
  const max = Math.max(20, options.maxChars ?? 300)
  let text = ''
  /** Looked at so far. */
  let at = 0
  let lineStart = true
  let fence: string | undefined
  /** Where the words of the piece being built begin; -1 while it is blanks only. */
  let begin = -1
  /**
   * Blanks that wait for words, and in a code block its lines already read; and the chunks of a
   * line of it not ended yet. Kept apart, so that a long run of them is not looked at (or copied)
   * again with every chunk.
   */
  let kept: string[] = []
  let parked: string[] = []

  const scan = (ended: boolean): string[] => {
    const out: string[] = []
    /** Where the piece being built starts. */
    let from = 0
    const cut = (to: number) => {
      // Blanks alone wait for the words after them.
      if (begin < 0) return
      out.push(kept.join('') + text.slice(from, to))
      kept = []
      from = to
      begin = -1
    }
    while (at < text.length) {
      if (fence !== undefined || lineStart) {
        const end = text.indexOf('\n', at)
        const line = end < 0 ? text.slice(at) : text.slice(at, end)
        if (fence !== undefined) {
          // Inside a code block: line by line, to the line that closes it.
          if (end < 0 && !ended) break
          const close = FENCE.exec(line)?.[1]
          at = end < 0 ? text.length : end + 1
          if (close && close[0] === fence[0] && close.length >= fence.length) {
            fence = undefined
            lineStart = true
            cut(at)
          }
          continue
        }
        const open = FENCE.exec(line)?.[1]
        // Not known yet whether the line opens a block.
        if (!open && end < 0 && !ended && /^[ \t]*[`~]{0,2}$/.test(line) && line.length < 16) break
        lineStart = false
        if (open) {
          // The marker is read whole (it may still grow).
          if (end < 0 && !ended && line.length < 16) {
            lineStart = true
            break
          }
          cut(at)
          fence = open
          begin = at
          at = end < 0 ? text.length : end + 1
          continue
        }
      }
      const c = text[at]
      if (begin < 0 && !isBlank(c)) begin = at
      if (c === '\n') {
        at++
        lineStart = true
        cut(at)
        continue
      }
      if (STOP.test(c) || WIDE_STOP.test(c)) {
        const end = sentenceEnd(text, at)
        if (end === undefined) {
          if (!ended) break
          at = text.length
          continue
        }
        at = end.to
        if (end.ends) {
          cut(at)
          continue
        }
      } else at++
      if (begin >= 0 && at - begin >= max) {
        const piece = text.slice(begin, at)
        const clause = Math.max(
          ...[', ', '; ', ': ', ' - ', ' — '].map((s) => piece.lastIndexOf(s)),
        )
        const word = piece.search(/\s\S*$/)
        const wide = piece.search(/[、，；：][^、，；：]*$/)
        const last = clause >= max / 3 ? clause : Math.max(word, wide)
        // Never inside a surrogate pair.
        const whole = /[\uD800-\uDBFF]$/.test(piece) ? at - 1 : at
        const to = last > 0 ? begin + last + 1 : whole
        cut(to)
        const rest = text.slice(to, at).search(/\S/)
        if (rest >= 0) begin = to + rest
      }
    }
    if (fence !== undefined || begin < 0) {
      if (at > from) kept.push(text.slice(from, at))
      from = at
      if (fence !== undefined) begin = at
    }
    text = text.slice(from)
    at -= from
    if (begin >= 0) begin -= from
    return out
  }

  return {
    push(chunk) {
      // Inside a code block only the end of a line can matter.
      if (fence !== undefined && !chunk.includes('\n')) {
        parked.push(chunk)
        return []
      }
      text += parked.join('') + chunk
      parked = []
      return scan(false)
    },
    flush() {
      text += parked.join('')
      parked = []
      const out = scan(true)
      if (begin >= 0) out.push(kept.join('') + text)
      kept = []
      text = ''
      at = 0
      lineStart = true
      fence = undefined
      begin = -1
      return out
    },
  }
}
