// How a write to a site with access set up (`ApprovalView.siteWrite`, the core's
// `egress.siteHeaders`) is shown.

import { previewValue } from './format.js'

// What would be unseen, or would reorder the text around it, in a body shown to be agreed to:
// controls (but tab and the line's ends), direction marks and overrides, line and paragraph
// separators, the zero-width space and the invisibles. The joiners that words and emoji are
// written with stay.
const UNSEEN =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g

const written = (char: string): string => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`

// Deeper than this a line is not indented further: the text shown stays in proportion to the body.
const DEPTH_MAX = 16

/**
 * JSON laid out on lines by the whitespace between its tokens alone: every token is copied as it
 * is written - a repeated key, a number no double holds, an escape.
 */
const laidOut = (json: string): string => {
  // (JSON closes every string: the optional quote only keeps the search linear.)
  const tokens = json.match(/"(?:\\[\s\S]|[^"\\])*"?|[{}[\]:,]|[^\s"{}[\]:,]+/g) ?? []
  const line = (depth: number): string => `\n${'  '.repeat(Math.min(depth, DEPTH_MAX))}`
  let out = ''
  let depth = 0
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!
    if (token === '{' || token === '[') {
      const close = token === '{' ? '}' : ']'
      if (tokens[i + 1] === close) {
        out += token + close
        i += 1
      } else {
        depth += 1
        out += token + line(depth)
      }
    } else if (token === '}' || token === ']') {
      depth -= 1
      out += line(depth) + token
    } else if (token === ',') out += token + line(depth)
    else out += token === ':' ? ': ' : token
  }
  return out
}

/**
 * The body of a write as a card shows it, whole: one sent as JSON laid out on lines (only the
 * whitespace between its tokens differs from what is sent), any other as it is. A character that
 * would be unseen or would reorder the text is written as `\uXXXX`.
 */
export const readableBody = (body: string, contentType?: string): string => {
  let text = body
  if (contentType?.startsWith('application/json')) {
    try {
      JSON.parse(body)
      text = laidOut(body)
    } catch {
      /* not JSON after all: as it is */
    }
  }
  return text.replace(UNSEEN, written)
}

const WRITES = /^(?:post|put|patch|delete)$/i

/**
 * The one-line preview of a call's input (`previewValue`), but for a `web_fetch` that writes: its
 * method and address rather than its JSON.
 */
export const toolInputPreview = (name: string, input: unknown): string => {
  const { method, url } = (input ?? {}) as { method?: unknown; url?: unknown }
  if (name === 'web_fetch' && typeof method === 'string' && WRITES.test(method)) {
    try {
      const at = new URL(url as string)
      if (at.protocol === 'https:') {
        return previewValue(`${method.toUpperCase()} ${at.host}${at.pathname}${at.search}`)
      }
    } catch {
      /* no address: as any other input */
    }
  }
  return previewValue(input)
}
