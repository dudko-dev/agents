import type { ChatBase, ChatRecord, ChatRecordStore } from './chat-history.js'
import { loadAgentCore } from './core-later.js'
import type { ChatMessage } from './types.js'
import { followOtherTabs } from './util.js'

/** A chat whose latest changes only this window has: its last save failed. */
export interface UnsavedChat {
  chatId: string
  title: string
  /** The chat as this window has it - what would be lost with the window. */
  messages: ChatMessage[]
  /** What the last attempt failed with (`saveFailureReason` reads it). */
  error: unknown
}

/**
 * A save that failed: what to write, and over what. `view.messages` are the chat's own message
 * objects, not copies, and nothing limits how many chats are held: each is a chat the person had
 * open in this window.
 *
 * @internal
 */
export interface HeldSave {
  view: ChatRecord
  base: ChatBase | undefined
  /** The store had a record of this chat: gone now is deleted by someone, and it stays deleted. */
  saved: boolean
  error: unknown
}

/**
 * A write a store was asked for, until it answers.
 *
 * @internal
 */
export interface Writing {
  /** The latest write of the same chat begun after this one, and when it was asked for. */
  newer?: { view: ChatRecord; at: number }
  /** The store answered. */
  end: () => void
}

const NONE: UnsavedChat[] = []

/**
 * What one store could not save, for as long as the window lives. Kept with the STORE object, not
 * with the component that tried: a chat screen that is left and opened again has it still, two
 * views of one store show the same, and another store never sees it.
 *
 * @internal
 */
export class UnsavedChats {
  private readonly dbName: string | undefined
  private readonly held = new Map<string, HeldSave>()
  /** The last write asked of each chat that is not over yet. */
  private readonly turns = new Map<string, Promise<void>>()
  /** The writes of each chat the store has not answered: more than one once a turn was given up. */
  private readonly writing = new Map<string, Set<Writing>>()
  /** When each chat was deleted, and when all were dropped, on `clock`. */
  private readonly removed = new Map<string, number>()
  /** Deleted chats that a notice since says were stored: the record itself decides (`found`). */
  private readonly back = new Set<string>()
  /** The chats a delete asked from here is under way for; resolved when it holds them up no more. */
  private readonly pending = new Map<string, Promise<void>>()
  private cleared = 0
  /** The writes the latest `forget` overtook, in case it is given back. */
  private late = new Map<string, { save: HeldSave; at: number }>()
  private clock = 0
  private readonly retries = new Set<(id: string) => void>()
  private readonly listeners = new Set<() => void>()
  private unfollow: (() => void) | undefined
  private shown = NONE

  constructor(dbName: string | undefined) {
    this.dbName = dbName
  }

  list = (): UnsavedChat[] => this.shown

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  get(id: string): HeldSave | undefined {
    return this.held.get(id)
  }

  ids(): string[] {
    return [...this.held.keys()]
  }

  /** The held chat that was changed last. */
  newest(): HeldSave | undefined {
    let out: HeldSave | undefined
    for (const held of this.held.values()) {
      if (!out || held.view.updatedAt > out.view.updatedAt) out = held
    }
    return out
  }

  /** A moment, taken when a write is ASKED for: what happens to the chat later is told from it. */
  now(): number {
    return (this.clock += 1)
  }

  /** Neither deleted nor dropped with all the others since `at`. */
  stands(id: string, at: number): boolean {
    return (this.removed.get(id) ?? 0) <= at && this.cleared <= at
  }

  /** A write asked at `at` may start: it stands, and no delete of the chat is under way. */
  wanted(id: string, at: number): boolean {
    return !this.pending.has(id) && this.stands(id, at)
  }

  /**
   * A notice says the chat was stored. It may be older than the delete of it, so it decides
   * nothing by itself: a write that finds the record does (`found`).
   */
  restored(id: string): void {
    if (this.removed.has(id)) this.back.add(id)
  }

  /** A write found the chat's record: after such a notice it was stored again, and may be written. */
  found(id: string): void {
    if (this.back.delete(id)) this.removed.delete(id)
  }

  /** Resolves when no delete asked from here holds the chat up any more. */
  async over(id: string): Promise<void> {
    while (this.pending.has(id)) await this.pending.get(id)
  }

  /**
   * A write asked at `at` was overtaken. Its chat deleted: that is the end of it. All the chats
   * dropped: kept, for a replacement that does not happen. Neither any more (given back, or a delete
   * that began under it): held, and tried again.
   */
  skipped(save: HeldSave, at: number): void {
    const id = save.view.id
    if ((this.removed.get(id) ?? 0) > at) return
    if (this.cleared > at) {
      this.late.set(id, { save, at })
      return
    }
    if (!this.held.has(id)) this.hold(save)
    this.retry(id)
  }

  /** `listener` is asked to try a held chat that nothing has tried. Returns the unsubscribe. */
  onRetry(listener: (id: string) => void): () => void {
    this.retries.add(listener)
    return () => {
      this.retries.delete(listener)
    }
  }

  hold(save: HeldSave): void {
    this.held.set(save.view.id, save)
    this.changed()
  }

  /** Nothing of this chat is waiting: it was saved, or it is gone. */
  drop(id: string): void {
    if (this.held.delete(id)) this.changed()
  }

  /**
   * A delete asked from here, until it is over. Call what is returned with how it ended: a failed
   * delete takes nothing. A delete that does not end holds the chat's writes up only for `ms`.
   */
  deleting(id: string, ms: number): (deleted: boolean) => void {
    let end!: () => void
    const over = new Promise<void>((resolve) => (end = resolve))
    this.pending.set(id, over)
    const release = () => {
      if (this.pending.get(id) === over) this.pending.delete(id)
      end()
    }
    const limit = setTimeout(release, ms)
    return (deleted) => {
      clearTimeout(limit)
      if (deleted) this.remember(id)
      release()
    }
  }

  /**
   * Every held chat goes, and what was asked before is not written: the store's chats are deleted
   * or replaced from this window. Returns what takes that back, for a replacement that did not
   * happen: what was held is held again, and what was overtaken is written after all.
   */
  forget(): () => void {
    const before = this.cleared
    const dropped = [...this.held.values()]
    const late = new Map<string, { save: HeldSave; at: number }>()
    this.late = late
    const at = this.now()
    this.cleared = at
    if (dropped.length > 0) {
      this.held.clear()
      this.changed()
    }
    return () => {
      // Dropped again since: nothing of an earlier time comes back over that.
      if (this.cleared !== at) return
      this.cleared = before
      // Not what was deleted by itself meanwhile.
      const stays = (id: string) => (this.removed.get(id) ?? 0) <= at
      const untried = [...late.values()].filter(
        (write) => stays(write.save.view.id) && this.stands(write.save.view.id, write.at),
      )
      // Of one chat the overtaken write is the later; one that failed again meanwhile is later still.
      const back = new Map(dropped.map((save) => [save.view.id, save]))
      for (const { save } of untried) back.set(save.view.id, save)
      let changed = false
      for (const [id, save] of back) {
        if (!stays(id) || this.held.has(id)) continue
        this.held.set(id, save)
        changed = true
      }
      late.clear()
      if (changed) this.changed()
      for (const { save } of untried) this.retry(save.view.id)
    }
  }

  private remember(id: string): void {
    this.removed.set(id, this.now())
    this.back.delete(id)
  }

  private retry(id: string): void {
    for (const listener of [...this.retries]) listener(id)
  }

  /** One write of a chat at a time, whichever view of the store asks for it. */
  turn<T>(id: string, task: () => Promise<T>): Promise<T> {
    const next = (this.turns.get(id) ?? Promise.resolve()).then(task)
    const over = next.then(
      () => {},
      () => {},
    )
    this.turns.set(id, over)
    void over.then(() => {
      if (this.turns.get(id) === over) this.turns.delete(id)
    })
    return next
  }

  /** A write of `view`, asked at `at`, begins: those the store has not answered learn of it. */
  begin(view: ChatRecord, at: number): Writing {
    const id = view.id
    const under = this.writing.get(id) ?? new Set<Writing>()
    for (const older of under) older.newer = { view, at }
    const mine: Writing = {
      end: () => {
        under.delete(mine)
        if (under.size === 0 && this.writing.get(id) === under) this.writing.delete(id)
      },
    }
    under.add(mine)
    this.writing.set(id, under)
    return mine
  }

  /** A write of this chat is under way, or waits for its turn. */
  hasTurn(id: string): boolean {
    return this.turns.has(id)
  }

  /** Resolves when the writes under way (of one chat, or of all) are over, or after `ms`. */
  waited(id: string | undefined, ms: number): Promise<void> {
    const turns = id === undefined ? [...this.turns.values()] : [this.turns.get(id)]
    if (!turns.some(Boolean)) return Promise.resolve()
    return within(Promise.all(turns), ms)
  }

  private changed(): void {
    this.shown =
      this.held.size === 0
        ? NONE
        : [...this.held.values()].map(({ view, error }) => ({
            chatId: view.id,
            title: view.title,
            messages: view.messages,
            error,
          }))
    // While something is held, another tab's delete of it is heard - whatever is on screen.
    if (this.held.size > 0) this.unfollow ??= this.follow()
    else {
      this.unfollow?.()
      this.unfollow = undefined
    }
    for (const listener of [...this.listeners]) listener()
  }

  /** A person's delete wins: of one chat, or of all the chats the other tab had. */
  private follow(): () => void {
    return followOtherTabs(
      loadAgentCore,
      this.dbName,
      (change) => {
        if (change.kind !== 'chats') return false
        const gone =
          change.op === 'clear'
            ? this.ids().filter((id) => this.held.get(id)!.saved)
            : change.op === 'delete' && change.key !== undefined
              ? [change.key]
              : []
        for (const id of gone) {
          if (!this.held.has(id)) continue
          this.remember(id)
          this.drop(id)
        }
        return false
      },
      () => {},
    )
  }
}

/**
 * Resolves when `promise` settles, or after `ms` - whichever is first. Never rejects.
 *
 * @internal
 */
export const within = (promise: Promise<unknown>, ms: number): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    const over = () => {
      clearTimeout(timer)
      resolve()
    }
    promise.then(over, over)
  })

const registry = new WeakMap<ChatRecordStore, UnsavedChats>()

/** @internal */
export const unsavedChatsOf = (store: ChatRecordStore): UnsavedChats => {
  let kept = registry.get(store)
  if (!kept) registry.set(store, (kept = new UnsavedChats(store.dbName)))
  return kept
}

/**
 * Call when this window itself deletes or replaces the chats of `store` (a `clear`, a restore, a
 * wipe of the device's data), before it does: what could not be saved goes with them instead of
 * being written back. Returns what gives it back, for a replacement that did not happen.
 */
export const forgetUnsavedChats = (store: ChatRecordStore): (() => void) =>
  registry.get(store)?.forget() ?? (() => {})

/**
 * Hear what `store` could not save - at once, then at each change - whether or not a chat is shown:
 * for what has to follow the window, like asking before it is closed. Returns the unsubscribe.
 */
export const watchUnsavedChats = (
  store: ChatRecordStore,
  listener: (unsaved: UnsavedChat[]) => void,
): (() => void) => {
  const kept = unsavedChatsOf(store)
  const off = kept.subscribe(() => listener(kept.list()))
  listener(kept.list())
  return off
}
