// A saved chat bound to the HOST: the page (or app) names the chat to show (`request`), and is told
// which saved chat is shown whenever that changes (`onChange`) - so it can keep the chat in its
// own address, if it wants to. The chat never changes the page's address by itself.
//
// The logic of `<AgentChat chatId onChatChange>` (the React package), of `<dd-agent-chat chat>` /
// `dd-agent-chat-change` (the element) and of Flutter's `AgentChat` (a port): framework-free, so
// each front end only wires it. A chat id is taken only in the chat-id shape (`isChatId`: a
// lower-case UUID, as `newChatId()` makes it, or the `chat-<time>-<random>` of earlier versions);
// anything else is ignored - never read from the store, never used as a key.

/** The longest chat id read: a UUID is 36; a legacy id at most `chat-` + 12 + `-` + 12 = 30. */
export const MAX_CHAT_ID = 40

/** A new chat's id: a UUID in lower case, as `crypto.randomUUID()` makes it. */
const CHAT_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** A chat saved by an earlier version: `chat-<time, base 36>-<random, base 36>`. */
const LEGACY_CHAT_ID = /^chat-[0-9a-z]{1,12}-[0-9a-z]{1,12}$/

/**
 * Whether `id` has the shape of a saved chat's id - `newChatId()`'s lower-case UUID, or the
 * `chat-<time>-<random>` of chats saved by earlier versions - exactly: no other character, no
 * capital, at most `MAX_CHAT_ID` characters.
 */
export const isChatId = (id: unknown): id is string =>
  typeof id === 'string' &&
  id.length <= MAX_CHAT_ID &&
  (CHAT_UUID.test(id) || LEGACY_CHAT_ID.test(id))

/** `value` when it is a chat id (`isChatId`), else `undefined`. */
export const chatIdOf = (value: unknown): string | undefined =>
  isChatId(value) ? value : undefined

/** The longest fragment read (characters): anything longer names no chat. */
const MAX_FRAGMENT = 512

/**
 * The chat a page's fragment names - `#chat=<id>` (other `name=value` pairs beside it are fine) -,
 * checked: `undefined` for none, or for anything that is not a chat id.
 */
export const chatIdOfFragment = (hash: unknown): string | undefined => {
  if (typeof hash !== 'string' || hash.length > MAX_FRAGMENT) return undefined
  const body = hash.startsWith('#') ? hash.slice(1) : hash
  let value: string | null
  try {
    value = new URLSearchParams(body).get('chat')
  } catch {
    return undefined
  }
  return chatIdOf(value)
}

/** The fragment that names `id` (`#chat=<id>`), or `''` for none (or a value that is no chat id). */
export const chatFragment = (id: unknown): string => {
  const chat = chatIdOf(id)
  return chat ? `#chat=${chat}` : ''
}

/**
 * Why the shown chat changed. The person's own moves: `pick` (a chat picked in the list), `new`
 * (New chat), `delete` (the open chat deleted). The rest happen by themselves: `saved` (a new
 * chat's first save gave it its place), `latest` (the latest chat opened when the chat started),
 * `not-here` (the chat asked for is not on this device: the one shown instead), `other` (another
 * tab deleted the open chat, …). A host that keeps the chat in its address pushes a history entry
 * for `pick` and `new`, and replaces the current one for the rest.
 */
export type ChatChangeCause = 'pick' | 'new' | 'delete' | 'saved' | 'latest' | 'not-here' | 'other'

export interface ChatChange {
  cause: ChatChangeCause
}

/** What the saved chats look like now (the chat history's state). */
export interface ChatBindingView {
  /** The list is being read (nothing is decided before it is). */
  loading: boolean
  /** The open conversation's id (saved or not). */
  currentId: string
  /** Whether a chat of this id is saved here. */
  saved: (id: string) => boolean
}

export interface ChatBindingOptions {
  /**
   * Open a saved chat; resolves `false` when it did not open (nothing created). Not on this device
   * only when the saved chats do not have it either: `false` is also what a newer request that
   * passed this one over leaves (`ChatSaver.open`). `'missing'`: the store has no such chat,
   * whatever the list still says.
   */
  open: (id: string) => Promise<boolean | 'missing'>
  /** Start a new, empty conversation. */
  newChat: () => void
  /** The saved chat shown changed: its id, or `undefined` for a new chat not saved yet. */
  onChange?: (chatId: string | undefined, change: ChatChange) => void
}

/** What a front end draws of the binding. */
export interface ChatBindingSnapshot {
  /** The chat asked for is not on this device: say so in words (`labels.chatNotHere`). */
  notHere: boolean
  /** A chat asked for is being opened (show the transcript as restoring). */
  opening: boolean
}

export interface ChatBinding {
  /**
   * The chat the host names (a prop, an attribute): opened when it is saved here, said in words
   * (`notHere`) when it is not - nothing created. Anything that is not a chat id is ignored.
   * `undefined` after an id: a new chat. Called again with the same value: nothing.
   */
  request(chatId: unknown): void
  /** The saved chats changed (call it with every new state of the history). */
  update(view: ChatBindingView): void
  /**
   * The person's own move, told just BEFORE it is made: a chat picked (`pick`, its id), New chat
   * (`new`), a chat deleted (`delete`, its id). Ends a "not on this device" notice.
   */
  intend(cause: 'pick' | 'new' | 'delete', chatId?: string): void
  /** The person dismissed the notice. */
  dismiss(): void
  getSnapshot(): ChatBindingSnapshot
  /** Called after the snapshot changed. */
  subscribe(listener: () => void): () => void
  /** No more opens, changes or listeners. */
  dispose(): void
}

/** The new chat, as an intent's target. */
const NEW = Symbol('new')

/** The binding of the shown saved chat to a host (see the top of this file). */
export const createChatBinding = (options: ChatBindingOptions): ChatBinding => {
  let view: ChatBindingView | undefined
  // The host has named a chat at least once: from then on `undefined` means a new chat.
  let asked = false
  // What the host knows is shown: what it named, or what it was last told.
  let known: string | undefined
  // A chat being opened for the host (none while undefined); `pending`: its `open` is under way.
  let opening: string | undefined
  let pending: string | undefined
  // A chat that was found and is being shown: the history's next state has it (until then the
  // view is the one before - nothing to tell). `landingFrom`: the chat the view showed then - a
  // view that moved to a third chat ends the wait.
  let landing: string | undefined
  let landingFrom: string | undefined
  // The person's own move, waiting for the change it makes.
  let intent: { to: string | typeof NEW; cause: ChatChangeCause } | undefined
  // The next change is the chat shown instead of one that is not here.
  let missed = false
  // The open conversation as last seen, and whether it was saved: its first save is `saved`.
  let lastCurrent: string | undefined
  let lastSaved = false
  // Whether the host was told anything yet (the first change, by itself, is `latest`).
  let settled = false
  let snapshot: ChatBindingSnapshot = { notHere: false, opening: false }
  const listeners = new Set<() => void>()
  let disposed = false

  const set = (next: Partial<ChatBindingSnapshot>) => {
    const merged = { ...snapshot, ...next }
    if (merged.notHere === snapshot.notHere && merged.opening === snapshot.opening) return
    snapshot = merged
    for (const listener of [...listeners]) listener()
  }

  const shownOf = (v: ChatBindingView): string | undefined =>
    v.saved(v.currentId) ? v.currentId : undefined

  /** Tell the host what is shown, when it differs from what it knows. */
  const reconcile = () => {
    const v = view
    if (!v || v.loading || opening !== undefined || disposed) return
    if (landing !== undefined) {
      if (v.currentId === landingFrom) return
      landing = undefined
    }
    const shown = shownOf(v)
    const wasCurrent = lastCurrent
    const wasSaved = lastSaved
    lastCurrent = v.currentId
    lastSaved = shown !== undefined
    if (shown === known) {
      if (intent && intent.to === (shown ?? NEW)) intent = undefined
      missed = false
      return
    }
    let cause: ChatChangeCause
    if (intent && intent.to === (shown ?? NEW)) cause = intent.cause
    else if (missed) cause = 'not-here'
    else if (shown !== undefined && wasCurrent === shown && !wasSaved) cause = 'saved'
    else if (!settled && !asked && shown !== undefined) cause = 'latest'
    else cause = 'other'
    intent = undefined
    missed = false
    settled = true
    known = shown
    options.onChange?.(shown, { cause })
  }

  /** Open what the host asked for, once the list is read. */
  const tryOpen = () => {
    const v = view
    const id = opening
    if (!v || v.loading || id === undefined || disposed || pending === id) return
    if (v.currentId === id && v.saved(id)) {
      opening = undefined
      set({ notHere: false, opening: false })
      reconcile()
      return
    }
    pending = id
    const from = v.currentId
    void options
      .open(id)
      .catch(() => false)
      .then((opened) => {
        const found = opened === true
        if (pending === id) pending = undefined
        // Another chat was asked for meanwhile, or the binding is gone: that one decides.
        if (disposed || opening !== id) return
        opening = undefined
        // Saved here, and yet not opened: passed over by a newer request. The change that one
        // makes is what is told.
        if (opened === false && view?.saved(id)) {
          set({ opening: false })
          if (view.currentId !== from) reconcile()
          return
        }
        if (!found) missed = true
        else if (view && view.currentId !== id) {
          landing = id
          landingFrom = view.currentId
        }
        set({ notHere: !found, opening: false })
        reconcile()
      })
  }

  return {
    request(value) {
      if (disposed) return
      const empty = value === undefined || value === null || value === ''
      const id = empty ? undefined : chatIdOf(value)
      // A value that is no chat id names nothing: ignored, never read or kept.
      if (!empty && id === undefined) return
      if (!asked && id === undefined) return
      // What the host already knows is shown (an echo of a change it was told of): nothing.
      if (asked && id === known) return
      asked = true
      known = id
      landing = undefined
      if (id === undefined) {
        // A new chat: unless one is shown already (the host following a change it was told of).
        opening = undefined
        set({ opening: false })
        const v = view
        if (v && !v.loading && shownOf(v) !== undefined) options.newChat()
        else reconcile()
        return
      }
      opening = id
      set({ opening: true })
      tryOpen()
    },
    update(next) {
      if (disposed) return
      view = next
      if (next.loading) return
      if (opening !== undefined) tryOpen()
      else reconcile()
    },
    intend(cause, chatId) {
      if (disposed) return
      if (cause === 'pick' && chatId !== undefined) intent = { to: chatId, cause }
      else if (cause === 'new') intent = { to: NEW, cause }
      else if (cause === 'delete') {
        // Deleting the open chat starts a new one; deleting another changes nothing shown.
        if (chatId === undefined || chatId === view?.currentId) intent = { to: NEW, cause }
      }
      // The person's move wins over a chat still being opened for the host.
      if (cause !== 'delete' || intent?.cause === 'delete') {
        opening = undefined
        pending = undefined
        landing = undefined
      }
      missed = false
      set({ notHere: false, opening: false })
    },
    dismiss() {
      set({ notHere: false })
    },
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    dispose() {
      disposed = true
      opening = undefined
      pending = undefined
      listeners.clear()
    },
  }
}
