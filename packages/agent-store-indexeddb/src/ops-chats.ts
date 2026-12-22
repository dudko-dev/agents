// chats.* and messages.*, including `messages.saveChat`: the merge of a tab's view with what
// another tab saved, written as rows in one transaction (the transaction IS the lock: two tabs
// saving one chat run one after the other, the second merging with what the first wrote).
import type { StoreCore, Tx } from './core.ts'
import { top } from './keys.ts'
import { mergeChat, placeOrds, type ChatRecord, type StoredChat } from './merge.ts'
import { asInt, dec, enc, readOp, writeOp, type Args, type Op } from './op.ts'
import {
  compareCodePoints,
  ErrorCode,
  jsonEquals,
  refId,
  StorageError,
  type Json,
} from './ports.ts'
import { table, type Row } from './tables.ts'

// A write of a message touches the chat's header and the references to blobs (and so the blobs).
const ALL = ['chats', 'messages', 'blob_refs', 'blobs', 'blob_parts']

const live = (r: Row | null): boolean => r !== null && r.deleted_at == null

const header = (r: Row) => ({
  id: r.id,
  title: r.title,
  createdAt: r.created_at,
  contentAt: r.content_at,
  usage: dec(r.usage_json),
  source: r.source,
  legacyKey: r.legacy_key,
  changeSeq: r.change_seq,
  updatedAt: r.updated_at,
})

const messageOut = (r: Row) => ({
  msgId: r.msg_id,
  ord: r.ord,
  json: dec(r.json),
  legacyKey: r.legacy_key,
  changeSeq: r.change_seq,
  updatedAt: r.updated_at,
})

const chatOf = (
  owner: string,
  id: string,
  o: {
    title: unknown
    createdAt: unknown
    contentAt: unknown
    usage: unknown
    source: unknown
    legacy: unknown
    seq: number
    at: number
  },
): Row => ({
  owner_id: owner,
  id,
  title: o.title,
  created_at: asInt(o.createdAt),
  content_at: asInt(o.contentAt),
  usage_json: o.usage == null ? null : enc(o.usage),
  source: o.source ?? null,
  legacy_key: o.legacy ?? null,
  change_seq: o.seq,
  updated_at: o.at,
  deleted_at: null,
})

const messageOf = (
  owner: string,
  chatId: string,
  msgId: string,
  o: { ord: unknown; json: unknown; legacy: unknown; seq: number; at: number },
): Row => ({
  owner_id: owner,
  chat_id: chatId,
  msg_id: msgId,
  ord: o.ord as number,
  json: enc(o.json),
  legacy_key: o.legacy ?? null,
  change_seq: o.seq,
  updated_at: o.at,
  deleted_at: null,
})

// A stored message is known by its row's `msgId`.
const asMessage = (r: Row): Json => {
  const json = dec(r.json) as Json
  const id = r.msg_id as string
  if (typeof json === 'object' && json !== null && !Array.isArray(json)) {
    return json.id === id ? json : { ...json, id }
  }
  return { id }
}

export const opsOfChats = (c: StoreCore): Record<string, Op> => {
  const chats = table('chats')
  const messages = table('messages')

  const chatRow = (tx: Tx, owner: string, id: string) => tx.get(chats, [owner, id])
  const messageRow = (tx: Tx, owner: string, chatId: string, msgId: string) =>
    tx.get(messages, [owner, chatId, msgId])

  // ---- chats

  const put: Op['run'] = async (tx, a, owner) => {
    const id: string = a.id
    const prev = await chatRow(tx, owner, id)
    const legacy = c.legacyOf(prev?.legacy_key, a, id)
    const s = await c.stamp(tx, owner)
    tx.tick()
    const row = chatOf(owner, id, {
      title: a.title,
      createdAt: a.createdAt,
      contentAt: a.contentAt,
      usage: a.usage,
      source: a.source,
      legacy,
      seq: s.seq,
      at: s.at,
    })
    await tx.put(chats, row)
    tx.notice({ kind: 'chats', op: 'put', key: id })
    return header(row)
  }

  const get: Op['run'] = async (tx, a, owner) => {
    const r = await chatRow(tx, owner, a.id)
    return live(r) ? header(r!) : null
  }

  const list: Op['run'] = (tx, a, owner) =>
    c.page(tx, 'chats.list', a, owner, {
      types: 'nns',
      t: chats,
      index: 'recent',
      lower: [owner],
      upper: [owner, top],
      // The index holds the two times negated: newest first, read forward.
      seek: (after) => [owner, 0 - (after[0] as number), 0 - (after[1] as number), after[2]!],
      item: header,
      keyOf: (r) => [r.content_at, r.created_at, r.id],
    })

  const rename: Op['run'] = async (tx, a, owner) => {
    const id: string = a.id
    const row = await chatRow(tx, owner, id)
    if (!live(row)) throw new StorageError(ErrorCode.notFound, `no chat ${id}`)
    const s = await c.stamp(tx, owner)
    tx.tick()
    row!.title = a.title
    row!.change_seq = s.seq
    row!.updated_at = s.at
    await tx.put(chats, row!)
    tx.notice({ kind: 'chats', op: 'put', key: id })
    return header(row!)
  }

  const del: Op['run'] = async (tx, a, owner) => {
    const id: string = a.id
    if (!live(await chatRow(tx, owner, id))) return { deleted: false }
    // By message id: the order the contract numbers the tombstones in.
    const rows = await tx.prefixRows(messages, [owner, id], { where: (m) => live(m) })
    for (const m of rows) {
      const msgId = m.msg_id as string
      await c.tombstone(tx, 'messages', [owner, id, msgId], owner)
      await c.dropRefs(tx, owner, 'message', refId(id, msgId))
    }
    await c.tombstone(tx, 'chats', [owner, id], owner)
    tx.notice({ kind: 'chats', op: 'delete', key: id })
    return { deleted: true }
  }

  // ---- messages

  const messagePut: Op['run'] = async (tx, a, owner) => {
    const chatId: string = a.chatId
    const msgId: string = a.msgId
    if (!live(await chatRow(tx, owner, chatId))) {
      throw new StorageError(ErrorCode.notFound, `no chat ${chatId}`)
    }
    const want: string[] = a.blobRefs ?? []
    for (const sha of want) await c.requireBlob(tx, owner, sha)
    const prev = await messageRow(tx, owner, chatId, msgId)
    const legacy = c.legacyOf(prev?.legacy_key, a, msgId)
    const s = await c.stamp(tx, owner)
    tx.tick()
    await tx.put(
      messages,
      messageOf(owner, chatId, msgId, {
        ord: a.ord,
        json: a.json,
        legacy,
        seq: s.seq,
        at: s.at,
      }),
    )
    await c.setRefs(tx, owner, 'message', refId(chatId, msgId), want)
    await c.touchChat(tx, owner, chatId, asInt(a.contentAt))
    tx.notice({ kind: 'chats', op: 'put', key: chatId })
    return { changeSeq: s.seq, updatedAt: s.at }
  }

  const messageGet: Op['run'] = async (tx, a, owner) => {
    const r = await messageRow(tx, owner, a.chatId, a.msgId)
    return live(r) ? messageOut(r!) : null
  }

  const messageList: Op['run'] = (tx, a, owner) => {
    const chatId: string = a.chatId
    const from = a.fromOrd as number | undefined
    const to = a.toOrd as number | undefined
    return c.page(tx, 'messages.list', a, owner, {
      types: 'ns',
      t: messages,
      index: 'order',
      // `ord >= fromOrd AND ord < toOrd`: a key with that ord is above `[o, chat, ord]`.
      lower: from == null ? [owner, chatId] : [owner, chatId, from],
      upper: [owner, chatId, to == null ? top : to],
      seek: (after) => [owner, chatId, after[0]!, after[1]!],
      item: messageOut,
      keyOf: (r) => [r.ord, r.msg_id],
    })
  }

  const messageDelete: Op['run'] = async (tx, a, owner) => {
    const chatId: string = a.chatId
    const msgId: string = a.msgId
    if (!live(await messageRow(tx, owner, chatId, msgId))) return { deleted: false }
    await c.tombstone(tx, 'messages', [owner, chatId, msgId], owner)
    await c.dropRefs(tx, owner, 'message', refId(chatId, msgId))
    if (live(await chatRow(tx, owner, chatId))) {
      await c.touchChat(tx, owner, chatId, asInt(a.contentAt))
    }
    tx.notice({ kind: 'chats', op: 'put', key: chatId })
    return { deleted: true }
  }

  // ---- saving a chat

  const saveChat: Op['run'] = async (tx, a: Args, owner) => {
    const id: string = a.id
    const given: { json: any; blobRefs?: string[] }[] = a.messages
    const seen = new Set<string>()
    for (const m of given) {
      const json = m.json
      if (json && json.remote === true) continue
      const mid = json?.id as string
      if (seen.has(mid)) {
        throw new StorageError(ErrorCode.invalidArgument, `two messages have the id ${mid}`)
      }
      seen.add(mid)
    }
    const baseArg = (a.base ?? null) as {
      contentAt: number
      changeSeq: number
      known: number[]
    } | null
    const known: number[] = (baseArg?.known ?? []).map(asInt)
    for (const at of known) {
      if (at >= given.length) {
        throw new StorageError(ErrorCode.invalidArgument, `base.known: no message at index ${at}`)
      }
    }
    const chatR = await chatRow(tx, owner, id)
    const storedChat = live(chatR) ? chatR! : null
    // The index holds the live messages, in reading order (ord, then id).
    const storedRows =
      storedChat === null ? [] : await tx.prefixRows(messages, [owner, id], { index: 'order' })
    const view: ChatRecord = {
      id,
      title: a.title,
      createdAt: asInt(a.createdAt),
      contentAt: asInt(a.contentAt),
      usage: (a.usage ?? null) as Json,
      source: (a.source ?? null) as string | null,
      messages: given.map((m) => m.json as Json),
    }
    const stored: StoredChat | null =
      storedChat === null
        ? null
        : {
            changeSeq: storedChat.change_seq as number,
            id,
            title: storedChat.title as string,
            createdAt: storedChat.created_at as number,
            contentAt: storedChat.content_at as number,
            usage: dec(storedChat.usage_json) as Json,
            source: (storedChat.source ?? null) as string | null,
            messages: storedRows.map(asMessage),
          }
    const out = mergeChat({
      view,
      stored,
      base:
        baseArg === null
          ? null
          : { contentAt: asInt(baseArg.contentAt), changeSeq: asInt(baseArg.changeSeq), known },
      texts: (a.texts ?? null) as { voiceMessage?: string } | null,
    })

    const fin = out.record.messages.map((json, i) => {
      const placed = out.placed[i]!
      return {
        json,
        msgId: (json as { id: string }).id,
        // The references the window gives: only for a message taken from the view.
        refs: placed.source === 'view' ? (given[placed.index]!.blobRefs ?? []) : null,
      }
    })
    for (const f of fin) {
      for (const sha of f.refs ?? []) await c.requireBlob(tx, owner, sha)
    }

    const liveIds = new Map<string, Row>(storedRows.map((r) => [r.msg_id as string, r]))
    const ords = placeOrds(
      fin.map((f) => (liveIds.get(f.msgId)?.ord as number | undefined) ?? null),
    ).ords

    // Removed (stored, not in the result) first, by id; then the rows that are new or changed, in
    // reading order; the header last.
    const keep = new Set(fin.map((f) => f.msgId))
    let wrote = false
    const dropped = storedRows
      .map((r) => r.msg_id as string)
      .filter((m) => !keep.has(m))
      .sort(compareCodePoints)
    for (const msgId of dropped) {
      await c.tombstone(tx, 'messages', [owner, id, msgId], owner)
      await c.dropRefs(tx, owner, 'message', refId(id, msgId))
      wrote = true
    }
    // The rows of the result as they end up, and what the chat's messages reference: both in one
    // read each, not one a message - a save of one more turn of a long chat is bounded by that turn.
    const rows = new Map<string, Row>(liveIds)
    const refs = await c.refsUnder(tx, owner, 'message', refId(id, ''))
    for (let i = 0; i < fin.length; i += 1) {
      const f = fin[i]!
      const prev = liveIds.get(f.msgId)
      const have = refs.get(refId(id, f.msgId)) ?? []
      const sameRefs =
        f.refs === null || (f.refs.length === have.length && f.refs.every((s) => have.includes(s)))
      if (prev && jsonEquals(dec(prev.json), f.json) && prev.ord === ords[i] && sameRefs) continue
      const s = await c.stamp(tx, owner)
      tx.tick()
      // A row that is not live can be a deleted one, whose key the new row keeps.
      const old = prev ?? (await messageRow(tx, owner, id, f.msgId))
      const row = messageOf(owner, id, f.msgId, {
        ord: ords[i],
        json: f.json,
        legacy: old?.legacy_key,
        seq: s.seq,
        at: s.at,
      })
      await tx.put(messages, row)
      rows.set(f.msgId, row)
      // With nothing held and nothing wanted there is nothing to set.
      if (f.refs !== null && (f.refs.length > 0 || have.length > 0)) {
        await c.setRefs(tx, owner, 'message', refId(id, f.msgId), f.refs)
      }
      wrote = true
    }
    const rec = out.record
    const unchanged =
      storedChat !== null &&
      storedChat.title === rec.title &&
      storedChat.created_at === rec.createdAt &&
      storedChat.content_at === rec.contentAt &&
      jsonEquals(dec(storedChat.usage_json), rec.usage) &&
      (storedChat.source ?? null) === rec.source
    if (!unchanged || wrote) {
      const s = await c.stamp(tx, owner)
      tx.tick()
      await tx.put(
        chats,
        chatOf(owner, id, {
          title: rec.title,
          createdAt: rec.createdAt,
          contentAt: rec.contentAt,
          usage: rec.usage,
          source: rec.source,
          legacy: chatR?.legacy_key,
          seq: s.seq,
          at: s.at,
        }),
      )
    }
    if (tx.writes > 0) tx.notice({ kind: 'chats', op: 'put', key: id })
    const header0 = await chatRow(tx, owner, id)
    const outMessages: unknown[] = []
    for (const f of fin) outMessages.push(messageOut(rows.get(f.msgId)!))
    return { merged: out.merged, chat: header(header0!), messages: outMessages }
  }

  return {
    'chats.get': readOp(['chats'], get),
    'chats.list': readOp(['chats'], list),
    'messages.get': readOp(['messages'], messageGet),
    'messages.list': readOp(['messages'], messageList),
    'chats.put': writeOp(['chats'], put),
    'chats.rename': writeOp(['chats'], rename),
    'chats.delete': writeOp(ALL, del),
    'messages.put': writeOp(ALL, messagePut),
    'messages.delete': writeOp(ALL, messageDelete),
    'messages.saveChat': writeOp(ALL, saveChat),
  }
}
