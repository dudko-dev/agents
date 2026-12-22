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
// "Saved since" is the store's counter (`changeSeq`), never a clock. The `ChatBase` a host hands
// back carries no counter, so this store keeps it beside the very message objects it read or wrote:
// the base names those objects (`known`), and they name the counter they were seen at. A base of
// objects this store never saw counts as "saved since" - the merge, which deletes nothing.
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
  byRecency,
  type AttachmentTexts,
  type ChatBase,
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
  type PlainObject,
  type PortBackend,
} from './ports.ts'

export interface PortChatHistoryOptions {
  /**
   * The name the tabs share the store under (the core's change channel): the `chats` notices go
   * out under it. Absent: nothing is announced - the store of one tab.
   */
  dbName?: string
}

/** A record with the field the app's backup may carry beside those of `ChatRecord`. */
type Sourced = ChatRecord & { source?: string }

/** A record as it was at a call: its header, and its messages in the store's form. */
interface Taken {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  source?: string
  usage: Promise<unknown>
  /** The record's own: a turn followed from another window (`remote`) is never saved. */
  messages: Promise<PlainObject[]>
}

/** What every store over one backend shares. */
interface Shared {
  /** The writes of the stores over the backend, one after the other in the order they were made. */
  turn: ReturnType<typeof inOrder>
  /** The header's `changeSeq` a message object was read or written at. */
  seen: WeakMap<ChatMessage, number>
  /** How many messages a chat had at a `changeSeq` (the ports' headers do not say). */
  counts: Map<string, { changeSeq: number; count: number }>
}

const shared = new WeakMap<PortBackend, Shared>()

/** How many times a read or a write another tab got in the way of is started over. */
const TRIES = 3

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
      seen: new WeakMap(),
      counts: new Map(),
    }
    shared.set(backend, this.state)
  }

  /**
   * Every chat, newest first. The headers of the ports say nothing of how many messages a chat has,
   * so a chat's are counted - once for every change of it.
   */
  list(): Promise<ChatSummary[]> {
    return this.afterWrites(async () => {
      const out: ChatSummary[] = []
      for (const head of await readAllPages(this.backend, 'chats.list', {})) {
        out.push({ ...headerOf(head), messageCount: await this.count(head) })
      }
      return out.sort(byRecency)
    })
  }

  get(id: string): Promise<ChatRecord | undefined> {
    return this.afterWrites(async () => (await this.read(id))?.record)
  }

  save(
    view: ChatRecord,
    base: ChatBase | undefined,
    texts?: AttachmentTexts,
  ): Promise<{ record: ChatRecord; merged: boolean }> {
    const taken = take(view)
    const shown = { ...view, messages: [...view.messages] }
    const local = shown.messages.filter((m) => !m.remote)
    return this.state.turn(async () => {
      const key = keyOf(taken.id)
      // Asked here, not at the call: a save before this one may have moved what the base saw.
      let from = base && this.baseOf(base, local)
      if (key.legacyKey !== undefined && !(await this.head(key.id))) {
        // `saveChat` cannot give a chat the key it has (`legacyKey`): the header goes first. Should
        // the chat hold messages now (another tab made it meanwhile), the view is merged into them.
        from = await this.begin(taken)
      }
      const answer = await this.saveChat(taken, from, texts)
      announce(this.dbName, 'chats', 'put', taken.id)
      if (answer.merged) return { record: this.recordOf(answer.head, answer.rows), merged: true }
      // What the window holds is what is stored: its objects are what it saw at this counter.
      for (const m of local) this.state.seen.set(m, Number(answer.head.changeSeq))
      return {
        record: { ...shown, messages: local, updatedAt: Number(answer.head.contentAt) },
        merged: false,
      }
    })
  }

  /** A record written as it is: what is stored of the chat is replaced by it. */
  put(record: ChatRecord): Promise<void> {
    const taken = take(record)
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
    return this.state.turn(async () => {
      for (let attempt = 0; attempt < TRIES; attempt += 1) {
        const read = await this.read(id)
        const next = merge(read?.record)
        if (next === read?.record || (await this.write(take(next), read?.head ?? null))) {
          announce(this.dbName, 'chats', 'put', id)
          return next
        }
      }
      throw new Error(`the chat "${id}" kept changing while it was written`)
    })
  }

  delete(id: string): Promise<void> {
    return this.state.turn(async () => {
      const key = keyOf(id).id
      await this.backend.call('chats.delete', { id: key })
      this.state.counts.delete(key)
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
  private async read(id: string): Promise<{ record: ChatRecord; head: PlainObject } | undefined> {
    const chatId = keyOf(id).id
    for (let attempt = 1; ; attempt += 1) {
      const head = await this.head(chatId)
      if (!head) return undefined
      const rows = await readAllPages(this.backend, 'messages.list', { chatId })
      if (rows.length > 0 && rows.length < PAGE) return { record: this.recordOf(head, rows), head }
      const after = await this.head(chatId)
      // No messages: also what a chat deleted meanwhile answers.
      if (after?.changeSeq === head.changeSeq || (after && attempt >= TRIES)) {
        return { record: this.recordOf(head, rows), head }
      }
    }
  }

  /** The record of a header and its rows, its messages remembered at the header's counter. */
  private recordOf(head: PlainObject, rows: PlainObject[]): ChatRecord {
    // Once each, however the pages of a chat that was being written fell.
    const messages = [...new Map(rows.map((r) => [r.msgId, r])).values()].map(messageOf)
    for (const m of messages) this.state.seen.set(m, Number(head.changeSeq))
    return { ...headerOf(head), messages }
  }

  /** The `base` of `messages.saveChat` for a window's `ChatBase`. */
  private baseOf(base: ChatBase, local: ChatMessage[]) {
    let changeSeq: number | undefined
    for (const m of base.known) {
      const at = this.state.seen.get(m)
      if (at !== undefined && (changeSeq === undefined || at < changeSeq)) changeSeq = at
    }
    return {
      contentAt: millis(base.updatedAt),
      changeSeq: changeSeq ?? 0,
      known: local.flatMap((m, i) => (base.known.has(m) ? [i] : [])),
    }
  }

  private async saveChat(
    taken: Taken,
    base: { contentAt: number; changeSeq: number; known: number[] } | undefined,
    texts?: AttachmentTexts,
  ): Promise<{ merged: boolean; head: PlainObject; rows: PlainObject[] }> {
    const usage = await taken.usage
    const answer = asObject(
      await this.backend.call('messages.saveChat', {
        id: keyOf(taken.id).id,
        title: taken.title,
        createdAt: millis(taken.createdAt),
        contentAt: millis(taken.updatedAt),
        ...(usage === undefined ? {} : { usage }),
        ...(taken.source === undefined ? {} : { source: taken.source }),
        messages: (await taken.messages).map((json) => ({ json })),
        ...(base === undefined ? {} : { base }),
        ...(texts?.voiceMessage === undefined
          ? {}
          : { texts: { voiceMessage: texts.voiceMessage } }),
      }),
    )
    const head = asObject(answer?.chat)
    if (!answer || !head || !Array.isArray(answer.messages)) {
      throw new Error('the chat could not be saved')
    }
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
    const answer = await this.saveChat(taken, {
      contentAt: millis(taken.updatedAt),
      changeSeq: at ? Number(at.changeSeq) : 0,
      known: (await taken.messages).map((_, i) => i),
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

/** `record` as it is now (the clone a put would take), its messages and usage in the store's form. */
const take = (record: Sourced): Taken => {
  const local = record.messages.filter((m) => !m.remote)
  const ids = messageIds(record.id, local)
  const messages = Promise.all(local.map((m, i) => jsonOf(m, ids[i]!)))
  const usage =
    record.totalUsage === undefined ? Promise.resolve(undefined) : encodeStored(record.totalUsage)
  // Awaited by the write, when its turn comes: not unhandled until then.
  messages.catch(() => undefined)
  usage.catch(() => undefined)
  return {
    id: record.id,
    title: typeof record.title === 'string' ? record.title : 'New chat',
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    ...(typeof record.source === 'string' ? { source: record.source } : {}),
    usage,
    messages,
  }
}

/**
 * The ids the messages of a chat are stored under, by the rule of the move: `legacy-<hash of the
 * chat and the place>` for a message with none, the encoding of an id that breaks the rules of one,
 * `<id>~<k>` for a repeated one. The same view gives the same ids, so saving it again adds nothing.
 */
const messageIds = (chatId: string, messages: readonly ChatMessage[]): string[] =>
  uniqueMessageIds(
    messages.map((m, i) => {
      const id: unknown = m.id
      if (typeof id !== 'string') return generatedMessageId(chatId, i)
      return breaksIdRules(id) ? legacyId(id) : id
    }),
  )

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

/** A message as the store keeps it: the store's encoding, under the id it is given. */
const jsonOf = async (message: ChatMessage, id: string): Promise<PlainObject> => {
  const json = (await encodeStored(message)) as PlainObject
  json.id = id
  setAside(json)
  return json
}

/** A stored row as a message: the key it had wins over its encoding. */
const messageOf = (row: PlainObject): ChatMessage => {
  const { [ASIDE]: aside, ...json } = row.json as PlainObject
  for (const [field, kept] of Object.entries((aside ?? {}) as Record<string, unknown[]>)) {
    if (kept.length > 0) json[field] = kept[0]
    else delete json[field]
  }
  return {
    ...(unplain(json) as ChatMessage),
    id: typeof row.legacyKey === 'string' ? row.legacyKey : String(row.msgId),
  }
}
