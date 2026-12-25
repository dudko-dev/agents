import { parseMarkdown, type MarkdownBlock } from './parse.js'

/**
 * An answer's Markdown WHILE IT IS WRITTEN (pure). The text grows a few characters at a time and
 * is drawn each time; drawn naively, what is on the screen keeps changing its kind - a `##`
 * that is a paragraph until its space arrives, a table's first row that is a line of pipes until
 * the rule under it, a fence that closes one backtick at a time, `**` that shows until its pair -
 * and each change moves everything under it. The rules, each pinned by `tests/markdown-stream.test.ts`:
 *
 * 1. A finished line is drawn as it will stay. Only the LAST line can be held back, and only
 *    while it cannot be told what it is:
 *    - it is nothing but marker characters so far (`#`, `-`, `1.`, `>`, `` ` ``, `|`, `*`, `---`);
 *    - inside a code block, it may be the closing fence (or, still blank, its indent);
 *    - it starts with `|` and may be a table's header (held with the rule line under it, until
 *      that line is complete: then it is a table, or two lines of text);
 *    - it may be the rule line under a header that does not start with `|`.
 * 2. An inline construct open where the text ends is drawn as if it closed there (`parseMarkdownInline`'s
 *    `tail`): emphasis and code at once, a link as its text until its address is whole; a run of
 *    markers at the very end waits.
 * 3. Blocks before the last blank line (outside a code block) are finished: they are parsed once
 *    and kept, as the same objects - so each piece costs the size of the last block, not of the
 *    answer, and React leaves the finished blocks alone.
 *
 * What is held back is at most one short line (or a table's two head lines), for as long as it
 * takes the model to write it. A finished answer is parsed whole, without any of this.
 */

/** A fence at any indentation, as `parse.ts` reads it. */
const FENCE = /^[ \t]*(`{3,}|~{3,})/
/** A line of marker characters only: it can still become a heading, a list, a rule, a fence… */
const MARKERS_ONLY = /^[\s#>*+\-_|`~=:\d.)]{0,16}$/
/** What a table's rule line looks like, whole or in part. */
const RULE_SO_FAR = /^[\s:|-]*$/

const pipes = (line: string | undefined): boolean => line !== undefined && line.includes('|')
const blank = (line: string | undefined): boolean => line === undefined || !line.trim()

/**
 * The part of a text still being written that is drawn now: `text` without what its last line
 * cannot yet be told to be (rule 1). Never longer than `text`; equal to it when nothing is held.
 */
export const markdownSettled = (text: string): string => {
  const lines = text.split('\n')
  const n = lines.length
  // The code block the last line is in, if any (its fence).
  let fence: string | undefined
  for (let i = 0; i < n - 1; i++) {
    const line = lines[i]
    if (fence) {
      if (line.trimStart().startsWith(fence)) fence = undefined
    } else {
      const m = FENCE.exec(line)
      if (m) fence = m[1]
    }
  }
  const lastLine = lines[n - 1]
  const cut = (count: number) => lines.slice(0, n - count).join('\n') + (n > count ? '\n' : '')
  if (fence) {
    // The closing fence, one character at a time, is not a line of code - nor is its indent
    // (a fence under a list item is written 8 spaces in), so a line of blanks waits too.
    const t = lastLine.trim()
    return !t || fence.startsWith(t) ? cut(1) : text
  }
  // A table's header, and the rule line being written under it.
  const inTable = (k: number) => pipes(lines[k]) && !blank(lines[k])
  if (
    n >= 2 &&
    lines[n - 2].trimStart().startsWith('|') &&
    RULE_SO_FAR.test(lastLine) &&
    !inTable(n - 3)
  )
    return cut(2)
  if (lastLine.trimStart().startsWith('|') && !inTable(n - 2)) return cut(1)
  // The rule line under a header that does not start with `|`: until it has the header's cells it
  // is no table, and must not show as text or as a rule across meanwhile.
  if (
    n >= 2 &&
    pipes(lines[n - 2]) &&
    lastLine.includes('-') &&
    RULE_SO_FAR.test(lastLine) &&
    !inTable(n - 3)
  )
    return cut(1)
  if (lastLine && MARKERS_ONLY.test(lastLine)) return cut(1)
  return text
}

/** Where the finished blocks of `text` end, looking from `from` (a block boundary): rule 3. */
const finishedEnd = (text: string, from: number): number => {
  let fence: string | undefined
  let end = from
  let at = from
  while (at < text.length) {
    const nl = text.indexOf('\n', at)
    if (nl < 0) break
    const line = text.slice(at, nl)
    if (fence) {
      if (line.trimStart().startsWith(fence)) fence = undefined
    } else {
      const m = FENCE.exec(line)
      if (m) fence = m[1]
      // A blank line outside a code block ends every block before it.
      else if (!line.trim()) end = nl + 1
    }
    at = nl + 1
  }
  return end
}

/** The parse of a growing text so far: what is finished, and what was drawn last. */
export interface MarkdownStream {
  /** The text the finished blocks came from (a prefix of every later text). */
  done: string
  finished: MarkdownBlock[]
  blocks: MarkdownBlock[]
}

export const emptyMarkdownStream = (): MarkdownStream => ({ done: '', finished: [], blocks: [] })

/**
 * The blocks of `text`, an answer still being written, given the parse of what it was before.
 * A text that is not a continuation (another answer) starts over.
 */
export const parseMarkdownStreaming = (prev: MarkdownStream, text: string): MarkdownStream => {
  const source = text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text
  const base = source.startsWith(prev.done) ? prev : emptyMarkdownStream()
  const end = finishedEnd(source, base.done.length)
  const finished =
    end > base.done.length
      ? [...base.finished, ...parseMarkdown(source.slice(base.done.length, end))]
      : base.finished
  // One line break at the end ends no block: the last line is still the last line.
  const tail = parseMarkdown(markdownSettled(source.slice(end)).replace(/\n$/, ''), 0, true)
  return {
    done: source.slice(0, end),
    finished,
    blocks: tail.length ? [...finished, ...tail] : finished,
  }
}
