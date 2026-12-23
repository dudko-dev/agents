import {
  forgetUnsavedChats,
  watchUnsavedChats,
  type ChatRecordStore,
} from '@dudko.dev/agent-web-react'
import { isReplaced, onFreeze } from './other-tabs.ts'
import { holdReload } from './reload-safety.ts'

const HELD = { watch: watchUnsavedChats, forget: forgetUnsavedChats }
/** What each guarded store's held chats are dropped with. */
const guarded = new Map<ChatRecordStore, typeof HELD.forget>()

/**
 * Chats are about to be restored over what is on the device: what could not be saved before goes,
 * so that none of it is written over them. Returns what gives it back, for a restore that did not
 * write them.
 */
export const forgetRestoredOver = (): (() => void) => {
  const back = [...guarded].map(([store, forget]) => forget(store))
  return () => back.forEach((give) => give())
}

/**
 * Closing or reloading the page asks first while a chat of `store` could not be saved: it is only
 * in this window. The listener is on only then, so it costs nothing otherwise (a `beforeunload`
 * listener keeps a page out of the back/forward cache).
 *
 * Not when the data was deleted or replaced (`isReplaced`: "Delete everything", a backup restored,
 * here or in another tab): what was held of the older data goes with it. A newer copy of the app
 * taking over is not that - the chat is still the person's to copy.
 */
export const guardUnsavedChats = (
  store: ChatRecordStore,
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> = window,
  held: typeof HELD = HELD,
): (() => void) => {
  const ask = (event: Event) => {
    event.preventDefault()
    // Browsers that do not ask on `preventDefault` alone.
    ;(event as BeforeUnloadEvent).returnValue = true
  }
  let asking = false
  const set = (on: boolean) => {
    if (on === asking) return
    asking = on
    if (on) target.addEventListener('beforeunload', ask)
    else target.removeEventListener('beforeunload', ask)
  }
  guarded.set(store, held.forget)
  // Nor is it loaded again by the service worker meanwhile (`asking`: a chat is unsaved).
  const offHold = holdReload(() => asking)
  const offWatch = held.watch(store, (unsaved) => set(unsaved.length > 0))
  const offFreeze = onFreeze(() => {
    if (isReplaced()) held.forget(store)
  })
  return () => {
    guarded.delete(store)
    offWatch()
    offFreeze()
    offHold()
    set(false)
  }
}
