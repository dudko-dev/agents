/**
 * Search inside what is kept on this device - chats and workspace files: the matching, as pure
 * functions. Nothing is sent anywhere and nothing here reads a store (`chat-search.ts` and
 * `file-search.ts` do).
 *
 * The match is a plain substring, not a search by meaning: the text and the query are FOLDED
 * (case, the form of a character - full-width, ligatures -, and the accents a person leaves out
 * when typing), and every word of the query has to be somewhere. Ranges are given in the units of
 * the ORIGINAL string, also where folding changes a length (`ß` is `ss`, `é` may be one unit or
 * two), so a view can mark them.
 */
/** `[start, end)` in the UTF-16 units of the text it was found in. */
export type TextRange = readonly [start: number, end: number]

/** A piece of a text around what was found in it, with the ranges to mark in THIS piece. */
export interface SearchSnippet {
  text: string
  ranges: TextRange[]
}

/** The most words of a query that are looked for, and the longest word. */
const MAX_TERMS = 16
const MAX_TERM = 200
/** The most places marked for one word in one text. */
const MAX_HITS = 500

const MARK = /\p{M}/u
const FORMAT = /\p{Cf}/u
const LATIN_OR_GREEK = /^[\p{Script=Latin}\p{Script=Greek}]/u
const CYRILLIC_VOWEL = /^[аеиоуыэюяіє]/u
/** Letters that are another letter with a stroke and do not decompose. */
const STROKES: Record<string, string> = { ø: 'o', ł: 'l', đ: 'd', ħ: 'h' }

/**
 * A mark a person leaves out when typing, after `base`: an accent on a Latin or Greek letter, a
 * stress mark on a Cyrillic vowel and the two dots of `ё`, the vowel points of Arabic and Hebrew.
 * Not the marks that make another letter or sound: `й`, `ї`, `ў`, the Japanese voiced marks, the
 * vowel signs of the Indic scripts and Thai.
 */
const omitted = (mark: string, base: string): boolean => {
  const c = mark.charCodeAt(0)
  if (c >= 0x300 && c <= 0x36f) {
    if (LATIN_OR_GREEK.test(base)) return true
    if (c === 0x308) return base === 'е'
    return (c === 0x300 || c === 0x301) && CYRILLIC_VOWEL.test(base)
  }
  return (
    (c >= 0x64b && c <= 0x65f) ||
    c === 0x670 ||
    (c >= 0x591 && c <= 0x5bd) ||
    c === 0x5bf ||
    c === 0x5c1 ||
    c === 0x5c2 ||
    c === 0x5c4 ||
    c === 0x5c5 ||
    c === 0x5c7
  )
}

/** One character without what tells its forms apart: the parts of it, in one case. */
const partsCache = new Map<string, string>()
const partsOf = (ch: string): string => {
  let out = partsCache.get(ch)
  if (out === undefined) {
    out = ''
    // Upper then lower: `ß` reads as `ss`, the final sigma as a sigma, a long s as an s.
    for (const d of ch.normalize('NFKD')) out += d.toUpperCase().toLowerCase().normalize('NFKD')
    partsCache.set(ch, out)
  }
  return out
}

interface Folded {
  text: string
  /** Where in the original each unit of `text` came from, and where that character ends. */
  from: number[]
  to: number[]
}

const isAscii = (text: string): boolean => {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 127) return false
  return true
}

const fold = (text: string, mapped: boolean): Folded => {
  if (!mapped && isAscii(text)) return { text: text.toLowerCase(), from: [], to: [] }
  const from: number[] = []
  const to: number[] = []
  // Pieces, joined at the end: the last one may still change (a mark that makes a letter).
  const out: string[] = []
  let base = ''
  let at = 0
  for (const ch of text) {
    const start = at
    at += ch.length
    const code = ch.charCodeAt(0)
    if (code < 128) {
      base = ch.toLowerCase()
      out.push(base)
      if (mapped) {
        from.push(start)
        to.push(at)
      }
      continue
    }
    for (let part of partsOf(ch)) {
      if (MARK.test(part)) {
        const last = out.length - 1
        if (omitted(part, base)) {
          if (mapped && to.length) to[to.length - 1] = at
          continue
        }
        // A mark that makes another letter (`й`, `が`) stays one with it, so that the letter
        // without it (`и`, `か`) does not match its first half.
        const composed = last >= 0 ? (out[last]! + part).normalize('NFC') : ''
        if (last >= 0 && composed.length === out[last]!.length) {
          out[last] = composed
          if (mapped) to[to.length - 1] = at
          continue
        }
      } else if (FORMAT.test(part)) {
        continue
      } else {
        part = STROKES[part] ?? part
        base = part
      }
      out.push(part)
      if (mapped) {
        for (let i = 0; i < part.length; i++) {
          from.push(start)
          to.push(at)
        }
      }
    }
  }
  return { text: out.join(''), from, to }
}

/** A text as it is matched: case, the forms of a character and left-out accents folded away. */
export const foldText = (text: string): string => fold(text, false).text

/** The words of a query, folded, each once: all of them have to be found. */
export const searchTerms = (query: string): string[] => {
  const words = query
    .slice(0, MAX_TERMS * MAX_TERM)
    .split(/\s+/u)
    .map((w) => foldText(w).slice(0, MAX_TERM))
    .filter(Boolean)
  return [...new Set(words)].slice(0, MAX_TERMS)
}

/** Ranges in order, what overlaps or touches made one. */
const merged = (ranges: [number, number][]): TextRange[] => {
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const out: [number, number][] = []
  for (const [s, e] of ranges) {
    const last = out[out.length - 1]
    if (last && s <= last[1]) last[1] = Math.max(last[1], e)
    else out.push([s, e])
  }
  return out
}

/** Where the terms of a query are in a text, and which of them are there at all. */
export interface TermMatches {
  /** In the original text, in order, none overlapping another. */
  ranges: TextRange[]
  /** For each term, whether the text holds it. */
  found: boolean[]
}

export const findTerms = (text: string, terms: readonly string[]): TermMatches => {
  const found = terms.map(() => false)
  if (!terms.length || !text) return { ranges: [], found }
  // A first look without the map: most texts hold none of it.
  const plain = foldText(text)
  if (!terms.some((t) => plain.includes(t))) return { ranges: [], found }
  const folded = fold(text, true)
  const ranges: [number, number][] = []
  terms.forEach((term, i) => {
    let at = folded.text.indexOf(term)
    // Counted for each word: a common one must not leave a rare one unlooked for.
    for (let places = 0; at >= 0 && places < MAX_HITS; places++) {
      found[i] = true
      ranges.push([folded.from[at]!, folded.to[at + term.length - 1]!])
      at = folded.text.indexOf(term, at + term.length)
    }
  })
  return { ranges: merged(ranges), found }
}

/** `ranges` cut to `[start, end)` of the same text and counted from `start`. */
export const rangesWithin = (
  ranges: readonly TextRange[],
  start: number,
  end: number,
): TextRange[] =>
  ranges
    .filter(([s, e]) => e > start && s < end)
    .map(([s, e]) => [Math.max(s, start) - start, Math.min(e, end) - start])

/** A text in pieces, in order, each said to be marked or not: what a view draws. */
export const highlightParts = (
  text: string,
  ranges: readonly TextRange[],
): { text: string; mark: boolean }[] => {
  const out: { text: string; mark: boolean }[] = []
  let at = 0
  for (const [s, e] of ranges) {
    const start = Math.max(at, Math.min(s, text.length))
    const end = Math.max(start, Math.min(e, text.length))
    if (start > at) out.push({ text: text.slice(at, start), mark: false })
    if (end > start) out.push({ text: text.slice(start, end), mark: true })
    at = end
  }
  if (at < text.length) out.push({ text: text.slice(at), mark: false })
  return out
}

/** A place in `text` that splits no character: not inside a surrogate pair or before a mark. */
const boundary = (text: string, at: number): number => {
  let i = Math.max(0, Math.min(at, text.length))
  while (i > 0 && i < text.length) {
    const code = text.charCodeAt(i)
    if (!(code >= 0xdc00 && code <= 0xdfff) && !MARK.test(text[i]!)) break
    i--
  }
  return i
}

/**
 * The line shown for a place found in a text: some of what is before the first mark, more of what
 * is after it, line breaks and runs of spaces as one space, `…` where the text goes on.
 */
export const snippetOf = (
  text: string,
  ranges: readonly TextRange[],
  { before = 32, after = 72 }: { before?: number; after?: number } = {},
): SearchSnippet => {
  const [first, firstEnd] = ranges[0] ?? [0, 0]
  let start = boundary(text, first - before)
  let end = boundary(text, Math.max(firstEnd, first) + after)
  // Whole words where one begins or ends near the edge; a few characters short of the text's own
  // start or end are not left out.
  if (start <= 8) start = 0
  else {
    const space = /\s/u.exec(text.slice(start, Math.min(first, start + 16)))
    if (space) start += space.index + 1
  }
  if (end >= text.length - 8) end = text.length
  else {
    const tail = Math.max(firstEnd, end - 16)
    const spaces = [...text.slice(tail, end).matchAll(/\s/gu)]
    if (spaces.length) end = tail + spaces[spaces.length - 1]!.index
  }
  let out = start > 0 ? '…' : ''
  // Where each unit of the window lands in the line.
  const at = new Int32Array(end - start + 1)
  let gap = false
  for (let i = start; i < end; i++) {
    const c = text[i]!
    if (/\s/u.test(c)) {
      at[i - start] = out.length
      gap = out.length > 0 && out !== '…'
      continue
    }
    if (gap) out += ' '
    gap = false
    at[i - start] = out.length
    out += c
  }
  at[end - start] = out.length
  if (end < text.length) out += '…'
  const marked = rangesWithin(ranges, start, end).map(
    ([s, e]) => [at[s]!, at[e - 1]! + 1] as TextRange,
  )
  return { text: out, ranges: marked }
}

const FENCE = /^\s*(`{3,}|~{3,})/
/** A table's `|---|` line and a rule: nothing of them is read. */
const SHAPE_ONLY = /^(?:(?:\|\s*)?:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?|([-*_])(?:\s*\1){2,})$/
/** A link or a picture: its words stay, the address does not. */
const LINK =
  /!?\[([^[\]]*)\]\(\s*(?:<[^<>]*>|(?:[^()\s]|\([^()\s]*\))*)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g
/** A code span: what is in it is read as written. */
const CODE_SPAN = /(`+)([^`]+)\1/g

/** `\*` is an asterisk that is read, not a mark: set aside while the marks are taken out. */
const ESCAPED = /\\([!-/:-@[-`{-~])/g
const SET_ASIDE = /[\uE000-\uE07F]/g

const proseOf = (text: string): string =>
  text
    .replace(ESCAPED, (_, mark: string) => String.fromCharCode(0xe000 + mark.charCodeAt(0)))
    .replace(LINK, '$1')
    .replace(/<(https?:\/\/[^<>\s]+)>/g, '$1')
    .replace(/\*\*+|~~/g, '')
    // One `*` or `_` that opens or closes a word (not the one of `2*3` or `snake_case`).
    .replace(/(?<![\p{L}\p{N}*])\*(?=[^\s*])|(?<=[^\s*])\*(?![\p{L}\p{N}*])/gu, '')
    .replace(/(?<![\p{L}\p{N}])_+(?=[^\s_])|(?<=[^\s_])_+(?![\p{L}\p{N}])/gu, '')
    .replace(SET_ASIDE, (mark) => String.fromCharCode(mark.charCodeAt(0) - 0xe000))

const lineOf = (line: string): string => {
  const words = line
    .replace(/^\s{0,3}(?:(?:#{1,6}(?=\s)|>)\s*)+/, '')
    .replace(/^\s*(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?/, '')
  const row = /^\s*\|/.test(words) ? words.replace(/(?<!\\)\|/g, ' ').trim() : words
  let out = ''
  let at = 0
  for (const code of row.matchAll(CODE_SPAN)) {
    out += proseOf(row.slice(at, code.index)) + code[2]
    at = code.index + code[0].length
  }
  return out + proseOf(row.slice(at))
}

/**
 * What a person reads of a Markdown text, near enough to search it: the words, without the marks
 * that only shape them and without the addresses behind the links.
 */
export const visibleTextOf = (markdown: string): string => {
  const out: string[] = []
  let fence: string | undefined
  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const marks = FENCE.exec(line)?.[1]
    if (fence !== undefined) {
      if (marks && marks[0] === fence[0] && marks.length >= fence.length) fence = undefined
      else out.push(line)
    } else if (marks) fence = marks
    else if (!SHAPE_ONLY.test(line.trim())) out.push(lineOf(line))
  }
  return out
    .join('\n')
    .replace(/\n{2,}/g, '\n')
    .trim()
}
