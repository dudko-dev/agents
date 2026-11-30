/**
 * Markdown of an answer → blocks and inline runs (pure; `Markdown.tsx` turns them into React
 * elements, never into HTML). What answers use: paragraphs with their line breaks, headings,
 * lists (one level of nesting), task boxes as text, code blocks, quotes, rules, GFM tables, and
 * inline **bold**, *italic*, ~~struck~~, `code`, links and bare URLs. Raw HTML stays text. A link
 * is a link only for http(s) and mailto - anything else (`javascript:`, `data:`) is its text -,
 * or a FILE when its destination is a workspace path (`workspaceLinkPath`: the React package's
 * `workspacePathOf`, after percent-decoding): `{ t: 'file' }`, which `Markdown.tsx` draws as a
 * button that opens the file - only if the workspace has it, else as the link's words. A code
 * span whose whole content is such a path carries it too (`path`), for the same button.
 *
 * An answer is drawn while it is written: `stream.ts` has the rules for a text that is not
 * finished (what is held back, what is drawn as if closed), so that nothing already on the
 * screen changes its kind or its height when the rest arrives.
 */

import { workspacePathOf } from '@dudko.dev/agent-web-react'

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'br' }
  | { t: 'code'; v: string; path?: string }
  | { t: 'strong' | 'em' | 'del'; c: Inline[] }
  | { t: 'link'; href: string; c: Inline[] }
  | { t: 'file'; path: string; c: Inline[] }

export type Align = 'left' | 'center' | 'right' | undefined

export interface ListItem {
  c: Inline[]
  sub?: ListBlock
}
export interface ListBlock {
  t: 'list'
  ordered: boolean
  start: number
  items: ListItem[]
}

export type Block =
  | { t: 'p'; c: Inline[] }
  | { t: 'h'; level: 1 | 2 | 3 | 4 | 5 | 6; c: Inline[] }
  | { t: 'code'; lang: string; v: string }
  | { t: 'quote'; c: Block[] }
  | { t: 'hr' }
  | ListBlock
  | { t: 'table'; align: Align[]; head: Inline[][]; rows: Inline[][][] }

const decoded = (s: string): string => {
  if (!s.includes('%')) return s
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/**
 * The workspace path a link's destination (what is between its parentheses) names, or
 * `undefined`: bare or in `<…>`, with an optional `"title"` / `'title'` after it, percent-decoded
 * BEFORE the check - `%2e%2e` is `..`, `%2F%2Fhost` is `//host`, `%5C` a backslash, all refused -
 * and then the React package's `workspacePathOf`, the rules its file chips use (absolute, no
 * `..` / `.` / empty segment, no `//host`, no backslash or control character, never normalised).
 */
export const workspaceLinkPath = (raw: string): string | undefined => {
  const inner = raw.trim()
  const m = /^(?:<([^<>\n]+)>|([^\s<>]+))(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?$/.exec(inner)
  const dest = m?.[1] ?? m?.[2]
  return dest === undefined ? undefined : workspacePathOf(decoded(dest))
}

/** A URL a link may point to. */
export const safeHref = (url: string): string | undefined => {
  const u = url.trim()
  return /^(https?:\/\/|mailto:)[^\s]+$/i.test(u) ? u : undefined
}

// ── inline ──────────────────────────────────────────────────────────────────

type Delim = '*' | '_' | '~'
type Token =
  | Inline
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
const URL_TAIL = /[.,;:!?'")\]]+$/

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

const pushText = (out: Inline[], v: string) => {
  if (!v) return
  const last = out[out.length - 1]
  if (last?.t === 'text') last.v += v
  else out.push({ t: 'text', v })
}

/**
 * Inline runs of one paragraph, heading, list item or table cell. A single scan, linear in the
 * text (no backtracking regex: a long line of unmatched `**`, `_`, backticks or brackets costs
 * the same as plain text): code spans first, then links and bare URLs, then emphasis matched
 * with one opener stack per kind of delimiter.
 */
export const parseInline = (source: string, depth = 0, tail = false): Inline[] => {
  // The end of a text still being written: a run of markers there may be half of a longer one,
  // an opener or a closer. It waits for what follows (see `Parse.streaming`).
  const text = tail ? source.replace(/[*_~`]+$/, '') : source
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
        // - one still being written is no path yet.
        const path = v.includes('/') ? workspacePathOf(v) : undefined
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
          tokens.push({ t: 'link', href, c: parseInline(text.slice(i + 1, close), depth + 1) })
          i = plain = end + 1
          continue
        }
        const path =
          end < n && end < newline[close + 2]
            ? workspaceLinkPath(text.slice(close + 2, end))
            : undefined
        if (path) {
          // A link with no words (`[](/media/a.png)`) reads as the file's name. (The `!` of an
          // image stays text, as for any link: dropped when the link completes, it would be text
          // taken off the screen while the answer streams.)
          flush(plain, i)
          const words = parseInline(text.slice(i + 1, close), depth + 1)
          tokens.push({
            t: 'file',
            path,
            c: words.length ? words : [{ t: 'text', v: path.slice(path.lastIndexOf('/') + 1) }],
          })
          i = plain = end + 1
          continue
        }
        if (
          tail &&
          end >= n &&
          (space[close + 2] >= n || (text[close + 2] === '<' && newline[close + 2] >= n))
        ) {
          // A link whose address is still being written: its text, as it will read.
          flush(plain, i)
          tokens.push(...parseInline(text.slice(i + 1, close), depth + 1))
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
        tokens.push(...parseInline(text.slice(i + 1, close), depth + 1))
        i = plain = n
        continue
      }
      i++
      continue
    }
    if ((c === 'h' || c === 'H') && URL_START.test(text.slice(i, i + 8)) && !isWord(text[i - 1])) {
      let end = space[i]
      for (let k = i; k < end; k++) {
        if ('<>()'.includes(text[k])) {
          end = k
          break
        }
      }
      const url = text.slice(i, end).replace(URL_TAIL, '')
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

  const root: Inline[] = []
  const frames: { out: Inline[]; node?: Inline & { c: Inline[] }; until: number }[] = [
    { out: root, until: -1 },
  ]
  tokens.forEach((tok, idx) => {
    const frame = frames[frames.length - 1]
    if (tok.t !== 'delim') {
      if (tok.t === 'text') pushText(frame.out, tok.v)
      else frame.out.push(tok)
      return
    }
    if (tok.match !== undefined && tok.match > idx) {
      const node = {
        t: tok.ch === '~' ? 'del' : tok.n === 2 ? 'strong' : 'em',
        c: [],
      } as Inline & { c: Inline[] }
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
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/
const HR = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/
const BULLET = /^( *)([-*+])\s+(.*)$/
const ORDERED = /^( *)(\d{1,9})[.)]\s+(.*)$/
const QUOTE = /^ {0,3}>\s?(.*)$/
const TABLE_RULE = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/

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

const alignOf = (cell: string): Align => {
  const c = cell.trim()
  const left = c.startsWith(':')
  const right = c.endsWith(':')
  return left && right ? 'center' : right ? 'right' : left ? 'left' : undefined
}

const startsBlock = (line: string, next: string | undefined): boolean =>
  FENCE.test(line) ||
  HEADING.test(line) ||
  HR.test(line) ||
  BULLET.test(line) ||
  ORDERED.test(line) ||
  QUOTE.test(line) ||
  (line.includes('|') && next !== undefined && TABLE_RULE.test(next) && next.includes('-'))

/**
 * The blocks of a Markdown text. `streaming`: the text is an answer still being written, so
 * what ends at its end is drawn as it will be when it is finished (an inline construct still
 * open - `parseInline`'s `tail`); `stream.ts` decides what of the last line is drawn at all.
 */
export const parseMarkdown = (text: string, depth = 0, streaming = false): Block[] => {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const out: Block[] = []
  let i = 0
  /** Whether line `k` is the last of a text still being written. */
  const last = (k: number) => streaming && k >= lines.length - 1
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
        c: parseInline(heading[2], 0, last(i)),
      })
      i++
      continue
    }
    if (HR.test(line)) {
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
    const next = lines[i + 1]
    if (line.includes('|') && next !== undefined && TABLE_RULE.test(next) && next.includes('-')) {
      const head = cells(line)
      const align = cells(next).map(alignOf)
      i += 2
      const rows: Inline[][][] = []
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        const row = cells(lines[i])
        // The cell being written is the last one that has anything in it.
        let open = -1
        if (last(i)) for (let k = 0; k < row.length; k++) if (row[k] !== '') open = k
        i++
        rows.push(head.map((_, k) => parseInline(row[k] ?? '', 0, k === open)))
      }
      out.push({ t: 'table', align, head: head.map((h) => parseInline(h)), rows })
      continue
    }
    if (BULLET.test(line) || ORDERED.test(line)) {
      const ordered = !BULLET.test(line)
      const first = (ordered ? ORDERED : BULLET).exec(line)!
      const indent = first[1].length
      const list: ListBlock = {
        t: 'list',
        ordered,
        start: ordered ? Number(first[2]) : 1,
        items: [],
      }
      while (i < lines.length) {
        const l = lines[i]
        const m = (ordered ? ORDERED : BULLET).exec(l)
        if (m && m[1].length <= indent + 1) {
          list.items.push({ c: parseInline(m[3], 0, last(i)) })
          i++
          continue
        }
        const nested = BULLET.exec(l) ?? ORDERED.exec(l)
        if (nested && nested[1].length > indent + 1 && list.items.length) {
          // One level of nesting: the deeper items go under the item before them.
          const subLines: string[] = []
          while (i < lines.length) {
            const s = BULLET.exec(lines[i]) ?? ORDERED.exec(lines[i])
            if (!s || s[1].length <= indent + 1) break
            subLines.push(lines[i++].slice(nested[1].length))
          }
          const sub = parseMarkdown(
            subLines.join('\n'),
            depth + 1,
            streaming && i >= lines.length,
          ).find((b): b is ListBlock => b.t === 'list')
          if (sub) list.items[list.items.length - 1].sub = sub
          continue
        }
        // A continuation line of the item (indented, not blank, not a new block).
        if (
          l.trim() &&
          /^\s+/.test(l) &&
          !startsBlock(l.trim(), lines[i + 1]) &&
          list.items.length
        ) {
          const item = list.items[list.items.length - 1]
          item.c.push({ t: 'br' }, ...parseInline(l.trim(), 0, last(i)))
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
      c: parseInline(body.map((l) => l.trim()).join('\n'), 0, streaming && i >= lines.length),
    })
  }
  return out
}
