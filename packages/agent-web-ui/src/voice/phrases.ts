/** Letters whose plain form is no accent away. */
const PLAIN: Record<string, string> = { ø: 'o', ł: 'l', đ: 'd', ħ: 'h', ı: 'i', ß: 'ss', æ: 'ae' }

/** Words alone, small, without "please" and "the". */
const bare = (text: string): string =>
  ` ${text.normalize('NFKC').toLowerCase()} `
    // What capitals leave behind: Turkish "İ" with its dot, Greek "Σ" not at the end of a word.
    .replace(/i\u0307/g, 'i')
    .replace(/ς/g, 'σ')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .replace(/ (?:please|the)(?= )/g, '')
    .trim()

const itself = (words: string): string => words

/** "ё" is mostly written "е". */
const withoutYo = (words: string): string => words.replace(/ё/g, 'е')

/**
 * Without the accents a recognizer may leave out. In other scripts a mark makes another letter
 * ("мой" is not "мои") or a vowel.
 */
const unaccented = (words: string): string =>
  words
    .normalize('NFD')
    .replace(/([\p{sc=Latn}\p{sc=Grek}])[\u0300-\u036f]+/gu, '$1')
    .normalize('NFC')
    .replace(/[øłđħıßæ]/g, (letter) => PLAIN[letter])

/** These scripts put no spaces between words. */
const UNSPACED = /[\p{sc=Han}\p{sc=Hira}\p{sc=Kana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmr}\p{sc=Mymr}]/u
const joined = (text: string): string => text.replace(/ /g, '')

/**
 * What of `items` an utterance says. An accent may be all that tells two words apart ("Läs" and
 * "Lås", "annule" and "annulé"), so they count: only words that are written without any, and are
 * none of the phrases as they are, are looked for among the phrases without theirs.
 */
const matching = <T>(
  utterance: string,
  items: readonly T[],
  phraseOf: (item: T) => string,
  says: (said: string, phrase: string) => boolean,
): T[] => {
  const said = bare(utterance)
  if (!said) return []
  const plain = unaccented(said) === said
  for (const as of [itself, withoutYo, ...(plain ? [unaccented] : [])]) {
    const found = items.filter((item) => says(as(said), as(bare(phraseOf(item)))))
    if (found.length) return found
  }
  return []
}

const same = (said: string, phrase: string): boolean =>
  UNSPACED.test(said) ? joined(said) === joined(phrase) : said === phrase

const holds = (said: string, phrase: string): boolean =>
  UNSPACED.test(phrase)
    ? joined(said).includes(joined(phrase))
    : !!phrase && ` ${said} `.includes(` ${phrase} `)

/**
 * The options of a question that all of an utterance names: more than one when it is not clear.
 * One of the `commands` as it is written is no option without its accents: "annule" is not
 * "Annulé".
 */
export const optionsSaid = <T extends { label: string }>(
  utterance: string,
  options: readonly T[],
  commands: readonly string[],
): T[] =>
  matching(
    utterance,
    [
      ...options.map((option) => ({ option, text: option.label })),
      ...commands.map((text) => ({ option: undefined, text })),
    ],
    ({ text }) => text,
    same,
  ).flatMap(({ option }) => (option ? [option] : []))

/** Whether all of an utterance is one of the phrases. */
export const isVoicePhrase = (utterance: string, phrases: readonly string[]): boolean =>
  matching(utterance, phrases, itself, same).length > 0

/** Whether one of the phrases is in an utterance, as whole words where the script has them. */
export const hasVoicePhrase = (utterance: string, phrases: readonly string[]): boolean =>
  matching(utterance, phrases, itself, holds).length > 0

/**
 * Whether an utterance is nothing but phrases of the list, one or several of them after another:
 * "yes, send it".
 */
export const isMadeOfVoicePhrases = (utterance: string, phrases: readonly string[]): boolean => {
  const said = bare(utterance)
  if (!said) return false
  const plain = unaccented(said) === said
  return [itself, withoutYo, ...(plain ? [unaccented] : [])].some((as) => {
    const unspaced = UNSPACED.test(said)
    const units = (text: string) => (unspaced ? Array.from(joined(text)) : text.split(' '))
    const words = units(as(said))
    const known = phrases.map((phrase) => as(bare(phrase))).filter(Boolean)
    const reached = new Set([0])
    for (let from = 0; from < words.length; from++) {
      if (!reached.has(from)) continue
      for (const phrase of known) {
        const parts = units(phrase)
        if (parts.every((part, i) => words[from + i] === part)) reached.add(from + parts.length)
      }
    }
    return reached.has(words.length)
  })
}
