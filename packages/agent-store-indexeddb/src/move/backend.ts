// What the move and its handlers share when they talk to the new store through its ports: reading
// every page of a list, reading an answer without trusting its static type, and putting bytes in
// as a blob.
import { INLINE_MAX_BYTES, PAGE_MAX, type StorageBackend } from '../ports.ts'

export { INLINE_MAX_BYTES }

export type Obj = { [key: string]: unknown }

/** An answer's object, or null. */
export const asObject = (v: unknown): Obj | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : null

/** An answer's `items`. */
export const answerItems = (page: unknown): Obj[] => {
  const items = asObject(page)?.items
  return Array.isArray(items) ? items.map(asObject).filter((x): x is Obj => x !== null) : []
}

/**
 * Every item of a list operation, a page at a time: `each` sees one page and nothing of the others
 * is kept - for a list too big to hold. `args` are the operation's own arguments; the page size is
 * the contract's largest.
 */
export const forEachPage = async (
  backend: StorageBackend,
  op: string,
  each: (page: Obj[]) => void | Promise<void>,
  args: Record<string, unknown> = {},
): Promise<void> => {
  let cursor: string | undefined
  do {
    const page = await backend.call(op, {
      ...args,
      limit: PAGE_MAX,
      ...(cursor === undefined ? {} : { cursor }),
    })
    await each(answerItems(page))
    const next = asObject(page)?.next
    cursor = typeof next === 'string' ? next : undefined
  } while (cursor !== undefined)
}

/** Every item of a list operation, from the first page until there is none left. */
export const readAllPages = async (
  backend: StorageBackend,
  op: string,
  args: Record<string, unknown> = {},
): Promise<Obj[]> => {
  const out: Obj[] = []
  await forEachPage(backend, op, (page) => void out.push(...page), args)
  return out
}

export { BLOB_PART_BYTES, putBlob } from '../put-blob.ts'
