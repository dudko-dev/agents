//! What the contract's runner asks of a backend beside the ports: a dump of the model's rows, a
//! load of them, an armed crash and a reopening. All of it goes over every owner, so all of it
//! runs on the maintenance connection.

use super::super::conformance::{ConformanceBackend, CrashPoint};
use super::super::rows::{
    BlobPartRow, BlobRefRow, BlobRow, ChatRow, Dump, FileRow, ImportStateRow, KvRow, MessageRow,
    MetaRow, OwnerStateRow, RecordRow, RefKind, RunJournalRow, RunRow, SearchChunkRow,
    SearchDocRow, SessionMessageRow, Table, VectorRow,
};
use super::super::{Clock, ErrorCode, Millis, StorageError, StorageResult, VectorItem};
use super::conn::{Begin, Mode, Tx, column};
use super::text::{corrupt, enc, json_text, json_value};
use super::{PostgresStorage, bigint, millis, number, optional_text, schema, search, text};
use async_trait::async_trait;
use std::collections::{BTreeMap, HashMap};
use tokio_postgres::Row;
use tokio_postgres::types::{ToSql, Type};

type Owners = Option<Vec<String>>;

fn when(row: &Row, index: usize) -> StorageResult<Option<Millis>> {
    Ok(column::<Option<i64>>(row, index)?.map(Millis::clamped))
}

fn json(row: &Row, index: usize) -> StorageResult<serde_json::Value> {
    json_value(&column::<String>(row, index)?)
}

/// A value of one of the contract's enumerations, from the text it is stored as.
fn named<T: serde::de::DeserializeOwned>(row: &Row, index: usize) -> StorageResult<T> {
    serde_json::from_value(column::<String>(row, index)?.into())
        .map_err(|_| corrupt("an unknown word"))
}

/// The rows of one table of the owners asked for, in the order of its key.
async fn rows_of<T>(
    tx: &mut Tx,
    owners: &Owners,
    table: &str,
    columns: &str,
    order: &str,
    row: impl Fn(&Row) -> StorageResult<T>,
) -> StorageResult<Vec<T>> {
    let sql = format!(
        "SELECT {columns} FROM {table} WHERE ($1::text[] IS NULL OR owner_id = ANY($1)) \
         ORDER BY owner_id, {order}"
    );
    tx.query("dump a table", &sql, &[(owners, Type::TEXT_ARRAY)])
        .await?
        .iter()
        .map(row)
        .collect()
}

async fn records(tx: &mut Tx, owners: &Owners, table: &str) -> StorageResult<Vec<RecordRow>> {
    rows_of(
        tx,
        owners,
        table,
        "owner_id, id, json::text, legacy_key, change_seq, updated_at, deleted_at",
        "id",
        |r| {
            Ok(RecordRow {
                owner_id: column(r, 0)?,
                id: column(r, 1)?,
                json: json(r, 2)?,
                legacy_key: optional_text(r, 3)?,
                change_seq: number(r, 4)?,
                updated_at: millis(r, 5)?,
                deleted_at: when(r, 6)?,
            })
        },
    )
    .await
}

impl PostgresStorage {
    /// A transaction over all owners that does not look at the schema's version: the hooks see
    /// and replace a store this code would refuse.
    async fn bare(&self) -> StorageResult<Tx> {
        let begin = Begin {
            mode: Mode::Maintenance,
            schema: &self.schema,
            rows: CrashPoint::default().operation(),
            clock: &self.clock,
            lock_timeout: None,
            knows: None,
        };
        Ok(Tx::begin(&self.maintenance()?.pool, begin).await?)
    }

    async fn dump_in(
        &self,
        tx: &mut Tx,
        tables: Option<Vec<Table>>,
        owners: &Owners,
    ) -> StorageResult<Dump> {
        let want = |t: Table| tables.as_ref().is_none_or(|asked| asked.contains(&t));
        let mut dump = Dump::default();
        if want(Table::Chats) {
            dump.chats = Some(
                rows_of(
                    tx,
                    owners,
                    "chats",
                    "owner_id, id, title, created_at, content_at, usage::text, source, \
                     legacy_key, change_seq, updated_at, deleted_at",
                    "id",
                    |r| {
                        Ok(ChatRow {
                            owner_id: column(r, 0)?,
                            id: column(r, 1)?,
                            title: text(r, 2)?,
                            created_at: millis(r, 3)?,
                            content_at: millis(r, 4)?,
                            usage: json(r, 5)?,
                            source: optional_text(r, 6)?,
                            legacy_key: optional_text(r, 7)?,
                            change_seq: number(r, 8)?,
                            updated_at: millis(r, 9)?,
                            deleted_at: when(r, 10)?,
                        })
                    },
                )
                .await?,
            );
        }
        if want(Table::Messages) {
            dump.messages = Some(
                rows_of(
                    tx,
                    owners,
                    "messages",
                    "owner_id, chat_id, msg_id, ord, json::text, legacy_key, change_seq, \
                     updated_at, deleted_at",
                    "chat_id, msg_id",
                    |r| {
                        Ok(MessageRow {
                            owner_id: column(r, 0)?,
                            chat_id: column(r, 1)?,
                            msg_id: column(r, 2)?,
                            ord: column(r, 3)?,
                            json: json(r, 4)?,
                            legacy_key: optional_text(r, 5)?,
                            change_seq: number(r, 6)?,
                            updated_at: millis(r, 7)?,
                            deleted_at: when(r, 8)?,
                        })
                    },
                )
                .await?,
            );
        }
        if want(Table::SessionMessages) {
            dump.session_messages = Some(
                rows_of(
                    tx,
                    owners,
                    "session_messages",
                    "owner_id, session_id, seq, json::text",
                    "session_id, seq",
                    |r| {
                        Ok(SessionMessageRow {
                            owner_id: column(r, 0)?,
                            session_id: column(r, 1)?,
                            seq: number(r, 2)?,
                            json: json(r, 3)?,
                        })
                    },
                )
                .await?,
            );
        }
        if want(Table::Runs) {
            dump.runs = Some(
                rows_of(
                    tx,
                    owners,
                    "runs",
                    "owner_id, run_id, session_id, status, resumable, snapshot::text, \
                     legacy_key, change_seq, updated_at, deleted_at",
                    "run_id",
                    |r| {
                        Ok(RunRow {
                            owner_id: column(r, 0)?,
                            run_id: column(r, 1)?,
                            session_id: column(r, 2)?,
                            status: text(r, 3)?,
                            resumable: column(r, 4)?,
                            snapshot: json(r, 5)?,
                            legacy_key: optional_text(r, 6)?,
                            change_seq: number(r, 7)?,
                            updated_at: millis(r, 8)?,
                            deleted_at: when(r, 9)?,
                        })
                    },
                )
                .await?,
            );
        }
        if want(Table::RunJournal) {
            dump.run_journal = Some(
                rows_of(
                    tx,
                    owners,
                    "run_journal",
                    "owner_id, run_id, entry_id, n, json::text",
                    "run_id, entry_id",
                    |r| {
                        Ok(RunJournalRow {
                            owner_id: column(r, 0)?,
                            run_id: column(r, 1)?,
                            entry_id: column(r, 2)?,
                            n: number(r, 3)?,
                            json: json(r, 4)?,
                        })
                    },
                )
                .await?,
            );
        }
        if want(Table::Files) {
            dump.files = Some(
                rows_of(
                    tx,
                    owners,
                    "files",
                    "owner_id, ns, path, size, mime, encoding, sha256, inline, legacy_key, \
                     change_seq, updated_at, deleted_at",
                    "ns, path",
                    |r| {
                        Ok(FileRow {
                            owner_id: column(r, 0)?,
                            ns: column(r, 1)?,
                            path: column(r, 2)?,
                            size: number(r, 3)?,
                            mime: optional_text(r, 4)?,
                            encoding: named(r, 5)?,
                            sha256: column(r, 6)?,
                            inline: column(r, 7)?,
                            legacy_key: optional_text(r, 8)?,
                            change_seq: number(r, 9)?,
                            updated_at: millis(r, 10)?,
                            deleted_at: when(r, 11)?,
                        })
                    },
                )
                .await?,
            );
        }
        if want(Table::Blobs) {
            dump.blobs = Some(
                rows_of(
                    tx,
                    owners,
                    "blobs",
                    "owner_id, sha256, size, complete, created_at, last_touched",
                    "sha256",
                    |r| {
                        Ok(BlobRow {
                            owner_id: column(r, 0)?,
                            sha256: column(r, 1)?,
                            size: number(r, 2)?,
                            complete: column(r, 3)?,
                            created_at: millis(r, 4)?,
                            last_touched: millis(r, 5)?,
                        })
                    },
                )
                .await?,
            );
        }
        if want(Table::BlobParts) {
            let rows = rows_of(
                tx,
                owners,
                "blob_parts",
                "owner_id, sha256, idx, size, object",
                "sha256, idx",
                |r| {
                    Ok((
                        column::<String>(r, 0)?,
                        column::<String>(r, 1)?,
                        number(r, 2)?,
                        number(r, 3)?,
                        column::<String>(r, 4)?,
                    ))
                },
            )
            .await?;
            let mut parts = Vec::new();
            for (owner_id, sha256, idx, size, object) in rows {
                let object = self.object(&owner_id, &sha256, &object);
                let data = self
                    .bytes
                    .read(&object, 0, size)
                    .await
                    .map_err(super::byte_error)?
                    .ok_or_else(|| corrupt("a part without its bytes"))?;
                parts.push(BlobPartRow {
                    owner_id,
                    sha256,
                    idx,
                    data,
                });
            }
            dump.blob_parts = Some(parts);
        }
        if want(Table::BlobRefs) {
            dump.blob_refs = Some(
                rows_of(
                    tx,
                    owners,
                    "blob_refs",
                    "owner_id, sha256, ref_kind, ref_id",
                    "sha256, ref_kind, ref_id",
                    |r| {
                        Ok(BlobRefRow {
                            owner_id: column(r, 0)?,
                            sha256: column(r, 1)?,
                            ref_kind: named::<RefKind>(r, 2)?,
                            ref_id: column(r, 3)?,
                        })
                    },
                )
                .await?,
            );
        }
        if want(Table::Skills) {
            dump.skills = Some(records(tx, owners, "skills").await?);
        }
        if want(Table::Lessons) {
            dump.lessons = Some(records(tx, owners, "lessons").await?);
        }
        if want(Table::MemoryFacts) {
            dump.memory_facts = Some(records(tx, owners, "memory_facts").await?);
        }
        if want(Table::Kv) {
            dump.kv = Some(
                rows_of(
                    tx,
                    owners,
                    "kv",
                    "owner_id, ns, key, json::text, legacy_key, change_seq, updated_at, \
                     deleted_at",
                    "ns, key",
                    |r| {
                        Ok(KvRow {
                            owner_id: column(r, 0)?,
                            ns: column(r, 1)?,
                            key: column(r, 2)?,
                            json: json(r, 3)?,
                            legacy_key: optional_text(r, 4)?,
                            change_seq: number(r, 5)?,
                            updated_at: millis(r, 6)?,
                            deleted_at: when(r, 7)?,
                        })
                    },
                )
                .await?,
            );
        }
        if want(Table::SearchDocs) {
            dump.search_docs = Some(
                rows_of(
                    tx,
                    owners,
                    "search_docs",
                    "owner_id, key, kind, stamp",
                    "key",
                    |r| {
                        Ok(SearchDocRow {
                            owner_id: column(r, 0)?,
                            key: column(r, 1)?,
                            kind: named(r, 2)?,
                            stamp: text(r, 3)?,
                        })
                    },
                )
                .await?,
            );
        }
        if want(Table::SearchChunks) {
            dump.search_chunks = Some(
                rows_of(
                    tx,
                    owners,
                    "search_chunks",
                    "owner_id, doc, n, text, terms, text_hash",
                    "doc, n",
                    |r| {
                        Ok(SearchChunkRow {
                            owner_id: column(r, 0)?,
                            doc: column(r, 1)?,
                            n: number(r, 2)?,
                            text: text(r, 3)?,
                            terms: text(r, 4)?,
                            text_hash: text(r, 5)?,
                        })
                    },
                )
                .await?,
            );
        }
        if want(Table::Vectors) {
            dump.vectors = Some(self.dump_vectors(tx, owners).await?);
        }
        if want(Table::Meta) {
            // The store's own id is not a row of the model: it stays through a load.
            let rows = tx
                .query(
                    "dump meta",
                    "SELECT key, value FROM meta WHERE key <> $1 ORDER BY key",
                    &[(&schema::STORE_ID, Type::TEXT)],
                )
                .await?;
            dump.meta = Some(
                rows.iter()
                    .map(|r| {
                        Ok(MetaRow {
                            key: text(r, 0)?,
                            value: text(r, 1)?,
                        })
                    })
                    .collect::<StorageResult<_>>()?,
            );
        }
        if want(Table::OwnerState) {
            dump.owner_state = Some(
                rows_of(
                    tx,
                    owners,
                    "owner_state",
                    "owner_id, change_seq, vectors_model",
                    "change_seq",
                    |r| {
                        Ok(OwnerStateRow {
                            owner_id: column(r, 0)?,
                            change_seq: number(r, 1)?,
                            vectors_model: optional_text(r, 2)?,
                        })
                    },
                )
                .await?,
            );
        }
        if want(Table::ImportState) {
            let rows = tx
                .query(
                    "dump the import state",
                    "SELECT store, last_key, done FROM import_state ORDER BY store",
                    &[],
                )
                .await?;
            dump.import_state = Some(
                rows.iter()
                    .map(|r| {
                        Ok(ImportStateRow {
                            store: text(r, 0)?,
                            last_key: optional_text(r, 1)?,
                            done: column(r, 2)?,
                        })
                    })
                    .collect::<StorageResult<_>>()?,
            );
        }
        Ok(dump)
    }

    async fn dump_vectors(&self, tx: &mut Tx, owners: &Owners) -> StorageResult<Vec<VectorRow>> {
        let rows = rows_of(
            tx,
            owners,
            "vectors",
            "owner_id, model, text_hash, dim, vec",
            "model, text_hash",
            |r| {
                Ok((
                    column::<String>(r, 0)?,
                    column::<String>(r, 1)?,
                    column::<String>(r, 2)?,
                    number(r, 3)?,
                    column::<Option<Vec<u8>>>(r, 4)?,
                ))
            },
        )
        .await?;
        let mut vectors = Vec::new();
        for (owner_id, model, hash, dim, bytes) in rows {
            let plain = super::text::dec(model.clone())?;
            let dim = u32::try_from(dim).map_err(|_| corrupt("a dimension"))?;
            let vec = match bytes {
                Some(bytes) => bytes,
                None => {
                    let sql = format!(
                        "SELECT embedding::float4[] FROM {} WHERE owner_id = $1 \
                         AND model_k = name_key($2) AND text_hash_k = name_key($3)",
                        schema::quoted(&schema::space_table(&plain, dim))
                    );
                    let row = tx
                        .one(
                            "read a vector table",
                            &sql,
                            &[
                                (&owner_id, Type::TEXT),
                                (&model, Type::TEXT),
                                (&hash, Type::TEXT),
                            ],
                        )
                        .await?;
                    column::<Vec<f32>>(&row, 0)?
                        .iter()
                        .flat_map(|n| n.to_le_bytes())
                        .collect()
                }
            };
            vectors.push(VectorRow {
                owner_id,
                model: plain,
                text_hash: super::text::dec(hash)?,
                dim,
                vec,
            });
        }
        Ok(vectors)
    }

    /// Insert every row of the dump into empty tables. `objects` names the bytes of each part,
    /// `spaces` the vector tables of each model.
    async fn load_in(
        &self,
        tx: &mut Tx,
        t: &Dump,
        objects: &[String],
        spaces: &HashMap<String, HashMap<u32, String>>,
    ) -> StorageResult<()> {
        let mut tables: Vec<String> = schema::OWNER_TABLES.iter().map(|t| t.to_string()).collect();
        tables.push("import_state".into());
        let sql = format!("TRUNCATE {} CASCADE", tables.join(", "));
        tx.batch("empty the tables", &sql).await?;
        tx.exec(
            "empty the meta table",
            "DELETE FROM meta WHERE key <> $1",
            &[(&schema::STORE_ID, Type::TEXT)],
        )
        .await?;
        for r in t.chats.iter().flatten() {
            let usage = json_text(&r.usage)?;
            insert(
                tx,
                "INSERT INTO chats (owner_id, id, title, created_at, content_at, usage, source, \
                 legacy_key, change_seq, updated_at, deleted_at) \
                 VALUES ($1, $2, $3, $4, $5, $6::text::json, $7, $8, $9, $10, $11)",
                &[
                    (&r.owner_id, Type::TEXT),
                    (&r.id, Type::TEXT),
                    (&enc(&r.title).as_ref(), Type::TEXT),
                    (&r.created_at.get(), Type::INT8),
                    (&r.content_at.get(), Type::INT8),
                    (&usage, Type::TEXT),
                    (&r.source.as_deref().map(enc).as_deref(), Type::TEXT),
                    (&r.legacy_key.as_deref().map(enc).as_deref(), Type::TEXT),
                    (&bigint(r.change_seq), Type::INT8),
                    (&r.updated_at.get(), Type::INT8),
                    (&r.deleted_at.map(Millis::get), Type::INT8),
                ],
            )
            .await?;
        }
        for r in t.messages.iter().flatten() {
            let json = json_text(&r.json)?;
            insert(
                tx,
                "INSERT INTO messages (owner_id, chat_id, msg_id, ord, json, legacy_key, \
                 change_seq, updated_at, deleted_at) \
                 VALUES ($1, $2, $3, $4, $5::text::json, $6, $7, $8, $9)",
                &[
                    (&r.owner_id, Type::TEXT),
                    (&r.chat_id, Type::TEXT),
                    (&r.msg_id, Type::TEXT),
                    (&r.ord, Type::FLOAT8),
                    (&json, Type::TEXT),
                    (&r.legacy_key.as_deref().map(enc).as_deref(), Type::TEXT),
                    (&bigint(r.change_seq), Type::INT8),
                    (&r.updated_at.get(), Type::INT8),
                    (&r.deleted_at.map(Millis::get), Type::INT8),
                ],
            )
            .await?;
        }
        for r in t.session_messages.iter().flatten() {
            let json = json_text(&r.json)?;
            insert(
                tx,
                "INSERT INTO session_messages (owner_id, session_id, seq, json) \
                 VALUES ($1, $2, $3, $4::text::json)",
                &[
                    (&r.owner_id, Type::TEXT),
                    (&r.session_id, Type::TEXT),
                    (&bigint(r.seq), Type::INT8),
                    (&json, Type::TEXT),
                ],
            )
            .await?;
        }
        for r in t.runs.iter().flatten() {
            let snapshot = json_text(&r.snapshot)?;
            insert(
                tx,
                "INSERT INTO runs (owner_id, run_id, session_id, status, resumable, snapshot, \
                 legacy_key, change_seq, updated_at, deleted_at) \
                 VALUES ($1, $2, $3, $4, $5, $6::text::json, $7, $8, $9, $10)",
                &[
                    (&r.owner_id, Type::TEXT),
                    (&r.run_id, Type::TEXT),
                    (&r.session_id, Type::TEXT),
                    (&enc(&r.status).as_ref(), Type::TEXT),
                    (&r.resumable, Type::BOOL),
                    (&snapshot, Type::TEXT),
                    (&r.legacy_key.as_deref().map(enc).as_deref(), Type::TEXT),
                    (&bigint(r.change_seq), Type::INT8),
                    (&r.updated_at.get(), Type::INT8),
                    (&r.deleted_at.map(Millis::get), Type::INT8),
                ],
            )
            .await?;
        }
        for r in t.run_journal.iter().flatten() {
            let json = json_text(&r.json)?;
            insert(
                tx,
                "INSERT INTO run_journal (owner_id, run_id, entry_id, n, json) \
                 VALUES ($1, $2, $3, $4, $5::text::json)",
                &[
                    (&r.owner_id, Type::TEXT),
                    (&r.run_id, Type::TEXT),
                    (&r.entry_id, Type::TEXT),
                    (&bigint(r.n), Type::INT8),
                    (&json, Type::TEXT),
                ],
            )
            .await?;
        }
        for r in t.files.iter().flatten() {
            let encoding = serde_json::to_value(r.encoding)
                .ok()
                .and_then(|v| v.as_str().map(str::to_string));
            insert(
                tx,
                "INSERT INTO files (owner_id, ns, path, size, mime, encoding, sha256, inline, \
                 legacy_key, change_seq, updated_at, deleted_at) \
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)",
                &[
                    (&r.owner_id, Type::TEXT),
                    (&r.ns, Type::TEXT),
                    (&r.path, Type::TEXT),
                    (&bigint(r.size), Type::INT8),
                    (&r.mime.as_deref().map(enc).as_deref(), Type::TEXT),
                    (&encoding, Type::TEXT),
                    (&r.sha256, Type::TEXT),
                    (&r.inline, Type::BYTEA),
                    (&r.legacy_key.as_deref().map(enc).as_deref(), Type::TEXT),
                    (&bigint(r.change_seq), Type::INT8),
                    (&r.updated_at.get(), Type::INT8),
                    (&r.deleted_at.map(Millis::get), Type::INT8),
                ],
            )
            .await?;
        }
        for r in t.blobs.iter().flatten() {
            insert(
                tx,
                "INSERT INTO blobs (owner_id, sha256, size, complete, created_at, last_touched) \
                 VALUES ($1, $2, $3, $4, $5, $6)",
                &[
                    (&r.owner_id, Type::TEXT),
                    (&r.sha256, Type::TEXT),
                    (&bigint(r.size), Type::INT8),
                    (&r.complete, Type::BOOL),
                    (&r.created_at.get(), Type::INT8),
                    (&r.last_touched.get(), Type::INT8),
                ],
            )
            .await?;
        }
        for (r, object) in t.blob_parts.iter().flatten().zip(objects) {
            insert(
                tx,
                "INSERT INTO blob_parts (owner_id, sha256, idx, size, object) \
                 VALUES ($1, $2, $3, $4, $5)",
                &[
                    (&r.owner_id, Type::TEXT),
                    (&r.sha256, Type::TEXT),
                    (&bigint(r.idx), Type::INT8),
                    (&bigint(r.data.len() as u64), Type::INT8),
                    (object, Type::TEXT),
                ],
            )
            .await?;
        }
        for r in t.blob_refs.iter().flatten() {
            let kind = match r.ref_kind {
                RefKind::File => "file",
                RefKind::Message => "message",
            };
            insert(
                tx,
                "INSERT INTO blob_refs (owner_id, sha256, ref_kind, ref_id) \
                 VALUES ($1, $2, $3, $4)",
                &[
                    (&r.owner_id, Type::TEXT),
                    (&r.sha256, Type::TEXT),
                    (&kind, Type::TEXT),
                    (&r.ref_id, Type::TEXT),
                ],
            )
            .await?;
        }
        for (table, rows) in [
            ("skills", &t.skills),
            ("lessons", &t.lessons),
            ("memory_facts", &t.memory_facts),
        ] {
            let sql = format!(
                "INSERT INTO {table} (owner_id, id, json, legacy_key, change_seq, updated_at, \
                 deleted_at) VALUES ($1, $2, $3::text::json, $4, $5, $6, $7)"
            );
            for r in rows.iter().flatten() {
                let json = json_text(&r.json)?;
                insert(
                    tx,
                    &sql,
                    &[
                        (&r.owner_id, Type::TEXT),
                        (&r.id, Type::TEXT),
                        (&json, Type::TEXT),
                        (&r.legacy_key.as_deref().map(enc).as_deref(), Type::TEXT),
                        (&bigint(r.change_seq), Type::INT8),
                        (&r.updated_at.get(), Type::INT8),
                        (&r.deleted_at.map(Millis::get), Type::INT8),
                    ],
                )
                .await?;
            }
        }
        for r in t.kv.iter().flatten() {
            let json = json_text(&r.json)?;
            insert(
                tx,
                "INSERT INTO kv (owner_id, ns, key, json, legacy_key, change_seq, updated_at, \
                 deleted_at) VALUES ($1, $2, $3, $4::text::json, $5, $6, $7, $8)",
                &[
                    (&r.owner_id, Type::TEXT),
                    (&r.ns, Type::TEXT),
                    (&r.key, Type::TEXT),
                    (&json, Type::TEXT),
                    (&r.legacy_key.as_deref().map(enc).as_deref(), Type::TEXT),
                    (&bigint(r.change_seq), Type::INT8),
                    (&r.updated_at.get(), Type::INT8),
                    (&r.deleted_at.map(Millis::get), Type::INT8),
                ],
            )
            .await?;
        }
        for r in t.search_docs.iter().flatten() {
            let kind = serde_json::to_value(r.kind)
                .ok()
                .and_then(|v| v.as_str().map(str::to_string));
            insert(
                tx,
                "INSERT INTO search_docs (owner_id, key, kind, stamp) VALUES ($1, $2, $3, $4)",
                &[
                    (&r.owner_id, Type::TEXT),
                    (&r.key, Type::TEXT),
                    (&kind, Type::TEXT),
                    (&enc(&r.stamp).as_ref(), Type::TEXT),
                ],
            )
            .await?;
        }
        for r in t.search_chunks.iter().flatten() {
            insert(
                tx,
                "INSERT INTO search_chunks (owner_id, doc, n, text, terms, text_hash) \
                 VALUES ($1, $2, $3, $4, $5, $6)",
                &[
                    (&r.owner_id, Type::TEXT),
                    (&r.doc, Type::TEXT),
                    (&bigint(r.n), Type::INT8),
                    (&enc(&r.text).as_ref(), Type::TEXT),
                    (&enc(&r.terms).as_ref(), Type::TEXT),
                    (&enc(&r.text_hash).as_ref(), Type::TEXT),
                ],
            )
            .await?;
        }
        let mut models: BTreeMap<(&str, &str), Vec<VectorItem>> = BTreeMap::new();
        for r in t.vectors.iter().flatten() {
            models
                .entry((&r.owner_id, &r.model))
                .or_default()
                .push(VectorItem {
                    text_hash: r.text_hash.clone(),
                    dim: r.dim,
                    vec: r.vec.clone(),
                });
        }
        let none = HashMap::new();
        for ((owner, model), items) in models {
            let items: Vec<&VectorItem> = items.iter().collect();
            let tables = spaces.get(model).unwrap_or(&none);
            search::insert_vectors(tx, owner, model, &items, tables, self.pgvector.as_deref())
                .await?;
        }
        for r in t.meta.iter().flatten() {
            insert(
                tx,
                "INSERT INTO meta (key, value) VALUES ($1, $2)",
                &[
                    (&enc(&r.key).as_ref(), Type::TEXT),
                    (&enc(&r.value).as_ref(), Type::TEXT),
                ],
            )
            .await?;
        }
        for r in t.owner_state.iter().flatten() {
            // A load of vectors may name the model before this row does.
            insert(
                tx,
                "INSERT INTO owner_state (owner_id, change_seq, vectors_model) \
                 VALUES ($1, $2, $3)",
                &[
                    (&r.owner_id, Type::TEXT),
                    (&bigint(r.change_seq), Type::INT8),
                    (&r.vectors_model.as_deref().map(enc).as_deref(), Type::TEXT),
                ],
            )
            .await?;
        }
        for r in t.import_state.iter().flatten() {
            insert(
                tx,
                "INSERT INTO import_state (store, last_key, done) VALUES ($1, $2, $3)",
                &[
                    (&enc(&r.store).as_ref(), Type::TEXT),
                    (&r.last_key.as_deref().map(enc).as_deref(), Type::TEXT),
                    (&r.done, Type::BOOL),
                ],
            )
            .await?;
        }
        Ok(())
    }
}

async fn insert(
    tx: &mut Tx,
    sql: &str,
    params: &[(&(dyn ToSql + Sync), Type)],
) -> StorageResult<()> {
    tx.exec("load a row", sql, params).await.map(drop)
}

#[async_trait]
impl ConformanceBackend for PostgresStorage {
    fn clock(&self) -> &Clock {
        &self.clock
    }

    async fn dump(
        &self,
        tables: Option<Vec<Table>>,
        owners: Option<Vec<String>>,
    ) -> StorageResult<Dump> {
        let mut tx = self.bare().await?;
        let result = self.dump_in(&mut tx, tables, &owners).await;
        tx.rollback().await;
        result
    }

    async fn load(&self, t: Dump) -> StorageResult<()> {
        // The bytes and the vector tables first: both are outside the transaction.
        let mut objects = Vec::new();
        for part in t.blob_parts.iter().flatten() {
            objects.push(
                self.write_object(&part.owner_id, &part.sha256, &part.data)
                    .await?,
            );
        }
        let mut spaces: HashMap<String, HashMap<u32, String>> = HashMap::new();
        if self.pgvector.is_some() {
            for row in t.vectors.iter().flatten() {
                let item = VectorItem {
                    text_hash: row.text_hash.clone(),
                    dim: row.dim,
                    vec: row.vec.clone(),
                };
                let tables = spaces.entry(row.model.clone()).or_default();
                if !search::eligible(&item) || tables.contains_key(&row.dim) {
                    continue;
                }
                let table = schema::space_table(&row.model, row.dim);
                let made = schema::make_space(
                    &self.maintenance()?.pool,
                    &self.schema,
                    &table,
                    row.dim,
                    self.max_vector_tables,
                )
                .await?;
                if made {
                    tables.insert(row.dim, schema::quoted(&table));
                }
            }
        }
        let mut tx = self.bare().await?;
        match self.load_in(&mut tx, &t, &objects, &spaces).await {
            Ok(()) => tx.commit().await,
            Err(e) => {
                tx.rollback().await;
                Err(e)
            }
        }
    }

    async fn crash_after(&self, rows: u64) -> StorageResult<()> {
        self.crash.arm(rows);
        Ok(())
    }

    async fn reopen(&self) -> StorageResult<()> {
        self.crash.disarm();
        self.pool.forget_idle();
        let opened = self.maintenance()?.migrate(&self.app_role).await;
        match opened {
            Ok(()) => {
                self.set_refused(None);
                Ok(())
            }
            Err(e) if e.code == ErrorCode::SchemaTooNew => {
                self.set_refused(Some(e.message.clone()));
                Err(StorageError::new(ErrorCode::SchemaTooNew, e.message))
            }
            Err(e) => Err(e),
        }
    }
}
