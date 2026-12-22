import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  const baseRef = useRef<(ChatBase & { id: string }) | undefined>(undefined)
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
   * Save the open chat as this tab shows it NOW (when its turn in the queue comes): merged onto
   * what another tab saved since (`saveChat`), and that merged record shown.
   */
  const saveOpen = useCallback(
    async (id: string) => {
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
      const { record, merged, mark } = await saveChat(store, view, base, textsRef.current)
      baseRef.current = {
        id,
        known: new Set(merged ? record.messages : messages),
        updatedAt: record.updatedAt,
        mark,
      }
      await refresh()
      // What was saved holds the other tab's turn too: show that.
      if (merged && agentRef.current.sessionId === id) show(record, mark)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store, show],
  )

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
        const record = await store.get(id).catch(() => undefined)
        if (record) show(record, record.mark)
        return Boolean(record)
      }),
    [store, serially, show],
  )

  const remove = useCallback(
    async (id: string) => {
      await store.delete(id).catch(() => {})
      if (id === agentRef.current.sessionId) newChat()
      await refresh()
    },
    [store, newChat, refresh],
  )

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
      const list = await store.list().catch(() => [] as ChatSummary[])
      if (!active) return
      setChats(list)
      // A message sent while the list was read: that conversation is the open chat now. Opening
      // the latest one over it would stop its run and wipe what it shows (`loadChat`).
      if (!begun() && options.resumeLatest !== false && list[0]) {
        const id = list[0].id
        await serially(async () => {
          const record = await store.get(id).catch(() => undefined)
          // Read while a message was sent: kept, not replaced.
          if (record && !begun()) show(record, record.mark)
        })
      }
      if (!active) return
      setLoading(false)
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
    void serially(() => saveOpen(sessionId)).catch(() => {})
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

  return { chats, currentId: sessionId, loading, select, newChat, remove }
}
