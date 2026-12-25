//! The search index and the vectors.
//!
//! A vector is a row of `vectors`; its numbers are there as bytes, or (when pgvector is used) in
//! the table of its model and dimension, which the row's deletion empties with it. pgvector takes
//! finite numbers and 1 to 16 000 of them: any other vector stays as bytes, so what the port
//! takes does not depend on the extension.

use super::super::{
    ErrorCode, Id, Keyset, Owner, Page, PageRequest, SearchChunk, SearchDoc, SearchDocPut,
    SearchIndexPort, StorageError, StorageResult, VectorItem, VectorModelSet, VectorPort,
};
use super::conn::{Mode, Tx, column};
use super::text::{corrupt, dec, enc};
use super::{Listed, PostgresStorage, bigint, number, schema, text, transact};
use crate::storage::checks;
use async_trait::async_trait;
use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::PoisonError;
use std::time::{Duration, Instant};
use tokio_postgres::Row;
use tokio_postgres::types::Type;

/// The most numbers pgvector keeps in a `vector`.
const PGVECTOR_MAX_DIM: u32 = 16_000;
/// How long a table that could not be made is not asked for again: asking takes a lock that
/// every owner's new table waits for.
const NO_TABLE_FOR: Duration = Duration::from_secs(60);
/// How many such answers are remembered.
const NO_TABLE_KEPT: usize = 1024;

/// Delete a document and its chunks; answers whether the document was there.
async fn drop_doc(tx: &mut Tx, owner: &str, key: &str) -> StorageResult<bool> {
    let chunks = tx
        .exec(
            "delete chunks",
            "DELETE FROM search_chunks WHERE owner_id = $1 AND doc_k = name_key($2)",
            &[(&owner, Type::TEXT), (&key, Type::TEXT)],
        )
        .await?;
    tx.wrote(chunks)?;
    let docs = tx
        .exec(
            "delete a document",
            "DELETE FROM search_docs WHERE owner_id = $1 AND key_k = name_key($2)",
            &[(&owner, Type::TEXT), (&key, Type::TEXT)],
        )
        .await?;
    tx.wrote(docs)?;
    Ok(docs > 0)
}

async fn put_doc(tx: &mut Tx, owner: &str, doc: &SearchDocPut) -> StorageResult<u64> {
    let key = doc.key.as_str();
    drop_doc(tx, owner, key).await?;
    let kind = serde_json::to_value(doc.kind)
        .ok()
        .and_then(|v| v.as_str().map(str::to_string))
        .ok_or_else(|| StorageError::internal("a kind without a name"))?;
    let n = tx
        .exec(
            "write a document",
            "INSERT INTO search_docs (owner_id, key, kind, stamp) VALUES ($1, $2, $3, $4)",
            &[
                (&owner, Type::TEXT),
                (&key, Type::TEXT),
                (&kind, Type::TEXT),
                (&enc(&doc.stamp).as_ref(), Type::TEXT),
            ],
        )
        .await?;
    tx.wrote(n)?;
    if !doc.chunks.is_empty() {
        let texts: Vec<_> = doc.chunks.iter().map(|c| enc(&c.text)).collect();
        let terms: Vec<_> = doc.chunks.iter().map(|c| enc(&c.terms)).collect();
        let hashes: Vec<_> = doc.chunks.iter().map(|c| enc(&c.text_hash)).collect();
        let texts: Vec<&str> = texts.iter().map(AsRef::as_ref).collect();
        let terms: Vec<&str> = terms.iter().map(AsRef::as_ref).collect();
        let hashes: Vec<&str> = hashes.iter().map(AsRef::as_ref).collect();
        let n = tx
            .exec(
                "write chunks",
                "INSERT INTO search_chunks (owner_id, doc, n, text, terms, text_hash) \
                 SELECT $1, $2, t.i - 1, t.text, t.terms, t.hash \
                 FROM unnest($3::text[], $4::text[], $5::text[]) \
                 WITH ORDINALITY AS t(text, terms, hash, i)",
                &[
                    (&owner, Type::TEXT),
                    (&key, Type::TEXT),
                    (&texts, Type::TEXT_ARRAY),
                    (&terms, Type::TEXT_ARRAY),
                    (&hashes, Type::TEXT_ARRAY),
                ],
            )
            .await?;
        tx.wrote(n)?;
    }
    Ok(doc.chunks.len() as u64)
}

async fn list_docs(
    tx: &mut Tx,
    keyset: &Keyset,
    owner: &str,
    page: &PageRequest,
) -> StorageResult<Page<SearchDoc>> {
    let listed = Listed::new(keyset.after(page)?, "", page.limit);
    let (sql, params) = listed.query(
        "SELECT key, kind, stamp FROM search_docs WHERE owner_id = $1",
        vec![(&owner, Type::TEXT)],
        "key",
        "",
    );
    let rows = tx.query("list documents", &sql, &params).await?;
    let items = rows
        .iter()
        .map(|row| {
            let kind: String = column(row, 1)?;
            Ok(SearchDoc {
                key: column(row, 0)?,
                kind: serde_json::from_value(kind.into())
                    .map_err(|_| corrupt("an unknown kind of document"))?,
                stamp: text(row, 2)?,
            })
        })
        .collect::<StorageResult<Vec<_>>>()?;
    Ok(keyset.page(items, page.limit, |doc| doc.key.clone()))
}

const CHUNKS: &str = "SELECT doc, n, text, terms, text_hash FROM search_chunks WHERE owner_id = $1";

fn chunk(row: &Row) -> StorageResult<SearchChunk> {
    Ok(SearchChunk {
        doc: column(row, 0)?,
        n: number(row, 1)?,
        text: text(row, 2)?,
        terms: text(row, 3)?,
        text_hash: text(row, 4)?,
    })
}

/// Pieces by document and place. The rest of the document a page starts in is read by its key
/// (`owner_id, doc_k, n`), then the documents after it by the index of their names: one query
/// over both would read and sort that whole document again for every page of it.
async fn list_chunks(
    tx: &mut Tx,
    keyset: &Keyset,
    owner: &str,
    doc: Option<&str>,
    page: &PageRequest,
) -> StorageResult<Page<SearchChunk>> {
    let after = keyset.after::<(String, u64)>(page)?;
    let limit = i64::from(page.limit.get() + 1);
    // The document to go on in, and the place in it to start after.
    let within = match (doc, &after) {
        (None, None) => None,
        (None, Some((of, n))) => Some((of.as_str(), bigint(*n))),
        (Some(doc), None) => Some((doc, -1)),
        (Some(doc), Some((of, n))) => match of.as_str().cmp(doc) {
            Ordering::Less => Some((doc, -1)),
            Ordering::Equal => Some((doc, bigint(*n))),
            Ordering::Greater => None,
        },
    };
    let mut rows = Vec::new();
    if let Some((of, n)) = within {
        let sql = format!("{CHUNKS} AND doc_k = name_key($2) AND n > $3 ORDER BY n LIMIT $4");
        rows = tx
            .query(
                "list chunks",
                &sql,
                &[
                    (&owner, Type::TEXT),
                    (&of, Type::TEXT),
                    (&n, Type::INT8),
                    (&limit, Type::INT8),
                ],
            )
            .await?;
    }
    if doc.is_none() && rows.len() <= page.limit.get() as usize {
        let listed = Listed {
            limit: limit - rows.len() as i64,
            ..Listed::new(after.map(|(of, _)| of), "", page.limit)
        };
        let (sql, params) = listed.query(CHUNKS, vec![(&owner, Type::TEXT)], "doc", ", n");
        rows.extend(tx.query("list chunks", &sql, &params).await?);
    }
    let items = rows.iter().map(chunk).collect::<StorageResult<Vec<_>>>()?;
    Ok(keyset.page(items, page.limit, |c| (c.doc.clone(), c.n)))
}

#[async_trait]
impl SearchIndexPort for PostgresStorage {
    async fn put_search_doc(&self, owner: &Owner, doc: SearchDocPut) -> StorageResult<u64> {
        let owner = owner.as_str();
        transact!(self, Mode::Write(owner), |tx| put_doc(&mut tx, owner, &doc)
            .await)
    }

    async fn delete_search_doc(&self, owner: &Owner, key: &Id) -> StorageResult<bool> {
        let owner = owner.as_str();
        transact!(self, Mode::Write(owner), |tx| drop_doc(
            &mut tx,
            owner,
            key.as_str()
        )
        .await)
    }

    async fn list_search_docs(
        &self,
        owner: &Owner,
        page: PageRequest,
    ) -> StorageResult<Page<SearchDoc>> {
        let keyset = Keyset::new("search.docs", Some(owner), &());
        let owner = owner.as_str();
        transact!(self, Mode::Read(owner), |tx| list_docs(
            &mut tx, &keyset, owner, &page
        )
        .await)
    }

    async fn list_search_chunks(
        &self,
        owner: &Owner,
        doc: Option<&Id>,
        page: PageRequest,
    ) -> StorageResult<Page<SearchChunk>> {
        let keyset = Keyset::new("search.chunks", Some(owner), &doc);
        let owner = owner.as_str();
        transact!(self, Mode::Read(owner), |tx| list_chunks(
            &mut tx,
            &keyset,
            owner,
            doc.map(Id::as_str),
            &page
        )
        .await)
    }
}

// ---- vectors

/// The numbers of a vector kept as little-endian float32.
pub(super) fn floats(bytes: &[u8]) -> Vec<f32> {
    bytes
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
        .collect()
}

fn le_bytes(numbers: &[f32]) -> Vec<u8> {
    numbers.iter().flat_map(|n| n.to_le_bytes()).collect()
}

/// Whether pgvector can hold the vector as it is.
pub(super) fn eligible(item: &VectorItem) -> bool {
    (1..=PGVECTOR_MAX_DIM).contains(&item.dim) && floats(&item.vec).iter().all(|n| n.is_finite())
}

/// The owner's current model, as stored.
async fn current_model(tx: &mut Tx, owner: &str) -> StorageResult<Option<String>> {
    let row = tx
        .opt(
            "read the model",
            "SELECT vectors_model FROM owner_state WHERE owner_id = $1",
            &[(&owner, Type::TEXT)],
        )
        .await?;
    Ok(row
        .map(|row| column::<Option<String>>(&row, 0))
        .transpose()?
        .flatten())
}

/// Which of the owner's vectors to remove.
enum Gone<'a> {
    All,
    Only(&'a [String]),
    Except(&'a [String]),
}

/// Remove vectors (the rows of the vector tables go with them); answers how many.
async fn remove(tx: &mut Tx, owner: &str, gone: Gone<'_>) -> StorageResult<u64> {
    let listed = "text_hash_k IN (SELECT name_key(h) FROM unnest($2::text[]) AS t(h))";
    let (filter, hashes) = match gone {
        Gone::All => (String::new(), None),
        Gone::Only(hashes) => (format!(" AND {listed}"), Some(hashes)),
        Gone::Except(hashes) => (format!(" AND NOT ({listed})"), Some(hashes)),
    };
    let sql = format!("DELETE FROM vectors WHERE owner_id = $1{filter}");
    let hashes: Option<Vec<_>> = hashes.map(|h| h.iter().map(|h| enc(h)).collect());
    let hashes: Option<Vec<&str>> = hashes
        .as_ref()
        .map(|h| h.iter().map(AsRef::as_ref).collect());
    let n = match &hashes {
        Some(hashes) => {
            tx.exec(
                "delete vectors",
                &sql,
                &[(&owner, Type::TEXT), (hashes, Type::TEXT_ARRAY)],
            )
            .await?
        }
        None => {
            tx.exec("delete vectors", &sql, &[(&owner, Type::TEXT)])
                .await?
        }
    };
    tx.wrote(n)?;
    Ok(n)
}

async fn set_model(tx: &mut Tx, owner: &str, model: &str) -> StorageResult<VectorModelSet> {
    let stored = enc(model);
    let mut cleared = 0;
    if current_model(tx, owner).await?.as_deref() != Some(stored.as_ref()) {
        cleared = remove(tx, owner, Gone::All).await?;
        tx.exec(
            "write the model",
            "INSERT INTO owner_state (owner_id, change_seq, vectors_model) VALUES ($1, 0, $2) \
             ON CONFLICT (owner_id) DO UPDATE SET vectors_model = EXCLUDED.vectors_model",
            &[(&owner, Type::TEXT), (&stored.as_ref(), Type::TEXT)],
        )
        .await?;
    }
    Ok(VectorModelSet {
        model: model.into(),
        cleared,
    })
}

/// Refuse what `vectors.put` refuses.
async fn check_put(
    tx: &mut Tx,
    owner: &str,
    model: &str,
    items: &[VectorItem],
) -> StorageResult<()> {
    let current = current_model(tx, owner).await?.map(dec).transpose()?;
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
    Ok(())
}

/// Write rows of `vectors` and, for the dimensions that have a table, their numbers there.
/// `items` holds each hash once.
pub(super) async fn insert_vectors(
    tx: &mut Tx,
    owner: &str,
    model: &str,
    items: &[&VectorItem],
    spaces: &HashMap<u32, String>,
    pgvector: Option<&str>,
) -> StorageResult<()> {
    let model = enc(model);
    let hashes: Vec<_> = items.iter().map(|i| enc(&i.text_hash)).collect();
    let hashes: Vec<&str> = hashes.iter().map(AsRef::as_ref).collect();
    let dims: Vec<i64> = items.iter().map(|i| i64::from(i.dim)).collect();
    let space = |item: &VectorItem| spaces.get(&item.dim).filter(|_| eligible(item));
    let bytes: Vec<Option<&[u8]>> = items
        .iter()
        .map(|i| space(i).is_none().then_some(i.vec.as_slice()))
        .collect();
    tx.exec(
        "write vectors",
        "INSERT INTO vectors (owner_id, model, text_hash, dim, vec) \
         SELECT $1, $2, t.hash, t.dim, t.vec \
         FROM unnest($3::text[], $4::int8[], $5::bytea[]) AS t(hash, dim, vec)",
        &[
            (&owner, Type::TEXT),
            (&model.as_ref(), Type::TEXT),
            (&hashes, Type::TEXT_ARRAY),
            (&dims, Type::INT8_ARRAY),
            (&bytes, Type::BYTEA_ARRAY),
        ],
    )
    .await?;
    let Some(extension) = pgvector else {
        return Ok(());
    };
    let mut tables: BTreeMap<(u32, &str), (Vec<&str>, Vec<f32>)> = BTreeMap::new();
    for (item, hash) in items.iter().zip(&hashes) {
        if let Some(table) = space(item) {
            let (hashes, numbers) = tables.entry((item.dim, table)).or_default();
            hashes.push(hash);
            numbers.extend(floats(&item.vec));
        }
    }
    for ((dim, table), (hashes, numbers)) in tables {
        let dim = i32::try_from(dim).map_err(|_| corrupt("a dimension"))?;
        let sql = format!(
            "INSERT INTO {table} (owner_id, model, text_hash, embedding) \
             SELECT $1, $2, t.hash, \
             (($4::float4[])[(t.i::int - 1) * $5 + 1 : t.i::int * $5])::{extension}.vector \
             FROM unnest($3::text[]) WITH ORDINALITY AS t(hash, i)"
        );
        tx.exec(
            "write a vector table",
            &sql,
            &[
                (&owner, Type::TEXT),
                (&model.as_ref(), Type::TEXT),
                (&hashes, Type::TEXT_ARRAY),
                (&numbers, Type::FLOAT4_ARRAY),
                (&dim, Type::INT4),
            ],
        )
        .await?;
    }
    Ok(())
}

async fn put(
    tx: &mut Tx,
    owner: &str,
    model: &str,
    items: &[VectorItem],
    spaces: &HashMap<u32, String>,
    pgvector: Option<&str>,
) -> StorageResult<u64> {
    check_put(tx, owner, model, items).await?;
    // The last of two with one hash is the one kept.
    let last: BTreeMap<&str, &VectorItem> = items
        .iter()
        .map(|item| (item.text_hash.as_str(), item))
        .collect();
    if last.is_empty() {
        return Ok(0);
    }
    let hashes: Vec<_> = last.keys().map(|h| enc(h)).collect();
    let hashes: Vec<&str> = hashes.iter().map(AsRef::as_ref).collect();
    tx.exec(
        "replace vectors",
        "DELETE FROM vectors WHERE owner_id = $1 AND model_k = name_key($2) \
         AND text_hash_k IN (SELECT name_key(h) FROM unnest($3::text[]) AS t(h))",
        &[
            (&owner, Type::TEXT),
            (&enc(model).as_ref(), Type::TEXT),
            (&hashes, Type::TEXT_ARRAY),
        ],
    )
    .await?;
    let items_kept: Vec<&VectorItem> = last.into_values().collect();
    insert_vectors(tx, owner, model, &items_kept, spaces, pgvector).await?;
    tx.wrote(items.len() as u64)?;
    Ok(items.len() as u64)
}

/// A row of `vectors`: the hash as stored, the dimension, the bytes unless a table has them.
type Stored = (String, u32, Option<Vec<u8>>);

fn stored(row: &tokio_postgres::Row) -> StorageResult<Stored> {
    let dim: i64 = column(row, 1)?;
    Ok((
        column(row, 0)?,
        u32::try_from(dim).map_err(|_| corrupt("a dimension"))?,
        column(row, 2)?,
    ))
}

impl PostgresStorage {
    /// The rows as the port answers them, the numbers fetched from the vector tables.
    async fn items(
        &self,
        tx: &mut Tx,
        owner: &str,
        model: &str,
        rows: Vec<Stored>,
    ) -> StorageResult<Vec<VectorItem>> {
        let mut elsewhere: BTreeMap<u32, Vec<&str>> = BTreeMap::new();
        for (hash, dim, bytes) in &rows {
            if bytes.is_none() {
                elsewhere.entry(*dim).or_default().push(hash);
            }
        }
        let mut found: HashMap<String, Vec<u8>> = HashMap::new();
        for (dim, hashes) in elsewhere {
            let sql = format!(
                "SELECT text_hash, embedding::float4[] FROM {} \
                 WHERE owner_id = $1 AND model_k = name_key($2) \
                 AND text_hash_k IN (SELECT name_key(h) FROM unnest($3::text[]) AS t(h))",
                schema::quoted(&schema::space_table(&dec(model.to_string())?, dim))
            );
            let rows = tx
                .query(
                    "read a vector table",
                    &sql,
                    &[
                        (&owner, Type::TEXT),
                        (&model, Type::TEXT),
                        (&hashes, Type::TEXT_ARRAY),
                    ],
                )
                .await?;
            for row in &rows {
                let numbers: Vec<f32> = column(row, 1)?;
                found.insert(column(row, 0)?, le_bytes(&numbers));
            }
        }
        rows.into_iter()
            .map(|(hash, dim, bytes)| {
                let vec = match bytes {
                    Some(bytes) => bytes,
                    None => found
                        .remove(&hash)
                        .ok_or_else(|| corrupt("a vector without its numbers"))?,
                };
                Ok(VectorItem {
                    text_hash: dec(hash)?,
                    dim,
                    vec,
                })
            })
            .collect()
    }

    /// The vector tables for these items, by dimension, made where they can be.
    async fn spaces_for(
        &self,
        model: &str,
        items: &[VectorItem],
    ) -> StorageResult<HashMap<u32, String>> {
        let mut spaces = HashMap::new();
        if self.pgvector.is_none() {
            return Ok(spaces);
        }
        let dims: BTreeSet<u32> = items
            .iter()
            .filter(|i| eligible(i))
            .map(|i| i.dim)
            .collect();
        for dim in dims {
            let table = schema::space_table(model, dim);
            let known = self.spaces.lock().is_ok_and(|s| s.contains(&table));
            let there = known || self.find_or_make_space(&table, dim).await?;
            if there {
                if let Ok(mut known) = self.spaces.lock() {
                    known.insert(table.clone());
                }
                spaces.insert(dim, schema::quoted(&table));
            }
        }
        Ok(spaces)
    }

    async fn find_or_make_space(&self, table: &str, dim: u32) -> StorageResult<bool> {
        let name = format!("{}.{}", schema::quoted(&self.schema), schema::quoted(table));
        let there: bool = transact!(self, Mode::Read(""), |tx| async {
            let row = tx
                .one(
                    "look for a table",
                    "SELECT to_regclass($1) IS NOT NULL",
                    &[(&name, Type::TEXT)],
                )
                .await?;
            column(&row, 0)
        }
        .await)?;
        match &self.maintenance {
            Some(maintenance) if !there && !self.said_no(table) => {
                let made = schema::make_space(
                    &maintenance.pool,
                    &self.schema,
                    table,
                    dim,
                    self.max_vector_tables,
                )
                .await;
                match made {
                    Ok(made) => {
                        if !made {
                            self.remember_no(table);
                        }
                        Ok(made)
                    }
                    // The maintenance connection is down: the vectors of this call are bytes.
                    Err(_) => Ok(false),
                }
            }
            _ => Ok(there),
        }
    }

    fn said_no(&self, table: &str) -> bool {
        let no = self.no_space.lock().unwrap_or_else(PoisonError::into_inner);
        no.get(table).is_some_and(|at| at.elapsed() < NO_TABLE_FOR)
    }

    fn remember_no(&self, table: &str) {
        let mut no = self.no_space.lock().unwrap_or_else(PoisonError::into_inner);
        if no.len() >= NO_TABLE_KEPT {
            no.retain(|_, at| at.elapsed() < NO_TABLE_FOR);
            if no.len() >= NO_TABLE_KEPT {
                no.clear();
            }
        }
        no.insert(table.into(), Instant::now());
    }
}

#[async_trait]
impl VectorPort for PostgresStorage {
    async fn set_vector_model(&self, owner: &Owner, model: &str) -> StorageResult<VectorModelSet> {
        checks::model(model)?;
        let owner = owner.as_str();
        transact!(self, Mode::Write(owner), |tx| set_model(
            &mut tx, owner, model
        )
        .await)
    }

    async fn vector_model(&self, owner: &Owner) -> StorageResult<Option<String>> {
        let owner = owner.as_str();
        transact!(self, Mode::Read(owner), |tx| async {
            current_model(&mut tx, owner).await?.map(dec).transpose()
        }
        .await)
    }

    async fn put_vectors(
        &self,
        owner: &Owner,
        model: &str,
        items: Vec<VectorItem>,
    ) -> StorageResult<u64> {
        checks::vectors(model, &items)?;
        let owner = owner.as_str();
        // A table is made only for a call that is going to be taken.
        transact!(self, Mode::Read(owner), |tx| check_put(
            &mut tx, owner, model, &items
        )
        .await)?;
        let spaces = self.spaces_for(model, &items).await?;
        transact!(self, Mode::Write(owner), |tx| put(
            &mut tx,
            owner,
            model,
            &items,
            &spaces,
            self.pgvector.as_deref()
        )
        .await)
    }

    async fn list_vectors(
        &self,
        owner: &Owner,
        page: PageRequest,
    ) -> StorageResult<Page<VectorItem>> {
        let keyset = Keyset::new("vectors.list", Some(owner), &());
        let owner = owner.as_str();
        transact!(self, Mode::Read(owner), |tx| async {
            let after = keyset.after::<String>(&page)?;
            let Some(model) = current_model(&mut tx, owner).await? else {
                return Ok(
                    keyset.page(Vec::new(), page.limit, |i: &VectorItem| i.text_hash.clone())
                );
            };
            let after = after.map(|hash| enc(&hash).into_owned());
            let listed = Listed::new(after, "", page.limit);
            let (sql, params) = listed.query(
                "SELECT text_hash, dim, vec FROM vectors WHERE owner_id = $1 \
                 AND model_k = name_key($2)",
                vec![(&owner, Type::TEXT), (&model, Type::TEXT)],
                "text_hash",
                "",
            );
            let rows = tx.query("list vectors", &sql, &params).await?;
            let rows = rows.iter().map(stored).collect::<StorageResult<Vec<_>>>()?;
            let items = self.items(&mut tx, owner, &model, rows).await?;
            Ok(keyset.page(items, page.limit, |i| i.text_hash.clone()))
        }
        .await)
    }

    async fn keep_vectors(&self, owner: &Owner, hashes: Vec<String>) -> StorageResult<u64> {
        checks::hashes(&hashes)?;
        let owner = owner.as_str();
        transact!(self, Mode::Write(owner), |tx| remove(
            &mut tx,
            owner,
            Gone::Except(&hashes)
        )
        .await)
    }

    async fn clear_vectors(&self, owner: &Owner) -> StorageResult<u64> {
        let owner = owner.as_str();
        transact!(self, Mode::Write(owner), |tx| remove(
            &mut tx,
            owner,
            Gone::All
        )
        .await)
    }

    async fn forget_vectors(&self, owner: &Owner) -> StorageResult<u64> {
        let owner = owner.as_str();
        transact!(self, Mode::Write(owner), |tx| async {
            let removed = remove(&mut tx, owner, Gone::All).await?;
            // Only an owner who has a model: forgetting what was never set writes nothing.
            if current_model(&mut tx, owner).await?.is_some() {
                let n = tx
                    .exec(
                        "forget the model",
                        "UPDATE owner_state SET vectors_model = NULL WHERE owner_id = $1",
                        &[(&owner, Type::TEXT)],
                    )
                    .await?;
                tx.wrote(n)?;
            }
            Ok(removed)
        }
        .await)
    }

    async fn get_vectors(
        &self,
        owner: &Owner,
        model: &str,
        hashes: Vec<String>,
    ) -> StorageResult<Vec<VectorItem>> {
        checks::model(model)?;
        checks::some_hashes(&hashes)?;
        let owner = owner.as_str();
        let want: BTreeSet<&str> = hashes.iter().map(String::as_str).collect();
        let want: Vec<_> = want.into_iter().map(enc).collect();
        let want: Vec<&str> = want.iter().map(AsRef::as_ref).collect();
        let model = enc(model);
        let model = model.as_ref();
        transact!(self, Mode::Read(owner), |tx| async {
            if current_model(&mut tx, owner).await?.as_deref() != Some(model) {
                return Ok(Vec::new());
            }
            let rows = tx
                .query(
                    "read vectors",
                    "SELECT text_hash, dim, vec FROM vectors WHERE owner_id = $1 \
                     AND model_k = name_key($2) \
                     AND text_hash_k IN (SELECT name_key(h) FROM unnest($3::text[]) AS t(h)) \
                     ORDER BY text_hash",
                    &[
                        (&owner, Type::TEXT),
                        (&model, Type::TEXT),
                        (&want, Type::TEXT_ARRAY),
                    ],
                )
                .await?;
            let rows = rows.iter().map(stored).collect::<StorageResult<Vec<_>>>()?;
            self.items(&mut tx, owner, model, rows).await
        }
        .await)
    }

    async fn delete_vectors(&self, owner: &Owner, hashes: Vec<String>) -> StorageResult<u64> {
        checks::some_hashes(&hashes)?;
        let owner = owner.as_str();
        transact!(self, Mode::Write(owner), |tx| remove(
            &mut tx,
            owner,
            Gone::Only(&hashes)
        )
        .await)
    }
}
