// What a page does when the new store is taken from under it (`src/switch/detached.ts`), against a
// store and a page of stand-ins.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { DetachReason, StoreDetached } from '@dudko.dev/agent-store-indexeddb'
import { CLOSED_RELOAD_MS, followDetached, reloadTurn } from '../src/switch/detached.ts'

const signal = (reason: DetachReason): StoreDetached => ({
  reason,
  code: 'store_unusable',
  message: reason,
})

const device = (already?: DetachReason) => {
  const listeners: ((d: StoreDetached) => void)[] = []
  const waiting: (() => void)[] = []
  const at = { may: true, outdated: true, first: true, asked: 0 }
  const started: string[] = []
  followDetached(
    {
      detached: already ? signal(already) : null,
      onDetached: (listener) => {
        listeners.push(listener)
        return () => {}
      },
    },
    {
      startAgain: (what) => started.push(what),
      mayReload: () => at.may,
      outdated: async () => {
        at.asked += 1
        return at.outdated
      },
      later: (act) => waiting.push(act),
      turn: () => {
        const first = at.first
        at.first = false
        return first
      },
    },
  )
  const settled = () => new Promise((resolve) => setImmediate(resolve))
  return {
    at,
    started,
    waiting,
    detach: async (reason: DetachReason) => {
      for (const listener of listeners) listener(signal(reason))
      await settled()
    },
    /** The next look. */
    tick: async () => {
      for (const act of waiting.splice(0)) act()
      await settled()
    },
  }
}

describe('the store taken from under the page', () => {
  test('deleted: started again at once, as deleted - whatever is unsent', async () => {
    const d = device()
    d.at.may = false
    await d.detach('deleted')
    assert.deepEqual(d.started, ['wiped'])
    assert.equal(d.waiting.length, 0)
  })

  for (const reason of ['upgradedElsewhere', 'newerSchema'] as const) {
    test(`${reason}: not loaded again while something would be lost, then once`, async () => {
      const d = device()
      d.at.may = false
      await d.detach(reason)
      await d.tick()
      await d.tick()
      assert.deepEqual(d.started, [])
      d.at.may = true
      await d.tick()
      assert.deepEqual(d.started, ['updated'])
      assert.equal(d.waiting.length, 0)
    })

    test(`${reason}: not before a page loaded now would be out of date`, async () => {
      const d = device()
      d.at.outdated = false
      await d.detach(reason)
      await d.tick()
      assert.deepEqual(d.started, [])
      d.at.outdated = true
      await d.tick()
      assert.deepEqual(d.started, ['updated'])
    })
  }

  test('text typed while the device was looked at is not lost either', async () => {
    const d = device()
    d.at.outdated = false
    await d.detach('upgradedElsewhere')
    d.at.outdated = true
    for (const act of d.waiting.splice(0)) act()
    // Typed before the answer came.
    d.at.may = false
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(d.started, [])
    d.at.may = true
    await d.tick()
    assert.deepEqual(d.started, ['updated'])
  })

  test('closed by the browser: loaded again when it loses nothing, and not again at once', async () => {
    const d = device()
    d.at.outdated = false
    d.at.may = false
    await d.detach('closedByBrowser')
    assert.deepEqual(d.started, [])
    d.at.may = true
    await d.tick()
    assert.deepEqual(d.started, ['updated'])
    assert.equal(d.at.asked, 0)

    // Closed again soon after that reload: waited for, then loaded.
    const again = device()
    again.at.first = false
    await again.detach('closedByBrowser')
    await again.tick()
    assert.deepEqual(again.started, [])
    again.at.first = true
    await again.tick()
    assert.deepEqual(again.started, ['updated'])
    assert.equal(again.waiting.length, 0)
  })

  test('a reload for a closed database: one in a few minutes, over reloads of the tab', () => {
    const map = new Map<string, string>()
    const notes = () => ({
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
    })
    const at = Date.UTC(2026, 11, 1)
    assert.equal(reloadTurn(notes, 'k', at), true)
    assert.equal(reloadTurn(notes, 'k', at + 1000), false)
    assert.equal(reloadTurn(notes, 'k', at + CLOSED_RELOAD_MS - 1), false)
    assert.equal(reloadTurn(notes, 'k', at + CLOSED_RELOAD_MS), true)
    // A clock set back an hour does not hold the next one for an hour.
    assert.equal(reloadTurn(notes, 'k', at - 3_600_000), true)
    // The note an earlier build left (`1`) does not hold it.
    map.set('k', '1')
    assert.equal(reloadTurn(notes, 'k', at), true)
    // No Web Storage: a second could not be told from the first, so none.
    const none = () => {
      throw new Error('denied')
    }
    assert.equal(reloadTurn(none, 'k', at), false)
  })

  test('taken before anyone listened: acted on, and only once', async () => {
    const d = device('deleted')
    await d.detach('deleted')
    assert.deepEqual(d.started, ['wiped'])
  })
})
