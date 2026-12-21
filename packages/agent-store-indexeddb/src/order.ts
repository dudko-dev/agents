// The order of keys, and the one place where IndexedDB's is made the contract's (pure: no browser
// here, so a test runs it in Node).
//
// IndexedDB compares strings by UTF-16 code unit. The contract orders every id, path and key by
// Unicode code point (the order of the UTF-8 bytes), and the two disagree exactly where a character
// above U+FFFF (a surrogate pair, D800..DFFF) meets one of U+E000..U+FFFF: by code unit the pair is
// BELOW them, by code point above. So a string that is part of a key is stored remapped, `ck`: the
// units E000..FFFF move down to D800..F7FF and the surrogates move up to F800..FFFF. The map is a
// bijection that keeps the order of everything the contract orders (the original string stays in
// the row; the key is only for ordering and for finding).
import { compareCodePoints } from './ports.ts'

/**
 * A string as the part of a key it is (see the file comment). Ids made of characters below
 * U+D800 (nearly every id) come back as they are.
 */
export const ck = (s: string): string => {
  const n = s.length
  let i = 0
  while (i < n && s.charCodeAt(i) < 0xd800) i += 1
  if (i === n) return s
  const out: number[] = new Array<number>(n)
  for (let j = 0; j < n; j += 1) {
    const u = s.charCodeAt(j)
    out[j] = u < 0xd800 ? u : u <= 0xdfff ? u + 0x2000 : u - 0x800
  }
  // In slices: String.fromCharCode(...out) of a long string overflows the argument limit.
  let text = ''
  for (let at = 0; at < n; at += 8192) {
    text += String.fromCharCode(...out.slice(at, at + 8192))
  }
  return text
}

/**
 * The smallest string above every string that starts with `prefix` (by code point), or null when
 * there is none (the prefix is all U+10FFFF).
 */
export const prefixUpperBound = (prefix: string): string | null => {
  const points = [...prefix].map((c) => c.codePointAt(0)!)
  while (points.length > 0) {
    const last = points.pop()!
    let next = last + 1
    if (next === 0xd800) next = 0xe000 // a surrogate is not a character
    if (next <= 0x10ffff) return String.fromCodePoint(...points, next)
  }
  return null
}

/** The order of `compareCodePoints`, on remapped strings (what IndexedDB gives for keys). */
export const compareKeyed = (a: string, b: string): number => {
  const x = ck(a)
  const y = ck(b)
  return x === y ? 0 : x < y ? -1 : 1
}

/** Whether the remap keeps the order the contract wants for `a` and `b` (a test's question). */
export const keepsOrder = (a: string, b: string): boolean =>
  Math.sign(compareKeyed(a, b)) === Math.sign(compareCodePoints(a, b))
