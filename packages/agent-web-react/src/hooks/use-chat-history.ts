import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { loadAgentCore } from '@dudko.dev/agent-web-ui'
import {
  CHAT_DRAFT_NOTICE,
  ChatHistoryStore,
  ChatSaver,
  byRecency,
  chatTitle,
  followOtherTabs,
  mergeChatRecord,
  newChatId,
  saveChat,
  saveUnsavedChats,
  summaryOf,
  unchangedSince,
  type AttachmentTexts,
  type ChatBase,
  type ChatRecordStore,
  type ChatRecord,
  type ChatSummary,
  searchChats,
  type ChatSearchProvider,
} from '@dudko.dev/agent-web-ui'
import type { ChatActivity, UseAgentReturn } from './use-agent.js'
import { unsavedChatsOf, within, type UnsavedChat } from '../unsaved-chats.js'

export type { UnsavedChat }

// The merge of two tabs' saves and the writing of chats live in `@dudko.dev/agent-web-ui`
// (`chat-history`, `chat-saver`).
export { mergeChatRecord, saveChat, saveUnsavedChats, unchangedSince }
export type { ChatBase }

export interface UseChatHistoryOptions {
  /** Where chats are saved (default: a ChatHistoryStore on IndexedDB; or any `ChatRecordStore` of yours). */
  store?: ChatRecordStore
  /**
   * Switch the hook off (keeps hook order stable in components). Default true. A function is asked
   * again at every write: for a host that must stop writing at once, before the next render (its
   * data was just deleted or replaced).
   */
  enabled?: boolean | (() => boolean)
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
  /**
   * A delete failed: the chat is still saved (`notDeleted`). Or the chat is deleted and the
   * agent's memory of it could not be cleared (`notForgotten`).
   */
  onDeleteError?: (error: unknown, chatId: string) => void
  /**
   * Save the chat while its answer is written too (drafts): the person's message and a request for
   * consent at once, what else is answered at most once in `intervalMs` (default 3000; further
   * apart after a slow write: 20 times what it took, up to 30 s). Each draft writes the whole
   * chat. Default: on for a `ChatHistoryStore`, off for any other store - turn it on only for a
   * store that honours `ChatBase.drafts` (see `ChatRecordStore`).
   */
  drafts?: boolean | { intervalMs: number }
}

/** A chat that could not be deleted, or whose memory the agent could not clear. */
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
   * Open a saved conversation. Resolves `true` when it was opened, `false` when nothing was: no
   * chat of that id is saved here, or a newer request passed this one over. A history of your own
   * may resolve nothing. `onMissing` is called when the store has no such chat (the list may
   * still show one deleted elsewhere).
   */
  select: (id: string, how?: { onMissing?: () => void }) => Promise<boolean | void>
  /** Start an empty conversation. */
  newChat: () => void
  /**
   * How many times `newChat` was asked for - by the person, not the fresh chat that holds the place
   * while the latest one is read. `<AgentChat>` takes back a send made meanwhile when it grows.
   */
  moves?: number
  /**
   * Delete a conversation (and start a new one if it was open), and the agent's memory of it
   * (`memory` of the config; the chat's id is its session). One answered while another is shown
   * (`backgroundRuns`) is stopped first.
   */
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
  /**
   * Save what this window shows and holds now - for a host about to load the page again. Resolves
   * `true` when nothing of this window's is left unsaved; `false` when something is: an answer
   * still being written here (it is saved once it is in), or a chat that could not be saved
   * (`unsaved`). Absent while the history is switched off.
   */
  saveNow?: () => Promise<boolean>
  /**
   * Changes when a chat was saved for good or removed, here or in another tab, or the list was
   * read again - and not when a draft moved one line of it: what to watch to read all the chats
   * again.
   */
  revision?: number
  /**
   * What goes on in each chat, by id, while several are answered (`backgroundRuns`): being
   * answered, waiting for the person, answered since it was left, failed. The open chat too while
   * it is answered here. Absent without the option. `<ChatHistoryList>` marks its rows by it.
   */
  activity?: Readonly<Record<string, ChatActivity>>
  /**
   * The open chat while its answer is written in another tab, with `backgroundRuns` (the list
   * then stays in use): it must not be deleted here, or that tab's next save would bring it back.
   * `<ChatHistoryList>` switches its delete button off. Absent otherwise.
   */
  answeredElsewhere?: string
  /**
   * Search the saved chats of the store, on this device: the titles and what was said
   * (`searchChats`). `<ChatHistoryList>` shows its field when this is there.
   */
  search?: ChatSearchProvider
  /** The last chat that could not be deleted (it is still in `chats`). */
  notDeleted?: UndeletedChat
  dismissNotDeleted?: () => void
  /**
   * The last chat that was deleted while the agent's memory of it could not be cleared: the chat
   * is gone from `chats`, what the agent remembers of it is still stored.
   */
  notForgotten?: UndeletedChat
  dismissNotForgotten?: () => void
}

/** How long the hook waits, on mount, for a save that does not end. */
const WAIT_MS = 4000

/** The list with `line` in its place. */
const withLine = (list: ChatSummary[], line: ChatSummary): ChatSummary[] =>
  [line, ...list.filter((c) => c.id !== line.id)].sort(byRecency)

const NONE: UnsavedChat[] = []
const none = () => NONE

/**
 * A `ChatHistoryStore` that reads and writes as the class does: a chat's line of the list is
 * `summaryOf` its record, so the one chat read or written says all that changed. A store with a
 * `list`, `get` or `save` of its own may list another way: it is asked for the list.
 */
const keepsLines = (store: ChatRecordStore): store is ChatHistoryStore =>
  store instanceof ChatHistoryStore &&
  store.save === ChatHistoryStore.prototype.save &&
  store.list === ChatHistoryStore.prototype.list &&
  store.get === ChatHistoryStore.prototype.get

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
 * The open chat is saved while its answer is written too (`drafts`): the message as soon as it is
 * sent (so a new chat is in the list at once), what the person says or is asked meanwhile at once,
 * and what is answered in its time. A page that is reloaded or closed meanwhile shows that turn as
 * it was saved, said to be interrupted (`ChatMessage.interrupted`); the save at the run's end
 * writes the same turn, not another one. The agent's memory holds the question from the run's start
 * and the answer only once the run has ended. A chat deleted elsewhere while it is answered stays
 * deleted until the person says something in it again.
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
  const enabledNow = () =>
    typeof options.enabled === 'function' ? options.enabled() : options.enabled !== false
  const enabled = enabledNow()
  // The title words, read at each save (a new language is used from the next save on).
  const textsRef = useRef(options.labels)
  textsRef.current = options.labels
  const draftsRef = useRef(options.drafts)
  draftsRef.current = options.drafts
  const store = useMemo<ChatRecordStore>(
    () => options.store ?? new ChatHistoryStore(),
    [options.store],
  )
  const [chats, setChats] = useState<ChatSummary[]>([])
  // The list as it was last set: a line is changed in it before the render that shows it.
  const chatsRef = useRef(chats)
  // The title each chat was last listed with: said of one that is gone from the list.
  const titlesRef = useRef(new Map<string, string>())
  const draw = useCallback((list: ChatSummary[]) => {
    chatsRef.current = list
    for (const c of list) titlesRef.current.set(c.id, c.title)
    setChats(list)
  }, [])
  const [revision, setRevision] = useState(0)
  /** The list as it now is in the store. */
  const listed = useCallback(
    (list: ChatSummary[]) => {
      draw(list)
      setRevision((n) => n + 1)
    },
    [draw],
  )
  const [loading, setLoading] = useState(enabled)
  const agentRef = useRef(agent)
  agentRef.current = agent
  const storeRef = useRef(store)
  storeRef.current = store
  // Read at each write: a history switched off writes nothing, also what was asked before.
  const enabledRef = useRef(enabledNow)
  enabledRef.current = enabledNow
  const onSaveErrorRef = useRef(options.onSaveError)
  onSaveErrorRef.current = options.onSaveError
  const onDeleteErrorRef = useRef(options.onDeleteError)
  onDeleteErrorRef.current = options.onDeleteError
  // Held with the store (`unsaved-chats`), so that a screen left and opened again has them.
  const kept = useMemo(() => unsavedChatsOf(store), [store])
  const keptRef = useRef(kept)
  keptRef.current = kept
  const unsaved = useSyncExternalStore(kept.subscribe, kept.list, none)
  const [notDeleted, setNotDeleted] = useState<UndeletedChat>()
  const [notForgotten, setNotForgotten] = useState<UndeletedChat>()

  const refresh = useCallback(async () => {
    try {
      listed(await store.list())
    } catch {
      /* storage unavailable: history simply stays empty */
    }
  }, [store, listed])

  /**
   * The chat `id` of `from` was saved as `record`, or deleted (`undefined`): its line of the list
   * follows, and no other chat is read. A store of another kind is asked for the list.
   */
  const relist = useCallback(
    async (from: ChatRecordStore, id: string, record: ChatRecord | undefined) => {
      const whole = async () => {
        try {
          listed(await from.list())
        } catch {
          /* as `refresh` */
        }
      }
      if (!keepsLines(from)) return whole()
      let count: number
      try {
        count = await from.count()
      } catch {
        return whole()
      }
      if (storeRef.current !== from) return
      const others = chatsRef.current.filter((c) => c.id !== id)
      const list = record ? withLine(others, summaryOf(record)) : others
      // Chats came or went past this hook (a call of the store's in this tab sends it no notice).
      if (list.length !== count) return whole()
      listed(list)
    },
    [listed],
  )

  /**
   * The agent's memory of a deleted chat goes too; one that could not be cleared is said. A run of
   * it may still write: before the clear that follows it, `from` is asked whether the chat is back.
   */
  const forgetMemory = useCallback(async (chatId: string, title: string, from: ChatRecordStore) => {
    try {
      await agentRef.current.forgetSession?.(chatId, {
        stillGone: async () => !(await from.get(chatId)),
      })
    } catch (error) {
      setNotForgotten({ chatId, title, error })
      tell(onDeleteErrorRef.current, error, chatId)
    }
  }, [])

  // The one writer of the chats (`ChatSaver`): the hook tells it what the screen shows.
  const saverRef = useRef<ChatSaver>(undefined)
  // Chats this window is deleting: `remove` sees to their memory itself.
  const removingRef = useRef(new Set<string>())

  /**
   * Before the screen goes to another chat: a run under way here is stopped by that and still
   * writes its turn to the agent's memory - of a chat that may have been deleted meanwhile.
   */
  const leaving = useCallback(
    (next?: string) => {
      const { sessionId: id, isRunning, messages } = agentRef.current
      // (A chat not saved yet is not a deleted one.)
      const from = storeRef.current
      if (!isRunning || next === id || saverRef.current?.storedIn(id) !== from) return
      // Looked, then cleared: nothing is awaited between the two.
      void from.get(id).then(
        (found) =>
          found ? undefined : forgetMemory(id, chatTitle(messages, textsRef.current), from),
        () => {},
      )
    },
    [forgetMemory],
  )

  /**
   * After a run here (`ran`), or once the chat was found deleted: gone from the store (deleted in
   * another window) and not brought back, the turn the run wrote into the agent's memory as it
   * ended goes too. Also a chat saved as it was answered, and deleted before its run was over.
   */
  const forgetIfGone = useCallback(
    async (id: string, ran: boolean) => {
      const saver = saverRef.current!
      // Only a chat read or saved here can be a deleted one, and not once the person said more.
      const read = saver.mayBeGone(id, ran)
      if (!read) return
      const from = storeRef.current
      const { sessionId, messages } = agentRef.current
      // (Of a chat answered unseen the screen's messages are another's.)
      const title =
        agentRef.current.backgroundRuns && id !== sessionId
          ? (titlesRef.current.get(id) ?? '')
          : chatTitle(messages, textsRef.current)
      // Put back since: its memory stays (and stays too when the store cannot say). Looked, then
      // cleared: nothing is awaited between the two.
      await from.get(id).then(
        (found) =>
          found || removingRef.current.has(id) || !saver.sameSince(id, read)
            ? undefined
            : forgetMemory(id, title, from),
        () => {},
      )
    },
    [forgetMemory],
  )

  const [saver] = useState(
    () =>
      new ChatSaver(store, {
        // With several chats answered at once, as it is now: a chat just left is not the one on
        // screen, before the render that says so. Else what the host hands in, as it hands it in.
        screen: () => {
          const { backgroundRuns, getSnapshot } = agentRef.current
          return (backgroundRuns ? getSnapshot?.() : undefined) ?? agentRef.current
        },
        load: (chat) => {
          leaving(chat.sessionId)
          agentRef.current.loadChat(chat)
        },
        texts: () => textsRef.current,
        enabled: () => enabledRef.current(),
        drafts: () => draftsRef.current,
        listed: relist,
        // Its own line, from what was written: no draft reads all the chats again.
        drafted: (record) => {
          const line = summaryOf(record)
          const list = chatsRef.current
          const at = list.findIndex((c) => c.id === line.id)
          const { backgroundRuns, sessionId } = agentRef.current
          // A chat answered unseen keeps its place while it is written: two of them answered at
          // once would swap rows under the pointer.
          if (backgroundRuns && at >= 0 && line.id !== sessionId) {
            const updatedAt = list[at]!.updatedAt
            draw(list.map((c, i) => (i === at ? { ...line, updatedAt } : c)))
          } else draw(withLine(list, line))
        },
        failed: (error, chatId) => tell(onSaveErrorRef.current, error, chatId),
        settled: forgetIfGone,
      }),
  )
  saverRef.current = saver
  saver.use(store)

  useEffect(() => {
    saver.start()
    return () => saver.stop()
  }, [saver])
  // No timer of a save outlives the history being switched off or on.
  useEffect(() => () => saver.stopRetries(), [saver, enabled])
  // The chats answered while another is shown (`backgroundRuns`) are saved as the screen's is.
  useEffect(() => {
    if (enabled) return agentRef.current.followHiddenChats?.(saver)
  }, [saver, enabled])

  const newChat = useCallback(() => {
    void saver.leave().catch(() => {})
    leaving()
    agentRef.current.loadChat({ sessionId: newChatId(), messages: [] })
  }, [saver, leaving])
  // The host's and the person's own `newChat`, counted; the hook's own is not.
  const [moves, setMoves] = useState(0)
  const askedNewChat = useCallback(() => {
    setMoves((n) => n + 1)
    newChat()
  }, [newChat])

  const retrySave = useCallback(() => saver.retryAll(), [saver])
  const saveNow = useCallback(() => {
    // Each chat answered unseen as it is now, not as it was last told: following again tells.
    if (enabledRef.current()) agentRef.current.followHiddenChats?.(saver)
    return saver.saveNow()
  }, [saver])
  const select = useCallback(
    (id: string, how?: { onMissing?: () => void }) => saver.open(id, how),
    [saver],
  )

  const remove = useCallback(
    async (id: string) => {
      const title =
        chatsRef.current.find((c) => c.id === id)?.title ?? kept.get(id)?.view.title ?? ''
      removingRef.current.add(id)
      // Its run is stopped first: nothing of a chat being deleted goes on, or asks the person.
      if (agentRef.current.backgroundRuns) agentRef.current.stopChat?.(id)
      try {
        await saver.forget(id)
      } catch (error) {
        removingRef.current.delete(id)
        setNotDeleted({ chatId: id, title, error })
        tell(onDeleteErrorRef.current, error, id)
        await refresh()
        return
      }
      setNotDeleted((last) => (last?.chatId === id ? undefined : last))
      // A run of it under way here is stopped by the new chat, and may still write its turn.
      const forgotten = forgetMemory(id, title, store)
      if (id === agentRef.current.sessionId) newChat()
      removingRef.current.delete(id)
      await relist(store, id, undefined)
      await forgotten
    },
    [store, kept, saver, newChat, refresh, relist, forgetMemory],
  )
  const dismissNotDeleted = useCallback(() => setNotDeleted(undefined), [])
  const dismissNotForgotten = useCallback(() => setNotForgotten(undefined), [])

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
      // A store that does not answer holds up nothing: it is asked again once it does.
      let list: ChatSummary[] = []
      let late = false
      await within(
        store.list().then((all) => {
          if (!late) list = all
          else if (active) void refresh()
        }),
        WAIT_MS,
      )
      late = true
      if (!active) return
      listed(list)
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
          await saver.serially(async () => {
            const held = kept.get(id)
            if (held) return begun() ? undefined : saver.showHeld(held)
            // A store that does not answer holds up no save: the chat begun stays the open one.
            let read: { record?: Awaited<ReturnType<typeof store.get>> } = {}
            await within(
              store.get(id).then((record) => (read = { record })),
              WAIT_MS,
            )
            const { record } = read
            // Read while a message was sent: kept, not replaced.
            if (record && !begun()) saver.show(record, record.mark)
          })
        }
      }
      if (!active) return
      setLoading(false)
      // What could not be saved before is tried once more: the person may have made room. The
      // open chat is left to the save of what shows.
      for (const id of kept.ids()) {
        if (id !== agentRef.current.sessionId) void saver.retry(id).catch(() => {})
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
    // A burst of notices (a tab saving on every settled turn) is one read, ~100 ms after the last:
    // of the chats it names, or of the whole list (a clear, a store of another kind).
    let openSaved: string | undefined
    let all = false
    const named = new Set<string>()
    // Chats another tab is answering (`CHAT_DRAFT_NOTICE`): each is read alone, once - after that
    // a draft only moves its line, until the list is read again.
    const drafted = new Set<string>()
    const read = new Set<string>()
    // Chats another tab deleted, one by one or all: their background tasks end, as with a delete
    // here.
    const deleted = new Set<string>()
    let cleared = false
    const endTasks = async (gone: string[], every: boolean) => {
      const tasks = agentRef.current.agentController?.taskHost
      for (const id of tasks?.chats() ?? []) {
        // (Of all the chats: one that is not saved yet is not a deleted one.)
        if (!gone.includes(id) && !(every && saver.storedIn(id) === store)) continue
        // Put back since, or nobody can say: they go on.
        const found = await store.get(id).catch(() => true)
        if (!found && active) tasks!.deleted(id)
      }
    }
    let active = true
    const moveUp = async (id: string) => {
      const line = read.has(id) ? chatsRef.current.find((c) => c.id === id) : undefined
      if (line) return draw(withLine(chatsRef.current, { ...line, updatedAt: Date.now() }))
      const record = await store.get(id).catch(() => undefined)
      if (!record || !active) return
      read.add(id)
      draw(withLine(chatsRef.current, summaryOf(record)))
    }
    /** The lines of the chats a notice named, each read alone: saved again, or gone. */
    const reline = async (ids: string[]) => {
      let records: (ChatRecord | undefined)[]
      try {
        records = await Promise.all(ids.map((id) => store.get(id)))
      } catch {
        return
      }
      if (!active) return
      let list = chatsRef.current
      ids.forEach((id, i) => {
        read.delete(id)
        const record = records[i]
        list = list.filter((c) => c.id !== id)
        if (record) list = withLine(list, summaryOf(record))
      })
      listed(list)
    }
    const off = followOtherTabs(
      loadAgentCore,
      store.dbName,
      (change) => {
        if (change.kind === 'host') {
          if (change.namespace !== CHAT_DRAFT_NOTICE || change.key === undefined) return false
          keptRef.current.restored(change.key)
          drafted.add(change.key)
          return true
        }
        if (change.kind !== 'chats') return false
        if (change.op === 'put' && change.key !== undefined) keptRef.current.restored(change.key)
        if (change.op === 'delete' && change.key !== undefined) deleted.add(change.key)
        if (change.op === 'clear') cleared = true
        if (change.op === 'put' && change.key === agentRef.current.sessionId) openSaved = change.key
        if (change.op !== 'clear' && change.key !== undefined && keepsLines(store)) {
          named.add(change.key)
        } else all = true
        return true
      },
      () => {
        const ids = [...drafted]
        drafted.clear()
        const lines = [...named]
        named.clear()
        if (cleared || deleted.size > 0) void endTasks([...deleted], cleared)
        deleted.clear()
        cleared = false
        if (all) {
          all = false
          read.clear()
          void refresh()
        } else {
          for (const id of ids) if (!lines.includes(id)) void moveUp(id)
          if (lines.length > 0) void reline(lines)
        }
        const key = openSaved
        openSaved = undefined
        const current = agentRef.current
        if (key === undefined || key !== current.sessionId) return
        // Following that tab's run, or this tab's answer is saved already: read its saved
        // transcript once the run is over here too. A run of THIS tab's with no answer yet will
        // save what it shows (the other tab's turn included) - no reload.
        if (current.remote?.running || saver.answered) saver.markStale(key)
        else if (!current.isRunning) void saver.reread(key)
      },
    )
    return () => {
      active = false
      off()
    }
  }, [enabled, store, saver, refresh, draw, listed])

  // What the screen shows changed: the saver decides what is written, and when. Nothing while the
  // list is being read or the history is off.
  const { messages, totalUsage, sessionId, isRunning, remote, sessionBusy, runMessageId } = agent
  const every = typeof options.drafts === 'object' ? options.drafts.intervalMs : options.drafts
  useEffect(() => {
    if (!enabled || loading) return saver.idle()
    saver.update()
  }, [
    saver,
    store,
    enabled,
    loading,
    every,
    sessionId,
    messages,
    totalUsage,
    isRunning,
    remote,
    sessionBusy,
    runMessageId,
  ])

  const search = useCallback<ChatSearchProvider>(
    (query, signal) => searchChats(store, query, signal),
    [store],
  )

  // The open chat's mark, told from what the screen holds; another tab's run is not this one's.
  const own: ChatActivity | undefined =
    !isRunning || remote?.running
      ? undefined
      : (agent.pendingApprovals?.length ?? 0) > 0 ||
          (agent.pendingQuestions?.length ?? 0) > 0 ||
          agent.elicitations?.some((e) => e.status === 'pending' && !e.remote)
        ? 'waiting'
        : 'working'
  const { backgroundRuns, chats: unseen } = agent
  const activity = useMemo(
    () => (backgroundRuns ? { ...unseen, ...(own ? { [sessionId]: own } : {}) } : undefined),
    [backgroundRuns, unseen, sessionId, own],
  )

  return {
    chats,
    currentId: sessionId,
    loading,
    activity,
    answeredElsewhere: backgroundRuns && remote?.running ? sessionId : undefined,
    search: enabled ? search : undefined,
    select,
    newChat: askedNewChat,
    moves,
    remove,
    // Also when switched off: what is held exists nowhere else.
    unsaved,
    retrySave: enabled ? retrySave : undefined,
    saveNow: enabled ? saveNow : undefined,
    revision,
    notDeleted: enabled ? notDeleted : undefined,
    notForgotten: enabled ? notForgotten : undefined,
    dismissNotForgotten,
    dismissNotDeleted,
  }
}
