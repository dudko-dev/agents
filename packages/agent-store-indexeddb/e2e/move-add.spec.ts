// What a tab of the previous release wrote into its old databases after it had deleted everything,
// added to a store whose move is complete (`addFromIdb`): the previous release's own code writes
// it, in a real Chromium.
import { expect, test } from './helpers.ts'

const KV = 'legacy.agent-app-chats.chats'
const WANT = { sessions: [], runs: [], kv: [KV], files: ['workspace'] }

test('what the store lacks is added, what it holds differently is kept beside, nothing is replaced', async ({
  lab,
}) => {
  await lab.evaluate(() => __old.seed())
  const got = await lab.evaluate(async (want) => {
    const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
    const parseSkill = __old.parseSkillMarkdown
    await __lib.move.moveFromIdb({ backend, parseSkill })
    const before = (await __lib.snapshot(backend, want)) as any
    // A tab of the previous release: everything deleted, then gone on with.
    for (const name of Object.values(__old.DATABASES) as string[])
      await new Promise((resolve, reject) => {
        const r = indexedDB.deleteDatabase(name)
        r.onsuccess = resolve
        r.onerror = () => reject(r.error)
      })
    await __old.mutate.putChat('chat-new', 'made since')
    await __old.mutate.putChat('chat-1', 'another under the same id')
    await __old.workspace.write('/notes/since.md', 'since', 'utf8')
    await __old.workspace.write('/notes/a.md', 'not alpha', 'utf8')
    const versions = Object.fromEntries(
      (await indexedDB.databases())
        .filter((d) => d.name !== 'agent-app-store')
        .map((d) => [d.name!, d.version!]),
    )
    const first = await __lib.move.addFromIdb({ backend, versions, parseSkill })
    const after = (await __lib.snapshot(backend, want)) as any
    const second = await __lib.move.addFromIdb({ backend, versions, parseSkill })
    const again = (await __lib.snapshot(backend, want)) as any
    return { before, first, after, second, again, versions }
  }, WANT)

  expect(got.versions).toEqual({ 'agent-app-chats': 1, 'agent-app-files': 3 })
  expect(got.first.added).toBe(2)
  expect(got.first.aside).toHaveLength(2)
  const { before, after } = got
  // Every chat of before is as it was, the one with the same id too; the new one is there.
  expect(Object.keys(after.chats).sort()).toEqual([...Object.keys(before.chats), 'chat-new'].sort())
  for (const id of Object.keys(before.chats)) expect(after.chats[id]).toEqual(before.chats[id])
  expect(after.chats['chat-new'].messages.map((m: any) => m.json.content)).toEqual(['made since'])
  // What was not taken over the one held is kept whole.
  expect(JSON.stringify(after.kv[KV])).toContain('another under the same id')
  const files = Object.fromEntries(after.files.workspace.map((f: any) => [f.path, f]))
  const held = Object.fromEntries(before.files.workspace.map((f: any) => [f.path, f]))
  expect(files['/notes/a.md']).toEqual(held['/notes/a.md'])
  expect(Buffer.from(files['/notes/since.md'].inline, 'base64').toString()).toBe('since')
  expect(Object.keys(files).sort()).toEqual([...Object.keys(held), '/notes/since.md'].sort())
  // Asked again: nothing more to add, nothing changed.
  expect(got.second.added).toBe(0)
  expect(got.second.aside).toEqual(got.first.aside)
  expect(got.again).toEqual(after)
})

test('a move that is not complete has nothing added to it', async ({ lab }) => {
  await lab.evaluate(() => __old.seed())
  const said = await lab.evaluate(async () => {
    const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
    try {
      await __lib.move.addFromIdb({
        backend,
        versions: { 'agent-app-chats': 1 },
        parseSkill: __old.parseSkillMarkdown,
      })
      return 'added'
    } catch (error) {
      return String(error)
    }
  })
  expect(said).toContain('not complete')
})

/** A tab of the previous release after "Delete everything": the old databases made anew. */
const wipeOld = (lab: import('@playwright/test').Page) =>
  lab.evaluate(async () => {
    const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
    await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
    ;(globalThis as any).__backend = backend
    for (const name of Object.values(__old.DATABASES) as string[])
      await new Promise((resolve, reject) => {
        const r = indexedDB.deleteDatabase(name)
        r.onsuccess = resolve
        r.onerror = () => reject(r.error)
      })
  })

/** The old databases there are now, name to version. */
const oldVersions = (lab: import('@playwright/test').Page) =>
  lab.evaluate(async () =>
    Object.fromEntries(
      (await indexedDB.databases())
        .filter((d) => d.name !== 'agent-app-store')
        .map((d) => [d.name!, d.version!]),
    ),
  )

test('a second look takes only what is new or changed since the first: what was deleted between stays deleted', async ({
  lab,
}) => {
  await lab.evaluate(() => __old.seed())
  await wipeOld(lab)
  await lab.evaluate(async () => {
    await __old.mutate.putChat('chat-kept', 'kept')
    await __old.mutate.putChat('chat-gone', 'deleted between the looks')
    await __old.mutate.putChat('chat-turns', 'as first seen')
  })
  const versions = await oldVersions(lab)
  const got = await lab.evaluate(async (versions) => {
    const backend = (globalThis as any).__backend
    const parseSkill = __old.parseSkillMarkdown
    const first = await __lib.move.addFromIdb({ backend, versions, parseSkill })
    // A tab on the new store deletes one of them.
    await backend.call('chats.delete', { id: 'chat-gone' })
    // And the previous release writes on, before its database is raised.
    await __old.mutate.putChat('chat-late', 'written since the first look')
    await __old.mutate.putChat('chat-turns', 'changed since the first look')
    await __lib.move.raiseOldDatabases(versions)
    const raised = Object.fromEntries(
      Object.keys(versions).map((name) => [name, __lib.move.OLD_DATABASES[name]]),
    )
    const second = await __lib.move.addFromIdb({
      backend,
      versions: raised,
      parseSkill,
      seen: first.seen,
    })
    const snap = (await __lib.snapshot(backend, {
      sessions: [],
      runs: [],
      kv: ['legacy.agent-app-chats.chats'],
      files: [],
    })) as any
    const titles = Object.fromEntries(
      Object.entries(snap.chats).map(([id, chat]: [string, any]) => [id, chat.head.title]),
    )
    return { first: first.added, second, titles, kept: JSON.stringify(snap.kv) }
  }, versions)

  expect(got.first).toBe(3)
  expect(got.titles['chat-kept']).toBe('kept')
  expect(got.titles['chat-gone']).toBeUndefined()
  expect(got.titles['chat-late']).toBe('written since the first look')
  // Changed since: what the store holds stays, the newer one is kept beside it.
  expect(got.titles['chat-turns']).toBe('as first seen')
  expect(got.kept).toContain('changed since the first look')
  expect(got.second.added).toBe(1)
  expect(got.second.aside).toEqual([{ store: 'agent-app-chats.chats', key: 'chat-turns' }])
})

test('a chat the previous release brought back has its transcript again, a deleted one none', async ({
  lab,
}) => {
  await lab.evaluate(() => __old.seed())
  await wipeOld(lab)
  await lab.evaluate(async () => {
    await __old.mutate.sayInChat('chat-again', 'first')
    await __old.mutate.sayInChat('chat-gone', 'first')
  })
  const versions = await oldVersions(lab)
  const got = await lab.evaluate(async (versions) => {
    const backend = (globalThis as any).__backend
    const parseSkill = __old.parseSkillMarkdown
    const transcript = async (sessionId: string) =>
      (await backend.call('session.read', { sessionId })).items.map((r: any) => r.json.content)
    const first = await __lib.move.addFromIdb({ backend, versions, parseSkill })
    // A tab on the new store deletes both: their transcripts go with them.
    for (const id of ['chat-again', 'chat-gone']) await backend.call('chats.delete', { id })
    const deleted = await transcript('chat-again')
    // A tab of the previous release, still open, goes on with one; of the other a run of it
    // writes the transcript and no chat is saved.
    await __old.mutate.sayInChat('chat-again', 'second')
    await __old.mutate.appendSession('chat-gone', 'no chat saved')
    await __lib.move.addFromIdb({ backend, versions, parseSkill, seen: first.seen })
    return {
      deleted,
      again: await transcript('chat-again'),
      gone: await transcript('chat-gone'),
    }
  }, versions)

  expect(got).toEqual({ deleted: [], again: ['first', 'second'], gone: [] })
})

test('rows left beside a deleted chat count as deleted: nothing of the old transcript is kept', async ({
  lab,
}) => {
  await lab.evaluate(() => __old.seed())
  await wipeOld(lab)
  await lab.evaluate(() => __old.mutate.sayInChat('chat-gone', 'first'))
  const versions = await oldVersions(lab)
  const got = await lab.evaluate(async (versions) => {
    const backend = (globalThis as any).__backend
    const parseSkill = __old.parseSkillMarkdown
    const first = await __lib.move.addFromIdb({ backend, versions, parseSkill })
    await backend.call('chats.delete', { id: 'chat-gone' })
    // Written after the delete (a run that was under way), and the previous release writes its own.
    await backend.call('session.append', {
      sessionId: 'chat-gone',
      items: [{ role: 'assistant', content: 'late' }],
    })
    await __old.mutate.appendSession('chat-gone', 'no chat saved')
    const second = await __lib.move.addFromIdb({ backend, versions, parseSkill, seen: first.seen })
    const snap = (await __lib.snapshot(backend, {
      sessions: ['chat-gone'],
      runs: [],
      kv: ['legacy.agent-app.sessions'],
      files: [],
    })) as any
    return {
      aside: second.aside,
      left: second.left.map((l: any) => [l.store, l.key, l.why]),
      kept: JSON.stringify(snap.kv),
      rows: snap.sessions['chat-gone'].length,
    }
  }, versions)

  expect(got.aside).toEqual([])
  expect(got.left).toEqual([['agent-app.sessions', 'chat-gone', 'deleted in the new store since']])
  expect(got.kept).not.toContain('no chat saved')
  // Nothing is removed either: that is the scrub's.
  expect(got.rows).toBe(1)
})

test('a mark of a delete on a full store counts as its tombstone, by the same times', async ({
  lab,
}) => {
  await lab.evaluate(() => __old.seed())
  await wipeOld(lab)
  await lab.evaluate(async () => {
    await __old.mutate.putChat('chat-marked', 'deleted, the tombstone not written yet')
    await __old.mutate.putChat('chat-again', 'written after it was deleted')
    await __old.mutate.putChat('chat-other', 'never deleted')
    await __old.workspace.write('/notes/marked.md', 'deleted', 'utf8')
  })
  const versions = await oldVersions(lab)
  const got = await lab.evaluate(async (versions) => {
    const backend = (globalThis as any).__backend
    // What a delete on a full store leaves (full.ts) until there is room: no row, a mark.
    const mark = (table: string, key: Record<string, string>, at: number) => ({
      table,
      row: { owner_id: 'local', ...key, deleted_at: at, updated_at: at, change_seq: 0 },
      stamp: true,
    })
    const later = Date.now() + 60_000
    __lib.full.holdMarks(
      'agent-app-store',
      [['local', 1]],
      [
        mark('chats', { id: 'chat-marked' }, later),
        mark('files', { ns: 'workspace', path: '/notes/marked.md' }, later),
        mark('chats', { id: 'chat-again' }, 1),
      ],
    )
    const report = await __lib.move.addFromIdb({
      backend,
      versions,
      parseSkill: __old.parseSkillMarkdown,
    })
    const there = async (id: string) => (await backend.call('chats.get', { id })) !== null
    return {
      marked: await there('chat-marked'),
      again: await there('chat-again'),
      other: await there('chat-other'),
      file: await backend.call('files.get', { ns: 'workspace', path: '/notes/marked.md' }),
      left: report.left.map((l: any) => l.why),
    }
  }, versions)

  expect(got).toMatchObject({ marked: false, again: true, other: true, file: null })
  expect(got.left.filter((why: string) => why === 'deleted in the new store since')).toHaveLength(2)
})

test('a row made again while the mark of its delete still waits is there: what differs is kept beside it', async ({
  lab,
}) => {
  await lab.evaluate(() => __old.seed())
  await wipeOld(lab)
  await lab.evaluate(() => __old.workspace.write('/notes/a.md', 'not alpha', 'utf8'))
  const versions = await oldVersions(lab)
  const got = await lab.evaluate(async (versions) => {
    const backend = (globalThis as any).__backend
    const at = Date.now() + 60_000
    const key = { ns: 'workspace', path: '/notes/a.md' }
    __lib.full.holdMarks(
      'agent-app-store',
      [['local', 1]],
      [
        {
          table: 'files',
          row: { owner_id: 'local', ...key, deleted_at: at, updated_at: at, change_seq: 0 },
          stamp: true,
        },
      ],
    )
    const report = await __lib.move.addFromIdb({
      backend,
      versions,
      parseSkill: __old.parseSkillMarkdown,
    })
    return {
      there: (await backend.call('files.get', key)) !== null,
      aside: report.aside.length,
      left: report.left,
    }
  }, versions)

  expect(got).toEqual({ there: true, aside: 1, left: [] })
})

test('the report names what it could not take as it is: the unreadable apart, what is kept aside by key', async ({
  lab,
}) => {
  await lab.evaluate(() => __old.seed())
  await wipeOld(lab)
  await lab.evaluate(async () => {
    await __old.mutate.putChat('chat-1', 'another under the same id')
    await __old.mutate.addClip('Broken voice', 'audio/x-broken')
    const read = Blob.prototype.arrayBuffer
    Blob.prototype.arrayBuffer = function (this: Blob) {
      return this.type === 'audio/x-broken'
        ? Promise.reject(new DOMException('the file is gone', 'NotReadableError'))
        : read.call(this)
    }
  })
  const versions = await oldVersions(lab)
  const got = await lab.evaluate(async (versions) => {
    const backend = (globalThis as any).__backend
    const parseSkill = __old.parseSkillMarkdown
    const first = await __lib.move.addFromIdb({ backend, versions, parseSkill })
    const again = await __lib.move.addFromIdb({ backend, versions, parseSkill })
    const named = (r: any) => ({
      added: r.added,
      aside: r.aside,
      unreadable: r.unreadable.map((u: any) => [u.store, u.key, u.error]),
      left: r.left,
    })
    return { first: named(first), again: named(again) }
  }, versions)

  const unreadable = [['agent-app-voices.clips', 'Broken voice', 'NotReadableError']]
  const aside = [{ store: 'agent-app-chats.chats', key: 'chat-1' }]
  expect(got.first).toEqual({ added: 0, aside, unreadable, left: [] })
  // Named again however often it is asked: it is still not in the store as what it is.
  expect(got.again).toEqual({ added: 0, aside, unreadable, left: [] })
})

test('a file of a skill that changed is kept aside with it, though its SKILL.md did not', async ({
  lab,
}) => {
  await lab.evaluate(() => __old.seed())
  await wipeOld(lab)
  await lab.evaluate(async () => {
    const files = __old.skills()
    await files.write(
      '/my-skill/SKILL.md',
      '---\nname: my-skill\ndescription: "Does a thing"\n---\n\nSteps go here.\n',
      { mimeType: 'text/markdown' },
    )
    await files.write('/my-skill/refs/a.md', 'another reference', { mimeType: 'text/plain' })
  })
  const versions = await oldVersions(lab)
  const got = await lab.evaluate(async (versions) => {
    const backend = (globalThis as any).__backend
    const report = await __lib.move.addFromIdb({
      backend,
      versions,
      parseSkill: __old.parseSkillMarkdown,
    })
    const snap = (await __lib.snapshot(backend, {
      sessions: [],
      runs: [],
      kv: ['legacy.agent-app-skills.files'],
      files: [],
    })) as any
    return { report, kept: JSON.stringify(snap.kv) }
  }, versions)

  expect(got.kept).toContain('another reference')
  expect(got.report.aside).toEqual([
    { store: 'agent-app-skills.files', key: 'default:/my-skill/SKILL.md' },
    { store: 'agent-app-skills.files', key: 'default:/my-skill/refs/a.md' },
  ])
})
