import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { loadAgentCore } from '@dudko.dev/agent-web-ui'
import {
  ChatHistoryStore,
  chatTitle,
  followOtherTabs,
  mergeChatRecord,
  newChatId,
  ownUnsaved,
  saveChat,
  unchangedSince,
  type AttachmentTexts,
  type ChatBase,
  type ChatMark,
  type ChatRecordStore,
  type ChatRecord,
  type ChatSummary,
} from '@dudko.dev/agent-web-ui'
import type { ChatMessage } from '@dudko.dev/agent-web-ui'
import type { UseAgentReturn } from './use-agent.js'
import {
  unsavedChatsOf,
  within,
  type HeldSave,
  type UnsavedChat,
  type UnsavedChats,
} from '../unsaved-chats.js'

export type { UnsavedChat }

// The merge of two tabs' saves is pure and lives in `@dudko.dev/agent-web-ui` (`chat-history`).
export { mergeChatRecord, saveChat, unchangedSince }
export type { ChatBase }

export interface UseChatHistoryOptions {
  /** Where chats are saved (default: a ChatHistoryStore on IndexedDB; or any `ChatRecordStore` of yours). */
  store?: ChatRecordStore
  /** Switch the hook off (keeps hook order stable in components). Default true. */
  enabled?: boolean
  /** Open the most recent chat on mount (default true). */
  resumeLatest?: boolean
  /**
   * The words a chat that starts with attachments only is titled with (`chatTitle`): pass your
   * `voiceMessage` label so that a chat begun by a voice message is named in your language until
   * its transcript is there.
   */
  labels?: AttachmentTexts
  /** A save of a chat failed: told for every attempt that fails (`unsaved` holds the chat). */
  onSaveError?: (error: unknown, chatId: string) => void
  /** A delete failed: the chat is still saved (`notDeleted`). */
  onDeleteError?: (error: unknown, chatId: string) => void
}

/** A chat that could not be deleted. */
export interface UndeletedChat {
  chatId: string
  title: string
  error: unknown
}

export interface UseChatHistoryReturn {
  chats: ChatSummary[]
  /** The open conversation (the agent's memory session). */
  currentId: string
  loading: boolean
  /**
   * Open a saved conversation. Resolves `true` when it was opened, `false` when no chat of that id
   * is saved here (nothing is opened or created). A history of your own may resolve nothing.
   */
  select: (id: string) => Promise<boolean | void>
  /** Start an empty conversation. */
  newChat: () => void
  /**
   * How many times `newChat` was asked for - by the person, not the fresh chat that holds the place
   * while the latest one is read. `<AgentChat>` takes back a send made meanwhile when it grows.
   */
  moves?: number
  /** Delete a conversation (and start a new one if it was open). */
  remove: (id: string) => Promise<void>
  /**
   * The chats whose last save failed, none when all is saved (a history of your own may leave
   * this and the next three out). Held with the STORE object until a save of each succeeds, so it
   * is there when the chat screen is opened again with the same store, and in every view of it:
   * the hook tries again on the next change of the chat, once by itself a few seconds after a
   * failure, once when it is mounted, and after any other chat was saved. Opening such a chat
   * shows what this window has, not the older saved copy. A chat deleted (here or in another
   * tab) is dropped, not written back. Nothing outlives the window.
   */
  unsaved?: UnsavedChat[]
  /** Try every unsaved chat's save again, now. Resolves `false` while any is still unsaved. */
  retrySave?: () => Promise<boolean | void>
  /** The last chat that could not be deleted (it is still in `chats`). */
  notDeleted?: UndeletedChat
  dismissNotDeleted?: () => void
}

/** How long after a failed save the hook tries it once more by itself. */
const RETRY_AFTER_MS = 5000
/** How long a delete, an open or a "try again" waits for a write that does not end. */
const WAIT_MS = 4000

const NONE: UnsavedChat[] = []
const none = () => NONE

/** A chat saved before that the store no longer has. */
const GONE = Symbol('gone')
/** A write that was overtaken: its chat deleted, or dropped with all the others. */
const SKIPPED = Symbol('skipped')
/** What the line says of an overtaken write that is held: no store failed it. */
const overtaken = () => new DOMException('the chat was not written', 'AbortError')

type Written = Awaited<ReturnType<typeof saveChat>>

/**
 * One write of a chat, asked at `at`; nothing here deletes. A record that was saved before and is
 * not there any more was deleted by someone, and an `existing` one is not brought back.
 *
 * `ChatHistoryStore` is asked inside the write's own transaction. IndexedDB runs readwrite
 * transactions on one store in the order they were made: a write made before a delete cannot land
 * after it, and one made later sees that it was deleted. A store of another kind is asked right
 * before the write; one under way when the chat is deleted may land all the same, and the chat is
 * listed again.
 */
const writeChat = async (
  store: ChatRecordStore,
  kept: UnsavedChats,
  view: ChatRecord,
  base: ChatBase | undefined,
  texts: AttachmentTexts | undefined,
  at: number,
  existing: boolean,
): Promise<Written | typeof GONE | typeof SKIPPED> => {
  if (store instanceof ChatHistoryStore && store.save === ChatHistoryStore.prototype.save) {
    let not: typeof GONE | typeof SKIPPED | undefined
    let merged = false
    try {
      const record = await store.putMerged(view.id, (stored) => {
        if (stored) kept.found(view.id)
        not = !kept.stands(view.id, at) ? SKIPPED : existing && !stored ? GONE : undefined
        if (not) throw new Error('not written')
        const out = mergeChatRecord(view, stored, base, texts)
        merged = out.merged
        return out.record
      })
      return { record, merged }
    } catch (error) {
      if (not) return not
      throw error
    }
  }
  // A delete under way is waited for: how it ends decides whether this is written.
  await kept.over(view.id)
  if (existing) {
    if ((await store.get(view.id)) === undefined) return GONE
    kept.found(view.id)
  }
  if (!kept.wanted(view.id, at)) return SKIPPED
  return saveChat(store, view, base, texts)
}

const sameMessages = (a: ChatMessage[], b: ChatMessage[]): boolean =>
  a.length === b.length && a.every((m, i) => m === b[i])

/** A host's callback: what it throws is not the hook's. */
const tell = (
  callback: ((error: unknown, chatId: string) => void) | undefined,
  error: unknown,
  chatId: string,
): void => {
  try {
    callback?.(error, chatId)
  } catch (err) {
    console.warn('[agent-web-react] a chat history callback threw:', err)
  }
}

/**
 * Persist an agent's conversations — the transcript with its tool calls, usage
 * and image attachments — and switch between them. Each chat id is also the
 * agent's memory session, so with a persistent `memory` (IndexedDBStore) a
 * reopened chat continues with the model's context intact.
 *
 * Several tabs: the list follows what other tabs of the site save (the store's `chats`
 * notices), the open chat is read again when another tab saved it and nothing runs here, and a
 * run followed from another tab (`agent.remote`) is never saved from here - its own tab saves it.
 * A turn of this tab's is saved even when such a run reached it before the save began (a tab the
 * browser froze, waking), and keeps its place among the other tab's turns (`mergeChatRecord`); a
 * read of the chat again (another tab's save notice, a followed run's end) never replaces such a
 * turn - it is saved first, merged, and the merged record shown.
 */
export const useChatHistory = (
  agent: UseAgentReturn,
  options: UseChatHistoryOptions = {},
): UseChatHistoryReturn => {
  const enabled = options.enabled !== false
  // The title words, read at each save (a new language is used from the next save on).
  const textsRef = useRef(options.labels)
  textsRef.current = options.labels
  const store = useMemo<ChatRecordStore>(
    () => options.store ?? new ChatHistoryStore(),
    [options.store],
  )
  const [chats, setChats] = useState<ChatSummary[]>([])
  const [loading, setLoading] = useState(enabled)
  const createdRef = useRef(new Map<string, number>())
  const agentRef = useRef(agent)
  agentRef.current = agent
  // The transcript as this tab last read or wrote it: showing it again is not a change to save,
  // and a record saved after it (`updatedAt`) is another tab's.
  const baseRef = useRef<(ChatBase & { id: string; store?: ChatRecordStore }) | undefined>(
    undefined,
  )
  // A record was handed to the agent (`loadChat`) and no render shows it yet: the messages this
  // tab shows until then are what it showed BEFORE - not a change to save, nor unsaved (saved over
  // the record being loaded, they would drop what it holds). The array of then; any new one (a
  // render of the agent's state after the load) ends it.
  const loadingRef = useRef<ChatMessage[] | undefined>(undefined)
  if (loadingRef.current && agent.messages !== loadingRef.current) loadingRef.current = undefined
  // Another tab saved the open chat while something ran here: read it once that is over.
  const staleRef = useRef<string | undefined>(undefined)
  // Reads and saves of the open chat, one at a time and in order: each looks at the view and the
  // base when its turn comes, never at what they were when it was asked for.
  const queueRef = useRef<Promise<unknown>>(Promise.resolve())
  const serially = useCallback(<T>(task: () => Promise<T>): Promise<T> => {
    const next = queueRef.current.then(task)
    queueRef.current = next.catch(() => {})
    return next
  }, [])
  const baseOf = (id: string) => (baseRef.current?.id === id ? baseRef.current : undefined)
  // What the screen showed when it was last handed to a write, and to which store.
  const handedRef = useRef<{ messages: ChatMessage[]; store: ChatRecordStore }>(undefined)
  // How many times the screen was given a record here (`show`, `showHeld`).
  const shownRef = useRef(0)
  /**
   * `view` was written after the screen was given its chat anew: what the write took is not new to
   * the next save, and that one merges onto it rather than replacing it.
   */
  const took = (view: ChatRecord) => {
    if (agentRef.current.sessionId !== view.id) return
    const base = baseOf(view.id)
    baseRef.current = {
      id: view.id,
      store,
      mark: base?.mark,
      known: new Set([...(base?.known ?? []), ...view.messages]),
      updatedAt: Math.min(base?.updatedAt ?? view.updatedAt, view.updatedAt - 1),
    }
  }

  /** This tab's view of `id` holds messages of its own that are in no saved record yet. */
  const unsavedHere = (messages: ChatMessage[], id: string): boolean =>
    !loadingRef.current && ownUnsaved(messages, baseOf(id))

  // ── Saves that failed ──
  // Held with the store (`unsaved-chats.ts`), so that a screen left and opened again has them.
  // Everything a callback reads of them is in there or in refs: a failure changes no callback the
  // save effect depends on (that would be a save after every failed save).
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled
  const onSaveErrorRef = useRef(options.onSaveError)
  onSaveErrorRef.current = options.onSaveError
  const onDeleteErrorRef = useRef(options.onDeleteError)
  onDeleteErrorRef.current = options.onDeleteError
  const kept = useMemo(() => unsavedChatsOf(store), [store])
  const keptRef = useRef(kept)
  keptRef.current = kept
  const unsaved = useSyncExternalStore(kept.subscribe, kept.list, none)
  const timersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const retryRef = useRef<(id: string) => Promise<void>>(async () => {})
  // After the unmount no timer is left and none is made: nothing is written by this view again.
  const aliveRef = useRef(true)
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])
  const [notDeleted, setNotDeleted] = useState<UndeletedChat>()

  const stopRetry = useCallback((id: string) => {
    clearTimeout(timersRef.current.get(id))
    timersRef.current.delete(id)
  }, [])

  const failed = useCallback(
    (held: HeldSave, retried: boolean) => {
      const id = held.view.id
      kept.hold(held)
      tell(onSaveErrorRef.current, held.error, id)
      // Once by itself, after a while: a passing failure heals without the person. Never after
      // that try - the next change of the chat tries again.
      if (retried || !aliveRef.current) return
      stopRetry(id)
      timersRef.current.set(
        id,
        setTimeout(() => {
          timersRef.current.delete(id)
          void retryRef.current(id).catch(() => {})
        }, RETRY_AFTER_MS),
      )
    },
    [kept, stopRetry],
  )

  const saved = useCallback(
    (id: string, retried: boolean) => {
      stopRetry(id)
      kept.drop(id)
      // The store takes writes: the other chats held back are tried now, once each.
      if (retried) return
      for (const other of kept.ids()) void retryRef.current(other).catch(() => {})
    },
    [kept, stopRetry],
  )

  useEffect(() => {
    const timers = timersRef.current
    return () => {
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
    }
  }, [store, enabled])

  // A write that was overtaken and counts again is tried at once.
  useEffect(() => kept.onRetry((id) => void retryRef.current(id).catch(() => {})), [kept])

  const storeRef = useRef(store)
  storeRef.current = store

  const refresh = useCallback(async () => {
    try {
      setChats(await store.list())
    } catch {
      /* storage unavailable: history simply stays empty */
    }
  }, [store])

  const newChat = useCallback(() => {
    agentRef.current.loadChat({ sessionId: newChatId(), messages: [] })
  }, [])
  // The host's and the person's own `newChat`, counted; the hook's own is not.
  const [moves, setMoves] = useState(0)
  const askedNewChat = useCallback(() => {
    setMoves((n) => n + 1)
    newChat()
  }, [newChat])

  /**
   * Show a record read or written here (the very objects: showing them is no change). `mark`: what
   * the store handed out with it, given back with the next save (`ChatBase.mark`).
   */
  const show = useCallback((record: ChatRecord, mark: ChatMark | undefined) => {
    shownRef.current += 1
    createdRef.current.set(record.id, record.createdAt)
    baseRef.current = {
      id: record.id,
      store: storeRef.current,
      known: new Set(record.messages),
      updatedAt: record.updatedAt,
      mark,
    }
    loadingRef.current ??= agentRef.current.messages
    agentRef.current.loadChat({
      sessionId: record.id,
      messages: record.messages,
      totalUsage: record.totalUsage,
    })
  }, [])

  /**
   * Write the open chat as this tab shows it NOW. In the chat's turn (`kept.turn`); `at`: when
   * the write was asked for.
   */
  const writeOpen = useCallback(
    async (id: string, at: number, retried: boolean) => {
      const current = agentRef.current
      // A run going on here (this tab's or a followed one): its end comes back to this.
      if (current.sessionId !== id || current.isRunning) return
      const { messages, totalUsage, remote } = current
      if (messages.length === 0) return
      const base = baseOf(id)
      // The same transcript (the very objects read or written): nothing new. A record being
      // loaded: what shows now is what it replaces (the render that shows it comes back here).
      if (loadingRef.current || unchangedSince(messages, base)) return
      // A run of another tab's is saved by that tab: what this one shows of it is a copy. A turn
      // of this tab's own that is not saved yet is saved all the same: this tab ran it and heard
      // that tab's run before its save began (a tab the browser froze, waking to what was posted).
      if (remote && !ownUnsaved(messages, base)) return
      // These very messages went to the store this hook had before: its failure stays with that
      // one. The next change is saved here.
      if (handedRef.current?.messages === messages && handedRef.current.store !== store) return
      handedRef.current = { messages, store }
      const waiting = kept.get(id)
      // A write that only repeats what is held is a try of the hook's, not a change of the
      // person's: it brings back no chat that was deleted meanwhile.
      const again = retried || (!!waiting && sameMessages(waiting.view.messages, messages))
      const existed = waiting ? waiting.saved : !!base && baseRef.current?.store === store
      const now = Date.now()
      const createdAt = createdRef.current.get(id) ?? now
      createdRef.current.set(id, createdAt)
      const view: ChatRecord = {
        id,
        title: chatTitle(messages, textsRef.current),
        createdAt,
        updatedAt: now,
        messages,
        totalUsage,
      }
      // Another tab may have saved this chat since (it ran a turn while this one waited).
      const shown = shownRef.current
      let out: Awaited<ReturnType<typeof writeChat>>
      try {
        out = await writeChat(store, kept, view, base, textsRef.current, at, again && existed)
      } catch (error) {
        if (kept.stands(id, at)) failed({ view, base, saved: existed, error }, again)
        else kept.skipped({ view, base, saved: existed, error }, at)
        return
      }
      if (out === SKIPPED) {
        return kept.skipped({ view, base, saved: existed, error: overtaken() }, at)
      }
      // Deleted in another tab: the chat stays on screen, and its next change saves it again.
      if (out === GONE) return kept.drop(id)
      const { record, merged, mark } = out
      // A write may outlive the queue's limit: the screen may have been given a record since (this
      // chat anew, or another), or shows a new chat that has its own base by now.
      const moved = shownRef.current !== shown
      const open = agentRef.current.sessionId
      if (moved) took(view)
      else if (open === id || baseRef.current?.id !== open) {
        baseRef.current = {
          id,
          store,
          known: new Set(merged ? record.messages : messages),
          updatedAt: record.updatedAt,
          mark,
        }
      }
      saved(id, again)
      await refresh()
      // What was saved holds the other tab's turn too: show that.
      if (merged && !moved && agentRef.current.sessionId === id) show(record, mark)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store, kept, show, failed, saved],
  )

  /** Save the open chat, in its turn. `at`: when this was asked for. */
  const saveOpen = useCallback(
    (id: string, at: number = kept.now()) => kept.turn(id, () => writeOpen(id, at, false)),
    [kept, writeOpen],
  )

  /**
   * The open chat saved, as a step of the queue. A write that does not end holds the queue no
   * longer than the limit, once it has what the screen shows; what no write has taken is only on
   * the screen, and the queue stays until it is.
   */
  const saveStep = useCallback(
    async (id: string, at?: number) => {
      const saving = saveOpen(id, at)
      await within(saving, WAIT_MS)
      const screen = agentRef.current
      if (screen.sessionId !== id || handedRef.current?.messages === screen.messages) return
      if (unsavedHere(screen.messages, id)) await saving
    },
    [saveOpen],
  )

  /** Try a held save once more (in the chat's turn). The open chat is saved as it shows now. */
  const retryHeld = async (id: string, at: number): Promise<void> => {
    const held = kept.get(id)
    if (!held || !enabledRef.current) return
    const current = agentRef.current
    if (current.sessionId === id) {
      // A record being loaded: the render that shows it saves.
      if (loadingRef.current) return
      // Another tab's run followed here, with nothing of this tab's beside it, is not this tab's
      // to save: the held copy is written, as for a chat that is not open.
      if (!current.remote || ownUnsaved(current.messages, baseOf(id))) {
        // A run goes on here: its end saves.
        if (current.isRunning) return
        if (current.messages.length > 0 && !unchangedSince(current.messages, baseOf(id))) {
          return writeOpen(id, at, true)
        }
      }
    }
    let out: Awaited<ReturnType<typeof writeChat>>
    try {
      out = await writeChat(store, kept, held.view, held.base, textsRef.current, at, held.saved)
    } catch (error) {
      if (kept.stands(id, at)) failed({ ...held, error }, true)
      else kept.skipped({ ...held, error }, at)
      return
    }
    if (out === SKIPPED) return kept.skipped(held, at)
    if (out === GONE) return kept.drop(id)
    saved(id, true)
    await refresh()
    const now = agentRef.current
    if (now.sessionId !== id || now.isRunning) return
    // Show what was written, unless the screen has gone on from it.
    if (now.messages.every((m) => held.view.messages.includes(m))) show(out.record, out.mark)
    else took(held.view)
  }
  const retryHeldRef = useRef(retryHeld)
  retryHeldRef.current = retryHeld
  retryRef.current = (id) => {
    const at = kept.now()
    return serially(() =>
      within(
        kept.turn(id, () => retryHeld(id, at)),
        WAIT_MS,
      ),
    )
  }

  const retrySave = useCallback(async () => {
    const of = keptRef.current
    // A write that never ends is not waited for: the answer is that it is not saved.
    for (const id of of.ids()) await within(retryRef.current(id), WAIT_MS)
    return of.ids().length === 0
  }, [])

  /** Open a chat whose save failed as this window has it (the stored one is older). */
  const showHeld = useCallback(({ view, base, saved }: HeldSave) => {
    shownRef.current += 1
    createdRef.current.set(view.id, view.createdAt)
    baseRef.current = base
      ? { ...base, id: view.id, store: saved ? storeRef.current : undefined }
      : undefined
    loadingRef.current ??= agentRef.current.messages
    agentRef.current.loadChat({
      sessionId: view.id,
      messages: view.messages,
      totalUsage: view.totalUsage,
    })
  }, [])

  /**
   * Read the open chat again (another tab saved it). Never over this tab's own unsaved messages:
   * those are saved first - merged onto that tab's record, which is then shown.
   */
  const reread = useCallback(
    (id: string) =>
      serially(async () => {
        const settled = () => {
          const current = agentRef.current
          if (current.sessionId !== id) return false
          // A followed run: read once it is over. A run of this tab's: its save merges.
          if (current.isRunning) {
            if (current.remote?.running) staleRef.current = id
            return false
          }
          return true
        }
        if (!settled()) return
        if (unsavedHere(agentRef.current.messages, id)) return saveStep(id)
        const record = await store.get(id).catch(() => undefined)
        // While it was read, a turn of this tab's may have settled here: saved, not replaced.
        if (!record || !settled()) return
        if (unsavedHere(agentRef.current.messages, id)) return saveStep(id)
        show(record, record.mark)
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store, serially, saveStep, show],
  )

  const select = useCallback(
    (id: string) =>
      serially(async () => {
        if (kept.get(id)) {
          // Open already: what shows is what there is to save.
          if (agentRef.current.sessionId === id) return true
          const at = kept.now()
          await within(
            kept.turn(id, () => retryHeldRef.current(id, at)),
            WAIT_MS,
          )
          const held = kept.get(id)
          if (held) {
            showHeld(held)
            return true
          }
        }
        // A write of this chat under way (from a view that was left) ends first.
        await kept.waited(id, WAIT_MS)
        const record = await store.get(id).catch(() => undefined)
        if (record) show(record, record.mark)
        return Boolean(record)
      }),
    [store, kept, serially, show, showHeld],
  )

  const chatsRef = useRef(chats)
  chatsRef.current = chats

  const remove = useCallback(
    async (id: string) => {
      const title =
        chatsRef.current.find((c) => c.id === id)?.title ?? kept.get(id)?.view.title ?? ''
      // A write of this chat under way ends first; one that never ends is not waited for.
      await kept.waited(id, WAIT_MS)
      // While it is under way no write of this chat starts; once deleted, none asked before is made.
      const done = kept.deleting(id, WAIT_MS)
      try {
        await store.delete(id)
      } catch (error) {
        done(false)
        setNotDeleted({ chatId: id, title, error })
        tell(onDeleteErrorRef.current, error, id)
        // What was not written while it was under way is written now.
        if (id === agentRef.current.sessionId) {
          void serially(() => saveStep(id)).catch(() => {})
        } else if (kept.get(id)) void retryRef.current(id).catch(() => {})
        await refresh()
        return
      }
      done(true)
      stopRetry(id)
      kept.drop(id)
      setNotDeleted((last) => (last?.chatId === id ? undefined : last))
      if (id === agentRef.current.sessionId) newChat()
      await refresh()
    },
    [store, kept, stopRetry, newChat, refresh, serially, saveStep],
  )
  const dismissNotDeleted = useCallback(() => setNotDeleted(undefined), [])

  // On mount: open the latest chat, or start a fresh one.
  useEffect(() => {
    if (!enabled) return
    let active = true
    const begun = () => agentRef.current.isRunning || agentRef.current.messages.length > 0
    // A fresh chat at once, before the list is read: a message sent meanwhile (the composer takes
    // a send as soon as it shows) begins a chat of its own id - never the agent's default
    // session, which an earlier such chat may hold (a save would merge the two).
    if (!begun()) newChat()
    void (async () => {
      // A save under way from a view that was left ends first.
      await kept.waited(undefined, WAIT_MS)
      const list = await store.list().catch(() => [] as ChatSummary[])
      if (!active) return
      setChats(list)
      // A message sent while the list was read: that conversation is the open chat now. Opening
      // the latest one over it would stop its run and wipe what it shows (`loadChat`).
      if (!begun() && options.resumeLatest !== false) {
        // What only this window has counts as much as what is saved.
        const newest = kept.newest()
        const id =
          newest && !(list[0] && list[0].updatedAt > newest.view.updatedAt)
            ? newest.view.id
            : list[0]?.id
        if (id !== undefined) {
          await serially(async () => {
            const held = kept.get(id)
            if (held) return begun() ? undefined : showHeld(held)
            const record = await store.get(id).catch(() => undefined)
            // Read while a message was sent: kept, not replaced.
            if (record && !begun()) show(record, record.mark)
          })
        }
      }
      if (!active) return
      setLoading(false)
      // What could not be saved before is tried once more: the person may have made room. The
      // open chat is left to the save of what shows.
      for (const id of kept.ids()) {
        if (id !== agentRef.current.sessionId) void retryRef.current(id).catch(() => {})
      }
    })()
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, store])

  // Another tab saved, deleted or cleared chats: the list follows. The open chat is read again
  // when it was saved there - not while something runs here (then once it is over).
  useEffect(() => {
    if (!enabled) return
    // A burst of notices (a tab saving on every settled turn) is one read, ~100 ms after the last.
    let openSaved: string | undefined
    return followOtherTabs(
      loadAgentCore,
      store.dbName,
      (change) => {
        if (change.kind !== 'chats') return false
        if (change.op === 'put' && change.key !== undefined) keptRef.current.restored(change.key)
        if (change.op === 'put' && change.key === agentRef.current.sessionId) openSaved = change.key
        return true
      },
      () => {
        void refresh()
        const key = openSaved
        openSaved = undefined
        const current = agentRef.current
        if (key === undefined || key !== current.sessionId) return
        // Following that tab's run: read its saved transcript once the run is over here too. A
        // run of THIS tab's will save what it shows (the other tab's turn included) - no reload.
        if (current.remote?.running) staleRef.current = key
        else if (!current.isRunning) void reread(key)
      },
    )
  }, [enabled, store, refresh, reread])

  // Save the open chat whenever its transcript settles (not on every streamed token).
  const { messages, totalUsage, sessionId, isRunning, remote } = agent
  useEffect(() => {
    if (!enabled || loading || isRunning) return
    // Another tab saved it while a run went on here: read it - this tab's own unsaved turn, if
    // any, saved first (`reread`).
    if (staleRef.current === sessionId) {
      staleRef.current = undefined
      void reread(sessionId).catch(() => {})
      return
    }
    if (messages.length === 0) return
    const at = keptRef.current.now()
    void serially(() => saveStep(sessionId, at)).catch(() => {})
  }, [
    enabled,
    loading,
    isRunning,
    remote,
    messages,
    totalUsage,
    sessionId,
    serially,
    saveStep,
    reread,
  ])

  return {
    chats,
    currentId: sessionId,
    loading,
    select,
    newChat: askedNewChat,
    moves,
    remove,
    // Also when switched off: what is held exists nowhere else.
    unsaved,
    retrySave: enabled ? retrySave : undefined,
    notDeleted: enabled ? notDeleted : undefined,
    dismissNotDeleted,
  }
}
