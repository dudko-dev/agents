import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { loadAgentCore } from '@dudko.dev/agent-web-ui'
import {
  CHAT_DRAFT_NOTICE,
  ChatHistoryStore,
  asLoaded,
  byRecency,
  chatTitle,
  draftKey,
  isDraft,
  followOtherTabs,
  mergeChatRecord,
  newChatId,
  ownUnsaved,
  saveChat,
  summaryOf,
  unchangedSince,
  type AttachmentTexts,
  type ChatBase,
  type ChatMark,
  type ChatRecordStore,
  type ChatRecord,
  type ChatSummary,
  searchChats,
  type ChatSearchProvider,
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
  /**
   * Delete a conversation (and start a new one if it was open), and the agent's memory of it
   * (`memory` of the config; the chat's id is its session).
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

/** How long after a failed save the hook tries it once more by itself. */
const RETRY_AFTER_MS = 5000
/** How long a delete, an open or a "try again" waits for a write that does not end. */
const WAIT_MS = 4000
/** Drafts: this far apart at least, and this many times what the last one took, up to the most. */
const DRAFT_EVERY_MS = 3000
const DRAFT_SLOWDOWN = 20
const DRAFT_MOST_MS = 30_000

/** The list with `line` in its place. */
const withLine = (list: ChatSummary[], line: ChatSummary): ChatSummary[] =>
  [line, ...list.filter((c) => c.id !== line.id)].sort(byRecency)

const NONE: UnsavedChat[] = []
const none = () => NONE

/** A chat saved before that the store no longer has. */
const GONE = Symbol('gone')
/** A write that was overtaken: its chat deleted, or dropped with all the others. */
const SKIPPED = Symbol('skipped')
/** What the line says of an overtaken write that is held: no store failed it. */
const overtaken = () => new DOMException('the chat was not written', 'AbortError')

type Written = Awaited<ReturnType<typeof saveChat>>

/** A `ChatHistoryStore` whose `save` is its own: written in one transaction with the delete check. */
const savesItself = (store: ChatRecordStore): store is ChatHistoryStore =>
  store instanceof ChatHistoryStore && store.save === ChatHistoryStore.prototype.save

/**
 * A `ChatHistoryStore` that reads and writes as the class does: a chat's line of the list is
 * `summaryOf` its record, so the one chat read or written says all that changed. A store with a
 * `list`, `get` or `save` of its own may list another way: it is asked for the list.
 */
const keepsLines = (store: ChatRecordStore): store is ChatHistoryStore =>
  savesItself(store) &&
  store.list === ChatHistoryStore.prototype.list &&
  store.get === ChatHistoryStore.prototype.get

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
  if (savesItself(store)) {
    let not: typeof GONE | typeof SKIPPED | undefined
    let merged = false
    try {
      const record = await store.putMerged(
        view.id,
        (stored) => {
          if (stored) kept.found(view.id)
          not = !kept.stands(view.id, at) ? SKIPPED : existing && !stored ? GONE : undefined
          if (not) throw new Error('not written')
          const out = mergeChatRecord(view, stored, base, texts)
          merged = out.merged
          return out.record
        },
        { draft: isDraft(view) },
      )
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

/**
 * Try every chat of `store` that could not be saved once more, with no chat screen open: what a
 * page does before it loads itself again from a screen that has none. A chat written is let go of,
 * one that fails again stays held (with its new error), and a delete wins as it does in the hook.
 * `texts`: the words `useChatHistory` was given as `labels`. A write that does not end is waited
 * for 4 s. Resolves `true` when nothing is held any more.
 */
export const saveUnsavedChats = async (
  store: ChatRecordStore,
  texts?: AttachmentTexts,
): Promise<boolean> => {
  const kept = unsavedChatsOf(store)
  for (const id of kept.ids()) {
    const at = kept.now()
    const tried = kept.turn(id, async () => {
      const held = kept.get(id)
      if (!held) return
      try {
        const out = await writeChat(store, kept, held.view, held.base, texts, at, held.saved)
        if (out === SKIPPED) return kept.skipped(held, at)
        kept.drop(id)
      } catch (error) {
        if (kept.stands(id, at)) kept.hold({ ...held, error })
        else kept.skipped({ ...held, error }, at)
      }
    })
    await within(tried, WAIT_MS)
  }
  return kept.ids().length === 0
}

/** `ChatBase.updatedAt` of a view that stands for no stored record: the next save merges. */
const MERGE = -1

/**
 * How far the answer being written here has come. A new value is a new draft: a new `now` - the
 * turn, what the person said to it, a request for consent - at once; a new `later` - a step or a
 * tool call finished, a request answered - when its time comes. `undefined` while no answer of
 * this window's is written.
 */
const progressOf = (messages: ChatMessage[]): { now: string; later: string } | undefined => {
  const turn = messages.find((m) => m.pending && !m.remote)
  if (!turn) return undefined
  const steps = turn.steps ?? []
  const approvals = turn.approvals ?? []
  const said = (turn.queued?.length ?? 0) + (turn.notes?.length ?? 0)
  return {
    now: [turn.id, turn.runId, said, approvals.length].join(' '),
    later: [
      steps.filter((s) => s.status === 'done').length,
      steps.reduce((n, s) => n + s.toolCalls.filter((c) => c.status === 'done').length, 0),
      turn.notes?.length ?? 0,
      approvals.filter((a) => a.status !== 'pending').length,
    ].join(' '),
  }
}

/**
 * The answer of this window's run is in and the run is not over yet. What a run does after its
 * answer (the agent's memory, a summary of a long one) takes time, and a page left in it would
 * lose the answer: it is saved then.
 */
const answeredHere = (agent: UseAgentReturn): boolean =>
  agent.isRunning &&
  !agent.remote?.running &&
  !agent.sessionBusy &&
  progressOf(agent.messages) === undefined &&
  agent.messages.some((m) => m.id === agent.runMessageId && !m.remote)

/**
 * The id each of `drafts` has in the record written: its own, unless a merge renumbered it. A
 * message is told by its run and role; two windows' unanswered turns read the same, so by what it
 * says only when it has no run id - the last such one, where a merge puts this window's.
 */
const storedIds = (record: ChatRecord, drafts: ChatMessage[]): Map<string, string> => {
  const taken = new Set<ChatMessage>()
  const out = new Map<string, string>()
  const newestFirst = [...record.messages].reverse()
  for (const draft of [...drafts].reverse()) {
    const at = newestFirst.find(
      (m) =>
        !taken.has(m) &&
        m.role === draft.role &&
        (draft.runId
          ? m.runId === draft.runId
          : m.content === draft.content && m.startedAt === draft.startedAt),
    )
    if (!at) continue
    taken.add(at)
    out.set(draft.id, at.id)
  }
  return out
}

/**
 * A run followed here from the tab that writes it, and `record` says nothing more than the screen:
 * each of its messages is shown, or is a copy of that run's turn saved while it was written. Showing
 * it would add nothing, and would take away what the screen says about that run.
 */
const onlyTheFollowed = (record: ChatRecord, messages: ChatMessage[]): boolean => {
  const followed = new Set(
    messages.filter((m) => m.remote && m.runId).map((m) => `${m.role} ${m.runId}`),
  )
  if (followed.size === 0) return false
  return record.messages.every(
    (m) =>
      ((m.role === 'user' || m.pending) && followed.has(`${m.role} ${m.runId}`)) ||
      messages.some(
        (v) => !v.remote && v.id === m.id && v.role === m.role && v.content === m.content,
      ),
  )
}

const sameMessages = (a: ChatMessage[], b: ChatMessage[]): boolean =>
  a.length === b.length && a.every((m, i) => m === b[i])

/**
 * What this window goes by once a chat it was saving as it was answered turns out deleted: nothing
 * of what it shows is written again. Only what the person says here afterwards brings the chat back
 * (`saidSince`) - the run that was under way when it was deleted does not.
 */
const deletedUnder = <B extends ChatBase>(base: B, messages: ChatMessage[]): B => ({
  ...base,
  gone: true,
  drafts: undefined,
  draftKeys: undefined,
  mark: undefined,
  known: new Set(messages),
})

const saidSince = (messages: ChatMessage[], base: ChatBase): boolean =>
  messages.some((m) => m.role === 'user' && !m.remote && !base.known.has(m))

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
  const enabled = options.enabled !== false
  // The title words, read at each save (a new language is used from the next save on).
  const textsRef = useRef(options.labels)
  textsRef.current = options.labels
  const store = useMemo<ChatRecordStore>(
    () => options.store ?? new ChatHistoryStore(),
    [options.store],
  )
  const [chats, setChats] = useState<ChatSummary[]>([])
  // The list as it was last set: a line is changed in it before the render that shows it.
  const chatsRef = useRef(chats)
  const draw = useCallback((list: ChatSummary[]) => {
    chatsRef.current = list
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
  const createdRef = useRef(new Map<string, number>())
  const agentRef = useRef(agent)
  agentRef.current = agent
  // The transcript as this tab last read or wrote it: showing it again is not a change to save,
  // and a record saved after it (`updatedAt`) is another tab's.
  const baseRef = useRef<
    (ChatBase & { id: string; store?: ChatRecordStore; gone?: boolean }) | undefined
  >(undefined)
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
  // The very messages a save last found deleted elsewhere: nothing of them is left to write.
  const goneRef = useRef<ChatMessage[]>(undefined)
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
      updatedAt: MERGE,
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
  const [notForgotten, setNotForgotten] = useState<UndeletedChat>()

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
      listed(await store.list())
    } catch {
      /* storage unavailable: history simply stays empty */
    }
  }, [store, listed])

  /**
   * The chat `id` was saved as `record`, or deleted (`undefined`): its line of the list follows,
   * and no other chat is read. A store of another kind is asked for the list.
   */
  const relist = useCallback(
    async (id: string, record: ChatRecord | undefined) => {
      if (!keepsLines(store)) return refresh()
      let count: number
      try {
        count = await store.count()
      } catch {
        return refresh()
      }
      if (storeRef.current !== store) return
      const others = chatsRef.current.filter((c) => c.id !== id)
      const list = record ? withLine(others, summaryOf(record)) : others
      // Chats came or went past this hook (a call of the store's in this tab sends it no notice).
      if (list.length !== count) return refresh()
      listed(list)
    },
    [store, refresh, listed],
  )

  /**
   * The agent's memory of a deleted chat goes too; one that could not be cleared is said. A run of
   * it may still write: before the clear that follows it, `from` is asked whether the chat is back.
   */
  const forget = useCallback(async (chatId: string, title: string, from: ChatRecordStore) => {
    try {
      await agentRef.current.forgetSession?.(chatId, {
        stillGone: async () => !(await from.get(chatId)),
      })
    } catch (error) {
      setNotForgotten({ chatId, title, error })
      tell(onDeleteErrorRef.current, error, chatId)
    }
  }, [])

  /**
   * Before the screen goes to another chat: a run under way here is stopped by that and still
   * writes its turn to the agent's memory - of a chat that may have been deleted meanwhile.
   */
  const leaving = useCallback(
    (next?: string) => {
      const { sessionId: id, isRunning, messages } = agentRef.current
      const base = baseRef.current
      // (A chat not saved yet is not a deleted one.)
      if (!isRunning || next === id || base?.id !== id || base.store !== storeRef.current) return
      const from = storeRef.current
      // Looked, then cleared: nothing is awaited between the two.
      void from.get(id).then(
        (found) => (found ? undefined : forget(id, chatTitle(messages, textsRef.current), from)),
        () => {},
      )
    },
    [forget],
  )

  const newChat = useCallback(() => {
    leaving()
    agentRef.current.loadChat({ sessionId: newChatId(), messages: [] })
  }, [leaving])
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
  const show = useCallback(
    (record: ChatRecord, mark: ChatMark | undefined) => {
      leaving(record.id)
      shownRef.current += 1
      createdRef.current.set(record.id, record.createdAt)
      // A turn followed here from the tab that runs it, and saved there only as far as it had come:
      // the copy on the screen is the fuller one, and stays.
      const followed = new Map(
        agentRef.current.messages
          .filter((m) => m.remote && m.runId)
          .map((m) => [`${m.role} ${m.runId}`, m]),
      )
      // What is shown is what is known: an answer saved while it was written is shown as interrupted,
      // and that is no change of this window's to save.
      const messages = record.messages.map((m) =>
        asLoaded((m.pending && followed.get(`${m.role} ${m.runId}`)) || m),
      )
      baseRef.current = {
        id: record.id,
        store: storeRef.current,
        known: new Set(messages),
        updatedAt: record.updatedAt,
        mark,
      }
      loadingRef.current ??= agentRef.current.messages
      agentRef.current.loadChat({
        sessionId: record.id,
        messages,
        totalUsage: record.totalUsage,
      })
    },
    [leaving],
  )

  /**
   * The message saved as it was sent went back to the person before its run began, and nothing is
   * left of the chat: the chat that it alone made goes with it.
   */
  const withdraw = async (id: string, base: ChatBase) => {
    const drafted = new Set(base.drafts?.values())
    // By what it is too: another window, or a restored backup, may have put a message at that id.
    const written = (m: ChatMessage) =>
      drafted.has(m.id) && (base.draftKeys?.get(m.id) ?? draftKey(m)) === draftKey(m)
    try {
      const record = await store.get(id)
      if (!record || !record.messages.every(written)) return
      await store.delete(id)
      if (baseRef.current === base) baseRef.current = undefined
      await relist(id, undefined)
    } catch (error) {
      console.warn('[agent-web-react] a message taken back is still saved:', error)
    }
  }

  // The message of the turn last saved while it was answered.
  const sentRef = useRef<ChatMessage>(undefined)
  // The last draft: what was urgent in it, when it was asked, and how long its write took.
  const draftedRef = useRef<{ now?: string; at: number; took: number }>({ at: 0, took: 0 })
  // The transcript as the last draft wrote it: two asked in a row (a message sent, its run begun
  // before the first write's turn came) are one write.
  const writtenRef = useRef<ChatMessage[]>(undefined)

  /**
   * Save the open chat while its answer is still written here. Nothing is shown from it (the run
   * goes on), and a failure is left to the save at the run's end to tell of.
   */
  const writeDraft = useCallback(
    async (id: string, at: number) => {
      const current = agentRef.current
      // (`enabled`: switched off while the save waited its turn - a tab that deletes everything.)
      if (!enabledRef.current || current.sessionId !== id || loadingRef.current) return
      if (writtenRef.current === current.messages) return
      const { totalUsage } = current
      let { messages } = current
      const base = baseOf(id)
      if (progressOf(messages) === undefined) {
        // The turn shown as sent went back to wait (another tab has the conversation): its message
        // stays saved, with no answer under it that nobody is writing.
        const sent = sentRef.current
        if (!current.sessionBusy || !sent || !base?.drafts?.has(sent.id)) return
        messages = [...messages, sent]
      }
      // Deleted while it was answered: only what the person has said since brings it back.
      if (base?.gone && !saidSince(messages, base)) return
      // What this write builds on: nothing, for a chat that is begun again.
      const since = base?.gone ? undefined : base
      const drafts = messages.filter((m) => !m.remote && !since?.known.has(m))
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
      const existed = !!since && baseRef.current?.store === store
      const shown = shownRef.current
      let out: Awaited<ReturnType<typeof writeChat>>
      const started = Date.now()
      try {
        out = await writeChat(store, kept, view, since, textsRef.current, at, existed)
      } catch (error) {
        console.warn('[agent-web-react] a chat was not saved while it was answered:', error)
        return
      } finally {
        draftedRef.current.took = Date.now() - started
      }
      if (out === GONE && base && baseRef.current === base) {
        baseRef.current = deletedUnder(base, messages)
      }
      if (out === SKIPPED || out === GONE || shownRef.current !== shown) return
      writtenRef.current = current.messages
      sentRef.current = drafts.filter((m) => m.role === 'user').at(-1)
      const { record, merged, mark } = out
      const open = agentRef.current.sessionId
      if (open === id || baseRef.current?.id !== open) {
        const ids = storedIds(record, drafts)
        baseRef.current = {
          id,
          store,
          known: since?.known ?? new Set(),
          // Another window wrote meanwhile: the next save merges too, over these drafts. What the
          // store answered is not on the screen, so no mark stands for it: a store that writes
          // only what changed would take the other window's messages for removed.
          updatedAt: merged ? MERGE : record.updatedAt,
          ...(merged ? {} : { mark }),
          drafts: ids,
          draftKeys: new Map(
            drafts.flatMap((m) => {
              const at = ids.get(m.id)
              return at === undefined ? [] : [[at, draftKey(m)] as const]
            }),
          ),
        }
      }
      // Its own line, from what was written: no draft reads all the chats again.
      draw(withLine(chatsRef.current, summaryOf(record)))
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store, kept],
  )

  /**
   * Write the open chat as this tab shows it NOW. In the chat's turn (`kept.turn`); `at`: when
   * the write was asked for.
   */
  const writeOpen = useCallback(
    async (id: string, at: number, retried: boolean) => {
      const current = agentRef.current
      // A run going on here (this tab's or a followed one) and no answer of it yet: its answer and
      // its end come back to this.
      if (current.sessionId !== id || (current.isRunning && !answeredHere(current))) return
      const { messages, totalUsage, remote } = current
      const base = baseOf(id)
      if (base?.gone && !saidSince(messages, base)) return
      // Saved while it was answered: written again, however the view reads now.
      const drafted = !!base?.drafts?.size
      if (messages.length === 0) {
        if (drafted && !loadingRef.current) await withdraw(id, base!)
        return
      }
      // The same transcript (the very objects read or written): nothing new. A record being
      // loaded: what shows now is what it replaces (the render that shows it comes back here).
      if (loadingRef.current || (!drafted && unchangedSince(messages, base))) return
      // A run of another tab's is saved by that tab: what this one shows of it is a copy. A turn
      // of this tab's own that is not saved yet is saved all the same: this tab ran it and heard
      // that tab's run before its save began (a tab the browser froze, waking to what was posted).
      if (remote && !drafted && !ownUnsaved(messages, base)) return
      // These very messages went to the store this hook had before: its failure stays with that
      // one. The next change is saved here.
      if (handedRef.current?.messages === messages && handedRef.current.store !== store) return
      handedRef.current = { messages, store }
      const waiting = kept.get(id)
      // A write that only repeats what is held is a try of the hook's, not a change of the
      // person's: it brings back no chat that was deleted meanwhile.
      const again = retried || (!!waiting && sameMessages(waiting.view.messages, messages))
      const existed = waiting
        ? waiting.saved
        : !!base && !base.gone && baseRef.current?.store === store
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
      // Nothing of this window's is new: all that there is to write is that a message saved as sent
      // went back to the person.
      const withdrawal = drafted && !messages.some((m) => !m.remote && !base!.known.has(m))
      // Another tab may have saved this chat since (it ran a turn while this one waited).
      const shown = shownRef.current
      let out: Awaited<ReturnType<typeof writeChat>>
      try {
        // Saved as it was answered, then deleted elsewhere: the end of that run is not a change
        // the person made since, so it does not bring the chat back.
        const stays = (again || drafted) && existed
        const since = base?.gone ? undefined : base
        out = await writeChat(store, kept, view, since, textsRef.current, at, stays)
      } catch (error) {
        if (kept.stands(id, at)) failed({ view, base, saved: existed, error }, again)
        else kept.skipped({ view, base, saved: existed, error }, at)
        return
      }
      if (out === SKIPPED) {
        return kept.skipped({ view, base, saved: existed, error: overtaken() }, at)
      }
      // Deleted in another tab: the chat stays on screen, and its next change saves it again.
      if (out === GONE) {
        goneRef.current = messages
        if (drafted && base && baseRef.current === base) {
          baseRef.current = deletedUnder(base, messages)
        }
        return kept.drop(id)
      }
      const { record, merged, mark } = out
      // A write may outlive the queue's limit: the screen may have been given a record since (this
      // chat anew, or another), or shows a new chat that has its own base by now.
      const moved = shownRef.current !== shown
      const open = agentRef.current.sessionId
      // Taking a message back shows nothing: drawing the record anew would take the message that
      // was just handed back off the screen. The next save here merges.
      const quiet = merged && withdrawal
      if (moved) took(view)
      else if (open === id || baseRef.current?.id !== open) {
        baseRef.current = quiet
          ? { id, store, known: base!.known, updatedAt: MERGE }
          : {
              id,
              store,
              known: new Set(merged ? record.messages : messages),
              updatedAt: record.updatedAt,
              mark,
            }
      }
      saved(id, again)
      await relist(id, record)
      // What was saved holds the other tab's turn too: show that.
      if (!merged || quiet || moved || agentRef.current.sessionId !== id) return
      const screen = agentRef.current
      // Never over a run that goes on here (`loadChat` stops it), nor over a view that has gone
      // on since: the next save merges, and the run's end reads what was written.
      if (!screen.isRunning && screen.messages.every((m) => messages.includes(m))) {
        return show(record, mark)
      }
      took(view)
      if (screen.isRunning) staleRef.current = id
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
    await relist(id, out.record)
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

  const saveNow = useCallback(async () => {
    // After the saves already asked for, and of what the screen shows now.
    await serially(async () => {
      // Found deleted elsewhere, and nothing said since: writing it again would bring it back.
      if (!enabledRef.current || goneRef.current === agentRef.current.messages) return
      await saveStep(agentRef.current.sessionId)
    })
    const none = await retrySave()
    const { messages, sessionId } = agentRef.current
    const base = baseOf(sessionId)
    // A chat deleted elsewhere stays on screen and is not written: there is nothing to wait for.
    const deleted = goneRef.current === messages || (!!base?.gone && !saidSince(messages, base))
    return none && (deleted || !unsavedHere(messages, sessionId))
  }, [serially, saveStep, retrySave])

  /** Open a chat whose save failed as this window has it (the stored one is older). */
  const showHeld = useCallback(
    ({ view, base, saved }: HeldSave) => {
      leaving(view.id)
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
    },
    [leaving],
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
        if (unsavedHere(agentRef.current.messages, id)) return saveStep(id)
        const record = await store.get(id).catch(() => undefined)
        // While it was read, a turn of this tab's may have settled here: saved, not replaced.
        if (!record || !settled()) return
        if (unsavedHere(agentRef.current.messages, id)) return saveStep(id)
        if (onlyTheFollowed(record, agentRef.current.messages)) return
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

  // Chats this window is deleting: `remove` sees to their memory itself.
  const removingRef = useRef(new Set<string>())

  /**
   * After a run here (`ran`), or once the chat was found deleted: gone from the store (deleted in
   * another window) and not brought back, the turn the run wrote into the agent's memory as it
   * ended goes too. Also a chat saved as it was answered, and deleted before its run was over.
   */
  const forgetIfGone = useCallback(
    async (id: string, ran: boolean) => {
      const base = baseRef.current?.id === id ? baseRef.current : undefined
      const { messages } = agentRef.current
      // Only a chat read or saved here can be a deleted one, and not once the person said more.
      if (!base || base.store !== store || !(ran || base.gone) || saidSince(messages, base)) return
      // Put back since: its memory stays (and stays too when the store cannot say). Looked, then
      // cleared: nothing is awaited between the two.
      await store.get(id).then(
        (found) =>
          found || removingRef.current.has(id) || baseRef.current !== base
            ? undefined
            : forget(id, chatTitle(messages, textsRef.current), store),
        () => {},
      )
    },
    [store, forget],
  )

  const remove = useCallback(
    async (id: string) => {
      const title =
        chatsRef.current.find((c) => c.id === id)?.title ?? kept.get(id)?.view.title ?? ''
      // A write of this chat under way ends first; one that never ends is not waited for.
      await kept.waited(id, WAIT_MS)
      // While it is under way no write of this chat starts; once deleted, none asked before is made.
      const done = kept.deleting(id, WAIT_MS)
      removingRef.current.add(id)
      try {
        await store.delete(id)
      } catch (error) {
        removingRef.current.delete(id)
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
      // A run of it under way here is stopped by the new chat, and may still write its turn.
      const forgotten = forget(id, title, store)
      if (id === agentRef.current.sessionId) {
        // Seen to above: leaving it is nothing more to look into.
        baseRef.current = undefined
        newChat()
      }
      removingRef.current.delete(id)
      await relist(id, undefined)
      await forgotten
    },
    [store, kept, stopRetry, newChat, refresh, relist, serially, saveStep, forget],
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
      const list = await store.list().catch(() => [] as ChatSummary[])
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
    // A burst of notices (a tab saving on every settled turn) is one read, ~100 ms after the last:
    // of the chats it names, or of the whole list (a clear, a store of another kind).
    let openSaved: string | undefined
    let all = false
    const named = new Set<string>()
    // Chats another tab is answering (`CHAT_DRAFT_NOTICE`): each is read alone, once - after that
    // a draft only moves its line, until the list is read again.
    const drafted = new Set<string>()
    const read = new Set<string>()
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
        if (current.remote?.running || answeredHere(current)) staleRef.current = key
        else if (!current.isRunning) void reread(key)
      },
    )
    return () => {
      active = false
      off()
    }
  }, [enabled, store, refresh, reread, draw, listed])

  // Save the open chat whenever its transcript settles (not on every streamed token).
  const { messages, totalUsage, sessionId, isRunning, remote } = agent
  // ...and while it is answered (drafts): when the message is sent, when something is asked or
  // said, what else is answered in its time, and when it goes to wait for another tab instead.
  const drafts = options.drafts ?? savesItself(store)
  const every = !drafts ? undefined : drafts === true ? DRAFT_EVERY_MS : drafts.intervalMs
  const progress =
    isRunning && every !== undefined
      ? (progressOf(messages) ?? (agent.sessionBusy ? { now: 'waiting', later: '' } : undefined))
      : undefined
  const now = progress && `${sessionId} ${progress.now}`
  const later = progress?.later
  useEffect(() => {
    if (!enabled || loading || now === undefined || every === undefined) return
    const write = () => {
      draftedRef.current = { now, at: Date.now(), took: draftedRef.current.took }
      const at = keptRef.current.now()
      void serially(() =>
        within(
          keptRef.current.turn(sessionId, () => writeDraft(sessionId, at)),
          WAIT_MS,
        ),
      ).catch(() => {})
    }
    const last = draftedRef.current
    const gap = Math.max(every, Math.min(DRAFT_MOST_MS, DRAFT_SLOWDOWN * last.took))
    // (At most the gap, also when the clock was set back meanwhile.)
    const wait = last.now === now ? Math.min(gap, last.at + gap - Date.now()) : 0
    if (wait <= 0) return write()
    // The one that waits takes what has come by then: nothing is left unwritten after a pause.
    const timer = setTimeout(write, wait)
    return () => clearTimeout(timer)
  }, [enabled, loading, now, later, every, sessionId, serially, writeDraft])
  // The answer is saved once it is in, not once its run is over (`answeredHere`). Once: what
  // changes after it is saved at the run's end, below.
  const answered = answeredHere(agent)
  useEffect(() => {
    if (!enabled || loading || !answered) return
    const at = keptRef.current.now()
    void serially(() => saveStep(sessionId, at)).catch(() => {})
  }, [enabled, loading, answered, sessionId, serially, saveStep])
  // The chat a run went on in since it was last looked into here (`forgetIfGone`).
  const ranRef = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!enabled || loading) return
    if (isRunning) {
      ranRef.current = sessionId
      return
    }
    const ran = ranRef.current === sessionId
    ranRef.current = undefined
    const after = () => forgetIfGone(sessionId, ran)
    // Another tab saved it while a run went on here: read it - this tab's own unsaved turn, if
    // any, saved first (`reread`).
    if (staleRef.current === sessionId) {
      staleRef.current = undefined
      void reread(sessionId)
        .then(after)
        .catch(() => {})
      return
    }
    // Nothing shown, and nothing saved as it was answered that would have to be taken back.
    if (messages.length === 0 && !baseRef.current?.drafts?.size) return
    const at = keptRef.current.now()
    void serially(() => saveStep(sessionId, at))
      .then(after)
      .catch(() => {})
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
    forgetIfGone,
  ])

  const search = useCallback<ChatSearchProvider>(
    (query, signal) => searchChats(store, query, signal),
    [store],
  )

  return {
    chats,
    currentId: sessionId,
    loading,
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
