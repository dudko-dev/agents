// Keyset cursors. A cursor names the operation (checked as it is) and holds a hash of the owner and
// every argument but the page's own (`limit`, `cursor`) - the chat, the namespace, the prefix,
// `fromOrd` - and the sort key of the last item: used with another operation or other arguments it
// is not the place it names (`invalid_cursor`).
import { base64ToBytes, bytesToBase64, ErrorCode, StorageError } from './ports.ts'
import { Sha256 } from './sha256.ts'

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

/** What a cursor is bound to besides its operation. */
export const bindingOf = (args: Record<string, unknown>, owner: string): string => {
  const keys = Object.keys(args)
    .filter((k) => k !== 'limit' && k !== 'cursor' && k !== 'owner')
    .sort()
  const rest = keys.map((k) => [k, args[k]])
  const digest = new Sha256().update(encoder.encode(JSON.stringify([owner, rest]))).digest()
  let hex = ''
  for (let i = 0; i < 8; i += 1) hex += digest[i]!.toString(16).padStart(2, '0')
  return hex
}

export const encodeCursor = (op: string, bind: string, key: (string | number)[]): string =>
  bytesToBase64(encoder.encode(JSON.stringify([op, bind, ...key])))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')

const bad = (why: string): StorageError => new StorageError(ErrorCode.invalidCursor, why)

/** What a cursor's text says, unchecked. */
export const readCursor = (cursor: string): unknown => {
  try {
    const std = cursor.replaceAll('-', '+').replaceAll('_', '/')
    const bytes = base64ToBytes(std + '='.repeat((4 - (std.length % 4)) % 4))
    if (bytes === null) throw new Error('not base64')
    return JSON.parse(decoder.decode(bytes))
  } catch {
    throw bad('the cursor is not one this operation gave')
  }
}

/** The sort key a cursor holds. `types` names each part: `n` a number, `s` a string. */
export const decodeCursor = (
  op: string,
  bind: string,
  types: string,
  cursor: string,
): (string | number)[] => {
  const v = readCursor(cursor)
  if (!Array.isArray(v) || v.length !== types.length + 2 || v[0] !== op || v[1] !== bind) {
    throw bad('the cursor is not one these arguments gave')
  }
  for (let i = 0; i < types.length; i += 1) {
    const part: unknown = v[i + 2]
    const ok =
      types[i] === 'n'
        ? typeof part === 'number' && Number.isFinite(part)
        : typeof part === 'string'
    if (!ok) throw bad('the cursor is not one these arguments gave')
  }
  return v.slice(2) as (string | number)[]
}
