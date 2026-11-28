import type { Page } from '@playwright/test'

/**
 * Where a secret is found AT REST in the page's origin, as it is: every row of every IndexedDB
 * database (keys and values, binary read as bytes), Web Storage, the names of what Cache
 * Storage holds. `rows` is what was looked at, cut short (to show the scan reached the vault).
 */
export const findAtRest = (page: Page, secret: string) =>
  page.evaluate(async (key) => {
    const text = (v: unknown): string => {
      if (v instanceof ArrayBuffer) return new TextDecoder('latin1').decode(v)
      if (ArrayBuffer.isView(v)) return new TextDecoder('latin1').decode(v as Uint8Array)
      if (v instanceof CryptoKey) return `[CryptoKey extractable=${v.extractable}]`
      if (Array.isArray(v)) return v.map(text).join('|')
      if (v && typeof v === 'object')
        return Object.entries(v)
          .map(([k, x]) => `${k}=${text(x)}`)
          .join('|')
      return String(v)
    }
    const where: string[] = []
    const rows: string[] = []
    for (const store of [localStorage, sessionStorage]) {
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i)!
        rows.push(`web storage ${k}: ${(store.getItem(k) ?? '').slice(0, 80)}`)
        if (`${k}${store.getItem(k)}`.includes(key)) where.push(`web storage ${k}`)
      }
    }
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((ok, ko) => {
        const r = indexedDB.open(name!)
        r.onsuccess = () => ok(r.result)
        r.onerror = () => ko(r.error)
      })
      for (const storeName of Array.from(db.objectStoreNames)) {
        const [keys, values] = await Promise.all(
          (['getAllKeys', 'getAll'] as const).map(
            (op) =>
              new Promise<unknown[]>((ok, ko) => {
                const r = db.transaction(storeName).objectStore(storeName)[op]()
                r.onsuccess = () => ok(r.result as unknown[])
                r.onerror = () => ko(r.error)
              }),
          ),
        )
        values.forEach((row, i) => {
          const t = `${text(keys[i])} => ${text(row)}`
          rows.push(`${name}/${storeName}: ${t.slice(0, 80)}`)
          if (t.includes(key)) where.push(`indexeddb ${name}/${storeName}`)
        })
      }
      db.close()
    }
    for (const cache of await caches.keys()) {
      for (const req of await (await caches.open(cache)).keys())
        if (req.url.includes(key)) where.push(`cache ${req.url}`)
    }
    if (location.href.includes(key)) where.push('the address')
    return { where, rows }
  }, secret)

/** Where a secret is held by React: every fiber's props and hook state, walked as values. */
export const findInReact = (page: Page, secret: string) =>
  page.evaluate((key) => {
    const root = document.getElementById('root')!
    const prop = Object.keys(root).find((k) => k.startsWith('__reactContainer$'))!
    const seen = new WeakSet<object>()
    const hits: string[] = []
    let visited = 0
    const scan = (value: unknown, path: string, depth: number) => {
      if (visited++ > 2_000_000 || depth > 12) return
      if (typeof value === 'string') {
        if (value.includes(key)) hits.push(path)
        return
      }
      if (!value || typeof value !== 'object' || seen.has(value)) return
      seen.add(value)
      if (value instanceof Node || value instanceof Window) return
      for (const k of Object.keys(value)) {
        if (k === 'return' || k === '_owner' || k.startsWith('__react') || k === 'stateNode')
          continue
        let v: unknown
        try {
          v = (value as Record<string, unknown>)[k]
        } catch {
          continue
        }
        scan(v, `${path}.${k}`, depth + 1)
      }
    }
    const walk = (fiber: Record<string, unknown> | null) => {
      for (let f = fiber; f; f = f.sibling as Record<string, unknown> | null) {
        scan(f.memoizedProps, `${String((f.type as { name?: string })?.name ?? f.type)}.props`, 0)
        scan(f.memoizedState, `${String((f.type as { name?: string })?.name ?? f.type)}.state`, 0)
        walk(f.child as Record<string, unknown> | null)
      }
    }
    walk(
      (root as unknown as Record<string, Record<string, unknown>>)[prop].child as Record<
        string,
        unknown
      >,
    )
    return hits.slice(0, 5)
  }, secret)
