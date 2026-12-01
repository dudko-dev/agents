// The session's documents on the Firestore emulator: the transaction wrapper (what it reads back,
// what it refuses), values larger than a document, and every fenced write - examples/swarm's
// tests/sql.test.ts and examples/swarm-cloudflare's tests/store.test.ts on this store.
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { IJournalEntry, IRunSnapshot } from '@dudko.dev/agent'
import {
  assertId,
  collectParts,
  docIdOf,
  getBlob,
  InvalidIdError,
  loadText,
  LostPartError,
  MAX_WRITES,
  PART_CHARS,
  pathsOf,
  putBlob,
  readBlob,
  sessionOfStream,
  splitText,
  streamDocOf,
  transact,
} from '../src/firestore.ts'
import { takeBucket } from '../src/limiter.ts'
import {
  appendEvents,
  appendJournal,
  bindRun,
  cancelOwned,
  cancelTurn,
  eventJson,
  eventKey,
  eventRowOf,
  eventsAfter,
  fenceRun,
  insertEventsOnce,
  latestRunOfTurn,
  leaseAcquire,
  leaseLive,
  leaseRelease,
  leaseRenew,
  leaseRenewal,
  leaseSkipMs,
  loadJournal,
  loadRun,
  markAnswered,
  markerRow,
  nextAttemptBase,
  parkedAnsweredBy,
  parkedItem,
  recordParked,
  streamExists,
  supersedeRun,
  SUPERSEDED_FENCE,
  writeSnapshot,
  type IEventRow,
} from '../src/store.ts'
import { ambiguousOnce, closeStores, newStore, SKIP } from './helpers/store.ts'

const it = (name: string, fn: () => Promise<void>) => test(name, { skip: SKIP }, fn)

after(closeStores)

const S = 's1'

const snapshot = (runId: string, attempt: number, over: Partial<IRunSnapshot> = {}): IRunSnapshot =>
  ({
    runId,
    attempt,
    status: 'running',
    plan: { steps: [] },
    usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
    ...over,
  }) as unknown as IRunSnapshot

const entry = (id: string, attempt: number, extra: Record<string, unknown> = {}): IJournalEntry =>
  ({ id, position: id, attempt, at: 1, kind: 'tool', ...extra }) as unknown as IJournalEntry

const bound = async (runId = 'run-1', runNo = 1, attemptBase = 0) => {
  const s = newStore()
  await bindRun(s.paths, { runId, stream: S, turn: 1, runNo, attemptBase })
  return s
}

// --- ids and paths ------------------------------------------------------------------------------

test('a session id is a path segment only when it is an id: nothing with a slash, a dot or a dunder', () => {
  // `__x__` is an id Firestore keeps for itself: it would refuse the path (an outage for the
  // client, were it let through).
  for (const bad of ['', 'a/b', '../x', 'a b', '.', '..', 'x'.repeat(65), 'ä', '__x__', '____']) {
    assert.throws(() => assertId(bad), InvalidIdError, bad)
  }
  assert.equal(assertId('abc-DEF_123'), 'abc-DEF_123')
  for (const fine of ['__x', 'x__', '_x_', 'a__b__c']) assert.equal(assertId(fine), fine)
})

test('a name that is not an id becomes a document id that cannot leave its collection', () => {
  assert.equal(docIdOf('plain-id_1'), 'plain-id_1')
  for (const name of [
    'a/b',
    'pipeline-s1-run.node.2',
    '__reserved__',
    '..',
    'a:b',
    'x'.repeat(300),
  ]) {
    const id = docIdOf(name)
    assert.match(id, /^~[A-Za-z0-9_-]+$/, name)
    assert.ok(!id.includes('/'))
  }
  assert.notEqual(docIdOf('a/b'), docIdOf('a.b'))
  assert.throws(() => docIdOf('x'.repeat(5000)), InvalidIdError)
})

test(
  'every reference of a session is under its own document; a stream belongs to its session',
  { skip: SKIP },
  () => {
    const { paths } = newStore()
    const root = paths.session('s1').path
    for (const ref of [
      paths.blob('s1', 'state'),
      paths.run('s1', 'run-1'),
      paths.lease('s1', 'run-1'),
      paths.phase('s1', 'turn:1', 0),
      paths.events('s1').doc('x'),
      paths.events('s1/item/node/2').doc('x'),
      paths.journal('s1', 'run-1').doc('x'),
      paths.parked('s1').doc('x'),
      paths.children('s1').doc('x'),
      paths.settled('s1', 'pipeline-s1-r-i').doc('x'),
      paths.outbox('s1').doc('x'),
    ]) {
      assert.ok(ref.path.startsWith(`${root}/`), ref.path)
    }
    assert.ok(!paths.session('s2').path.startsWith(root + '/'))
    assert.throws(() => paths.session('s1/../s2'), InvalidIdError)
    assert.throws(() => paths.events('../s2/x'), InvalidIdError)
    assert.equal(sessionOfStream('s1/item/n/1'), 's1')
    assert.equal(streamDocOf('s1'), '_')
    assert.notEqual(streamDocOf('s1/a'), streamDocOf('s1/b'))
    assert.throws(() => pathsOf({ db: paths.db, prefix: 'Bad/Prefix' }), InvalidIdError)
  },
)

// --- the transaction ----------------------------------------------------------------------------

it('a transaction reads back what it wrote, and commits all of it or none', async () => {
  const { db, paths } = newStore()
  const a = paths.session('s1')
  const b = paths.parked('s1').doc('x')
  await transact(db, async (u) => {
    assert.equal(await u.get(a), undefined)
    u.set(a, { n: 1 })
    assert.deepEqual(await u.get(a), { n: 1 })
    u.set(b, { state: 'pending' })
  })
  assert.deepEqual((await a.get()).data(), { n: 1 })
  await assert.rejects(
    transact(db, async (u) => {
      u.set(a, { n: 2 })
      u.delete(b)
      throw new Error('boom')
    }),
    /boom/,
  )
  assert.deepEqual((await a.get()).data(), { n: 1 })
  assert.ok((await b.get()).exists)
})

it('a query in a transaction sees the transaction own writes and deletes', async () => {
  const { db, paths } = newStore()
  const coll = paths.parked('s1')
  await coll.doc('old').set({ turn: 1, state: 'pending' })
  await coll.doc('gone').set({ turn: 1, state: 'pending' })
  await coll.doc('other').set({ turn: 2, state: 'pending' })
  await transact(db, async (u) => {
    u.set(coll.doc('new'), { turn: 1, state: 'pending' })
    u.delete(coll.doc('gone'))
    u.set(coll.doc('old'), { turn: 1, state: 'answered' })
    const found = await u.where(coll, { turn: 1, state: 'pending' })
    assert.deepEqual(found.map((f) => f.ref.id).sort(), ['new'])
    assert.equal((await u.where(coll)).length, 3)
  })
})

it('two transactions on one document are serialized: neither loses the other write', async () => {
  const { db, paths } = newStore()
  const ref = paths.session('s1')
  await ref.set({ n: 0 })
  const bump = () =>
    transact(db, async (u) => {
      const d = await u.get<{ n: number }>(ref)
      await new Promise((r) => setTimeout(r, 30))
      u.set(ref, { n: (d?.n ?? 0) + 1 })
    })
  await Promise.all([bump(), bump(), bump(), bump()])
  assert.equal(((await ref.get()).data() as { n: number }).n, 4)
})

it('a transaction of more writes than a commit takes is refused before it is sent', async () => {
  const { db, paths } = newStore()
  await assert.rejects(
    transact(db, async (u) => {
      for (let i = 0; i <= MAX_WRITES; i++) u.set(paths.parked('s1').doc(`i${i}`), { i })
    }),
    /at most/,
  )
  assert.ok((await paths.parked('s1').limit(1).get()).empty)
})

// --- blobs ----------------------------------------------------------------------------------------

test('a text is cut into parts under a document size, never inside a surrogate pair', () => {
  assert.deepEqual(splitText(''), [''])
  assert.deepEqual(splitText('abcdef', 4), ['abcd', 'ef'])
  const parts = splitText('ab😀cd', 3)
  assert.equal(parts.join(''), 'ab😀cd')
  for (const p of parts) assert.ok(!/[\ud800-\udbff]$/.test(p))
  // The worst text (3 bytes a character) still fits a document.
  assert.ok(Buffer.byteLength('€'.repeat(PART_CHARS)) < 1_000_000)
})

it('a value larger than a document is stored in parts and read back whole', async () => {
  const { db, paths } = newStore()
  const ref = paths.blob('s1', 'state')
  const big = { text: '€'.repeat(1_200_000), n: 1 }
  await transact(db, (u) => putBlob(u, ref, big))
  assert.deepEqual(await readBlob(db, ref), big)
  const parts = await ref.collection('parts').get()
  assert.ok(parts.size >= 5, `${parts.size} parts`)
  for (const d of parts.docs) {
    assert.ok(Buffer.byteLength((d.data() as { text: string }).text) < 1_000_000)
  }
  assert.equal(typeof (await ref.get()).data()?.v, 'string')
  // In a transaction too.
  assert.deepEqual(await transact(db, (u) => getBlob(u, ref)), big)
  // A smaller value replaces it: in the document itself.
  await transact(db, (u) => putBlob(u, ref, { small: true }))
  assert.deepEqual(await readBlob(db, ref), { small: true })
})

// A reader outside a transaction reads the pointer, then the parts. A writer that replaced the
// value in between must not have taken the parts away under it.
it('a reader that holds the pointer of the value before still reads it: old parts go by age, never at once', async () => {
  const { db, paths } = newStore()
  const ref = paths.blob('s1', 'state')
  await transact(db, (u) => putBlob(u, ref, { t: 'a'.repeat(600_000) }))
  const pointer = (await ref.get()).data()
  const before = (await ref.collection('parts').get()).size
  await transact(db, (u) => putBlob(u, ref, { t: 'b'.repeat(600_000) }))
  assert.equal((await loadText(db, ref, pointer))?.length, 600_008, 'the value before, whole')
  assert.equal((await readBlob<{ t: string }>(db, ref))?.t[0], 'b')
  // Young: kept (the commit's own collection ran, and took nothing).
  assert.equal((await ref.collection('parts').get()).size, 2 * before)
  assert.equal(await collectParts(db, ref), 0)
  // Past the grace: the parts nothing names go, the ones the document names stay.
  assert.equal(await collectParts(db, ref, 0), before)
  assert.equal((await readBlob<{ t: string }>(db, ref))?.t.length, 600_000)
  await assert.rejects(loadText(db, ref, pointer), LostPartError)
  // A value dropped to a small one: its parts go the same way.
  await transact(db, (u) => putBlob(u, ref, { small: true }))
  assert.equal(await collectParts(db, ref, 0), before)
  assert.equal((await ref.collection('parts').get()).size, 0)
})

it('a reader whose parts are gone reads the pointer again, once', async () => {
  const { db, paths } = newStore()
  const ref = paths.blob('s1', 'state')
  await transact(db, (u) => putBlob(u, ref, { t: 'a'.repeat(600_000) }))
  // The reader's first look: the pointer of the value before, whose parts are collected, while
  // the document moved on.
  const real = ref.get.bind(ref)
  let looks = 0
  const stale = await real()
  await transact(db, (u) => putBlob(u, ref, { t: 'b'.repeat(600_000) }))
  await collectParts(db, ref, 0)
  ref.get = (async () => (looks++ === 0 ? stale : real())) as typeof ref.get
  assert.equal((await readBlob<{ t: string }>(db, ref))?.t[0], 'b')
  assert.equal(looks, 2)
})

// Nobody can tell a transaction that did not commit from one whose commit was not confirmed: the
// parts it wrote ahead are never deleted for that. They are unnamed, and go by age.
it('the parts of a value whose transaction failed are left to the collection by age', async () => {
  const { db, paths } = newStore()
  const ref = paths.blob('s1', 'state')
  await assert.rejects(
    transact(db, async (u) => {
      await putBlob(u, ref, { text: 'x'.repeat(600_000) })
      throw new Error('boom')
    }),
    /boom/,
  )
  assert.equal((await ref.get()).exists, false)
  assert.ok((await ref.collection('parts').get()).size >= 3)
  assert.equal(await collectParts(db, ref), 0, 'young')
  assert.ok((await collectParts(db, ref, 0)) >= 3)
  assert.equal((await ref.collection('parts').get()).size, 0)
})

// The review's H2: the commit went through, its answer was lost, the SDK ran the function again.
it('a transaction run again after its commit went through keeps the parts the committed pointer names', async () => {
  const { db, paths } = newStore()
  const ref = paths.blob('s1', 'state')
  ambiguousOnce(db)
  await transact(db, (u) => putBlob(u, ref, { t: 'a'.repeat(600_000) }))
  assert.equal((await readBlob<{ t: string }>(db, ref))?.t.length, 600_000)
})

// --- runs: snapshots and fences ---------------------------------------------------------------------

it('a run is bound once; its latest run and snapshot are read back', async () => {
  const { paths } = await bound()
  assert.equal(
    await bindRun(paths, { runId: 'run-1', stream: S, turn: 1, runNo: 1, attemptBase: 0 }),
    false,
  )
  assert.equal(await writeSnapshot(paths, S, snapshot('run-1', 1), 'checkpoint'), true)
  await bindRun(paths, { runId: 'run-2', stream: S, turn: 1, runNo: 2, attemptBase: 3 })
  await bindRun(paths, { runId: 'run-x', stream: `${S}/item`, turn: 1, runNo: 1, attemptBase: 0 })
  const latest = await latestRunOfTurn(paths, S, 1)
  assert.equal(latest?.runId, 'run-2')
  assert.equal(latest?.snapshot, null)
  assert.equal((await loadRun(paths, S, 'run-1'))?.attempt, 1)
  assert.equal(await latestRunOfTurn(paths, S, 2), undefined)
  // A child's stream is its own.
  assert.equal((await latestRunOfTurn(paths, `${S}/item`, 1))?.runId, 'run-x')
})

it('a snapshot of a run that is not bound is refused, and leaves nothing', async () => {
  const { paths } = newStore()
  assert.equal(await writeSnapshot(paths, S, snapshot('ghost', 1), 'checkpoint'), false)
  assert.equal(await loadRun(paths, S, 'ghost'), null)
  assert.equal((await paths.run(S, 'ghost').get()).exists, false)
})

it('a checkpoint may not go below the attempt on record; a resume must go above it', async () => {
  const { paths } = await bound()
  assert.equal(await writeSnapshot(paths, S, snapshot('run-1', 2), 'resume'), true)
  assert.equal(await writeSnapshot(paths, S, snapshot('run-1', 2), 'checkpoint'), true)
  assert.equal(
    await writeSnapshot(paths, S, snapshot('run-1', 1), 'checkpoint'),
    false,
    'an older attempt',
  )
  assert.equal(
    await writeSnapshot(paths, S, snapshot('run-1', 2), 'resume'),
    false,
    'the same attempt, again',
  )
  assert.equal(await writeSnapshot(paths, S, snapshot('run-1', 3), 'resume'), true)
  assert.equal((await loadRun(paths, S, 'run-1'))?.attempt, 3)
})

it('a resume fences the run: from then on an older attempt writes nothing', async () => {
  const { paths } = await bound()
  await writeSnapshot(paths, S, snapshot('run-1', 1), 'checkpoint')
  assert.equal(await fenceRun(paths, S, 'run-1'), 2)
  assert.equal(await fenceRun(paths, S, 'run-1'), 2, 'never lowered, not raised twice')
  assert.equal(
    await writeSnapshot(paths, S, snapshot('run-1', 1, { status: 'complete' }), 'checkpoint'),
    false,
  )
  assert.equal((await loadRun(paths, S, 'run-1'))?.status, 'running')
  assert.equal(await appendJournal(paths, S, 'run-1', entry('a1:tool:1', 1)), false)
  assert.equal(await writeSnapshot(paths, S, snapshot('run-1', 2), 'resume'), true)
  assert.equal(await fenceRun(paths, S, 'ghost'), undefined)
})

it('a run with no plan is superseded: it writes nothing again; one with a plan is not', async () => {
  const { paths } = await bound()
  assert.equal(await supersedeRun(paths, S, 'run-1'), true)
  assert.equal((await latestRunOfTurn(paths, S, 1))?.fence, SUPERSEDED_FENCE)
  assert.equal(await writeSnapshot(paths, S, snapshot('run-1', 1), 'checkpoint'), false)
  assert.equal(await appendJournal(paths, S, 'run-1', entry('a1:model:0.0', 1)), false)
  await bindRun(paths, { runId: 'run-2', stream: S, turn: 1, runNo: 2, attemptBase: 1 })
  await writeSnapshot(paths, S, snapshot('run-2', 1), 'checkpoint')
  assert.equal(await supersedeRun(paths, S, 'run-2'), false, 'it has a plan: it is resumed instead')
  assert.equal(await supersedeRun(paths, S, 'ghost'), false)
})

it('a large snapshot is stored in parts; a refused one leaves none behind', async () => {
  const { db, paths } = await bound()
  const big = snapshot('run-1', 1, { text: 'я'.repeat(700_000) } as never)
  assert.equal(await writeSnapshot(paths, S, big, 'checkpoint'), true)
  assert.equal((await loadRun(paths, S, 'run-1'))?.text?.length, 700_000)
  const owner = paths.run(S, 'run-1')
  const ref = owner.collection('parts')
  const n = (await ref.get()).size
  assert.ok(n >= 3)
  await fenceRun(paths, S, 'run-1')
  assert.equal(await writeSnapshot(paths, S, big, 'checkpoint'), false)
  assert.equal((await ref.get()).size, n, 'the refused write left no parts')
  assert.equal((await loadRun(paths, S, 'run-1'))?.text?.length, 700_000, 'and took none')
  // Replaced by a small one: the old parts go by age.
  assert.equal(await writeSnapshot(paths, S, snapshot('run-1', 2), 'resume'), true)
  assert.equal(await collectParts(db, owner, 0), n)
  assert.equal((await ref.get()).size, 0)
})

it("a run's reader whose snapshot parts are gone reads the run again, once", async () => {
  const { db, paths } = await bound()
  const big = (attempt: number, c: string) =>
    snapshot('run-1', attempt, { text: c.repeat(700_000) } as never)
  await writeSnapshot(paths, S, big(1, 'a'), 'checkpoint')
  const owner = paths.run(S, 'run-1')
  const stale = await owner.get()
  await writeSnapshot(paths, S, big(2, 'b'), 'resume')
  await collectParts(db, owner, 0)
  // The reader's first look at the run's document is the one from before the resume.
  const real = paths.run
  let looks = 0
  paths.run = (sessionId, runId) => {
    const ref = real(sessionId, runId)
    if (looks++ === 0) ref.get = (async () => stale) as typeof ref.get
    return ref
  }
  try {
    assert.equal((await loadRun(paths, S, 'run-1'))?.text?.[0], 'b')
  } finally {
    paths.run = real
  }
})

// The review's H2 on a run's own writes: the commit went through, and the function ran again.
it('a checkpoint whose commit was not confirmed is written once, and its parts stay', async () => {
  const { db, paths } = await bound()
  ambiguousOnce(db)
  const big = snapshot('run-1', 1, { text: 'я'.repeat(700_000) } as never)
  assert.equal(await writeSnapshot(paths, S, big, 'checkpoint'), true)
  assert.equal((await loadRun(paths, S, 'run-1'))?.text?.length, 700_000)
})

it('a resume whose commit was not confirmed is not refused as "taken by another": it is its own', async () => {
  const { db, paths } = await bound()
  await writeSnapshot(paths, S, snapshot('run-1', 1), 'checkpoint')
  ambiguousOnce(db)
  const big = snapshot('run-1', 2, { text: 'я'.repeat(700_000) } as never)
  assert.equal(await writeSnapshot(paths, S, big, 'resume'), true)
  assert.equal((await loadRun(paths, S, 'run-1'))?.text?.length, 700_000)
  assert.equal((await latestRunOfTurn(paths, S, 1))?.snapshot?.attempt, 2)
  // Another writer's resume at the same attempt is still refused.
  assert.equal(await writeSnapshot(paths, S, snapshot('run-1', 2), 'resume'), false)
  assert.equal((await loadRun(paths, S, 'run-1'))?.text?.length, 700_000)
})

it('a journal entry whose commit was not confirmed is kept, with its parts; a repeat leaves no parts of its own', async () => {
  const { db, paths } = await bound()
  ambiguousOnce(db)
  const big = entry('a1:model:0.0', 1, { response: { text: '€'.repeat(500_000) } })
  assert.equal(await appendJournal(paths, S, 'run-1', big, 1), true)
  assert.deepEqual(await loadJournal(paths, S, 'run-1'), [big])
  const parts = paths.journal(S, 'run-1').doc(docIdOf(big.id)).collection('parts')
  const n = (await parts.get()).size
  assert.ok(n >= 3)
  assert.equal(await appendJournal(paths, S, 'run-1', big, 2), true, 'a repeat')
  assert.equal((await parts.get()).size, n)
  assert.deepEqual(await loadJournal(paths, S, 'run-1'), [big])
})

// --- the journal --------------------------------------------------------------------------------------

it('the journal is read in the order it was appended; a repeat is taken, another entry under the id refused', async () => {
  const { paths } = await bound()
  await writeSnapshot(paths, S, snapshot('run-1', 1), 'checkpoint')
  assert.equal(await appendJournal(paths, S, 'run-1', entry('a1:model:1.0', 1), 1), true)
  assert.equal(await appendJournal(paths, S, 'run-1', entry('a1:tool:1.0.t0', 1), 2), true)
  assert.equal(
    await appendJournal(paths, S, 'run-1', entry('a1:tool:1.0.t0', 1), 3),
    true,
    'the same entry again',
  )
  assert.equal(
    await appendJournal(paths, S, 'run-1', entry('a1:tool:1.0.t0', 1, { output: 'other' }), 4),
    false,
    'another entry under the same id',
  )
  // A later attempt's entries come after, whatever its own count starts at.
  await writeSnapshot(paths, S, snapshot('run-1', 2), 'resume')
  assert.equal(await appendJournal(paths, S, 'run-1', entry('a2:model:2.0', 2), 1), true)
  assert.deepEqual(
    (await loadJournal(paths, S, 'run-1')).map((e) => e.id),
    ['a1:model:1.0', 'a1:tool:1.0.t0', 'a2:model:2.0'],
  )
  assert.equal(
    await appendJournal(paths, S, 'run-1', entry('a1:tool:9', 1), 9),
    false,
    'below the attempt on record',
  )
  assert.equal(
    await appendJournal(paths, S, 'ghost', entry('a1:tool:9', 1), 1),
    false,
    'no such run',
  )
  assert.deepEqual(await loadJournal(paths, S, 'ghost'), [])
})

it('a journal entry larger than a document is stored in parts and read back', async () => {
  const { paths } = await bound()
  const big = entry('a1:model:0.0', 1, { response: { text: '€'.repeat(500_000) } })
  assert.equal(await appendJournal(paths, S, 'run-1', big, 1), true)
  assert.equal(
    await appendJournal(paths, S, 'run-1', big, 2),
    true,
    'a repeat compares the whole text',
  )
  assert.deepEqual(await loadJournal(paths, S, 'run-1'), [big])
})

it('an append races a fence: whichever commits first, an entry below the fence is never kept', async () => {
  for (let round = 0; round < 5; round++) {
    const { paths } = await bound()
    await writeSnapshot(paths, S, snapshot('run-1', 1), 'checkpoint')
    const [kept, fence] = await Promise.all([
      appendJournal(paths, S, 'run-1', entry('a1:tool:x', 1), 1),
      fenceRun(paths, S, 'run-1'),
    ])
    assert.equal(fence, 2)
    // Either the append came first (kept, written before the fence) or it was refused: after the
    // fence nothing of attempt 1 is appended.
    assert.equal(await appendJournal(paths, S, 'run-1', entry('a1:tool:y', 1), 2), false)
    assert.equal((await loadJournal(paths, S, 'run-1')).length, kept ? 1 : 0)
  }
})

// --- the lease ------------------------------------------------------------------------------------------

// The review's H1: a second delivery of a task must not stop the attempt that works.
it('the lease: one holder; another attempt is refused and the holder stays; the run is taken once the lease ran out', async () => {
  const { paths } = newStore()
  let now = 1000
  const clock = () => now
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'a', 100, clock), true)
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'a', 100, clock), true, 'its own again')
  assert.equal(await leaseRenew(paths, S, 'run-1', 'a', 100, clock), true)
  // B asks: refused while A holds - and A still holds, however often B asks.
  for (let i = 0; i < 3; i++) {
    assert.equal(await leaseAcquire(paths, S, 'run-1', 'b', 100, clock), false)
    now += 60
    assert.equal(await leaseRenew(paths, S, 'run-1', 'a', 100, clock), true, 'the holder renews')
  }
  // A is gone (it renews no more): its lease runs out, and B takes the run.
  now += 99
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'b', 100, clock), false, 'not run out yet')
  now += 2
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'b', 100, clock), true)
  assert.equal(await leaseRenew(paths, S, 'run-1', 'a', 100, clock), false, 'A lost it')
  assert.equal(await leaseRenew(paths, S, 'run-1', 'b', 100, clock), true)
  // A release by somebody else changes nothing; the holder's lets the next one in at once.
  await leaseRelease(paths, S, 'run-1', 'a')
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'c', 100, clock), false)
  await leaseRelease(paths, S, 'run-1', 'b')
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'c', 100, clock), true)
  assert.equal(await leaseRenew(paths, S, 'ghost', 'a', 100, clock), false)
})

// A holder whose lease ran out (by the database's clock) is not given it back by a late renew or
// event batch: it answers not held and writes nothing, so another delivery is not kept waiting.
it('the lease: a renew after it ran out is refused and writes nothing', async () => {
  const { paths } = newStore()
  let now = 1000
  const clock = () => now
  const at = async () => ((await paths.lease(S, 'run-1').get()).data() as { at: number }).at
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'a', 100, clock), true)
  now += 99
  assert.equal(await leaseRenew(paths, S, 'run-1', 'a', 100, clock), true, 'inside its TTL')
  assert.equal(await at(), 1099)
  now += 100
  assert.deepEqual(await leaseRenewal(paths, S, 'run-1', 'a', 100, clock, 10), {
    held: false,
    wrote: false,
  })
  now += 50
  assert.equal(await leaseRenew(paths, S, 'run-1', 'a', 100, clock), false)
  assert.equal(await at(), 1099, 'nothing written')
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'b', 100, clock), true, 'taken at once')
})

it('a renew that comes sooner than `everyMs` answers without writing the document', async () => {
  const { paths } = newStore()
  let now = 1000
  const clock = () => now
  await leaseAcquire(paths, S, 'run-1', 'a', 300, clock)
  const before = (await paths.lease(S, 'run-1').get()).updateTime!.toMillis()
  now += 50
  assert.equal(await leaseRenew(paths, S, 'run-1', 'a', 300, clock, 100), true)
  assert.equal((await paths.lease(S, 'run-1').get()).updateTime!.toMillis(), before, 'not written')
  now += 60
  assert.equal(await leaseRenew(paths, S, 'run-1', 'a', 300, clock, 100), true)
  assert.equal(((await paths.lease(S, 'run-1').get()).data() as { at: number }).at, now)
  // Replaced after it ran out: a renew that would not write still says lost.
  now += 301
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'b', 300, clock), true)
  now += 10
  assert.equal(await leaseRenew(paths, S, 'run-1', 'a', 300, clock, 100), false)
})

// How long a holder may go without WRITING its lease is what it has to spare: the lease runs out
// one TTL after its last write. A batch writes it once its last write is a sixth of the TTL old,
// and says whether it wrote - the attempt counts from writes, never from answers (steps.ts).
it('a batch renews the lease only once its last write is a sixth of the TTL old, and says whether it wrote', async () => {
  const { paths } = newStore()
  const ttl = 6000
  assert.equal(leaseSkipMs(ttl), 1000)
  let now = 50_000
  const clock = () => now
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'a', ttl, clock), true)
  const at = async () => ((await paths.lease(S, 'run-1').get()).data() as { at: number }).at
  now += 999
  assert.deepEqual(await leaseRenewal(paths, S, 'run-1', 'a', ttl, clock, leaseSkipMs(ttl)), {
    held: true,
    wrote: false,
  })
  assert.equal(await at(), 50_000, 'inside the window: answered, not written')
  now += 1
  assert.deepEqual(await leaseRenewal(paths, S, 'run-1', 'a', ttl, clock, leaseSkipMs(ttl)), {
    held: true,
    wrote: true,
  })
  assert.equal(await at(), 51_000, 'a sixth of the TTL after the last write: written')
  // The core's own renew (no window) always writes.
  now += 1
  assert.deepEqual(await leaseRenewal(paths, S, 'run-1', 'a', ttl, clock), {
    held: true,
    wrote: true,
  })
  assert.equal(await at(), 51_001)
  // Somebody else's lease: lost, nothing written.
  assert.deepEqual(await leaseRenewal(paths, S, 'run-1', 'b', ttl, clock, leaseSkipMs(ttl)), {
    held: false,
    wrote: false,
  })
})

it('a lease is live while it has not run out: what tells an attempt that works from one that is gone', async () => {
  const { paths } = newStore()
  let now = 1000
  const clock = () => now
  assert.equal(await leaseLive(paths, S, 'run-1', clock), false, 'never held')
  await leaseAcquire(paths, S, 'run-1', 'a', 100, clock)
  assert.equal(await leaseLive(paths, S, 'run-1', clock), true)
  now += 99
  assert.equal(await leaseLive(paths, S, 'run-1', clock), true)
  now += 1
  assert.equal(await leaseLive(paths, S, 'run-1', clock), false, 'ran out')
  // Its old holder does not bring it back: a renew after it ran out is refused.
  assert.equal(await leaseRenew(paths, S, 'run-1', 'a', 100, clock), false)
  assert.equal(await leaseLive(paths, S, 'run-1', clock), false, 'still run out')
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'a', 100, clock), true, 'taken again')
  assert.equal(await leaseLive(paths, S, 'run-1', clock), true)
  await leaseRelease(paths, S, 'run-1', 'a')
  assert.equal(await leaseLive(paths, S, 'run-1', clock), false, 'let go')
  // By the database's clock when none is given.
  await leaseAcquire(paths, S, 'run-2', 'a', 60_000)
  assert.equal(await leaseLive(paths, S, 'run-2'), true)
})

// The one lease test on real time: what it checks IS the emulator's own clock (a server timestamp
// against a transaction's read time), which no test clock stands in for. Its margins are multiples
// of the TTL it measures, on both sides: B asks again at once (a round trip, against a TTL of
// 1000 ms), and again after TWO TTLs - a loaded runner only adds to that wait.
it('the lease counts time by the database clock when no clock is given', async () => {
  const { paths } = newStore()
  const ttl = 1000
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'a', ttl), true)
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'b', ttl), false)
  await new Promise((r) => setTimeout(r, 2 * ttl))
  assert.equal(
    await leaseAcquire(paths, S, 'run-1', 'b', 1000),
    true,
    'A ran out by the server clock',
  )
  assert.equal(await leaseRenew(paths, S, 'run-1', 'b', 1000), true)
})

// --- events ---------------------------------------------------------------------------------------------

const row = (seq: number, attempt = 1, over: Partial<IEventRow> = {}): IEventRow => ({
  stream: S,
  turn: 1,
  runId: 'run-1',
  attempt,
  seq,
  turnAttempt: attempt,
  type: 'text.delta',
  json: JSON.stringify({ type: 'text.delta', seq, attempt }),
  ...over,
})

it('events are read after a cursor, in stream order, in pages', async () => {
  const { paths } = await bound()
  await insertEventsOnce(paths, [
    markerRow({ kind: 'started', stream: S, turn: 1, body: { a: 1 } }),
  ])
  assert.equal(await appendEvents(paths, [row(2), row(1), row(10), row(1, 2)]), 4)
  await insertEventsOnce(paths, [markerRow({ kind: 'ended', stream: S, turn: 1, body: {} })])
  const all = await eventsAfter(paths, S, { turn: 0, attempt: 0, seq: 0 }, 100)
  assert.deepEqual(
    all.map((r) => `${r.cursor.turn}:${r.cursor.attempt}:${r.cursor.seq}`),
    ['1:0:0', '1:1:1', '1:1:2', '1:1:10', '1:2:1', '1:2147483647:0'],
  )
  const page = await eventsAfter(paths, S, all[1]!.cursor, 2)
  assert.deepEqual(
    page.map((r) => r.cursor.seq),
    [2, 10],
  )
  assert.deepEqual(await eventsAfter(paths, S, all.at(-1)!.cursor, 10), [])
  assert.equal(await streamExists(paths, S), true)
  assert.equal(await streamExists(paths, `${S}/other`), false)
  assert.deepEqual(await eventsAfter(paths, `${S}/other`, { turn: 0, attempt: 0, seq: 0 }, 10), [])
  assert.ok(
    eventKey({ turn: 2, attempt: 0, seq: 0 }) >
      eventKey({ turn: 1, attempt: 2147483647, seq: 2147483647 }),
  )
})

it('a marker is written once: a retry with another body changes nothing', async () => {
  const { paths } = newStore()
  await insertEventsOnce(paths, [
    markerRow({ kind: 'started', stream: S, turn: 1, body: { input: 'first' } }),
  ])
  await insertEventsOnce(paths, [
    markerRow({ kind: 'started', stream: S, turn: 1, body: { input: 'second' } }),
  ])
  const rows = await eventsAfter(paths, S, { turn: 0, attempt: 0, seq: 0 }, 10)
  assert.equal(rows.length, 1)
  assert.equal((JSON.parse(rows[0]!.json) as { input: string }).input, 'first')
})

it('events of an attempt below its run fence are not written (a zombie); a retried batch writes nothing new', async () => {
  const { paths } = await bound()
  await writeSnapshot(paths, S, snapshot('run-1', 1), 'checkpoint')
  assert.equal(await appendEvents(paths, [row(1), row(2)]), 2)
  assert.equal(
    await appendEvents(paths, [row(1), row(2)]),
    2,
    'the same rows, written over themselves',
  )
  await fenceRun(paths, S, 'run-1')
  assert.equal(await appendEvents(paths, [row(3), row(4)]), 0, 'attempt 1 is below the fence')
  assert.equal(await appendEvents(paths, [row(1, 2), row(5)]), 1, 'attempt 2 is the run now')
  // A row of no run on record (a pipeline's own stream) is kept.
  assert.equal(await appendEvents(paths, [row(1, 1, { runId: 'pipeline', stream: `${S}/p` })]), 1)
  const seen = await eventsAfter(paths, S, { turn: 0, attempt: 0, seq: 0 }, 100)
  assert.deepEqual(
    seen.map((r) => `${r.cursor.attempt}:${r.cursor.seq}`),
    ['1:1', '1:2', '2:1'],
  )
})

it('a batch larger than a commit is written in several; an event over its cap is a stub', async () => {
  const { paths } = await bound()
  const huge = 'x'.repeat(800_000)
  const rows = Array.from({ length: 12 }, (_, i) =>
    row(i + 1, 1, { json: JSON.stringify({ t: huge }) }),
  )
  assert.equal(await appendEvents(paths, rows), 12)
  assert.equal((await eventsAfter(paths, S, { turn: 0, attempt: 0, seq: 0 }, 100)).length, 12)
  const stub = eventJson(
    { type: 'tool.result', runId: 'r', seq: 3, attempt: 1, output: huge } as never,
    1000,
  )
  assert.deepEqual(JSON.parse(stub), {
    type: 'tool.result',
    runId: 'r',
    seq: 3,
    attempt: 1,
    truncated: true,
    bytes: Buffer.byteLength(
      JSON.stringify({ type: 'tool.result', runId: 'r', seq: 3, attempt: 1, output: huge }),
    ),
  })
  assert.equal(eventRowOf({ type: 'log' }, { stream: S, turn: 1, attemptBase: 0 }, 1000), undefined)
  assert.equal(
    eventRowOf(
      { type: 'x', runId: 'r', seq: 1, attempt: 2 },
      { stream: S, turn: 3, attemptBase: 4 },
      1000,
    )?.turnAttempt,
    6,
  )
})

it('a new run of a turn starts above every attempt its earlier runs left, in snapshots or events', async () => {
  const { paths } = await bound()
  assert.equal(await nextAttemptBase(paths, S, 1), 1, 'bound: attempt 1')
  await writeSnapshot(paths, S, snapshot('run-1', 3), 'resume')
  assert.equal(await nextAttemptBase(paths, S, 1), 3)
  await appendEvents(paths, [row(1, 5, { runId: 'other' })])
  await insertEventsOnce(paths, [markerRow({ kind: 'ended', stream: S, turn: 1, body: {} })])
  assert.equal(
    await nextAttemptBase(paths, S, 1),
    5,
    'an event above; the turn markers do not count',
  )
  assert.equal(await nextAttemptBase(paths, S, 2), 0)
})

// --- parked items -----------------------------------------------------------------------------------------

const item = (itemId: string, over: Record<string, unknown> = {}) => ({
  sessionId: S,
  itemId,
  turn: 1,
  runId: 'run-1',
  kind: 'approval' as const,
  answeredBy: 'client' as const,
  item: { kind: 'approval', request: { toolName: 't' } },
  ...over,
})

it('parked items: recorded, answered, cancelled with their turn or their owner; looked up in their session only', async () => {
  const { db, paths } = newStore()
  const next = await transact(db, (u) =>
    recordParked(
      u,
      paths,
      [
        item('i1'),
        item('i2', { answeredBy: 'subagent', childId: 'subagent-s1-run-1-i2' }),
        item('i3', { owner: { workflowId: 'subagent-s1-run-1-i2', itemId: 'i2' } }),
        item('i4', {
          turn: 2,
          owner: { workflowId: 'pipeline-s1-r-i.n.2', itemId: 'i', nodeId: 'n', visit: 2 },
        }),
      ],
      0,
    ),
  )
  assert.equal(next, 4)
  assert.equal((await parkedItem(paths, S, 'i1'))?.state, 'pending')
  assert.equal(
    await parkedItem(paths, 's2', 'i1'),
    undefined,
    "another session's item is not found",
  )
  assert.deepEqual((await parkedItem(paths, S, 'i4'))?.owner, {
    workflowId: 'pipeline-s1-r-i.n.2',
    itemId: 'i',
    nodeId: 'n',
    visit: 2,
  })
  await transact(db, (u) => markAnswered(u, paths, S, ['i1', 'nope']))
  assert.equal((await parkedItem(paths, S, 'i1'))?.state, 'answered')
  await transact(db, (u) => cancelOwned(u, paths, S, 'subagent-s1-run-1-i2'))
  assert.equal((await parkedItem(paths, S, 'i3'))?.state, 'cancelled')
  assert.equal((await parkedItem(paths, S, 'i2'))?.state, 'pending')
  await transact(db, (u) => cancelTurn(u, paths, S, 1))
  assert.equal((await parkedItem(paths, S, 'i2'))?.state, 'cancelled')
  assert.equal(
    (await parkedItem(paths, S, 'i1'))?.state,
    'answered',
    'an answered one stays answered',
  )
  assert.equal((await parkedItem(paths, S, 'i4'))?.state, 'pending', 'another turn')
  // Parked again: pending again, its place in the listing kept.
  const after = await transact(db, (u) =>
    recordParked(
      u,
      paths,
      [item('i2', { answeredBy: 'subagent' }), item('i9', { answeredBy: 'subagent' })],
      next,
    ),
  )
  assert.equal(after, 5)
  assert.deepEqual(
    (await parkedAnsweredBy(paths, S, 'subagent')).map((r) => r.itemId),
    ['i2', 'i9'],
  )
  assert.deepEqual(await parkedAnsweredBy(paths, S, 'pipeline'), [])
})

it('a question larger than a document is stored as a stub that says so', async () => {
  const { db, paths } = newStore()
  await transact(db, (u) =>
    recordParked(
      u,
      paths,
      [item('big', { item: { kind: 'tool', toolName: 'writer', input: 'x'.repeat(400_000) } })],
      0,
    ),
  )
  assert.deepEqual((await parkedItem(paths, S, 'big'))?.item, {
    kind: 'tool',
    toolName: 'writer',
    truncated: true,
    chars: JSON.stringify({ kind: 'tool', toolName: 'writer', input: 'x'.repeat(400_000) }).length,
  })
})

// --- the limiter ---------------------------------------------------------------------------------------------

it('the limiter bucket: taken in a transaction, refilled by the clock it is given', async () => {
  const { paths } = newStore()
  let now = 10_000
  const cfg = { capacity: 2, refillPerSecond: 1 }
  const take = () => takeBucket(paths, 'global', 1, cfg, () => now)
  assert.equal((await take()).take, true)
  assert.equal((await take()).take, true)
  const refused = await take()
  assert.equal(refused.take, false)
  assert.equal(!refused.take && refused.waitMs, 1000)
  now += 1000
  assert.equal((await take()).take, true)
  // Many takers at once: never more tokens than the bucket holds.
  now += 2000
  const got = await Promise.all(Array.from({ length: 6 }, take))
  assert.equal(got.filter((d) => d.take).length, 2)
})

// On real time for the same reason (the database's clock refills the bucket): a token comes every
// 500 ms; refused at once (a round trip), taken after two of them.
it('the limiter counts time by the database clock when no clock is given', async () => {
  const { paths } = newStore()
  const cfg = { capacity: 1, refillPerSecond: 2 }
  assert.equal((await takeBucket(paths, 'b:model/x', 1, cfg)).take, true)
  assert.equal((await takeBucket(paths, 'b:model/x', 1, cfg)).take, false)
  await new Promise((r) => setTimeout(r, 2 * (1000 / cfg.refillPerSecond)))
  assert.equal((await takeBucket(paths, 'b:model/x', 1, cfg)).take, true)
})
