// The ids a move gives: the contract's key rule, and the ids of the messages of an OLD chat (by the
// contract's rules, `packages/agent-protocol/storage/reference/backup.ts` `fixMessageIds` and the
// README's "Reading a backup whole": the same chat gives the same ids here and in every other
// implementation).
//
// - a message with no id gets `legacy-` and the lower-case base32 (RFC 4648, no padding) of the
//   SHA-256 of `"<chatId>\n<index>"` - the chat's key as the old store has it, the message's place
//   in the chat counted from 0;
// - an id that is empty, has a control character (or is longer than an id may be) is `legacyId` of
//   itself, and the original is kept as the row's `legacyKey`;
// - a repeated id: the first message keeps it, each later one is `<id>~<k>` for the smallest k >= 2
//   that no message of the chat has as its id (the ids as given count, and those made so far).
import { ID_MAX_CHARS, legacyId } from '../ports.ts'
import { Sha256 } from '../sha256.ts'

const encoder = new TextEncoder()

/** The id a key of an old store gets, and the key it had when that is not the id. */
export const keyOf = (key: string): { id: string; legacyKey?: string } => {
  const id = legacyId(key)
  return id === key ? { id } : { id, legacyKey: key }
}

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567'

/** RFC 4648 base32, lower case, no padding. */
export const base32 = (bytes: Uint8Array): string => {
  let out = ''
  let bits = 0
  let value = 0
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
    value &= (1 << bits) - 1
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31]
  return out
}

/** The id of the message at `index` of the chat `chatId` when it has none. */
export const generatedMessageId = (chatId: string, index: number): string =>
  `legacy-${base32(new Sha256().update(encoder.encode(`${chatId}\n${index}`)).digest())}`

const codePoints = (s: string): number => {
  let n = 0
  for (const _ of s) n += 1
  return n
}

/** An id the ports cannot hold as it is: empty, with a control character, or too long. */
export const breaksIdRules = (id: string): boolean => {
  if (id === '' || codePoints(id) > ID_MAX_CHARS) return true
  for (let i = 0; i < id.length; i += 1) {
    const c = id.charCodeAt(i)
    if (c < 0x20 || c === 0x7f) return true
  }
  return false
}

const withSuffix = (id: string, k: number): string => {
  const suffix = `~${k}`
  return `${[...id].slice(0, ID_MAX_CHARS - suffix.length).join('')}${suffix}`
}

/** `ids` made different, nothing dropped (see above): the same list gives the same ids. */
export const uniqueMessageIds = (ids: readonly string[]): string[] => {
  const given = new Set(ids)
  const taken = new Set<string>()
  return ids.map((id) => {
    let own = id
    for (let k = 2; taken.has(own); k += 1) {
      own = withSuffix(id, k)
      if (given.has(own)) own = id
    }
    taken.add(own)
    return own
  })
}
