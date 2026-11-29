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
 */

/** The most files an answer is shown with (see {@link namedFilesOf}). */
export const NAMED_FILES_MAX = 12

/** The most distinct paths read from one text: a bound on the work, whatever the answer holds. */
export const NAMED_FILES_SCAN_MAX = 200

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

/** Code spans: a run of backticks, its content, the same run again (no backtick right after). */
const CODE_SPAN = /(`+)([\s\S]*?[^`])\1(?!`)/g
/** A link or image: `[text](dest "title")`, the destination bare or in `<…>`. */
const LINK =
  /!?\[[^\]\n]*\]\(\s*(<[^<>\n]+>|[^\s()<>]+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?\s*\)/g

/**
 * The workspace paths a text names, in the order they appear, each once, at most
 * {@link NAMED_FILES_SCAN_MAX}. Whether they exist is {@link namedFilesOf}'s question.
 */
export const pathsNamedIn = (text: string): string[] => {
  if (!text || !text.includes('/')) return []
  const found: { at: number; path: string }[] = []
  let masked = withoutFences(text)
  // Code spans first, then blanked: a link written inside one is code, not a link.
  for (const m of masked.matchAll(CODE_SPAN)) {
    let inner = m[2]
    if (inner.length > 2 && inner.startsWith(' ') && inner.endsWith(' ')) inner = inner.slice(1, -1)
    const path = workspacePathOf(inner)
    if (path) found.push({ at: m.index, path })
  }
  masked = masked.replace(CODE_SPAN, (span) => ' '.repeat(span.length))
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
