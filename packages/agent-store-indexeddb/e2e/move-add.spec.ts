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
  expect(got.first).toEqual({ added: 2, aside: 2 })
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
  expect(got.second).toEqual({ added: 0, aside: 2 })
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
