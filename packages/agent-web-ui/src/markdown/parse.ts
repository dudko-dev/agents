/**
 * Markdown of an answer → blocks and inline runs (pure: no framework, no DOM). A renderer turns
 * them into elements - the React package's `<Markdown>` (`@dudko.dev/agent-web-react/markdown`),
 * or one of any other front end - never into HTML. What answers use: paragraphs with their line
 * breaks, headings, lists (nested), task boxes as text, code blocks, quotes, rules, GFM tables,
 * and inline **bold**, *italic*, ~~struck~~, `code`, links and bare URLs. Raw HTML stays text. A
 * link is a link only for http(s) and mailto ({@link safeHref}) - anything else (`javascript:`,
 * `data:`, `//host`) is its text -, or a FILE when its destination is a workspace path (bare or in
 * `<…>`, with an optional title; `workspacePathOf`, after percent-decoding): `{ t: 'file' }`,
 * which a renderer draws as a link-styled control that opens the file - only if the workspace has
 * it, else as the link's words. A code span whose whole content is such a path carries it too
 * (`path`), for the same control. A link's words hold no link of their own: no bare URL, no path.
 * An image (`![a](…)`) is its `!` and a link (or a file): no picture is ever loaded from an answer.
 *
 * An answer is drawn while it is written: `stream.ts` has the rules for a text that is not
 * finished (what is held back, what is drawn as if closed), so that nothing already on the
 * screen changes its kind or its height when the rest arrives.
 */

import { workspacePathOf } from '../named-files.js'

export type MarkdownInline =
  | { t: 'text'; v: string }
  | { t: 'br' }
  | { t: 'code'; v: string; path?: string }
  | { t: 'strong' | 'em' | 'del'; c: MarkdownInline[] }
  | { t: 'link'; href: string; c: MarkdownInline[] }
  | { t: 'file'; path: string; c: MarkdownInline[] }

export type MarkdownAlign = 'left' | 'center' | 'right' | undefined

export interface MarkdownListItem {
  c: MarkdownInline[]
  sub?: MarkdownListBlock
}
export interface MarkdownListBlock {
  t: 'list'
  ordered: boolean
  start: number
  items: MarkdownListItem[]
}

export type MarkdownBlock =
  | { t: 'p'; c: MarkdownInline[] }
  | { t: 'h'; level: 1 | 2 | 3 | 4 | 5 | 6; c: MarkdownInline[] }
  | { t: 'code'; lang: string; v: string }
  | { t: 'quote'; c: MarkdownBlock[] }
  | { t: 'hr' }
  | MarkdownListBlock
  | { t: 'table'; align: MarkdownAlign[]; head: MarkdownInline[][]; rows: MarkdownInline[][][] }

const decoded = (s: string): string => {
  if (!s.includes('%')) return s
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/** The longest workspace path (the React package's `workspacePathOf` refuses a longer one). */
const PATH_MAX = 512
/**
 * The longest destination that can still name such a path: each of its characters written at
 * most as `%E2%80%AE` (nine characters for one). A longer one is refused before it is read.
 */
const DEST_MAX = 9 * PATH_MAX
/** The longest title a link to a file may carry - as long as a path. */
const TITLE_MAX = PATH_MAX

/**
 * The workspace path a link's destination (what is between its parentheses) names, or
 * `undefined` - read exactly as an answer's link is (`parseMarkdownInline`'s file links): bare or in
 * `<…>` (which may hold spaces and parentheses), with an optional `"title"` / `'title'` after
 * it, percent-decoded BEFORE the check - `%2e%2e` is `..`, `%2F%2Fhost` is `//host`, `%5C` a
 * backslash, all refused - and then the React package's `workspacePathOf`, the rules its file
 * chips use (absolute, no `..` / `.` / empty segment, no `//host`, no backslash or control
 * character, never normalised).
 */
export const workspaceLinkPath = (raw: string): string | undefined => {
  const runs = parseMarkdownInline(`[x](${raw})`)
  return runs.length === 1 && runs[0].t === 'file' ? runs[0].path : undefined
}

/**
 * The URL a link may point to, or `undefined`: `http://`, `https://` or `mailto:` (any case), then
 * no blank at all - as the text holds it, never decoded (`&#106;avascript:`, `java%73cript:` and
 * `java\tscript:` are no scheme of these, so text). Nothing relative or protocol-relative
 * (`/a`, `//host`), no `javascript:`, `data:`, `vbscript:`, `file:` or any other scheme. Blanks
 * around it are dropped.
 */
export const safeHref = (url: string): string | undefined => {
  const u = url.trim()
  return /^(https?:\/\/|mailto:)[^\s]+$/i.test(u) ? u : undefined
}

// ── inline ──────────────────────────────────────────────────────────────────

type Delim = '*' | '_' | '~'
type Token =
  | MarkdownInline
  | {
      t: 'delim'
      ch: Delim
      n: 1 | 2
      open: boolean
      close: boolean
      /** Not inside a word on its left (`2*3` is not the start of emphasis still to close). */
      lead?: boolean
      match?: number
    }

const spaceCode = (code: number) =>
  code === 32 || (code >= 9 && code <= 13) || (code > 127 && /\s/.test(String.fromCharCode(code)))
const isSpace = (c: string | undefined) => c === undefined || spaceCode(c.charCodeAt(0))
const isWord = (c: string | undefined) => {
  if (c === undefined) return false
  const code = c.charCodeAt(0)
  if (code < 128)
    return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
  return /[\p{L}\p{N}]/u.test(c)
}
const URL_START = /^https?:\/\//i
/** What a bare URL does not end with. Trimmed by hand: `[…]+$` tries every start of a long run. */
const URL_TAIL = '.,;:!?\'")]'
/**
 * The deepest emphasis nests: far past any answer's, and what keeps the tree shallow enough for a
 * renderer that walks it by recursion. Past it the markers are text.
 */
const EMPHASIS_NESTING_MAX = 32

/**
 * For each position, where the next `ch` is at or after it (`text.length` when none): built in
 * one pass from the end, so every "find the closing bracket" below is a lookup, not a scan.
 */
const nextOf = (text: string, test: (code: number) => boolean): Int32Array => {
  const next = new Int32Array(text.length + 1)
  next[text.length] = text.length
  for (let i = text.length - 1; i >= 0; i--) next[i] = test(text.charCodeAt(i)) ? i : next[i + 1]
  return next
}

/** `push(...more)` with any number of them: a spread is one argument each, and too many throw. */
const append = <T>(out: T[], more: T[]) => {
  for (const x of more) out.push(x)
}

const pushText = (out: MarkdownInline[], v: string) => {
  if (!v) return
  const last = out[out.length - 1]
  if (last?.t === 'text') last.v += v
  else out.push({ t: 'text', v })
}

/**
 * Inline runs of one paragraph, heading, list item or table cell. A single scan, linear in the
 * text (no backtracking regex: a long line of unmatched `**`, `_`, backticks or brackets costs
 * the same as plain text): code spans first, then links and bare URLs, then emphasis matched
 * with one opener stack per kind of delimiter. `words`: the words of a link, where nothing is a
 * link again - a bare URL is text, a code span is no path.
 */
export const parseMarkdownInline = (
  source: string,
  depth = 0,
  tail = false,
  words = false,
): MarkdownInline[] => {
  // The end of a text still being written: a run of markers there may be half of a longer one,
  // an opener or a closer. It waits for what follows (see `Parse.streaming`).
  const text = tail ? source.replace(/(?<![*_~`])[*_~`]+$/, '') : source
  if (depth > 8) return text ? [{ t: 'text', v: text }] : []
  const n = text.length
  const closeBracket = nextOf(text, (c) => c === 93)
  const closeParen = nextOf(text, (c) => c === 41)
  const newline = nextOf(text, (c) => c === 10)
  const space = nextOf(text, spaceCode)
  // Backtick runs by length, in order: a code span closes at the next run of the same length.
  const runs = new Map<number, number[]>()
  for (let i = 0; i < n;) {
    if (text[i] !== '`') {
      i++
      continue
    }
    let j = i
    while (j < n && text[j] === '`') j++
    const list = runs.get(j - i) ?? []
    list.push(i)
    runs.set(j - i, list)
    i = j
  }
  const cursor = new Map<number, number>()

  // A link to a workspace file - `[words](/path)`, `(</my file (1).md>)`, `(/a.md "title")` -
  // read from the lookups below, never by a scan from each `[`. Only a destination that can be
  // one is read (sliced, decoded, checked): a bare one holds no `(` and a `<…>` one no `<` - so it
  // holds no other link's address of its kind, and no character is read for more than two links
  // -, it is no longer than a path can be written, and the `[`s before one `](` share one
  // reading. `'open'`: the text ends inside such a link, as it may still be.
  let lookups: Record<'lt' | 'gt' | 'openParen' | 'dq' | 'sq' | 'solid', Int32Array> | undefined
  const look = () =>
    (lookups ??= {
      lt: nextOf(text, (c) => c === 60),
      gt: nextOf(text, (c) => c === 62),
      openParen: nextOf(text, (c) => c === 40),
      dq: nextOf(text, (c) => c === 34),
      sq: nextOf(text, (c) => c === 39),
      solid: nextOf(text, (c) => !spaceCode(c)),
    })
  type FileLink = { path: string; end: number } | 'open' | undefined
  let readAt = -1
  let read: FileLink
  const fileLinkAt = (close: number): FileLink => {
    if (close !== readAt) {
      readAt = close
      read = readFileLink(close + 2)
    }
    return read
  }
  const readFileLink = (start: number): FileLink => {
    const x = look()
    const line = newline[start]
    const p = x.solid[start]
    if (p >= n || p > line) return undefined
    let from: number
    let to: number
    let after: number
    if (text[p] === '<') {
      from = p + 1
      if (from < n && text[from] !== '/') return undefined
      to = x.gt[from]
      const bad = Math.min(x.lt[from], line)
      if (to >= n) return bad >= n && n - from <= DEST_MAX ? 'open' : undefined
      if (bad < to || to - from > DEST_MAX) return undefined
      after = to + 1
    } else if (text[p] === '/') {
      from = p
      if (text[p + 1] === '/') return undefined
      to = Math.min(space[p], closeParen[p])
      const bad = Math.min(x.lt[p], x.gt[p], x.openParen[p])
      if (to >= n) return bad >= n && n - from <= DEST_MAX ? 'open' : undefined
      if (bad < to || to - from > DEST_MAX) return undefined
      after = to
    } else return undefined
    // The destination is whole: a path, or not a link to a file at all.
    const path = workspacePathOf(decoded(text.slice(from, to)))
    if (!path) return undefined
    // Then blanks, an optional title, blanks, and `)` - each found by a lookup.
    let q = x.solid[after]
    if (q > line) return undefined
    if (q >= n) return 'open'
    if ((text[q] === '"' || text[q] === "'") && q > after) {
      const shut = (text[q] === '"' ? x.dq : x.sq)[q + 1]
      if (shut >= n) return line >= n && n - q <= TITLE_MAX ? 'open' : undefined
      if (shut > line || shut - q > TITLE_MAX) return undefined
      q = x.solid[shut + 1]
      if (q > line) return undefined
      if (q >= n) return 'open'
    }
    return text[q] === ')' ? { path, end: q } : undefined
  }

  const tokens: Token[] = []
  const flush = (from: number, to: number) => {
    // Text, with its line breaks.
    let at = from
    while (at < to) {
      const nl = Math.min(newline[at], to)
      if (nl > at) tokens.push({ t: 'text', v: text.slice(at, nl) })
      if (nl < to) tokens.push({ t: 'br' })
      at = nl + 1
    }
  }
  let plain = 0
  let i = 0
  while (i < n) {
    const c = text[i]
    if (c === '`') {
      let j = i
      while (j < n && text[j] === '`') j++
      const len = j - i
      const list = runs.get(len)!
      let k = cursor.get(len) ?? 0
      while (k < list.length && list[k] <= i) k++
      cursor.set(len, k)
      if (k < list.length) {
        flush(plain, i)
        const end = list[k]
        cursor.set(len, k + 1)
        const body = text.slice(j, end).replace(/\n/g, ' ')
        const v = /^ .* $/s.test(body) && body.trim() ? body.slice(1, -1) : body
        // A span that is a workspace path, whole: a file the answer hands over. Only a closed one
        // - one still being written is no path yet -, and not in a link's words.
        const path = !words && v.includes('/') ? workspacePathOf(v) : undefined
        tokens.push(path ? { t: 'code', v, path } : { t: 'code', v })
        i = plain = end + len
      } else if (tail) {
        // Still being written: code up to where the text ends, as it will be when it closes.
        flush(plain, i)
        const body = text.slice(j).replace(/\n/g, ' ')
        tokens.push({ t: 'code', v: body.startsWith(' ') && body.trim() ? body.slice(1) : body })
        i = plain = n
      } else i = j
      continue
    }
    if (c === '[') {
      const close = closeBracket[i + 1]
      if (close < n && close > i + 1 && close < newline[i] && text[close + 1] === '(') {
        const end = closeParen[close + 2]
        const href =
          end < n && space[close + 2] >= end ? safeHref(text.slice(close + 2, end)) : undefined
        if (href) {
          flush(plain, i)
          tokens.push({
            t: 'link',
            href,
            c: parseMarkdownInline(text.slice(i + 1, close), depth + 1, false, true),
          })
          i = plain = end + 1
          continue
        }
        // A link with no words (`[](/a.png)`) is text, as for any link. The `!` of an image stays
        // text too: dropped when the link completes, it would be text taken off the screen while
        // the answer streams.
        const file = fileLinkAt(close)
        if (file !== undefined && file !== 'open') {
          flush(plain, i)
          tokens.push({
            t: 'file',
            path: file.path,
            c: parseMarkdownInline(text.slice(i + 1, close), depth + 1, false, true),
          })
          i = plain = file.end + 1
          continue
        }
        if (tail && (file === 'open' || (end >= n && space[close + 2] >= n))) {
          // A link whose address (or title) is still being written: its words, as they will
          // read - never its `](`, address or title.
          flush(plain, i)
          append(tokens, parseMarkdownInline(text.slice(i + 1, close), depth + 1, false, true))
          i = plain = n
          continue
        }
      }
      if (tail && newline[i] >= n && (close >= n || close === n - 1)) {
        // A bracket still open, or closed by the last character: it may be a link's text, so it
        // is drawn without its brackets until what follows says (`(` - a link - or anything else).
        flush(plain, i)
        if (close >= n) {
          i = plain = i + 1
          continue
        }
        append(tokens, parseMarkdownInline(text.slice(i + 1, close), depth + 1))
        i = plain = n
        continue
      }
      i++
      continue
    }
    if (
      !words &&
      (c === 'h' || c === 'H') &&
      URL_START.test(text.slice(i, i + 8)) &&
      !isWord(text[i - 1])
    ) {
      let end = space[i]
      for (let k = i; k < end; k++) {
        if ('<>()'.includes(text[k])) {
          end = k
          break
        }
      }
      while (end > i && URL_TAIL.includes(text[end - 1])) end--
      const url = text.slice(i, end)
      if (url.length > 8) {
        flush(plain, i)
        tokens.push({ t: 'link', href: url, c: [{ t: 'text', v: url }] })
        i = plain = i + url.length
        continue
      }
      i++
      continue
    }
    if (c === '*' || c === '_' || c === '~') {
      let j = i
      while (j < n && text[j] === c) j++
      const before = text[i - 1]
      const after = text[j]
      let open = !isSpace(after)
      let close = !isSpace(before)
      // An underscore inside a word (snake_case) is not emphasis.
      if (c === '_' && isWord(before) && isWord(after)) open = close = false
      const len = j - i
      if ((c === '~' && len !== 2) || (!open && !close)) {
        i = j
        continue
      }
      flush(plain, i)
      // A run of three opens strong then em, and closes em then strong.
      const sizes: (1 | 2)[] =
        c === '~' ? [2] : len === 1 ? [1] : len === 2 ? [2] : open && !close ? [2, 1] : [1, 2]
      let used = 0
      for (const size of sizes) {
        tokens.push({ t: 'delim', ch: c, n: size, open, close, lead: !isWord(before) })
        used += size
      }
      if (len > used) tokens.push({ t: 'text', v: c.repeat(len - used) })
      i = plain = j
      continue
    }
    i++
  }
  flush(plain, n)

  // Emphasis: a closer takes the nearest opener of its kind; openers of other kinds above that
  // one can no longer close and become text. Each opener is pushed and popped once.
  const stacks: number[][] = [[], [], [], [], [], []]
  const kindOf = (tok: { ch: Delim; n: 1 | 2 }) =>
    (tok.ch === '*' ? 0 : tok.ch === '_' ? 2 : 4) + tok.n - 1
  for (let idx = 0; idx < tokens.length; idx++) {
    const tok = tokens[idx]
    if (tok.t !== 'delim') continue
    const own = stacks[kindOf(tok)]
    const top = own.length ? own[own.length - 1] : -1
    if (tok.close && top >= 0 && top < idx - 1) {
      own.pop()
      ;(tokens[top] as { match?: number }).match = idx
      tok.match = top
      for (const st of stacks) while (st.length && st[st.length - 1] > top) st.pop()
      continue
    }
    if (tok.open) own.push(idx)
  }
  if (tail) {
    // Emphasis still open where the text ends is emphasis already: it closes there, the
    // innermost first. (Openers inside a matched pair were dropped above; these nest.)
    const open = stacks.flat().sort((a, b) => b - a)
    for (const idx of open) {
      const opener = tokens[idx] as Token & { t: 'delim' }
      if (!opener.lead) continue
      opener.match = tokens.length
      tokens.push({ t: 'delim', ch: opener.ch, n: opener.n, open: false, close: true, match: idx })
    }
  }

  const root: MarkdownInline[] = []
  const frames: {
    out: MarkdownInline[]
    node?: MarkdownInline & { c: MarkdownInline[] }
    until: number
  }[] = [{ out: root, until: -1 }]
  tokens.forEach((tok, idx) => {
    const frame = frames[frames.length - 1]
    if (tok.t !== 'delim') {
      if (tok.t === 'text') pushText(frame.out, tok.v)
      else frame.out.push(tok)
      return
    }
    // (An opener past the bound is text, and so is its closer: no frame waits for it.)
    if (tok.match !== undefined && tok.match > idx && frames.length <= EMPHASIS_NESTING_MAX) {
      const node = {
        t: tok.ch === '~' ? 'del' : tok.n === 2 ? 'strong' : 'em',
        c: [],
      } as MarkdownInline & { c: MarkdownInline[] }
      frames.push({ out: node.c, node, until: tok.match })
      return
    }
    if (tok.match !== undefined && frame.until === idx && frame.node) {
      frames.pop()
      frames[frames.length - 1].out.push(frame.node)
      return
    }
    pushText(frame.out, tok.ch.repeat(tok.n))
  })
  return root
}

// ── blocks ──────────────────────────────────────────────────────────────────

// Any indentation: a model puts a code block under a list item with the item's indent (Gemini:
// 8 spaces), and this scanner has no indented code blocks for it to be instead.
const FENCE = /^([ \t]*)(`{3,}|~{3,})\s*([\w+#.-]*)/
// Each of these runs on every line of an answer: none may try a run of blanks or marks more than
// once (`tests/markdown.test.ts`, "hostile shapes"). `s`: a line may hold U+2028, which `.` does
// not take without it - the `\s+` before would then be tried at every length.
/** A heading's start only: its end is trimmed by hand (`headingWords`). */
const HEADING = /^ {0,3}(#{1,6})\s+/
const HR = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/
const BULLET = /^( *)([-*+])\s+(.*)$/s
const ORDERED = /^( *)(\d{1,9})[.)]\s+(.*)$/s
const QUOTE = /^ {0,3}>\s?(.*)$/s
/** One cell of the rule line under a table's header. */
const RULE_CELL = /^:?-+:?$/

/** The most columns a table has: a wider header is text. */
const TABLE_COLUMNS_MAX = 64
/**
 * The empty cells a table's short rows are padded with: this many, and four more for each
 * character of its rows - far past any answer's, and what keeps the tree (and what a renderer
 * makes of it) in proportion to the text.
 */
const TABLE_PADDING_FREE = 1024
const TABLE_PADDING_PER_CHAR = 4

/** A heading's words: without the blanks and the closing `#`s at its end. */
const headingWords = (rest: string): string => {
  const s = rest.trimEnd()
  let end = s.length
  while (end > 0 && s[end - 1] === '#') end--
  return s.slice(0, end).trimEnd()
}

/**
 * The deepest a list nests (counting the quotes and lists around it): far past any answer's, and
 * the bound that keeps a text of ever-deeper items linear (`tests/markdown.test.ts`, "time").
 */
const LIST_NESTING_MAX = 8

const cells = (line: string): string[] => {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1)
  const out: string[] = []
  let cur = ''
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') {
      cur += '|'
      i++
    } else if (s[i] === '|') {
      out.push(cur.trim())
      cur = ''
    } else cur += s[i]
  }
  out.push(cur.trim())
  return out
}

const alignOf = (cell: string): MarkdownAlign => {
  const c = cell.trim()
  const left = c.startsWith(':')
  const right = c.endsWith(':')
  return left && right ? 'center' : right ? 'right' : left ? 'left' : undefined
}

/**
 * The header and alignment of the table that starts at `line`, if one does: the rule line under it
 * has as many cells as the header (GFM).
 */
const tableStart = (
  line: string,
  next: string | undefined,
): { head: string[]; align: MarkdownAlign[] } | undefined => {
  if (next === undefined || !line.includes('|') || !next.includes('-')) return undefined
  const rule = cells(next)
  if (rule.length > TABLE_COLUMNS_MAX || !rule.every((c) => RULE_CELL.test(c))) return undefined
  const head = cells(line)
  return head.length === rule.length ? { head, align: rule.map(alignOf) } : undefined
}

const startsBlock = (line: string, next: string | undefined): boolean =>
  FENCE.test(line) ||
  HEADING.test(line) ||
  HR.test(line) ||
  BULLET.test(line) ||
  ORDERED.test(line) ||
  QUOTE.test(line) ||
  tableStart(line, next) !== undefined

/**
 * The blocks of a Markdown text. `streaming`: the text is an answer still being written, so
 * what ends at its end is drawn as it will be when it is finished (an inline construct still
 * open - `parseMarkdownInline`'s `tail`); `stream.ts` decides what of the last line is drawn at all.
 */
export const parseMarkdown = (text: string, depth = 0, streaming = false): MarkdownBlock[] =>
  parseBlocks(text, depth, streaming, false)

/**
 * `nested`: the text is the block under a list's item - item lines and wrapped lines only, so no
 * line of it is read as a rule or a table's, which `sub` has no place for.
 */
const parseBlocks = (
  text: string,
  depth: number,
  streaming: boolean,
  nested: boolean,
): MarkdownBlock[] => {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const out: MarkdownBlock[] = []
  let i = 0
  /** Whether line `k` is the last of a text still being written. */
  const last = (k: number) => streaming && k >= lines.length - 1
  /** Whether line `k` is a list item's wrapped line: indented, and no block of its own. */
  const wraps = (k: number) =>
    /^\s/.test(lines[k]) && !!lines[k].trim() && !startsBlock(lines[k].trim(), lines[k + 1])
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i++
      continue
    }
    const fence = FENCE.exec(line)
    if (fence) {
      const body: string[] = []
      // The code's own indentation is kept; the fence's is taken off every line.
      const indent = new RegExp(`^[ \\t]{0,${fence[1].length}}`)
      i++
      while (i < lines.length && !lines[i].trimStart().startsWith(fence[2])) {
        body.push(lines[i++].replace(indent, ''))
      }
      i++
      out.push({ t: 'code', lang: fence[3], v: body.join('\n') })
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      out.push({
        t: 'h',
        level: heading[1].length as 1 | 2 | 3 | 4 | 5 | 6,
        c: parseMarkdownInline(headingWords(line.slice(heading[0].length)), 0, last(i)),
      })
      i++
      continue
    }
    if (!nested && HR.test(line)) {
      out.push({ t: 'hr' })
      i++
      continue
    }
    if (QUOTE.test(line) && depth < 4) {
      const body: string[] = []
      while (i < lines.length && QUOTE.test(lines[i])) body.push(QUOTE.exec(lines[i++])![1])
      out.push({
        t: 'quote',
        c: parseMarkdown(body.join('\n'), depth + 1, streaming && i >= lines.length),
      })
      continue
    }
    const table = nested ? undefined : tableStart(line, lines[i + 1])
    if (table) {
      const { head, align } = table
      i += 2
      const rows: MarkdownInline[][][] = []
      let padding = TABLE_PADDING_FREE
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        const row = cells(lines[i])
        // Short by more cells than the table has left to pad: it ends here, the rest is text.
        padding += TABLE_PADDING_PER_CHAR * lines[i].length - Math.max(0, head.length - row.length)
        if (padding < 0) break
        // The cell being written is the last one that has anything in it.
        let open = -1
        if (last(i)) for (let k = 0; k < row.length; k++) if (row[k] !== '') open = k
        i++
        rows.push(head.map((_, k) => (row[k] ? parseMarkdownInline(row[k], 0, k === open) : [])))
      }
      out.push({ t: 'table', align, head: head.map((h) => parseMarkdownInline(h)), rows })
      continue
    }
    if (BULLET.test(line) || ORDERED.test(line)) {
      const ordered = !BULLET.test(line)
      const first = (ordered ? ORDERED : BULLET).exec(line)!
      const indent = first[1].length
      const list: MarkdownListBlock = {
        t: 'list',
        ordered,
        start: ordered ? Number(first[2]) : 1,
        items: [],
      }
      while (i < lines.length) {
        const l = lines[i]
        const m = (ordered ? ORDERED : BULLET).exec(l)
        if (m && m[1].length <= indent + 1) {
          list.items.push({ c: parseMarkdownInline(m[3], 0, last(i)) })
          i++
          continue
        }
        const deeper = BULLET.exec(l) ?? ORDERED.exec(l)
        if (deeper && deeper[1].length > indent + 1 && list.items.length) {
          if (depth >= LIST_NESTING_MAX) {
            // As deep as lists go: a deeper item is one more item of this list (never dropped).
            list.items.push({ c: parseMarkdownInline(deeper[3], 0, last(i)) })
            i++
            continue
          }
          // The deeper items go under the item before them, a level at a time, with the lines
          // they wrap onto. Each level reads the lines under it again, so the levels are bounded
          // (`LIST_NESTING_MAX`): linear on any staircase of indents.
          const subLines: string[] = []
          while (i < lines.length) {
            const s = BULLET.exec(lines[i]) ?? ORDERED.exec(lines[i])
            if (s ? s[1].length <= indent + 1 : !wraps(i)) break
            // Each line loses the first deeper item's indent, never more than its own: an item
            // less indented than that one is its sibling, and a wrapped line stays indented.
            const own = s ? s[1].length : lines[i].length - lines[i].trimStart().length - 1
            subLines.push(lines[i++].slice(Math.min(own, deeper[1].length)))
          }
          // Bulleted and numbered items mixed under one item parse as several lists: `sub` is
          // one, so the later ones' items follow the first's.
          const [sub, ...more] = parseBlocks(
            subLines.join('\n'),
            depth + 1,
            streaming && i >= lines.length,
            true,
          ).filter((b): b is MarkdownListBlock => b.t === 'list')
          for (const other of more) append(sub.items, other.items)
          list.items[list.items.length - 1].sub = sub
          continue
        }
        // A wrapped line of the item.
        if (list.items.length && wraps(i)) {
          const item = list.items[list.items.length - 1]
          item.c.push({ t: 'br' })
          append(item.c, parseMarkdownInline(l.trim(), 0, last(i)))
          i++
          continue
        }
        break
      }
      out.push(list)
      continue
    }
    // A paragraph: up to a blank line or the start of another block; line breaks are kept.
    const body: string[] = [line]
    i++
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i], lines[i + 1])) {
      body.push(lines[i++])
    }
    out.push({
      t: 'p',
      c: parseMarkdownInline(
        body.map((l) => l.trim()).join('\n'),
        0,
        streaming && i >= lines.length,
      ),
    })
  }
  return out
}
