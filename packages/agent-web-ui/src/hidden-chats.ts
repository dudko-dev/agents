// What the controller says of a chat that goes on answering while another is shown: its mark in a
// list of chats, and - to whoever saves chats - its view.
import { DRAFT_EVERY_MS, progressOf, type ChatView } from './chat-saver.js'
import { pendingApprovalsOf } from './state.js'
import type { AgentUiState } from './types.js'

/**
 * A chat that is not shown: `working` (being answered), `waiting` (for the person: a consent or a
 * question), `unseen` (its run is over, not looked at since), `failed` (its run failed).
 */
export type ChatActivity = 'working' | 'waiting' | 'unseen' | 'failed'

/** Who is told of the chats answering unseen, to save them: a `ChatSaver` is one. */
export interface HiddenChatFollower {
  /**
   * The chat as it now is: told when it is left, when a turn or a request for consent begins, when
   * its answer is in and when its run is over, and every few seconds while it is answered.
   */
  update: (view: ChatView) => void
  /** It is not hidden any more: shown again, over, or deleted. */
  release: (sessionId: string) => void
}

export const waitsForPerson = (state: AgentUiState): boolean =>
  pendingApprovalsOf(state).length > 0 ||
  Boolean(state.questions?.some((q) => q.status === 'pending' && !q.remote)) ||
  Boolean(state.elicitations?.some((e) => e.status === 'pending' && !e.remote))

export const chatViewOf = (sessionId: string, state: AgentUiState): ChatView => ({
  sessionId,
  messages: state.messages,
  totalUsage: state.totalUsage,
  isRunning: state.status === 'running',
  sessionBusy: state.sessionBusy,
  runMessageId: state.runMessageId,
})

const sameView = (a: ChatView, b: ChatView): boolean =>
  a.messages === b.messages &&
  a.totalUsage === b.totalUsage &&
  a.isRunning === b.isRunning &&
  a.sessionBusy === b.sessionBusy &&
  a.runMessageId === b.runMessageId

/** A change of this is told at once: the saver writes it at once too. */
const turnOf = (view: ChatView): string =>
  `${progressOf(view.messages)?.now ?? ''} ${Boolean(view.sessionBusy)}`

const guarded = (call: () => void): void => {
  // A follower that throws must not break the run, nor keep the others from hearing.
  try {
    call()
  } catch (err) {
    queueMicrotask(() => {
      throw err
    })
  }
}

interface Told {
  /** The chat as it last was. */
  view: ChatView
  /** What the followers were given, and when. */
  given?: ChatView
  at: number
  timer?: ReturnType<typeof setTimeout> | undefined
}

/** The followers of a controller, and what each hidden chat still has to tell them. */
export const createHiddenFeed = () => {
  const followers = new Set<HiddenChatFollower>()
  const told = new Map<string, Told>()

  const give = (entry: Told): void => {
    clearTimeout(entry.timer)
    entry.timer = undefined
    entry.given = entry.view
    entry.at = Date.now()
    for (const follower of followers) guarded(() => follower.update(entry.view))
  }

  const forget = (): void => {
    for (const entry of told.values()) clearTimeout(entry.timer)
    told.clear()
  }

  return {
    /** A hidden chat is now `view`. */
    tell(view: ChatView): void {
      if (followers.size === 0) return
      const entry = told.get(view.sessionId) ?? { view, at: 0 }
      told.set(view.sessionId, entry)
      entry.view = view
      const { given } = entry
      if (given && sameView(given, view)) return
      const soon = !given || !view.isRunning || turnOf(given) !== turnOf(view)
      // (At most the whole wait, also when the clock was set back.)
      const wait = soon ? 0 : Math.min(DRAFT_EVERY_MS, entry.at + DRAFT_EVERY_MS - Date.now())
      if (wait <= 0) give(entry)
      else entry.timer ??= setTimeout(give, wait, entry)
    },
    /** The chat `sessionId` is not hidden any more; what was waiting to be told of it is not. */
    release(sessionId: string): void {
      const entry = told.get(sessionId)
      if (!entry) return
      clearTimeout(entry.timer)
      told.delete(sessionId)
      for (const follower of followers) guarded(() => follower.release(sessionId))
    },
    /** Whether somebody saves what a hidden chat is told. */
    followed: (): boolean => followers.size > 0,
    /** `hidden`: the chats answering unseen now, which the new follower is told at once. */
    follow(follower: HiddenChatFollower, hidden: ChatView[]): () => void {
      followers.add(follower)
      for (const view of hidden) {
        // (One another follower hears of keeps its timer: two would tell it an old view late.)
        const entry = told.get(view.sessionId)
        if (entry) entry.view = view
        else told.set(view.sessionId, { view, given: view, at: Date.now() })
        guarded(() => follower.update(view))
      }
      return () => {
        followers.delete(follower)
        if (followers.size === 0) forget()
      }
    },
    /** The last of each chat is told now, and nothing after. */
    close(): void {
      for (const entry of told.values()) if (entry.timer) give(entry)
      forget()
      followers.clear()
    },
  }
}
