/**
 * Whether what was said in the call was said to the bot. A SECURITY BOUNDARY: words that were not
 * are never answered and start nothing. The model is told the same rule, but it is decided here, on
 * the transcript, in code.
 *
 * Said to the bot: its name is in it, or it began while the bot was speaking or shortly after (the
 * exchange goes on). Speech recognition mangles names and writes them in the call's alphabet, so
 * they are compared by sound, roughly. It errs towards answering: a false "yes" costs a needless
 * answer, and what the bot can do at all is what the server's operator connected.
 */

const CYRILLIC: Record<string, string> = {
  ...{ а: 'a', б: 'b', в: 'v', г: 'g', ґ: 'g', д: 'd', е: 'e', ё: 'e', є: 'e', ж: 'j', з: 'z' },
  ...{ и: 'i', і: 'i', ї: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r' },
  ...{ с: 's', т: 't', у: 'u', ў: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh' },
  ...{ ъ: '', ы: 'i', ь: '', э: 'e', ю: 'iu', я: 'ia' },
}
const GREEK: Record<string, string> = {
  ...{ α: 'a', β: 'v', γ: 'g', δ: 'd', ε: 'e', ζ: 'z', η: 'i', θ: 'th', ι: 'i', κ: 'k', λ: 'l' },
  ...{ μ: 'm', ν: 'n', ξ: 'ks', ο: 'o', π: 'p', ρ: 'r', σ: 's', ς: 's', τ: 't', υ: 'i', φ: 'f' },
  ...{ χ: 'h', ψ: 'ps', ω: 'o' },
}

/** A word by its sound: Latin letters, those that are confused written the same way. `short`: a
 *  doubled letter stays. */
export const soundOf = (word: string, short = false): string => {
  const plain = [...word.normalize('NFKC').toLowerCase()]
    .map((letter) => CYRILLIC[letter] ?? letter)
    .join('')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
  return [...plain]
    .map((letter) => GREEK[letter] ?? letter)
    .join('')
    .replace(/dj|dzh|dg(?=[ei])/g, 'j')
    .replace(/ph/g, 'f')
    .replace(/ch|sch/g, 'C')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/ck|c|q/g, 'k')
    .replace(/C/g, 'ch')
    .replace(/x/g, 'ks')
    .replace(/w/g, 'v')
    .replace(/z/g, 's')
    .replace(/y|ee/g, 'i')
    .replace(/(.)\1+/g, short ? '$&' : '$1')
}

/** Letters to change, add, drop or swap; more than `max` is not counted out. */
const distance = (a: string, b: string, max: number): number => {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let before: number[] = []
  let last = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i]
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1
      row[j] = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + same)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        row[j] = Math.min(row[j]!, before[j - 2]! + 1)
      }
    }
    before = last
    last = row
  }
  return last[b.length]!
}

/** The shorter a name, the more of the language is one letter off: "nova" and "now". */
const soundsLike = (said: string, name: string): boolean => {
  if (name.length < 4) return said === name
  // Only another vowel, and not at the end: "новый" is not "Nova".
  if (name.length === 4) {
    if (said.at(-1) !== name.at(-1)) return false
    const consonants = (s: string): string => s.replace(/[aeiou]/g, '.')
    return consonants(said) === consonants(name) && distance(said, name, 1) <= 1
  }
  const slack = name.length < 7 ? 1 : 2
  return distance(said, name, slack) <= slack
}

const wordsOf = (text: string): string[] =>
  text.normalize('NFKC').match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
/** Written without spaces between words. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u

/** Too short for anything but an exact match. */
export const isShort = (name: string): boolean =>
  !UNSPACED.test(name) && wordsOf(name).join('').length < 4

/** Whether one of `names` (the bot's, and other spellings of it) is in `text`. */
export const namesIt = (text: string, names: readonly string[]): boolean => {
  const heard = wordsOf(text).map((word) => soundOf(word))
  return names.some((name) => {
    if (UNSPACED.test(name)) return text.normalize('NFKC').includes(name.normalize('NFKC'))
    const count = wordsOf(name).length
    // "all" is not "Al", "mix" is not "Max".
    if (isShort(name)) {
      const exact = soundOf(wordsOf(name).join(''), true)
      if (!exact) return false
      const words = wordsOf(text).map((word) => soundOf(word, true))
      return words.some((_, at) => words.slice(at, at + count).join('') === exact)
    }
    const sound = wordsOf(name)
      .map((word) => soundOf(word))
      .join('')
    if (!sound) return false
    return heard.some((_, at) => {
      // As many words as it has, fewer run together, or - a longer one - one heard as two: "add a"
      // is not "Ada".
      for (let n = 1; n <= count + (sound.length < 6 ? 0 : 1); n += 1) {
        const said = heard.slice(at, at + n).join('')
        if (n > count ? said === sound : soundsLike(said, sound)) return true
      }
      return false
    })
  })
}

export interface Address {
  /** Somebody began to speak at this moment. */
  began(id: string, at: number): void
  /** What they said: true when it was said to the bot. Asked once per utterance. */
  isForBot(id: string, text: string, now: number): boolean
  /** The bot began or stopped being heard. `opens`: others may go on without the name after it. */
  speaking(on: boolean, now: number, opens: boolean): void
  /** Whether something may be started now: it was asked for a moment ago. */
  mayAct(now: number): boolean
}

export interface AddressOptions {
  names: readonly string[]
  /** How long after the bot fell silent the exchange goes on. */
  exchangeMs: number
}

/** The model calls a function within seconds of the words it answers. */
export const ACT_WITHIN_MS = 30_000

export const createAddress = ({ names, exchangeMs }: AddressOptions): Address => {
  let speaking = false
  /** The exchange goes on until then. */
  let openUntil = -Infinity
  let askedAt = -Infinity
  const inExchange = new Map<string, boolean>()
  return {
    began(id, at) {
      inExchange.set(id, speaking || at <= openUntil)
    },
    isForBot(id, text, now) {
      const open = inExchange.get(id) ?? false
      inExchange.delete(id)
      const said = open || namesIt(text, names)
      if (said) askedAt = now
      return said
    },
    speaking(on, now, opens) {
      speaking = on && opens
      if (!on && opens) openUntil = now + exchangeMs
    },
    mayAct: (now) => now - askedAt <= ACT_WITHIN_MS,
  }
}
