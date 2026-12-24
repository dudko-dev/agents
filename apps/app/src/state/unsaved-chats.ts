import {
  forgetUnsavedChats,
  saveUnsavedChats,
  watchUnsavedChats,
  type ChatRecordStore,
} from '@dudko.dev/agent-web-react'
import type { AttachmentTexts } from '@dudko.dev/agent-web-ui'
import { keepBeforeRestart, onDiscard } from './other-tabs.ts'
import { holdReload } from './reload-safety.ts'

const HELD = { watch: watchUnsavedChats, forget: forgetUnsavedChats, save: saveUnsavedChats }
/** What each guarded store's held chats are set aside and tried again with. */
const guarded = new Map<ChatRecordStore, Pick<typeof HELD, 'forget' | 'save'>>()

/**
 * Chats are about to be restored: what could not be saved is set aside, so that no write of it
 * lands in the middle. Returns what gives it back once the restore is over, however it ended - a
 * restore merges by chat, so a turn the storage never took is still nowhere else, and is written
 * after what the restore wrote.
 */
export const setAsideForRestore = (): (() => void) => {
  const back = [...guarded].map(([store, { forget }]) => forget(store))
  return () => back.forEach((give) => give())
}

/**
 * One more try for what is held, before the app loads itself again from a screen with no chat on
 * it. What still cannot be written stays held, so the reload asks first. `true`: nothing is held
 * any more. Never rejects.
 */
export const saveHeldChats = async (texts?: AttachmentTexts): Promise<boolean> => {
  const saved = await Promise.all(
    [...guarded].map(([store, { save }]) => save(store, texts).catch(() => false)),
  )
  return saved.every(Boolean)
}

/**
 * Closing or reloading the page asks first while a chat of `store` could not be saved: it is only
 * in this window. The listener is on only then, so it costs nothing otherwise (a `beforeunload`
 * listener keeps a page out of the back/forward cache).
 *
 * Not when "Delete everything" (here or in another tab) deleted the data (`onDiscard`): what was
 * held of it goes too. A newer copy of the app taking over is not that - the chat is still the
 * person's to copy. A restore keeps what is held: made HERE, the restart after it asks like any
 * other reload; made in another tab, this one does not load again until it is saved.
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
  guarded.set(store, held)
  // Nor is it loaded again by the service worker meanwhile (`asking`: a chat is unsaved).
  const offHold = holdReload(() => asking)
  const offWatch = held.watch(store, (unsaved) => set(unsaved.length > 0))
  const offDiscard = onDiscard(() => void held.forget(store))
  const offKeep = keepBeforeRestart(() => asking)
  return () => {
    guarded.delete(store)
    offWatch()
    offDiscard()
    offKeep()
    offHold()
    set(false)
  }
}
