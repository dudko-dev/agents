//! Chats and their messages.

use super::super::{
    ChatHeader, ChatPut, Id, Keyset, Message, MessagePort, MessagePut, MessageQuery, MessageWrite,
    NoticeKind, NoticeOp, Owner, Page, PageRequest, PatchChat, PatchPlan, Patched, SaveChat,
    SavePlan, SavedChat, Stamp, StorageError, StorageResult, StoredChat, StoredMessage, plan_patch,
    plan_save,
};
use super::conn::{Mode, Tx, column};
use super::text::{enc, json_text, json_value};
use super::{
    PostgresStorage, bigint, drop_refs, held, message_holder, millis, not_found, number,
    optional_text, require_blobs, reserve, set_refs, stamp, text, transact,
};
use crate::storage::BlobHash;
use crate::storage::checks;
use async_trait::async_trait;
use serde_json::Value;
use std::collections::{BTreeSet, HashMap};
use tokio_postgres::Row;
use tokio_postgres::types::Type;

const HEADER: &str = "SELECT c.id, c.title, c.created_at, c.content_at, c.usage::text, c.source, \
     c.legacy_key, c.change_seq, c.updated_at, (SELECT count(*) FROM messages m \
     WHERE m.owner_id = c.owner_id AND m.chat_id_k = c.id_k AND m.deleted_at IS NULL) \
     FROM chats c WHERE c.owner_id = $1 AND c.deleted_at IS NULL";

fn header(row: &Row) -> StorageResult<ChatHeader> {
    Ok(ChatHeader {
        id: column(row, 0)?,
        title: text(row, 1)?,
        created_at: millis(row, 2)?,
        content_at: millis(row, 3)?,
        usage: json_value(&column::<String>(row, 4)?)?,
        source: optional_text(row, 5)?,
        legacy_key: optional_text(row, 6)?,
        change_seq: number(row, 7)?,
        updated_at: millis(row, 8)?,
        message_count: Some(number(row, 9)?),
    })
}

async fn live_header(tx: &mut Tx, owner: &str, id: &str) -> StorageResult<Option<ChatHeader>> {
    let sql = format!("{HEADER} AND c.id_k = name_key($2)");
    let row = tx
        .opt(
            "read a chat",
            &sql,
            &[(&owner, Type::TEXT), (&id, Type::TEXT)],
        )
        .await?;
    row.as_ref().map(header).transpose()
}

/// The header of a chat that is known to be there.
async fn written_header(tx: &mut Tx, owner: &str, id: &str) -> StorageResult<ChatHeader> {
    live_header(tx, owner, id)
        .await?
        .ok_or_else(|| StorageError::internal(format!("chat {id} was not written")))
}

async fn is_live(tx: &mut Tx, owner: &str, id: &str) -> StorageResult<bool> {
    let row = tx
        .opt(
            "look for a chat",
            "SELECT 1 FROM chats WHERE owner_id = $1 AND id_k = name_key($2) \
             AND deleted_at IS NULL",
            &[(&owner, Type::TEXT), (&id, Type::TEXT)],
        )
        .await?;
    Ok(row.is_some())
}

/// Write a chat's header whole, live, keeping the older store's key when none is named.
async fn write_header(tx: &mut Tx, owner: &str, id: &str, header: &ChatPut) -> StorageResult<()> {
    let stamp = stamp(tx, owner).await?;
    let usage = json_text(&header.usage)?;
    let n = tx
        .exec(
            "write a chat",
            "INSERT INTO chats AS c (owner_id, id, title, created_at, content_at, usage, source, \
             legacy_key, change_seq, updated_at) \
             VALUES ($1, $2, $3, $4, $5, $6::text::json, $7, $8, $9, $10) \
             ON CONFLICT (owner_id, id_k) DO UPDATE SET title = EXCLUDED.title, \
             created_at = EXCLUDED.created_at, content_at = EXCLUDED.content_at, \
             usage = EXCLUDED.usage, source = EXCLUDED.source, \
             legacy_key = COALESCE(EXCLUDED.legacy_key, c.legacy_key), \
             change_seq = EXCLUDED.change_seq, updated_at = EXCLUDED.updated_at, \
             deleted_at = NULL",
            &[
                (&owner, Type::TEXT),
                (&id, Type::TEXT),
                (&enc(&header.title).as_ref(), Type::TEXT),
                (&header.created_at.get(), Type::INT8),
                (&header.content_at.get(), Type::INT8),
                (&usage, Type::TEXT),
                (&header.source.as_deref().map(enc).as_deref(), Type::TEXT),
                (&header.key.legacy().map(enc).as_deref(), Type::TEXT),
                (&bigint(stamp.change_seq), Type::INT8),
                (&stamp.updated_at.get(), Type::INT8),
            ],
        )
        .await?;
    tx.wrote(n)
}

async fn put(tx: &mut Tx, owner: &str, chat: &ChatPut) -> StorageResult<ChatHeader> {
    let id = chat.key.id().as_str();
    write_header(tx, owner, id, chat).await?;
    tx.notice(NoticeKind::Chats, NoticeOp::Put, id);
    written_header(tx, owner, id).await
}

async fn list(
    tx: &mut Tx,
    keyset: &Keyset,
    owner: &str,
    page: &PageRequest,
) -> StorageResult<Page<ChatHeader>> {
    // Newest first: after (contentAt, createdAt, id), and from the top for no cursor.
    let (content, created, id) =
        keyset
            .after::<(i64, i64, String)>(page)?
            .unwrap_or((i64::MAX, i64::MAX, String::new()));
    let sql = format!(
        "{HEADER} AND (c.content_at < $2 OR (c.content_at = $2 AND (c.created_at < $3 \
         OR (c.created_at = $3 AND c.id > $4)))) \
         ORDER BY c.content_at DESC, c.created_at DESC, c.id LIMIT $5"
    );
    let rows = tx
        .query(
            "list chats",
            &sql,
            &[
                (&owner, Type::TEXT),
                (&content, Type::INT8),
                (&created, Type::INT8),
                (&id, Type::TEXT),
                (&i64::from(page.limit.get() + 1), Type::INT8),
            ],
        )
        .await?;
    let items = rows.iter().map(header).collect::<StorageResult<Vec<_>>>()?;
    Ok(keyset.page(items, page.limit, |h| {
        (h.content_at.get(), h.created_at.get(), h.id.clone())
    }))
}

async fn rename(tx: &mut Tx, owner: &str, id: &str, title: &str) -> StorageResult<ChatHeader> {
    if !is_live(tx, owner, id).await? {
        return Err(not_found(format!("no chat {id}")));
    }
    let stamp = stamp(tx, owner).await?;
    let n = tx
        .exec(
            "rename a chat",
            "UPDATE chats SET title = $3, change_seq = $4, updated_at = $5 \
             WHERE owner_id = $1 AND id_k = name_key($2)",
            &[
                (&owner, Type::TEXT),
                (&id, Type::TEXT),
                (&enc(title).as_ref(), Type::TEXT),
                (&bigint(stamp.change_seq), Type::INT8),
                (&stamp.updated_at.get(), Type::INT8),
            ],
        )
        .await?;
    tx.wrote(n)?;
    tx.notice(NoticeKind::Chats, NoticeOp::Put, id);
    written_header(tx, owner, id).await
}

/// Tombstone these messages of a chat, in this order, and release what they hold.
async fn delete_messages(
    tx: &mut Tx,
    owner: &str,
    chat_id: &str,
    ids: &[String],
) -> StorageResult<()> {
    if ids.is_empty() {
        return Ok(());
    }
    let first = reserve(tx, owner, ids.len()).await?;
    let numbers: Vec<i64> = (0..ids.len() as u64).map(|i| bigint(first + i)).collect();
    let now = tx.now.get();
    let n = tx
        .exec(
            "delete messages",
            "UPDATE messages m SET ord = 0, json = 'null', change_seq = t.seq, updated_at = $5, \
             deleted_at = $5 FROM unnest($3::text[], $4::int8[]) AS t(msg_id, seq) \
             WHERE m.owner_id = $1 AND m.chat_id_k = name_key($2) \
             AND m.msg_id_k = name_key(t.msg_id)",
            &[
                (&owner, Type::TEXT),
                (&chat_id, Type::TEXT),
                (&ids, Type::TEXT_ARRAY),
                (&numbers, Type::INT8_ARRAY),
                (&now, Type::INT8),
            ],
        )
        .await?;
    tx.wrote(n)?;
    let holders: Vec<String> = ids.iter().map(|id| message_holder(chat_id, id)).collect();
    drop_refs(tx, owner, "message", &holders).await
}

/// A chat's header after its content changed: `contentAt` only moves forward.
async fn touch_chat(tx: &mut Tx, owner: &str, id: &str, content_at: i64) -> StorageResult<()> {
    let stamp = stamp(tx, owner).await?;
    let n = tx
        .exec(
            "touch a chat",
            "UPDATE chats SET content_at = GREATEST(content_at, $3), change_seq = $4, \
             updated_at = $5 WHERE owner_id = $1 AND id_k = name_key($2) AND deleted_at IS NULL",
            &[
                (&owner, Type::TEXT),
                (&id, Type::TEXT),
                (&content_at, Type::INT8),
                (&bigint(stamp.change_seq), Type::INT8),
                (&stamp.updated_at.get(), Type::INT8),
            ],
        )
        .await?;
    tx.wrote(n)
}

async fn delete(tx: &mut Tx, owner: &str, id: &str) -> StorageResult<bool> {
    if !is_live(tx, owner, id).await? {
        return Ok(false);
    }
    let rows = tx
        .query(
            "list messages",
            "SELECT msg_id FROM messages WHERE owner_id = $1 AND chat_id_k = name_key($2) \
             AND deleted_at IS NULL ORDER BY msg_id",
            &[(&owner, Type::TEXT), (&id, Type::TEXT)],
        )
        .await?;
    let messages = rows
        .iter()
        .map(|row| column(row, 0))
        .collect::<StorageResult<Vec<String>>>()?;
    delete_messages(tx, owner, id, &messages).await?;
    let stamp = stamp(tx, owner).await?;
    let n = tx
        .exec(
            "delete a chat",
            "UPDATE chats SET title = '', created_at = 0, content_at = 0, usage = 'null', \
             source = NULL, change_seq = $3, updated_at = $4, deleted_at = $4 \
             WHERE owner_id = $1 AND id_k = name_key($2)",
            &[
                (&owner, Type::TEXT),
                (&id, Type::TEXT),
                (&bigint(stamp.change_seq), Type::INT8),
                (&stamp.updated_at.get(), Type::INT8),
            ],
        )
        .await?;
    tx.wrote(n)?;
    // The session of the chat goes with it: derived rows, no tombstone.
    let n = tx
        .exec(
            "delete a chat's session",
            "DELETE FROM session_messages WHERE owner_id = $1 AND session_id_k = name_key($2)",
            &[(&owner, Type::TEXT), (&id, Type::TEXT)],
        )
        .await?;
    tx.wrote(n)?;
    tx.notice(NoticeKind::Chats, NoticeOp::Delete, id);
    Ok(true)
}

/// Write messages, live, in this order, each with the next number.
async fn write_messages(
    tx: &mut Tx,
    owner: &str,
    chat_id: &str,
    writes: &[MessageWrite],
    legacy: &[Option<&str>],
) -> StorageResult<Option<Stamp>> {
    if writes.is_empty() {
        return Ok(None);
    }
    let first = reserve(tx, owner, writes.len()).await?;
    let now = tx.now;
    let ids: Vec<&str> = writes.iter().map(|w| w.msg_id.as_str()).collect();
    let ords: Vec<f64> = writes.iter().map(|w| w.ord).collect();
    let json = writes
        .iter()
        .map(|w| json_text(&w.json))
        .collect::<StorageResult<Vec<_>>>()?;
    let keys: Vec<Option<String>> = legacy
        .iter()
        .map(|key| key.map(|k| enc(k).into_owned()))
        .collect();
    let numbers: Vec<i64> = (0..writes.len() as u64)
        .map(|i| bigint(first + i))
        .collect();
    let n = tx
        .exec(
            "write messages",
            "INSERT INTO messages AS m (owner_id, chat_id, msg_id, ord, json, legacy_key, \
             change_seq, updated_at) \
             SELECT $1, $2, t.msg_id, t.ord, t.json::json, t.legacy_key, t.seq, $3 \
             FROM unnest($4::text[], $5::float8[], $6::text[], $7::text[], $8::int8[]) \
             AS t(msg_id, ord, json, legacy_key, seq) \
             ON CONFLICT (owner_id, chat_id_k, msg_id_k) DO UPDATE SET ord = EXCLUDED.ord, \
             json = EXCLUDED.json, legacy_key = COALESCE(EXCLUDED.legacy_key, m.legacy_key), \
             change_seq = EXCLUDED.change_seq, updated_at = EXCLUDED.updated_at, \
             deleted_at = NULL",
            &[
                (&owner, Type::TEXT),
                (&chat_id, Type::TEXT),
                (&now.get(), Type::INT8),
                (&ids, Type::TEXT_ARRAY),
                (&ords, Type::FLOAT8_ARRAY),
                (&json, Type::TEXT_ARRAY),
                (&keys, Type::TEXT_ARRAY),
                (&numbers, Type::INT8_ARRAY),
            ],
        )
        .await?;
    tx.wrote(n)?;
    Ok(Some(Stamp {
        change_seq: first,
        updated_at: now,
    }))
}

/// A position the store can keep and order: a finite number.
fn finite(ord: f64) -> StorageResult<()> {
    if ord.is_finite() {
        Ok(())
    } else {
        Err(StorageError::invalid("ord must be a finite number"))
    }
}

async fn put_message(tx: &mut Tx, owner: &str, message: &MessagePut) -> StorageResult<Stamp> {
    finite(message.ord)?;
    let chat_id = message.chat_id.as_str();
    if !is_live(tx, owner, chat_id).await? {
        return Err(not_found(format!("no chat {chat_id}")));
    }
    require_blobs(tx, owner, &message.blob_refs).await?;
    let msg_id = message.key.id().as_str();
    let write = MessageWrite {
        msg_id: msg_id.into(),
        ord: message.ord,
        json: message.json.clone(),
        refs: None,
    };
    let stamp = write_messages(tx, owner, chat_id, &[write], &[message.key.legacy()])
        .await?
        .ok_or_else(|| StorageError::internal("no message was written"))?;
    let holder = message_holder(chat_id, msg_id);
    set_refs(tx, owner, "message", &[(holder, message.blob_refs.clone())]).await?;
    touch_chat(tx, owner, chat_id, message.content_at.get()).await?;
    tx.notice(NoticeKind::Chats, NoticeOp::Put, chat_id);
    Ok(stamp)
}

const MESSAGE: &str = "SELECT msg_id, ord, json::text, legacy_key, change_seq, updated_at \
     FROM messages WHERE owner_id = $1 AND chat_id_k = name_key($2) AND deleted_at IS NULL";

fn message(row: &Row) -> StorageResult<Message> {
    Ok(Message {
        msg_id: column(row, 0)?,
        ord: column(row, 1)?,
        json: json_value(&column::<String>(row, 2)?)?,
        legacy_key: optional_text(row, 3)?,
        change_seq: number(row, 4)?,
        updated_at: millis(row, 5)?,
    })
}

async fn get_message(
    tx: &mut Tx,
    owner: &str,
    chat_id: &str,
    msg_id: &str,
) -> StorageResult<Option<Message>> {
    let sql = format!("{MESSAGE} AND msg_id_k = name_key($3)");
    let row = tx
        .opt(
            "read a message",
            &sql,
            &[
                (&owner, Type::TEXT),
                (&chat_id, Type::TEXT),
                (&msg_id, Type::TEXT),
            ],
        )
        .await?;
    row.as_ref().map(message).transpose()
}

async fn list_messages(
    tx: &mut Tx,
    keyset: &Keyset,
    owner: &str,
    query: &MessageQuery,
    page: &PageRequest,
) -> StorageResult<Page<Message>> {
    if [query.from_ord, query.to_ord]
        .iter()
        .flatten()
        .any(|bound| bound.is_nan())
    {
        return Err(StorageError::invalid("an ord bound must be a number"));
    }
    // Every position is finite: from no cursor, all are after minus infinity.
    let (ord, msg_id) = keyset
        .after::<(f64, String)>(page)?
        .unwrap_or((f64::NEG_INFINITY, String::new()));
    let sql = format!(
        "{MESSAGE} AND ($3::float8 IS NULL OR ord >= $3) AND ($4::float8 IS NULL OR ord < $4) \
         AND (ord, msg_id) > ($5, $6) ORDER BY ord, msg_id LIMIT $7"
    );
    let rows = tx
        .query(
            "list messages",
            &sql,
            &[
                (&owner, Type::TEXT),
                (&query.chat_id.as_str(), Type::TEXT),
                (&query.from_ord, Type::FLOAT8),
                (&query.to_ord, Type::FLOAT8),
                (&ord, Type::FLOAT8),
                (&msg_id, Type::TEXT),
                (&i64::from(page.limit.get() + 1), Type::INT8),
            ],
        )
        .await?;
    let items = rows
        .iter()
        .map(message)
        .collect::<StorageResult<Vec<_>>>()?;
    Ok(keyset.page(items, page.limit, |m| (m.ord, m.msg_id.clone())))
}

async fn delete_message(
    tx: &mut Tx,
    owner: &str,
    chat_id: &str,
    msg_id: &str,
    content_at: i64,
) -> StorageResult<bool> {
    if get_message(tx, owner, chat_id, msg_id).await?.is_none() {
        return Ok(false);
    }
    delete_messages(tx, owner, chat_id, &[msg_id.to_string()]).await?;
    if is_live(tx, owner, chat_id).await? {
        touch_chat(tx, owner, chat_id, content_at).await?;
    }
    tx.notice(NoticeKind::Chats, NoticeOp::Put, chat_id);
    Ok(true)
}

/// The live chat as the saving rules read it. For a `patch`, no more than its plan reads: none
/// of it when the chat is not at the patch's `since` (the plan answers `stale` either way), and
/// else every message's id and position, but the JSON and the references of those it puts only.
async fn stored_chat(
    tx: &mut Tx,
    owner: &str,
    id: &str,
    patch: Option<&PatchChat>,
) -> StorageResult<Option<StoredChat>> {
    let Some(chat) = tx
        .opt(
            "read a chat",
            "SELECT title, created_at, content_at, usage::text, source, change_seq FROM chats \
             WHERE owner_id = $1 AND id_k = name_key($2) AND deleted_at IS NULL",
            &[(&owner, Type::TEXT), (&id, Type::TEXT)],
        )
        .await?
    else {
        return Ok(None);
    };
    let change_seq = number(&chat, 5)?;
    if patch.is_some_and(|patch| patch.since != change_seq) {
        return Ok(None);
    }
    let put: Option<Vec<&str>> =
        patch.map(|patch| patch.put.iter().map(|p| p.message.id().as_str()).collect());
    let rows = tx
        .query(
            "read messages",
            "SELECT msg_id, ord, CASE WHEN $3::text[] IS NULL OR msg_id = ANY($3) \
             THEN json::text END FROM messages WHERE owner_id = $1 \
             AND chat_id_k = name_key($2) AND deleted_at IS NULL ORDER BY ord, msg_id",
            &[
                (&owner, Type::TEXT),
                (&id, Type::TEXT),
                (&put, Type::TEXT_ARRAY),
            ],
        )
        .await?;
    let mut messages = Vec::with_capacity(rows.len());
    let mut holders = Vec::new();
    for row in &rows {
        let msg_id: String = column(row, 0)?;
        let json: Option<String> = column(row, 2)?;
        if json.is_some() {
            holders.push((messages.len(), message_holder(id, &msg_id)));
        }
        messages.push(StoredMessage {
            msg_id,
            ord: column(row, 1)?,
            json: json.map_or(Ok(Value::Null), |json| json_value(&json))?,
            refs: BTreeSet::new(),
        });
    }
    let names: Vec<String> = holders.iter().map(|(_, holder)| holder.clone()).collect();
    if !names.is_empty() {
        let mut refs = held(tx, owner, "message", &names).await?;
        for (at, holder) in holders {
            messages[at].refs = refs
                .remove(&holder)
                .unwrap_or_default()
                .into_iter()
                .map(BlobHash::new)
                .collect::<StorageResult<_>>()?;
        }
    }
    Ok(Some(StoredChat {
        title: text(&chat, 0)?,
        created_at: millis(&chat, 1)?,
        content_at: millis(&chat, 2)?,
        usage: json_value(&column::<String>(&chat, 3)?)?,
        source: optional_text(&chat, 4)?,
        change_seq,
        messages,
    }))
}

/// Write what a save or a patch plans.
async fn run_plan(tx: &mut Tx, owner: &str, chat_id: &str, plan: &SavePlan) -> StorageResult<()> {
    require_blobs(tx, owner, &plan.blobs).await?;
    for write in &plan.write {
        finite(write.ord)?;
    }
    delete_messages(tx, owner, chat_id, &plan.remove).await?;
    let legacy = vec![None; plan.write.len()];
    write_messages(tx, owner, chat_id, &plan.write, &legacy).await?;
    let refs: Vec<(String, BTreeSet<BlobHash>)> = plan
        .write
        .iter()
        .filter_map(|write| {
            write
                .refs
                .as_ref()
                .map(|refs| (message_holder(chat_id, &write.msg_id), refs.clone()))
        })
        .collect();
    set_refs(tx, owner, "message", &refs).await?;
    if let Some(header) = &plan.header {
        let put = ChatPut {
            key: Id::new(chat_id)?.into(),
            title: header.title.clone(),
            created_at: header.created_at,
            content_at: header.content_at,
            usage: header.usage.clone(),
            source: header.source.clone(),
        };
        write_header(tx, owner, chat_id, &put).await?;
    }
    if !plan.is_noop() {
        tx.notice(NoticeKind::Chats, NoticeOp::Put, chat_id);
    }
    Ok(())
}

async fn save(tx: &mut Tx, owner: &str, chat: &SaveChat) -> StorageResult<SavedChat> {
    let id = chat.id.as_str();
    let stored = stored_chat(tx, owner, id, None).await?;
    let plan = plan_save(stored.as_ref(), chat)?;
    run_plan(tx, owner, id, &plan).await?;
    let rows = tx
        .query(
            "read messages",
            MESSAGE,
            &[(&owner, Type::TEXT), (&id, Type::TEXT)],
        )
        .await?;
    let mut written = HashMap::new();
    for row in &rows {
        let message = message(row)?;
        written.insert(message.msg_id.clone(), message);
    }
    Ok(SavedChat {
        merged: plan.merged,
        chat: written_header(tx, owner, id).await?,
        messages: plan
            .order
            .iter()
            .filter_map(|msg_id| written.remove(msg_id))
            .collect(),
    })
}

async fn patch(tx: &mut Tx, owner: &str, patch: &PatchChat) -> StorageResult<Patched> {
    let id = patch.id.as_str();
    let stored = stored_chat(tx, owner, id, Some(patch)).await?;
    match plan_patch(stored.as_ref(), patch)? {
        PatchPlan::Stale => Ok(Patched::Stale),
        PatchPlan::Apply(plan) => {
            run_plan(tx, owner, id, &plan).await?;
            Ok(Patched::Saved(written_header(tx, owner, id).await?))
        }
    }
}

#[async_trait]
impl super::super::ChatPort for PostgresStorage {
    async fn put_chat(&self, owner: &Owner, chat: ChatPut) -> StorageResult<ChatHeader> {
        checks::json(&chat.usage)?;
        let owner = owner.as_str();
        transact!(self, Mode::Write(owner), |tx| put(&mut tx, owner, &chat)
            .await)
    }

    async fn get_chat(&self, owner: &Owner, id: &Id) -> StorageResult<Option<ChatHeader>> {
        let owner = owner.as_str();
        transact!(self, Mode::Read(owner), |tx| live_header(
            &mut tx,
            owner,
            id.as_str()
        )
        .await)
    }

    async fn list_chats(
        &self,
        owner: &Owner,
        page: PageRequest,
    ) -> StorageResult<Page<ChatHeader>> {
        let keyset = Keyset::new("chats.list", Some(owner), &());
        let owner = owner.as_str();
        transact!(self, Mode::Read(owner), |tx| list(
            &mut tx, &keyset, owner, &page
        )
        .await)
    }

    async fn rename_chat(&self, owner: &Owner, id: &Id, title: &str) -> StorageResult<ChatHeader> {
        let owner = owner.as_str();
        transact!(self, Mode::Write(owner), |tx| rename(
            &mut tx,
            owner,
            id.as_str(),
            title
        )
        .await)
    }

    async fn delete_chat(&self, owner: &Owner, id: &Id) -> StorageResult<bool> {
        let owner = owner.as_str();
        transact!(self, Mode::Write(owner), |tx| delete(
            &mut tx,
            owner,
            id.as_str()
        )
        .await)
    }
}

#[async_trait]
impl MessagePort for PostgresStorage {
    async fn put_message(&self, owner: &Owner, message: MessagePut) -> StorageResult<Stamp> {
        checks::json(&message.json)?;
        let owner = owner.as_str();
        transact!(self, Mode::Write(owner), |tx| put_message(
            &mut tx, owner, &message
        )
        .await)
    }

    async fn get_message(
        &self,
        owner: &Owner,
        chat_id: &Id,
        msg_id: &Id,
    ) -> StorageResult<Option<Message>> {
        let owner = owner.as_str();
        transact!(self, Mode::Read(owner), |tx| get_message(
            &mut tx,
            owner,
            chat_id.as_str(),
            msg_id.as_str()
        )
        .await)
    }

    async fn list_messages(
        &self,
        owner: &Owner,
        query: MessageQuery,
        page: PageRequest,
    ) -> StorageResult<Page<Message>> {
        let keyset = Keyset::new(
            "messages.list",
            Some(owner),
            &(&query.chat_id, query.from_ord, query.to_ord),
        );
        let owner = owner.as_str();
        transact!(self, Mode::Read(owner), |tx| list_messages(
            &mut tx, &keyset, owner, &query, &page
        )
        .await)
    }

    async fn delete_message(
        &self,
        owner: &Owner,
        chat_id: &Id,
        msg_id: &Id,
        content_at: super::super::Millis,
    ) -> StorageResult<bool> {
        let owner = owner.as_str();
        transact!(self, Mode::Write(owner), |tx| delete_message(
            &mut tx,
            owner,
            chat_id.as_str(),
            msg_id.as_str(),
            content_at.get()
        )
        .await)
    }

    async fn save_chat(&self, owner: &Owner, chat: SaveChat) -> StorageResult<SavedChat> {
        checks::json(&chat.usage)?;
        let owner = owner.as_str();
        transact!(self, Mode::Write(owner), |tx| save(&mut tx, owner, &chat)
            .await)
    }

    async fn patch_chat(&self, owner: &Owner, patch_chat: PatchChat) -> StorageResult<Patched> {
        checks::json(&patch_chat.usage)?;
        let owner = owner.as_str();
        transact!(self, Mode::Write(owner), |tx| patch(
            &mut tx,
            owner,
            &patch_chat
        )
        .await)
    }
}
