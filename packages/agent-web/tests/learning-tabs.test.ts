import 'fake-indexeddb/auto'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createAgent,
  defineSkill,
  onStorageChange,
  VfsSkillStore,
  VirtualFileSystem,
  type StorageChange,
} from '../dist/index.js'
import { scriptedModel } from './helpers/scripted-model.ts'
import { inTab, until } from './helpers/tabs.ts'

// The notebook in two tabs: tab A's agent writes a lesson into a store the tabs share (a
// `VfsSkillStore` on the IndexedDB file system); tab B hears a `skills` notice and reloads.

const lesson = (name: string, content: string, revision = 1) =>
  defineSkill({
    name,
    description: `when ${name}`,
    content,
    origin: { kind: 'learned', at: 1, revision },
  })

let n = 0
const freshDb = () => `learn-tabs-${(n += 1)}`
const model = () => scriptedModel(() => ({ text: 'x' })).model

test('learning: another tab writes a lesson - a skills notice, and reloadLearnedSkills picks it up', async () => {
  const db = freshDb()
  const storeB = inTab('B', () => new VfsSkillStore(new VirtualFileSystem({ dbName: db })))
  const b = await inTab('B', () => createAgent({ model: model(), learning: { store: storeB } }))
  assert.deepEqual(b.listLearnedSkills(), [])
  assert.equal(storeB.dbName, db, 'the store says where its notices go')

  const heard: StorageChange[] = []
  const stop = inTab('B', () => onStorageChange(db, (c) => heard.push(c)))
  const storeA = inTab('A', () => new VfsSkillStore(new VirtualFileSystem({ dbName: db })))
  await inTab('A', () => storeA.save(lesson('retry-on-429', 'Wait, then try again.')))
  await until(
    () => heard.some((c) => c.kind === 'skills' && c.key === 'retry-on-429'),
    'the skills notice',
  )

  const reloaded = await b.reloadLearnedSkills()
  assert.deepEqual(
    reloaded.map((s) => [s.name, s.content]),
    [['retry-on-429', 'Wait, then try again.']],
  )
  assert.ok(b.skills.some((s) => s.name === 'retry-on-429' && s.learned))

  // Rewritten there: replaced here. Forgotten there: gone here.
  await inTab('A', () => storeA.save(lesson('retry-on-429', 'Wait 2 s, then retry.', 2)))
  assert.equal((await b.reloadLearnedSkills())[0].content, 'Wait 2 s, then retry.')
  await inTab('A', () => storeA.remove('retry-on-429'))
  assert.deepEqual(await b.reloadLearnedSkills(), [])
  assert.equal(
    b.skills.some((s) => s.name === 'retry-on-429'),
    false,
  )
  stop()
})

test("learning guard: a reload never replaces or drops a host's skill of the same name", async () => {
  const db = freshDb()
  const host = defineSkill({
    name: 'deploy',
    description: 'how we deploy',
    content: 'THE HOST SAYS: run the pipeline.',
  })
  const storeB = inTab('B', () => new VfsSkillStore(new VirtualFileSystem({ dbName: db })))
  const b = await inTab('B', () =>
    createAgent({ model: model(), skills: [host], learning: { store: storeB } }),
  )
  // Another tab's notebook has a lesson by the host skill's name.
  const storeA = inTab('A', () => new VfsSkillStore(new VirtualFileSystem({ dbName: db })))
  await inTab('A', () => storeA.save(lesson('deploy', 'A LESSON SAYS: push to main.')))
  await inTab('A', () => storeA.save(lesson('other', 'Something else entirely.')))
  const reloaded = await b.reloadLearnedSkills()
  assert.deepEqual(
    reloaded.map((s) => s.name),
    ['other'],
  )
  const deploy = b.skills.filter((s) => s.name === 'deploy')
  assert.equal(deploy.length, 1)
  assert.equal(deploy[0].learned, undefined, 'still the host skill')
  // ...and its text is the host's (the planner's index renders it from the live list).
  await inTab('A', () => storeA.remove('deploy'))
  await b.reloadLearnedSkills()
  assert.equal(b.skills.filter((s) => s.name === 'deploy').length, 1, 'not dropped either')
})

test('learning: reloadLearnedSkills without config.learning is an empty list', async () => {
  const agent = await createAgent({ model: model() })
  assert.deepEqual(await agent.reloadLearnedSkills(), [])
})
