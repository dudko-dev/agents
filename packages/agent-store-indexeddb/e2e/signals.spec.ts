// What a host must be told when the database is taken from under it, or cannot be opened: a
// version change, a delete, a browser that closed the connection, a newer schema, a blocked
// upgrade, a database whose contents are not a store - and the three answers to "is it there".
import { expect, ORIGIN, test } from './helpers.ts'

test('another release asking for a newer version detaches the instance, and the first cause stands', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const s = await __lib.IndexedDbStorage.open('up', { broadcast: false })
    await s.call('chats.put', { id: 'c', title: 't', createdAt: 1, contentAt: 1 })
    const events: unknown[] = []
    s.onDetached((d: unknown) => events.push(d))
    // Another tab running a newer release: version 2 of the same database.
    await new Promise<void>((resolve, reject) => {
      const r = indexedDB.open('up', 2)
      r.onupgradeneeded = () => {}
      r.onsuccess = () => {
        r.result.close()
        resolve()
      }
      r.onerror = () => reject(r.error)
    })
    const late: unknown[] = []
    s.onDetached((d: unknown) => late.push(d))
    const after = await __lib.t.attempt(() => s.call('chats.get', { id: 'c' }))
    const write = await __lib.t.attempt(() =>
      s.call('chats.put', { id: 'd', title: 't', createdAt: 1, contentAt: 1 }),
    )
    // Then the database is deleted too: the instance has said what happened to it already.
    await __lib.IndexedDbStorage.deleteDatabase('up')
    const reopened = await __lib.t.attempt(async () => {
      const n = await __lib.IndexedDbStorage.open('up', { broadcast: false })
      await n.close()
      return 'opened'
    })
    return { events, late, detached: s.detached, after, write, reopened }
  })
  expect(out.events).toHaveLength(1)
  expect(out.events[0]).toMatchObject({ reason: 'upgradedElsewhere', code: 'schema_too_new' })
  // A listener added after the event does not get it; it reads `detached`.
  expect(out.late).toEqual([])
  expect(out.detached).toMatchObject({ reason: 'upgradedElsewhere' })
  expect(out.after.error.code).toBe('schema_too_new')
  expect(out.write.error.code).toBe('schema_too_new')
  // The database was deleted meanwhile, so opening makes a new one.
  expect(out.reopened.ok).toBe('opened')
})

test('opening a database that a newer release made is schema_too_new, naming its version', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const r = indexedDB.open('newer', 7)
      r.onupgradeneeded = () => {}
      r.onsuccess = () => {
        r.result.close()
        resolve()
      }
      r.onerror = () => reject(r.error)
    })
    const opened = await __lib.t.attempt(() =>
      __lib.IndexedDbStorage.open('newer', { broadcast: false }),
    )
    // Refused: the connection is let go, so a delete is not kept waiting by it.
    let blocked = 0
    await __lib.IndexedDbStorage.deleteDatabase('newer', () => (blocked += 1))
    return { opened, blocked }
  })
  expect(out.opened.error.code).toBe('schema_too_new')
  expect(out.opened.error.message).toMatch(/version 7/)
  expect(out.blocked).toBe(0)
})

test('deleting the database from this page or another tab detaches the instance', async ({
  app,
  tab,
}) => {
  const other = await tab()
  await app.evaluate(async () => {
    const s = await __lib.IndexedDbStorage.open('gone', { broadcast: false })
    Object.assign(globalThis, { __gone: s, __events: [] as unknown[] })
    s.onDetached((d: unknown) => (globalThis as any).__events.push(d))
  })
  await other.evaluate(() => __lib.IndexedDbStorage.deleteDatabase('gone'))
  const out = await app.evaluate(async () => {
    const s = (globalThis as any).__gone
    return {
      events: (globalThis as any).__events,
      call: await __lib.t.attempt(() => s.call('chats.list', {})),
    }
  })
  expect(out.events).toHaveLength(1)
  expect(out.events[0]).toMatchObject({ reason: 'deleted', code: 'store_unusable' })
  expect(out.call.error.code).toBe('store_unusable')
})

test('an upgrade that another tab (an older release) holds up is reported as blocked, not failed', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const first = await __lib.IndexedDbStorage.open('blocked', { broadcast: false })
    await first.close()
    // A connection that ignores `versionchange`, as a tab of an older release does.
    const stuck: IDBDatabase = await new Promise((resolve) => {
      const r = indexedDB.open('blocked')
      r.onsuccess = () => resolve(r.result)
    })
    let blocked = 0
    const opening = __lib.IndexedDbStorage.open('blocked', {
      broadcast: false,
      idbVersion: 2,
      onBlocked: () => (blocked += 1),
    })
    let settled = false
    opening.then(
      () => (settled = true),
      () => (settled = true),
    )
    await __lib.t.sleep(700)
    const during = { blocked, settled }
    stuck.close()
    const s = await opening
    const works = await s.call('chats.list', {})
    await s.close()
    return { during, blockedAfter: blocked, works }
  })
  // Told, not failed, and not given up on: it goes through the moment the other tab lets go.
  expect(out.during.blocked).toBeGreaterThanOrEqual(1)
  expect(out.during.settled).toBe(false)
  expect(out.works.items).toEqual([])
})

test('a delete that a stuck connection holds up is reported as blocked and goes through later', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const s = await __lib.IndexedDbStorage.open('del-blocked', { broadcast: false })
    await s.close()
    const stuck: IDBDatabase = await new Promise((resolve) => {
      const r = indexedDB.open('del-blocked')
      r.onsuccess = () => resolve(r.result)
    })
    let blocked = 0
    const deleting = __lib.IndexedDbStorage.deleteDatabase('del-blocked', () => (blocked += 1))
    let settled = false
    deleting.then(() => (settled = true))
    await __lib.t.sleep(700)
    const during = { blocked, settled }
    stuck.close()
    await deleting
    return { during, exists: await __lib.IndexedDbStorage.exists('del-blocked') }
  })
  expect(out.during.blocked).toBeGreaterThanOrEqual(1)
  expect(out.during.settled).toBe(false)
  expect(out.exists).toBe('no')
})

test('the browser closing the connection (site data cleared) detaches the instance', async ({
  app,
  context,
}) => {
  await app.evaluate(async () => {
    const s = await __lib.IndexedDbStorage.open('cleared', { broadcast: false })
    await s.call('chats.put', { id: 'c', title: 't', createdAt: 1, contentAt: 1 })
    Object.assign(globalThis, { __cleared: s, __events: [] as unknown[] })
    s.onDetached((d: unknown) => (globalThis as any).__events.push(d))
  })
  const cdp = await context.newCDPSession(app)
  await cdp.send('Storage.clearDataForOrigin', { origin: ORIGIN, storageTypes: 'indexeddb' })
  await app.waitForFunction(() => (globalThis as any).__events.length > 0)
  const out = await app.evaluate(async () => ({
    events: (globalThis as any).__events,
    call: await __lib.t.attempt(() => (globalThis as any).__cleared.call('chats.list', {})),
  }))
  expect(out.events).toHaveLength(1)
  expect(out.events[0]).toMatchObject({ reason: 'closedByBrowser', code: 'store_unusable' })
  expect(out.call.error.code).toBe('store_unusable')
})

test('a write that finds a newer schema in the database refuses, rolls back and detaches', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const s = await __lib.IndexedDbStorage.open('stamped', { broadcast: false })
    await s.call('chats.put', { id: 'c', title: 't', createdAt: 1, contentAt: 1 })
    const events: unknown[] = []
    s.onDetached((d: unknown) => events.push(d))
    // A newer release stamps the store without changing the IndexedDB version.
    const raw: IDBDatabase = await new Promise((resolve) => {
      const r = indexedDB.open('stamped')
      r.onsuccess = () => resolve(r.result)
    })
    await new Promise<void>((resolve, reject) => {
      const tx = raw.transaction('meta', 'readwrite')
      tx.objectStore('meta').put({ key: 'schema_version', value: '2', _pk: ['schema_version'] })
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    raw.close()
    const read = await __lib.t.attempt(() => s.call('chats.get', { id: 'c' }))
    const write = await __lib.t.attempt(() =>
      s.call('chats.put', { id: 'd', title: 't', createdAt: 1, contentAt: 1 }),
    )
    const after = await __lib.t.attempt(() => s.call('chats.get', { id: 'd' }))
    return { events, read, write, after }
  })
  // A read still sees the data (nothing is written by it) ...
  expect(out.read.ok).toBeTruthy()
  // ... a write refuses, and from then on everything does.
  expect(out.write.error.code).toBe('schema_too_new')
  expect(out.events).toHaveLength(1)
  expect(out.events[0]).toMatchObject({ reason: 'newerSchema', code: 'schema_too_new' })
  expect(out.after.error.code).toBe('schema_too_new')
})

test('a database with data and no schema version is not a store: store_unusable, and nothing is stamped', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const c = await __lib.ConformanceStore.open('unusable')
    await c.call('chats.put', { id: 'c', title: 't', createdAt: 1, contentAt: 1 })
    // Take the schema row away: the data stays, and nothing says what schema it is in.
    await c.core.rawDatabase.delete('meta', ['schema_version'])
    await c.close()
    const opened = await __lib.t.attempt(() =>
      __lib.IndexedDbStorage.open('unusable', { broadcast: false }),
    )
    // The refused connection is let go (nothing is held up by it) ...
    await __lib.IndexedDbStorage.deleteDatabase('unusable')
    // ... and an EMPTY database with no schema row is just a new store.
    const empty = await __lib.ConformanceStore.open('empty-no-row')
    await empty.core.rawDatabase.delete('meta', ['schema_version'])
    await empty.close()
    const reopened = await __lib.t.attempt(async () => {
      const s = await __lib.IndexedDbStorage.open('empty-no-row', { broadcast: false })
      const info = await s.call('store.info', {})
      await s.close()
      return info
    })
    return { opened, reopened }
  })
  expect(out.opened.error.code).toBe('store_unusable')
  expect(out.reopened.ok).toEqual({ schemaVersion: 1 })
})

test('"is it there" has three answers, and a browser that cannot list databases never says no', async ({
  app,
}) => {
  const out = await app.evaluate(async () => {
    const S = __lib.IndexedDbStorage
    const s = await S.open('present', { broadcast: false })
    const answers: Record<string, unknown> = {
      present: await S.exists('present'),
      absent: await S.exists('absent'),
    }
    const real = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(indexedDB), 'databases')!
    // Firefox before 126: no `databases()` at all.
    Object.defineProperty(indexedDB, 'databases', { value: undefined, configurable: true })
    answers.missingList = [await S.exists('present'), await S.exists('absent')]
    // A list that fails.
    Object.defineProperty(indexedDB, 'databases', {
      value: () => Promise.reject(new Error('no')),
      configurable: true,
    })
    answers.failingList = [await S.exists('present'), await S.exists('absent')]
    // A list that throws at once.
    Object.defineProperty(indexedDB, 'databases', {
      value: () => {
        throw new Error('no')
      },
      configurable: true,
    })
    answers.throwingList = [await S.exists('present'), await S.exists('absent')]
    delete (indexedDB as any).databases
    void real
    // Opening does not need the list.
    const without = await S.open('opened-without-list', { broadcast: false })
    await without.close()
    await s.close()
    answers.again = await S.exists('present')
    return answers
  })
  expect(out.present).toBe('yes')
  expect(out.absent).toBe('no')
  expect(out.missingList).toEqual(['unknown', 'unknown'])
  expect(out.failingList).toEqual(['unknown', 'unknown'])
  expect(out.throwingList).toEqual(['unknown', 'unknown'])
  expect(out.again).toBe('yes')
})

test('an instance that was closed stops calling listeners and refuses calls', async ({ app }) => {
  const out = await app.evaluate(async () => {
    const s = await __lib.IndexedDbStorage.open('closed', { broadcast: false })
    const heard: unknown[] = []
    s.onNotice((n: unknown) => heard.push(n))
    await s.call('chats.put', { id: 'c', title: 't', createdAt: 1, contentAt: 1 })
    await s.close()
    await s.close()
    const call = await __lib.t.attempt(() => s.call('chats.list', {}))
    return { heard, call }
  })
  expect(out.heard).toEqual([{ kind: 'chats', op: 'put', key: 'c' }])
  expect(out.call.error.message).toMatch(/closed/)
})
