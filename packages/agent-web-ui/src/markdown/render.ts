import { parseMarkdown, type MarkdownBlock, type MarkdownInline } from './parse.js'

/**
 * What every renderer of the parsed tree needs and is not React: the parses cached by text, the
 * words of inline runs, and which table cells wrap. The React package's `<Markdown>` uses these;
 * a renderer of another front end (a web component, Vue, Svelte) should too, so the same answer
 * looks and reads the same everywhere.
 */

/** How many parses {@link parseMarkdownCached} keeps (the oldest go first). */
export const MARKDOWN_CACHE_MAX = 64

const parsed = new Map<string, MarkdownBlock[]>()

/**
 * The blocks of a FINISHED text, cached by the text: a saved chat opened again, or a re-render,
 * does not parse again. Bounded ({@link MARKDOWN_CACHE_MAX}); the parse itself is linear. The
 * blocks are shared between callers - never change them. A text still being written goes through
 * `parseMarkdownStreaming` instead (each piece would be an entry here).
 */
export const parseMarkdownCached = (text: string): MarkdownBlock[] => {
  const hit = parsed.get(text)
  if (hit) return hit
  const blocks = parseMarkdown(text)
  parsed.set(text, blocks)
  if (parsed.size > MARKDOWN_CACHE_MAX) parsed.delete(parsed.keys().next().value!)
  return blocks
}

/** The words of inline runs, as a screen reader is to name them (a link's or a file's words). */
export const markdownPlainText = (runs: MarkdownInline[]): string =>
  runs
    .map((r) =>
      r.t === 'text' || r.t === 'code' ? r.v : r.t === 'br' ? ' ' : markdownPlainText(r.c),
    )
    .join('')

/**
 * A table cell longer than this many characters wraps, in a column of its own width; every other
 * cell is one line, and a table wider than the screen scrolls in its box. So a table's rows keep
 * their height when another row arrives while the answer is written (columns that share the
 * width would re-wrap each other's cells).
 */
export const MARKDOWN_LONG_CELL = 48

const lengthOf = (runs: MarkdownInline[]): number =>
  runs.reduce(
    (n, r) =>
      n + (r.t === 'text' || r.t === 'code' ? r.v.length : r.t === 'br' ? 1 : lengthOf(r.c)),
    0,
  )

/** Whether a table cell wraps (see {@link MARKDOWN_LONG_CELL}). */
export const markdownCellIsLong = (runs: MarkdownInline[]): boolean =>
  lengthOf(runs) > MARKDOWN_LONG_CELL
