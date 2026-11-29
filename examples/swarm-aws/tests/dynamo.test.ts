// DynamoDB as the store (dynamo.ts), on DynamoDB Local: the keys, the optimistic transaction (a
// conflict runs the function again; a session's lock; what is listed under it), a commit whose
// answer is lost (sent again under its token, applied once), DynamoDB's limits refused before
// they are met, and the values larger than an item (parts written ahead, named by the
// transaction, collected by age - never because "the transaction did not commit").
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import {
  assertId,
  collectParts,
  COMMIT_SENDS,
  discardUnnamed,
  docIdOf,
  docOf,
  dueSessions,
  getBlob,
  getItem,
  getItems,
  INLINE_CHARS,
  InvalidIdError,
  isStoreBusy,
  MAX_ACTIONS,
  PART_CHARS,
  putBlob,
  putItem,
  query,
  readBlob,
  splitText,
  StoreBusyError,
  storeText,
  sweepShardOf,
  transact,
  TransactionTooLargeError,
  type IColl,
  type IRef,
  streamDocOf,
} from '../src/dynamo.ts'
import { ambiguous, closeStores, newStore, sentTransactions, SKIP } from './helpers/store.ts'

after(closeStores)

const at = (sk: string, pk = 's#a'): IRef => ({ pk, sk })
const under = (prefix: string, pk = 's#a'): IColl => ({ pk, prefix })

test('ids: a session id is checked, a name that is not an id is encoded, never a separator', () => {
  assert.equal(assertId('abc_DEF-123'), 'abc_DEF-123')
  for (const bad of ['', 'a/b', 'a#b', 'a b', '..', 'x'.repeat(65), 'a|b']) {
    assert.throws(() => assertId(bad), InvalidIdError, bad)
  }
  assert.equal(docIdOf('subagent-s1-run.1'), 'subagent-s1-run.1')
  for (const name of ['a/b', 'a b', 'ü', 'a|b', '']) {
    const id = docIdOf(name)
    assert.match(id, /^~[A-Za-z0-9_-]*$/, name)
    assert.ok(!id.includes('/'))
  }
  assert.throws(() => docIdOf('/'.repeat(2000)), InvalidIdError)
})

test('keys: everything of a session is in ITS partition', { skip: SKIP }, async () => {
  const { paths } = await newStore()
  const refs = [
    paths.session('s1'),
    paths.blob('s1', 'state'),
    paths.run('s1', 'run-1'),
    paths.lease('s1', 'run-1'),
    paths.phase('s1', 'turn:1', 0),
    docOf(paths.journal('s1', 'run-1'), 'e'),
    docOf(paths.events('s1'), 'k'),
    docOf(paths.events('s1/item/node/2'), 'k'),
    docOf(paths.parked('s1'), 'i'),
    docOf(paths.children('s1'), 'c'),
    docOf(paths.settled('s1', 'pipeline-s1-x'), '1'),
    docOf(paths.outbox('s1'), '1'),
    docOf(paths.turnRuns('s1/item', 1), '1'),
  ]
  for (const ref of refs) assert.equal(ref.pk, 's#s1')
  assert.equal(new Set(refs.map((r) => r.sk)).size, refs.length)
  assert.throws(() => paths.session('s1/../s2'), InvalidIdError)
  assert.throws(() => paths.events('a#b/item'), InvalidIdError)
  assert.notEqual(paths.limiter('global').pk, 's#global')
})

test(
  'a transaction: writes commit together, are read back, and a version moves',
  { skip: SKIP },
  async () => {
    const { db } = await newStore()
    await transact(db, async (u) => {
      assert.equal(await u.get(at('a')), undefined)
      u.set(at('a'), { n: 1 })
      u.set(at('b'), { n: 2 })
      assert.deepEqual(await u.get(at('a')), { n: 1 })
    })
    assert.deepEqual(await getItem(db, at('a')), { n: 1 })
    assert.deepEqual(await getItems(db, [at('b'), at('zz'), at('a')]), [
      { n: 2 },
      undefined,
      { n: 1 },
    ])
    await transact(db, async (u) => {
      await u.get(at('a'))
      u.delete(at('a'))
      assert.equal(await u.get(at('a')), undefined)
    })
    assert.equal(await getItem(db, at('a')), undefined)
  },
)

test('a transaction that throws writes nothing', { skip: SKIP }, async () => {
  const { db } = await newStore()
  await assert.rejects(
    transact(db, async (u) => {
      u.set(at('a'), { n: 1 })
      throw new Error('no')
    }),
    /no/,
  )
  assert.equal(await getItem(db, at('a')), undefined)
})

test(
  'two writers of one item: one commits, the other runs AGAIN on what the first left',
  { skip: SKIP },
  async () => {
    const { db } = await newStore()
    await putItem(db, at('n'), { n: 0 })
    let runs = 0
    await Promise.all(
      Array.from({ length: 6 }, () =>
        transact(db, async (u) => {
          runs += 1
          const row = await u.get<{ n: number }>(at('n'))
          u.set(at('n'), { n: row!.n + 1 })
        }),
      ),
    )
    assert.deepEqual(await getItem(db, at('n')), { n: 6 })
    assert.ok(runs > 6, `no transaction ran again (${runs} runs)`)
  },
)

test(
  'an item only READ is checked at the commit: a write that decided on it runs again',
  { skip: SKIP },
  async () => {
    const { db } = await newStore()
    await putItem(db, at('fence'), { fence: 0 })
    let runs = 0
    const out = await transact(db, async (u) => {
      runs += 1
      const fence = await u.get<{ fence: number }>(at('fence'))
      if (runs === 1) {
        // Another writer raises the fence between this read and this commit.
        await transact(db, async (v) => {
          await v.get(at('fence'))
          v.set(at('fence'), { fence: 9 })
        })
      }
      if (fence!.fence > 1) return 'refused'
      u.set(at('entry'), { ok: true })
      return 'written'
    })
    assert.equal(out, 'refused')
    assert.equal(runs, 2)
    assert.equal(await getItem(db, at('entry')), undefined)
  },
)

test('an item read as ABSENT is checked too: two creators, one item', { skip: SKIP }, async () => {
  const { db } = await newStore()
  const made = await Promise.all(
    Array.from({ length: 5 }, (_, i) =>
      transact(db, async (u) => {
        if (await u.get(at('once'))) return false
        u.set(at('once'), { by: i })
        return true
      }),
    ),
  )
  assert.equal(made.filter(Boolean).length, 1)
})

test(
  'under a LOCK every writer writes it: readers of the same state do not both commit',
  { skip: SKIP },
  async () => {
    const { db } = await newStore()
    const lock = at('meta')
    await putItem(db, lock, { id: 'a' })
    await putItem(db, at('child/1'), { state: 'running' })
    // Each transition lists the children and adds one WITHOUT touching the lock itself: the
    // transaction writes it for them.
    const seen = sentTransactions(db)
    await Promise.all(
      Array.from({ length: 4 }, (_, i) =>
        transact(
          db,
          async (u) => {
            await u.get(lock)
            const all = await u.where(under('child/'))
            u.set(at(`child/n${all.length}`), { by: i })
          },
          { lock },
        ),
      ),
    )
    // Serialized: each saw one more child than the one before.
    const ids = (await query(db, under('child/'))).map((f) => f.ref.sk).sort()
    assert.deepEqual(ids, ['child/1', 'child/n1', 'child/n2', 'child/n3', 'child/n4'])
    // ...and every commit carried the lock, on the condition of its version.
    for (const t of seen) {
      const lockWrite = (
        t.TransactItems as { Put?: { Item: { sk: { S: string } }; ConditionExpression?: string } }[]
      ).find((a) => a.Put?.Item.sk.S === 'meta')
      assert.ok(lockWrite?.Put?.ConditionExpression, 'the lock is not written under a condition')
    }
  },
)

test('a collection is listed in a transaction only under a lock', { skip: SKIP }, async () => {
  const { db } = await newStore()
  await assert.rejects(
    transact(db, async (u) => {
      await u.where(under('child/'))
    }),
    /only under a lock/,
  )
})

test(
  'where: equalities, with what the transaction wrote and without what it deleted',
  { skip: SKIP },
  async () => {
    const { db } = await newStore()
    const lock = at('meta')
    await putItem(db, lock, {})
    await putItem(db, at('parked/a'), { turn: 1, state: 'pending' })
    await putItem(db, at('parked/b'), { turn: 1, state: 'answered' })
    await putItem(db, at('parked/c'), { turn: 2, state: 'pending' })
    await transact(
      db,
      async (u) => {
        await u.get(lock)
        u.set(at('parked/d'), { turn: 1, state: 'pending' })
        u.delete(at('parked/a'))
        const found = await u.where(under('parked/'), { turn: 1, state: 'pending' })
        assert.deepEqual(
          found.map((f) => f.ref.sk),
          ['parked/d'],
        )
        // What it listed it can read without another request.
        assert.deepEqual(await u.get(at('parked/c')), { turn: 2, state: 'pending' })
      },
      { lock },
    )
  },
)

test(
  'a read-only transaction under a lock is ONE view: it reads again when the lock moved',
  { skip: SKIP },
  async () => {
    const { db } = await newStore()
    const lock = at('meta')
    await putItem(db, lock, { n: 1 })
    await putItem(db, at('blob/state'), { n: 1 })
    let runs = 0
    const view = await transact(
      db,
      async (u) => {
        runs += 1
        const meta = await u.get<{ n: number }>(lock)
        if (runs === 1) {
          await transact(
            db,
            async (v) => {
              await v.get(lock)
              v.set(lock, { n: 2 })
              v.set(at('blob/state'), { n: 2 })
            },
            { lock },
          )
        }
        const state = await u.get<{ n: number }>(at('blob/state'))
        return [meta!.n, state!.n]
      },
      { lock, readOnly: true },
    )
    assert.deepEqual(view, [2, 2])
    assert.equal(runs, 2)
  },
)

test(
  'a commit whose answer is LOST is sent again under the same token and applied ONCE',
  { skip: SKIP },
  async () => {
    const { db } = await newStore()
    await putItem(db, at('n'), { n: 0 })
    const seen = sentTransactions(db)
    const lost = ambiguous(db)
    let runs = 0
    await transact(db, async (u) => {
      runs += 1
      const row = await u.get<{ n: number }>(at('n'))
      u.set(at('n'), { n: row!.n + 1 })
    })
    assert.equal(lost.played(), 1)
    // The function was NOT run again (it would have added one more): the same request was.
    assert.equal(runs, 1)
    assert.deepEqual(await getItem(db, at('n')), { n: 1 })
    assert.equal(seen.length, 2)
    assert.ok(seen[0]!.ClientRequestToken)
    assert.equal(seen[0]!.ClientRequestToken, seen[1]!.ClientRequestToken)
  },
)

test(
  'a commit that never gets an answer: the store is busy - and nothing is assumed',
  { skip: SKIP },
  async () => {
    const { db } = await newStore()
    ambiguous(db, COMMIT_SENDS)
    const err = await transact(db, async (u) => {
      u.set(at('a'), { n: 1 })
    }).then(
      () => undefined,
      (e: unknown) => e,
    )
    assert.ok(err instanceof StoreBusyError)
    assert.ok(isStoreBusy(err))
    // It WAS applied: "busy" never meant "not written".
    assert.deepEqual(await getItem(db, at('a')), { n: 1 })
  },
)

test(
  'a transaction larger than DynamoDB takes is refused before it is sent',
  { skip: SKIP },
  async () => {
    const { db } = await newStore()
    const seen = sentTransactions(db)
    await assert.rejects(
      transact(db, async (u) => {
        for (let i = 0; i <= MAX_ACTIONS; i++) u.set(at(`x/${i}`), { i })
      }),
      TransactionTooLargeError,
    )
    await assert.rejects(
      transact(db, async (u) => {
        for (let i = 0; i < 20; i++) u.set(at(`y/${i}`), { text: 'x'.repeat(250_000) })
      }),
      TransactionTooLargeError,
    )
    assert.equal(seen.length, 0)
    assert.ok(!isStoreBusy(new TransactionTooLargeError('x')))
  },
)

test(
  'query: the order of the ids, after / from / before, limits and pages',
  { skip: SKIP },
  async () => {
    const { db } = await newStore()
    const coll = under('evt/_/')
    const keys = Array.from({ length: 30 }, (_, i) => String(i).padStart(4, '0'))
    for (const k of keys) await putItem(db, docOf(coll, k), { k, pad: 'x'.repeat(1000) })
    // A neighbour collection whose prefix starts the same must not leak in.
    await putItem(db, at('evt/_x/0001'), { k: 'other' })
    const ids = async (q: Parameters<typeof query>[2]) =>
      (await query<{ k: string }>(db, coll, q)).map((f) => f.data.k)
    assert.deepEqual(await ids({}), keys)
    assert.deepEqual(await ids({ after: '0027' }), ['0028', '0029'])
    assert.deepEqual(await ids({ after: '0003', limit: 2 }), ['0004', '0005'])
    assert.deepEqual(await ids({ from: '0028' }), ['0028', '0029'])
    assert.deepEqual(await ids({ from: '0001', before: '0003' }), ['0001', '0002'])
    assert.deepEqual(await ids({ desc: true, limit: 1 }), ['0029'])
    assert.deepEqual(await ids({ desc: true, limit: 1, from: '0001', before: '0003' }), ['0002'])
    assert.deepEqual((await query(db, coll, { limit: 1, fields: [] }))[0]!.data, {})
  },
)

test('getItems: more than a request holds comes back whole', { skip: SKIP }, async () => {
  const { db } = await newStore()
  const refs = Array.from({ length: 130 }, (_, i) => at(`p/${String(i).padStart(3, '0')}`))
  for (const [i, ref] of refs.entries()) await putItem(db, ref, { i })
  const got = await getItems<{ i: number }>(db, refs)
  assert.deepEqual(
    got.map((g) => g?.i),
    refs.map((_, i) => i),
  )
})

// --- blobs ----------------------------------------------------------------------------------------

test('splitText never cuts a surrogate pair', () => {
  const text = `a${'😀'.repeat(5)}`
  const parts = splitText(text, 2)
  assert.equal(parts.join(''), text)
  for (const p of parts) assert.ok(Buffer.from(p, 'utf8').toString('utf8') === p)
  assert.deepEqual(splitText('', 5), [''])
  // The worst text (3 bytes a character) of a part's size is under an item's 400 KB.
  assert.ok(Buffer.byteLength('€'.repeat(PART_CHARS)) < 400_000 - 10_000)
  assert.ok(INLINE_CHARS < PART_CHARS)
})

test(
  'a blob larger than an item: parts ahead, the pointer in the transaction',
  { skip: SKIP },
  async () => {
    const { db } = await newStore()
    const ref = at('blob/state')
    const small = { text: 'hello' }
    await transact(db, (u) => putBlob(u, ref, small))
    assert.deepEqual(await readBlob(db, ref), small)
    assert.equal((await query(db, under('part/blob/state/'))).length, 0)
    // 1.3 MB of 3-byte characters: more than three items could hold.
    const big = { text: '€'.repeat(450_000) }
    await transact(db, (u) => putBlob(u, ref, big))
    assert.deepEqual(await readBlob(db, ref), big)
    const pointer = await getItem<{ v: string; n: number; text?: string }>(db, ref)
    assert.equal(pointer!.text, undefined)
    assert.ok(pointer!.n >= 4)
    assert.equal((await query(db, under('part/blob/state/'))).length, pointer!.n)
    assert.deepEqual(await transact(db, (u) => getBlob(u, ref)), big)
  },
)

test(
  'parts written for a transaction that never commits are NOT named - and not read',
  { skip: SKIP },
  async () => {
    const { db } = await newStore()
    const ref = at('blob/state')
    await transact(db, (u) => putBlob(u, ref, { v: 1 }))
    await assert.rejects(
      transact(db, async (u) => {
        await putBlob(u, ref, { text: 'x'.repeat(200_000) }, { inline: 10, part: 50_000 })
        throw new Error('no')
      }),
    )
    assert.deepEqual(await readBlob(db, ref), { v: 1 })
    assert.equal((await query(db, under('part/blob/state/'))).length, 5)
  },
)

test(
  'parts nothing names are collected BY AGE - never the ones the item names',
  { skip: SKIP },
  async () => {
    const { db } = await newStore()
    const ref = at('blob/state')
    const sizes = { inline: 10, part: 100 }
    await transact(db, (u) => putBlob(u, ref, { text: 'a'.repeat(250) }, sizes))
    const first = (await getItem<{ v: string }>(db, ref))!.v
    await transact(db, (u) => putBlob(u, ref, { text: 'b'.repeat(250) }, sizes))
    const second = (await getItem<{ v: string }>(db, ref))!.v
    const versions = async () =>
      new Set(
        (await query(db, under('part/blob/state/'))).map(
          (f) => f.ref.sk.split('/').at(-1)!.split('.')[0],
        ),
      )
    assert.deepEqual(await versions(), new Set([first, second]))
    // Young: a reader may still hold the pointer of the value before.
    assert.equal(await collectParts(db, ref, 60_000), 0)
    assert.deepEqual(await versions(), new Set([first, second]))
    // Old: the value before goes - the named one stays, whatever its age.
    const later = () => Date.now() + 120_000
    assert.equal(await collectParts(db, ref, 60_000, later), 3)
    assert.deepEqual(await versions(), new Set([second]))
    assert.equal(await collectParts(db, ref, 0, later), 0)
    assert.deepEqual(await readBlob(db, ref), { text: 'b'.repeat(250) })
  },
)

test(
  'discardUnnamed reads the owner AGAIN: parts a lost answer left named are never deleted',
  { skip: SKIP },
  async () => {
    const { db } = await newStore()
    const ref = at('run/r1')
    const { stored, refs } = await storeText(db, ref, 'x'.repeat(300), { inline: 10, part: 100 })
    assert.equal(refs.length, 3)
    // The commit that named them went through (its answer was lost; the caller thinks "refused").
    await putItem(db, ref, { snap: stored })
    assert.equal(await discardUnnamed(db, ref, stored, refs), false)
    assert.equal((await query(db, under('part/run/r1/'))).length, 3)
    // Not named: they go.
    const other = await storeText(db, ref, 'y'.repeat(300), { inline: 10, part: 100 })
    assert.equal(await discardUnnamed(db, ref, other.stored, other.refs), true)
    assert.equal((await query(db, under('part/run/r1/'))).length, 3)
  },
)

test('a reader that loses a part reads the pointer again, once', { skip: SKIP }, async () => {
  const { db } = await newStore()
  const ref = at('blob/state')
  const sizes = { inline: 10, part: 100 }
  await transact(db, (u) => putBlob(u, ref, { text: 'a'.repeat(250) }, sizes))
  // A slow reader: between its read of the pointer and its read of the parts, the value is
  // replaced AND the old parts are collected (a grace of zero - never the case in production).
  const real = db.client.send.bind(db.client) as (...args: unknown[]) => Promise<unknown>
  let raced = false
  db.client.send = (async (...args: unknown[]) => {
    const name = (args[0] as { constructor: { name: string } }).constructor.name
    if (name === 'BatchGetItemCommand' && !raced) {
      raced = true
      db.client.send = real as typeof db.client.send
      await transact(db, (u) => putBlob(u, ref, { text: 'b'.repeat(250) }, sizes))
      await collectParts(db, ref, 0, () => Date.now() + 1000)
    }
    return real(...args)
  }) as typeof db.client.send
  assert.deepEqual(await readBlob(db, ref), { text: 'b'.repeat(250) })
  assert.ok(raced)
})

test(
  'the sweep index: only sessions with something due, by time, per partition',
  { skip: SKIP },
  async () => {
    const { db } = await newStore()
    await putItem(db, { pk: 's#a', sk: 'meta' }, { sweep: sweepShardOf('a'), due: 100 })
    await putItem(db, { pk: 's#b', sk: 'meta' }, { sweep: sweepShardOf('b'), due: 300 })
    await putItem(db, { pk: 's#c', sk: 'meta' }, { ended: false })
    assert.deepEqual(await dueSessions(db, 200, 10), ['a'])
    assert.deepEqual((await dueSessions(db, 300, 10)).sort(), ['a', 'b'])
    assert.deepEqual(await dueSessions(db, 50, 10), [])
    assert.match(sweepShardOf('anything'), /^sweep#[0-3]$/)
  },
)

// Review L6: a stream's key segment names ONE stream. An item may be called `_` (the API's id
// pattern allows it): its stream is not the session's own; and `<s>/a/b` is not `<s>/a.b`.
test("a stream's key segment is its own: no child's is the session's, no two children's meet", () => {
  const streams = [
    's1',
    's1/_',
    's1/a',
    's1/a/b',
    's1/a.b',
    's1/a/n1/1',
    's1/a.n1.1',
    's1/a/n1/1/x',
    's1/c:a',
    's1/~x',
  ]
  const segments = streams.map(streamDocOf)
  assert.equal(new Set(segments).size, streams.length, segments.join(' '))
  assert.equal(streamDocOf('s1'), '_')
  assert.equal(streamDocOf('s1/item-1'), 'c:item-1')
  assert.equal(streamDocOf('s1/item-1/node/3'), 'c:item-1.node.3')
  for (const segment of segments) assert.doesNotMatch(segment, /\//, 'never a separator')
})
