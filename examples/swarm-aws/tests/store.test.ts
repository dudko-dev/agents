// The session's items on DynamoDB Local: every fenced write - examples/swarm's tests/sql.test.ts,
// examples/swarm-cloudflare's tests/store.test.ts and examples/swarm-gcp's on this store. (The
// transaction wrapper and the blobs are tests/dynamo.test.ts.)
import assert from 'node:assert/strict'
import { after, test, type TestContext } from 'node:test'
import type { IJournalEntry, IRunSnapshot } from '@dudko.dev/agent'
import {
  collectParts,
  COMMIT_SENDS,
  docIdOf,
  docOf,
  getItem,
  isStoreBusy,
  putItem,
  query,
  transact,
  type IColl,
  type IPaths,
  type IRef,
} from '../src/dynamo.ts'
import { takeBucket } from '../src/limiter.ts'
import {
  appendEvents,
  appendJournal,
  bindRun,
  cancelOwned,
  cancelTurn,
  capMarker,
  EVENT_HARD_MAX_BYTES,
  eventJson,
  eventKey,
  eventRowOf,
  eventsAfter,
  fenceRun,
  insertEventsOnce,
  latestRunIdOfTurn,
  latestRunOfTurn,
  leaseAcquire,
  leaseLive,
  leaseRelease,
  leaseRenew,
  leaseSeenAt,
  loadJournal,
  loadRun,
  markAnswered,
  markerRow,
  nextAttemptBase,
  parkedAnsweredBy,
  parkedItem,
  recordParked,
  streamExists,
  streamHead,
  supersedeRun,
  SUPERSEDED_FENCE,
  writeSnapshot,
  type IEventRow,
  stopwatchOf,
  leaseSkipMs,
} from '../src/store.ts'
import { ambiguous, closeStores, newStore, sentTransactions, SKIP } from './helpers/store.ts'

const it = (name: string, fn: (t: TestContext) => Promise<void>) => test(name, { skip: SKIP }, fn)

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
  const s = await newStore()
  await bindRun(s.paths, { runId, stream: S, turn: 1, runNo, attemptBase })
  return s
}

const partsOf = (owner: IRef): IColl => ({ pk: owner.pk, prefix: `part/${owner.sk}/` })
const partCount = async (p: IPaths, owner: IRef): Promise<number> =>
  (await query(p.db, partsOf(owner), { fields: [] })).length

// A text of 3-byte characters: `chars` of them are 3 * chars bytes.
const wide = (chars: number): string => '€'.repeat(chars)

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
  await bindRun(paths, { runId: 'run-t2', stream: S, turn: 2, runNo: 1, attemptBase: 0 })
  const latest = await latestRunOfTurn(paths, S, 1)
  assert.equal(latest?.runId, 'run-2')
  assert.equal(latest?.snapshot, null)
  assert.equal(await latestRunIdOfTurn(paths, S, 1), 'run-2')
  assert.equal((await loadRun(paths, S, 'run-1'))?.attempt, 1)
  assert.equal(await latestRunOfTurn(paths, S, 3), undefined)
  // A child's stream is its own, and so is another turn.
  assert.equal((await latestRunOfTurn(paths, `${S}/item`, 1))?.runId, 'run-x')
  assert.equal((await latestRunOfTurn(paths, S, 2))?.runId, 'run-t2')
})

it('a snapshot of a run that is not bound is refused, and leaves nothing', async () => {
  const { db, paths } = await newStore()
  assert.equal(await writeSnapshot(paths, S, snapshot('ghost', 1), 'checkpoint'), false)
  assert.equal(await loadRun(paths, S, 'ghost'), null)
  assert.equal(await getItem(db, paths.run(S, 'ghost')), undefined)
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

it('a snapshot larger than an item is stored in parts; a refused one leaves none behind', async () => {
  const { db, paths } = await bound()
  // 1.5 MB: four items could not hold it.
  const big = snapshot('run-1', 1, { text: wide(500_000) } as never)
  assert.equal(await writeSnapshot(paths, S, big, 'checkpoint'), true)
  assert.equal((await loadRun(paths, S, 'run-1'))?.text?.length, 500_000)
  const owner = paths.run(S, 'run-1')
  const n = await partCount(paths, owner)
  assert.ok(n >= 4, `${n} parts`)
  for (const part of await query<{ text: string }>(db, partsOf(owner))) {
    assert.ok(Buffer.byteLength(part.data.text) < 380_000)
  }
  await fenceRun(paths, S, 'run-1')
  assert.equal(await writeSnapshot(paths, S, big, 'checkpoint'), false)
  assert.equal(await partCount(paths, owner), n, 'the refused write left no parts')
  assert.equal((await loadRun(paths, S, 'run-1'))?.text?.length, 500_000, 'and took none')
  // Replaced by a small one: the old parts go by age.
  assert.equal(await writeSnapshot(paths, S, snapshot('run-1', 2), 'resume'), true)
  assert.equal(await collectParts(db, owner, 0, () => Date.now() + 1000), n)
  assert.equal(await partCount(paths, owner), 0)
})

// Lesson 3: a reader never sees "lost a part" while a writer replaces a large value.
it("a run's reader keeps the value it holds the pointer of: the parts before go by age, never at once", async () => {
  const { db, paths } = await bound()
  const big = (attempt: number, c: string) =>
    snapshot('run-1', attempt, { text: c.repeat(200_000) } as never)
  await writeSnapshot(paths, S, big(1, 'a'), 'checkpoint')
  const owner = paths.run(S, 'run-1')
  const before = await partCount(paths, owner)
  // A reader between its two reads: the run's item is read, the writer replaces the snapshot
  // (and its commit's own collection runs), then the reader reads the parts.
  const real = db.client.send.bind(db.client) as (...args: unknown[]) => Promise<unknown>
  let raced = false
  db.client.send = (async (...args: unknown[]) => {
    const name = (args[0] as { constructor: { name: string } }).constructor.name
    if (name === 'BatchGetItemCommand' && !raced) {
      raced = true
      db.client.send = real as typeof db.client.send
      assert.equal(await writeSnapshot(paths, S, big(2, 'b'), 'resume'), true)
    }
    return real(...args)
  }) as typeof db.client.send
  const seen = await loadRun(paths, S, 'run-1')
  assert.ok(raced)
  assert.equal(seen?.text?.[0], 'a', 'the value its pointer named, whole')
  assert.equal(seen?.text?.length, 200_000)
  assert.equal(await partCount(paths, owner), 2 * before, 'nothing was deleted at once')
  assert.equal((await loadRun(paths, S, 'run-1'))?.text?.[0], 'b')
})

it("a run's reader whose snapshot parts are gone reads the run again, once", async () => {
  const { db, paths } = await bound()
  const big = (attempt: number, c: string) =>
    snapshot('run-1', attempt, { text: c.repeat(200_000) } as never)
  await writeSnapshot(paths, S, big(1, 'a'), 'checkpoint')
  const owner = paths.run(S, 'run-1')
  const real = db.client.send.bind(db.client) as (...args: unknown[]) => Promise<unknown>
  let raced = false
  db.client.send = (async (...args: unknown[]) => {
    const name = (args[0] as { constructor: { name: string } }).constructor.name
    if (name === 'BatchGetItemCommand' && !raced) {
      raced = true
      db.client.send = real as typeof db.client.send
      await writeSnapshot(paths, S, big(2, 'b'), 'resume')
      // Slower than the grace (never in production: fifteen minutes).
      await collectParts(db, owner, 0, () => Date.now() + 1000)
    }
    return real(...args)
  }) as typeof db.client.send
  assert.equal((await loadRun(paths, S, 'run-1'))?.text?.[0], 'b')
  assert.ok(raced)
})

// Lesson 2: an ambiguous write - applied, but the client saw a broken connection.
it('a checkpoint whose answer was lost is written once, and its parts stay', async () => {
  const { db, paths } = await bound()
  const lost = ambiguous(db)
  const big = snapshot('run-1', 1, { text: wide(300_000) } as never)
  assert.equal(await writeSnapshot(paths, S, big, 'checkpoint'), true)
  assert.equal(lost.played(), 1)
  assert.equal((await loadRun(paths, S, 'run-1'))?.text?.length, 300_000)
})

it('a resume whose answer was lost is not refused as "taken by another": it is its own', async () => {
  const { db, paths } = await bound()
  await writeSnapshot(paths, S, snapshot('run-1', 1), 'checkpoint')
  ambiguous(db)
  const big = snapshot('run-1', 2, { text: wide(300_000) } as never)
  assert.equal(await writeSnapshot(paths, S, big, 'resume'), true)
  assert.equal((await loadRun(paths, S, 'run-1'))?.text?.length, 300_000)
  assert.equal((await latestRunOfTurn(paths, S, 1))?.snapshot?.attempt, 2)
  // Another writer's resume at the same attempt is still refused.
  assert.equal(await writeSnapshot(paths, S, snapshot('run-1', 2), 'resume'), false)
  assert.equal((await loadRun(paths, S, 'run-1'))?.text?.length, 300_000)
})

// The worst of it: the commit is applied and NO answer ever comes. The write throws - and the
// parts the committed pointer names are still there.
it('a snapshot write that never gets an answer throws busy - and deletes nothing the run names', async () => {
  const { db, paths } = await bound()
  ambiguous(db, COMMIT_SENDS)
  const big = snapshot('run-1', 1, { text: wide(300_000) } as never)
  const err = await writeSnapshot(paths, S, big, 'checkpoint').then(
    () => undefined,
    (e: unknown) => e,
  )
  assert.ok(isStoreBusy(err), String(err))
  // It is in, whole.
  assert.equal((await loadRun(paths, S, 'run-1'))?.text?.length, 300_000)
  // The caller's retry of the same checkpoint: a new write, the same attempt - accepted.
  assert.equal(await writeSnapshot(paths, S, big, 'checkpoint'), true)
  assert.equal((await loadRun(paths, S, 'run-1'))?.text?.length, 300_000)
})

it('a journal entry whose answer was lost is kept, with its parts; a repeat leaves no parts of its own', async () => {
  const { db, paths } = await bound()
  ambiguous(db)
  const big = entry('a1:model:0.0', 1, { response: { text: wide(300_000) } })
  assert.equal(await appendJournal(paths, S, 'run-1', big, 1), true)
  assert.deepEqual(await loadJournal(paths, S, 'run-1'), [big])
  const owner = docOf(paths.journal(S, 'run-1'), docIdOf(big.id))
  const n = await partCount(paths, owner)
  assert.ok(n >= 3)
  assert.equal(await appendJournal(paths, S, 'run-1', big, 2), true, 'a repeat')
  assert.equal(await partCount(paths, owner), n)
  assert.deepEqual(await loadJournal(paths, S, 'run-1'), [big])
})

it('a journal append that never gets an answer throws - and the entry it left is "the same entry" to its retry', async () => {
  const { db, paths } = await bound()
  ambiguous(db, COMMIT_SENDS)
  const big = entry('a1:model:0.0', 1, { response: { text: wide(300_000) } })
  await assert.rejects(appendJournal(paths, S, 'run-1', big, 1), (e) => isStoreBusy(e))
  assert.equal(await appendJournal(paths, S, 'run-1', big, 1), true)
  assert.deepEqual(await loadJournal(paths, S, 'run-1'), [big])
})

// --- the journal --------------------------------------------------------------------------------------

it('the journal is read in the order it was appended; a repeat is taken, another entry under the id refused', async () => {
  const { paths } = await bound()
  await writeSnapshot(paths, S, snapshot('run-1', 1), 'checkpoint')
  // Ids that do not sort in the order they are appended.
  assert.equal(await appendJournal(paths, S, 'run-1', entry('a1:tool:1.0.t0', 1), 1), true)
  assert.equal(await appendJournal(paths, S, 'run-1', entry('a1:model:1.0', 1), 2), true)
  assert.equal(
    await appendJournal(paths, S, 'run-1', entry('a1:model:1.0', 1), 3),
    true,
    'the same entry again',
  )
  assert.equal(
    await appendJournal(paths, S, 'run-1', entry('a1:model:1.0', 1, { output: 'other' }), 4),
    false,
    'another entry under the same id',
  )
  // A later attempt's entries come after, whatever its own count starts at.
  await writeSnapshot(paths, S, snapshot('run-1', 2), 'resume')
  assert.equal(await appendJournal(paths, S, 'run-1', entry('a2:aaa:2.0', 2), 1), true)
  assert.deepEqual(
    (await loadJournal(paths, S, 'run-1')).map((e) => e.id),
    ['a1:tool:1.0.t0', 'a1:model:1.0', 'a2:aaa:2.0'],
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

it('a journal entry larger than an item is stored in parts and read back', async () => {
  const { paths } = await bound()
  const big = entry('a1:model:0.0', 1, { response: { text: wide(300_000) } })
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

// The append's transaction carries the run's item as a condition: that is what makes the race
// above come out right, whichever way the clock falls.
it('a journal append commits on the condition that the run is still the one it read', async () => {
  const { db, paths } = await bound()
  const seen = sentTransactions(db)
  await appendJournal(paths, S, 'run-1', entry('a1:tool:x', 1), 1)
  const actions = seen.at(-1)!.TransactItems as {
    ConditionCheck?: { Key: { sk: { S: string } }; ConditionExpression: string }
  }[]
  const check = actions.find((a) => a.ConditionCheck)?.ConditionCheck
  assert.equal(check?.Key.sk.S, paths.run(S, 'run-1').sk)
  assert.match(check!.ConditionExpression, /#v = :v/)
})

// --- the lease ------------------------------------------------------------------------------------------

// Lesson 1: a second delivery of a message must not stop the attempt that works. Nothing here
// compares clocks: B takes the run only after B itself watched the lease stand still for a TTL.
it('the lease: one holder; another attempt is refused while the holder renews; the run is taken once the lease stood still', async () => {
  const { paths } = await newStore()
  let now = 1000
  const clock = () => now
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'a', 100, clock), true)
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'a', 100, clock), true, 'its own again')
  assert.equal((await leaseRenew(paths, S, 'run-1', 'a', 100)).held, true)
  // B asks: refused while A holds - and A still holds, however often B asks and however long.
  for (let i = 0; i < 6; i++) {
    assert.equal(await leaseAcquire(paths, S, 'run-1', 'b', 100, clock), false)
    now += 60
    assert.equal((await leaseRenew(paths, S, 'run-1', 'a', 100)).held, true, 'the holder renews')
  }
  // A is gone (it renews no more). B's watch starts at its first look after A's last renew...
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'b', 100, clock), false, 'the watch begins')
  now += 99
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'b', 100, clock), false, 'not a TTL yet')
  now += 1
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'b', 100, clock), true)
  assert.equal((await leaseRenew(paths, S, 'run-1', 'a', 100)).held, false, 'A lost it')
  assert.equal((await leaseRenew(paths, S, 'run-1', 'b', 100)).held, true)
  // A release by somebody else changes nothing; the holder's lets the next one in at once.
  await leaseRelease(paths, S, 'run-1', 'a')
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'c', 100, clock), false)
  await leaseRelease(paths, S, 'run-1', 'b')
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'c', 100, clock), true)
  assert.equal((await leaseRenew(paths, S, 'ghost', 'a', 100)).held, false)
})

// The lease as it is stored says "long run out" by any wall clock - and is still not taken on
// sight: a stored time decides nothing.
it('a FRESH lease is never taken, whatever the clocks say: only a watched silence of a whole TTL', async () => {
  const { db, paths } = await newStore()
  let now = 5000
  const clock = () => now
  await leaseAcquire(paths, S, 'run-1', 'a', 100, clock)
  // The holder's machine has a clock an hour behind (or the taker's an hour ahead).
  const ref = paths.lease(S, 'run-1')
  const held = (await getItem<{ at: number; n: number }>(db, ref))!
  await putItem(db, ref, { ...held, at: Date.now() - 3_600_000 })
  now += 3_600_000
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'b', 100, clock), false, 'not on sight')
  // The holder renews: B's watch starts over, however long B has waited.
  now += 90
  assert.equal((await leaseRenew(paths, S, 'run-1', 'a', 100)).held, true)
  now += 90
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'b', 100, clock), false, 'it moved')
  now += 90
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'b', 100, clock), false, 'under a TTL')
  assert.equal((await leaseRenew(paths, S, 'run-1', 'a', 100)).held, true, 'A still holds')
})

// The take is conditional on the very item that was watched.
it('a renew that lands between the watch and the take wins: the take runs again and is refused', async () => {
  const { db, paths } = await newStore()
  let now = 1000
  const clock = () => now
  await leaseAcquire(paths, S, 'run-1', 'a', 100, clock)
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'b', 100, clock), false)
  now += 100
  // B's take is on its way; A's renew commits first.
  const real = db.client.send.bind(db.client) as (...args: unknown[]) => Promise<unknown>
  let raced = false
  db.client.send = (async (...args: unknown[]) => {
    const name = (args[0] as { constructor: { name: string } }).constructor.name
    if (name === 'TransactWriteItemsCommand' && !raced) {
      raced = true
      db.client.send = real as typeof db.client.send
      assert.equal((await leaseRenew(paths, S, 'run-1', 'a', 100)).held, true)
    }
    return real(...args)
  }) as typeof db.client.send
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'b', 100, clock), false)
  assert.ok(raced)
  assert.equal((await leaseRenew(paths, S, 'run-1', 'a', 100)).held, true, 'A holds')
})

it('two attempts that watched the same silence: one takes the run, the other is refused', async () => {
  const { paths } = await newStore()
  let now = 1000
  const clock = () => now
  await leaseAcquire(paths, S, 'run-1', 'a', 100, clock)
  await Promise.all(['b', 'c'].map((o) => leaseAcquire(paths, S, 'run-1', o, 100, clock)))
  now += 100
  const got = await Promise.all(
    ['b', 'c'].map((o) => leaseAcquire(paths, S, 'run-1', o, 100, clock)),
  )
  assert.equal(got.filter(Boolean).length, 1)
})

it('a renew that comes sooner than `everyMs` after the last WRITE answers without writing', async () => {
  const { db, paths } = await newStore()
  await leaseAcquire(paths, S, 'run-1', 'a', 30_000)
  const ref = paths.lease(S, 'run-1')
  const first = (await getItem<{ n: number; at: number }>(db, ref))!
  const soon = await leaseRenew(paths, S, 'run-1', 'a', 30_000, 10_000)
  assert.deepEqual(soon, { held: true, at: first.at })
  assert.equal((await getItem<{ n: number }>(db, ref))!.n, first.n, 'not written')
  // Without `everyMs` (a heartbeat) it is written: the counter a watcher watches moves.
  const beat = await leaseRenew(paths, S, 'run-1', 'a', 30_000)
  assert.equal(beat.held, true)
  assert.equal((await getItem<{ n: number }>(db, ref))!.n, first.n + 1)
  assert.equal(await leaseSeenAt(paths, S, 'run-1'), beat.at)
  // Replaced: a renew that would not write still says lost.
  await putItem(db, ref, { owner: 'b', n: 9, at: Date.now(), ttlMs: 30_000, ttl: 0 })
  assert.deepEqual(await leaseRenew(paths, S, 'run-1', 'a', 30_000, 10_000), { held: false })
})

it('a lease is LIVE when its counter moves under a watch, gone when it stood still for a TTL', async () => {
  const { paths } = await newStore()
  let now = 1000
  const clock = () => now
  const still = async (ms: number): Promise<void> => {
    now += ms
  }
  assert.equal(await leaseLive(paths, S, 'run-1', clock, still), false, 'never held')
  await leaseAcquire(paths, S, 'run-1', 'a', 100, clock)
  // The holder renews while it is watched.
  let renews = 0
  const renewing = async (ms: number): Promise<void> => {
    now += ms
    if (++renews === 2) await leaseRenew(paths, S, 'run-1', 'a', 100)
  }
  assert.equal(await leaseLive(paths, S, 'run-1', clock, renewing), true)
  // The holder is gone: a whole TTL of silence.
  const before = now
  assert.equal(await leaseLive(paths, S, 'run-1', clock, still), false)
  assert.ok(now - before >= 100, 'it watched a whole TTL before saying so')
  await leaseRelease(paths, S, 'run-1', 'a')
  assert.equal(await leaseLive(paths, S, 'run-1', clock, still), false, 'let go')
})

// Without a clock of the caller's a lease is watched by this process's own MONOTONIC stopwatch
// (never the wall clock, which can be set back). Nothing here waits: the watch itself is the tests
// above, on a clock they move.
it('a lease is watched by the monotonic stopwatch when no clock is given', async () => {
  const own = stopwatchOf(undefined)
  const before = performance.now()
  const reading = own()
  const after = performance.now()
  assert.ok(before <= reading && reading <= after, 'it reads performance.now()')
  const mine = (): number => 42
  assert.equal(stopwatchOf(mine), mine, "a caller's clock is used as it is")
  // And a lease taken without one is held and renewed as with one.
  const { paths } = await newStore()
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'a', 300), true)
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'b', 300), false, 'held')
  assert.equal((await leaseRenew(paths, S, 'run-1', 'a', 300)).held, true)
})

// How long a holder may go without WRITING its lease is what it has to spare against a watcher
// (one TTL from the watcher's first sight). The core renews every TTL / 3; a renew may only repeat
// the last write's answer while that write is under TTL / 6 old - so the counter never stands
// still for more than half a TTL while the holder is healthy.
it('a renew repeats the last write only inside a sixth of the TTL; after it the lease is written again', async () => {
  const { paths, db } = await newStore()
  const ttl = 6000
  assert.equal(leaseSkipMs(ttl), 1000)
  let wall = 50_000
  const at = (): number => wall
  assert.equal(await leaseAcquire(paths, S, 'run-1', 'a', ttl, undefined, at), true)
  const ref = paths.lease(S, 'run-1')
  const n = async (): Promise<number> => (await getItem<{ n: number }>(db, ref))!.n
  assert.equal(await n(), 1)
  wall += 999
  assert.deepEqual(await leaseRenew(paths, S, 'run-1', 'a', ttl, leaseSkipMs(ttl), at), {
    held: true,
    at: 50_000,
  })
  assert.equal(await n(), 1, 'inside the window: answered, not written')
  wall += 1
  assert.deepEqual(await leaseRenew(paths, S, 'run-1', 'a', ttl, leaseSkipMs(ttl), at), {
    held: true,
    at: 51_000,
  })
  assert.equal(await n(), 2, 'a sixth of the TTL after the last write: written')
  // The core's own renew (no window) always writes.
  assert.equal((await leaseRenew(paths, S, 'run-1', 'a', ttl, 0, at)).held, true)
  assert.equal(await n(), 3)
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
  assert.equal(await streamHead(paths, S), undefined)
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
  assert.ok(
    (await streamHead(paths, S))?.endsWith(eventKey({ turn: 1, attempt: 2147483647, seq: 0 })),
  )
})

it("a child's stream is its own range: nothing of it is read as the session's", async () => {
  const { paths } = await bound()
  await appendEvents(paths, [row(1), row(1, 1, { stream: `${S}/item`, runId: 'x' })])
  await appendEvents(paths, [row(2, 1, { stream: `${S}/item/node/2`, runId: 'y' })])
  const seqs = async (stream: string) =>
    (await eventsAfter(paths, stream, { turn: 0, attempt: 0, seq: 0 }, 10)).length
  assert.equal(await seqs(S), 1)
  assert.equal(await seqs(`${S}/item`), 1)
  assert.equal(await seqs(`${S}/item/node/2`), 1)
})

it('a marker is written once: a retry with another body changes nothing', async () => {
  const { paths } = await newStore()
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

// The fence is read in the transaction that writes the rows.
it('an event batch races a fence: after the fence nothing of the old attempt is in the stream', async () => {
  for (let round = 0; round < 4; round++) {
    const { paths } = await bound()
    await writeSnapshot(paths, S, snapshot('run-1', 1), 'checkpoint')
    const [written] = await Promise.all([
      appendEvents(paths, [row(1), row(2)]),
      fenceRun(paths, S, 'run-1'),
    ])
    assert.ok(written === 0 || written === 2)
    assert.equal(await appendEvents(paths, [row(3)]), 0)
    assert.equal((await eventsAfter(paths, S, { turn: 0, attempt: 0, seq: 0 }, 10)).length, written)
  }
})

it('a batch larger than a transaction is written in several; an event over its cap is a stub', async () => {
  const { db, paths } = await bound()
  const seen = sentTransactions(db)
  // More rows than a transaction has actions, and more bytes than it holds.
  const many = Array.from({ length: 230 }, (_, i) => row(i + 1))
  assert.equal(await appendEvents(paths, many), 230)
  assert.ok(seen.length >= 3, `${seen.length} transactions`)
  for (const t of seen) assert.ok(t.TransactItems!.length <= 100)
  const huge = 'x'.repeat(250_000)
  const fat = Array.from({ length: 30 }, (_, i) =>
    row(i + 1, 2, { json: JSON.stringify({ t: huge }) }),
  )
  await writeSnapshot(paths, S, snapshot('run-1', 2), 'resume')
  assert.equal(await appendEvents(paths, fat), 30)
  assert.equal((await eventsAfter(paths, S, { turn: 0, attempt: 0, seq: 0 }, 500)).length, 260)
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

it('a marker over the cap keeps how the turn went, its long texts cut: it fits an item', async () => {
  const { paths } = await newStore()
  const long = wide(400_000)
  await insertEventsOnce(paths, [
    markerRow({ kind: 'ended', stream: S, turn: 1, body: { status: 'completed', text: long } }),
  ])
  const [stored] = await eventsAfter(paths, S, { turn: 0, attempt: 0, seq: 0 }, 10)
  const body = JSON.parse(stored!.json) as { status: string; truncated: boolean; text: string }
  assert.equal(body.status, 'completed')
  assert.equal(body.truncated, true)
  assert.ok(Buffer.byteLength(stored!.json) <= EVENT_HARD_MAX_BYTES)
  assert.ok(
    Buffer.byteLength(capMarker(JSON.stringify({ a: long, b: long }), 10 ** 9)) <=
      EVENT_HARD_MAX_BYTES,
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
  const { db, paths } = await newStore()
  const lock = paths.session(S)
  await putItem(db, lock, { sessionId: S })
  const tx = <T>(fn: Parameters<typeof transact<T>>[1]) => transact(db, fn, { lock })
  const next = await tx((u) =>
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
  await tx((u) => markAnswered(u, paths, S, ['i1', 'nope']))
  assert.equal((await parkedItem(paths, S, 'i1'))?.state, 'answered')
  await tx((u) => cancelOwned(u, paths, S, 'subagent-s1-run-1-i2'))
  assert.equal((await parkedItem(paths, S, 'i3'))?.state, 'cancelled')
  assert.equal((await parkedItem(paths, S, 'i2'))?.state, 'pending')
  await tx((u) => cancelTurn(u, paths, S, 1))
  assert.equal((await parkedItem(paths, S, 'i2'))?.state, 'cancelled')
  assert.equal(
    (await parkedItem(paths, S, 'i1'))?.state,
    'answered',
    'an answered one stays answered',
  )
  assert.equal((await parkedItem(paths, S, 'i4'))?.state, 'pending', 'another turn')
  // Parked again: pending again, its place in the listing kept.
  const afterwards = await tx((u) =>
    recordParked(
      u,
      paths,
      [item('i2', { answeredBy: 'subagent' }), item('i9', { answeredBy: 'subagent' })],
      next,
    ),
  )
  assert.equal(afterwards, 5)
  assert.deepEqual(
    (await parkedAnsweredBy(paths, S, 'subagent')).map((r) => r.itemId),
    ['i2', 'i9'],
  )
  assert.deepEqual(await parkedAnsweredBy(paths, S, 'pipeline'), [])
})

it('a question larger than an item holds is stored as a stub that says so', async () => {
  const { db, paths } = await newStore()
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
  const { paths } = await newStore()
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

it("a taker whose clock is BEHIND refills nothing: the bucket's time never goes back", async () => {
  const { paths } = await newStore()
  const cfg = { capacity: 1, refillPerSecond: 1 }
  assert.equal((await takeBucket(paths, 'global', 1, cfg, () => 50_000)).take, true)
  // A worker whose clock is ten seconds behind: no refill for "negative time".
  assert.equal((await takeBucket(paths, 'global', 1, cfg, () => 40_000)).take, false)
  assert.equal((await takeBucket(paths, 'global', 1, cfg, () => 50_500)).take, false)
  assert.equal((await takeBucket(paths, 'global', 1, cfg, () => 51_000)).take, true)
})

// Without a clock of the caller's the bucket reads the process's own wall clock - here moved by
// the test (Date.now mocked), so that "half a second later" is a step, not a wait.
it('the limiter by the real clock when none is given; a bucket name is not a key of its own', async (tc) => {
  const { paths } = await newStore()
  const cfg = { capacity: 1, refillPerSecond: 2 }
  let wall = 5_000_000
  tc.mock.method(Date, 'now', () => wall)
  assert.equal((await takeBucket(paths, 'b:model/x', 1, cfg)).take, true)
  assert.equal((await takeBucket(paths, 'b:model/x', 1, cfg)).take, false)
  wall += 499
  assert.equal((await takeBucket(paths, 'b:model/x', 1, cfg)).take, false, 'not refilled yet')
  wall += 1
  assert.equal((await takeBucket(paths, 'b:model/x', 1, cfg)).take, true)
  assert.equal((await takeBucket(paths, 'b:model/y', 1, cfg)).take, true, 'another bucket')
})
