import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { afterEach, describe, mock, test } from 'node:test'
import { READ_AGAIN, modelsStore } from '../src/models/store.ts'
import { saveCredential } from '../src/state/vault.ts'

/**
 * A listing nobody asked for (a start, a restore) that could not be read is read again by itself
 * when the failure may pass - a refused key is not asked again.
 */
const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
  mock.timers.reset()
})

/**
 * Real I/O (IndexedDB, WebCrypto's threads, the stubbed fetch) settles while the clock is mocked:
 * waited for by the real time it takes, not by a number of turns - a busy machine spends those
 * before the key is decrypted.
 */
const until = async (done: () => boolean) => {
  const end = performance.now() + 20_000
  while (!done() && performance.now() < end) await new Promise((r) => setImmediate(r))
  assert.ok(done())
}
const reading = () => modelsStore.get('openai').refreshing

describe('a listing that could not be read', () => {
  test('is read again after each pause; told from the second failure on', async () => {
    await saveCredential('openai', { apiKey: 'sk-test' })
    let asked = 0
    globalThis.fetch = async () => {
      asked++
      throw new TypeError('Failed to fetch')
    }
    mock.timers.enable({ apis: ['setTimeout'] })
    await modelsStore.load('openai')
    assert.equal(asked, 1)
    assert.equal(modelsStore.get('openai').again, true)
    for (const [i, pause] of READ_AGAIN.entries()) {
      mock.timers.tick(pause)
      await until(() => asked === i + 2 && !reading())
      assert.equal(modelsStore.get('openai').again, false)
      assert.ok(modelsStore.get('openai').error)
    }
    // Then it waits for the page to be looked at again.
    mock.timers.tick(10 * 60_000)
    await until(() => !reading())
    assert.equal(asked, 1 + READ_AGAIN.length)
    modelsStore.refreshOld()
    await until(() => asked === 2 + READ_AGAIN.length && !reading())
    await modelsStore.forget('openai')
  })

  test('a refused key is not asked again', async () => {
    modelsStore.reset()
    let asked = 0
    globalThis.fetch = async () => {
      asked++
      return new Response('{"error":{"message":"expired"}}', { status: 401 })
    }
    mock.timers.enable({ apis: ['setTimeout'] })
    await modelsStore.load('openai')
    assert.equal(modelsStore.get('openai').error?.code, 'unauthorized')
    assert.equal(modelsStore.get('openai').again, false)
    mock.timers.tick(10 * 60_000)
    await until(() => !reading())
    assert.equal(asked, 1)
  })
})
