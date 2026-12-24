// Keyset cursors. A cursor names the operation (checked as it is), holds a hash of the owner and
// every argument but the page's own (`limit`, `cursor`) and the sort key of the last item: used
// with another operation or other arguments it is not the place it names (`invalid_cursor`).
import { createHash } from 'node:crypto'
import { ErrorCode, StorageError } from './ports.ts'

/** What a cursor is bound to besides its operation. */
export const bindingOf = (args: Record<string, unknown>, owner: string): string => {
  const rest = Object.keys(args)
    .filter((k) => k !== 'limit' && k !== 'cursor' && k !== 'owner' && args[k] !== undefined)
    .sort()
    .map((k) => [k, args[k]])
  return createHash('sha256')
    .update(JSON.stringify([owner, rest]))
    .digest('hex')
    .slice(0, 16)
}

export const encodeCursor = (op: string, bind: string, key: readonly (string | number)[]): string =>
  Buffer.from(JSON.stringify([op, bind, ...key])).toString('base64url')

const bad = (why: string): StorageError => new StorageError(ErrorCode.invalidCursor, why)

/** What a cursor's text says, unchecked. */
export const readCursor = (cursor: string): unknown => {
  try {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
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
  const ok =
    Array.isArray(v) &&
    v.length === types.length + 2 &&
    v[0] === op &&
    v[1] === bind &&
    [...types].every((t, i) =>
      t === 'n'
        ? typeof v[i + 2] === 'number' && Number.isFinite(v[i + 2])
        : typeof v[i + 2] === 'string',
    )
  if (!ok) throw bad('the cursor is not one these arguments gave')
  return (v as unknown[]).slice(2) as (string | number)[]
}
