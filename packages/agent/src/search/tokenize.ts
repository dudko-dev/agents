// The words of a text as the search index keeps them: the storage contract's base rule, tokenizer
// id `t1-basic` (packages/agent-protocol/storage/README.md, "Search"). The app's own tokenizer
// (apps/app/src/knowledge/tokenize.ts) gives these words when its browser has no word segmenter; a
// test compares the two. Node has a segmenter, but its words depend on the ICU version, so it is
// not used. Pure, no imports.

/** The tokenizer's version: a change of what a text's words are must change it. */
export const TOKENIZER_VERSION = 1

/** What an index is keyed on: one made by another tokenizer is built again. */
export const TOKENIZER_ID = `t${TOKENIZER_VERSION}-basic`

/** A word longer than this many characters (code points) is cut to it. */
export const MAX_TOKEN_CHARS = 48

// The scripts written without spaces between words (with the marks their runs carry).
const NO_SPACE =
  /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u
const NO_SPACE_RUN =
  /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]+/gu
// Combining accents (Latin, Greek, Cyrillic), Arabic tashkeel and the superscript alef, the
// tatweel, Hebrew points.
const MARKS =
  /[\u0300-\u036f\u0610-\u061a\u064b-\u065f\u0670\u0640\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7]/g
// The letters that do not decompose.
const LETTERS: Record<string, string> = {
  ß: 'ss',
  æ: 'ae',
  œ: 'oe',
  ø: 'o',
  đ: 'd',
  ð: 'd',
  ł: 'l',
  ı: 'i',
  þ: 'th',
  ħ: 'h',
  ς: 'σ',
}
const SPECIAL = /[ßæœøđðłıþħς]/g
const APOSTROPHES = /['’ʼ‘`´]/
const WORD = /[\p{L}\p{M}\p{N}]+/gu
const FORMAT = /\p{Cf}/gu
const DIGIT = /\p{N}/u
const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u

/** One text as it is matched: case and diacritics folded. */
export const foldText = (text: string): string =>
  text
    .replace(FORMAT, '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(SPECIAL, (c) => LETTERS[c] ?? c)
    .normalize('NFD')
    .replace(MARKS, '')
    .normalize('NFC')

const cut = (word: string): string => {
  const chars = [...word]
  return chars.length > MAX_TOKEN_CHARS ? chars.slice(0, MAX_TOKEN_CHARS).join('') : word
}

// The words of a stretch with spaces: cut out first, then folded.
const pushWords = (out: string[], text: string): void => {
  for (const [found] of text.matchAll(WORD)) {
    for (const part of found.split(APOSTROPHES)) {
      const word = foldText(part)
      if (!HAS_LETTER_OR_DIGIT.test(word)) continue
      // One letter is noise; one digit is not.
      if ([...word].length === 1 && !DIGIT.test(word)) continue
      out.push(cut(word))
    }
  }
}

// A run of a script without spaces: its overlapping pairs (one character alone is itself).
const pushRun = (out: string[], run: string): void => {
  const chars = [...run].map(foldText)
  if (chars.length === 1) {
    out.push(chars[0])
    return
  }
  for (let i = 0; i + 1 < chars.length; i++) out.push(chars[i] + chars[i + 1])
}

/** The words of `text`, in order (repeats kept). */
export const tokenize = (text: string): string[] => {
  const out: string[] = []
  let last = 0
  for (const m of text.matchAll(NO_SPACE_RUN)) {
    pushWords(out, text.slice(last, m.index))
    pushRun(out, m[0])
    last = m.index + m[0].length
  }
  pushWords(out, text.slice(last))
  return out
}

/** The distinct words of a query, in order, at most `max`. */
export const queryTerms = (query: string, max: number): string[] =>
  [...new Set(tokenize(query))].slice(0, max)

/** Whether a query word also matches the words it begins: 4 characters or more, of a script with spaces. */
export const expandsAsPrefix = (term: string): boolean =>
  [...term].length >= 4 && !NO_SPACE.test(term)
