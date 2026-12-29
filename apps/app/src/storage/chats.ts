// The saved chats on the storage ports (`chats.*`, `messages.*`): the counterpart of the
// `ChatHistoryStore` of `@dudko.dev/agent-web-ui`, which keeps one record per chat in a database of
// its own.
//
// What is the same: `list` is newest first and says how many messages a chat has; `get` answers the
// whole record; `save` merges what a window shows with what another window saved, in one
// transaction of the backend (`messages.saveChat`: the rules of `mergeChatRecord`); `put` writes a
// record as it is, `putMerged` what a function makes of the stored one, `delete` removes. A record
// is taken as it is at the call, writes land in the order they were made and a read sees those made
// before it. Each write tells the other tabs which chat changed once it committed.
//
// "Saved since" is the store's counter (`changeSeq`), not a clock. The `ChatBase` a host hands back
// carries no counter, so `get` and `save` hand out a mark of what the caller now has (`ChatMark`,
// a new one each time), the host gives it back in its base, and this store keeps what each mark
// stands for (`Seen`: the very objects, the ids and the counter). A view is told by its mark
// alone, never by its messages or its time: two views may share both.
//
// With no mark, or one not known here (a host that keeps none, another store, one longest unused),
// a save already made from the very base says what the view has seen, while the view still holds
// what that save wrote. Else the counter is the oldest at which a message the base knows was read
// or written, and the chat is merged also when it holds newer content than the base, as the old
// history does it - which alone decides where no message is known (a copy of a record). Such a save
// sends the whole view.
//
// A turn costs by what changed. A save on a base with a mark known here sends only the messages
// that are not the ones the mark stands for, the last few and those still being written
// (`messages.patchChat`); the store applies them only when the chat is still at that counter and
// answers `stale` otherwise, and then - as with a backend that has no `patchChat` - the whole view
// goes to `messages.saveChat`. A save whose answer did not come may have been written: the next
// one of that chat reads it and does not add again what is there.
//
// Messages are JSON in the store's one encoding (`encodeStored` to write, `unplain` to read): an
// attachment is a data URL, as the contract has it, and a `Blob`, a `File`, a date or binary data in
// a message come back as what they were. What is different is listed in the pull request.
//
// A person's chat is never refused. Ids the contract cannot hold (none, empty, repeated) are given
// by the move's rule, and a field the contract names with a value it does not take is kept aside
// (`setAside`) and put back when the message is read.
import {
  breaksIdRules,
  encodeStored,
  generatedMessageId,
  legacyId,
  uniqueMessageIds,
  unplain,
} from '@dudko.dev/agent-store-indexeddb'
import {
  CHAT_DRAFT_NOTICE,
  byRecency,
  isDraft,
  mergeChatRecord,
  type AttachmentTexts,
  type ChatBase,
  type ChatMark,
  type ChatMessage,
  type ChatRecord,
  type ChatRecordStore,
  type ChatSummary,
} from '@dudko.dev/agent-web-ui'
import {
  PAGE,
  announce,
  asObject,
  inOrder,
  keyOf,
  readAllPages,
  unknownOp,
  type PlainObject,
  type PortBackend,
} from './ports.ts'
import { tellStoreChange } from '../storage.ts'

/** What a write of a chat tells the other tabs: a draft as one (`CHAT_DRAFT_NOTICE`). */
const wrote = (dbName: string | undefined, id: string, draft: boolean): void =>
  draft
    ? tellStoreChange(dbName, { kind: 'host', op: 'put', namespace: CHAT_DRAFT_NOTICE, key: id })
    : announce(dbName, 'chats', 'put', id)

export interface PortChatHistoryOptions {
  /**
   * The name the tabs share the store under (the core's change channel): the `chats` notices go
   * out under it. Absent: nothing is announced - the store of one tab.
   */
  dbName?: string
}

/** A record with the field the app's backup may carry beside those of `ChatRecord`. */
type Sourced = ChatRecord & { source?: string }

/** A record as it was at a call: its header, and its messages. */
interface Taken {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  source?: string
  usage: Promise<unknown>
  /** The record's own: a turn followed from another window (`remote`) is never saved. */
  objects: ChatMessage[]
  /** Each as it was at the call (a shallow copy). */
  shots: ChatMessage[]
  /** The id each is stored under. */
  ids: string[]
  /** A message in the store's form. */
  json(i: number): Promise<PlainObject>
}

/** What a view read or wrote of a chat: the stored chat at one `changeSeq`, message by message. */
interface Seen {
  chatId: string
  changeSeq: number
  /** The stored ids, in reading order. */
  ids: string[]
  /** The very objects read or written, in the same order. */
  objects: ChatMessage[]
  /** Each as it was then (a shallow copy): a field written in place shows. */
  shots: ChatMessage[]
  /** The positions only grow, so a message can be placed between two of them. */
  ordered: boolean
}

/** A save whose answer did not come: what it was to write, from which base. */
interface Unanswered {
  base: ChatBase | undefined
  title: string
  ids: string[]
  objects: ChatMessage[]
  shots: ChatMessage[]
}

/** What every store over one backend shares. */
interface Shared {
  /** The writes of the stores over the backend, one after the other in the order they were made. */
  turn: ReturnType<typeof inOrder>
  /** What a view read or wrote, by chat and the mark handed out with it: the last used last. */
  marks: Map<string, Map<ChatMark, Seen>>
  /** What the last save made from a base wrote: a later save from that very base goes on there. */
  from: WeakMap<ChatBase, { mark: ChatMark | undefined; seen: Seen }>
  /** The header's `changeSeq` a message object was last read or written at: for a base with no mark. */
  stamps: WeakMap<ChatMessage, number>
  /** By chat, the newest last. */
  unanswered: Map<string, Unanswered[]>
  /** The chat of a message read from a row that keeps its key: its id needs no other keeping. */
  keyed: WeakMap<ChatMessage, string>
  /** How many messages a chat had at a `changeSeq`, for a backend whose headers do not say. */
  counts: Map<string, { changeSeq: number; count: number }>
  /** The backend has no `messages.patchChat`. */
  whole: boolean
}

const shared = new WeakMap<PortBackend, Shared>()

/** The most marks of a chat remembered, and the most chats; past them the one longest unused goes. */
const VIEWS = 8
const CHATS = 8
/** The most saves of a chat without an answer remembered. */
const LOST = 4

/** The last messages of a view are sent whether they changed or not. */
const TAIL = 4

/** How many times a read or a write another tab got in the way of is started over. */
const TRIES = 3

/** The `base` of `messages.saveChat`. */
interface SaveBase {
  contentAt: number
  changeSeq: number
  known: number[]
}

/** A time as the contract has it: a whole number from 0. */
const millis = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.trunc(v) : 0

export class PortChatHistory implements ChatRecordStore {
  readonly dbName?: string
  private readonly backend: PortBackend
  private readonly state: Shared

  constructor(backend: PortBackend, options: PortChatHistoryOptions = {}) {
    this.backend = backend
    if (options.dbName !== undefined) this.dbName = options.dbName
    this.state = shared.get(backend) ?? {
      turn: inOrder(),
      marks: new Map(),
      from: new WeakMap(),
      stamps: new WeakMap(),
      unanswered: new Map(),
      keyed: new WeakMap(),
      counts: new Map(),
      whole: false,
    }
    shared.set(backend, this.state)
  }

  /**
   * Every chat, newest first. A header that does not say how many messages its chat has (a backend
   * may leave that out) has them counted - once for every change of it.
   */
  list(): Promise<ChatSummary[]> {
    return this.afterWrites(async () => {
      const out: ChatSummary[] = []
      for (const head of await readAllPages(this.backend, 'chats.list', {})) {
        const said = head.messageCount
        const messageCount = typeof said === 'number' ? said : await this.count(head)
        out.push({ ...headerOf(head), messageCount })
      }
      return out.sort(byRecency)
    })
  }

  /**
   * A chat only to be looked at (the search reads every one): no mark is made of it, so reading
   * them all pushes none of the open chats' marks out.
   */
  peek(id: string): Promise<ChatRecord | undefined> {
    return this.afterWrites(async () => (await this.read(id))?.record)
  }

  /**
   * A chat and the mark of what was read, for the `ChatBase` of the window that takes it. The mark
   * is not enumerable: it is in no copy of the record, a backup's for one.
   */
  get(id: string): Promise<(ChatRecord & { mark?: ChatMark }) | undefined> {
    return this.afterWrites(async () => {
      const read = await this.read(id)
      if (!read) return undefined
      const value = this.mark(read.seen)
      return Object.defineProperty(read.record, 'mark', {
        value,
        writable: true,
        configurable: true,
      })
    })
  }

  save(
    view: ChatRecord,
    base: ChatBase | undefined,
    texts?: AttachmentTexts,
  ): Promise<{ record: ChatRecord; merged: boolean; mark: ChatMark | undefined }> {
    const taken = take(view, this.state.keyed, base)
    const shown = { ...view, messages: [...view.messages] }
    const draft = isDraft(shown)
    return this.state.turn(async () => {
      const key = keyOf(taken.id)
      // Asked here, not at the call: a save before this one may have moved what the base saw.
      const seen = base && this.seenBy(key.id, base, taken)
      // Two cases the backend's writes do not know, left to `mergeChatRecord` on the whole chat:
      // another window wrote since and what this one saved while it was answering is stored (the
      // backend's merge would add it again); a turn shown from another tab's run is not written
      // from here, and what is stored of it must stay (a write of the view would drop it).
      const drafted = !!base?.drafts?.size && (await this.savedSince(key.id, base, seen, taken))
      if (drafted || view.messages.some((m) => m.remote && m.runId)) {
        let merged = false
        const merge = (stored: ChatRecord | undefined) => {
          const since = drafted ? { ...base!, updatedAt: -1 } : base
          const out = mergeChatRecord(shown, stored, since, texts)
          merged = out.merged
          return out.record
        }
        const record = await this.rewrite(taken.id, merge, draft)
        return { record, merged, mark: undefined }
      }
      if (seen?.ordered && !this.state.whole) {
        const head = await this.patch(taken, seen, base!, draft)
        if (head) return this.saved(taken, head, base, shown)
      }
      let from =
        base && (seen ? this.baseOf(base, seen, taken) : await this.unmarked(key.id, base, taken))
      if (key.legacyKey !== undefined && !(await this.head(key.id))) {
        // `saveChat` cannot give a chat the key it has (`legacyKey`): the header goes first. Should
        // the chat hold messages now (another tab made it meanwhile), the view is merged into them.
        from = await this.begin(taken)
      }
      const lost = this.state.unanswered.get(key.id)
      if (lost) from = await this.afterLost(taken, base, from, lost)
      const answer = await this.saveChat(taken, base, from, texts)
      wrote(this.dbName, taken.id, draft)
      if (!answer.merged) return this.saved(taken, answer.head, base, shown, answer.rows)
      const { record, seen: now } = this.recordOf(answer.head, answer.rows)
      return { record, merged: true, mark: this.mark(now) }
    })
  }

  /** A view written as it is: what it holds is what is stored, at `head`'s counter. */
  private saved(
    taken: Taken,
    head: PlainObject,
    base: ChatBase | undefined,
    shown: ChatRecord,
    rows?: PlainObject[],
  ): { record: ChatRecord; merged: false; mark: ChatMark } {
    const seen: Seen = {
      chatId: String(head.id),
      changeSeq: Number(head.changeSeq),
      ids: taken.ids,
      objects: taken.objects,
      shots: taken.shots,
      ordered: rows === undefined || grows(rows),
    }
    for (const m of seen.objects) this.state.stamps.set(m, seen.changeSeq)
    if (base) this.state.from.set(base, { mark: base.mark, seen })
    const messages = shown.messages.filter((m) => !m.remote)
    const record = { ...shown, messages, updatedAt: Number(head.contentAt) }
    return { record, merged: false, mark: this.mark(seen) }
  }

  /**
   * The save of what changed since `seen`. Null when the whole view has to go: the chat is not at
   * that counter (`stale`), a message moved, or the backend has no `patchChat`. Every other failure
   * is the caller's.
   */
  private async patch(
    taken: Taken,
    seen: Seen,
    base: ChatBase,
    draft: boolean,
  ): Promise<PlainObject | null> {
    const at = new Map(seen.ids.map((id, j) => [id, j]))
    const n = taken.objects.length
    const changed: number[] = []
    let last = -1
    for (let i = 0; i < n; i += 1) {
      const j = at.get(taken.ids[i]!)
      if (j !== undefined) {
        // What stays keeps its place: a message that moved is not one a patch can say.
        if (j < last) return null
        last = j
      }
      const m = taken.objects[i]!
      if (
        j === undefined ||
        m !== seen.objects[j] ||
        !sameFields(taken.shots[i]!, seen.shots[j]!) ||
        m.pending ||
        i >= n - TAIL
      ) {
        changed.push(i)
      }
    }
    const kept = new Set(taken.ids)
    const id = keyOf(taken.id).id
    const usage = await taken.usage
    const put = await Promise.all(
      changed.map(async (i) => ({
        json: await taken.json(i),
        after: i === 0 ? null : taken.ids[i - 1]!,
      })),
    )
    let answer: PlainObject | null
    try {
      answer = asObject(
        await this.backend.call('messages.patchChat', {
          id,
          since: seen.changeSeq,
          title: taken.title,
          createdAt: millis(taken.createdAt),
          contentAt: millis(taken.updatedAt),
          ...(usage === undefined ? {} : { usage }),
          ...(taken.source === undefined ? {} : { source: taken.source }),
          put,
          remove: seen.ids.filter((m) => !kept.has(m)),
        }),
      )
    } catch (e) {
      if (unknownOp(e, 'messages.patchChat')) {
        this.state.whole = true
        return null
      }
      this.lose(id, taken, base)
      throw e
    }
    if (answer?.stale === true) return null
    const head = asObject(answer?.chat)
    if (!head) {
      this.lose(id, taken, base)
      throw new Error('the chat could not be saved')
    }
    this.answered(id, base)
    this.state.counts.set(id, { changeSeq: Number(head.changeSeq), count: n })
    wrote(this.dbName, taken.id, draft)
    return head
  }

  /** A record written as it is: what is stored of the chat is replaced by it. */
  put(record: ChatRecord): Promise<void> {
    const taken = take(record, this.state.keyed)
    return this.state.turn(async () => {
      for (let attempt = 0; attempt < TRIES; attempt += 1) {
        const head = await this.head(keyOf(taken.id).id)
        if (await this.write(taken, head)) return announce(this.dbName, 'chats', 'put', taken.id)
      }
      throw new Error(`the chat "${taken.id}" kept changing while it was written`)
    })
  }

  /**
   * Write what `merge` makes of the stored record. No other tab's save is lost between the read and
   * the write: the write is refused when the chat was saved meanwhile, and the whole is done again
   * (`merge` may be called more than once). Resolves with what `merge` answered.
   */
  putMerged(
    id: string,
    merge: (stored: ChatRecord | undefined) => ChatRecord,
  ): Promise<ChatRecord> {
    return this.state.turn(() => this.rewrite(id, merge))
  }

  /** `putMerged`, in the turn of its caller. */
  private async rewrite(
    id: string,
    merge: (stored: ChatRecord | undefined) => ChatRecord,
    draft = false,
  ): Promise<ChatRecord> {
    for (let attempt = 0; attempt < TRIES; attempt += 1) {
      const read = await this.read(id)
      const next = merge(read?.record)
      if (
        next === read?.record ||
        (await this.write(take(next, this.state.keyed), read?.head ?? null))
      ) {
        wrote(this.dbName, id, draft)
        return next
      }
    }
    throw new Error(`the chat "${id}" kept changing while it was written`)
  }

  /** The stored chat was written after what `base` stands for. */
  private async savedSince(
    chatId: string,
    base: ChatBase,
    seen: Seen | undefined,
    taken: Taken,
  ): Promise<boolean> {
    const head = await this.head(chatId)
    if (!head) return false
    if (seen) return Number(head.changeSeq) > this.baseOf(base, seen, taken).changeSeq
    // No mark (this window's last write was a merge): by the content's time.
    return Number(head.contentAt) > millis(base.updatedAt)
  }

  delete(id: string): Promise<void> {
    return this.state.turn(async () => {
      const key = keyOf(id).id
      await this.backend.call('chats.delete', { id: key })
      this.state.counts.delete(key)
      this.state.unanswered.delete(key)
      announce(this.dbName, 'chats', 'delete', id)
    })
  }

  /** `job` after every write made before this call, holding none of the later ones up. */
  private afterWrites<T>(job: () => Promise<T>): Promise<T> {
    return this.state.turn(async () => undefined).then(job)
  }

  private async head(id: string): Promise<PlainObject | null> {
    return asObject(await this.backend.call('chats.get', { id }))
  }

  /**
   * The chat and the header its base stands for. The header is read FIRST: a write between it and
   * the messages leaves the base older than what was read, and an older base only makes the next
   * save merge - it never deletes. The messages of a chat of one page are one transaction's; more
   * pages are read again while another tab writes (every write of a message moves the header's
   * counter), and after a few tries taken as they are: reading a chat does not fail because another
   * tab is busy with it.
   */
  private async read(
    id: string,
  ): Promise<{ record: ChatRecord; head: PlainObject; seen: Seen } | undefined> {
    const chatId = keyOf(id).id
    for (let attempt = 1; ; attempt += 1) {
      const head = await this.head(chatId)
      if (!head) return undefined
      const rows = await readAllPages(this.backend, 'messages.list', { chatId })
      if (rows.length > 0 && rows.length < PAGE) return { ...this.recordOf(head, rows), head }
      const after = await this.head(chatId)
      // No messages: also what a chat deleted meanwhile answers.
      if (after?.changeSeq === head.changeSeq || (after && attempt >= TRIES)) {
        return { ...this.recordOf(head, rows), head }
      }
    }
  }

  /** The record of a header and its rows, and what a view that takes it has seen. */
  private recordOf(head: PlainObject, rows: PlainObject[]): { record: ChatRecord; seen: Seen } {
    // Once each, however the pages of a chat that was being written fell.
    const once = [...new Map(rows.map((r) => [r.msgId, r])).values()]
    const messages = once.map(messageOf)
    const chat = headerOf(head)
    const changeSeq = Number(head.changeSeq)
    once.forEach((r, i) => {
      if (typeof r.legacyKey === 'string') this.state.keyed.set(messages[i]!, chat.id)
      this.state.stamps.set(messages[i]!, changeSeq)
    })
    const seen: Seen = {
      chatId: String(head.id),
      changeSeq,
      ids: once.map((r) => String(r.msgId)),
      objects: messages,
      shots: messages.map((m) => ({ ...m })),
      ordered: grows(once),
    }
    return { record: { ...chat, messages }, seen }
  }

  /** A mark for what a view now has of a chat: a new one each time, for `ChatBase.mark`. */
  private mark(seen: Seen): ChatMark {
    const mark = crypto.randomUUID()
    this.keep(mark, seen)
    return mark
  }

  /** `seen` under `mark`, as the one used last. */
  private keep(mark: ChatMark, seen: Seen): void {
    const { marks } = this.state
    const views = marks.get(seen.chatId) ?? new Map<ChatMark, Seen>()
    views.delete(mark)
    views.set(mark, seen)
    if (views.size > VIEWS) views.delete(views.keys().next().value!)
    marks.delete(seen.chatId)
    marks.set(seen.chatId, views)
    if (marks.size > CHATS) marks.delete(marks.keys().next().value!)
  }

  /**
   * What the view of `base` last read or wrote: what its mark was handed out for, or what a save
   * already made from this very base wrote, while the view still holds it (saves not waited for).
   * A view is never told apart by its messages or its time: views may share them. No mark, or one
   * not known here: nothing.
   */
  private seenBy(chatId: string, base: ChatBase, taken: Taken): Seen | undefined {
    const { mark } = base
    if (mark === undefined) return undefined
    const wrote = this.state.from.get(base)
    if (wrote?.mark === mark && wrote.seen.chatId === chatId) {
      if (continues(taken, base, wrote.seen)) return wrote.seen
    }
    const seen = this.state.marks.get(chatId)?.get(mark)
    if (seen) this.keep(mark, seen)
    return seen
  }

  /** The `base` of `messages.saveChat` for a window's `ChatBase` that has seen `seen`. */
  private baseOf(base: ChatBase, seen: Seen, taken: Taken): SaveBase {
    const had = new Set(seen.objects)
    return {
      contentAt: millis(base.updatedAt),
      changeSeq: seen.changeSeq,
      known: taken.objects.flatMap((m, i) => (base.known.has(m) || had.has(m) ? [i] : [])),
    }
  }

  /**
   * The base of a view with no mark known here. A save already made from this very base says what
   * the view has seen, while it still holds what that save wrote. Else the counter is the oldest a
   * message the base knows was read or written at, and the chat is merged - which deletes nothing -
   * when it holds newer content than the base, as the old history merges: the counters of objects
   * alone miss a save made by a view that shares them. With no message known at all, the content's
   * time alone decides, as there.
   */
  private async unmarked(chatId: string, base: ChatBase, taken: Taken): Promise<SaveBase> {
    const wrote = this.state.from.get(base)
    if (wrote?.seen.chatId === chatId && continues(taken, base, wrote.seen)) {
      return this.baseOf(base, wrote.seen, taken)
    }
    let at: number | undefined
    for (const m of base.known) {
      const stamp = this.state.stamps.get(m)
      if (stamp !== undefined && (at === undefined || stamp < at)) at = stamp
    }
    const contentAt = millis(base.updatedAt)
    const head = await this.head(chatId)
    const newer = head !== null && Number(head.contentAt) > contentAt
    return {
      contentAt,
      changeSeq: newer ? 0 : (at ?? Number(head?.changeSeq ?? 0)),
      known: taken.objects.flatMap((m, i) => (base.known.has(m) ? [i] : [])),
    }
  }

  /** A save from `base` did not say what it did. */
  private lose(chatId: string, taken: Taken, base: ChatBase | undefined): void {
    const lost = this.state.unanswered.get(chatId) ?? []
    const { title, ids, objects, shots } = taken
    lost.push({ base, title, ids, objects, shots })
    if (lost.length > LOST) lost.shift()
    this.state.unanswered.set(chatId, lost)
  }

  /** A save from `base` was answered: nothing of that window is open any more. */
  private answered(chatId: string, base: ChatBase | undefined): void {
    const lost = this.state.unanswered.get(chatId)?.filter((l) => l.base !== base)
    if (lost?.length) this.state.unanswered.set(chatId, lost)
    else this.state.unanswered.delete(chatId)
  }

  /**
   * The base of a save that follows saves of the chat whose answers did not come. What they carried
   * and is stored now is known, so the merge does not add it again. When the chat is exactly what
   * one of them was to write, nothing was saved after it: the window it came from (or one that holds
   * all of it) is saved as it is.
   */
  private async afterLost(
    taken: Taken,
    base: ChatBase | undefined,
    from: SaveBase | undefined,
    lost: Unanswered[],
  ): Promise<SaveBase | undefined> {
    const chatId = keyOf(taken.id).id
    const head = await this.head(chatId)
    if (!head) return from
    const rows = await readAllPages(this.backend, 'messages.list', { chatId })
    let goesOn = false
    for (const one of lost) {
      if (head.title !== one.title || rows.length !== one.ids.length) continue
      if (!rows.every((r, i) => r.msgId === one.ids[i])) continue
      const sent = await Promise.all(
        one.shots.map((m, i) =>
          jsonOf(m, one.ids[i]!, this.state.keyed.get(one.objects[i]!) === taken.id).catch(
            () => null,
          ),
        ),
      )
      if (!rows.every((r, i) => sameJson(r.json, sent[i]))) continue
      goesOn ||= (base !== undefined && one.base === base) || continues(taken, base, one)
    }
    // Each stored message stands for one of the view's: by what it says (a merge gives a new id).
    const stored = new Map<string, number>()
    for (const r of rows) {
      const text = contentOf(r.json)
      stored.set(text, (stored.get(text) ?? 0) + 1)
    }
    const takes = async (i: number): Promise<boolean> => {
      const text = contentOf(await taken.json(i))
      const left = stored.get(text) ?? 0
      if (left > 0) stored.set(text, left - 1)
      return left > 0
    }
    // What the window knows already stands for its own first.
    const known = new Set(from?.known)
    for (const i of known) await takes(i)
    const carried = new Set(lost.flatMap((l) => l.objects))
    for (let i = 0; i < taken.objects.length; i += 1) {
      if (!known.has(i) && carried.has(taken.objects[i]!) && (await takes(i))) known.add(i)
    }
    return {
      contentAt: millis(base?.updatedAt ?? taken.updatedAt),
      changeSeq: goesOn ? Number(head.changeSeq) : (from?.changeSeq ?? 0),
      known: [...known].sort((a, b) => a - b),
    }
  }

  private async saveChat(
    taken: Taken,
    window: ChatBase | undefined,
    base: SaveBase | undefined,
    texts?: AttachmentTexts,
  ): Promise<{ merged: boolean; head: PlainObject; rows: PlainObject[] }> {
    const usage = await taken.usage
    const messages = await Promise.all(taken.objects.map((_, i) => taken.json(i)))
    const id = keyOf(taken.id).id
    let answer: PlainObject | null
    try {
      answer = asObject(
        await this.backend.call('messages.saveChat', {
          id,
          title: taken.title,
          createdAt: millis(taken.createdAt),
          contentAt: millis(taken.updatedAt),
          ...(usage === undefined ? {} : { usage }),
          ...(taken.source === undefined ? {} : { source: taken.source }),
          messages: messages.map((json) => ({ json })),
          ...(base === undefined ? {} : { base }),
          ...(texts?.voiceMessage === undefined
            ? {}
            : { texts: { voiceMessage: texts.voiceMessage } }),
        }),
      )
    } catch (e) {
      this.lose(id, taken, window)
      throw e
    }
    const head = asObject(answer?.chat)
    if (!answer || !head || !Array.isArray(answer.messages)) {
      this.lose(id, taken, window)
      throw new Error('the chat could not be saved')
    }
    this.answered(id, window)
    const rows = answer.messages as PlainObject[]
    // The answer holds every message the chat has at this counter: the list need not count them.
    this.state.counts.set(String(head.id), {
      changeSeq: Number(head.changeSeq),
      count: rows.length,
    })
    return { merged: answer.merged === true, head, rows }
  }

  /**
   * A chat begun by its header. The base under which the record saved next is taken as it is - or
   * none (the merge, which deletes nothing) when the chat turns out to hold messages.
   */
  private async begin(taken: Taken) {
    const head = await this.putHeader(taken)
    const page = asObject(
      await this.backend.call('messages.list', { chatId: String(head.id), limit: 1 }),
    )
    if (!Array.isArray(page?.items) || page.items.length > 0) return undefined
    return { contentAt: Number(head.contentAt), changeSeq: Number(head.changeSeq), known: [] }
  }

  private async putHeader(taken: Taken): Promise<PlainObject> {
    const key = keyOf(taken.id)
    const usage = await taken.usage
    const head = asObject(
      await this.backend.call('chats.put', {
        ...key,
        title: taken.title,
        createdAt: millis(taken.createdAt),
        contentAt: millis(taken.updatedAt),
        ...(usage === undefined ? {} : { usage }),
        ...(taken.source === undefined ? {} : { source: taken.source }),
      }),
    )
    if (!head) throw new Error('the chat could not be saved')
    return head
  }

  /**
   * `record` in place of what `head` is the header of (null: nothing stored). False: the chat was
   * saved since `head` was read, and nothing of its messages was changed.
   */
  private async write(taken: Taken, head: PlainObject | null): Promise<boolean> {
    let at = head
    if (!at && keyOf(taken.id).legacyKey !== undefined) at = await this.putHeader(taken)
    // A base that knows every message: should the chat have been saved since, the merge adds
    // nothing of this record to it.
    const answer = await this.saveChat(taken, undefined, {
      contentAt: millis(taken.updatedAt),
      changeSeq: at ? Number(at.changeSeq) : 0,
      known: taken.objects.map((_, i) => i),
    })
    if (answer.merged) return false
    // `saveChat` never moves a chat back in time; a record that is written as it is does.
    if (Number(answer.head.contentAt) !== millis(taken.updatedAt)) await this.putHeader(taken)
    return true
  }

  private async count(head: PlainObject): Promise<number> {
    const chatId = String(head.id)
    const changeSeq = Number(head.changeSeq)
    const had = this.state.counts.get(chatId)
    if (had?.changeSeq === changeSeq) return had.count
    let count = 0
    let cursor: string | undefined
    do {
      const page = asObject(
        await this.backend.call('messages.list', {
          chatId,
          limit: PAGE,
          ...(cursor === undefined ? {} : { cursor }),
        }),
      )
      count += Array.isArray(page?.items) ? page.items.length : 0
      cursor = typeof page?.next === 'string' ? page.next : undefined
    } while (cursor !== undefined)
    this.state.counts.set(chatId, { changeSeq, count })
    return count
  }
}

/** A chat's header as the fields of a record. */
const headerOf = (head: PlainObject): Omit<Sourced, 'messages'> => ({
  id: typeof head.legacyKey === 'string' ? head.legacyKey : String(head.id),
  title: String(head.title),
  createdAt: Number(head.createdAt),
  updatedAt: Number(head.contentAt),
  ...(head.usage === null || head.usage === undefined
    ? {}
    : { totalUsage: unplain(head.usage) as ChatRecord['totalUsage'] }),
  ...(typeof head.source === 'string' ? { source: head.source } : {}),
})

/**
 * `record` as it is now. The messages the base does not know, those still being written and the
 * last few are cloned at once, as a put clones; the others are the very objects the base read or
 * wrote, and are cloned only if the whole view has to go.
 */
const take = (record: Sourced, keyed: Shared['keyed'], base?: ChatBase): Taken => {
  const local = record.messages.filter((m) => !m.remote)
  const shots = local.map((m) => ({ ...m }))
  const ids = messageIds(record.id, record.messages)
  const encoded: (Promise<PlainObject> | undefined)[] = []
  const json = (i: number): Promise<PlainObject> => {
    let out = encoded[i]
    if (!out) {
      out = encoded[i] = jsonOf(shots[i]!, ids[i]!, keyed.get(local[i]!) === record.id)
      // Awaited by the write, when its turn comes: not unhandled until then.
      out.catch(() => undefined)
    }
    return out
  }
  for (let i = 0; i < local.length; i += 1) {
    if (!base?.known.has(local[i]!) || local[i]!.pending || i >= local.length - TAIL) void json(i)
  }
  const usage =
    record.totalUsage === undefined ? Promise.resolve(undefined) : encodeStored(record.totalUsage)
  usage.catch(() => undefined)
  return {
    id: record.id,
    title: typeof record.title === 'string' ? record.title : 'New chat',
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    ...(typeof record.source === 'string' ? { source: record.source } : {}),
    usage,
    objects: local,
    shots,
    ids,
    json,
  }
}

/**
 * The ids the messages of a chat are stored under (those of the view's own: a `remote` one is not
 * stored). A valid id is its own, a repeated one `<id>~<k>`. The others are placed round those: a
 * message with no id gets `legacy-<hash of the chat and the place>`, by the move's place (the
 * whole list), one that breaks the rules of an id its encoding. The same view gives the same ids,
 * so saving it again adds nothing.
 */
const messageIds = (chatId: string, messages: readonly ChatMessage[]): string[] => {
  const valid: [number, string][] = []
  const made: [number, string][] = []
  let at = 0
  messages.forEach((m, i) => {
    if (m.remote) return
    const id: unknown = m.id
    if (typeof id !== 'string') made.push([at, generatedMessageId(chatId, i)])
    else if (breaksIdRules(id)) made.push([at, legacyId(id)])
    else valid.push([at, id])
    at += 1
  })
  const placed = [...valid, ...made]
  const unique = uniqueMessageIds(placed.map(([, id]) => id))
  const out: string[] = new Array<string>(at)
  placed.forEach(([i], k) => (out[i] = unique[k]!))
  return out
}

/**
 * Whether a view still holds what a save wrote: each message of it, or a later state of the same
 * turn under its id, and none of the base's that the save had removed.
 */
const continues = (
  taken: Taken,
  base: ChatBase | undefined,
  wrote: { ids: string[]; objects: ChatMessage[] },
): boolean => {
  const held = new Set(taken.objects)
  const under = new Map(taken.ids.map((id, i) => [id, taken.objects[i]!]))
  const later = (now: ChatMessage | undefined, then: ChatMessage) =>
    now !== undefined &&
    now.role === then.role &&
    typeof then.startedAt === 'number' &&
    now.startedAt === then.startedAt
  if (!wrote.objects.every((m, j) => held.has(m) || later(under.get(wrote.ids[j]!), m))) {
    return false
  }
  const kept = new Set(wrote.ids)
  return taken.objects.every((m, i) => !base?.known.has(m) || kept.has(taken.ids[i]!))
}

/** Whether the positions of rows in reading order only grow. */
const grows = (rows: PlainObject[]): boolean =>
  rows.every((r, i) => i === 0 || Number(r.ord) > Number(rows[i - 1]!.ord))

/** Whether two shallow copies of a message hold the same values in the same fields. */
const sameFields = (a: ChatMessage, b: ChatMessage): boolean => {
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((k) => k in b && Object.is(a[k as keyof ChatMessage], b[k as keyof ChatMessage]))
  )
}

/** A stored JSON value as text, the keys of its objects in one order. */
const textOf = (v: unknown): string =>
  JSON.stringify(v, (_, x: unknown) => {
    const o = asObject(x)
    return o ? Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1))) : x
  })

const sameJson = (a: unknown, b: unknown): boolean => textOf(a) === textOf(b)

/** What a stored message says, whatever id it is under. */
const contentOf = (json: unknown): string => textOf({ ...(asObject(json) ?? {}), id: null })

/** Where a message keeps the fields set aside: no field of a message is stored under this key. */
const ASIDE = '@aside'

const isText = (v: unknown) => typeof v === 'string'

/** An object whose `fields`, where it has them, are all what `is` says. */
const holds = (v: unknown, fields: string[], is: (x: unknown) => boolean): boolean => {
  const o = asObject(v)
  return o !== null && fields.every((f) => !(f in o) || is(o[f]))
}

const isListOf = (v: unknown, fields: string[]) =>
  Array.isArray(v) && v.every((x) => holds(x, fields, isText))

/** What the contract's `ChatMessage` takes in each field it names (`startedAt`: anything). */
const TAKES: Record<string, (v: unknown) => boolean> = {
  role: isText,
  content: isText,
  remote: (v) => typeof v === 'boolean',
  usage: (v) =>
    holds(
      v,
      [
        'inputTokens',
        'outputTokens',
        'totalTokens',
        'reasoningTokens',
        'cachedInputTokens',
        'cacheWriteTokens',
      ],
      (n) => typeof n === 'number',
    ),
  attachments: (v) => isListOf(v, ['name', 'mediaType']),
  transcripts: (v) => isListOf(v, ['source', 'text']),
}

/**
 * A field the contract would refuse the whole chat for (`usage: null`, a count that is not a
 * number) is kept under `@aside`: to the contract and to a merge it is absent. `role` it requires,
 * so an empty one stands in.
 */
const setAside = (json: PlainObject): void => {
  const aside: Record<string, unknown[]> = {}
  for (const [field, takes] of Object.entries(TAKES)) {
    const has = field in json
    if (has ? takes(json[field]) : field !== 'role') continue
    aside[field] = has ? [json[field]] : []
    if (field === 'role') json.role = ''
    else delete json[field]
  }
  if (Object.keys(aside).length > 0) json[ASIDE] = aside
}

/**
 * A message as the store keeps it: the store's encoding, under the id it is given. An id that
 * breaks the rules of one is kept beside the other fields set aside, and read back - unless its
 * row keeps it already (`keyed`: a row the move wrote).
 */
const jsonOf = async (message: ChatMessage, id: string, keyed: boolean): Promise<PlainObject> => {
  const json = (await encodeStored(message)) as PlainObject
  const own = json.id
  json.id = id
  setAside(json)
  if (!keyed && typeof own === 'string' && breaksIdRules(own)) {
    json[ASIDE] = { ...(json[ASIDE] as Record<string, unknown[]> | undefined), id: [own] }
  }
  return json
}

/** A stored row as a message: the key the move kept, or the id set aside, over its encoding. */
const messageOf = (row: PlainObject): ChatMessage => {
  const { [ASIDE]: aside, ...json } = row.json as PlainObject
  for (const [field, kept] of Object.entries((aside ?? {}) as Record<string, unknown[]>)) {
    if (kept.length > 0) json[field] = kept[0]
    else delete json[field]
  }
  const own = (aside as Record<string, unknown[]> | undefined)?.id?.[0]
  return {
    ...(unplain(json) as ChatMessage),
    id:
      typeof row.legacyKey === 'string'
        ? row.legacyKey
        : typeof own === 'string'
          ? own
          : String(row.msgId),
  }
}
