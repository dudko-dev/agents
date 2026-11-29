import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as core from '@dudko.dev/agent-web'
import type { IUsage } from '@dudko.dev/agent-web'
import { followOtherTabs } from '../util.js'
import {
  ChatHistoryStore,
  chatTitle,
  newChatId,
  type AttachmentTexts,
  type ChatRecord,
  type ChatSummary,
} from '../chat-history.js'
import type { ChatMessage } from '../types.js'
import type { UseAgentReturn } from './use-agent.js'

export interface UseChatHistoryOptions {
  /** Where chats are saved (default: a ChatHistoryStore on IndexedDB). */
  store?: ChatHistoryStore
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
  /** Open a saved conversation. */
  select: (id: string) => Promise<void>
  /** Start an empty conversation. */
  newChat: () => void
  /** Delete a conversation (and start a new one if it was open). */
  remove: (id: string) => Promise<void>
}

const USAGE_KEYS = [
  'inputTokens',
  'outputTokens',
  'totalTokens',
  'reasoningTokens',
  'cachedInputTokens',
  'cacheWriteTokens',
] as const

const sumUsage = (base: IUsage | undefined, more: (IUsage | undefined)[]): IUsage => {
  const out = { ...(base ?? {}) } as Record<string, number>
  for (const u of more) {
    if (!u) continue
    for (const k of USAGE_KEYS) out[k] = (out[k] ?? 0) + (u[k] ?? 0)
  }
  for (const k of USAGE_KEYS) out[k] ??= 0
  return out as unknown as IUsage
}

/** Ids for messages appended after `after`'s: past its highest `msg-<n>`, so none collide. */
const renumber = (own: ChatMessage[], after: ChatMessage[]): ChatMessage[] => {
  let next = after.reduce(
    (max, m) => Math.max(max, Number(/^msg-(\d+)$/.exec(m.id)?.[1] ?? -1)),
    -1,
  )
  return own.map((m) => ({ ...m, id: `msg-${(next += 1)}` }))
}

/** When a message's turn began, if it says (a finite number: a record from elsewhere may not). */
const turnAt = (m: ChatMessage): number | undefined =>
  typeof m.startedAt === 'number' && Number.isFinite(m.startedAt) ? m.startedAt : undefined

/**
 * The stored messages with this tab's own new ones (in their order) among them, each where its
 * turn belongs: after every stored message, except a stored turn that began LATER - another tab's,
 * run once this tab's had given the session back and saved first (this tab was frozen before its
 * save) - which it goes before. Only what the times tell: a stored message without one is never
 * passed (a chat saved before turns had times merges as it always did: this tab's own after it),
 * nor is one of the same time, and an own message without one goes after all that is stored. It
 * only inserts: nothing is dropped, doubled or moved among the stored ones.
 */
const placeByTurn = (stored: ChatMessage[], own: ChatMessage[]): ChatMessage[] => {
  // The stored messages that may be passed: those after the last one without a time.
  let i = stored.length
  while (i > 0 && turnAt(stored[i - 1]) !== undefined) i -= 1
  const out = stored.slice(0, i)
  for (const m of own) {
    const at = turnAt(m)
    // Every stored message up to the first whose turn began after this one's (all of them when
    // this one has no time). Past the last untimed one, each stored message has a time.
    while (i < stored.length && (at === undefined || turnAt(stored[i])! <= at)) {
      out.push(stored[i])
      i += 1
    }
    out.push(m)
  }
  return [...out, ...stored.slice(i)]
}

/** What this tab last read or wrote of a chat: the very message objects, and when. */
export interface ChatBase {
  /** The messages as read or written (by identity: an edit, a reset or a trim is not "known"). */
  known: ReadonlySet<ChatMessage>
  updatedAt: number
}

/** This tab's view holds a message of its own (not another tab's, relayed) it never read or wrote. */
const ownUnsaved = (messages: ChatMessage[], base: ChatBase | undefined): boolean =>
  messages.some((m) => !m.remote && !base?.known.has(m))

/** This tab's view says nothing new (every message is one it read or wrote). */
export const unchangedSince = (messages: ChatMessage[], base: ChatBase | undefined): boolean =>
  base !== undefined &&
  messages.length === base.known.size &&
  messages.every((m) => base.known.has(m))

/**
 * The record to save. A turn this tab only followed from another tab (`remote`) is never saved
 * from here - that tab saves its own, unclipped copy. When another tab saved the chat after this
 * tab last read or wrote it (or saved a chat this tab never read), THAT record is the truth for
 * everything that is not this tab's own: this tab's own new messages - by identity, not by count,
 * so a reset or a trim here drops nothing there - go after it, each before a stored turn that
 * began after its own (`ChatMessage.startedAt`: this tab saved its turn late, after another tab
 * ran the next one and saved first). Without times, after it all.
 */
export const mergeChatRecord = (
  view: ChatRecord,
  stored: ChatRecord | undefined,
  base: ChatBase | undefined,
  /** The words of a title of attachments only (`chatTitle`). */
  texts?: AttachmentTexts,
): { record: ChatRecord; merged: boolean } => {
  const local = view.messages.filter((m) => !m.remote)
  if (!stored || (base && stored.updatedAt <= base.updatedAt)) {
    return { record: { ...view, messages: local }, merged: false }
  }
  const own = local.filter((m) => !base?.known.has(m))
  const messages = placeByTurn(stored.messages, renumber(own, stored.messages))
  return {
    record: {
      ...view,
      createdAt: stored.createdAt,
      title: chatTitle(messages, texts),
      messages,
      totalUsage: sumUsage(
        stored.totalUsage,
        own.map((m) => (m.role === 'assistant' ? m.usage : undefined)),
      ),
    },
    merged: true,
  }
}

/**
 * What `useChatHistory` does to save the open chat: the stored record is read and the merged one
 * written in ONE readwrite transaction (`ChatHistoryStore.putMerged`), so another tab's save
 * cannot land between the two.
 */
export const saveChat = async (
  store: ChatHistoryStore,
  view: ChatRecord,
  base: ChatBase | undefined,
  texts?: AttachmentTexts,
): Promise<{ record: ChatRecord; merged: boolean }> => {
  let merged = false
  const record = await store.putMerged(view.id, (stored) => {
    const out = mergeChatRecord(view, stored, base, texts)
    merged = out.merged
    return out.record
  })
  return { record, merged }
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
  const store = useMemo(() => options.store ?? new ChatHistoryStore(), [options.store])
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

  /** Show a record read or written here (the very objects: showing them is no change). */
  const show = useCallback((record: ChatRecord) => {
    createdRef.current.set(record.id, record.createdAt)
    baseRef.current = {
      id: record.id,
      known: new Set(record.messages),
      updatedAt: record.updatedAt,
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
      const { record, merged } = await saveChat(store, view, base, textsRef.current)
      baseRef.current = {
        id,
        known: new Set(merged ? record.messages : messages),
        updatedAt: record.updatedAt,
      }
      await refresh()
      // What was saved holds the other tab's turn too: show that.
      if (merged && agentRef.current.sessionId === id) show(record)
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
        show(record)
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store, serially, saveOpen, show],
  )

  const select = useCallback(
    (id: string) =>
      serially(async () => {
        const record = await store.get(id).catch(() => undefined)
        if (record) show(record)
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
    void (async () => {
      const list = await store.list().catch(() => [] as ChatSummary[])
      if (!active) return
      setChats(list)
      if (options.resumeLatest !== false && list[0]) await select(list[0].id)
      else newChat()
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
      core,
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
