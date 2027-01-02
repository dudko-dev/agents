// Task undo of agent-web over this package's `PortVfsStore`: a port stamps a file with its own
// time, so what an undo knows a version by is what the store keeps, not what the file system sent.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createAgent,
  createFileTools,
  createTaskBoard,
  VirtualFileSystem,
  type VfsStore,
} from '@dudko.dev/agent-web'
import { createMemoryBackend } from '../../agent-protocol/storage/reference/memory.ts'
import { scriptedModel, stageOf } from '../../agent-web/tests/helpers/scripted-model.ts'
import { PortVfsStore } from '../src/vfs.ts'

type Call = [name: string, args: unknown]

const model = () =>
  scriptedModel((info) => {
    if (stageOf(info) !== 'executor') return { text: 'Done.' }
    const calls = JSON.parse(/<<(.*?)>>/s.exec(info.user)?.[1] ?? '[]') as Call[]
    const next = calls[info.toolResults]
    return next ? { toolCalls: [{ name: next[0], args: next[1] }] } : { text: 'Done.' }
  })

/** A write that takes `ms`, as one does on a busy database. */
const slowed = (store: PortVfsStore, ms: number): VfsStore => {
  if (!ms) return store
  const put = store.put.bind(store)
  store.put = async (key, file) => {
    await new Promise((resolve) => setTimeout(resolve, ms))
    await put(key, file)
  }
  return store
}

const over = async (putMs: number) => {
  const backend = createMemoryBackend()
  const vfs = new VirtualFileSystem({
    store: slowed(new PortVfsStore(backend, { ns: 'workspace' }), putMs),
  })
  const agent = await createAgent({
    model: model().model,
    planning: false,
    tools: createFileTools(vfs),
    maxStepsPerTask: 20,
  })
  const tasks = createTaskBoard({ agent, undo: true })
  const run = async (...did: Call[]): Promise<string> => {
    const { id } = tasks.start(`<<${JSON.stringify(did)}>>`, { title: 'The report' })
    assert.equal((await tasks.wait(id))?.state, 'done')
    return id
  }
  const undone = async (id: string): Promise<[string[], string[]]> => {
    const report = await tasks.undo(id)
    assert.ok(report)
    return [report.undone.map((i) => i.name), report.changed.map((i) => i.name)]
  }
  const text = async () => (await vfs.read('/a.md'))?.content
  const write = (content: string, more = {}): Call => [
    'fs_write',
    { path: '/a.md', content, ...more },
  ]
  await vfs.write('/a.md', 'v0')
  return { backend, vfs, run, undone, text, write }
}

test('the port stamps a time of its own: what the file system sends is not what is kept', async () => {
  const t = await over(0)
  const sent = await t.vfs.write('/b.md', 'x')
  assert.notEqual((await t.vfs.read('/b.md'))?.updatedAt, sent.updatedAt)
})

for (const putMs of [0, 3]) {
  const slow = putMs ? ', slowly' : ''

  test(`undo: over PortVfsStore${slow}, what a task wrote is put back`, async () => {
    const t = await over(putMs)
    const id = await t.run(t.write('v1'))
    assert.deepEqual(await t.undone(id), [['/a.md'], []])
    assert.equal(await t.text(), 'v0')
  })

  test(`undo: over PortVfsStore${slow}, writes one after another are one change`, async () => {
    const t = await over(putMs)
    const id = await t.run(t.write('v1'), t.write('+', { append: true }))
    assert.deepEqual(await t.undone(id), [['/a.md'], []])
    assert.equal(await t.text(), 'v0')
  })

  test(`undo: over PortVfsStore${slow}, an earlier change goes back after a later one`, async () => {
    const t = await over(putMs)
    // The port's clock moves between the writes, as a real one does.
    const first = await t.run(t.write('v1'))
    await t.backend.call('clock.advance', { ms: 10 })
    const second = await t.run(t.write('v2'))
    await t.backend.call('clock.advance', { ms: 10 })
    assert.deepEqual(await t.undone(second), [['/a.md'], []])
    assert.equal(await t.text(), 'v1')
    assert.deepEqual(await t.undone(first), [['/a.md'], []])
    assert.equal(await t.text(), 'v0')
  })
}
