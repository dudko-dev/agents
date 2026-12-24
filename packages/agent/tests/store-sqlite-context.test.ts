// `PortContextStore`: the agent's session memory (config.memory) kept in the SQLite store.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { StoredMessage } from '../src/index.ts'
import { openSqliteStore, PortContextStore, type SqliteStore } from '../src/store-sqlite/index.ts'
import { config, stageOf, withLlm, planJson } from './helpers/loop.ts'
import { userOf } from './helpers/openai-server.ts'

const root = mkdtempSync(join(tmpdir(), 'store-context-'))
let made = 0
const newPath = (): string => join(root, `s${(made += 1)}`, 'store.db')

test.after(() => rmSync(root, { recursive: true, force: true }))

const withStore = async (path: string, body: (s: SqliteStore) => Promise<void>): Promise<void> => {
  const store = await openSqliteStore({ path })
  try {
    await body(store)
  } finally {
    await store.close()
  }
}

const turn = (i: number): StoredMessage => ({ role: 'user', content: `turn ${i}`, ts: i + 1 })

test('session memory: kept in the file, read back whole and in order, past one page', async () => {
  const path = newPath()
  const many = Array.from({ length: 1003 }, (_, i) => turn(i))
  await withStore(path, async (storage) => {
    const memory = new PortContextStore(storage)
    assert.deepEqual(await memory.load('s'), [])
    await memory.replace('s', many)
    await memory.append('s', { role: 'assistant', content: 'last' })
  })
  await withStore(path, async (storage) => {
    const memory = new PortContextStore(storage)
    const loaded = await memory.load('s')
    assert.equal(loaded.length, 1004)
    assert.deepEqual(loaded.slice(0, 1003), many)
    assert.deepEqual(loaded[1003], { role: 'assistant', content: 'last' })
    await memory.replace('s', [turn(0)])
    assert.deepEqual(await memory.load('s'), [turn(0)])
    await memory.clear('s')
    assert.deepEqual(await memory.load('s'), [])
  })
})

test("session memory: a session id is the contract's id of it; other items are passed over", async () => {
  await withStore(newPath(), async (storage) => {
    const memory = new PortContextStore(storage)
    // Too long and with a control character: not an id the contract takes as it is.
    const key = `job\n${'x'.repeat(2000)}`
    await memory.append(key, turn(1))
    assert.deepEqual(await memory.load(key), [turn(1)])
    assert.deepEqual(await memory.load(`${key}!`), [])
    await storage.call('session.append', {
      sessionId: 'mixed',
      items: [{ kind: 'not a message' }, 'text', { role: 'user', content: 'kept', extra: true }],
    })
    assert.deepEqual(await memory.load('mixed'), [{ role: 'user', content: 'kept' }])
  })
})

test('session memory: an agent keeps its conversation in the file between processes', async () => {
  const path = newPath()
  await withLlm(
    (req) =>
      stageOf(req) === 'planner' ? { text: planJson([{ id: 's1' }]) } : { text: 'an answer' },
    async ({ llm, open }) => {
      for (const input of ['first question', 'second question']) {
        await withStore(path, async (storage) => {
          const agent = await open(
            config(llm.baseURL, { memory: new PortContextStore(storage), sessionId: 'c' }),
          )
          await agent.run({ input })
        })
      }
      const planners = llm.requests.filter((r) => stageOf(r) === 'planner').map(userOf)
      assert.match(planners[1], /user: first question\nassistant: an answer/)
    },
  )
})
