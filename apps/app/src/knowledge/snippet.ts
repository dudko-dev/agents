import { KNOWLEDGE_LIMITS } from './limits.ts'
import { tokenSpans } from './tokenize.ts'

/**
 * What a hit shows of a file or a message: a few lines around the best match, each line cleaned
 * and cut, the whole cut. A file's text is somebody's text - it can say anything, hold control
 * characters, text-direction overrides or a line of a megabyte - so nothing of it reaches the
 * model unless it went through `cleanLine`. Pure.
 */

// Characters with no place in a line a model reads as data: C0 / C1 controls (a tab is a space),
// the soft hyphen, the Arabic letter mark, zero-width and text-direction characters, line /
// paragraph separators, the BOM, interlinear annotation marks.
const INVISIBLE =
  /[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g

/** One line as plain text: invisible and control characters gone, white space one space, cut to `max`. */
export const cleanLine = (raw: string, max: number = KNOWLEDGE_LIMITS.snippetLineChars): string => {
  const text = raw
    .slice(0, max * 8)
    .replace(/\t/g, ' ')
    .replace(INVISIBLE, '')
    .replace(/\s+/g, ' ')
    .trim()
  return [...text].length > max ? `${[...text].slice(0, max).join('')}…` : text
}

/** A title or a path as one cleaned line. */
export const cleanTitle = (raw: string): string => cleanLine(raw, KNOWLEDGE_LIMITS.maxTitleChars)

/** The best line of a text for the words: the most of them; the first such line. -1: none. */
const bestLine = (lines: readonly string[], words: ReadonlySet<string>): number => {
  let best = -1
  let most = 0
  lines.forEach((line, i) => {
    const found = new Set(
      tokenSpans(line)
        .map((s) => s.token)
        .filter((t) => words.has(t)),
    )
    if (found.size > most) {
      most = found.size
      best = i
    }
  })
  return best
}

/** A long line cut around its first match (with … where it was cut), cleaned. */
const around = (line: string, words: ReadonlySet<string>, max: number): string => {
  const chars = [...line]
  if (chars.length <= max) return cleanLine(line, max)
  const hit = tokenSpans(line).find((s) => words.has(s.token))
  // Where the match starts, in code points.
  const at = hit ? [...line.slice(0, hit.start)].length : 0
  const start = Math.max(0, Math.min(at - Math.floor(max / 4), chars.length - max))
  const piece = chars.slice(start, start + max).join('')
  return `${start > 0 ? '…' : ''}${cleanLine(piece, max)}${start + max < chars.length ? '…' : ''}`
}

export interface Snippet {
  /** The lines shown, cleaned, joined by line breaks (one line of the text per line). */
  text: string
  /** Which line of the chunk (0-based) matched best. */
  best: number
}

/**
 * The snippet of a chunk for the matched words: the best line and `context` lines either side
 * (blank ones left out), each cleaned and cut at `lineChars`, the whole at `maxChars` (lines past
 * it are left out; the best line is always there, cut if it must be).
 */
export const snippetOf = (
  text: string,
  words: ReadonlySet<string>,
  options: { context?: number; lineChars?: number; maxChars?: number } = {},
): Snippet => {
  const context = options.context ?? KNOWLEDGE_LIMITS.snippetContextLines
  const lineChars = options.lineChars ?? KNOWLEDGE_LIMITS.snippetLineChars
  const maxChars = options.maxChars ?? KNOWLEDGE_LIMITS.snippetChars
  const lines = text.split('\n')
  const found = bestLine(lines, words)
  const best = found < 0 ? lines.findIndex((l) => l.trim()) : found
  const at = Math.max(0, best)
  const shown: { i: number; text: string }[] = []
  const main = around(lines[at] ?? '', words, Math.min(lineChars, maxChars))
  shown.push({ i: at, text: main })
  let size = main.length
  for (let d = 1; d <= context; d++) {
    for (const i of [at - d, at + d]) {
      if (i < 0 || i >= lines.length) continue
      const line = cleanLine(lines[i], lineChars)
      if (!line) continue
      if (size + line.length + 1 > maxChars) continue
      size += line.length + 1
      shown.push({ i, text: line })
    }
  }
  return {
    text: shown
      .sort((a, b) => a.i - b.i)
      .map((s) => s.text)
      .join('\n'),
    best: at,
  }
}
