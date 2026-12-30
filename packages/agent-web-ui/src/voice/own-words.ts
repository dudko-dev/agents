/**
 * What of the person's OWN words a background task may be given. A SECURITY BOUNDARY: a voice model
 * mishears, invents, and reads texts of others, so its account of what the person wants never
 * reaches the agent. It only POINTS at a part of what they said, by quoting it; a text that is no
 * quote gives the task the utterances it resembles, else the newest one: never all that was heard in
 * the room. No words, no task.
 */

export interface TakenWords {
  /** The person's words for this task. */
  text: string
  /** The whole utterance `text` is a part of: a part alone may say the opposite. */
  whole?: string
  /** They were given to the task `id`: they are not given again. */
  given: (id: string) => void
}

export interface OwnWords {
  /** The owner said something, to the agent. */
  heard: (text: string) => void
  /**
   * Words from here on are apart from those before, whose call may still be on its way. How many
   * such groups there were.
   */
  mark: () => number
  /** The words before the last mark are gone: their call did not come. */
  forget: () => void
  /** The words for a new task or, with `task`, for one that goes. */
  take: (quote: unknown, task?: string) => TakenWords | undefined
  /** All of the latest words, once, if they came after that `mark`: an answer to a question. */
  answer: (mark: number) => { text: string; given: () => void } | undefined
  /** What the latest words are, or ''. */
  latest: () => string
  /** The model used the latest words for something that is not a stop. */
  used: () => void
  /** The person has spoken since a call last used their words. */
  fresh: () => boolean
}

interface Said {
  text: string
  /** Where each utterance in it begins. */
  starts: number[]
  closed: boolean
  used: boolean
  /** Which characters which task got. */
  given: { from: number; to: number; task: string }[]
}

interface Word {
  word: string
  from: number
  to: number
}

const wordsOf = (text: string): Word[] =>
  [...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].map((m) => ({
    word: m[0].normalize('NFKC').toLowerCase(),
    from: m.index,
    to: m.index + m[0].length,
  }))

export const createOwnWords = (): OwnWords => {
  let said: Said[] = []
  let groups = 0
  const last = (): Said | undefined => said[said.length - 1]

  const part = (s: Said, from: number, to: number): TakenWords => {
    const text = s.text.slice(from, to).trim()
    const begins = Math.max(...s.starts.filter((at) => at <= from))
    const whole = s.text
      .slice(
        begins,
        s.starts.find((at) => at >= to),
      )
      .trim()
    return {
      text,
      ...(wordsOf(text).length < wordsOf(whole).length ? { whole } : {}),
      given: (task) => {
        s.given.push({ from, to, task })
        s.used = true
      },
    }
  }

  return {
    heard(text) {
      const s = last()
      if (!s || s.closed) {
        groups += 1
        said.push({ text, starts: [0], closed: false, used: false, given: [] })
      } else {
        s.starts.push(s.text.length + 1)
        s.text += ` ${text}`
        s.used = false
      }
    },
    forget() {
      said = said.filter((s) => !s.closed)
    },
    take(quote, task) {
      const wanted = typeof quote === 'string' ? wordsOf(quote) : []
      // A task that goes may be told what another one was; the same words never twice.
      const taken = (s: Said) => s.given.filter((g) => task === undefined || g.task === task)
      for (const s of wanted.length ? [...said].reverse() : []) {
        const all = wordsOf(s.text)
        for (let i = 0; i + wanted.length <= all.length; i++) {
          if (!wanted.every(({ word }, k) => all[i + k].word === word)) continue
          const { from } = all[i]
          const { to } = all[i + wanted.length - 1]
          if (taken(s).every((g) => to <= g.from || from >= g.to)) return part(s, from, to)
        }
      }
      const s = last()
      if (!s) return undefined
      // Retold: from the first utterance that is half made of the model's words, else the newest.
      const about = new Set(wanted.map(({ word }) => word))
      const like = s.starts.find((at, i) => {
        const said = wordsOf(s.text.slice(at, s.starts[i + 1]))
        return said.filter(({ word }) => about.has(word)).length * 2 >= Math.max(1, said.length)
      })
      const from = Math.max(like ?? s.starts.at(-1)!, ...taken(s).map((g) => g.to))
      return wordsOf(s.text.slice(from)).length ? part(s, from, s.text.length) : undefined
    },
    mark() {
      const s = last()
      if (s) s.closed = true
      return groups
    },
    answer(mark) {
      const s = last()
      if (!s || groups <= mark || s.given.length) return undefined
      return { text: s.text, given: () => part(s, 0, s.text.length).given('') }
    },
    latest: () => last()?.text ?? '',
    used() {
      const s = last()
      if (s) s.used = true
    },
    fresh: () => last()?.used === false,
  }
}
