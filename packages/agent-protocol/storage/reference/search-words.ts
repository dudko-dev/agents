// The words of a text, written from the rules in storage/README.md ("Search"), not from the app's
// code: what a port in another language is held to by fixtures/search/words.json. Only the BASE rule
// (no word segmenter, tokenizer id `t1-basic`). The mutants (`faults`) are each a plausible
// mistake of a port; tests/search.test.ts requires the fixtures to catch every one.
//
// Written with the Unicode properties of the JavaScript regular expressions (`\p{L}` ...); a port
// uses its own library's equivalents of the SAME classes, and the fixtures tell when they differ.

export type SearchWordsFault =
  | 'noCompatibilityForm' // NFKC left out: full width letters, ligatures, "½"
  | 'noMarkRemoval' // accents, tashkeel, points are kept
  | 'noSpecialLetters' // ß, æ, ø, ł ... are kept
  | 'foldBeforeCut' // the text is folded first and then cut into words
  | 'keepOneLetter' // a word of one letter is kept
  | 'dropOneDigit' // a word of one digit is dropped too
  | 'noLongCut' // a long word is not cut
  | 'longCutInUnits' // a long word is cut at 48 UTF-16 units, not characters
  | 'noApostropheSplit' // "l'ecole" is one word
  | 'noBigrams' // a script without spaces is cut at its spaces like any other
  | 'bigramsOfOneChar' // a lone character of such a script is dropped
  | 'queryCutInCharacters' // a query is cut at 500 characters, not UTF-16 units
  | 'queryNotDistinct' // a query's words repeat
  | 'queryNoLimit' // a query has no limit of words
  | 'prefixInUnits' // "4 letters" is counted in UTF-16 units
  | 'prefixOfNoSpaceScript' // a script without spaces expands as a prefix too

export const SEARCH_WORDS_FAULTS: SearchWordsFault[] = [
  'noCompatibilityForm',
  'noMarkRemoval',
  'noSpecialLetters',
  'foldBeforeCut',
  'keepOneLetter',
  'dropOneDigit',
  'noLongCut',
  'longCutInUnits',
  'noApostropheSplit',
  'noBigrams',
  'bigramsOfOneChar',
  'queryCutInCharacters',
  'queryNotDistinct',
  'queryNoLimit',
  'prefixInUnits',
  'prefixOfNoSpaceScript',
]

const MAX_TOKEN_CHARS = 48
const MAX_QUERY_CHARS = 500
const MAX_QUERY_TERMS = 32

// The scripts written without spaces between words.
const NO_SPACE =
  /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u
const NO_SPACE_RUN =
  /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]+/gu
// Latin / Greek / Cyrillic combining accents, Arabic tashkeel + superscript alef + tatweel, Hebrew points.
const MARKS =
  /[\u0300-\u036f\u0610-\u061a\u064b-\u065f\u0670\u0640\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7]/g
const SPECIAL: Record<string, string> = {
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
const APOSTROPHES = /['’ʼ‘`´]/
const WORD = /[\p{L}\p{M}\p{N}]+/gu
const FORMAT = /\p{Cf}/gu

const length = (s: string): number => [...s].length

export const foldText = (text: string, faults: readonly SearchWordsFault[] = []): string => {
  let t = text.replace(FORMAT, '')
  if (!faults.includes('noCompatibilityForm')) t = t.normalize('NFKC')
  t = t.toLowerCase()
  if (!faults.includes('noSpecialLetters')) t = t.replace(/[ßæœøđðłıþħς]/g, (c) => SPECIAL[c] ?? c)
  if (!faults.includes('noMarkRemoval')) t = t.normalize('NFD').replace(MARKS, '').normalize('NFC')
  return t
}

const word = (out: string[], w: string, faults: readonly SearchWordsFault[]): void => {
  const parts = faults.includes('noApostropheSplit') ? [w] : w.split(APOSTROPHES)
  for (const part of parts) {
    if (!part) continue
    const token = foldText(part, faults)
    if (!/[\p{L}\p{N}]/u.test(token)) continue
    // One letter is noise; one digit is not.
    if (length(token) === 1 && !faults.includes('keepOneLetter')) {
      if (!/\p{N}/u.test(token) || faults.includes('dropOneDigit')) continue
    }
    if (faults.includes('noLongCut') || length(token) <= MAX_TOKEN_CHARS) out.push(token)
    else if (faults.includes('longCutInUnits')) out.push(token.slice(0, MAX_TOKEN_CHARS))
    else out.push([...token].slice(0, MAX_TOKEN_CHARS).join(''))
  }
}

const words = (out: string[], text: string, faults: readonly SearchWordsFault[]): void => {
  for (const m of text.matchAll(WORD)) word(out, m[0], faults)
}

export const tokenize = (text: string, faults: readonly SearchWordsFault[] = []): string[] => {
  const out: string[] = []
  if (faults.includes('noBigrams')) {
    words(out, text, faults)
    return out
  }
  if (!NO_SPACE.test(text)) {
    words(out, text, faults)
    return out
  }
  let last = 0
  for (const m of text.matchAll(NO_SPACE_RUN)) {
    words(out, text.slice(last, m.index), faults)
    const chars = [...m[0]].map((c) => foldText(c, faults))
    if (chars.length === 1) {
      if (!faults.includes('bigramsOfOneChar')) out.push(chars[0]!)
    } else for (let i = 0; i + 1 < chars.length; i++) out.push(chars[i]! + chars[i + 1]!)
    last = m.index + m[0].length
  }
  words(out, text.slice(last), faults)
  return out
}

// The words of a text as a mistake of "fold the text, then cut it" would give them.
const tokenizeFoldedFirst = (text: string, faults: readonly SearchWordsFault[]): string[] =>
  tokenize(foldText(text, faults), faults)

export const tokens = (text: string, faults: readonly SearchWordsFault[] = []): string[] =>
  faults.includes('foldBeforeCut') ? tokenizeFoldedFirst(text, faults) : tokenize(text, faults)

// A query: its first 500 UTF-16 units, the distinct words in order, at most 32.
export const queryTerms = (query: string, faults: readonly SearchWordsFault[] = []): string[] => {
  const cut = faults.includes('queryCutInCharacters')
    ? [...query].slice(0, MAX_QUERY_CHARS).join('')
    : query.slice(0, MAX_QUERY_CHARS)
  const all = tokens(cut, faults)
  const distinct = faults.includes('queryNotDistinct') ? all : [...new Set(all)]
  return faults.includes('queryNoLimit') ? distinct : distinct.slice(0, MAX_QUERY_TERMS)
}

// Whether a query word also matches the words it begins: 4 characters or more, of a script with spaces.
export const expandsAsPrefix = (term: string, faults: readonly SearchWordsFault[] = []): boolean =>
  (faults.includes('prefixInUnits') ? term.length : length(term)) >= 4 &&
  (faults.includes('prefixOfNoSpaceScript') || !NO_SPACE.test(term))
