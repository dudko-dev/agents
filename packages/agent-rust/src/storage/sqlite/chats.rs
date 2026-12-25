//! Chats and their messages.

use super::super::rows::RefKind;
use super::super::*;
use super::db::*;
use rusqlite::types::{Value as Sql, ValueRef};
use rusqlite::{Connection, Row, params};
use serde_json::Value;
use std::cmp::Reverse;
use std::collections::{BTreeSet, HashMap};

const HEADER: &str = "SELECT id, title, created_at, content_at, usage_json, source, legacy_key, \
    change_seq, updated_at, \
    (SELECT COUNT(*) FROM messages m WHERE m.owner_id = chats.owner_id AND m.chat_id = chats.id \
     AND m.deleted_at IS NULL) FROM chats";

fn header_row(r: &Row<'_>) -> rusqlite::Result<ChatHeader> {
    Ok(ChatHeader {
        id: r.get(0)?,
        title: r.get(1)?,
        created_at: millis_at(r, 2)?,
        content_at: millis_at(r, 3)?,
        usage: match r.get_ref(4)? {
            rusqlite::types::ValueRef::Null => Value::Null,
            _ => json_at(r, 4)?,
        },
        source: r.get(5)?,
        legacy_key: r.get(6)?,
        change_seq: number_at(r, 7)?,
        updated_at: millis_at(r, 8)?,
        message_count: Some(number_at(r, 9)?),
    })
}

/// A live chat's header.
fn header(db: &Connection, owner: &str, id: &str) -> StorageResult<Option<ChatHeader>> {
    let sql = format!("{HEADER} WHERE owner_id = ?1 AND id = ?2 AND deleted_at IS NULL");
    one(db, &sql, [owner, id], header_row)
}

/// The header of a chat that is known to be there.
fn written(db: &Connection, owner: &str, id: &str) -> StorageResult<ChatHeader> {
    header(db, owner, id)?
        .ok_or_else(|| StorageError::internal(format!("chat {id} was not written")))
}

struct ChatColumns<'a> {
    owner: &'a str,
    id: &'a str,
    title: &'a str,
    created_at: Millis,
    content_at: Millis,
    usage: &'a Value,
    source: Option<&'a str>,
    legacy_key: Option<String>,
}

/// Write a chat's header whole, as a live row.
fn put_header(tx: &mut Tx<'_>, chat: ChatColumns<'_>) -> StorageResult<()> {
    let usage = (!chat.usage.is_null())
        .then(|| to_text(chat.usage))
        .transpose()?;
    let stamp = tx.stamp(chat.owner)?;
    tx.write_row(
        "INSERT OR REPLACE INTO chats (owner_id, id, title, created_at, content_at, usage_json, \
         source, legacy_key, change_seq, updated_at, deleted_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, NULL)",
        params![
            chat.owner,
            chat.id,
            chat.title,
            chat.created_at.get(),
            chat.content_at.get(),
            usage,
            chat.source,
            chat.legacy_key,
            integer("changeSeq", stamp.change_seq)?,
            stamp.updated_at.get(),
        ],
    )
}

/// A chat's header after its content changed: `contentAt` only moves forward.
fn touch_chat(tx: &mut Tx<'_>, owner: &str, id: &str, content_at: Millis) -> StorageResult<()> {
    let stamp = tx.stamp(owner)?;
    tx.write_row(
        "UPDATE chats SET content_at = MAX(content_at, ?3), change_seq = ?4, updated_at = ?5 \
         WHERE owner_id = ?1 AND id = ?2",
        params![
            owner,
            id,
            content_at.get(),
            integer("changeSeq", stamp.change_seq)?,
            stamp.updated_at.get(),
        ],
    )
}

pub(super) fn put_chat(tx: &mut Tx<'_>, owner: &Owner, chat: ChatPut) -> StorageResult<ChatHeader> {
    let (owner, id) = (owner.as_str(), chat.key.id().as_str());
    let kept = tx.legacy_of(&CHATS, &[owner, id])?;
    put_header(
        tx,
        ChatColumns {
            owner,
            id,
            title: &chat.title,
            created_at: chat.created_at,
            content_at: chat.content_at,
            usage: &chat.usage,
            source: chat.source.as_deref(),
            legacy_key: chat.key.legacy().map(String::from).or(kept),
        },
    )?;
    tx.notice(NoticeKind::Chats, NoticeOp::Put, id);
    written(tx.db, owner, id)
}

pub(super) fn get_chat(
    db: &Connection,
    owner: &Owner,
    id: &Id,
) -> StorageResult<Option<ChatHeader>> {
    header(db, owner.as_str(), id.as_str())
}

pub(super) fn list_chats(
    db: &Connection,
    owner: &Owner,
    page: PageRequest,
) -> StorageResult<Page<ChatHeader>> {
    let keyset = Keyset::new("chats.list", Some(owner), &());
    let sql = format!("{HEADER} WHERE owner_id = ? AND deleted_at IS NULL");
    let mut query = Query::new(&sql, vec![text(owner.as_str())]);
    let after: Option<(Reverse<Millis>, Reverse<Millis>, String)> = keyset.after(&page)?;
    if let Some((Reverse(content_at), Reverse(created_at), id)) = after {
        let (content_at, created_at) = (content_at.get(), created_at.get());
        query.and(
            "(content_at < ? OR (content_at = ? AND (created_at < ? \
             OR (created_at = ? AND id > ?))))",
            [
                Sql::Integer(content_at),
                Sql::Integer(content_at),
                Sql::Integer(created_at),
                Sql::Integer(created_at),
                Sql::Text(id),
            ],
        );
    }
    let items = query.page(
        db,
        "content_at DESC, created_at DESC, id",
        page.limit,
        header_row,
    )?;
    Ok(keyset.page(items, page.limit, |h| {
        (Reverse(h.content_at), Reverse(h.created_at), h.id.clone())
    }))
}

pub(super) fn rename_chat(
    tx: &mut Tx<'_>,
    owner: &Owner,
    id: &Id,
    title: &str,
) -> StorageResult<ChatHeader> {
    let (owner, id) = (owner.as_str(), id.as_str());
    if !tx.is_live(&CHATS, &[owner, id])? {
        return Err(StorageError::new(
            ErrorCode::NotFound,
            format!("no chat {id}"),
        ));
    }
    let stamp = tx.stamp(owner)?;
    tx.write_row(
        "UPDATE chats SET title = ?3, change_seq = ?4, updated_at = ?5 \
         WHERE owner_id = ?1 AND id = ?2",
        params![
            owner,
            id,
            title,
            integer("changeSeq", stamp.change_seq)?,
            stamp.updated_at.get(),
        ],
    )?;
    tx.notice(NoticeKind::Chats, NoticeOp::Put, id);
    written(tx.db, owner, id)
}

/// Tombstone a live message and release `held`, the blobs it holds.
fn delete_message_row(
    tx: &mut Tx<'_>,
    owner: &str,
    chat: &str,
    msg: &str,
    held: &BTreeSet<String>,
) -> StorageResult<()> {
    if tx.is_live(&MESSAGES, &[owner, chat, msg])? {
        tx.tombstone(&MESSAGES, &[owner, chat, msg])?;
    }
    tx.release_refs(owner, RefKind::Message, &ref_id(&[chat, msg]), held)
}

pub(super) fn delete_chat(tx: &mut Tx<'_>, owner: &Owner, id: &Id) -> StorageResult<bool> {
    let (owner, id) = (owner.as_str(), id.as_str());
    if !tx.is_live(&CHATS, &[owner, id])? {
        return Ok(false);
    }
    let messages: Vec<String> = all(
        tx.db,
        "SELECT msg_id FROM messages \
         WHERE owner_id = ?1 AND chat_id = ?2 AND deleted_at IS NULL ORDER BY msg_id",
        [owner, id],
        |r| r.get(0),
    )?;
    let mut refs = chat_refs(tx.db, owner, id)?;
    for msg_id in &messages {
        let held = refs.remove(&ref_id(&[id, msg_id])).unwrap_or_default();
        delete_message_row(tx, owner, id, msg_id, &held)?;
    }
    tx.tombstone(&CHATS, &[owner, id])?;
    // The session of the chat goes with it: derived rows, no tombstone.
    super::records::remove_session(tx, owner, id)?;
    tx.notice(NoticeKind::Chats, NoticeOp::Delete, id);
    Ok(true)
}

const MESSAGE: &str = "SELECT msg_id, ord, json, legacy_key, change_seq, updated_at FROM messages";

fn message_row(r: &Row<'_>) -> rusqlite::Result<Message> {
    Ok(Message {
        msg_id: r.get(0)?,
        ord: r.get(1)?,
        json: json_at(r, 2)?,
        legacy_key: r.get(3)?,
        change_seq: number_at(r, 4)?,
        updated_at: millis_at(r, 5)?,
    })
}

fn message(
    db: &Connection,
    owner: &str,
    chat_id: &str,
    msg_id: &str,
) -> StorageResult<Option<Message>> {
    let sql = format!(
        "{MESSAGE} WHERE owner_id = ?1 AND chat_id = ?2 AND msg_id = ?3 AND deleted_at IS NULL"
    );
    one(db, &sql, [owner, chat_id, msg_id], message_row)
}

/// A position a message can be at.
fn finite(what: &str, ord: f64) -> StorageResult<f64> {
    if ord.is_finite() {
        Ok(ord)
    } else {
        Err(StorageError::invalid(format!("{what} is not a number")))
    }
}

struct MessageColumns<'a> {
    owner: &'a str,
    chat_id: &'a str,
    msg_id: &'a str,
    ord: f64,
    json: &'a Value,
    legacy_key: Option<String>,
}

/// Write a message whole, as a live row.
fn put_row(tx: &mut Tx<'_>, message: MessageColumns<'_>) -> StorageResult<Stamp> {
    let ord = finite("ord", message.ord)?;
    let json = to_text(message.json)?;
    let stamp = tx.stamp(message.owner)?;
    tx.write_row(
        "INSERT OR REPLACE INTO messages (owner_id, chat_id, msg_id, ord, json, legacy_key, \
         change_seq, updated_at, deleted_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL)",
        params![
            message.owner,
            message.chat_id,
            message.msg_id,
            ord,
            json,
            message.legacy_key,
            integer("changeSeq", stamp.change_seq)?,
            stamp.updated_at.get(),
        ],
    )?;
    Ok(stamp)
}

pub(super) fn put_message(
    tx: &mut Tx<'_>,
    owner: &Owner,
    message: MessagePut,
) -> StorageResult<Stamp> {
    let (owner, chat_id) = (owner.as_str(), message.chat_id.as_str());
    if !tx.is_live(&CHATS, &[owner, chat_id])? {
        return Err(StorageError::new(
            ErrorCode::NotFound,
            format!("no chat {chat_id}"),
        ));
    }
    let msg_id = message.key.id().as_str();
    let kept = tx.legacy_of(&MESSAGES, &[owner, chat_id, msg_id])?;
    let stamp = put_row(
        tx,
        MessageColumns {
            owner,
            chat_id,
            msg_id,
            ord: message.ord,
            json: &message.json,
            legacy_key: message.key.legacy().map(String::from).or(kept),
        },
    )?;
    let holder = ref_id(&[chat_id, msg_id]);
    tx.set_refs(owner, RefKind::Message, &holder, &message.blob_refs)?;
    touch_chat(tx, owner, chat_id, message.content_at)?;
    tx.notice(NoticeKind::Chats, NoticeOp::Put, chat_id);
    Ok(stamp)
}

pub(super) fn get_message(
    db: &Connection,
    owner: &Owner,
    chat_id: &Id,
    msg_id: &Id,
) -> StorageResult<Option<Message>> {
    message(db, owner.as_str(), chat_id.as_str(), msg_id.as_str())
}

pub(super) fn list_messages(
    db: &Connection,
    owner: &Owner,
    query: MessageQuery,
    page: PageRequest,
) -> StorageResult<Page<Message>> {
    let MessageQuery {
        chat_id,
        from_ord,
        to_ord,
    } = &query;
    let keyset = Keyset::new("messages.list", Some(owner), &(chat_id, from_ord, to_ord));
    let sql = format!("{MESSAGE} WHERE owner_id = ? AND chat_id = ? AND deleted_at IS NULL");
    let mut select = Query::new(&sql, vec![text(owner.as_str()), text(chat_id.as_str())]);
    if let Some(from) = from_ord {
        select.and("ord >= ?", [Sql::Real(finite("fromOrd", *from)?)]);
    }
    if let Some(to) = to_ord {
        select.and("ord < ?", [Sql::Real(finite("toOrd", *to)?)]);
    }
    let after: Option<(f64, String)> = keyset.after(&page)?;
    if let Some((ord, msg_id)) = after {
        select.and(
            "(ord, msg_id) > (?, ?)",
            [Sql::Real(ord), Sql::Text(msg_id)],
        );
    }
    let items = select.page(db, "ord, msg_id", page.limit, message_row)?;
    Ok(keyset.page(items, page.limit, |m| (m.ord, m.msg_id.clone())))
}

pub(super) fn delete_message(
    tx: &mut Tx<'_>,
    owner: &Owner,
    chat_id: &Id,
    msg_id: &Id,
    content_at: Millis,
) -> StorageResult<bool> {
    let (owner, chat_id, msg_id) = (owner.as_str(), chat_id.as_str(), msg_id.as_str());
    if !tx.is_live(&MESSAGES, &[owner, chat_id, msg_id])? {
        return Ok(false);
    }
    let holder = ref_id(&[chat_id, msg_id]);
    let held = tx.holder_refs(owner, RefKind::Message, &holder)?;
    delete_message_row(tx, owner, chat_id, msg_id, &held.into_iter().collect())?;
    if tx.is_live(&CHATS, &[owner, chat_id])? {
        touch_chat(tx, owner, chat_id, content_at)?;
    }
    tx.notice(NoticeKind::Chats, NoticeOp::Put, chat_id);
    Ok(true)
}

/// A live chat as the saving rules read it. For a `patch`, no more than its plan reads: none of
/// it when the chat is not at the patch's `since` (the plan answers `stale` either way), and else
/// every message's id and position, but the JSON and the references of those it puts only.
fn stored_chat(
    db: &Connection,
    owner: &str,
    id: &str,
    patch: Option<&PatchChat>,
) -> StorageResult<Option<StoredChat>> {
    let header = one(
        db,
        "SELECT title, created_at, content_at, usage_json, source, change_seq FROM chats \
         WHERE owner_id = ?1 AND id = ?2 AND deleted_at IS NULL",
        [owner, id],
        |r| {
            Ok(StoredChat {
                title: r.get(0)?,
                created_at: millis_at(r, 1)?,
                content_at: millis_at(r, 2)?,
                usage: match r.get_ref(3)? {
                    ValueRef::Null => Value::Null,
                    _ => json_at(r, 3)?,
                },
                source: r.get(4)?,
                change_seq: number_at(r, 5)?,
                messages: Vec::new(),
            })
        },
    )?;
    let Some(mut chat) = header else {
        return Ok(None);
    };
    if patch.is_some_and(|patch| patch.since != chat.change_seq) {
        return Ok(None);
    }
    let put = patch
        .map(|patch| {
            let ids = patch.put.iter().map(|p| p.message.id().as_str());
            to_text(&ids.collect())
        })
        .transpose()?;
    let rows: Vec<(String, f64, Option<Value>)> = all(
        db,
        "SELECT msg_id, ord, CASE WHEN ?3 IS NULL OR msg_id IN (SELECT value FROM json_each(?3)) \
         THEN json END FROM messages \
         WHERE owner_id = ?1 AND chat_id = ?2 AND deleted_at IS NULL ORDER BY ord, msg_id",
        params![owner, id, put],
        |r| {
            let json = match r.get_ref(2)? {
                ValueRef::Null => None,
                _ => Some(json_at(r, 2)?),
            };
            Ok((r.get(0)?, r.get(1)?, json))
        },
    )?;
    let mut refs = if rows.iter().any(|(_, _, json)| json.is_some()) {
        chat_refs(db, owner, id)?
    } else {
        HashMap::new()
    };
    for (msg_id, ord, json) in rows {
        let refs = match json {
            Some(_) => refs.remove(&ref_id(&[id, &msg_id])).unwrap_or_default(),
            None => BTreeSet::new(),
        };
        chat.messages.push(StoredMessage {
            msg_id,
            ord,
            json: json.unwrap_or_default(),
            refs: refs
                .into_iter()
                .map(BlobHash::new)
                .collect::<StorageResult<_>>()?,
        });
    }
    Ok(Some(chat))
}

/// Write what a save or a patch plans.
fn run_plan(tx: &mut Tx<'_>, owner: &str, chat_id: &str, plan: &SavePlan) -> StorageResult<()> {
    // A view may name a blob in a message that is not rewritten: it has to be there all the same.
    for sha256 in &plan.blobs {
        if complete_blob(tx.db, tx.files, owner, sha256.as_str())?.is_none() {
            return Err(StorageError::blob_missing(sha256.as_str()));
        }
    }
    // The chat's references are read once, for every message that changes what it holds.
    let changes_refs = !plan.remove.is_empty() || plan.write.iter().any(|w| w.refs.is_some());
    let mut held = if changes_refs {
        chat_refs(tx.db, owner, chat_id)?
    } else {
        HashMap::new()
    };
    for msg_id in &plan.remove {
        let held = held.remove(&ref_id(&[chat_id, msg_id])).unwrap_or_default();
        delete_message_row(tx, owner, chat_id, msg_id, &held)?;
    }
    for write in &plan.write {
        let msg_id = write.msg_id.as_str();
        let legacy_key = tx.legacy_of(&MESSAGES, &[owner, chat_id, msg_id])?;
        put_row(
            tx,
            MessageColumns {
                owner,
                chat_id,
                msg_id,
                ord: write.ord,
                json: &write.json,
                legacy_key,
            },
        )?;
        if let Some(refs) = &write.refs {
            let holder = ref_id(&[chat_id, msg_id]);
            let have = held.remove(&holder).unwrap_or_default();
            tx.replace_refs(owner, RefKind::Message, &holder, &have, refs)?;
        }
    }
    if let Some(header) = &plan.header {
        let legacy_key = tx.legacy_of(&CHATS, &[owner, chat_id])?;
        put_header(
            tx,
            ChatColumns {
                owner,
                id: chat_id,
                title: &header.title,
                created_at: header.created_at,
                content_at: header.content_at,
                usage: &header.usage,
                source: header.source.as_deref(),
                legacy_key,
            },
        )?;
    }
    if !plan.is_noop() {
        tx.notice(NoticeKind::Chats, NoticeOp::Put, chat_id);
    }
    Ok(())
}

pub(super) fn save_chat(
    tx: &mut Tx<'_>,
    owner: &Owner,
    chat: SaveChat,
) -> StorageResult<SavedChat> {
    let (owner, id) = (owner.as_str(), chat.id.as_str());
    let stored = stored_chat(tx.db, owner, id, None)?;
    let plan = plan_save(stored.as_ref(), &chat)?;
    run_plan(tx, owner, id, &plan)?;
    let mut messages = Vec::with_capacity(plan.order.len());
    for msg_id in &plan.order {
        messages.extend(message(tx.db, owner, id, msg_id)?);
    }
    Ok(SavedChat {
        merged: plan.merged,
        chat: written(tx.db, owner, id)?,
        messages,
    })
}

pub(super) fn patch_chat(
    tx: &mut Tx<'_>,
    owner: &Owner,
    patch: PatchChat,
) -> StorageResult<Patched> {
    let (owner, id) = (owner.as_str(), patch.id.as_str());
    let stored = stored_chat(tx.db, owner, id, Some(&patch))?;
    match plan_patch(stored.as_ref(), &patch)? {
        PatchPlan::Stale => Ok(Patched::Stale),
        PatchPlan::Apply(plan) => {
            run_plan(tx, owner, id, &plan)?;
            Ok(Patched::Saved(written(tx.db, owner, id)?))
        }
    }
}
