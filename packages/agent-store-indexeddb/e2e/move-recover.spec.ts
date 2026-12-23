// The recovery pass (`move/recover.ts`) on a profile the previous release's own code wrote and the
// move really moved: what the new store lacks is listed, a delete told from a loss, and only what
// is picked is written back.
import { expect, test } from './helpers.ts'

const WANT = {
  sessions: ['chat-1', 'chat-big'],
  runs: ['run-live'],
  kv: [],
  files: ['workspace'],
}

test('what the new store lacks is listed, a delete told from a loss, and only the picked comes back', async ({
  lab,
}) => {
  await lab.evaluate(() => __old.seed())
  const got = await lab.evaluate(async (want) => {
    const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
    const parseSkill = __old.parseSkillMarkdown
    const o = { backend, parseSkill }
    await __lib.move.moveFromIdb(o)
    const before = (await __lib.snapshot(backend, want)) as any
    const whole = await __lib.move.findLacking(o)

    // The person deletes: a chat (its transcript goes with it), a file. The port's own
    // operations, which leave tombstones.
    await backend.call('chats.delete', { id: 'chat-1' })
    await backend.call('session.delete', { sessionId: 'chat-1' })
    await backend.call('files.delete', { ns: 'workspace', path: '/notes/b.md' })
    // Lost, with no trace: rows taken out from under the store.
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('agent-app-store')
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const drop = (table: string, keep: (row: any) => boolean) =>
      new Promise<void>((resolve, reject) => {
        const t = db.transaction(table, 'readwrite')
        t.objectStore(table).openCursor().onsuccess = (e: any) => {
          const cursor = e.target.result
          if (!cursor) return
          if (!keep(cursor.value)) cursor.delete()
          cursor.continue()
        }
        t.oncomplete = () => resolve()
        t.onerror = () => reject(t.error)
      })
    await drop('messages', (m) => !(m.chat_id === 'chat-odd' && m.msg_id === 'dup'))
    await drop('files', (f) => f.path !== '/notes/a.md')
    await drop('session_messages', (m) => m.session_id !== 'chat-big')
    await drop('runs', (r) => r.run_id !== 'run-live')
    db.close()

    const damaged = (await __lib.snapshot(backend, want)) as any
    const lacking = await __lib.move.findLacking(o)
    const untouched = (await __lib.snapshot(backend, want)) as any
    const picked = lacking.filter((l: any) => !l.deleted).map((l: any) => l.id)
    const restored = await __lib.move.restoreLacking(o, [...picked, 'no such id'])
    const after = (await __lib.snapshot(backend, want)) as any
    const left = await __lib.move.findLacking(o)
    // And a delete picked on purpose comes back too.
    await __lib.move.restoreLacking(
      o,
      left.filter((l: any) => l.store === 'agent-app-chats.chats').map((l: any) => l.id),
    )
    const chosen = (await __lib.snapshot(backend, want)) as any
    return { before, whole, damaged, lacking, untouched, picked, restored, after, left, chosen }
  }, WANT)

  // A store that has all lacks nothing.
  expect(got.whole).toEqual([])
  // Listing writes nothing.
  expect(got.untouched).toEqual(got.damaged)
  const listed = got.lacking.map((l: any) => [l.store, l.key, l.message ?? '', l.deleted]).sort()
  expect(listed).toEqual(
    [
      ['agent-app-chats.chats', 'chat-1', '', true],
      ['agent-app-chats.chats', 'chat-odd', 'dup', false],
      ['agent-app-files.files', 'default:/notes/a.md', '', false],
      ['agent-app-files.files', 'default:/notes/b.md', '', true],
      ['agent-app.runs', 'run-live', '', false],
      ['agent-app.sessions', 'chat-1', '', true],
      ['agent-app.sessions', 'chat-big', '', false],
    ].sort(),
  )
  expect(got.lacking.find((l: any) => l.message === 'dup').label).toBe('Odd one: assistant: a')
  expect(got.restored.restored.sort()).toEqual([...got.picked].sort())
  expect(got.restored.failed).toEqual([{ id: 'no such id', error: 'not lacking' }])
  // Only the picked came back, as it was; the deleted stayed deleted.
  const { before, after } = got
  expect(after.chats['chat-1']).toBeUndefined()
  expect(after.chats['chat-odd'].messages).toEqual(before.chats['chat-odd'].messages)
  const paths = (s: any) => s.files.workspace.map((f: any) => f.path).sort()
  expect(paths(after)).toEqual(paths(before).filter((p: string) => p !== '/notes/b.md'))
  expect(after.sessions['chat-big']).toEqual(before.sessions['chat-big'])
  expect(after.sessions['chat-1']).not.toEqual(before.sessions['chat-1'])
  expect(after.runs).toEqual(before.runs)
  expect(got.left.map((l: any) => [l.key, l.deleted]).sort()).toEqual([
    ['chat-1', true],
    ['chat-1', true],
    ['default:/notes/b.md', true],
  ])
  expect(got.chosen.chats['chat-1']).toEqual(before.chats['chat-1'])
})
