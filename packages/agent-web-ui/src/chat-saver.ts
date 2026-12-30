import type { IUsage } from '@dudko.dev/agent-web'
import {
  ChatHistoryStore,
  chatTitle,
  draftKey,
  isDraft,
  mergeChatRecord,
  ownUnsaved,
  saveChat,
  unchangedSince,
  type AttachmentTexts,
  type ChatBase,
  type ChatMark,
  type ChatRecord,
  type ChatRecordStore,
} from './chat-history.js'
import { asLoaded } from './state.js'
import type { ChatMessage } from './types.js'
import {
  unsavedChatsOf,
  within,
  type HeldSave,
  type UnsavedChats,
  type Writing,
} from './unsaved-chats.js'

/**
 * The one writer of saved chats: the chat on screen and any other. It decides when a chat is
 * written (a draft while it is answered, once the answer is in, when the run is over, when it is
 * left), keeps a merge base per chat, holds what could not be saved, and never writes a chat again
 * after `forget` or anything at all after `freeze`. It has no UI: a view hands it what it shows.
 */

/** What the saver reads of a chat as a view shows it (`AgentControllerSnapshot` is one). */
export interface ChatView {
  /** The chat's id. */
  sessionId: string
  messages: ChatMessage[]
  totalUsage?: IUsage
  /** A run of this chat goes on, here or followed from another tab. */
  isRunning: boolean
  /** The run of it followed from another tab. */
  remote?: { running?: boolean }
  /** A run of this window's waits for the conversation. */
  sessionBusy?: unknown
  /** The message the run of this window's answers in. */
  runMessageId?: string
}

/** What a saver is made of. Every function is asked at the time it is needed. */
export interface ChatSaverHost {
  /** The chat on screen, as it now is. */
  screen: () => ChatView
  /** Show a chat in the screen's place (`loadChat`). */
  load: (chat: { sessionId: string; messages: ChatMessage[]; totalUsage?: IUsage }) => void
  /** The words of a title of attachments only. */
  texts?: () => AttachmentTexts | undefined
  /** The history is on (the default). While it is off nothing is written, as after `freeze`. */
  enabled?: () => boolean
  /**
   * Save while the answer is written too: how far apart at least (`{ intervalMs }`, `true` for
   * 3 s), or not at all (`false`). Default: on for a `ChatHistoryStore`, off for any other store.
   */
  drafts?: () => boolean | { intervalMs: number } | undefined
  /** A chat of `store` was written (`record`) or is gone (`undefined`): a list follows. */
  listed?: (store: ChatRecordStore, id: string, record: ChatRecord | undefined) => Promise<void>
  /** A draft was written: its line of a list follows. */
  drafted?: (record: ChatRecord) => void
  /** A save failed: told for every attempt. */
  failed?: (error: unknown, chatId: string) => void
  /** A chat is not being answered any more and its save was made. `ran`: a run of it went on. */
  settled?: (chatId: string, ran: boolean) => Promise<void> | void
}

/** How long after a failed save it is tried once more by itself. */
const RETRY_AFTER_MS = 5000
/** How long a write, and a delete, an open or a "try again" behind one, waits for a store. */
const WAIT_MS = 4000
/** Drafts: this far apart at least, and this many times what the last one took, up to the most. */
/** @internal for the controller too: what it says of a hidden chat comes as often as drafts do. */
export const DRAFT_EVERY_MS = 3000
const DRAFT_SLOWDOWN = 20
const DRAFT_MOST_MS = 30_000

/** `ChatBase.updatedAt` of a view that stands for no stored record: the next save merges. */
const MERGE = -1

/** A chat saved before that the store no longer has. */
const GONE = Symbol('gone')
/** A write that was overtaken: its chat deleted, or dropped with all the others. */
const SKIPPED = Symbol('skipped')
/** A write not made because the saver is frozen. */
const FROZEN = Symbol('frozen')
/** What the line says of an overtaken write that is held: no store failed it. */
const overtaken = () => new DOMException('the chat was not written', 'AbortError')
/** A store that has not answered within the limit, and what is said of its write. */
const UNANSWERED = Symbol('unanswered')
const noAnswer = () => new DOMException('the store did not answer', 'TimeoutError')

type Written = Awaited<ReturnType<typeof saveChat>>

/** What a view was last read or written as. */
type Base = ChatBase & {
  /** The store that has it (none: no store does). */
  store?: ChatRecordStore
  /** Found deleted elsewhere: written again only once the person says something in it. */
  gone?: boolean
  /** Of a chat found deleted: the runs whose words the store had. As such a run starts, nothing new. */
  had?: ReadonlySet<string>
}

/** A store, from the `use` that named it to the next: what a save is asked of. */
interface Into {
  readonly store: ChatRecordStore
  readonly kept: UnsavedChats
  /** Set once another store is used: the base each chat had of this one. */
  bases?: Map<string, Base>
}

/** One save as it was asked: of which store, when (on its clock), and of what. */
interface Ask {
  id: string
  into: Into
  at: number
  /** The chat as it then was: what is written if another store is used before its turn. */
  view: ChatView | undefined
  /** The store was saved to while answers are written. */
  drafts: boolean
}

interface Deleting {
  store: ChatRecordStore
  last?: { view: ChatRecord; at: number }
}

interface ChatState {
  base?: Base
  /** The transcript a write was last asked with, and the store it was first asked of. */
  asked?: { messages: ChatMessage[]; store: ChatRecordStore }
  createdAt?: number
  /** A chat that is not on screen, as it was last handed over. */
  view?: ChatView
  /** Its host hands every change of it over (`update`): kept until `release`. */
  followed?: boolean
  /** What was last handed to a write, and to which store. */
  handed?: { messages: ChatMessage[]; store: ChatRecordStore }
  /** The very messages a save last found deleted elsewhere: nothing of them is left to write. */
  gone?: ChatMessage[]
  /** How many times the screen was given this chat anew. */
  shown: number
  /** The message of the turn last saved while it was answered. */
  sent?: ChatMessage
  /** The transcript as the last draft wrote it. */
  written?: ChatMessage[]
  /** What the drafts were last scheduled for, the last one made, and the one waiting. */
  trigger?: string
  drafted?: { key: string; at: number }
  timer?: ReturnType<typeof setTimeout>
  answered?: boolean
  /** Over once the host was told of the run's end (`settled`). */
  telling?: Promise<void>
  /** The transcript last heard of, on screen or as it was left. */
  latest?: ChatMessage[]
  seen?: Pick<ChatView, 'isRunning' | 'remote' | 'messages' | 'totalUsage'>
  ran?: boolean
}

/**
 * The base of a chat whose state was let go. Its saved messages are held weakly: it keeps no
 * message alive, and one handed over again is still known as saved.
 */
interface Shelved {
  known: WeakSet<ChatMessage>
  store?: ChatRecordStore
  drafts?: ChatBase['drafts']
  draftKeys?: ChatBase['draftKeys']
  gone?: boolean
  had?: Base['had']
  createdAt?: number
  /** The base itself, for `sameSince`. */
  was: WeakRef<Base>
}

/** A `ChatHistoryStore` whose `save` is its own: written in one transaction with the delete check. */
const savesItself = (store: ChatRecordStore): store is ChatHistoryStore =>
  store instanceof ChatHistoryStore && store.save === ChatHistoryStore.prototype.save

/** Whether a write may still be made, asked as late as the store allows. */
interface Halt {
  /** `freeze` was called: nothing is written, also not what a store was already asked. */
  frozen: () => boolean
  /** Frozen, or the history is off: nothing more is begun. */
  off: () => boolean
}

const WRITING: Halt = { frozen: () => false, off: () => false }

/** What `answer` settles with, or `UNANSWERED` once `ms` are over. */
const answerWithin = <T>(answer: Promise<T>, ms: number): Promise<T | typeof UNANSWERED> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms, UNANSWERED)
    answer.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })

/** The stored chat: `undefined` also when the store cannot read it. */
const readChat = (store: ChatRecordStore, id: string) =>
  store.get(id).catch((): undefined => undefined)

/** What `writeChat` asks the store for. */
const askStore = async (
  store: ChatRecordStore,
  kept: UnsavedChats,
  view: ChatRecord,
  base: ChatBase | undefined,
  texts: AttachmentTexts | undefined,
  at: number,
  existing: boolean,
  halt: Halt,
  writing: Writing,
): Promise<Written | typeof GONE | typeof SKIPPED | typeof FROZEN> => {
  if (savesItself(store)) {
    let not: typeof GONE | typeof SKIPPED | typeof FROZEN | undefined
    let merged = false
    try {
      const record = await store.putMerged(
        view.id,
        (stored) => {
          if (stored) kept.found(view.id)
          not = halt.frozen()
            ? FROZEN
            : writing.newer || !kept.stands(view.id, at)
              ? SKIPPED
              : existing && !stored
                ? GONE
                : undefined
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
  if (existing) {
    if ((await store.get(view.id)) === undefined) return GONE
    kept.found(view.id)
  }
  if (writing.newer || !kept.wanted(view.id, at)) return SKIPPED
  if (halt.off()) return FROZEN
  return saveChat(store, view, base, texts)
}

/**
 * One write of a chat, asked at `at`; nothing here deletes. A record that was saved before and is
 * not there any more was deleted by someone, and an `existing` one is not brought back.
 *
 * `ChatHistoryStore` is asked inside the write's own transaction. IndexedDB runs readwrite
 * transactions on one store in the order they were made: a write made before a delete cannot land
 * after it, and one made later sees that it was deleted. A store of another kind is asked right
 * before the write; one under way when the chat is deleted may land all the same, and the chat is
 * listed again.
 *
 * A store that has not answered after `WAIT_MS` has failed the write: that is thrown, and the chat's
 * next write goes. It may answer all the same. A write it is still to be asked for is not made once
 * a newer one was begun; one that lands after a newer one is followed by that one again. Only a
 * write that is still the chat's latest is told to `landed`.
 */
const writeChat = async (
  store: ChatRecordStore,
  kept: UnsavedChats,
  view: ChatRecord,
  base: ChatBase | undefined,
  texts: AttachmentTexts | undefined,
  at: number,
  existing: boolean,
  halt: Halt = WRITING,
  landed?: (written: Written) => unknown,
): Promise<Written | typeof GONE | typeof SKIPPED | typeof FROZEN> => {
  // A delete under way is waited for: how it ends decides whether this is written.
  if (!savesItself(store)) await kept.over(view.id)
  const writing = kept.begin(view, at)
  const made = askStore(store, kept, view, base, texts, at, existing, halt, writing)
  void made.then(writing.end, writing.end)
  const out = await answerWithin(made, WAIT_MS)
  if (out !== UNANSWERED) return out
  void made
    .then(
      async (late) => {
        // Not written after all.
        if (typeof late !== 'object') return
        const { newer } = writing
        if (newer && !sameMessages(newer.view.messages, view.messages)) {
          await writeAgain(store, kept, newer, texts, halt)
        } else await landed?.(late)
      },
      (error: unknown) => {
        // What it failed with says more than that it took long - unless a newer one was begun.
        if (writing.newer) return
        const held = kept.get(view.id)
        if (held?.view === view) kept.hold({ ...held, error })
      },
    )
    .catch((error: unknown) => console.warn('[agent-web-ui] after a late write:', error))
  throw noAnswer()
}

/**
 * A write of a chat made again: an older one the store had not answered landed after it, and put
 * its older copy of the turns in the place of the newer ones.
 */
const writeAgain = (
  store: ChatRecordStore,
  kept: UnsavedChats,
  { view, at }: NonNullable<Writing['newer']>,
  texts: AttachmentTexts | undefined,
  halt: Halt,
): Promise<void> =>
  kept.turn(view.id, async () => {
    if (!kept.stands(view.id, at)) return
    let base: ChatBase | undefined
    try {
      const stored = await answerWithin(store.get(view.id), WAIT_MS)
      if (stored === UNANSWERED) throw noAnswer()
      // A store that merges puts a turn in the place of its older copy by its run. A message with
      // no run is added only if it is not there.
      const there = new Set(stored?.messages.map(draftKey))
      const known = view.messages.filter((m) => !m.runId && there.has(draftKey(m)))
      base = { known: new Set(known), updatedAt: MERGE }
      const again = { ...view, updatedAt: Date.now() }
      const out = await writeChat(store, kept, again, base, texts, at, true, halt)
      if (typeof out === 'object' && kept.get(view.id)?.view === view) kept.drop(view.id)
    } catch (error) {
      if (kept.stands(view.id, at)) kept.hold({ view, base, saved: true, error })
    }
  })

/**
 * Try every chat of `store` that could not be saved once more, with no chat screen open: what a
 * page does before it loads itself again from a screen that has none. A chat written is let go of,
 * one that fails again stays held (with its new error), and a delete wins as it does in the saver.
 * `texts`: the words a title of attachments only is said with. A write that does not end is waited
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
        const { view, base, saved } = held
        const out = await writeChat(store, kept, view, base, texts, at, saved, WRITING, () => {
          if (kept.get(id)?.view === view) kept.drop(id)
        })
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

/**
 * How far the answer being written here has come. A new value is a new draft: a new `now` - the
 * turn, what the person said to it, a request for consent - at once; a new `later` - a step or a
 * tool call finished, a request answered - when its time comes. `undefined` while no answer of
 * this window's is written.
 *
 * @internal for the controller too: it says at once of a hidden chat what is written at once.
 */
export const progressOf = (messages: ChatMessage[]): { now: string; later: string } | undefined => {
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
const answeredHere = (view: ChatView): boolean =>
  view.isRunning &&
  !view.remote?.running &&
  !view.sessionBusy &&
  progressOf(view.messages) === undefined &&
  view.messages.some((m) => m.id === view.runMessageId && !m.remote)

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
 * What a view goes by once a chat it was saving as it was answered turns out deleted: nothing of
 * what it shows is written again. Only what the person says afterwards brings the chat back
 * (`saidSince`) - the run that was under way when it was deleted does not.
 */
const deletedUnder = (base: Base, messages: ChatMessage[]): Base => ({
  ...base,
  gone: true,
  had: runsSaid(messages.filter((m) => base.known.has(m) || base.drafts?.has(m.id))),
  drafts: undefined,
  draftKeys: undefined,
  mark: undefined,
  known: new Set(messages),
})

/** The runs the person's messages among `messages` started. */
const runsSaid = (messages: ChatMessage[]): Set<string> => {
  const runs = new Set<string>()
  for (const m of messages) if (m.role === 'user' && m.runId) runs.add(m.runId)
  return runs
}

/**
 * The person said something in `messages` that is not among `known`. A run that starts builds its
 * message anew (`run.start`): the words of the runs in `had` were said before.
 */
const saidSince = (
  messages: ChatMessage[],
  known: { has(m: ChatMessage): boolean },
  had?: ReadonlySet<string>,
): boolean =>
  messages.some(
    (m) => m.role === 'user' && !m.remote && !known.has(m) && !(m.runId && had?.has(m.runId)),
  )

export class ChatSaver {
  private readonly host: ChatSaverHost
  private into: Into
  private readonly chats = new Map<string, ChatState>()
  private readonly shelved = new Map<string, Shelved>()
  // The writes and reads of the chat on screen, one at a time and in order: each looks at the view
  // and the base when its turn comes, never at what they were when it was asked for.
  private queue: Promise<unknown> = Promise.resolve()
  /** The chat the screen was last updated with. */
  private onScreen: string | undefined
  // A record was handed to the screen and it does not show it yet: the messages shown until then
  // are what it showed BEFORE - not a change to save, nor unsaved (saved over the record being
  // loaded, they would drop what it holds). The array of then; any new one ends it.
  private handingOver: ChatMessage[] | undefined
  /** Another tab saved the chat on screen while something ran in it: read it once that is over. */
  private stale: string | undefined
  /**
   * Chats deleted here: the runs their view held then, and what it held when it was first seen
   * after - weakly: a deleted chat keeps no message alive.
   */
  private readonly deleted = new Map<
    string,
    { had: ReadonlySet<string>; messages?: WeakSet<ChatMessage> }
  >()
  private readonly retries = new Map<string, ReturnType<typeof setTimeout>>()
  /** How long the last draft's write took. */
  private took = 0
  private frozen = 0
  /** Chats a write was not made of while frozen, as they then were. */
  private readonly missed = new Map<string, ChatView>()
  /** The bases of each store used before, as it was left: what it has, should it be used again. */
  private readonly bases = new WeakMap<ChatRecordStore, Map<string, Base>>()
  /** Chats a store has not answered a delete of (`withdraw`), with what was written since. */
  private readonly deleting = new Map<string, Deleting>()
  /** How many times a chat, or a new one, was asked for: only the last one asked is shown. */
  private opens = 0
  private started = false
  private stopped = false
  private unfollow: (() => void) | undefined

  constructor(store: ChatRecordStore, host: ChatSaverHost) {
    this.into = { store, kept: unsavedChatsOf(store) }
    this.host = host
  }

  private get current(): ChatRecordStore {
    return this.into.store
  }

  private get kept(): UnsavedChats {
    return this.into.kept
  }

  /** Nothing may be written now. */
  private get off(): boolean {
    return this.frozen > 0 || this.host.enabled?.() === false
  }

  private readonly halt: Halt = { frozen: () => this.frozen > 0, off: () => this.off }

  // ── its life ───────────────────────────────────────────────────────────────

  /** Another store from now on. What was asked of the one before is left to it. */
  use(store: ChatRecordStore): void {
    if (store === this.current) return
    this.stopTimers()
    // The writes asked of the one before go on from what that one has.
    // (A chat only the other store took since keeps the base it had of this one.)
    const bases = this.bases.get(this.current) ?? new Map<string, Base>()
    for (const [id, { base }] of this.chats) {
      if (base && (!base.store || base.store === this.current)) bases.set(id, base)
    }
    this.bases.set(this.current, bases)
    this.into.bases = bases
    this.into = { store, kept: unsavedChatsOf(store) }
    // What was not written while frozen was for the one before.
    this.missed.clear()
    this.onScreen = undefined
    if (this.started) this.follow()
  }

  /** Begin (or begin again after `stop`): a held write that counts again is tried. */
  start(): void {
    this.started = true
    this.stopped = false
    this.follow()
  }

  /** The view is gone: no timer is left and none is made. Writes under way end by themselves. */
  stop(): void {
    this.started = false
    this.stopped = true
    this.stopTimers()
    this.onScreen = undefined
    this.unfollow?.()
    this.unfollow = undefined
  }

  private follow(): void {
    this.unfollow?.()
    this.unfollow = this.kept.onRetry((id) => void this.retry(id).catch(() => {}))
  }

  private stopTimers(): void {
    this.stopRetries()
    for (const state of this.chats.values()) this.stopDraft(state)
  }

  /**
   * No failed save is tried by itself again until a new attempt fails.
   *
   * @internal for the React hook.
   */
  stopRetries(): void {
    for (const timer of this.retries.values()) clearTimeout(timer)
    this.retries.clear()
  }

  /** Resolves when the writes under way are over, or after a while: one may never end. */
  waited(): Promise<void> {
    return this.kept.waited(undefined, WAIT_MS)
  }

  /**
   * Nothing is written from now on, nor anything already asked: a restore from a backup, a wipe, a
   * sign-out. A write a store is making is past stopping. What could not be saved is still
   * reported. Returns what takes it back, for one that did not happen: what was not written then is
   * written after all.
   */
  freeze(): () => void {
    this.frozen += 1
    this.stopTimers()
    this.onScreen = undefined
    let over = false
    return () => {
      if (over) return
      over = true
      this.frozen -= 1
      if (this.frozen === 0) this.thawed()
    }
  }

  private thawed(): void {
    const missed = [...this.missed]
    this.missed.clear()
    for (const [id, then] of missed) {
      const screen = this.host.screen()
      const shown = screen.sessionId === id
      const view = shown ? screen : (this.chats.get(id)?.view ?? then)
      // (A chat let go of since it was missed is taken up again, with what it knew as saved.)
      const state = this.state(id, view.messages)
      state.seen = state.answered = state.trigger = undefined
      const ask = this.ask(id, view)
      // The screen's is read when its turn comes; any other is written as it was handed over.
      const left = shown && !this.stopped ? undefined : view
      const write = () =>
        ask.into.kept.turn(id, () =>
          left ? this.writeLeft(ask, left) : this.writeOpen(ask, false),
        )
      // A view that is gone waits for nothing and starts no timer.
      if (this.stopped) void write().catch(() => {})
      else void this.ordered(id, () => within(write(), WAIT_MS)).catch(() => {})
      if (!shown && !state.followed) this.forgetState(id, state)
    }
  }

  /**
   * `view` is not written because the saver is frozen: kept, as it is now, for the thaw. With the
   * history off nothing of it is kept.
   */
  private miss(id: string, view: ChatView | undefined): void {
    if (!view || this.frozen === 0 || this.host.enabled?.() === false) return
    this.missed.set(id, view)
  }

  /** `miss` by a write asked before: what was handed over since is newer, and stays. */
  private missWrite(id: string, view: ChatView | undefined): void {
    if (!this.missed.has(id)) this.miss(id, view)
  }

  /** A save of the chat `id` (`view`: what is now shown of it), asked now. */
  private ask(id: string, view: ChatView | undefined = this.viewOf(id)): Ask {
    const { into } = this
    const state = this.chats.get(id)
    // The store a transcript was first asked of keeps it: one used since does not get it too.
    if (state && view && state.asked?.messages !== view.messages) {
      state.asked = { messages: view.messages, store: into.store }
    }
    return { id, into, view, at: into.kept.now(), drafts: this.every() !== undefined }
  }

  /** `next` takes the place of `was` as the base of the chat `id` in the store of `into`. */
  private replaceBase(into: Into, id: string, was: Base | undefined, next: Base): void {
    into.bases?.set(id, next)
    const state = this.chats.get(id)
    if (state && state.base === was) state.base = next
  }

  // ── what a view says ───────────────────────────────────────────────────────

  /** The state of the chat `id`; `messages`: what is now handed over of it. */
  private state(id: string, messages?: ChatMessage[]): ChatState {
    let state = this.chats.get(id)
    if (state) return state
    this.chats.set(id, (state = { shown: 0 }))
    const shelf = this.shelved.get(id)
    if (shelf && messages) {
      this.shelved.delete(id)
      state.createdAt = shelf.createdAt
      state.base = {
        store: shelf.store,
        known: new Set(messages.filter((m) => shelf.known.has(m))),
        // What is stored may hold more than this: the next save merges.
        updatedAt: MERGE,
        drafts: shelf.drafts,
        draftKeys: shelf.draftKeys,
        gone: shelf.gone,
        had: shelf.had,
      }
    }
    return state
  }

  /** The chat `id` as it is now: the screen's, or what was last handed over of it. */
  private viewOf(id: string): ChatView | undefined {
    const screen = this.host.screen()
    return screen.sessionId === id ? screen : this.chats.get(id)?.view
  }

  /** Run `task` in the screen's order, when `id` is the chat on screen. */
  private ordered<T>(id: string, task: () => Promise<T>): Promise<T> {
    return this.host.screen().sessionId === id ? this.serially(task) : task()
  }

  /**
   * `task` after the reads and writes of the screen's chat asked for before it.
   *
   * @internal for the React hook.
   */
  serially<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task)
    this.queue = next.catch(() => {})
    return next
  }

  /**
   * There is no screen to save for now (the list is being read, the history is off): the next
   * `update` saves as the first one does.
   *
   * @internal for the React hook.
   */
  idle(): void {
    if (this.onScreen === undefined) return
    const state = this.chats.get(this.onScreen)
    if (state) this.stopDraft(state)
    this.onScreen = undefined
  }

  private stopDraft(state: ChatState): void {
    clearTimeout(state.timer)
    state.timer = undefined
    state.trigger = undefined
  }

  /**
   * A chat changed: the screen's (the default), or one that is not shown - then its host calls
   * this for every change of it, and `release` once it holds it no more. What is written and when
   * is decided here.
   */
  update(view: ChatView = this.host.screen()): void {
    const id = view.sessionId
    const shown = this.host.screen().sessionId === id
    const state = this.state(id, view.messages)
    if (shown) {
      state.view = undefined
      if (this.onScreen !== id) {
        this.onScreen = id
        state.seen = state.answered = state.trigger = undefined
        this.letGo(id)
      }
    } else {
      state.view = view
      state.followed = true
    }
    if (this.off) {
      this.miss(id, view)
      return
    }
    this.schedule(id, state, view)
    const answered = answeredHere(view)
    if (answered && state.answered !== true) {
      const ask = this.ask(id, view)
      void this.ordered(id, () => this.saveStep(ask)).catch(() => {})
    }
    state.answered = answered
    this.settle(id, state, view)
  }

  /** The draft the view asks for, now or in its time. */
  private schedule(id: string, state: ChatState, view: ChatView): void {
    // A view that is gone starts no timer.
    const every = this.stopped ? undefined : this.every()
    const progress =
      view.isRunning && every !== undefined
        ? (progressOf(view.messages) ??
          (view.sessionBusy ? { now: 'waiting', later: '' } : undefined))
        : undefined
    const trigger = progress && `${every}\n${progress.now}\n${progress.later}`
    if (trigger === state.trigger) return
    this.stopDraft(state)
    state.trigger = trigger
    if (!progress || every === undefined) return
    const key = progress.now
    const write = () => {
      state.timer = undefined
      state.drafted = { key, at: Date.now() }
      const ask = this.ask(id)
      void this.ordered(id, () =>
        within(
          ask.into.kept.turn(id, () => this.writeDraft(ask)),
          WAIT_MS,
        ),
      ).catch(() => {})
    }
    const last = state.drafted
    const gap = Math.max(every, Math.min(DRAFT_MOST_MS, DRAFT_SLOWDOWN * this.took))
    // (At most the gap, also when the clock was set back meanwhile.)
    const wait = last?.key === key ? Math.min(gap, last.at + gap - Date.now()) : 0
    if (wait <= 0) return write()
    // The one that waits takes what has come by then: nothing is left unwritten after a pause.
    state.timer = setTimeout(write, wait)
  }

  /**
   * A draft of each of these chats whose answer is being written, not waiting for its time. It
   * takes the chat's turn (the screen's place in the queue) now, so that what `saveNow` asks
   * after it comes after it.
   */
  private draftNow(ids: string[]): void {
    if (this.off || this.every() === undefined) return
    for (const id of ids) {
      const state = this.chats.get(id)
      const view = this.viewOf(id)
      if (!state || !view?.isRunning || view.remote?.running || answeredHere(view)) continue
      if (state.written === view.messages) continue
      this.stopDraft(state)
      state.drafted = { key: progressOf(view.messages)?.now ?? '', at: Date.now() }
      const ask = this.ask(id, view)
      void this.ordered(id, () =>
        within(
          ask.into.kept.turn(id, () => this.writeDraft(ask)),
          WAIT_MS,
        ),
      ).catch(() => {})
    }
  }

  private every(): number | undefined {
    const drafts = this.host.drafts?.() ?? savesItself(this.current)
    return !drafts ? undefined : drafts === true ? DRAFT_EVERY_MS : drafts.intervalMs
  }

  /** A change of a chat that no run of goes on in: saved, or read again if it is stale. */
  private settle(id: string, state: ChatState, view: ChatView): void {
    const { isRunning, remote, messages, totalUsage } = view
    state.latest = messages
    const seen = state.seen
    if (
      seen &&
      seen.isRunning === isRunning &&
      seen.remote === remote &&
      seen.messages === messages &&
      seen.totalUsage === totalUsage
    ) {
      return
    }
    state.seen = { isRunning, remote, messages, totalUsage }
    if (isRunning) {
      state.ran = true
      return
    }
    const ran = state.ran === true
    state.ran = false
    const after = () => this.host.settled?.(id, ran)
    // Another tab saved it while a run went on here: read it - this tab's own unsaved turn, if
    // any, saved first (`reread`).
    if (this.stale === id) {
      this.stale = undefined
      void this.reread(id)
        .then(after)
        .catch(() => {})
      return
    }
    // Nothing shown, and nothing saved as it was answered that would have to be taken back.
    if (messages.length === 0 && !state.base?.drafts?.size) return
    const ask = this.ask(id, view)
    state.telling = this.ordered(id, () => this.saveStep(ask))
      .then(() => void Promise.resolve(after()).catch(() => {}))
      .catch(() => {})
  }

  // ── what a view asks ───────────────────────────────────────────────────────

  /**
   * The screen is about to show another chat: what is unwritten of this one is written, as it is
   * now. Resolves once that write is over (a new chat has its row then).
   */
  leave(): Promise<void> {
    this.opens += 1
    return this.writeOnLeaving()
  }

  private writeOnLeaving(): Promise<void> {
    const view = this.host.screen()
    const id = view.sessionId
    const state = this.chats.get(id)
    if (state) this.stopDraft(state)
    if (this.isHandingOver() || !this.unwritten(id, view)) return Promise.resolve()
    // With the history off nothing of the chat left is kept.
    if (this.host.enabled?.() === false) return Promise.resolve()
    const own = this.state(id, view.messages)
    own.view = view
    own.latest = view.messages
    if (this.off) {
      this.miss(id, view)
      return Promise.resolve()
    }
    const ask = this.ask(id, view)
    return ask.into.kept.turn(id, () => this.writeLeft(ask, view))
  }

  /**
   * Write a chat the screen had (`view`). While it is answered: a draft, or - for a store saved to
   * without drafts - what of it is finished, the question and not the answer being written. That
   * answer ends with what the screen shows next, so nothing else would keep the question.
   */
  private async writeLeft(ask: Ask, view: ChatView): Promise<void> {
    if (!view.isRunning || answeredHere(view)) return this.writeOpen(ask, false, view)
    if (ask.drafts) return this.writeDraft(ask, view)
    const messages = view.messages.filter((m) => !m.pending || m.remote)
    return this.writeOpen(ask, false, { ...view, messages, isRunning: false })
  }

  /** The screen shows the chat `id` with what the store does not have yet: a run of this tab's. */
  private aheadOnScreen(id: string): boolean {
    const view = this.host.screen()
    const { sessionId, messages, remote, isRunning } = view
    if (sessionId !== id || remote || messages.length === 0) return false
    if (this.stale === id || this.isHandingOver() || this.blocked(id, messages)) return false
    return isRunning || this.unwritten(id, view)
  }

  /** `view` holds something no write has taken. */
  private unwritten(id: string, view: ChatView): boolean {
    const state = this.chats.get(id)
    const base = state?.base
    if (this.blocked(id, view.messages)) return false
    const drafted = !!base?.drafts?.size
    if (view.messages.length === 0) return drafted
    if (view.isRunning && !answeredHere(view)) return state?.written !== view.messages
    if (state?.handed?.messages === view.messages) return false
    if (!drafted && unchangedSince(view.messages, base)) return false
    return !view.remote || drafted || ownUnsaved(view.messages, base)
  }

  /**
   * What `view` shows (the default: the screen's) is what the store holds: there is nothing of it to
   * write. For a chat whose messages are given anew - a hidden one the host read again - which
   * would otherwise be saved a second time, as messages of this window's.
   */
  read(view: ChatView = this.host.screen()): void {
    const id = view.sessionId
    // Shown from what was not written while frozen (`open`): it still is to be written.
    if (this.missed.has(id)) return
    const state = this.state(id)
    this.stopDraft(state)
    this.shelved.delete(id)
    this.deleted.delete(id)
    if (this.stale === id) this.stale = undefined
    state.shown += 1
    state.view = this.host.screen().sessionId === id ? undefined : view
    state.seen = state.gone = state.written = state.handed = state.asked = undefined
    const held = this.kept.get(id)
    state.base = {
      store: held && !held.saved ? undefined : this.current,
      known: new Set(view.messages),
      // No record says this: what else the store holds is kept by the next save.
      updatedAt: MERGE,
    }
  }

  /** The host holds the chat `id` (not on screen) no more. */
  release(id: string): void {
    const state = this.chats.get(id)
    if (!state) return
    state.followed = false
    this.forgetState(id, state)
  }

  /** Let a chat's state go once nothing asked for before still needs it. */
  private forgetState(id: string, state: ChatState): void {
    const shown = state.shown
    // Of the end told of until now: one that ends later queues its save behind this.
    const { telling } = state
    void this.serially(async () => {
      void this.kept.turn(id, async () => {
        // The host looks at the chat as it is told (`mayBeGone`): told first, let go of then.
        await telling
        if (this.chats.get(id) !== state || state.shown !== shown || state.followed) return
        if (this.host.screen().sessionId === id) return
        this.stopDraft(state)
        this.chats.delete(id)
        const base = state.base
        if (!base) return
        const { store, drafts, draftKeys, gone, had } = base
        const known = new WeakSet(base.known)
        this.shelved.set(id, {
          known,
          store,
          drafts,
          draftKeys,
          gone,
          had,
          createdAt: state.createdAt,
          was: new WeakRef(base),
        })
      })
    }).catch(() => {})
  }

  private isHandingOver(): boolean {
    if (this.handingOver && this.host.screen().messages !== this.handingOver) {
      this.handingOver = undefined
    }
    return this.handingOver !== undefined
  }

  /**
   * Another tab's run of the chat on screen goes on, or ran: read what it saved once it is over.
   *
   * @internal for the React hook.
   */
  markStale(id: string): void {
    this.stale = id
  }

  /**
   * The answer of the screen's run is in and the run is not over (`saved` already).
   *
   * @internal for the React hook.
   */
  get answered(): boolean {
    return answeredHere(this.host.screen())
  }

  /**
   * A deleted chat is written again only once the person says something more in it: no late write
   * of a run it had brings it back.
   */
  private blocked(id: string, messages: ChatMessage[]): boolean {
    const deleted = this.deleted.get(id)
    if (!deleted) return false
    deleted.messages ??= new WeakSet(messages)
    if (!saidSince(messages, deleted.messages, deleted.had)) return true
    this.deleted.delete(id)
    return false
  }

  /**
   * Show a record read or written (the very objects: showing them is no change). `mark`: what the
   * store handed out with it, given back with the next save (`ChatBase.mark`).
   *
   * @internal for the React hook.
   */
  show(record: ChatRecord, mark: ChatMark | undefined): void {
    const screen = this.host.screen()
    if (screen.sessionId !== record.id) void this.writeOnLeaving()
    const state = this.state(record.id)
    state.shown += 1
    state.createdAt = record.createdAt
    state.view = undefined
    this.deleted.delete(record.id)
    // A turn followed here from the tab that runs it, and saved there only as far as it had come:
    // the copy on the screen is the fuller one, and stays.
    const followed = new Map(
      screen.messages.filter((m) => m.remote && m.runId).map((m) => [`${m.role} ${m.runId}`, m]),
    )
    // What is shown is what is known: an answer saved while it was written is shown as interrupted,
    // and that is no change of this window's to save.
    const messages = record.messages.map((m) =>
      asLoaded((m.pending && followed.get(`${m.role} ${m.runId}`)) || m),
    )
    this.hand(screen, {
      sessionId: record.id,
      messages,
      totalUsage: record.totalUsage,
    })
    this.rebase(record.id, {
      store: this.current,
      known: new Set(messages),
      updatedAt: record.updatedAt,
      mark,
    })
    this.letGo(record.id)
  }

  /**
   * Show a chat whose save failed as this window has it (the stored one is older).
   *
   * @internal for the React hook.
   */
  showHeld({ view, base, saved }: HeldSave): void {
    const screen = this.host.screen()
    if (screen.sessionId !== view.id) void this.writeOnLeaving()
    const state = this.state(view.id)
    state.shown += 1
    state.createdAt = view.createdAt
    state.view = undefined
    this.deleted.delete(view.id)
    // (Held as it was answered: shown as interrupted, as one that was stored is.)
    const messages = view.messages.map(asLoaded)
    this.hand(screen, { sessionId: view.id, messages, totalUsage: view.totalUsage })
    if (base) this.rebase(view.id, { ...base, store: saved ? this.current : undefined })
    else state.base = undefined
    this.letGo(view.id)
  }

  /** Show a chat not written while frozen as it was then: what is stored of it is older. */
  private showMissed({ sessionId: id, messages: then, totalUsage }: ChatView): void {
    const screen = this.host.screen()
    void this.writeOnLeaving()
    const messages = then.map(asLoaded)
    const state = this.state(id, messages)
    state.shown += 1
    state.view = undefined
    this.hand(screen, { sessionId: id, messages, totalUsage })
    this.letGo(id)
  }

  private showFollowed({ sessionId: id, messages, totalUsage }: ChatView): void {
    const screen = this.host.screen()
    void this.writeOnLeaving()
    const state = this.state(id)
    state.view = undefined
    this.hand(screen, { sessionId: id, messages, totalUsage })
    this.letGo(id)
  }

  private hand(screen: ChatView, chat: Parameters<ChatSaverHost['load']>[0]): void {
    this.handingOver ??= screen.messages
    this.host.load(chat)
  }

  /** The base of the chat `id`. The screen's new one lets those of the chats it left go. */
  private rebase(id: string, base: Base): void {
    const state = this.state(id)
    this.shelved.delete(id)
    state.base = base
    if (this.host.screen().sessionId === id) this.letGo(id)
  }

  /**
   * The screen is for `id` now: the chats left for it need no state (what of them is saved is
   * remembered, `forgetState`). A host whose `screen()` follows `load` later still shows the one
   * left, which stays until it does.
   */
  private letGo(id: string): void {
    for (const [other, left] of this.chats) {
      if (other !== id && !left.followed) this.forgetState(other, left)
    }
  }

  /**
   * Open a saved chat: as this window has it while it could not be saved, else as it is stored.
   * `false` when nothing was opened: no chat of that id is saved (`onMissing` is called then -
   * one deleted elsewhere may still be listed), or a newer request (`open`, `leave`) passed this
   * one over.
   */
  async open(id: string, how: { onMissing?: () => void } = {}): Promise<boolean> {
    const { into } = this
    const asked = into.kept.now()
    const mine = ++this.opens
    // On the screen already, and further than the store: read from there, it would go back.
    if (this.aheadOnScreen(id)) return true
    // Another chat, or a new one, was asked for since: that one is shown.
    const passedOver = () => mine !== this.opens
    const from = this.host.screen()
    let late: ReturnType<typeof readChat> | undefined
    const opened = await this.serially(async () => {
      if (passedOver()) return false
      // (A store used since: its chats are not put on the screen - checked after each wait.)
      const { store, kept } = into
      // One its host still holds (`update`) is further than the store: shown as the host has it,
      // and what the saver knows of it stays.
      const live = this.chats.get(id)
      if (live?.followed && live.view) {
        this.showFollowed(live.view)
        return true
      }
      const missed = this.missed.get(id)
      if (missed) {
        if (this.host.screen().sessionId !== id) this.showMissed(missed)
        return true
      }
      if (kept.get(id)) {
        // Open already: what shows is what there is to save.
        if (this.host.screen().sessionId === id) return true
        const ask = this.ask(id)
        await within(
          kept.turn(id, () => this.retryHeld(ask)),
          WAIT_MS,
        )
        if (into !== this.into || passedOver()) return false
        const held = kept.get(id)
        if (held) {
          this.showHeld(held)
          return true
        }
      }
      // A write of this chat under way (from a view that was left) ends first.
      await kept.waited(id, WAIT_MS)
      const reading = readChat(store, id)
      const record = await answerWithin(reading, WAIT_MS)
      if (into !== this.into || passedOver()) return false
      // (Deleted since it was asked for.)
      if (!kept.stands(id, asked)) {
        how.onMissing?.()
        return false
      }
      if (record === UNANSWERED) {
        late = reading
        return false
      }
      if (record) this.show(record, record.mark)
      else how.onMissing?.()
      return Boolean(record)
    })
    if (!late) return opened
    // A store that takes its time holds up no save of the chat on screen. The chat is shown when it
    // comes, unless the person has gone on meanwhile.
    const record = await late
    return this.serially(async () => {
      if (into !== this.into || this.stopped || this.host.enabled?.() === false) return false
      if (passedOver()) return false
      if (!record || !into.kept.stands(id, asked)) {
        how.onMissing?.()
        return false
      }
      const screen = this.host.screen()
      if (screen.isRunning) return false
      if (screen.sessionId !== from.sessionId || screen.messages !== from.messages) return false
      this.show(record, record.mark)
      return true
    })
  }

  /**
   * Read the chat on screen again (another tab saved it). Never over this tab's own unsaved
   * messages: those are saved first - merged onto that tab's record, which is then shown.
   */
  reread(id: string): Promise<void> {
    const { into } = this
    return this.serially(async () => {
      const settled = () => {
        const view = this.host.screen()
        if (into !== this.into || view.sessionId !== id) return false
        // A followed run: read once it is over. A run of this tab's: its save merges.
        if (view.isRunning) {
          if (view.remote?.running) this.stale = id
          return false
        }
        return true
      }
      if (!settled()) return
      if (this.unsavedHere(this.host.screen().messages, id)) return this.saveStep(this.ask(id))
      const record = await answerWithin(readChat(into.store, id), WAIT_MS)
      // The next change of the chat reads it again.
      if (record === UNANSWERED) {
        if (into === this.into) this.stale = id
        return
      }
      // While it was read, a turn of this tab's may have settled here: saved, not replaced.
      if (!record || !settled()) return
      if (this.unsavedHere(this.host.screen().messages, id)) return this.saveStep(this.ask(id))
      if (onlyTheFollowed(record, this.host.screen().messages)) return
      this.show(record, record.mark)
    })
  }

  /**
   * Delete a chat of the store. No write asked before lands after it, and what its view still holds
   * is not written again. The caller stops a run of it first and waits for its end. Rejects when
   * the store's delete fails: the chat is saved as before.
   */
  async forget(id: string): Promise<void> {
    const { into } = this
    const { store, kept } = into
    // What was said before this: the run of it under way, say.
    const had = runsSaid(this.viewOf(id)?.messages ?? [])
    // The writes of this chat under way end first, one asked meanwhile too; one that never ends is
    // not waited for.
    let waits = true
    const over = async () => {
      while (waits && kept.hasTurn(id)) await kept.waited(id, WAIT_MS)
    }
    await within(over(), WAIT_MS)
    waits = false
    // While it is under way no write of this chat starts; once deleted, none asked before is made.
    const done = kept.deleting(id, WAIT_MS)
    try {
      await store.delete(id)
    } catch (error) {
      done(false)
      // What was not written while it was under way is written now. (Not into a store used since:
      // this one's chat is held, and tried when it is back.)
      if (into === this.into) {
        if (id === this.host.screen().sessionId) {
          const ask = this.ask(id)
          void this.serially(() => this.saveStep(ask)).catch(() => {})
        } else if (kept.get(id)) void this.retry(id).catch(() => {})
      }
      throw error
    }
    done(true)
    this.stopRetry(id)
    kept.drop(id)
    const state = this.chats.get(id)
    if (state) this.stopDraft(state)
    this.chats.delete(id)
    this.shelved.delete(id)
    this.missed.delete(id)
    this.deleting.delete(id)
    this.deleted.set(id, { had })
  }

  /** Try a held chat once more. */
  retry(id: string): Promise<void> {
    const ask = this.ask(id)
    return this.serially(() =>
      within(
        ask.into.kept.turn(id, () => this.retryHeld(ask)),
        WAIT_MS,
      ),
    )
  }

  /** Try every unsaved chat's save again. Resolves `false` while any is still unsaved. */
  async retryAll(): Promise<boolean> {
    const kept = this.kept
    // A write that never ends is not waited for: the answer is that it is not saved.
    for (const id of kept.ids()) await within(this.retry(id), WAIT_MS)
    return kept.ids().length === 0
  }

  /**
   * Save what the screen and the followed chats hold now. `true` when nothing is left unsaved;
   * `false` when something is: an answer still being written (saved once it is in; with drafts,
   * what it has so far is written now), or a chat that could not be saved.
   */
  async saveNow(): Promise<boolean> {
    const { into } = this
    const others = () =>
      [...this.chats].filter(
        ([id, s]) => s.followed && s.view && id !== this.host.screen().sessionId,
      )
    // Asked first, and all at once: a page going away gives no time for one after another.
    this.draftNow([this.host.screen().sessionId, ...others().map(([id]) => id)])
    // Asked now: should another store be used before their turn, these are what goes to this one.
    const shownNow = this.ask(this.host.screen().sessionId)
    const followedNow = others().map(([id]) => this.ask(id))
    // After the saves already asked for, and of what the screen shows now.
    await this.serially(async () => {
      if (into !== this.into) return this.off ? undefined : this.saveStep(shownNow)
      const screen = this.host.screen()
      // Found deleted elsewhere, and nothing said since: writing it again would bring it back.
      if (this.off || this.chats.get(screen.sessionId)?.gone === screen.messages) return
      await this.saveStep(this.ask(screen.sessionId))
    })
    const followed = into === this.into ? others().map(([id]) => this.ask(id)) : followedNow
    for (const ask of followed) await within(this.saveStep(ask), WAIT_MS)
    // A chat let go of just before (its run over, stopped for what needs the answers saved) may
    // have its last write under way still.
    await this.waited()
    const none = await this.retryAll()
    const { messages, sessionId } = this.host.screen()
    const unsaved = (id: string, held: ChatMessage[]): boolean => {
      const state = this.chats.get(id)
      const base = state?.base
      // A chat deleted elsewhere stays in its view and is not written: nothing to wait for.
      if (state?.gone === held || (!!base?.gone && !saidSince(held, base.known, base.had)))
        return false
      if (this.blocked(id, held)) return false
      return this.unsavedHere(held, id)
    }
    return (
      none &&
      !unsaved(sessionId, messages) &&
      !others().some(([id, s]) => unsaved(id, s.view!.messages))
    )
  }

  /**
   * The chat `id`, if the agent's memory of it may be one of a deleted chat: read or saved in this
   * store, `ran` here or found deleted, and nothing said in it since. An opaque token: it is the
   * same while nothing wrote the chat (`sameSince`).
   *
   * @internal for the React hook.
   */
  mayBeGone(id: string, ran: boolean): object | undefined {
    const base = this.chats.get(id)?.base
    const messages = this.viewOf(id)?.messages ?? []
    if (!base || base.store !== this.current || !(ran || base.gone)) return undefined
    return saidSince(messages, base.known, base.had) ? undefined : base
  }

  /** @internal for the React hook. */
  sameSince(id: string, token: object): boolean {
    return (this.chats.get(id)?.base ?? this.shelved.get(id)?.was.deref()) === token
  }

  /**
   * The store that has the chat `id` as this window read or wrote it.
   *
   * @internal for the React hook.
   */
  storedIn(id: string): ChatRecordStore | undefined {
    return (this.chats.get(id)?.base ?? this.shelved.get(id))?.store
  }

  // ── the writes ─────────────────────────────────────────────────────────────

  private wroteUnderDelete({ store }: Into, view: ChatRecord, at: number): void {
    const since = this.deleting.get(view.id)
    if (since?.store === store) since.last = { view, at }
  }

  /** A delete the store had not answered is done: what was written of the chat since went with it. */
  private async deletedLate(into: Into, id: string, since: Deleting): Promise<void> {
    const { kept } = into
    const { last } = since
    if (!last || !kept.stands(id, last.at)) return
    kept.hold({
      view: kept.get(id)?.view ?? last.view,
      base: undefined,
      saved: false,
      error: noAnswer(),
    })
    // (Of a store no longer used: held, and tried when it is back.)
    if (into === this.into) await this.retry(id)
  }

  /** This window's view of `id` holds messages of its own that are in no saved record yet. */
  private unsavedHere(messages: ChatMessage[], id: string): boolean {
    if (this.host.screen().sessionId === id && this.isHandingOver()) return false
    return ownUnsaved(messages, this.chats.get(id)?.base)
  }

  /**
   * `view` was written after its chat was given anew, or holds less than what was written: what
   * the write took is not new to the next save, and that one merges onto it rather than replacing
   * it.
   */
  private takeIn(view: ChatRecord, store: ChatRecordStore): void {
    const base = this.chats.get(view.id)?.base
    this.rebase(view.id, {
      store,
      mark: base?.mark,
      known: new Set([...(base?.known ?? []), ...view.messages]),
      updatedAt: MERGE,
    })
  }

  /** Tell the host what the list shows of a chat. A list that takes its time holds up no save. */
  private listed(...said: Parameters<NonNullable<ChatSaverHost['listed']>>): Promise<void> {
    const told = this.host.listed?.(...said)
    return told ? within(told, WAIT_MS) : Promise.resolve()
  }

  /**
   * What a write into `store` builds on: nothing for a chat that is begun again, and for a store
   * used before what that one has - not what another one took since.
   */
  private sinceIn(store: ChatRecordStore, id: string, base: Base | undefined): Base | undefined {
    const own = !base?.store || base.store === store ? base : this.bases.get(store)?.get(id)
    return own?.gone ? undefined : own
  }

  private stopRetry(id: string): void {
    clearTimeout(this.retries.get(id))
    this.retries.delete(id)
  }

  private failed(ask: Ask, held: HeldSave, retried: boolean): void {
    const id = held.view.id
    ask.into.kept.hold(held)
    this.host.failed?.(held.error, id)
    // Once by itself, after a while: a passing failure heals without the person. Never after
    // that try - the next change of the chat tries again. A store no longer used is not tried.
    if (retried || this.stopped || this.off || ask.into !== this.into) return
    this.stopRetry(id)
    this.retries.set(
      id,
      setTimeout(() => {
        this.retries.delete(id)
        void this.retry(id).catch(() => {})
      }, RETRY_AFTER_MS),
    )
  }

  private saved(kept: UnsavedChats, id: string, retried: boolean): void {
    this.stopRetry(id)
    kept.drop(id)
    // The store takes writes: the other chats held back are tried now, once each.
    if (retried) return
    for (const other of kept.ids()) void this.retry(other).catch(() => {})
  }

  /**
   * The message saved as it was sent went back to the person before its run began, and nothing is
   * left of the chat: the chat that it alone made goes with it.
   */
  private async withdraw(ask: Ask, base: Base): Promise<void> {
    const { id, into } = ask
    const { store } = into
    const drafted = new Set(base.drafts?.values())
    // By what it is too: another window, or a restored backup, may have put a message at that id.
    const written = (m: ChatMessage) =>
      drafted.has(m.id) && (base.draftKeys?.get(m.id) ?? draftKey(m)) === draftKey(m)
    try {
      const record = await answerWithin(store.get(id), WAIT_MS)
      if (record === UNANSWERED) throw noAnswer()
      if (!record || !record.messages.every(written)) return
      if (this.off) {
        if (into === this.into) this.missWrite(id, this.viewOf(id))
        return
      }
      const deleting = store.delete(id)
      if ((await answerWithin(deleting, WAIT_MS)) === UNANSWERED) {
        // It may land at any time: the next save is of a chat that may be there or not.
        const state = this.chats.get(id)
        if (state?.base === base) state.base = { ...base, store: undefined }
        const since: Deleting = { store }
        this.deleting.set(id, since)
        const over = () => {
          if (this.deleting.get(id) === since) this.deleting.delete(id)
        }
        void deleting
          .finally(over)
          .then(() => this.deletedLate(into, id, since))
          .catch(() => {})
        throw noAnswer()
      }
      into.bases?.delete(id)
      const state = this.chats.get(id)
      if (state?.base === base) state.base = undefined
      if (into === this.into) await this.listed(store, id, undefined)
    } catch (error) {
      console.warn('[agent-web-ui] a message taken back is still saved:', error)
    }
  }

  /**
   * Save a chat while its answer is still written here. Nothing is shown from it (the run goes
   * on), and a failure is left to the save at the run's end to tell of. `left`: the chat as the
   * screen had it when it moved on.
   */
  private async writeDraft(ask: Ask, left?: ChatView): Promise<void> {
    const { id, at, into } = ask
    const { store, kept } = into
    // Another store is used since this was asked: this one gets the chat as it then was.
    const before = into === this.into ? undefined : into.bases
    if (this.off) {
      if (!before) this.missWrite(id, left ?? this.viewOf(id))
      return
    }
    const current = left ?? (before ? ask.view : this.viewOf(id))
    if (!current) return
    if (!left && !before && this.host.screen().sessionId === id && this.isHandingOver()) return
    const state = before ? this.chats.get(id) : this.state(id, current.messages)
    if (state?.written === current.messages) return
    if (state?.asked?.messages === current.messages && state.asked.store !== store) return
    const { totalUsage } = current
    let { messages } = current
    if (this.blocked(id, messages)) return
    const base = before ? before.get(id) : state!.base
    if (progressOf(messages) === undefined) {
      // The turn shown as sent went back to wait (another tab has the conversation): its message
      // stays saved, with no answer under it that nobody is writing.
      const sent = state?.sent
      if (!current.sessionBusy || !sent || !base?.drafts?.has(sent.id)) return
      messages = [...messages, sent]
    }
    // Deleted while it was answered: only what the person has said since brings it back.
    if (base?.gone && !saidSince(messages, base.known, base.had)) return
    // What this write builds on: nothing, for a chat that is begun again.
    const since = this.sinceIn(store, id, base)
    const drafts = messages.filter((m) => !m.remote && !since?.known.has(m))
    const now = Date.now()
    const createdAt = state?.createdAt ?? now
    if (!before) state!.createdAt = createdAt
    const view: ChatRecord = {
      id,
      title: chatTitle(messages, this.host.texts?.()),
      createdAt,
      updatedAt: now,
      messages,
      totalUsage,
    }
    const existed = !!since && since.store === store
    const shown = state?.shown
    const wrote = ({ record, merged, mark }: Written) => {
      const gone = into !== this.into
      // What was held of the chat is in what was written of it now.
      if (kept.get(id)?.view.messages.every((m) => messages.includes(m))) kept.drop(id)
      this.wroteUnderDelete(into, view, at)
      if (!gone && state!.shown !== shown) return
      const ids = storedIds(record, drafts)
      const next: Base = {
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
      if (gone) return this.replaceBase(into, id, base, next)
      state!.written = current.messages
      state!.sent = drafts.filter((m) => m.role === 'user').at(-1)
      this.rebase(id, next)
      // Its own line, from what was written: no draft reads all the chats again.
      this.host.drafted?.(record)
    }
    let out: Awaited<ReturnType<typeof writeChat>>
    const started = Date.now()
    try {
      const texts = this.host.texts?.()
      out = await writeChat(store, kept, view, since, texts, at, existed, this.halt, (late) => {
        if (kept.stands(id, at)) wrote(late)
      })
    } catch (error) {
      console.warn('[agent-web-ui] a chat was not saved while it was answered:', error)
      // The screen has moved on: no later save of this window's says what this one did.
      if (left && kept.stands(id, at)) {
        this.failed(ask, { view, base: since, saved: existed, error }, false)
      }
      return
    } finally {
      this.took = Date.now() - started
    }
    if (out === FROZEN) {
      if (into === this.into) this.missWrite(id, current)
      return
    }
    if (out === GONE && base) this.replaceBase(into, id, base, deletedUnder(base, messages))
    if (out === SKIPPED || out === GONE) return
    wrote(out)
  }

  /**
   * Write a chat as its view has it NOW. In the chat's turn (`kept.turn`); `left`: the chat as the
   * screen had it when it moved on.
   */
  private async writeOpen(ask: Ask, retried: boolean, left?: ChatView): Promise<void> {
    const { id, at, into } = ask
    const { store, kept } = into
    // Another store is used since this was asked: this one gets the chat as it then was, and what
    // the screen shows and the saver keeps of it are the new store's.
    const before = into === this.into ? undefined : into.bases
    if (this.off) {
      if (!before) this.missWrite(id, left ?? this.viewOf(id))
      return
    }
    // The screen may have gone on before this had its turn (a run that ended while `leave` was
    // awaited): then the chat as it was asked for, if nothing newer of it was heard since.
    const latest = this.chats.get(id)?.latest
    const lastHeard = ask.view?.messages === latest ? ask.view : undefined
    const current = left ?? (before ? ask.view : (this.viewOf(id) ?? lastHeard))
    // A run going on (this tab's or a followed one) and no answer of it yet: its answer and its
    // end come back to this.
    if (!current || (current.isRunning && !answeredHere(current))) return
    const onScreen = !left && !before && this.host.screen().sessionId === id
    const { messages, totalUsage, remote } = current
    if (this.blocked(id, messages)) return
    const state = before ? this.chats.get(id) : this.state(id, messages)
    const base = before ? before.get(id) : state!.base
    if (base?.gone && !saidSince(messages, base.known, base.had)) return
    // Asked of the store there was before: that write takes them there. The next change is saved
    // here.
    if (state?.asked?.messages === messages && state.asked.store !== store) return
    const loading = onScreen && this.isHandingOver()
    // Saved while it was answered: written again, however the view reads now.
    const drafted = !!base?.drafts?.size
    if (messages.length === 0) {
      if (drafted && !loading) await this.withdraw(ask, base!)
      return
    }
    // The same transcript (the very objects read or written): nothing new. A record being
    // loaded: what shows now is what it replaces (the render that shows it comes back here).
    if (loading || (!drafted && unchangedSince(messages, base))) return
    // A run of another tab's is saved by that tab: what this one shows of it is a copy. A turn
    // of this tab's own that is not saved yet is saved all the same: this tab ran it and heard
    // that tab's run before its save began (a tab the browser froze, waking to what was posted).
    if (remote && !drafted && !ownUnsaved(messages, base)) return
    // These very messages went to the store there was before: its failure stays with that one.
    // The next change is saved here.
    if (state?.handed?.messages === messages && state.handed.store !== store) return
    if (!before) state!.handed = { messages, store }
    const waiting = kept.get(id)
    // A write that only repeats what is held is a try of the saver's, not a change of the
    // person's: it brings back no chat that was deleted meanwhile.
    const again = retried || (!!waiting && sameMessages(waiting.view.messages, messages))
    const existed = waiting ? waiting.saved : !!base && !base.gone && base.store === store
    const now = Date.now()
    const createdAt = state?.createdAt ?? now
    if (!before) state!.createdAt = createdAt
    const view: ChatRecord = {
      id,
      title: chatTitle(messages, this.host.texts?.()),
      createdAt,
      updatedAt: now,
      messages,
      totalUsage,
    }
    // Nothing of this window's is new: all that there is to write is that a message saved as sent
    // went back to the person.
    const withdrawal = drafted && !messages.some((m) => !m.remote && !base!.known.has(m))
    const shown = state?.shown
    const wrote = async ({ record, merged, mark }: Written): Promise<void> => {
      this.wroteUnderDelete(into, view, at)
      if (into !== this.into) {
        this.replaceBase(into, id, base, {
          store,
          known: new Set(messages),
          ...(merged ? { updatedAt: MERGE } : { updatedAt: record.updatedAt, mark }),
        })
        return kept.drop(id)
      }
      // A write may outlive the queue's limit: the screen may have been given this chat anew since.
      const moved = state!.shown !== shown
      // Taking a message back shows nothing: drawing the record anew would take the message that
      // was just handed back off the screen. The next save here merges.
      const quiet = merged && withdrawal
      if (moved) this.takeIn(view, store)
      else {
        this.rebase(
          id,
          quiet
            ? { store, known: base!.known, updatedAt: MERGE }
            : {
                store,
                known: new Set(merged ? record.messages : messages),
                updatedAt: record.updatedAt,
                mark,
              },
        )
      }
      this.saved(kept, id, again)
      await this.listed(store, id, record)
      // What was saved holds the other tab's turn too: show that.
      if (!merged || quiet || moved || into !== this.into) return
      const screen = this.host.screen()
      // Not on screen: nothing shows the other tab's turn, so the next save merges too.
      if (left || screen.sessionId !== id) return this.takeIn(view, store)
      // Never over a run that goes on here (`loadChat` stops it), nor over a view that has gone
      // on since: the next save merges, and the run's end reads what was written.
      if (!screen.isRunning && screen.messages.every((m) => messages.includes(m))) {
        return this.show(record, mark)
      }
      this.takeIn(view, store)
      if (screen.isRunning) this.stale = id
    }
    // Another tab may have saved this chat since (it ran a turn while this one waited).
    let out: Awaited<ReturnType<typeof writeChat>>
    const since = this.sinceIn(store, id, base)
    try {
      // Saved as it was answered, then deleted elsewhere: the end of that run is not a change
      // the person made since, so it does not bring the chat back.
      const stays = (again || drafted) && existed
      const texts = this.host.texts?.()
      out = await writeChat(store, kept, view, since, texts, at, stays, this.halt, (late) => {
        if (kept.stands(id, at)) return wrote(late)
        // Deleted since, and landed all the same: it is listed again.
        if (into === this.into) return this.listed(store, id, late.record)
      })
    } catch (error) {
      if (kept.stands(id, at)) this.failed(ask, { view, base: since, saved: existed, error }, again)
      else kept.skipped({ view, base: since, saved: existed, error }, at)
      return
    }
    if (out === FROZEN) {
      if (into === this.into) this.missWrite(id, current)
      return
    }
    if (out === SKIPPED) {
      return kept.skipped({ view, base: since, saved: existed, error: overtaken() }, at)
    }
    // Deleted in another tab: the chat stays on screen, and its next change saves it again.
    if (out === GONE) {
      if (state && into === this.into) state.gone = messages
      if (drafted && base) this.replaceBase(into, id, base, deletedUnder(base, messages))
      return kept.drop(id)
    }
    await wrote(out)
  }

  /** Save a chat, in its turn. */
  private saveOpen(ask: Ask): Promise<void> {
    return ask.into.kept.turn(ask.id, () => this.writeOpen(ask, false))
  }

  /**
   * A chat saved, as a step of the queue. A write that does not end holds the queue no longer than
   * the limit, once it has what the screen shows; what no write has taken is only on the screen,
   * and the queue stays until it is.
   */
  private async saveStep(ask: Ask): Promise<void> {
    const { id } = ask
    const saving = this.saveOpen(ask)
    await within(saving, WAIT_MS)
    const screen = this.host.screen()
    if (screen.sessionId !== id || this.chats.get(id)?.handed?.messages === screen.messages) return
    if (this.unsavedHere(screen.messages, id)) await saving
  }

  /** Try a held save once more (in the chat's turn). A chat in view is saved as it shows now. */
  private async retryHeld(ask: Ask): Promise<void> {
    const { id, at, into } = ask
    // Another store is used since: what this one holds is tried when it is back.
    if (into !== this.into) return
    const { store, kept } = into
    const held = kept.get(id)
    if (!held) return
    if (this.off) {
      this.missWrite(id, this.viewOf(id))
      return
    }
    const shown = this.host.screen().sessionId === id
    const state = this.chats.get(id)
    const current = shown ? this.host.screen() : state?.followed ? state.view : undefined
    if (current) {
      // A record being loaded: the render that shows it saves.
      if (shown && this.isHandingOver()) return
      // Another tab's run followed here, with nothing of this tab's beside it, is not this tab's
      // to save: the held copy is written, as for a chat that is not open.
      if (!current.remote || ownUnsaved(current.messages, state?.base)) {
        // A run goes on here: its end saves.
        if (current.isRunning) return
        if (current.messages.length > 0 && !unchangedSince(current.messages, state?.base)) {
          return this.writeOpen(ask, true)
        }
      }
    }
    const wrote = async ({ record, mark }: Written): Promise<void> => {
      if (into !== this.into) return kept.drop(id)
      this.saved(kept, id, true)
      this.wroteUnderDelete(into, held.view, at)
      await this.listed(store, id, record)
      const screen = this.host.screen()
      if (into !== this.into) return
      if (screen.sessionId !== id) {
        if (this.chats.get(id)?.followed) this.takeIn(held.view, store)
        return
      }
      if (screen.isRunning) return
      // Show what was written, unless the screen has gone on from it.
      if (screen.messages.every((m) => held.view.messages.includes(m))) {
        this.show(record, mark)
      } else this.takeIn(held.view, store)
    }
    let out: Awaited<ReturnType<typeof writeChat>>
    try {
      const { view, base, saved } = held
      const texts = this.host.texts?.()
      out = await writeChat(store, kept, view, base, texts, at, saved, this.halt, (late) => {
        if (kept.stands(id, at)) return wrote(late)
      })
    } catch (error) {
      if (kept.stands(id, at)) this.failed(ask, { ...held, error }, true)
      else kept.skipped({ ...held, error }, at)
      return
    }
    // (Refused by a freeze: the held copy stays, and stays told as unsaved.)
    if (out === FROZEN) return
    if (out === SKIPPED) return kept.skipped(held, at)
    if (out === GONE) return kept.drop(id)
    await wrote(out)
  }
}
