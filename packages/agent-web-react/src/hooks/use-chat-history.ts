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
import { unsavedChatsOf, within, type HeldSave, type UnsavedChat } from '../unsaved-chats.js'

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

/** A held chat that the store no longer has. */
const GONE = Symbol('gone')

/**
 * Save a chat only if the store still has it: a chat that was saved once and is gone was deleted,
 * and is not brought back. `ChatHistoryStore` reads and writes in one transaction; a store of
 * another kind is asked right before the write.
 */
const saveExisting = async (
  store: ChatRecordStore,
  view: ChatRecord,
  base: ChatBase | undefined,
  texts: AttachmentTexts | undefined,
): Promise<Awaited<ReturnType<typeof saveChat>> | typeof GONE> => {
  if (store instanceof ChatHistoryStore && store.save === ChatHistoryStore.prototype.save) {
    let gone = false
    let merged = false
    try {
      const record = await store.putMerged(view.id, (stored) => {
        if (!stored) {
          gone = true
          throw new Error('the chat is gone')
        }
        const out = mergeChatRecord(view, stored, base, texts)
        merged = out.merged
        return out.record
      })
      return { record, merged }
    } catch (error) {
      if (gone) return GONE
      throw error
    }
  }
  if ((await store.get(view.id)) === undefined) return GONE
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

  /**
   * What a write asked at `at` came to nothing for: its chat was deleted meanwhile (then taken
   * back - a person's delete wins), or all were dropped.
   */
  const overtaken = useCallback(
    async (id: string, at: number): Promise<boolean> => {
      if (kept.removedSince(id, at)) {
        await store.delete(id).catch(() => {})
        return true
      }
      return !kept.stands(id, at)
    },
    [kept, store],
  )

  useEffect(() => {
    const timers = timersRef.current
    return () => {
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
    }
  }, [store, enabled])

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

  /**
   * Show a record read or written here (the very objects: showing them is no change). `mark`: what
   * the store handed out with it, given back with the next save (`ChatBase.mark`).
   */
  const show = useCallback((record: ChatRecord, mark: ChatMark | undefined) => {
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
      // Deleted, or dropped with all the others, since this was asked for.
      if (!kept.stands(id, at)) return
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
      let out: Awaited<ReturnType<typeof saveExisting>>
      try {
        out = await (again && existed ? saveExisting : saveChat)(
          store,
          view,
          base,
          textsRef.current,
        )
      } catch (error) {
        if (kept.stands(id, at)) failed({ view, base, saved: existed, error }, again)
        return
      }
      if (await overtaken(id, at)) return
      // Deleted in another tab: the chat stays on screen, and its next change saves it again.
      if (out === GONE) return kept.drop(id)
      const { record, merged, mark } = out
      baseRef.current = {
        id,
        store,
        known: new Set(merged ? record.messages : messages),
        updatedAt: record.updatedAt,
        mark,
      }
      saved(id, again)
      await refresh()
      // What was saved holds the other tab's turn too: show that.
      if (merged && agentRef.current.sessionId === id) show(record, mark)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store, kept, show, failed, saved, overtaken],
  )

  /** Save the open chat, in its turn. `at`: when this was asked for. */
  const saveOpen = useCallback(
    (id: string, at: number = kept.now()) => kept.turn(id, () => writeOpen(id, at, false)),
    [kept, writeOpen],
  )

  /** Try a held save once more (in the chat's turn). The open chat is saved as it shows now. */
  const retryHeld = async (id: string, at: number): Promise<void> => {
    const held = kept.get(id)
    if (!held || !enabledRef.current || !kept.stands(id, at)) return
    const current = agentRef.current
    if (current.sessionId === id) {
      // A run goes on here: its end saves. A record being loaded: the render that shows it does.
      if (current.isRunning || loadingRef.current) return
      if (current.messages.length > 0 && !unchangedSince(current.messages, baseOf(id))) {
        return writeOpen(id, at, true)
      }
    }
    let out: Awaited<ReturnType<typeof saveExisting>>
    try {
      const write = held.saved ? saveExisting : saveChat
      out = await write(store, held.view, held.base, textsRef.current)
    } catch (error) {
      if (kept.stands(id, at)) failed({ ...held, error }, true)
      return
    }
    if (await overtaken(id, at)) return
    if (out === GONE) return kept.drop(id)
    saved(id, true)
    await refresh()
    const now = agentRef.current
    if (now.sessionId === id && !now.isRunning) show(out.record, out.mark)
  }
  const retryHeldRef = useRef(retryHeld)
  retryHeldRef.current = retryHeld
  retryRef.current = (id) => {
    const at = kept.now()
    return serially(() => kept.turn(id, () => retryHeld(id, at)))
  }

  const retrySave = useCallback(async () => {
    const of = keptRef.current
    // A write that never ends is not waited for: the answer is that it is not saved.
    for (const id of of.ids()) await within(retryRef.current(id), WAIT_MS)
    return of.ids().length === 0
  }, [])

  /** Open a chat whose save failed as this window has it (the stored one is older). */
  const showHeld = useCallback(({ view, base, saved }: HeldSave) => {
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
        if (unsavedHere(agentRef.current.messages, id)) return saveOpen(id)
        const record = await store.get(id).catch(() => undefined)
        // While it was read, a turn of this tab's may have settled here: saved, not replaced.
        if (!record || !settled()) return
        if (unsavedHere(agentRef.current.messages, id)) return saveOpen(id)
        show(record, record.mark)
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store, serially, saveOpen, show],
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
      // From here on, what was asked for before is not written, and what lands late is taken back.
      const undo = kept.removing(id)
      try {
        await store.delete(id)
      } catch (error) {
        undo()
        setNotDeleted({ chatId: id, title, error })
        tell(onDeleteErrorRef.current, error, id)
        await refresh()
        return
      }
      // Again: what was asked while the delete was under way is taken back too.
      kept.removing(id)
      stopRetry(id)
      kept.drop(id)
      setNotDeleted((last) => (last?.chatId === id ? undefined : last))
      if (id === agentRef.current.sessionId) newChat()
      await refresh()
    },
    [store, kept, stopRetry, newChat, refresh],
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
    void serially(() => saveOpen(sessionId, at)).catch(() => {})
  }, [
    enabled,
    loading,
    isRunning,
    remote,
    messages,
    totalUsage,
    sessionId,
    serially,
    saveOpen,
    reread,
  ])

  return {
    chats,
    currentId: sessionId,
    loading,
    select,
    newChat,
    remove,
    // Also when switched off: what is held exists nowhere else.
    unsaved,
    retrySave: enabled ? retrySave : undefined,
    notDeleted: enabled ? notDeleted : undefined,
    dismissNotDeleted,
  }
}
