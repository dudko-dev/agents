import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'
import type { ChatRecordStore, UnsavedChat } from '@dudko.dev/agent-web-react'
import * as otherTabs from '../src/state/other-tabs.ts'
import { mayReload } from '../src/state/reload-safety.ts'
import { forgetRestoredOver, guardUnsavedChats } from '../src/state/unsaved-chats.ts'

/**
 * Leaving the page while a chat could not be saved (`state/unsaved-chats.ts`): when it is asked
 * about, and when what was held goes with the data the person deleted or replaced. The window and
 * the held chats are stand-ins; the real ones are `e2e/unsaved-chat.spec.ts`.
 */

/** `beforeunload` as a browser sends it: whether the page asked to stay. */
const asks = (page: EventTarget): boolean => {
  const event = new Event('beforeunload', { cancelable: true })
  page.dispatchEvent(event)
  return event.defaultPrevented
}

/** A window that counts its `beforeunload` listeners. */
const aPage = () => {
  const page = new EventTarget()
  let listeners = 0
  const add = page.addEventListener.bind(page)
  const remove = page.removeEventListener.bind(page)
  page.addEventListener = (...args: Parameters<EventTarget['addEventListener']>) => {
    listeners += 1
    add(...args)
  }
  page.removeEventListener = (...args: Parameters<EventTarget['removeEventListener']>) => {
    listeners -= 1
    remove(...args)
  }
  return { page, listeners: () => listeners }
}

/** The held chats of one store, set by hand. */
const heldChats = () => {
  let list: UnsavedChat[] = []
  const listeners = new Set<(unsaved: UnsavedChat[]) => void>()
  const set = (next: UnsavedChat[]) => {
    list = next
    for (const listener of listeners) listener(list)
  }
  return {
    store: {} as ChatRecordStore,
    hold: () => set([{ chatId: 'a', title: 'Trip', messages: [], error: new Error('x') }]),
    saved: () => set([]),
    count: () => list.length,
    chats: {
      watch: (_: ChatRecordStore, listener: (unsaved: UnsavedChat[]) => void) => {
        listeners.add(listener)
        listener(list)
        return () => void listeners.delete(listener)
      },
      forget: () => {
        const before = list
        set([])
        return () => set(before)
      },
    },
  }
}

describe('closing or reloading while a chat is unsaved', () => {
  beforeEach(() => otherTabs._resetOtherTabs())

  test('nor is the window loaded again by the worker while something is held', () => {
    const { page } = aPage()
    const held = heldChats()
    const off = guardUnsavedChats(held.store, page, held.chats)
    const bare = {
      querySelector: () => null,
      querySelectorAll: () => [],
      activeElement: null,
    } as unknown as Document
    assert.equal(mayReload(bare), true)
    held.hold()
    assert.equal(mayReload(bare), false)
    held.saved()
    assert.equal(mayReload(bare), true)
    held.hold()
    off()
    assert.equal(mayReload(bare), true)
  })

  test('it asks only while something is held: otherwise there is no listener at all', () => {
    const { page, listeners } = aPage()
    const held = heldChats()
    const off = guardUnsavedChats(held.store, page, held.chats)
    assert.equal(listeners(), 0)
    assert.equal(asks(page), false)
    held.hold()
    held.hold()
    assert.equal(listeners(), 1)
    assert.equal(asks(page), true)
    held.saved()
    assert.equal(listeners(), 0)
    assert.equal(asks(page), false)
    held.hold()
    off()
    assert.equal(listeners(), 0)
  })

  for (const what of ['wiped', 'restored'] as const) {
    test(`data ${what} in another tab: what was held goes, and the reload asks nothing`, () => {
      const { page } = aPage()
      const held = heldChats()
      const off = guardUnsavedChats(held.store, page, held.chats)
      held.hold()
      let asked: boolean | undefined
      otherTabs.startAgain(what, () => (asked = asks(page)))
      assert.equal(asked, false)
      assert.equal(held.count(), 0)
      off()
    })
  }

  test('"Delete everything" here (the tab freezes first): the same', () => {
    const { page } = aPage()
    const held = heldChats()
    const off = guardUnsavedChats(held.store, page, held.chats)
    held.hold()
    otherTabs.freeze()
    assert.equal(held.count(), 0)
    assert.equal(asks(page), false)
    off()
  })

  test('a newer copy of the app taking over: the chat stays held and the reload asks', () => {
    const { page } = aPage()
    const held = heldChats()
    const off = guardUnsavedChats(held.store, page, held.chats)
    held.hold()
    let asked: boolean | undefined
    otherTabs.startAgain('updated', () => (asked = asks(page)))
    assert.equal(asked, true)
    assert.equal(held.count(), 1)
    off()
  })

  test('chats restored here: what was held is not written over them', () => {
    const { page } = aPage()
    const held = heldChats()
    const off = guardUnsavedChats(held.store, page, held.chats)
    held.hold()
    const back = forgetRestoredOver()
    assert.equal(held.count(), 0)
    assert.equal(asks(page), false)
    back()
    assert.equal(held.count(), 1, 'the chats were not written after all')
    assert.equal(asks(page), true)
    forgetRestoredOver()
    off()
    held.hold()
    forgetRestoredOver()
    assert.equal(held.count(), 1, 'a store no longer guarded is left alone')
  })
})
