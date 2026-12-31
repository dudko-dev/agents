import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'
import type { ContextStore, StoredMessage } from '@dudko.dev/agent-web'
import { FittingStore } from '../src/agent/fit-history.ts'
import { FILE_LIMITS } from '../src/files/limits.ts'
import { ScanReadings } from '../src/files/scan-reading.ts'
import { Workspace } from '../src/files/workspace.ts'
import {
  _resetOtherTabs,
  isFrozen,
  onDiscard,
  onFreeze,
  stopForRestore,
  freeze,
  watchKeeping,
} from '../src/state/other-tabs.ts'
import { endWork, isEnding, registerWork } from '../src/state/work.ts'

/**
 * What holds while several chats are answered at once, where no screen shows it: nothing is
 * written once the data was deleted or replaced, nothing new is run while answers are being
 * ended, and one chat's sending or reading never touches another's.
 */

const message = (content: string): StoredMessage => ({ role: 'user', content })

beforeEach(() => _resetOtherTabs())

const memory = () => {
  const writes: string[] = []
  const inner: ContextStore = {
    load: async () => [],
    append: async (_, m) => void writes.push(`append ${String(m.content)}`),
    replace: async () => void writes.push('replace'),
    clear: async () => void writes.push('clear'),
  }
  return { store: new FittingStore(inner), writes }
}

const files = () => new Workspace({ memory: true, maxFileBytes: FILE_LIMITS.maxFileBytes })

describe('after the data was deleted or replaced, a run that did not stop writes nothing', () => {
  for (const [how, shut] of Object.entries({ deletion: freeze, restore: stopForRestore })) {
    test(`the agent’s memory, after a ${how}`, async () => {
      const { store, writes } = memory()
      await store.append('chat', message('before'))
      shut()
      await store.append('chat', message('after'))
      await store.replace('chat', [message('after')])
      assert.deepEqual(writes, ['append before'])
    })
    test(`its files, after a ${how}`, async () => {
      const workspace = files()
      await workspace.write('/notes.md', 'before')
      shut()
      await assert.rejects(workspace.write('/notes.md', 'after'))
      await assert.rejects(workspace.place('/uploads/a.txt', 'after'))
      // (The upload's way, which says its failures itself and writes past `write`.)
      await assert.rejects(workspace.place('/uploads/b.txt', 'after', { own: true }))
      await assert.rejects(workspace.placeAttachment('/attachments/a.txt', 'after'))
      assert.deepEqual(
        (await workspace.list()).map((f) => f.path),
        ['/notes.md'],
      )
      assert.equal((await workspace.read('/notes.md'))?.content, 'before')
    })
  }

  test('a restore stops what runs and keeps what is held of the old data; a deletion does not', () => {
    for (const [shut, discarded] of [
      [stopForRestore, 0],
      [freeze, 1],
    ] as const) {
      _resetOtherTabs()
      const seen = { stopped: 0, discarded: 0, told: 0 }
      onFreeze(() => seen.stopped++)
      onDiscard(() => seen.discarded++)
      watchKeeping(() => seen.told++)
      shut()
      assert.equal(isFrozen(), true)
      assert.deepEqual(seen, { stopped: 1, discarded, told: 1 })
    }
  })
})

describe('answers being ended for something that needs them over', () => {
  test('nothing new is run from the first moment until what needed it is done', async () => {
    let stopped = () => {}
    const off = registerWork({
      working: () => true,
      stop: () => new Promise<void>((resolve) => (stopped = resolve)),
    })
    const order: string[] = []
    let finish = () => {}
    const ended = endWork(async () => {
      order.push(`then, ending ${isEnding()}`)
      await new Promise<void>((resolve) => (finish = resolve))
      return 'written'
    })
    assert.equal(isEnding(), true)
    assert.deepEqual(order, [], 'what needed them over waits for the stop')
    stopped()
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(order, ['then, ending true'])
    assert.equal(isEnding(), true)
    finish()
    assert.equal(await ended, 'written')
    assert.equal(isEnding(), false)
    off()
    await assert.rejects(
      endWork(() => {
        throw new Error('no')
      }),
    )
    assert.equal(isEnding(), false)
  })
})

describe('two chats at once', () => {
  test('a message takes only the moves of its own attachments', async () => {
    const workspace = files()
    await workspace.place('/attachments/scan.excerpt.md', 'an older one')
    await workspace.placeAttachment(
      '/attachments/scan.excerpt.md',
      'of a',
      {},
      '/attachments/a.pdf',
    )
    await workspace.placeAttachment(
      '/attachments/scan.excerpt.md',
      'of b',
      {},
      '/attachments/b.pdf',
    )
    const taken = (paths: string[]) => workspace.takeMoves(paths).map((m) => m.actual)
    assert.deepEqual(taken(['/attachments/b.pdf']), ['/attachments/scan.excerpt-3.md'])
    assert.deepEqual(taken([]), [])
    assert.deepEqual(taken(['/attachments/a.pdf']), ['/attachments/scan.excerpt-2.md'])
  })

  test('a scan belongs to its chat’s box: another chat neither ends it nor stops it', () => {
    const readings = new ScanReadings()
    const a = readings.start('a.pdf', 3, 'chat-a')
    const b = readings.start('b.pdf', 5, 'chat-b')
    assert.equal(a.signal.aborted, false, 'a reading in another chat does not end this one')
    a.step(2)
    assert.deepEqual(readings.snapshot('chat-a'), { name: 'a.pdf', done: 2, total: 3 })
    assert.deepEqual(readings.snapshot('chat-b'), { name: 'b.pdf', done: 0, total: 5 })
    assert.equal(readings.snapshot('chat-c'), undefined)
    readings.stop('chat-c')
    readings.stop('chat-b')
    assert.deepEqual([a.signal.aborted, b.signal.aborted], [false, true])
    b.end()
    assert.equal(readings.snapshot('chat-a')?.name, 'a.pdf')
    readings.stopAll()
    assert.equal(a.signal.aborted, true)
    assert.equal(readings.snapshot('chat-a'), undefined)
  })
})
