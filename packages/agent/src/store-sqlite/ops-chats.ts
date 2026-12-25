// chats.* and messages.*, including the two saves of a whole chat: `messages.saveChat` (the merge
// of a window's view with what another window saved) and `messages.patchChat` (only what changed),
// each written as rows in one transaction.
import type { Args, OpGroup, StoreCore, Tx } from './core.ts'
import type { Row, Value } from './driver.ts'
import { isObj, mergeChat, placeOrds, type ChatRecord, type Json, type MergeBase } from './merge.ts'
import { ErrorCode, StorageError, compareCodePoints, jsonEquals, refId } from './ports.ts'
import { columns } from './tables.ts'

interface GivenMessage {
  json: Json
  blobRefs?: string[]
}

interface PatchMessage extends GivenMessage {
  after: string | null
}

const enc = (v: unknown): string => JSON.stringify(v)
const dec = (v: Value | undefined): Json => (typeof v === 'string' ? (JSON.parse(v) as Json) : null)
const sameRefs = (want: string[], have: string[]): boolean =>
  want.length === have.length && want.every((sha) => have.includes(sha))
const idOf = (json: Json): string => (json as { id: string }).id

export const chatOps = (core: StoreCore): OpGroup => {
  const chatRow = (owner: string, id: string): Row | undefined =>
    core.row('chats', 'owner_id = ? AND id = ?', owner, id)

  const live = (r: Row | undefined): r is Row => r !== undefined && r.deleted_at === null

  const header = (r: Row, owner: string): Record<string, unknown> => ({
    id: r.id,
    title: r.title,
    createdAt: r.created_at,
    contentAt: r.content_at,
    usage: dec(r.usage_json),
    source: r.source,
    legacyKey: r.legacy_key,
    changeSeq: r.change_seq,
    updatedAt: r.updated_at,
    messageCount: Number(
      core.db.get(
        'SELECT COUNT(*) AS n FROM messages WHERE owner_id = ? AND chat_id = ? ' +
          'AND deleted_at IS NULL',
        owner,
        String(r.id),
      )!.n,
    ),
  })

  const messageOut = (r: Row): Record<string, unknown> => ({
    msgId: r.msg_id,
    ord: r.ord,
    json: dec(r.json),
    legacyKey: r.legacy_key,
    changeSeq: r.change_seq,
    updatedAt: r.updated_at,
  })

  const messageRow = (owner: string, chatId: string, msgId: string): Row | undefined =>
    core.row('messages', 'owner_id = ? AND chat_id = ? AND msg_id = ?', owner, chatId, msgId)

  const liveMessages = (owner: string, chatId: string): Row[] =>
    core.db.all(
      `SELECT ${columns('messages')} FROM messages WHERE owner_id = ? AND chat_id = ? ` +
        'AND deleted_at IS NULL ORDER BY messages.ord, messages.msg_id',
      owner,
      chatId,
    )

  const dropMessage = (
    tx: Tx,
    owner: string,
    chatId: string,
    msgId: string,
    have?: string[],
  ): void => {
    core.tombstone(
      tx,
      'messages',
      'owner_id = ? AND chat_id = ? AND msg_id = ?',
      [owner, chatId, msgId],
      owner,
    )
    core.dropRefs(tx, owner, 'message', refId(chatId, msgId), have)
  }

  // What a message of the chat holds, for a call that asks it of many: the chat's references are
  // read once, when first asked. An answer is of before the call's own writes.
  const refsOfChat = (owner: string, chatId: string): ((msgId: string) => string[]) => {
    let all: Map<string, string[]> | undefined
    return (msgId) => (all ??= core.messageRefs(owner, chatId)).get(refId(chatId, msgId)) ?? []
  }

  // A message row written whole. The key an older store called it stays: it is not a save's to
  // change.
  const writeMessage = (
    tx: Tx,
    owner: string,
    chatId: string,
    msgId: string,
    ord: number,
    json: Json,
    legacyKey: string | null,
  ): { seq: number; at: number } => {
    const s = core.stamp(owner)
    tx.tick()
    core.db.run(
      'INSERT OR REPLACE INTO messages (owner_id, chat_id, msg_id, ord, json, legacy_key, ' +
        'change_seq, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)',
      owner,
      chatId,
      msgId,
      ord,
      enc(json),
      legacyKey,
      s.seq,
      s.at,
    )
    return s
  }

  interface Header {
    title: string
    createdAt: number
    contentAt: number
    usage: Json
    source: string | null
    legacyKey: string | null
  }

  const writeChat = (tx: Tx, owner: string, id: string, h: Header): void => {
    const s = core.stamp(owner)
    tx.tick()
    core.db.run(
      'INSERT OR REPLACE INTO chats (owner_id, id, title, created_at, content_at, usage_json, ' +
        'source, legacy_key, change_seq, updated_at, deleted_at) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)',
      owner,
      id,
      h.title,
      h.createdAt,
      h.contentAt,
      h.usage === null ? null : enc(h.usage),
      h.source,
      h.legacyKey,
      s.seq,
      s.at,
    )
  }

  const sameHeader = (stored: Row, h: Header): boolean =>
    stored.title === h.title &&
    stored.created_at === h.createdAt &&
    stored.content_at === h.contentAt &&
    jsonEquals(dec(stored.usage_json), h.usage) &&
    stored.source === h.source

  // ---- chats

  const put = (tx: Tx, a: Args, owner: string): unknown => {
    const id = a.id as string
    const legacy = core.legacyOf(chatRow(owner, id)?.legacy_key, a, id)
    writeChat(tx, owner, id, {
      title: a.title as string,
      createdAt: a.createdAt as number,
      contentAt: a.contentAt as number,
      usage: (a.usage ?? null) as Json,
      source: (a.source ?? null) as string | null,
      legacyKey: legacy,
    })
    tx.notice({ kind: 'chats', op: 'put', key: id })
    return header(chatRow(owner, id)!, owner)
  }

  const get = (a: Args, owner: string): unknown => {
    const r = chatRow(owner, a.id as string)
    return live(r) ? header(r, owner) : null
  }

  const list = (a: Args, owner: string): unknown =>
    core.page('chats.list', a, owner, {
      table: 'chats',
      types: 'nns',
      keys: ['content_at', 'created_at', 'id'],
      desc: [true, true, false],
      select: `SELECT ${columns('chats')} FROM chats WHERE owner_id = ? AND deleted_at IS NULL`,
      params: [owner],
      item: (r) => header(r, owner),
      keyOf: (r) => [r.content_at as number, r.created_at as number, r.id as string],
    })

  const rename = (tx: Tx, a: Args, owner: string): unknown => {
    const id = a.id as string
    if (!live(chatRow(owner, id))) {
      throw new StorageError(ErrorCode.notFound, `no chat ${id}`)
    }
    const s = core.stamp(owner)
    tx.tick()
    core.db.run(
      'UPDATE chats SET title = ?, change_seq = ?, updated_at = ? WHERE owner_id = ? AND id = ?',
      a.title as string,
      s.seq,
      s.at,
      owner,
      id,
    )
    tx.notice({ kind: 'chats', op: 'put', key: id })
    return header(chatRow(owner, id)!, owner)
  }

  const remove = (tx: Tx, a: Args, owner: string): unknown => {
    const id = a.id as string
    if (!live(chatRow(owner, id))) return { deleted: false }
    const messages = core.db
      .all(
        'SELECT CAST(msg_id AS BLOB) AS msg_id FROM messages WHERE owner_id = ? AND chat_id = ? ' +
          'AND deleted_at IS NULL ORDER BY messages.msg_id',
        owner,
        id,
      )
      .map((r) => String(r.msg_id))
    const held = refsOfChat(owner, id)
    for (const msgId of messages) dropMessage(tx, owner, id, msgId, held(msgId))
    core.tombstone(tx, 'chats', 'owner_id = ? AND id = ?', [owner, id], owner)
    // The session of the same id goes with the chat: derived rows, which keep no tombstone.
    const session = core.db.get(
      'SELECT COUNT(*) AS n FROM session_messages WHERE owner_id = ? AND session_id = ?',
      owner,
      id,
    )!
    tx.tick(Number(session.n))
    core.db.run('DELETE FROM session_messages WHERE owner_id = ? AND session_id = ?', owner, id)
    tx.notice({ kind: 'chats', op: 'delete', key: id })
    return { deleted: true }
  }

  // ---- messages

  const messagePut = (tx: Tx, a: Args, owner: string): unknown => {
    const chatId = a.chatId as string
    const msgId = a.msgId as string
    if (!live(chatRow(owner, chatId))) {
      throw new StorageError(ErrorCode.notFound, `no chat ${chatId}`)
    }
    const want = (a.blobRefs ?? []) as string[]
    for (const sha of want) core.requireBlob(owner, sha)
    const legacy = core.legacyOf(messageRow(owner, chatId, msgId)?.legacy_key, a, msgId)
    const s = writeMessage(tx, owner, chatId, msgId, a.ord as number, a.json as Json, legacy)
    core.setRefs(tx, owner, 'message', refId(chatId, msgId), want)
    core.touchChat(tx, owner, chatId, a.contentAt as number)
    tx.notice({ kind: 'chats', op: 'put', key: chatId })
    return { changeSeq: s.seq, updatedAt: s.at }
  }

  const messageGet = (a: Args, owner: string): unknown => {
    const r = messageRow(owner, a.chatId as string, a.msgId as string)
    return live(r) ? messageOut(r) : null
  }

  const messageList = (a: Args, owner: string): unknown => {
    const from = a.fromOrd as number | undefined
    const to = a.toOrd as number | undefined
    return core.page('messages.list', a, owner, {
      table: 'messages',
      types: 'ns',
      keys: ['ord', 'msg_id'],
      select:
        `SELECT ${columns('messages')} FROM messages WHERE owner_id = ? AND chat_id = ? ` +
        'AND deleted_at IS NULL' +
        (from === undefined ? '' : ' AND ord >= ?') +
        (to === undefined ? '' : ' AND ord < ?'),
      params: [
        owner,
        a.chatId as string,
        ...(from === undefined ? [] : [from]),
        ...(to === undefined ? [] : [to]),
      ],
      item: messageOut,
      keyOf: (r) => [r.ord as number, r.msg_id as string],
    })
  }

  const messageDelete = (tx: Tx, a: Args, owner: string): unknown => {
    const chatId = a.chatId as string
    const msgId = a.msgId as string
    if (!live(messageRow(owner, chatId, msgId))) return { deleted: false }
    dropMessage(tx, owner, chatId, msgId)
    if (live(chatRow(owner, chatId))) {
      core.touchChat(tx, owner, chatId, a.contentAt as number)
    }
    tx.notice({ kind: 'chats', op: 'put', key: chatId })
    return { deleted: true }
  }

  // ---- saving a chat

  // A stored message is known by its row's `msgId`.
  const asMessage = (r: Row): Json => {
    const json = dec(r.json)
    const id = String(r.msg_id)
    if (isObj(json)) return json.id === id ? json : { ...json, id }
    return { id }
  }

  const saveChat = (tx: Tx, a: Args, owner: string): unknown => {
    const id = a.id as string
    const given = a.messages as GivenMessage[]
    const seen = new Set<unknown>()
    for (const m of given) {
      if (isObj(m.json) && m.json.remote === true) continue
      const mid = isObj(m.json) ? m.json.id : null
      if (seen.has(mid)) {
        throw new StorageError(ErrorCode.invalidArgument, `two messages have the id ${String(mid)}`)
      }
      seen.add(mid)
    }
    const base = (a.base ?? null) as MergeBase | null
    for (const at of base?.known ?? []) {
      if (at >= given.length) {
        throw new StorageError(ErrorCode.invalidArgument, `base.known: no message at index ${at}`)
      }
    }
    const current = chatRow(owner, id)
    const storedChat = live(current) ? current : undefined
    const storedRows = storedChat === undefined ? [] : liveMessages(owner, id)
    const view: ChatRecord = {
      id,
      title: a.title as string,
      createdAt: a.createdAt as number,
      contentAt: a.contentAt as number,
      usage: (a.usage ?? null) as Json,
      source: (a.source ?? null) as string | null,
      messages: given.map((m) => m.json),
    }
    const out = mergeChat({
      view,
      stored:
        storedChat === undefined
          ? null
          : {
              changeSeq: storedChat.change_seq as number,
              id,
              title: storedChat.title as string,
              createdAt: storedChat.created_at as number,
              contentAt: storedChat.content_at as number,
              usage: dec(storedChat.usage_json),
              source: storedChat.source as string | null,
              messages: storedRows.map(asMessage),
            },
      base,
      texts: (a.texts ?? null) as { voiceMessage?: string } | null,
    })

    const final = out.record.messages.map((json, i) => {
      const placed = out.placed[i]!
      return {
        json,
        msgId: idOf(json),
        // The references the window gives: only for a message taken from the view.
        refs: placed.source === 'view' ? (given[placed.index]!.blobRefs ?? []) : undefined,
      }
    })
    for (const f of final) for (const sha of f.refs ?? []) core.requireBlob(owner, sha)

    const liveIds = new Map(storedRows.map((r) => [String(r.msg_id), r]))
    const { ords } = placeOrds(
      final.map((f) => (liveIds.get(f.msgId)?.ord as number | undefined) ?? null),
    )

    // Removed (stored, not in the result) first, by id; then the rows that are new or changed, in
    // reading order; the header last.
    const keep = new Set(final.map((f) => f.msgId))
    let wrote = false
    const dropped = [...liveIds.keys()].filter((m) => !keep.has(m)).sort(compareCodePoints)
    // Each message is dropped or written once, so what was read before the writes holds for it.
    const held = refsOfChat(owner, id)
    for (const msgId of dropped) {
      dropMessage(tx, owner, id, msgId, held(msgId))
      wrote = true
    }
    final.forEach((f, i) => {
      const prev = liveIds.get(f.msgId)
      const unchanged =
        prev !== undefined &&
        jsonEquals(dec(prev.json), f.json) &&
        prev.ord === ords[i] &&
        (f.refs === undefined || sameRefs(f.refs, held(f.msgId)))
      if (unchanged) return
      const old = messageRow(owner, id, f.msgId)
      writeMessage(
        tx,
        owner,
        id,
        f.msgId,
        ords[i]!,
        f.json,
        (old?.legacy_key as string | null | undefined) ?? null,
      )
      if (f.refs !== undefined) {
        core.setRefs(tx, owner, 'message', refId(id, f.msgId), f.refs, held(f.msgId))
      }
      wrote = true
    })
    const next: Header = {
      title: out.record.title,
      createdAt: out.record.createdAt,
      contentAt: out.record.contentAt,
      usage: out.record.usage ?? null,
      source: out.record.source ?? null,
      legacyKey: (current?.legacy_key as string | null | undefined) ?? null,
    }
    if (storedChat === undefined || !sameHeader(storedChat, next) || wrote) {
      writeChat(tx, owner, id, next)
    }
    if (tx.writes > 0) tx.notice({ kind: 'chats', op: 'put', key: id })
    return {
      merged: out.merged,
      chat: header(chatRow(owner, id)!, owner),
      messages: final.map((f) => messageOut(messageRow(owner, id, f.msgId)!)),
    }
  }

  // A save by what changed: `saveChat` of a view on a base that matches, the rest of it not sent.
  // What the rest of the chat holds is not read: only the ids and positions of its messages are.
  const patchChat = (tx: Tx, a: Args, owner: string): unknown => {
    const id = a.id as string
    const putList = a.put as PatchMessage[]
    const removeList = a.remove as string[]
    const invalid = (why: string): never => {
      throw new StorageError(ErrorCode.invalidArgument, why)
    }
    const given = new Set<string>()
    for (const p of putList) {
      if (isObj(p.json) && p.json.remote === true) invalid('a remote message cannot be put')
      if (given.has(idOf(p.json))) invalid(`two messages have the id ${idOf(p.json)}`)
      given.add(idOf(p.json))
    }
    for (const mid of removeList) if (given.has(mid)) invalid(`${mid} is both put and removed`)

    const stale = { stale: true, chat: null }
    const current = chatRow(owner, id)
    if (!live(current)) return stale
    if (current.change_seq !== a.since) return stale
    // Position by id of the live messages, in reading order.
    const stored = new Map<string, number>(
      core.db
        .all(
          'SELECT CAST(msg_id AS BLOB) AS msg_id, ord FROM messages WHERE owner_id = ? ' +
            'AND chat_id = ? AND deleted_at IS NULL ORDER BY messages.ord, messages.msg_id',
          owner,
          id,
        )
        .map((r) => [String(r.msg_id), r.ord as number]),
    )
    if (removeList.some((mid) => !stored.has(mid))) return stale

    // The view: what is stored without the removed, each new message right after its `after`.
    const removed = new Set(removeList)
    const view = [...stored.keys()].filter((mid) => !removed.has(mid))
    const inView = new Set(view)
    for (const p of putList) {
      const mid = idOf(p.json)
      if (inView.has(mid)) continue
      // A new turn goes at the end: look there first.
      const at = p.after === null ? 0 : view.lastIndexOf(p.after) + 1
      if (p.after !== null && at === 0) return stale
      view.splice(at, 0, mid)
      inView.add(mid)
    }
    const places = new Map(view.map((mid, i) => [mid, i]))
    const misplaced = putList.some((p) => {
      const at = places.get(idOf(p.json))!
      return (at > 0 ? view[at - 1] : null) !== p.after
    })
    if (misplaced) return stale
    const { ords, renumbered } = placeOrds(view.map((mid) => stored.get(mid) ?? null))
    if (renumbered) return stale
    for (const p of putList) for (const sha of p.blobRefs ?? []) core.requireBlob(owner, sha)

    // As `saveChat` writes: the removed first, by id; then in reading order; the header last.
    let wrote = false
    // No message is both removed and put, nor named twice by either.
    const held = refsOfChat(owner, id)
    for (const mid of [...removeList].sort(compareCodePoints)) {
      dropMessage(tx, owner, id, mid, held(mid))
      wrote = true
    }
    const inOrder = [...putList].sort(
      (x, y) => places.get(idOf(x.json))! - places.get(idOf(y.json))!,
    )
    for (const p of inOrder) {
      const mid = idOf(p.json)
      const want = p.blobRefs ?? []
      const old = messageRow(owner, id, mid)
      if (stored.has(mid) && jsonEquals(dec(old!.json), p.json) && sameRefs(want, held(mid))) {
        continue
      }
      writeMessage(
        tx,
        owner,
        id,
        mid,
        ords[places.get(mid)!]!,
        p.json,
        (old?.legacy_key as string | null | undefined) ?? null,
      )
      core.setRefs(tx, owner, 'message', refId(id, mid), want, held(mid))
      wrote = true
    }
    const next: Header = {
      title: a.title as string,
      createdAt: a.createdAt as number,
      contentAt: Math.max(current.content_at as number, a.contentAt as number),
      usage: (a.usage ?? null) as Json,
      source: (a.source ?? null) as string | null,
      legacyKey: (current.legacy_key as string | null | undefined) ?? null,
    }
    if (!sameHeader(current, next) || wrote) writeChat(tx, owner, id, next)
    if (tx.writes > 0) tx.notice({ kind: 'chats', op: 'put', key: id })
    return { stale: false, chat: header(chatRow(owner, id)!, owner) }
  }

  return {
    reads: {
      'chats.get': get,
      'chats.list': list,
      'messages.get': messageGet,
      'messages.list': messageList,
    },
    writes: {
      'chats.put': put,
      'chats.rename': rename,
      'chats.delete': remove,
      'messages.put': messagePut,
      'messages.delete': messageDelete,
      'messages.saveChat': saveChat,
      'messages.patchChat': patchChat,
    },
  }
}
