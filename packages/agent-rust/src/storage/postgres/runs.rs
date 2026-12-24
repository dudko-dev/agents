//! A session's context, runs and their call journals.

use super::super::{
    Id, JournalAppended, JournalItem, Keyset, NoticeKind, NoticeOp, Owner, Page, PageRequest, Run,
    RunBrief, RunPort, RunSave, SessionItem, SessionPort, Stamp, StorageResult,
};
use super::conn::{Mode, Tx, column};
use super::text::{enc, json_text, json_value};
use super::{PostgresStorage, bigint, millis, number, optional_text, stamp, text, transact};
use crate::storage::checks;
use async_trait::async_trait;
use serde_json::Value;
use tokio_postgres::types::Type;

/// Remove a session's items: derived rows, no tombstones. Answers how many.
async fn clear(tx: &mut Tx, owner: &str, session_id: &str) -> StorageResult<u64> {
    let n = tx
        .exec(
            "delete a session",
            "DELETE FROM session_messages WHERE owner_id = $1 AND session_id_k = name_key($2)",
            &[(&owner, Type::TEXT), (&session_id, Type::TEXT)],
        )
        .await?;
    tx.wrote(n)?;
    Ok(n)
}

/// Write items after `last`, without gaps. Answers the last `seq`.
async fn put_items(
    tx: &mut Tx,
    owner: &str,
    session_id: &str,
    last: u64,
    items: &[Value],
) -> StorageResult<u64> {
    if items.is_empty() {
        return Ok(last);
    }
    let json = items
        .iter()
        .map(json_text)
        .collect::<StorageResult<Vec<_>>>()?;
    let n = tx
        .exec(
            "write a session",
            "INSERT INTO session_messages (owner_id, session_id, seq, json) \
             SELECT $1, $2, $3 + t.i, t.json::json \
             FROM unnest($4::text[]) WITH ORDINALITY AS t(json, i)",
            &[
                (&owner, Type::TEXT),
                (&session_id, Type::TEXT),
                (&bigint(last), Type::INT8),
                (&json, Type::TEXT_ARRAY),
            ],
        )
        .await?;
    tx.wrote(n)?;
    Ok(last + n)
}

async fn append(tx: &mut Tx, owner: &str, session_id: &str, items: &[Value]) -> StorageResult<u64> {
    let row = tx
        .one(
            "read a session's end",
            "SELECT COALESCE(MAX(seq), 0) FROM session_messages \
             WHERE owner_id = $1 AND session_id_k = name_key($2)",
            &[(&owner, Type::TEXT), (&session_id, Type::TEXT)],
        )
        .await?;
    let count = put_items(tx, owner, session_id, number(&row, 0)?, items).await?;
    tx.notice(NoticeKind::Session, NoticeOp::Put, session_id);
    Ok(count)
}

async fn read(
    tx: &mut Tx,
    keyset: &Keyset,
    owner: &str,
    session_id: &str,
    from_seq: Option<u64>,
    page: &PageRequest,
) -> StorageResult<Page<SessionItem>> {
    let after = keyset.after::<u64>(page)?.unwrap_or(0);
    let rows = tx
        .query(
            "read a session",
            "SELECT seq, json::text FROM session_messages WHERE owner_id = $1 \
             AND session_id_k = name_key($2) AND seq >= $3 AND seq > $4 ORDER BY seq LIMIT $5",
            &[
                (&owner, Type::TEXT),
                (&session_id, Type::TEXT),
                (&bigint(from_seq.unwrap_or(1)), Type::INT8),
                (&bigint(after), Type::INT8),
                (&i64::from(page.limit.get() + 1), Type::INT8),
            ],
        )
        .await?;
    let items = rows
        .iter()
        .map(|row| {
            Ok(SessionItem {
                seq: number(row, 0)?,
                json: json_value(&column::<String>(row, 1)?)?,
            })
        })
        .collect::<StorageResult<Vec<_>>>()?;
    Ok(keyset.page(items, page.limit, |item| item.seq))
}

#[async_trait]
impl SessionPort for PostgresStorage {
    async fn append_session(
        &self,
        owner: &Owner,
        session_id: &Id,
        items: Vec<Value>,
    ) -> StorageResult<u64> {
        checks::appended(&items)?;
        items.iter().try_for_each(checks::json)?;
        let owner = owner.as_str();
        transact!(self, Mode::Write(owner), |tx| append(
            &mut tx,
            owner,
            session_id.as_str(),
            &items
        )
        .await)
    }

    async fn read_session(
        &self,
        owner: &Owner,
        session_id: &Id,
        from_seq: Option<u64>,
        page: PageRequest,
    ) -> StorageResult<Page<SessionItem>> {
        checks::from_one("fromSeq", from_seq)?;
        let keyset = Keyset::new("session.read", Some(owner), &(session_id, from_seq));
        let owner = owner.as_str();
        transact!(self, Mode::Read(owner), |tx| read(
            &mut tx,
            &keyset,
            owner,
            session_id.as_str(),
            from_seq,
            &page
        )
        .await)
    }

    async fn replace_session(
        &self,
        owner: &Owner,
        session_id: &Id,
        items: Vec<Value>,
    ) -> StorageResult<u64> {
        let owner = owner.as_str();
        let session_id = session_id.as_str();
        items.iter().try_for_each(checks::json)?;
        transact!(self, Mode::Write(owner), |tx| async {
            clear(&mut tx, owner, session_id).await?;
            let count = put_items(&mut tx, owner, session_id, 0, &items).await?;
            tx.notice(NoticeKind::Session, NoticeOp::Put, session_id);
            Ok(count)
        }
        .await)
    }

    async fn delete_session(&self, owner: &Owner, session_id: &Id) -> StorageResult<u64> {
        let owner = owner.as_str();
        let session_id = session_id.as_str();
        transact!(self, Mode::Write(owner), |tx| async {
            let n = clear(&mut tx, owner, session_id).await?;
            tx.notice(NoticeKind::Session, NoticeOp::Delete, session_id);
            Ok(n)
        }
        .await)
    }
}

async fn save(tx: &mut Tx, owner: &str, run: &RunSave) -> StorageResult<Stamp> {
    let id = run.run.id().as_str();
    let snapshot = json_text(&run.snapshot)?;
    let stamp = stamp(tx, owner).await?;
    let n = tx
        .exec(
            "save a run",
            "INSERT INTO runs AS r (owner_id, run_id, session_id, status, resumable, snapshot, \
             legacy_key, change_seq, updated_at) \
             VALUES ($1, $2, $3, $4, $5, $6::text::json, $7, $8, $9) \
             ON CONFLICT (owner_id, run_id_k) DO UPDATE SET session_id = EXCLUDED.session_id, \
             status = EXCLUDED.status, resumable = EXCLUDED.resumable, \
             snapshot = EXCLUDED.snapshot, \
             legacy_key = COALESCE(EXCLUDED.legacy_key, r.legacy_key), \
             change_seq = EXCLUDED.change_seq, updated_at = EXCLUDED.updated_at, \
             deleted_at = NULL",
            &[
                (&owner, Type::TEXT),
                (&id, Type::TEXT),
                (&run.session_id.as_ref().map(Id::as_str), Type::TEXT),
                (&enc(&run.status).as_ref(), Type::TEXT),
                (&run.resumable, Type::BOOL),
                (&snapshot, Type::TEXT),
                (&run.run.legacy().map(enc).as_deref(), Type::TEXT),
                (&bigint(stamp.change_seq), Type::INT8),
                (&stamp.updated_at.get(), Type::INT8),
            ],
        )
        .await?;
    tx.wrote(n)?;
    tx.notice(NoticeKind::Runs, NoticeOp::Put, id);
    Ok(stamp)
}

async fn get(tx: &mut Tx, owner: &str, run_id: &str) -> StorageResult<Option<Run>> {
    let row = tx
        .opt(
            "read a run",
            "SELECT run_id, session_id, status, resumable, snapshot::text, legacy_key, \
             change_seq, updated_at FROM runs \
             WHERE owner_id = $1 AND run_id_k = name_key($2) AND deleted_at IS NULL",
            &[(&owner, Type::TEXT), (&run_id, Type::TEXT)],
        )
        .await?;
    row.map(|row| {
        Ok(Run {
            run_id: column(&row, 0)?,
            session_id: column(&row, 1)?,
            status: text(&row, 2)?,
            resumable: column(&row, 3)?,
            snapshot: json_value(&column::<String>(&row, 4)?)?,
            legacy_key: optional_text(&row, 5)?,
            change_seq: number(&row, 6)?,
            updated_at: millis(&row, 7)?,
        })
    })
    .transpose()
}

async fn list_interrupted(
    tx: &mut Tx,
    keyset: &Keyset,
    owner: &str,
    session_id: Option<&str>,
    page: &PageRequest,
) -> StorageResult<Page<RunBrief>> {
    let (updated, run_id) = keyset
        .after::<(i64, String)>(page)?
        .unwrap_or((i64::MAX, String::new()));
    let rows = tx
        .query(
            "list runs",
            "SELECT run_id, session_id, status, updated_at, change_seq FROM runs \
             WHERE owner_id = $1 AND deleted_at IS NULL AND resumable \
             AND ($2::text IS NULL OR session_id = $2) \
             AND (updated_at < $3 OR (updated_at = $3 AND run_id > $4)) \
             ORDER BY updated_at DESC, run_id LIMIT $5",
            &[
                (&owner, Type::TEXT),
                (&session_id, Type::TEXT),
                (&updated, Type::INT8),
                (&run_id, Type::TEXT),
                (&i64::from(page.limit.get() + 1), Type::INT8),
            ],
        )
        .await?;
    let items = rows
        .iter()
        .map(|row| {
            Ok(RunBrief {
                run_id: column(row, 0)?,
                session_id: column(row, 1)?,
                status: text(row, 2)?,
                updated_at: millis(row, 3)?,
                change_seq: number(row, 4)?,
            })
        })
        .collect::<StorageResult<Vec<_>>>()?;
    Ok(keyset.page(items, page.limit, |run| {
        (run.updated_at.get(), run.run_id.clone())
    }))
}

async fn delete(tx: &mut Tx, owner: &str, run_id: &str) -> StorageResult<bool> {
    let journal = tx
        .exec(
            "delete a journal",
            "DELETE FROM run_journal WHERE owner_id = $1 AND run_id_k = name_key($2)",
            &[(&owner, Type::TEXT), (&run_id, Type::TEXT)],
        )
        .await?;
    tx.wrote(journal)?;
    let live = tx
        .opt(
            "look for a run",
            "SELECT 1 FROM runs WHERE owner_id = $1 AND run_id_k = name_key($2) \
             AND deleted_at IS NULL",
            &[(&owner, Type::TEXT), (&run_id, Type::TEXT)],
        )
        .await?;
    if live.is_none() {
        if journal > 0 {
            tx.notice(NoticeKind::Runs, NoticeOp::Delete, run_id);
        }
        return Ok(false);
    }
    let stamp = stamp(tx, owner).await?;
    let n = tx
        .exec(
            "delete a run",
            "UPDATE runs SET session_id = NULL, status = '', resumable = false, \
             snapshot = 'null', change_seq = $3, updated_at = $4, deleted_at = $4 \
             WHERE owner_id = $1 AND run_id_k = name_key($2)",
            &[
                (&owner, Type::TEXT),
                (&run_id, Type::TEXT),
                (&bigint(stamp.change_seq), Type::INT8),
                (&stamp.updated_at.get(), Type::INT8),
            ],
        )
        .await?;
    tx.wrote(n)?;
    tx.notice(NoticeKind::Runs, NoticeOp::Delete, run_id);
    Ok(true)
}

async fn journal_append(
    tx: &mut Tx,
    owner: &str,
    run_id: &str,
    entry_id: &str,
    json: &Value,
) -> StorageResult<JournalAppended> {
    let found = tx
        .opt(
            "look for a journal entry",
            "SELECT n FROM run_journal WHERE owner_id = $1 AND run_id_k = name_key($2) \
             AND entry_id_k = name_key($3)",
            &[
                (&owner, Type::TEXT),
                (&run_id, Type::TEXT),
                (&entry_id, Type::TEXT),
            ],
        )
        .await?;
    if let Some(row) = found {
        return Ok(JournalAppended {
            n: number(&row, 0)?,
            added: false,
        });
    }
    let json = json_text(json)?;
    let row = tx
        .one(
            "append to a journal",
            "INSERT INTO run_journal (owner_id, run_id, entry_id, n, json) \
             SELECT $1, $2, $3, COALESCE(MAX(n), 0) + 1, $4::text::json FROM run_journal \
             WHERE owner_id = $1 AND run_id_k = name_key($2) RETURNING n",
            &[
                (&owner, Type::TEXT),
                (&run_id, Type::TEXT),
                (&entry_id, Type::TEXT),
                (&json, Type::TEXT),
            ],
        )
        .await?;
    tx.wrote(1)?;
    Ok(JournalAppended {
        n: number(&row, 0)?,
        added: true,
    })
}

async fn journal_read(
    tx: &mut Tx,
    keyset: &Keyset,
    owner: &str,
    run_id: &str,
    from_n: Option<u64>,
    page: &PageRequest,
) -> StorageResult<Page<JournalItem>> {
    let after = keyset.after::<u64>(page)?.unwrap_or(0);
    let rows = tx
        .query(
            "read a journal",
            "SELECT n, entry_id, json::text FROM run_journal WHERE owner_id = $1 \
             AND run_id_k = name_key($2) AND n >= $3 AND n > $4 ORDER BY n LIMIT $5",
            &[
                (&owner, Type::TEXT),
                (&run_id, Type::TEXT),
                (&bigint(from_n.unwrap_or(1)), Type::INT8),
                (&bigint(after), Type::INT8),
                (&i64::from(page.limit.get() + 1), Type::INT8),
            ],
        )
        .await?;
    let items = rows
        .iter()
        .map(|row| {
            Ok(JournalItem {
                n: number(row, 0)?,
                entry_id: column(row, 1)?,
                json: json_value(&column::<String>(row, 2)?)?,
            })
        })
        .collect::<StorageResult<Vec<_>>>()?;
    Ok(keyset.page(items, page.limit, |item| item.n))
}

#[async_trait]
impl RunPort for PostgresStorage {
    async fn save_run(&self, owner: &Owner, run: RunSave) -> StorageResult<Stamp> {
        checks::json(&run.snapshot)?;
        let owner = owner.as_str();
        transact!(self, Mode::Write(owner), |tx| save(&mut tx, owner, &run)
            .await)
    }

    async fn get_run(&self, owner: &Owner, run_id: &Id) -> StorageResult<Option<Run>> {
        let owner = owner.as_str();
        transact!(self, Mode::Read(owner), |tx| get(
            &mut tx,
            owner,
            run_id.as_str()
        )
        .await)
    }

    async fn list_interrupted_runs(
        &self,
        owner: &Owner,
        session_id: Option<&Id>,
        page: PageRequest,
    ) -> StorageResult<Page<RunBrief>> {
        let keyset = Keyset::new("runs.listInterrupted", Some(owner), &session_id);
        let owner = owner.as_str();
        transact!(self, Mode::Read(owner), |tx| list_interrupted(
            &mut tx,
            &keyset,
            owner,
            session_id.map(Id::as_str),
            &page
        )
        .await)
    }

    async fn delete_run(&self, owner: &Owner, run_id: &Id) -> StorageResult<bool> {
        let owner = owner.as_str();
        transact!(self, Mode::Write(owner), |tx| delete(
            &mut tx,
            owner,
            run_id.as_str()
        )
        .await)
    }

    async fn append_journal(
        &self,
        owner: &Owner,
        run_id: &Id,
        entry_id: &Id,
        json: Value,
    ) -> StorageResult<JournalAppended> {
        checks::json(&json)?;
        let owner = owner.as_str();
        transact!(self, Mode::Write(owner), |tx| journal_append(
            &mut tx,
            owner,
            run_id.as_str(),
            entry_id.as_str(),
            &json
        )
        .await)
    }

    async fn read_journal(
        &self,
        owner: &Owner,
        run_id: &Id,
        from_n: Option<u64>,
        page: PageRequest,
    ) -> StorageResult<Page<JournalItem>> {
        checks::from_one("fromN", from_n)?;
        let keyset = Keyset::new("runs.journalRead", Some(owner), &(run_id, from_n));
        let owner = owner.as_str();
        transact!(self, Mode::Read(owner), |tx| journal_read(
            &mut tx,
            &keyset,
            owner,
            run_id.as_str(),
            from_n,
            &page
        )
        .await)
    }
}
