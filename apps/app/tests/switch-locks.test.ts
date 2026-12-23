// The tabs on the old data and the one that means to move them: asked to let go, and the old data
// asked for again while they do.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { TAKE_AGAIN_MS, askToLetGo, letGoWhenAsked, takeOldData } from '../src/switch/locks.ts'

const delivered = () => new Promise((resolve) => setTimeout(resolve, 30))

describe('a tab on the old data, asked to let go', () => {
  test('is loaded again where nothing is lost by it, and only there', async () => {
    let may = false
    let reloads = 0
    const off = letGoWhenAsked(
      () => may,
      () => (reloads += 1),
    )
    try {
      askToLetGo()
      await delivered()
      assert.equal(reloads, 0)
      may = true
      askToLetGo()
      await delivered()
      assert.equal(reloads, 1)
    } finally {
      off()
    }
  })

  /** Locks of which the old data is held by others for the first `held` asks. */
  const locks = (held: number) => {
    let asked = 0
    const manager = {
      request: async (_: string, __: unknown, body: (lock: unknown) => unknown) =>
        body(asked++ < held ? null : {}),
    } as unknown as LockManager
    return { manager, asked: () => asked }
  }

  test('the old data is asked for again while it may be letting go', async () => {
    const waits: number[] = []
    const sleep = async (ms: number) => void waits.push(ms)
    const soon = locks(3)
    const release = await takeOldData(soon.manager, sleep)
    assert.ok(release)
    release()
    assert.deepEqual([soon.asked(), waits], [4, Array(3).fill(TAKE_AGAIN_MS)])
  })

  test('one that stays is not waited for for long', async () => {
    let waited = 0
    const stays = locks(Infinity)
    const release = await takeOldData(stays.manager, async (ms) => (waited += ms))
    assert.equal(release, null)
    assert.ok(waited <= 3000, `${waited} ms`)
    assert.ok(waited >= 1000, `${waited} ms`)
  })
})
