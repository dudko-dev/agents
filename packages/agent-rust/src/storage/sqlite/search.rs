//! The search index, the vectors, the import state and what keeps tombstones: purge and scrub.

use super::super::*;
use super::db::*;
use rusqlite::types::Value as Sql;
use rusqlite::{Connection, Row, params, params_from_iter};
use std::collections::{BTreeSet, HashSet};

// ---- search documents

fn doc_kind(kind: DocKind) -> &'static str {
    match kind {
        DocKind::File => "file",
        DocKind::Chat => "chat",
    }
}

pub(super) fn doc_kind_of(name: &str) -> DocKind {
    if name == "chat" {
        DocKind::Chat
    } else {
        DocKind::File
    }
}

/// Remove a document and its chunks; answers whether there was one.
fn drop_search_doc(tx: &mut Tx<'_>, owner: &str, key: &str) -> StorageResult<bool> {
    let chunks = one(
        tx.db,
        "SELECT COUNT(*) FROM search_chunks WHERE owner_id = ?1 AND doc = ?2",
        [owner, key],
        |r| number_at(r, 0),
    )?
    .unwrap_or(0);
    for _ in 0..chunks {
        tx.rows.row()?;
    }
    tx.db
        .prepare_cached("DELETE FROM search_chunks WHERE owner_id = ?1 AND doc = ?2")?
        .execute([owner, key])?;
    let had = one(
        tx.db,
        "SELECT 1 FROM search_docs WHERE owner_id = ?1 AND key = ?2",
        [owner, key],
        |_| Ok(()),
    )?
    .is_some();
    if had {
        tx.write_row(
            "DELETE FROM search_docs WHERE owner_id = ?1 AND key = ?2",
            [owner, key],
        )?;
    }
    Ok(had)
}

pub(super) fn put_search_doc(
    tx: &mut Tx<'_>,
    owner: &Owner,
    doc: SearchDocPut,
) -> StorageResult<u64> {
    let (owner, key) = (owner.as_str(), doc.key.as_str());
    drop_search_doc(tx, owner, key)?;
    tx.write_row(
        "INSERT INTO search_docs (owner_id, key, kind, stamp) VALUES (?1, ?2, ?3, ?4)",
        params![owner, key, doc_kind(doc.kind), doc.stamp],
    )?;
    let count = doc.chunks.len() as u64;
    for (n, chunk) in doc.chunks.into_iter().enumerate() {
        tx.write_row(
            "INSERT INTO search_chunks (owner_id, doc, n, text, terms, text_hash) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                owner,
                key,
                integer("n", n as u64)?,
                chunk.text,
                chunk.terms,
                chunk.text_hash,
            ],
        )?;
    }
    Ok(count)
}

pub(super) fn delete_search_doc(tx: &mut Tx<'_>, owner: &Owner, key: &Id) -> StorageResult<bool> {
    drop_search_doc(tx, owner.as_str(), key.as_str())
}

pub(super) fn list_search_docs(
    db: &Connection,
    owner: &Owner,
    page: PageRequest,
) -> StorageResult<Page<SearchDoc>> {
    let keyset = Keyset::new("search.docs", Some(owner), &());
    let mut query = Query::new(
        "SELECT key, kind, stamp FROM search_docs WHERE owner_id = ?",
        vec![text(owner.as_str())],
    );
    let after: Option<String> = keyset.after(&page)?;
    if let Some(key) = after {
        query.and("key > ?", [Sql::Text(key)]);
    }
    let items = query.page(db, "key", page.limit, |r| {
        let kind: String = r.get(1)?;
        Ok(SearchDoc {
            key: r.get(0)?,
            kind: doc_kind_of(&kind),
            stamp: r.get(2)?,
        })
    })?;
    Ok(keyset.page(items, page.limit, |doc| doc.key.clone()))
}

pub(super) fn list_search_chunks(
    db: &Connection,
    owner: &Owner,
    doc: Option<&Id>,
    page: PageRequest,
) -> StorageResult<Page<SearchChunk>> {
    let keyset = Keyset::new("search.chunks", Some(owner), &doc);
    let mut query = Query::new(
        "SELECT doc, n, text, terms, text_hash FROM search_chunks WHERE owner_id = ?",
        vec![text(owner.as_str())],
    );
    if let Some(doc) = doc {
        query.and("doc = ?", [text(doc.as_str())]);
    }
    let after: Option<(String, u64)> = keyset.after(&page)?;
    if let Some((doc, n)) = after {
        query.and(
            "(doc, n) > (?, ?)",
            [Sql::Text(doc), Sql::Integer(integer("the cursor", n)?)],
        );
    }
    let items = query.page(db, "doc, n", page.limit, |r| {
        Ok(SearchChunk {
            doc: r.get(0)?,
            n: number_at(r, 1)?,
            text: r.get(2)?,
            terms: r.get(3)?,
            text_hash: r.get(4)?,
        })
    })?;
    Ok(keyset.page(items, page.limit, |chunk| (chunk.doc.clone(), chunk.n)))
}

// ---- vectors

fn current_model(db: &Connection, owner: &str) -> StorageResult<Option<String>> {
    Ok(one(
        db,
        "SELECT vectors_model FROM owner_state WHERE owner_id = ?1",
        [owner],
        |r| r.get::<_, Option<String>>(0),
    )?
    .flatten())
}

/// Write the owner's model. `owner_state` is not a table of the model: the row is not counted.
fn write_model(tx: &mut Tx<'_>, owner: &str, model: Option<&str>) -> StorageResult<()> {
    tx.db
        .prepare_cached(
            "INSERT INTO owner_state (owner_id, change_seq, vectors_model) VALUES (?1, 0, ?2) \
             ON CONFLICT (owner_id) DO UPDATE SET vectors_model = excluded.vectors_model",
        )?
        .execute(params![owner, model])?;
    Ok(())
}

/// Remove the vectors of the owner that `gone` picks by their text hash; answers how many.
fn remove_vectors(tx: &mut Tx<'_>, owner: &str, gone: impl Fn(&str) -> bool) -> StorageResult<u64> {
    let keys: Vec<(String, String)> = all(
        tx.db,
        "SELECT model, text_hash FROM vectors WHERE owner_id = ?1 ORDER BY model, text_hash",
        [owner],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let mut removed = 0;
    for (model, hash) in keys.iter().filter(|(_, hash)| gone(hash)) {
        tx.write_row(
            "DELETE FROM vectors WHERE owner_id = ?1 AND model = ?2 AND text_hash = ?3",
            [owner, model, hash],
        )?;
        removed += 1;
    }
    Ok(removed)
}

pub(super) fn set_vector_model(
    tx: &mut Tx<'_>,
    owner: &Owner,
    model: &str,
) -> StorageResult<VectorModelSet> {
    let owner = owner.as_str();
    let mut cleared = 0;
    if current_model(tx.db, owner)?.as_deref() != Some(model) {
        cleared = remove_vectors(tx, owner, |_| true)?;
        write_model(tx, owner, Some(model))?;
    }
    Ok(VectorModelSet {
        model: model.into(),
        cleared,
    })
}

pub(super) fn vector_model(db: &Connection, owner: &Owner) -> StorageResult<Option<String>> {
    current_model(db, owner.as_str())
}

pub(super) fn put_vectors(
    tx: &mut Tx<'_>,
    owner: &Owner,
    model: &str,
    items: Vec<VectorItem>,
) -> StorageResult<u64> {
    let owner = owner.as_str();
    let current = current_model(tx.db, owner)?;
    if current.as_deref() != Some(model) {
        return Err(StorageError::new(
            ErrorCode::ModelMismatch,
            format!("the current model is {current:?}, not {model}"),
        ));
    }
    if let Some(item) = items
        .iter()
        .find(|i| i.vec.len() as u64 != u64::from(i.dim) * 4)
    {
        return Err(StorageError::invalid(format!(
            "vec of {} is not {} float32 numbers",
            item.text_hash, item.dim
        )));
    }
    let count = items.len() as u64;
    for item in items {
        tx.write_row(
            "INSERT OR REPLACE INTO vectors (owner_id, model, text_hash, dim, vec) \
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![owner, model, item.text_hash, item.dim, item.vec],
        )?;
    }
    Ok(count)
}

fn vector_row(r: &Row<'_>) -> rusqlite::Result<VectorItem> {
    Ok(VectorItem {
        text_hash: r.get(0)?,
        dim: r.get(1)?,
        vec: r.get(2)?,
    })
}

pub(super) fn list_vectors(
    db: &Connection,
    owner: &Owner,
    page: PageRequest,
) -> StorageResult<Page<VectorItem>> {
    let keyset = Keyset::new("vectors.list", Some(owner), &());
    let after: Option<String> = keyset.after(&page)?;
    // No model: `model = NULL` matches nothing.
    let model = current_model(db, owner.as_str())?.map_or(Sql::Null, Sql::Text);
    let mut query = Query::new(
        "SELECT text_hash, dim, vec FROM vectors WHERE owner_id = ? AND model = ?",
        vec![text(owner.as_str()), model],
    );
    if let Some(hash) = after {
        query.and("text_hash > ?", [Sql::Text(hash)]);
    }
    let items = query.page(db, "text_hash", page.limit, vector_row)?;
    Ok(keyset.page(items, page.limit, |v| v.text_hash.clone()))
}

pub(super) fn keep_vectors(
    tx: &mut Tx<'_>,
    owner: &Owner,
    hashes: Vec<String>,
) -> StorageResult<u64> {
    let keep: HashSet<String> = hashes.into_iter().collect();
    remove_vectors(tx, owner.as_str(), |hash| !keep.contains(hash))
}

pub(super) fn clear_vectors(tx: &mut Tx<'_>, owner: &Owner) -> StorageResult<u64> {
    remove_vectors(tx, owner.as_str(), |_| true)
}

pub(super) fn forget_vectors(tx: &mut Tx<'_>, owner: &Owner) -> StorageResult<u64> {
    let owner = owner.as_str();
    let removed = remove_vectors(tx, owner, |_| true)?;
    // Only an owner who has a model: forgetting what was never set writes nothing.
    if current_model(tx.db, owner)?.is_some() {
        tx.rows.row()?;
        write_model(tx, owner, None)?;
    }
    Ok(removed)
}

pub(super) fn get_vectors(
    db: &Connection,
    owner: &Owner,
    model: &str,
    hashes: Vec<String>,
) -> StorageResult<Vec<VectorItem>> {
    let owner = owner.as_str();
    if current_model(db, owner)?.as_deref() != Some(model) {
        return Ok(Vec::new());
    }
    let mut found = Vec::new();
    for hash in hashes.into_iter().collect::<BTreeSet<String>>() {
        found.extend(one(
            db,
            "SELECT text_hash, dim, vec FROM vectors \
             WHERE owner_id = ?1 AND model = ?2 AND text_hash = ?3",
            [owner, model, &hash],
            vector_row,
        )?);
    }
    Ok(found)
}

pub(super) fn delete_vectors(
    tx: &mut Tx<'_>,
    owner: &Owner,
    hashes: Vec<String>,
) -> StorageResult<u64> {
    let gone: HashSet<String> = hashes.into_iter().collect();
    remove_vectors(tx, owner.as_str(), |hash| gone.contains(hash))
}

// ---- the store itself

pub(super) fn store_info(db: &Connection) -> StorageResult<StoreInfo> {
    let version = one(
        db,
        "SELECT value FROM meta WHERE key = 'schema_version'",
        [],
        |r| r.get::<_, String>(0),
    )?;
    Ok(StoreInfo {
        schema_version: version
            .and_then(|v| v.parse().ok())
            .unwrap_or(SCHEMA_VERSION),
    })
}

pub(super) fn import_state(db: &Connection, store: &str) -> StorageResult<Option<ImportState>> {
    one(
        db,
        "SELECT store, last_key, done FROM import_state WHERE store = ?1",
        [store],
        |r| {
            Ok(ImportState {
                store: r.get(0)?,
                last_key: r.get(1)?,
                done: r.get(2)?,
            })
        },
    )
}

pub(super) fn set_import_state(tx: &mut Tx<'_>, state: ImportState) -> StorageResult<ImportState> {
    tx.write_row(
        "INSERT OR REPLACE INTO import_state (store, last_key, done) VALUES (?1, ?2, ?3)",
        params![state.store, state.last_key, state.done],
    )?;
    Ok(state)
}

pub(super) fn purge_tombstones(
    tx: &mut Tx<'_>,
    owner: &Owner,
    before: Millis,
) -> StorageResult<u64> {
    let mut purged = 0;
    for table in SYNCED {
        let condition = "owner_id = ?1 AND deleted_at IS NOT NULL AND deleted_at < ?2";
        let parameters = params![owner.as_str(), before.get()];
        let count = one(
            tx.db,
            &format!("SELECT COUNT(*) FROM {} WHERE {condition}", table.table),
            parameters,
            |r| number_at(r, 0),
        )?
        .unwrap_or(0);
        for _ in 0..count {
            tx.rows.row()?;
        }
        tx.db
            .prepare_cached(&format!("DELETE FROM {} WHERE {condition}", table.table))?
            .execute(parameters)?;
        purged += count;
    }
    Ok(purged)
}

/// The tables the scrub walks, in order: the synced ones, then the sessions.
const SCRUB_SESSIONS: u8 = 8;

/// A place in the scrub's walk: the table and the primary key of a row (of a session's entry:
/// owner and session, then `seq`).
type Place = (u8, Vec<String>, u64);

/// One page of the walk over every row that can be left holding something.
struct Walk {
    limit: usize,
    looked: usize,
    scrubbed: u64,
    last: Place,
}

impl Walk {
    /// Look at one more row; `false`: the limit is reached and this row is left.
    fn look(&mut self, place: Place) -> bool {
        if self.looked == self.limit {
            return false;
        }
        self.looked += 1;
        self.last = place;
        true
    }

    /// How many rows are worth reading: one more than are left to look at.
    fn fetch(&self) -> Sql {
        Sql::Integer((self.limit - self.looked + 1) as i64)
    }

    /// Blank the tombstones of one table from after `from`; `false`: rows are left.
    fn blank(
        &mut self,
        tx: &mut Tx<'_>,
        index: u8,
        table: &Synced,
        from: Option<&[String]>,
    ) -> StorageResult<bool> {
        let key = table.key.join(", ");
        let mut sql = format!(
            "SELECT {key}, deleted_at IS NOT NULL AND ({}) FROM {}",
            table.held, table.table
        );
        let mut parameters = Vec::new();
        if let Some(from) = from {
            if from.len() != table.key.len() {
                return Err(StorageError::invalid("the cursor is not of this store"));
            }
            let marks = vec!["?"; from.len()].join(", ");
            sql.push_str(&format!(" WHERE ({key}) > ({marks})"));
            parameters.extend(from.iter().map(|k| text(k)));
        }
        sql.push_str(&format!(" ORDER BY {key} LIMIT ?"));
        parameters.push(self.fetch());
        let width = table.key.len();
        let rows: Vec<(Vec<String>, bool)> = all(tx.db, &sql, params_from_iter(parameters), |r| {
            let key = (0..width).map(|i| r.get(i)).collect::<Result<_, _>>()?;
            Ok((key, r.get(width)?))
        })?;
        for (key, held) in rows {
            if !self.look((index, key.clone(), 0)) {
                return Ok(false);
            }
            if held {
                // A scrub is not a change: no `changeSeq` moves.
                let sql = format!(
                    "UPDATE {} SET {} WHERE {}",
                    table.table,
                    table.blank,
                    table.by_key()
                );
                tx.write_row(&sql, params_from_iter(key))?;
                self.scrubbed += 1;
            }
        }
        Ok(true)
    }

    /// Remove the entries of sessions whose chat is deleted; `false`: entries are left.
    fn sessions(&mut self, tx: &mut Tx<'_>, from: Option<&Place>) -> StorageResult<bool> {
        let mut sql = String::from(
            "SELECT s.owner_id, s.session_id, s.seq, c.deleted_at IS NOT NULL \
             FROM session_messages s \
             LEFT JOIN chats c ON c.owner_id = s.owner_id AND c.id = s.session_id",
        );
        let mut parameters = Vec::new();
        if let Some((_, from, seq)) = from {
            let [owner, session] = from.as_slice() else {
                return Err(StorageError::invalid("the cursor is not of this store"));
            };
            sql.push_str(" WHERE (s.owner_id, s.session_id, s.seq) > (?, ?, ?)");
            parameters.extend([
                text(owner),
                text(session),
                Sql::Integer(integer("the cursor", *seq)?),
            ]);
        }
        sql.push_str(" ORDER BY s.owner_id, s.session_id, s.seq LIMIT ?");
        parameters.push(self.fetch());
        let rows: Vec<(String, String, u64, bool)> =
            all(tx.db, &sql, params_from_iter(parameters), |r| {
                Ok((r.get(0)?, r.get(1)?, number_at(r, 2)?, r.get(3)?))
            })?;
        for (owner, session, seq, deleted) in rows {
            let place = (SCRUB_SESSIONS, vec![owner.clone(), session.clone()], seq);
            if !self.look(place) {
                return Ok(false);
            }
            // Beside the tombstone of a chat of its owner; no chat at all is not a deleted one.
            if deleted {
                tx.write_row(
                    "DELETE FROM session_messages \
                     WHERE owner_id = ?1 AND session_id = ?2 AND seq = ?3",
                    params![owner, session, integer("seq", seq)?],
                )?;
                self.scrubbed += 1;
            }
        }
        Ok(true)
    }
}

pub(super) fn scrub_tombstones(tx: &mut Tx<'_>, page: PageRequest) -> StorageResult<Scrubbed> {
    let keyset = Keyset::new("tombstones.scrub", None, &());
    let from: Option<Place> = keyset.after(&page)?;
    let mut walk = Walk {
        limit: page.limit.get() as usize,
        looked: 0,
        scrubbed: 0,
        last: (0, Vec::new(), 0),
    };
    let mut done = true;
    for (index, table) in (0u8..).zip(SYNCED) {
        let after = match &from {
            Some((at, _, _)) if *at > index => continue,
            Some((at, key, _)) if *at == index => Some(key.as_slice()),
            _ => None,
        };
        if !walk.blank(tx, index, table, after)? {
            done = false;
            break;
        }
    }
    if done {
        let after = from.as_ref().filter(|from| from.0 == SCRUB_SESSIONS);
        done = walk.sessions(tx, after)?;
    }
    Ok(Scrubbed {
        scrubbed: walk.scrubbed,
        next: (!done).then(|| keyset.cursor(&walk.last)),
    })
}
