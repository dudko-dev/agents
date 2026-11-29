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

/** What this tab last read or wrote of a chat: the very message objects, and when. */
export interface ChatBase {
  /** The messages as read or written (by identity: an edit, a reset or a trim is not "known"). */
  known: ReadonlySet<ChatMessage>
  updatedAt: number
}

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
 * so a reset or a trim here drops nothing there - go after it.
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
  const messages = [...stored.messages, ...renumber(own, stored.messages)]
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
  // Another tab saved the open chat while something ran here: read it once that is over.
  const staleRef = useRef<string | undefined>(undefined)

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

  const select = useCallback(
    async (id: string) => {
      const record = await store.get(id).catch(() => undefined)
      if (!record) return
      createdRef.current.set(id, record.createdAt)
      baseRef.current = { id, known: new Set(record.messages), updatedAt: record.updatedAt }
      agentRef.current.loadChat({
        sessionId: record.id,
        messages: record.messages,
        totalUsage: record.totalUsage,
      })
    },
    [store],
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
        else if (!current.isRunning) void select(key)
      },
    )
  }, [enabled, store, refresh, select])

  // Save the open chat whenever its transcript settles (not on every streamed token).
  const { messages, totalUsage, sessionId, isRunning, remote } = agent
  useEffect(() => {
    if (!enabled || loading || isRunning) return
    if (staleRef.current === sessionId) {
      staleRef.current = undefined
      void select(sessionId)
      return
    }
    // A run of another tab's is saved by that tab: what this one shows of it is a copy.
    if (remote || messages.length === 0) return
    const base = baseRef.current?.id === sessionId ? baseRef.current : undefined
    // The same transcript (the very objects read or written): nothing new.
    if (unchangedSince(messages, base)) return
    const now = Date.now()
    const createdAt = createdRef.current.get(sessionId) ?? now
    createdRef.current.set(sessionId, createdAt)
    const view: ChatRecord = {
      id: sessionId,
      title: chatTitle(messages, textsRef.current),
      createdAt,
      updatedAt: now,
      messages,
      totalUsage,
    }
    void (async () => {
      // Another tab may have saved this chat since (it ran a turn while this one waited).
      const { record, merged } = await saveChat(store, view, base, textsRef.current)
      baseRef.current = {
        id: sessionId,
        known: new Set(merged ? record.messages : messages),
        updatedAt: record.updatedAt,
      }
      await refresh()
      // What was saved holds the other tab's turn too: show that.
      if (merged && agentRef.current.sessionId === sessionId) await select(sessionId)
    })().catch(() => {})
  }, [enabled, loading, isRunning, remote, messages, totalUsage, sessionId, store, refresh, select])

  return { chats, currentId: sessionId, loading, select, newChat, remove }
}
