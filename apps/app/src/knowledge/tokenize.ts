/**
 * The words of a text as the search index keeps them. Pure, no imports: the index's worker and
 * the tests run the same code.
 *
 * - **Words**: the browser's word segmentation (`Intl.Segmenter`, word granularity, any language -
 *   no locale is assumed), or, where there is none, runs of letters, marks and digits. Which one is
 *   part of the tokenizer's id (`TOKENIZER_ID`): an index made by the other is built again.
 * - **Case and diacritics folded**: NFKC (full-width letters, ligatures), lower case, then the
 *   combining accents of Latin, Greek and Cyrillic (U+0300-036F), Arabic's tashkeel and Hebrew's
 *   points removed - "Café" is "cafe", "Ёлка" is "елка", "Ελλάδα" is "ελλαδα", "أحمد" is "احمد" - and a
 *   few letters that do not decompose (ß, æ, œ, ø, đ, ł, ı, þ, ς). Matching gets wider, never
 *   narrower: "мои" also finds "мой".
 * - **Scripts written without spaces** (Han, Hiragana, Katakana, Hangul, Thai, Lao, Khmer,
 *   Myanmar): overlapping BIGRAMS of each run (a lone character is itself), with or without a
 *   segmenter. A dictionary segmenter splits a query differently from the same words inside a
 *   document ("京都" alone, "東京都" in the text), so its words would miss; bigrams match any
 *   substring of two characters or more, at the price of a larger index and some matches that are
 *   not words ("京都" inside "東京都").
 * - **No stemming** (no language is assumed): "garden" does not find "gardens", and an inflected
 *   language loses most (Russian "сад" / "саду" / "садом"). `prefixTerms` softens it on the query
 *   side: a query word of 4 letters or more also matches the words it begins, at a lower weight.
 * - Apostrophes split words ("l'école" is "l" and "ecole"); a token of one letter is dropped (not
 *   a digit, not one character of a script without spaces); a very long token is cut.
 */

/** The tokenizer's version: a change of what a text's tokens are must change it (the index is built again). */
export const TOKENIZER_VERSION = 1

/** A token longer than this many characters is cut to it (a hash, a base64 run). */
export const MAX_TOKEN_CHARS = 48

type Segmenter = {
  segment(text: string): Iterable<{ segment: string; index: number; isWordLike?: boolean }>
}

const segmenter: Segmenter | undefined = (() => {
  try {
    const Ctor = (Intl as unknown as { Segmenter?: new (l?: string, o?: object) => Segmenter })
      .Segmenter
    return Ctor ? new Ctor(undefined, { granularity: 'word' }) : undefined
  } catch {
    return undefined
  }
})()

/** Whether this browser's word segmentation is used (else the fallback). */
export const HAS_SEGMENTER = segmenter !== undefined

/** What the index is keyed on: a stored index made by another tokenizer is built again. */
export const tokenizerId = (withSegmenter = HAS_SEGMENTER): string =>
  `t${TOKENIZER_VERSION}-${withSegmenter ? 'seg' : 'basic'}`

export const TOKENIZER_ID = tokenizerId()

// The scripts written without spaces between words (with the marks and the prolonged sound mark
// their runs carry).
const NO_SPACE =
  /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u
const NO_SPACE_RUN =
  /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]+/gu
// Combining accents (Latin, Greek, Cyrillic), Arabic tashkeel and the superscript alef, the
// tatweel, Hebrew points.
const MARKS =
  /[\u0300-\u036f\u0610-\u061a\u064b-\u065f\u0670\u0640\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7]/g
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
const WORD_FALLBACK = /[\p{L}\p{M}\p{N}]+/gu
const FORMAT = /\p{Cf}/gu
const DIGIT = /\p{N}/u
const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u

/** One text as it is matched: case and diacritics folded (see the module's comment). */
export const foldText = (text: string): string =>
  text
    // Format characters (zero-width, text direction, the soft hyphen) are not part of a word.
    .replace(FORMAT, '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(SPECIAL, (c) => LETTERS[c] ?? c)
    .normalize('NFD')
    .replace(MARKS, '')
    .normalize('NFC')

/** A token with where it is in the text (UTF-16 offsets of the ORIGINAL text). */
export interface TokenSpan {
  token: string
  start: number
  end: number
}

const cut = (token: string): string => {
  const chars = [...token]
  return chars.length > MAX_TOKEN_CHARS ? chars.slice(0, MAX_TOKEN_CHARS).join('') : token
}

/** A word of a script with spaces: folded, split at apostrophes, filtered. */
const pushWord = (out: TokenSpan[], word: string, start: number): void => {
  let at = 0
  for (const part of word.split(APOSTROPHES)) {
    const from = start + at
    at += part.length + 1
    if (!part) continue
    const token = foldText(part)
    if (!HAS_LETTER_OR_DIGIT.test(token)) continue
    // One letter is noise ("a", "и", "l'"); one digit is not.
    if ([...token].length === 1 && !DIGIT.test(token)) continue
    out.push({ token: cut(token), start: from, end: from + part.length })
  }
}

/** A run of a script without spaces: its bigrams (one character alone is itself). */
const pushRun = (out: TokenSpan[], run: string, start: number): void => {
  const chars: { c: string; at: number; end: number }[] = []
  let at = start
  for (const c of run) {
    chars.push({ c: foldText(c), at, end: at + c.length })
    at += c.length
  }
  if (chars.length === 1) {
    out.push({ token: chars[0].c, start, end: at })
    return
  }
  for (let i = 0; i + 1 < chars.length; i++)
    out.push({ token: chars[i].c + chars[i + 1].c, start: chars[i].at, end: chars[i + 1].end })
}

/** The words of a stretch of text with spaces (no run of a script without them inside). */
const pushWords = (out: TokenSpan[], text: string, start: number, withSegmenter: boolean): void => {
  if (!text) return
  if (withSegmenter && segmenter) {
    for (const s of segmenter.segment(text))
      if (s.isWordLike !== false && HAS_LETTER_OR_DIGIT.test(s.segment))
        pushWord(out, s.segment, start + s.index)
    return
  }
  for (const m of text.matchAll(WORD_FALLBACK)) pushWord(out, m[0], start + m.index)
}

/**
 * The tokens of `text` with their places. `withSegmenter: false` is the fallback, as a browser
 * without `Intl.Segmenter` makes it (the tests use it to compare both).
 */
export const tokenSpans = (text: string, withSegmenter = HAS_SEGMENTER): TokenSpan[] => {
  const out: TokenSpan[] = []
  if (!NO_SPACE.test(text)) {
    pushWords(out, text, 0, withSegmenter)
    return out
  }
  let last = 0
  for (const m of text.matchAll(NO_SPACE_RUN)) {
    pushWords(out, text.slice(last, m.index), last, withSegmenter)
    pushRun(out, m[0], m.index)
    last = m.index + m[0].length
  }
  pushWords(out, text.slice(last), last, withSegmenter)
  return out
}

/** The tokens of `text`, in order (repeats kept). */
export const tokenize = (text: string, withSegmenter = HAS_SEGMENTER): string[] =>
  tokenSpans(text, withSegmenter).map((s) => s.token)

/** The distinct tokens of a query, in order, at most `max`. */
export const queryTerms = (query: string, max: number): string[] =>
  [...new Set(tokenize(query)).values()].slice(0, max)

/** Whether a query word may also match the words it begins (`prefixTerms`): 4 letters or more of a script with spaces. */
export const expandsAsPrefix = (term: string): boolean =>
  [...term].length >= 4 && !NO_SPACE.test(term)
