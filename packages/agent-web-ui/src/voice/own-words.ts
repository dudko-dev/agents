/**
 * What of the person's OWN words a background task may be given. A SECURITY BOUNDARY: a voice model
 * mishears, invents, and reads texts of others, so its account of what the person wants is never an
 * order. A task's order is what the person said; the model's text only picks which part of it is that
 * task's, and claims that part: one part is never given twice. Of that text nothing but words the
 * person said goes on - an address, a link, a number or a name that a page wrote cannot. No words,
 * no task.
 */

export interface TakenWords {
  /** The order: the person's words, all of what they said at once. */
  text: string
  /** Heard just before, and nothing shows that it was said to the agent: no order. */
  before?: string
  /**
   * Which part of `text` is this task's: words of `text`, picked by the model; absent when all of it
   * is.
   */
  pointer?: string
  /** In the person's own words, what was asked of this task. */
  part: string
  /** The parts of the other tasks that got these words, picked in the same way. */
  others: () => string[]
  /** The task `id` has them. Until then they are held for it: nothing else gets them. */
  given: (id: string) => void
  /** It did not start: they are free again. */
  back: () => void
}

export interface RefusedWords {
  /**
   * `none`: nothing new was said. `given`: a task has that part. `unlike`: the model's text has
   * nothing of what they said.
   */
  refused: 'none' | 'given' | 'unlike'
  /** The model was told so: the next such text gets all that is left of these words. */
  told?: () => void
}

export interface OwnWords {
  /** The owner said something. */
  heard: (text: string) => void
  /** How many times so far: whether something was said since a moment. */
  heardCount: () => number
  /**
   * Words from here on are apart from those before, whose call may still be on its way. How many
   * such groups there were.
   */
  mark: () => number
  /** The words before the last mark are gone: their call did not come. */
  forget: () => void
  /** The latest words are gone. */
  latestGone: () => void
  /** Tasks were stopped on the latest words: what names one of them is no request any more. */
  stopped: (titles: readonly string[]) => void
  /** The words no task has any of were not said to the agent. */
  overheard: () => void
  /** The words for a new task or, with `task`, for one that goes. */
  take: (pointer: unknown, task?: string) => TakenWords | RefusedWords
  /** All of the latest words, once, if they came after that `mark`: an answer to a question. */
  answer: (mark: number) => { text: string; given: () => void } | undefined
  /** What the latest words are, or '': an answer to a question is none ("stop" may be an option). */
  latest: () => string
  /** The latest words asked for something that is not a stop. */
  used: () => void
  /** The person has spoken since a call last used their words, and not all of it is a task's. */
  fresh: () => boolean
  /** Some of what they said is no task's. */
  left: () => boolean
}

interface Claim {
  /** Which words of the group. */
  words: Set<number>
  /** '' while it is not known. */
  task: string
  /** By a new task, or by a correction of one that goes. */
  start: boolean
  pointer: string
}

interface Said {
  text: string
  /** Where each utterance in it begins. */
  starts: number[]
  closed: boolean
  used: boolean
  /** They answered a question. */
  answer?: boolean
  /** The model was told once to use the words that were said. */
  told?: boolean
  claims: Claim[]
}

interface Word {
  word: string
  from: number
  to: number
  /** Not a little word that any sentence has ("the", "to"). */
  telling: boolean
}

/** Of the languages that write short words small; one it lacks makes a repeated part look new. */
const LITTLE = new Set(
  (
    'a an the to of in on at by for and or but not no is are was be am i me my we us our you he him ' +
    'she her it its do did has had can may if as so up out off via too ' +
    'и а но в во на по к ко с со у о об от до из за не ни да то это я мы ты вы он она оно мне мой моя ' +
    'мою его ее их им ей нам вас вам нас бы же ли как что для при про под над без вот еще та те тот эту ' +
    'і й є з зі із та це ти ви він що як від або ще ' +
    'der die das den dem des ein und zu zum zur von vom mit für bei ist es ich du er sie wir ihr mir ' +
    'dir im am auf aus ' +
    'el la los las un una y e o u de del al en con por su sus mi tu te se lo le que si ' +
    'les une du et ou à au aux par sur mon ma mes ta tes sa ses je il ne pas qui ' +
    'gli di da dal nel ad ed per ti ci che non è é os um uma do dos das em no na com não ' +
    'w ze od po się ve bir bu ile'
  ).split(' '),
)

const POINTER_CHARS = 300

/** Languages written without spaces: a run of letters is not one word. */
const UNSPACED = /[\p{sc=Han}\p{sc=Hira}\p{sc=Kana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmr}\p{sc=Mymr}]/u

export const wordsOf = (text: string): Word[] => {
  const words = [...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].flatMap(({ 0: run, index }) => {
    const parts =
      UNSPACED.test(run) && typeof Intl.Segmenter === 'function'
        ? [...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(run)]
        : [{ segment: run, index: 0 }]
    return parts.map(({ segment, index: at }) => ({
      // Accents and "ё" are written or not, as the recognition likes.
      word: segment.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase(),
      from: index + at,
      to: index + at + segment.length,
      telling: !(/^\p{Lu}?\p{Ll}*$/u.test(segment) && LITTLE.has(segment.toLowerCase())),
    }))
  })
  // "Do it": then they are all there is.
  return words.some((w) => w.telling) ? words : words.map((w) => ({ ...w, telling: true }))
}

/** The same word, in another form too: "отправь", "отправить"; "report", "reports". */
export const isSameWord = (a: string, b: string): boolean => {
  if (a === b) return true
  // 1500 is not 15000.
  if (/\p{N}/u.test(a + b)) return false
  const [short, long] = a.length < b.length ? [a, b] : [b, a]
  let same = 0
  while (same < short.length && short[same] === long[same]) same++
  if (same === short.length) return same > 3 && long.length - same < 4
  return same > 3 && same >= short.length * 0.7
}

/** One line, cut. */
const noteOf = (text: string): string => {
  const line = text.replace(/[\p{C}\p{Z}\s]+/gu, ' ').trim()
  return line.length <= POINTER_CHARS
    ? line
    : `${Array.from(line.slice(0, POINTER_CHARS)).slice(0, -1).join('')}…`
}

/** Where in `words` one of the model's was said: that very word, else another form of it. */
const placesOf = (words: Word[], { word }: Word): number[] => {
  const where = (same: (w: Word) => boolean) => words.flatMap((w, i) => (same(w) ? [i] : []))
  const exact = where((w) => w.word === word)
  return exact.length ? exact : where((w) => isSameWord(w.word, word))
}

/**
 * `judged`: all that comes here was said to the agent. Else only what the model points at, or what
 * calls the agent (`isCalled`), or the newest utterance, is an order.
 */
export const createOwnWords = (
  options: { judged?: boolean; isCalled?: (text: string) => boolean } = {},
): OwnWords => {
  let said: Said[] = []
  let groups = 0
  let count = 0
  const last = (): Said | undefined => said[said.length - 1]

  /** Where in `words` the pointer is said word for word, each time it is. */
  const quotes = (words: Word[], pointer: Word[]): number[][] =>
    pointer.length
      ? words.flatMap((_, i) =>
          pointer.every(({ word }, k) => words[i + k]?.word === word)
            ? [pointer.map((_, k) => i + k)]
            : [],
        )
      : []

  const isLeft = (s: Said): boolean =>
    !s.claims.length ||
    wordsOf(s.text).some((w, i) => w.telling && !s.claims.some((c) => c.words.has(i)))

  const claim = (
    s: Said,
    words: Word[],
    mine: number[],
    at: number | undefined,
    /** Places in `words`, in the order of the model's text. */
    picked: number[],
    task: string | undefined,
  ): TakenWords => {
    let begins = 0
    if (!options.judged) {
      const utterances = s.starts.map((from, i) => ({ from, to: s.starts[i + 1] }))
      const named = utterances
        .filter(({ from, to }) => options.isCalled?.(s.text.slice(from, to)))
        .at(-1)?.from
      const quoted =
        at === undefined ? undefined : s.starts.filter((from) => from <= words[at].from).at(-1)
      begins =
        named !== undefined && quoted !== undefined
          ? Math.min(named, quoted)
          : (quoted ?? named ?? s.starts.at(-1)!)
    }
    const text = s.text.slice(begins).trim()
    const before = s.text.slice(0, begins).trim()
    // Only words of the person's, as they said them: nothing the model wrote itself.
    const quote = picked.length > 0 && picked.every((i, k) => i === picked[0] + k)
    const note = noteOf(
      quote
        ? s.text.slice(Math.max(begins, words[picked[0]].from), words[picked.at(-1)!].to)
        : picked
            .filter((i) => words[i].from >= begins)
            .map((i) => s.text.slice(words[i].from, words[i].to))
            .join(' '),
    )
    const mark: Claim = {
      words: new Set(mine),
      task: task ?? '',
      start: task === undefined,
      pointer: note,
    }
    s.claims.push(mark)
    const all = words.every((w, i) => w.from < begins || mark.words.has(i))
    const pointer = all ? '' : note
    return {
      text,
      ...(before ? { before } : {}),
      ...(pointer ? { pointer } : {}),
      part: pointer || text,
      others: () =>
        s.claims
          .filter((c) => c.pointer && c.task !== (task ?? null))
          // (One correction may be for several tasks.)
          .filter((c) => [...c.words].some((i) => !mark.words.has(i)))
          .map((c) => c.pointer),
      given: (id) => void (mark.task = id),
      back: () => void (s.claims = s.claims.filter((c) => c !== mark)),
    }
  }

  return {
    heard(text) {
      count += 1
      const s = last()
      // What is not known to be said to the agent does not join words that a task has.
      if (!s || s.closed || (!options.judged && s.claims.length)) {
        if (s) s.closed = true
        groups += 1
        said.push({ text, starts: [0], closed: false, used: false, claims: [] })
      } else {
        s.starts.push(s.text.length + 1)
        s.text += ` ${text}`
        s.used = false
      }
    },
    heardCount: () => count,
    forget() {
      said = said.filter((s) => !s.closed)
    },
    latestGone: () => void said.pop(),
    stopped(titles) {
      const s = last()
      const named = titles.flatMap(wordsOf).filter((w) => w.telling)
      const mine = wordsOf(s?.text ?? '').flatMap(({ word }, i) =>
        named.some((w) => isSameWord(w.word, word)) ? [i] : [],
      )
      if (mine.length) s!.claims.push({ words: new Set(mine), task: '', start: true, pointer: '' })
    },
    overheard() {
      said = said.filter((s) => s.claims.length)
    },
    take(pointer, task) {
      const wanted = wordsOf(typeof pointer === 'string' ? noteOf(pointer) : '')
      // A task that goes may be told what another one was, but not what another one does.
      const taken = (s: Said, i: number) =>
        s.claims.some((c) => c.words.has(i) && (task === undefined || c.start || c.task === task))
      let given = false
      for (const s of [...said].reverse()) {
        const words = wordsOf(s.text)
        for (const quote of quotes(words, wanted)) {
          if (quote.some((i) => words[i].telling && !taken(s, i)))
            return claim(s, words, quote, quote[0], quote, task)
          given ||= quote.some((i) => words[i].telling)
        }
      }
      if (given) return { refused: 'given' }
      const s = last()
      const words = wordsOf(s?.text ?? '')
      if (!s || !words.length) return { refused: 'none' }
      const free = (i: number) => words[i].telling && !taken(s, i)
      const like = wanted.map((w) => placesOf(words, w))
      const mine = [...new Set(like.flat())]
      if (mine.some(free)) {
        const picked = like.flatMap(([first]) => (first === undefined ? [] : [first]))
        return claim(s, words, mine, undefined, picked, task)
      }
      const left = [...words.keys()].filter((i) => !taken(s, i))
      if (mine.some((i) => words[i].telling) || !left.some(free)) return { refused: 'given' }
      // Nothing in it tells which part it is. Told so once, the model gets what is left of them, and
      // the note is the app's: all of that.
      if (!s.told) return { refused: 'unlike', told: () => void (s.told = true) }
      return claim(s, words, left, undefined, left, task)
    },
    mark() {
      const s = last()
      if (s) s.closed = true
      return groups
    },
    answer(mark) {
      const s = last()
      if (!s || groups <= mark || s.claims.length) return undefined
      return {
        text: s.text,
        given: () => {
          s.answer = true
          const words = new Set(wordsOf(s.text).keys())
          s.claims.push({ words, task: '', start: true, pointer: '' })
        },
      }
    },
    latest() {
      const s = last()
      return s && !s.answer ? s.text : ''
    },
    used() {
      const s = last()
      if (s) s.used = true
    },
    fresh: () => {
      const s = last()
      return !!s && !s.used && isLeft(s)
    },
    left: () => said.some(isLeft),
  }
}
