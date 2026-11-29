import 'fake-indexeddb/auto'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { IndexedDBStore } from '../dist/index.js'

// A run writes the session's memory more than once: the goal, a message the user sent during the
// run (written without waiting), the answer. Two appends that overlap must both land, in the order
// they were made - a read and a write in two transactions let both read the same transcript, and
// the later write dropped the other's message.

test('appends that overlap all land, in the order they were made', async () => {
  const store = new IndexedDBStore({ dbName: 'append-overlap' })
  await store.append('s1', { role: 'user', content: 'goal' })
  await Promise.all([
    store.append('s1', { role: 'user', content: 'said during the run' }),
    store.append('s1', { role: 'assistant', content: 'the answer' }),
    store.append('s1', { role: 'user', content: 'and one more' }),
  ])
  assert.deepEqual(
    (await store.load('s1')).map((m) => m.content),
    ['goal', 'said during the run', 'the answer', 'and one more'],
  )
})

test('an append to a session with nothing stored, or with a record that is not a list, starts it', async () => {
  const store = new IndexedDBStore({ dbName: 'append-fresh' })
  await store.append('new', { role: 'user', content: 'first' })
  assert.deepEqual(await store.load('new'), [{ role: 'user', content: 'first' }])
  // A record that is not a transcript (damaged, or written by something else) is not built on.
  const { openDB } = await import('idb')
  const db = await openDB('append-fresh')
  await db.put('sessions', { not: 'a list' }, 'odd')
  db.close()
  await store.append('odd', { role: 'user', content: 'again' })
  assert.deepEqual(await store.load('odd'), [{ role: 'user', content: 'again' }])
})
