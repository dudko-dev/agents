/**
 * The workspace files an answer NAMES in its text (`<MessageList showNamedFiles>`): pure, no
 * React, no DOM, no import. What it reads as a path, exactly:
 *
 * - an inline code span whose whole content is an absolute path - `` `/attachments/a.png` ``
 *   (one or more backticks, CommonMark's rule: closed by a run of the same length; the one space
 *   inside each end is dropped);
 * - the destination of a Markdown link or image - `[a](/media/a.jpg)`, `![a](/media/a.jpg "t")`,
 *   `[a](</notes/my notes.md>)` - percent-decoded.
 *
 * Nothing else: a path in plain words (`see /notes.md`), in a fenced code block (``` or ~~~ - a
 * listing, a command, an example: not something the answer hands over), in an indented block or
 * in a URL (`https://…`, `//host/…`) is not read. A path is absolute, one line, at most 512
 * characters, with no empty, `.` or `..` segment, no backslash or control character and no
 * trailing slash (a folder) - it is never normalised into another path: what is looked up is what
 * the answer wrote. Then {@link namedFilesOf} keeps only the paths that EXIST in the workspace's
 * listing - the one check that matters: a path that is not a file of the workspace is nothing.
 *
 * The scan is linear in the text, whatever the text holds (it runs while a message is drawn,
 * and the text is the model's - which a fetched page can steer): code spans by one pass over the
 * runs of backticks, links by a pattern that cannot backtrack across brackets, and no more than
 * {@link NAMED_FILES_TEXT_MAX} characters of it.
 */

/** The most files an answer is shown with (see {@link namedFilesOf}). */
export const NAMED_FILES_MAX = 12

/** The most distinct paths kept from one text (a bound on what is looked up, not on the scan). */
export const NAMED_FILES_SCAN_MAX = 200

/**
 * The most of a text that is scanned: the first 100,000 characters. That is about 25,000 tokens -
 * more than an answer that hands files over is (above most models' default output limit for one
 * answer); past it, the text is a dump (a file pasted back, a runaway answer), whose paths are a
 * listing, not files handed over. It bounds the scan's (linear) work to a few milliseconds.
 */
export const NAMED_FILES_TEXT_MAX = 100_000

const PATH_MAX = 512

/** `raw` as a workspace path, or `undefined` when it is not one (see the module's rules). */
export const workspacePathOf = (raw: string): string | undefined => {
  if (raw.length < 2 || raw.length > PATH_MAX) return undefined
  if (raw[0] !== '/' || raw[1] === '/') return undefined
  // Control characters (a line break among them), DEL, a backslash.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) return undefined
  const segments = raw.slice(1).split('/')
  for (const s of segments) {
    if (!s || s === '.' || s === '..' || s.trim() !== s) return undefined
  }
  return raw
}

/** The text with its fenced code blocks blanked out (the same length, line breaks kept). */
const withoutFences = (text: string): string => {
  const lines = text.split('\n')
  let fence: { char: string; size: number } | undefined
  for (let i = 0; i < lines.length; i++) {
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(lines[i])
    if (!fence) {
      if (open && !(open[1][0] === '`' && lines[i].slice(open[0].length).includes('`'))) {
        fence = { char: open[1][0], size: open[1].length }
        lines[i] = ' '.repeat(lines[i].length)
      }
      continue
    }
    const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(lines[i])
    if (close && close[1][0] === fence.char && close[1].length >= fence.size) fence = undefined
    lines[i] = ' '.repeat(lines[i].length)
  }
  return lines.join('\n')
}

const decoded = (s: string): string => {
  if (!s.includes('%')) return s
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/**
 * The code spans of a text, as CommonMark reads them: a run of backticks opens a span that the
 * next run of the SAME length closes (a run with no such run after it is just backticks). One
 * pass over the runs, and the closer of each found from a map of the next run of each length -
 * linear, where a regex with a back-reference tried every closer for every opener (a run of 300
 * backticks before 20,000 characters took seconds).
 */
const codeSpansOf = (text: string): { at: number; end: number; inner: string }[] => {
  const runs: { at: number; size: number }[] = []
  for (let i = text.indexOf('`'); i >= 0; i = text.indexOf('`', i)) {
    let j = i + 1
    while (j < text.length && text.charCodeAt(j) === 96) j++
    runs.push({ at: i, size: j - i })
    i = j
  }
  const next = new Array<number>(runs.length)
  const later = new Map<number, number>()
  for (let k = runs.length - 1; k >= 0; k--) {
    next[k] = later.get(runs[k].size) ?? -1
    later.set(runs[k].size, k)
  }
  const spans: { at: number; end: number; inner: string }[] = []
  for (let k = 0; k < runs.length;) {
    const close = next[k]
    if (close < 0) {
      k++
      continue
    }
    const open = runs[k]
    const end = runs[close].at + runs[close].size
    spans.push({ at: open.at, end, inner: text.slice(open.at + open.size, runs[close].at) })
    // The runs between the two are the span's content.
    k = close + 1
  }
  return spans
}

/**
 * A link or image: `[text](dest "title")`, the destination bare or in `<…>`. The text holds no
 * bracket at all - so a line of `[` is read once, not once from every `[` to the line's end.
 */
const LINK =
  /!?\[[^[\]\n]*\]\(\s*(<[^<>\n]+>|[^\s()<>]+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?\s*\)/g

/**
 * The workspace paths a text names, in the order they appear, each once, at most
 * {@link NAMED_FILES_SCAN_MAX}. Whether they exist is {@link namedFilesOf}'s question.
 */
export const pathsNamedIn = (text: string): string[] => {
  if (!text) return []
  const head = text.length > NAMED_FILES_TEXT_MAX ? text.slice(0, NAMED_FILES_TEXT_MAX) : text
  if (!head.includes('/')) return []
  const found: { at: number; path: string }[] = []
  let masked = withoutFences(head)
  // Code spans first, then blanked: a link written inside one is code, not a link.
  const spans = codeSpansOf(masked)
  const parts: string[] = []
  let from = 0
  for (const span of spans) {
    let inner = span.inner
    if (inner.length > 2 && inner.startsWith(' ') && inner.endsWith(' ')) inner = inner.slice(1, -1)
    const path = workspacePathOf(inner)
    if (path) found.push({ at: span.at, path })
    parts.push(masked.slice(from, span.at), ' '.repeat(span.end - span.at))
    from = span.end
  }
  masked = parts.join('') + masked.slice(from)
  for (const m of masked.matchAll(LINK)) {
    const dest = m[1].startsWith('<') ? m[1].slice(1, -1) : m[1]
    const path = workspacePathOf(decoded(dest))
    if (path) found.push({ at: m.index, path })
  }
  found.sort((a, b) => a.at - b.at)
  const out: string[] = []
  const seen = new Set<string>()
  for (const { path } of found) {
    if (seen.has(path)) continue
    seen.add(path)
    out.push(path)
    if (out.length >= NAMED_FILES_SCAN_MAX) break
  }
  return out
}

export interface NamedFilesOptions {
  /** Paths left out - the files the answer wrote, the media it made: they have chips already. */
  exclude?: Iterable<string>
  /** At most this many (default {@link NAMED_FILES_MAX}). */
  max?: number
}

/**
 * The paths of `named` (from {@link pathsNamedIn}) that are files of the workspace - `exists`
 * answers from its listing, never by reading or fetching anything -, without `exclude`, in order,
 * at most `max` (default 12: each chip of a picture reads its bytes for the thumbnail, and an
 * answer that lists a folder of two hundred files would otherwise read them all - the chips are
 * for the files the answer hands over, not a second file browser; the Files panel has them all).
 */
export const namedFilesOf = (
  named: readonly string[],
  exists: (path: string) => boolean,
  { exclude, max = NAMED_FILES_MAX }: NamedFilesOptions = {},
): string[] => {
  const skip = new Set(exclude ?? [])
  const out: string[] = []
  for (const path of named) {
    if (out.length >= max) break
    if (skip.has(path) || !exists(path)) continue
    skip.add(path)
    out.push(path)
  }
  return out
}
