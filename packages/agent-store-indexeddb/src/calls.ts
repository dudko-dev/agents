// What a store written over `call(op, args)` needs and no operation is: the key rule, the order of
// a store's calls, a listing read to its end. `./vfs` and the app's stores on the ports share them.
import { PAGE_MAX, legacyId, type StorageBackend } from './ports.ts'

/** What such a store is given: one `call` per operation of the ports. */
export type PortBackend = Pick<StorageBackend, 'call'>

export type PlainObject = Record<string, unknown>

export const asObject = (v: unknown): PlainObject | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as PlainObject) : null

/**
 * The key rule: the id a backend holds for the key the host uses (`legacyId`: the key itself when
 * it is a valid id, else a deterministic one), and the key itself as `legacyKey` where the two
 * differ - the rule the move of the previous release's data (`./move/ids.ts`) uses too, so a
 * migrated record and one these stores write agree on the id of a key.
 */
export const keyOf = (key: string): { id: string; legacyKey?: string } => {
  const id = legacyId(key)
  return id === key ? { id } : { id, legacyKey: key }
}

/**
 * The calls of one store in the order they were made. Encoding a value can wait for a Blob's bytes,
 * so a later call must not overtake an earlier one on its way to the backend: IndexedDB kept them
 * in order (a put clones at once, a read after it sees it), and so does this.
 */
export const inOrder = (): (<T>(job: () => Promise<T>) => Promise<T>) => {
  let last: Promise<unknown> = Promise.resolve()
  return <T>(job: () => Promise<T>): Promise<T> => {
    const out = last.then(job)
    last = out.catch(() => undefined)
    return out
  }
}

/**
 * The order of a store whose reads need not wait for each other: writes one after the other in the
 * order they were made, a read after the writes made before it.
 */
export const turns = () => {
  const write = inOrder()
  return {
    write,
    read: <T>(job: () => Promise<T>): Promise<T> => write(async () => undefined).then(job),
  }
}

/** Every item of a listing, a page at a time. */
export const readAllPages = async (
  backend: PortBackend,
  op: string,
  args: Record<string, unknown>,
): Promise<PlainObject[]> => {
  const out: PlainObject[] = []
  let cursor: string | undefined
  do {
    const page = asObject(
      await backend.call(op, {
        ...args,
        limit: PAGE_MAX,
        ...(cursor === undefined ? {} : { cursor }),
      }),
    )
    const items = page?.items
    if (Array.isArray(items)) for (const item of items) out.push(item as PlainObject)
    cursor = typeof page?.next === 'string' ? page.next : undefined
  } while (cursor !== undefined)
  return out
}
