import { KNOWLEDGE_LIMITS, type TextFormat } from './limits.ts'

/**
 * A text cut into the pieces the index ranks: by Markdown headings and paragraphs, about 1-2 KB
 * each, every piece with its line range (1-based, inclusive) - so a hit names the lines the model
 * reads next (`fs_read` with `startLine` / `endLine`). Pure.
 */
export interface Chunk {
  /** The first and last line of the piece in the text (1-based, inclusive). */
  from: number
  to: number
  /** The Markdown heading the piece is under ('' when none; a CSV's header row). */
  heading: string
  /** The piece's lines, as they are in the text. */
  text: string
}

const HEADING = /^ {0,3}#{1,6}[ \t]+(.+?)[ \t#]*$/
const FENCE = /^ {0,3}(`{3,}|~{3,})/

/** A heading's text as a title: markup and runs of white space gone, cut. */
const headingText = (raw: string): string =>
  raw
    .replace(/[*_`[\]<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200)

/**
 * The lines of a text cut into chunks. A Markdown heading (outside a code fence) starts a new
 * chunk and is the heading of the chunks under it; otherwise a chunk is closed at a blank line
 * once it holds `target` characters, and before a line that would take it past `max`. A line
 * longer than `max` is a chunk of its own, cut into pieces of `max` (each with the line's number).
 */
export const chunkLines = (
  lines: readonly string[],
  options: {
    markdown?: boolean
    /** The heading of every chunk (a CSV's header row): the Markdown headings are not read. */
    heading?: string
    target?: number
    max?: number
  } = {},
): Chunk[] => {
  const target = options.target ?? KNOWLEDGE_LIMITS.chunkTargetChars
  const max = options.max ?? KNOWLEDGE_LIMITS.chunkMaxChars
  const out: Chunk[] = []
  let heading = options.heading ?? ''
  let buffer: string[] = []
  let from = 0
  let size = 0
  let body = false
  let fence: string | undefined
  const flush = () => {
    if (buffer.some((l) => l.trim()))
      out.push({ from, to: from + buffer.length - 1, heading, text: buffer.join('\n') })
    buffer = []
    size = 0
    body = false
  }
  const add = (line: string, n: number) => {
    if (!buffer.length) from = n
    buffer.push(line)
    size += line.length + 1
  }
  lines.forEach((raw, i) => {
    const n = i + 1
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    if (options.markdown && !options.heading) {
      const f = FENCE.exec(line)
      if (f) fence = fence === undefined ? f[1][0] : fence === f[1][0] ? undefined : fence
      const h = fence === undefined && !f ? HEADING.exec(line) : null
      if (h) {
        // Headings in a row stay together, with the text under the last.
        if (body) flush()
        heading = headingText(h[1])
        add(line, n)
        return
      }
    }
    if (!line.trim()) {
      if (size >= target) flush()
      else if (buffer.length) add(line, n)
      return
    }
    if (line.length > max) {
      flush()
      for (let at = 0; at < line.length; at += max)
        out.push({ from: n, to: n, heading, text: line.slice(at, at + max) })
      return
    }
    if (size + line.length + 1 > max) flush()
    add(line, n)
    body = true
  })
  flush()
  // A blank line kept at the end of a chunk says nothing: its range ends at the last text.
  return out.map((c) => {
    const kept = c.text.replace(/\n\s*$/, '')
    return kept === c.text ? c : { ...c, to: c.from + kept.split('\n').length - 1, text: kept }
  })
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

/** One entity as its character; a number out of range, or a name not known, as it was. */
const entity = (whole: string, body: string): string => {
  if (body[0] === '#') {
    const code =
      body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
    return Number.isInteger(code) &&
      code > 0 &&
      code <= 0x10ffff &&
      !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code)
      : whole
  }
  return ENTITIES[body.toLowerCase()] ?? whole
}

/** What a run of markup leaves: only its line breaks, so the lines stay where they are. */
const breaksOf = (markup: string): string => markup.replace(/[^\n]/g, '')

/**
 * The text of an HTML file, LINE FOR LINE: tags, comments, scripts and styles become nothing but
 * the line breaks they held, so line N of the text is line N of the file (the range a hit names is
 * the file's). Entities are decoded; nothing is parsed as a document.
 */
export const htmlText = (html: string): string =>
  html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, breaksOf)
    .replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, breaksOf)
    .replace(/<[^>]*>?/g, (m) => (m.includes('\n') ? breaksOf(m) : ' '))
    .replace(/&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z]{2,8});/gi, entity)

/** The chunks of a file's text, by what kind of text it is. */
export const chunkFile = (text: string, format: TextFormat): Chunk[] => {
  const plain = format === 'html' ? htmlText(text) : text
  const lines = plain.split('\n')
  if (format === 'csv') {
    const header = (lines[0] ?? '').replace(/\r$/, '').slice(0, 200)
    return chunkLines(lines, { heading: header })
  }
  return chunkLines(lines, { markdown: format === 'markdown' })
}

/** A chat's message as the index has it: where it is in the chat, who wrote it, its text. */
export interface ChatMessageText {
  index: number
  role: 'user' | 'assistant'
  text: string
}

/** A chunk of a chat: a piece of one message. */
export interface ChatChunk extends Chunk {
  message: number
  role: 'user' | 'assistant'
}

/** The chunks of a chat's messages: each message cut like a Markdown text (answers are Markdown). */
export const chunkChat = (messages: readonly ChatMessageText[]): ChatChunk[] =>
  messages.flatMap((m) =>
    chunkLines(m.text.split('\n'), { markdown: true }).map((c) => ({
      ...c,
      message: m.index,
      role: m.role,
    })),
  )
