//! The session context, runs and their journals, the file catalogue, skills, lessons, memory
//! facts and settings.

use super::super::rows::RefKind;
use super::super::*;
use super::db::*;
use rusqlite::types::Value as Sql;
use rusqlite::{Connection, Row, params};
use serde_json::Value;
use std::cmp::Reverse;

// ---- the session context

/// Write `items` after the entry numbered `seq`; answers the last number.
fn append_items(
    tx: &mut Tx<'_>,
    owner: &str,
    session_id: &str,
    mut seq: u64,
    items: Vec<Value>,
) -> StorageResult<u64> {
    for item in items {
        seq += 1;
        let json = to_text(&item)?;
        tx.write_row(
            "INSERT INTO session_messages (owner_id, session_id, seq, json) \
             VALUES (?1, ?2, ?3, ?4)",
            params![owner, session_id, integer("seq", seq)?, json],
        )?;
    }
    Ok(seq)
}

/// Remove a session's entries; answers how many there were.
pub(super) fn remove_session(tx: &mut Tx<'_>, owner: &str, session_id: &str) -> StorageResult<u64> {
    let count = one(
        tx.db,
        "SELECT COUNT(*) FROM session_messages WHERE owner_id = ?1 AND session_id = ?2",
        [owner, session_id],
        |r| number_at(r, 0),
    )?
    .unwrap_or(0);
    for _ in 0..count {
        tx.rows.row()?;
    }
    tx.db
        .prepare_cached("DELETE FROM session_messages WHERE owner_id = ?1 AND session_id = ?2")?
        .execute([owner, session_id])?;
    Ok(count)
}

pub(super) fn append_session(
    tx: &mut Tx<'_>,
    owner: &Owner,
    session_id: &Id,
    items: Vec<Value>,
) -> StorageResult<u64> {
    let (owner, session_id) = (owner.as_str(), session_id.as_str());
    let last = one(
        tx.db,
        "SELECT COALESCE(MAX(seq), 0) FROM session_messages \
         WHERE owner_id = ?1 AND session_id = ?2",
        [owner, session_id],
        |r| number_at(r, 0),
    )?
    .unwrap_or(0);
    let count = append_items(tx, owner, session_id, last, items)?;
    tx.notice(NoticeKind::Session, NoticeOp::Put, session_id);
    Ok(count)
}

pub(super) fn read_session(
    db: &Connection,
    owner: &Owner,
    session_id: &Id,
    from_seq: Option<u64>,
    page: PageRequest,
) -> StorageResult<Page<SessionItem>> {
    let keyset = Keyset::new("session.read", Some(owner), &(session_id, from_seq));
    let mut query = Query::new(
        "SELECT seq, json FROM session_messages WHERE owner_id = ? AND session_id = ?",
        vec![text(owner.as_str()), text(session_id.as_str())],
    );
    query.and(
        "seq >= ?",
        [Sql::Integer(integer("fromSeq", from_seq.unwrap_or(1))?)],
    );
    let after: Option<u64> = keyset.after(&page)?;
    if let Some(seq) = after {
        query.and("seq > ?", [Sql::Integer(integer("the cursor", seq)?)]);
    }
    let items = query.page(db, "seq", page.limit, |r| {
        Ok(SessionItem {
            seq: number_at(r, 0)?,
            json: json_at(r, 1)?,
        })
    })?;
    Ok(keyset.page(items, page.limit, |item| item.seq))
}

pub(super) fn replace_session(
    tx: &mut Tx<'_>,
    owner: &Owner,
    session_id: &Id,
    items: Vec<Value>,
) -> StorageResult<u64> {
    let (owner, session_id) = (owner.as_str(), session_id.as_str());
    remove_session(tx, owner, session_id)?;
    let count = append_items(tx, owner, session_id, 0, items)?;
    tx.notice(NoticeKind::Session, NoticeOp::Put, session_id);
    Ok(count)
}

pub(super) fn delete_session(
    tx: &mut Tx<'_>,
    owner: &Owner,
    session_id: &Id,
) -> StorageResult<u64> {
    let (owner, session_id) = (owner.as_str(), session_id.as_str());
    let count = remove_session(tx, owner, session_id)?;
    tx.notice(NoticeKind::Session, NoticeOp::Delete, session_id);
    Ok(count)
}

// ---- runs

pub(super) fn save_run(tx: &mut Tx<'_>, owner: &Owner, run: RunSave) -> StorageResult<Stamp> {
    let (owner, id) = (owner.as_str(), run.run.id().as_str());
    let kept = tx.legacy_of(&RUNS, &[owner, id])?;
    let snapshot = to_text(&run.snapshot)?;
    let stamp = tx.stamp(owner)?;
    tx.write_row(
        "INSERT OR REPLACE INTO runs (owner_id, run_id, session_id, status, resumable, \
         snapshot_json, legacy_key, change_seq, updated_at, deleted_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, NULL)",
        params![
            owner,
            id,
            run.session_id.as_ref().map(Id::as_str),
            run.status,
            run.resumable,
            snapshot,
            run.run.legacy().map(String::from).or(kept),
            integer("changeSeq", stamp.change_seq)?,
            stamp.updated_at.get(),
        ],
    )?;
    tx.notice(NoticeKind::Runs, NoticeOp::Put, id);
    Ok(stamp)
}

pub(super) fn get_run(db: &Connection, owner: &Owner, run_id: &Id) -> StorageResult<Option<Run>> {
    one(
        db,
        "SELECT run_id, session_id, status, resumable, snapshot_json, legacy_key, change_seq, \
         updated_at FROM runs WHERE owner_id = ?1 AND run_id = ?2 AND deleted_at IS NULL",
        [owner.as_str(), run_id.as_str()],
        |r| {
            Ok(Run {
                run_id: r.get(0)?,
                session_id: r.get(1)?,
                status: r.get(2)?,
                resumable: r.get(3)?,
                snapshot: json_at(r, 4)?,
                legacy_key: r.get(5)?,
                change_seq: number_at(r, 6)?,
                updated_at: millis_at(r, 7)?,
            })
        },
    )
}

pub(super) fn list_interrupted_runs(
    db: &Connection,
    owner: &Owner,
    session_id: Option<&Id>,
    page: PageRequest,
) -> StorageResult<Page<RunBrief>> {
    let keyset = Keyset::new("runs.listInterrupted", Some(owner), &session_id);
    let mut query = Query::new(
        "SELECT run_id, session_id, status, updated_at, change_seq FROM runs \
         WHERE owner_id = ? AND resumable = 1 AND deleted_at IS NULL",
        vec![text(owner.as_str())],
    );
    if let Some(session_id) = session_id {
        query.and("session_id = ?", [text(session_id.as_str())]);
    }
    let after: Option<(Reverse<Millis>, String)> = keyset.after(&page)?;
    if let Some((Reverse(updated_at), run_id)) = after {
        query.and(
            "(updated_at < ? OR (updated_at = ? AND run_id > ?))",
            [
                Sql::Integer(updated_at.get()),
                Sql::Integer(updated_at.get()),
                Sql::Text(run_id),
            ],
        );
    }
    let items = query.page(db, "updated_at DESC, run_id", page.limit, |r| {
        Ok(RunBrief {
            run_id: r.get(0)?,
            session_id: r.get(1)?,
            status: r.get(2)?,
            updated_at: millis_at(r, 3)?,
            change_seq: number_at(r, 4)?,
        })
    })?;
    Ok(keyset.page(items, page.limit, |run| {
        (Reverse(run.updated_at), run.run_id.clone())
    }))
}

pub(super) fn delete_run(tx: &mut Tx<'_>, owner: &Owner, run_id: &Id) -> StorageResult<bool> {
    let (owner, run_id) = (owner.as_str(), run_id.as_str());
    let journal = one(
        tx.db,
        "SELECT COUNT(*) FROM run_journal WHERE owner_id = ?1 AND run_id = ?2",
        [owner, run_id],
        |r| number_at(r, 0),
    )?
    .unwrap_or(0);
    for _ in 0..journal {
        tx.rows.row()?;
    }
    tx.db
        .prepare_cached("DELETE FROM run_journal WHERE owner_id = ?1 AND run_id = ?2")?
        .execute([owner, run_id])?;
    if !tx.is_live(&RUNS, &[owner, run_id])? {
        if journal > 0 {
            tx.notice(NoticeKind::Runs, NoticeOp::Delete, run_id);
        }
        return Ok(false);
    }
    tx.tombstone(&RUNS, &[owner, run_id])?;
    tx.notice(NoticeKind::Runs, NoticeOp::Delete, run_id);
    Ok(true)
}

pub(super) fn append_journal(
    tx: &mut Tx<'_>,
    owner: &Owner,
    run_id: &Id,
    entry_id: &Id,
    json: Value,
) -> StorageResult<JournalAppended> {
    let (owner, run_id, entry_id) = (owner.as_str(), run_id.as_str(), entry_id.as_str());
    let there = one(
        tx.db,
        "SELECT n FROM run_journal WHERE owner_id = ?1 AND run_id = ?2 AND entry_id = ?3",
        [owner, run_id, entry_id],
        |r| number_at(r, 0),
    )?;
    if let Some(n) = there {
        return Ok(JournalAppended { n, added: false });
    }
    let n = one(
        tx.db,
        "SELECT COALESCE(MAX(n), 0) FROM run_journal WHERE owner_id = ?1 AND run_id = ?2",
        [owner, run_id],
        |r| number_at(r, 0),
    )?
    .unwrap_or(0)
        + 1;
    let json = to_text(&json)?;
    tx.write_row(
        "INSERT INTO run_journal (owner_id, run_id, entry_id, n, json) \
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![owner, run_id, entry_id, integer("n", n)?, json],
    )?;
    Ok(JournalAppended { n, added: true })
}

pub(super) fn read_journal(
    db: &Connection,
    owner: &Owner,
    run_id: &Id,
    from_n: Option<u64>,
    page: PageRequest,
) -> StorageResult<Page<JournalItem>> {
    let keyset = Keyset::new("runs.journalRead", Some(owner), &(run_id, from_n));
    let mut query = Query::new(
        "SELECT n, entry_id, json FROM run_journal WHERE owner_id = ? AND run_id = ?",
        vec![text(owner.as_str()), text(run_id.as_str())],
    );
    query.and(
        "n >= ?",
        [Sql::Integer(integer("fromN", from_n.unwrap_or(1))?)],
    );
    let after: Option<u64> = keyset.after(&page)?;
    if let Some(n) = after {
        query.and("n > ?", [Sql::Integer(integer("the cursor", n)?)]);
    }
    let items = query.page(db, "n", page.limit, |r| {
        Ok(JournalItem {
            n: number_at(r, 0)?,
            entry_id: r.get(1)?,
            json: json_at(r, 2)?,
        })
    })?;
    Ok(keyset.page(items, page.limit, |item| item.n))
}

// ---- files

const FILE: &str = "SELECT ns, path, size, mime, encoding, sha256, legacy_key, change_seq, \
                    updated_at, inline FROM files";

fn file_header(r: &Row<'_>) -> rusqlite::Result<FileHeader> {
    let encoding: String = r.get(4)?;
    Ok(FileHeader {
        ns: r.get(0)?,
        path: r.get(1)?,
        size: number_at(r, 2)?,
        mime: r.get(3)?,
        encoding: if encoding == "base64" {
            FileEncoding::Base64
        } else {
            FileEncoding::Utf8
        },
        sha256: r.get(5)?,
        legacy_key: r.get(6)?,
        change_seq: number_at(r, 7)?,
        updated_at: millis_at(r, 8)?,
    })
}

fn encoding_name(encoding: FileEncoding) -> &'static str {
    match encoding {
        FileEncoding::Utf8 => "utf8",
        FileEncoding::Base64 => "base64",
    }
}

fn live_file(db: &Connection, owner: &str, ns: &str, path: &str) -> StorageResult<Option<File>> {
    let sql =
        format!("{FILE} WHERE owner_id = ?1 AND ns = ?2 AND path = ?3 AND deleted_at IS NULL");
    one(db, &sql, [owner, ns, path], |r| {
        Ok(File {
            header: file_header(r)?,
            inline: r.get(9)?,
        })
    })
}

pub(super) fn put_file(tx: &mut Tx<'_>, owner: &Owner, file: FilePut) -> StorageResult<FileHeader> {
    let (owner, ns, path) = (owner.as_str(), file.ns.as_str(), file.path.id().as_str());
    let (size, inline, sha256) = match file.content {
        FileContent::Inline(bytes) => {
            if bytes.len() > INLINE_MAX_BYTES {
                return Err(StorageError::new(
                    ErrorCode::InlineTooLarge,
                    format!("{} bytes inline, at most {INLINE_MAX_BYTES}", bytes.len()),
                ));
            }
            (bytes.len() as u64, Some(bytes), None)
        }
        FileContent::Blob(sha256) => {
            let size = complete_blob(tx.db, tx.files, owner, sha256.as_str())?
                .ok_or_else(|| StorageError::blob_missing(sha256.as_str()))?;
            (size, None, Some(sha256))
        }
    };
    let kept = tx.legacy_of(&FILES, &[owner, ns, path])?;
    let stamp = tx.stamp(owner)?;
    tx.write_row(
        "INSERT OR REPLACE INTO files (owner_id, ns, path, size, mime, encoding, sha256, inline, \
         legacy_key, change_seq, updated_at, deleted_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, NULL)",
        params![
            owner,
            ns,
            path,
            integer("size", size)?,
            file.mime,
            encoding_name(file.encoding),
            sha256.as_ref().map(BlobHash::as_str),
            inline,
            file.path.legacy().map(String::from).or(kept),
            integer("changeSeq", stamp.change_seq)?,
            stamp.updated_at.get(),
        ],
    )?;
    let want = sha256.into_iter().collect();
    tx.set_refs(owner, RefKind::File, &ref_id(&[ns, path]), &want)?;
    tx.notices
        .push(Notice::new(NoticeKind::Files, NoticeOp::Put, path).in_namespace(ns));
    live_file(tx.db, owner, ns, path)?
        .map(|file| file.header)
        .ok_or_else(|| StorageError::internal(format!("file {path} was not written")))
}

pub(super) fn get_file(
    db: &Connection,
    owner: &Owner,
    ns: &Ns,
    path: &Id,
) -> StorageResult<Option<File>> {
    live_file(db, owner.as_str(), ns.as_str(), path.as_str())
}

pub(super) fn list_files(
    db: &Connection,
    owner: &Owner,
    ns: &Ns,
    prefix: &str,
    page: PageRequest,
) -> StorageResult<Page<FileHeader>> {
    let keyset = Keyset::new("files.list", Some(owner), &(ns, prefix));
    let sql = format!("{FILE} WHERE owner_id = ? AND ns = ? AND deleted_at IS NULL");
    let mut query = Query::new(&sql, vec![text(owner.as_str()), text(ns.as_str())]);
    prefixed(&mut query, "path", prefix);
    let after: Option<String> = keyset.after(&page)?;
    if let Some(path) = after {
        query.and("path > ?", [Sql::Text(path)]);
    }
    let items = query.page(db, "path", page.limit, file_header)?;
    Ok(keyset.page(items, page.limit, |file| file.path.clone()))
}

pub(super) fn delete_file(
    tx: &mut Tx<'_>,
    owner: &Owner,
    ns: &Ns,
    path: &Id,
) -> StorageResult<bool> {
    let (owner, ns, path) = (owner.as_str(), ns.as_str(), path.as_str());
    if !tx.is_live(&FILES, &[owner, ns, path])? {
        return Ok(false);
    }
    tx.tombstone(&FILES, &[owner, ns, path])?;
    tx.drop_refs(owner, RefKind::File, &ref_id(&[ns, path]))?;
    tx.notices
        .push(Notice::new(NoticeKind::Files, NoticeOp::Delete, path).in_namespace(ns));
    Ok(true)
}

// ---- skills, lessons, memory facts

fn record_table(kind: RecordKind) -> (&'static Synced, NoticeKind, &'static str) {
    match kind {
        RecordKind::Skills => (&SKILLS, NoticeKind::Skills, "skills.list"),
        RecordKind::Lessons => (&LESSONS, NoticeKind::Lessons, "lessons.list"),
        RecordKind::Memory => (&MEMORY_FACTS, NoticeKind::Memory, "memory.list"),
    }
}

fn record_row(r: &Row<'_>) -> rusqlite::Result<Record> {
    Ok(Record {
        id: r.get(0)?,
        json: json_at(r, 1)?,
        legacy_key: r.get(2)?,
        change_seq: number_at(r, 3)?,
        updated_at: millis_at(r, 4)?,
    })
}

pub(super) fn put_record(
    tx: &mut Tx<'_>,
    owner: &Owner,
    kind: RecordKind,
    key: RecordKey,
    json: Value,
) -> StorageResult<Stamp> {
    let (table, notice, _) = record_table(kind);
    let (owner, id) = (owner.as_str(), key.id().as_str());
    let kept = tx.legacy_of(table, &[owner, id])?;
    let json = to_text(&json)?;
    let stamp = tx.stamp(owner)?;
    let sql = format!(
        "INSERT OR REPLACE INTO {} (owner_id, id, json, legacy_key, change_seq, updated_at, \
         deleted_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL)",
        table.table
    );
    tx.write_row(
        &sql,
        params![
            owner,
            id,
            json,
            key.legacy().map(String::from).or(kept),
            integer("changeSeq", stamp.change_seq)?,
            stamp.updated_at.get(),
        ],
    )?;
    tx.notice(notice, NoticeOp::Put, id);
    Ok(stamp)
}

fn records_of(kind: RecordKind) -> String {
    format!(
        "SELECT id, json, legacy_key, change_seq, updated_at FROM {}",
        record_table(kind).0.table
    )
}

pub(super) fn get_record(
    db: &Connection,
    owner: &Owner,
    kind: RecordKind,
    id: &Id,
) -> StorageResult<Option<Record>> {
    let sql = format!(
        "{} WHERE owner_id = ?1 AND id = ?2 AND deleted_at IS NULL",
        records_of(kind)
    );
    one(db, &sql, [owner.as_str(), id.as_str()], record_row)
}

pub(super) fn list_records(
    db: &Connection,
    owner: &Owner,
    kind: RecordKind,
    page: PageRequest,
) -> StorageResult<Page<Record>> {
    let keyset = Keyset::new(record_table(kind).2, Some(owner), &());
    let sql = format!(
        "{} WHERE owner_id = ? AND deleted_at IS NULL",
        records_of(kind)
    );
    let mut query = Query::new(&sql, vec![text(owner.as_str())]);
    let after: Option<String> = keyset.after(&page)?;
    if let Some(id) = after {
        query.and("id > ?", [Sql::Text(id)]);
    }
    let items = query.page(db, "id", page.limit, record_row)?;
    Ok(keyset.page(items, page.limit, |record| record.id.clone()))
}

pub(super) fn delete_record(
    tx: &mut Tx<'_>,
    owner: &Owner,
    kind: RecordKind,
    id: &Id,
) -> StorageResult<bool> {
    let (table, notice, _) = record_table(kind);
    let (owner, id) = (owner.as_str(), id.as_str());
    if !tx.is_live(table, &[owner, id])? {
        return Ok(false);
    }
    tx.tombstone(table, &[owner, id])?;
    tx.notice(notice, NoticeOp::Delete, id);
    Ok(true)
}

// ---- settings

const SETTING: &str = "SELECT key, json, legacy_key, change_seq, updated_at FROM kv";

fn setting_row(r: &Row<'_>) -> rusqlite::Result<Setting> {
    Ok(Setting {
        key: r.get(0)?,
        json: json_at(r, 1)?,
        legacy_key: r.get(2)?,
        change_seq: number_at(r, 3)?,
        updated_at: millis_at(r, 4)?,
    })
}

pub(super) fn put_setting(
    tx: &mut Tx<'_>,
    owner: &Owner,
    ns: &Ns,
    key: RecordKey,
    json: Value,
) -> StorageResult<Stamp> {
    let (owner, ns, id) = (owner.as_str(), ns.as_str(), key.id().as_str());
    let kept = tx.legacy_of(&KV, &[owner, ns, id])?;
    let json = to_text(&json)?;
    let stamp = tx.stamp(owner)?;
    tx.write_row(
        "INSERT OR REPLACE INTO kv (owner_id, ns, key, json, legacy_key, change_seq, updated_at, \
         deleted_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL)",
        params![
            owner,
            ns,
            id,
            json,
            key.legacy().map(String::from).or(kept),
            integer("changeSeq", stamp.change_seq)?,
            stamp.updated_at.get(),
        ],
    )?;
    tx.notices
        .push(Notice::new(NoticeKind::Kv, NoticeOp::Put, id).in_namespace(ns));
    Ok(stamp)
}

pub(super) fn get_setting(
    db: &Connection,
    owner: &Owner,
    ns: &Ns,
    key: &Id,
) -> StorageResult<Option<Setting>> {
    let sql =
        format!("{SETTING} WHERE owner_id = ?1 AND ns = ?2 AND key = ?3 AND deleted_at IS NULL");
    one(
        db,
        &sql,
        [owner.as_str(), ns.as_str(), key.as_str()],
        setting_row,
    )
}

pub(super) fn list_settings(
    db: &Connection,
    owner: &Owner,
    ns: &Ns,
    prefix: &str,
    page: PageRequest,
) -> StorageResult<Page<Setting>> {
    let keyset = Keyset::new("kv.list", Some(owner), &(ns, prefix));
    let sql = format!("{SETTING} WHERE owner_id = ? AND ns = ? AND deleted_at IS NULL");
    let mut query = Query::new(&sql, vec![text(owner.as_str()), text(ns.as_str())]);
    prefixed(&mut query, "key", prefix);
    let after: Option<String> = keyset.after(&page)?;
    if let Some(key) = after {
        query.and("key > ?", [Sql::Text(key)]);
    }
    let items = query.page(db, "key", page.limit, setting_row)?;
    Ok(keyset.page(items, page.limit, |setting| setting.key.clone()))
}

pub(super) fn delete_setting(
    tx: &mut Tx<'_>,
    owner: &Owner,
    ns: &Ns,
    key: &Id,
) -> StorageResult<bool> {
    let (owner, ns, key) = (owner.as_str(), ns.as_str(), key.as_str());
    if !tx.is_live(&KV, &[owner, ns, key])? {
        return Ok(false);
    }
    tx.tombstone(&KV, &[owner, ns, key])?;
    tx.notices
        .push(Notice::new(NoticeKind::Kv, NoticeOp::Delete, key).in_namespace(ns));
    Ok(true)
}
