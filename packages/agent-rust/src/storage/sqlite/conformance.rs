//! The contract's test hooks: the rows of the model read and written directly. They work on a
//! connection of their own, so that a store this code refuses can still be looked at.

use super::super::conformance::ConformanceBackend;
use super::super::rows::*;
use super::super::*;
use super::db::*;
use super::search::doc_kind_of;
use super::{SqliteStorage, schema};
use async_trait::async_trait;
use rusqlite::{Connection, Row, TransactionBehavior, params};
use serde_json::Value;
use std::collections::HashSet;

/// The tables of the file; the model's `blob_parts` are files beside it.
const PHYSICAL: [&str; 18] = [
    "chats",
    "messages",
    "session_messages",
    "runs",
    "run_journal",
    "files",
    "blobs",
    "blob_refs",
    "skills",
    "lessons",
    "memory_facts",
    "kv",
    "search_docs",
    "search_chunks",
    "vectors",
    "meta",
    "owner_state",
    "import_state",
];

/// A JSON column that may be NULL.
fn optional_json(r: &Row<'_>, i: usize) -> rusqlite::Result<Value> {
    match r.get_ref(i)? {
        rusqlite::types::ValueRef::Null => Ok(Value::Null),
        _ => json_at(r, i),
    }
}

fn optional_millis(r: &Row<'_>, i: usize) -> rusqlite::Result<Option<Millis>> {
    Ok(r.get::<_, Option<i64>>(i)?.map(Millis::clamped))
}

fn records(db: &Connection, table: &str) -> StorageResult<Vec<RecordRow>> {
    let sql = format!(
        "SELECT owner_id, id, json, legacy_key, change_seq, updated_at, deleted_at \
         FROM {table} ORDER BY owner_id, id"
    );
    all(db, &sql, [], |r| {
        Ok(RecordRow {
            owner_id: r.get(0)?,
            id: r.get(1)?,
            json: json_at(r, 2)?,
            legacy_key: r.get(3)?,
            change_seq: number_at(r, 4)?,
            updated_at: millis_at(r, 5)?,
            deleted_at: optional_millis(r, 6)?,
        })
    })
}

/// Every row of the tables asked for, in primary-key order.
fn dump(
    db: &Connection,
    core: &Core,
    tables: Option<Vec<Table>>,
    owners: Option<Vec<String>>,
) -> StorageResult<Dump> {
    let owners: Option<HashSet<String>> = owners.map(|o| o.into_iter().collect());
    let of = |owner: &str| owners.as_ref().is_none_or(|o| o.contains(owner));
    let want = |t: Table| tables.as_ref().is_none_or(|asked| asked.contains(&t));
    /// The rows of one table that are of the owners asked for, or nothing for a table not asked
    /// for.
    macro_rules! table {
        ($name:ident, $rows:expr) => {
            if want(Table::$name) {
                let mut rows = $rows;
                rows.retain(|r| of(&r.owner_id));
                Some(rows)
            } else {
                None
            }
        };
    }
    let mut out = Dump {
        chats: table!(
            Chats,
            all(
                db,
                "SELECT owner_id, id, title, created_at, content_at, usage_json, source, \
                 legacy_key, change_seq, updated_at, deleted_at FROM chats ORDER BY owner_id, id",
                [],
                |r| Ok(ChatRow {
                    owner_id: r.get(0)?,
                    id: r.get(1)?,
                    title: r.get(2)?,
                    created_at: millis_at(r, 3)?,
                    content_at: millis_at(r, 4)?,
                    usage: optional_json(r, 5)?,
                    source: r.get(6)?,
                    legacy_key: r.get(7)?,
                    change_seq: number_at(r, 8)?,
                    updated_at: millis_at(r, 9)?,
                    deleted_at: optional_millis(r, 10)?,
                })
            )?
        ),
        messages: table!(
            Messages,
            all(
                db,
                "SELECT owner_id, chat_id, msg_id, ord, json, legacy_key, change_seq, \
                 updated_at, deleted_at FROM messages ORDER BY owner_id, chat_id, msg_id",
                [],
                |r| Ok(MessageRow {
                    owner_id: r.get(0)?,
                    chat_id: r.get(1)?,
                    msg_id: r.get(2)?,
                    ord: r.get(3)?,
                    json: json_at(r, 4)?,
                    legacy_key: r.get(5)?,
                    change_seq: number_at(r, 6)?,
                    updated_at: millis_at(r, 7)?,
                    deleted_at: optional_millis(r, 8)?,
                })
            )?
        ),
        session_messages: table!(
            SessionMessages,
            all(
                db,
                "SELECT owner_id, session_id, seq, json FROM session_messages \
                 ORDER BY owner_id, session_id, seq",
                [],
                |r| Ok(SessionMessageRow {
                    owner_id: r.get(0)?,
                    session_id: r.get(1)?,
                    seq: number_at(r, 2)?,
                    json: json_at(r, 3)?,
                })
            )?
        ),
        runs: table!(
            Runs,
            all(
                db,
                "SELECT owner_id, run_id, session_id, status, resumable, snapshot_json, \
                 legacy_key, change_seq, updated_at, deleted_at FROM runs \
                 ORDER BY owner_id, run_id",
                [],
                |r| Ok(RunRow {
                    owner_id: r.get(0)?,
                    run_id: r.get(1)?,
                    session_id: r.get(2)?,
                    status: r.get(3)?,
                    resumable: r.get(4)?,
                    snapshot: json_at(r, 5)?,
                    legacy_key: r.get(6)?,
                    change_seq: number_at(r, 7)?,
                    updated_at: millis_at(r, 8)?,
                    deleted_at: optional_millis(r, 9)?,
                })
            )?
        ),
        run_journal: table!(
            RunJournal,
            all(
                db,
                "SELECT owner_id, run_id, entry_id, n, json FROM run_journal \
                 ORDER BY owner_id, run_id, entry_id",
                [],
                |r| Ok(RunJournalRow {
                    owner_id: r.get(0)?,
                    run_id: r.get(1)?,
                    entry_id: r.get(2)?,
                    n: number_at(r, 3)?,
                    json: json_at(r, 4)?,
                })
            )?
        ),
        files: table!(
            Files,
            all(
                db,
                "SELECT owner_id, ns, path, size, mime, encoding, sha256, inline, legacy_key, \
                 change_seq, updated_at, deleted_at FROM files ORDER BY owner_id, ns, path",
                [],
                |r| Ok(FileRow {
                    owner_id: r.get(0)?,
                    ns: r.get(1)?,
                    path: r.get(2)?,
                    size: number_at(r, 3)?,
                    mime: r.get(4)?,
                    encoding: if r.get::<_, String>(5)? == "base64" {
                        FileEncoding::Base64
                    } else {
                        FileEncoding::Utf8
                    },
                    sha256: r.get(6)?,
                    inline: r.get(7)?,
                    legacy_key: r.get(8)?,
                    change_seq: number_at(r, 9)?,
                    updated_at: millis_at(r, 10)?,
                    deleted_at: optional_millis(r, 11)?,
                })
            )?
        ),
        blobs: table!(
            Blobs,
            all(
                db,
                "SELECT owner_id, sha256, size, complete, created_at, last_touched FROM blobs \
                 ORDER BY owner_id, sha256",
                [],
                |r| Ok(BlobRow {
                    owner_id: r.get(0)?,
                    sha256: r.get(1)?,
                    size: number_at(r, 2)?,
                    complete: r.get(3)?,
                    created_at: millis_at(r, 4)?,
                    last_touched: millis_at(r, 5)?,
                })
            )?
        ),
        blob_parts: None,
        blob_refs: table!(
            BlobRefs,
            all(
                db,
                "SELECT owner_id, sha256, ref_kind, ref_id FROM blob_refs \
                 ORDER BY owner_id, sha256, ref_kind, ref_id",
                [],
                |r| Ok(BlobRefRow {
                    owner_id: r.get(0)?,
                    sha256: r.get(1)?,
                    ref_kind: if r.get::<_, String>(2)? == "message" {
                        RefKind::Message
                    } else {
                        RefKind::File
                    },
                    ref_id: r.get(3)?,
                })
            )?
        ),
        skills: table!(Skills, records(db, "skills")?),
        lessons: table!(Lessons, records(db, "lessons")?),
        memory_facts: table!(MemoryFacts, records(db, "memory_facts")?),
        kv: table!(
            Kv,
            all(
                db,
                "SELECT owner_id, ns, key, json, legacy_key, change_seq, updated_at, deleted_at \
                 FROM kv ORDER BY owner_id, ns, key",
                [],
                |r| Ok(KvRow {
                    owner_id: r.get(0)?,
                    ns: r.get(1)?,
                    key: r.get(2)?,
                    json: json_at(r, 3)?,
                    legacy_key: r.get(4)?,
                    change_seq: number_at(r, 5)?,
                    updated_at: millis_at(r, 6)?,
                    deleted_at: optional_millis(r, 7)?,
                })
            )?
        ),
        search_docs: table!(
            SearchDocs,
            all(
                db,
                "SELECT owner_id, key, kind, stamp FROM search_docs ORDER BY owner_id, key",
                [],
                |r| Ok(SearchDocRow {
                    owner_id: r.get(0)?,
                    key: r.get(1)?,
                    kind: doc_kind_of(&r.get::<_, String>(2)?),
                    stamp: r.get(3)?,
                })
            )?
        ),
        search_chunks: table!(
            SearchChunks,
            all(
                db,
                "SELECT owner_id, doc, n, text, terms, text_hash FROM search_chunks \
                 ORDER BY owner_id, doc, n",
                [],
                |r| Ok(SearchChunkRow {
                    owner_id: r.get(0)?,
                    doc: r.get(1)?,
                    n: number_at(r, 2)?,
                    text: r.get(3)?,
                    terms: r.get(4)?,
                    text_hash: r.get(5)?,
                })
            )?
        ),
        vectors: table!(
            Vectors,
            all(
                db,
                "SELECT owner_id, model, text_hash, dim, vec FROM vectors \
                 ORDER BY owner_id, model, text_hash",
                [],
                |r| Ok(VectorRow {
                    owner_id: r.get(0)?,
                    model: r.get(1)?,
                    text_hash: r.get(2)?,
                    dim: r.get(3)?,
                    vec: r.get(4)?,
                })
            )?
        ),
        meta: want(Table::Meta)
            .then(|| {
                all(db, "SELECT key, value FROM meta ORDER BY key", [], |r| {
                    Ok(MetaRow {
                        key: r.get(0)?,
                        value: r.get(1)?,
                    })
                })
            })
            .transpose()?,
        owner_state: table!(
            OwnerState,
            all(
                db,
                "SELECT owner_id, change_seq, vectors_model FROM owner_state ORDER BY owner_id",
                [],
                |r| Ok(OwnerStateRow {
                    owner_id: r.get(0)?,
                    change_seq: number_at(r, 1)?,
                    vectors_model: r.get(2)?,
                })
            )?
        ),
        import_state: want(Table::ImportState)
            .then(|| {
                all(
                    db,
                    "SELECT store, last_key, done FROM import_state ORDER BY store",
                    [],
                    |r| {
                        Ok(ImportStateRow {
                            store: r.get(0)?,
                            last_key: r.get(1)?,
                            done: r.get(2)?,
                        })
                    },
                )
            })
            .transpose()?,
    };
    if want(Table::BlobParts) {
        let blobs: Vec<(String, String)> = all(
            db,
            "SELECT owner_id, sha256 FROM blobs ORDER BY owner_id, sha256",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let mut parts = Vec::new();
        for (owner, sha256) in blobs.into_iter().filter(|(owner, _)| of(owner)) {
            for (idx, _) in core.files.parts(&owner, &sha256)? {
                parts.push(BlobPartRow {
                    data: core.files.read_part(&owner, &sha256, idx)?,
                    owner_id: owner.clone(),
                    sha256: sha256.clone(),
                    idx,
                });
            }
        }
        out.blob_parts = Some(parts);
    }
    Ok(out)
}

fn optional_text(value: &Value) -> StorageResult<Option<String>> {
    (!value.is_null()).then(|| to_text(value)).transpose()
}

fn load_records(db: &Connection, table: &str, rows: Vec<RecordRow>) -> StorageResult<()> {
    let sql = format!(
        "INSERT OR REPLACE INTO {table} (owner_id, id, json, legacy_key, change_seq, \
         updated_at, deleted_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)"
    );
    let mut insert = db.prepare(&sql)?;
    for r in rows {
        insert.execute(params![
            r.owner_id,
            r.id,
            to_text(&r.json)?,
            r.legacy_key,
            integer("changeSeq", r.change_seq)?,
            r.updated_at.get(),
            r.deleted_at.map(Millis::get),
        ])?;
    }
    Ok(())
}

/// Replace everything with these rows.
fn load(db: &mut Connection, core: &Core, t: Dump) -> StorageResult<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    for table in PHYSICAL {
        tx.execute(&format!("DELETE FROM {table}"), [])?;
    }
    core.files.delete_all()?;
    for r in t.chats.into_iter().flatten() {
        tx.execute(
            "INSERT OR REPLACE INTO chats (owner_id, id, title, created_at, content_at, \
             usage_json, source, legacy_key, change_seq, updated_at, deleted_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                r.owner_id,
                r.id,
                r.title,
                r.created_at.get(),
                r.content_at.get(),
                optional_text(&r.usage)?,
                r.source,
                r.legacy_key,
                integer("changeSeq", r.change_seq)?,
                r.updated_at.get(),
                r.deleted_at.map(Millis::get),
            ],
        )?;
    }
    for r in t.messages.into_iter().flatten() {
        tx.execute(
            "INSERT OR REPLACE INTO messages (owner_id, chat_id, msg_id, ord, json, legacy_key, \
             change_seq, updated_at, deleted_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                r.owner_id,
                r.chat_id,
                r.msg_id,
                r.ord,
                to_text(&r.json)?,
                r.legacy_key,
                integer("changeSeq", r.change_seq)?,
                r.updated_at.get(),
                r.deleted_at.map(Millis::get),
            ],
        )?;
    }
    for r in t.session_messages.into_iter().flatten() {
        tx.execute(
            "INSERT OR REPLACE INTO session_messages (owner_id, session_id, seq, json) \
             VALUES (?1, ?2, ?3, ?4)",
            params![
                r.owner_id,
                r.session_id,
                integer("seq", r.seq)?,
                to_text(&r.json)?,
            ],
        )?;
    }
    for r in t.runs.into_iter().flatten() {
        tx.execute(
            "INSERT OR REPLACE INTO runs (owner_id, run_id, session_id, status, resumable, \
             snapshot_json, legacy_key, change_seq, updated_at, deleted_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                r.owner_id,
                r.run_id,
                r.session_id,
                r.status,
                r.resumable,
                to_text(&r.snapshot)?,
                r.legacy_key,
                integer("changeSeq", r.change_seq)?,
                r.updated_at.get(),
                r.deleted_at.map(Millis::get),
            ],
        )?;
    }
    for r in t.run_journal.into_iter().flatten() {
        tx.execute(
            "INSERT OR REPLACE INTO run_journal (owner_id, run_id, entry_id, n, json) \
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                r.owner_id,
                r.run_id,
                r.entry_id,
                integer("n", r.n)?,
                to_text(&r.json)?,
            ],
        )?;
    }
    for r in t.files.into_iter().flatten() {
        tx.execute(
            "INSERT OR REPLACE INTO files (owner_id, ns, path, size, mime, encoding, sha256, \
             inline, legacy_key, change_seq, updated_at, deleted_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                r.owner_id,
                r.ns,
                r.path,
                integer("size", r.size)?,
                r.mime,
                match r.encoding {
                    FileEncoding::Utf8 => "utf8",
                    FileEncoding::Base64 => "base64",
                },
                r.sha256,
                r.inline,
                r.legacy_key,
                integer("changeSeq", r.change_seq)?,
                r.updated_at.get(),
                r.deleted_at.map(Millis::get),
            ],
        )?;
    }
    for r in t.blobs.into_iter().flatten() {
        tx.execute(
            "INSERT OR REPLACE INTO blobs (owner_id, sha256, size, complete, created_at, \
             last_touched) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                r.owner_id,
                r.sha256,
                integer("size", r.size)?,
                r.complete,
                r.created_at.get(),
                r.last_touched.get(),
            ],
        )?;
    }
    for r in t.blob_refs.into_iter().flatten() {
        tx.execute(
            "INSERT OR REPLACE INTO blob_refs (owner_id, sha256, ref_kind, ref_id) \
             VALUES (?1, ?2, ?3, ?4)",
            params![r.owner_id, r.sha256, ref_kind(r.ref_kind), r.ref_id],
        )?;
    }
    load_records(&tx, "skills", t.skills.unwrap_or_default())?;
    load_records(&tx, "lessons", t.lessons.unwrap_or_default())?;
    load_records(&tx, "memory_facts", t.memory_facts.unwrap_or_default())?;
    for r in t.kv.into_iter().flatten() {
        tx.execute(
            "INSERT OR REPLACE INTO kv (owner_id, ns, key, json, legacy_key, change_seq, \
             updated_at, deleted_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                r.owner_id,
                r.ns,
                r.key,
                to_text(&r.json)?,
                r.legacy_key,
                integer("changeSeq", r.change_seq)?,
                r.updated_at.get(),
                r.deleted_at.map(Millis::get),
            ],
        )?;
    }
    for r in t.search_docs.into_iter().flatten() {
        tx.execute(
            "INSERT OR REPLACE INTO search_docs (owner_id, key, kind, stamp) \
             VALUES (?1, ?2, ?3, ?4)",
            params![
                r.owner_id,
                r.key,
                match r.kind {
                    DocKind::File => "file",
                    DocKind::Chat => "chat",
                },
                r.stamp,
            ],
        )?;
    }
    for r in t.search_chunks.into_iter().flatten() {
        tx.execute(
            "INSERT OR REPLACE INTO search_chunks (owner_id, doc, n, text, terms, text_hash) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                r.owner_id,
                r.doc,
                integer("n", r.n)?,
                r.text,
                r.terms,
                r.text_hash,
            ],
        )?;
    }
    for r in t.vectors.into_iter().flatten() {
        tx.execute(
            "INSERT OR REPLACE INTO vectors (owner_id, model, text_hash, dim, vec) \
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![r.owner_id, r.model, r.text_hash, r.dim, r.vec],
        )?;
    }
    for r in t.meta.into_iter().flatten() {
        tx.execute(
            "INSERT OR REPLACE INTO meta (key, value) VALUES (?1, ?2)",
            params![r.key, r.value],
        )?;
    }
    for r in t.owner_state.into_iter().flatten() {
        tx.execute(
            "INSERT OR REPLACE INTO owner_state (owner_id, change_seq, vectors_model) \
             VALUES (?1, ?2, ?3)",
            params![
                r.owner_id,
                integer("changeSeq", r.change_seq)?,
                r.vectors_model,
            ],
        )?;
    }
    for r in t.import_state.into_iter().flatten() {
        tx.execute(
            "INSERT OR REPLACE INTO import_state (store, last_key, done) VALUES (?1, ?2, ?3)",
            params![r.store, r.last_key, r.done],
        )?;
    }
    // The files after the rows.
    for r in t.blob_parts.into_iter().flatten() {
        core.files
            .write_part(&r.owner_id, &r.sha256, r.idx, &r.data)?;
    }
    // The version in the header follows the one in `meta` (none loaded: none stamped).
    let version = schema::meta_version(&tx).ok().flatten().unwrap_or(0);
    tx.execute_batch(&format!("PRAGMA user_version = {version}"))?;
    tx.commit()?;
    Ok(())
}

#[async_trait]
impl ConformanceBackend for SqliteStorage {
    fn clock(&self) -> &Clock {
        &self.clock
    }

    async fn dump(
        &self,
        tables: Option<Vec<Table>>,
        owners: Option<Vec<String>>,
    ) -> StorageResult<Dump> {
        self.run(move |core| {
            let mut db = core.second_connection()?;
            // One snapshot: the rows and the files of the bytes agree.
            let tx = db.transaction()?;
            dump(&tx, core, tables, owners)
        })
        .await
    }

    async fn load(&self, tables: Dump) -> StorageResult<()> {
        self.run(move |core| {
            let mut db = core.second_connection()?;
            load(&mut db, core, tables)
        })
        .await
    }

    async fn crash_after(&self, rows: u64) -> StorageResult<()> {
        self.crash.arm(rows);
        Ok(())
    }

    async fn reopen(&self) -> StorageResult<()> {
        self.run(Core::reopen).await
    }
}
