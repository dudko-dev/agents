//! The file catalogue and the blobs.
//!
//! A blob's bytes are objects of the [byte store](super::ByteStore), written once and BEFORE the
//! transaction that names them, under a new name each time. So a catalogue row never points at
//! bytes still on their way; what a transaction that did not commit leaves behind is an object no
//! row names, which `blobs.collect` removes once it is older than the grace. No lock is held
//! while bytes move.

use super::super::{
    BLOB_GRACE_MS, BlobBegun, BlobBytes, BlobHash, BlobPort, BlobState, ErrorCode, File,
    FileContent, FileHeader, FilePort, FilePut, INLINE_MAX_BYTES, Id, Keyset, Notice, NoticeKind,
    NoticeOp, Ns, Owner, Page, PageRequest, StorageError, StorageResult, StoredBlob, ref_id,
};
use super::conn::{Mode, Tx, column};
use super::text::{corrupt, enc};
use super::{
    Listed, Part, PostgresStorage, RETRIES, bigint, byte_error, drop_refs, millis, not_found,
    number, optional_text, owner_key, parts, require_blobs, set_refs, stamp, touch_blob, transact,
};
use async_trait::async_trait;
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashSet};
use std::fmt::Write;
use tokio_postgres::Row;
use tokio_postgres::types::Type;

/// The columns of a file's header, as [`header`] reads them.
const HEADER: &str = "ns, path, size, mime, encoding, sha256, legacy_key, change_seq, updated_at";

/// The live files of a namespace: their headers, then `more` columns.
fn live_files(more: &str) -> String {
    format!(
        "SELECT {HEADER}{more} FROM files WHERE owner_id = $1 AND ns_k = name_key($2) \
         AND deleted_at IS NULL"
    )
}

fn header(row: &Row) -> StorageResult<FileHeader> {
    let encoding: String = column(row, 4)?;
    Ok(FileHeader {
        ns: column(row, 0)?,
        path: column(row, 1)?,
        size: number(row, 2)?,
        mime: optional_text(row, 3)?,
        encoding: serde_json::from_value(encoding.into())
            .map_err(|_| corrupt("an unknown encoding"))?,
        sha256: column(row, 5)?,
        legacy_key: optional_text(row, 6)?,
        change_seq: number(row, 7)?,
        updated_at: millis(row, 8)?,
    })
}

async fn put_file(tx: &mut Tx, owner: &str, file: &FilePut) -> StorageResult<FileHeader> {
    let (size, inline, sha256) = match &file.content {
        FileContent::Inline(bytes) => {
            if bytes.len() > INLINE_MAX_BYTES {
                return Err(StorageError::new(
                    ErrorCode::InlineTooLarge,
                    format!("{} bytes inline, at most {INLINE_MAX_BYTES}", bytes.len()),
                ));
            }
            (bytes.len() as u64, Some(bytes.as_slice()), None)
        }
        FileContent::Blob(sha) => {
            require_blobs(tx, owner, &BTreeSet::from([sha.clone()])).await?;
            let row = tx
                .one(
                    "read a blob",
                    "SELECT size FROM blobs WHERE owner_id = $1 AND sha256 = $2",
                    &[(&owner, Type::TEXT), (&sha.as_str(), Type::TEXT)],
                )
                .await?;
            (number(&row, 0)?, None, Some(sha))
        }
    };
    let (ns, path) = (file.ns.as_str(), file.path.id().as_str());
    let encoding = serde_json::to_value(file.encoding)
        .ok()
        .and_then(|v| v.as_str().map(str::to_string))
        .ok_or_else(|| StorageError::internal("an encoding without a name"))?;
    let stamp = stamp(tx, owner).await?;
    let row = tx
        .one(
            "write a file",
            "INSERT INTO files AS f (owner_id, ns, path, size, mime, encoding, sha256, inline, \
             legacy_key, change_seq, updated_at) \
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) \
             ON CONFLICT (owner_id, ns_k, path_k) DO UPDATE SET size = EXCLUDED.size, \
             mime = EXCLUDED.mime, encoding = EXCLUDED.encoding, sha256 = EXCLUDED.sha256, \
             inline = EXCLUDED.inline, \
             legacy_key = COALESCE(EXCLUDED.legacy_key, f.legacy_key), \
             change_seq = EXCLUDED.change_seq, updated_at = EXCLUDED.updated_at, \
             deleted_at = NULL \
             RETURNING ns, path, size, mime, encoding, sha256, legacy_key, change_seq, updated_at",
            &[
                (&owner, Type::TEXT),
                (&ns, Type::TEXT),
                (&path, Type::TEXT),
                (&bigint(size), Type::INT8),
                (&file.mime.as_deref().map(enc).as_deref(), Type::TEXT),
                (&encoding, Type::TEXT),
                (&sha256.map(BlobHash::as_str), Type::TEXT),
                (&inline, Type::BYTEA),
                (&file.path.legacy().map(enc).as_deref(), Type::TEXT),
                (&bigint(stamp.change_seq), Type::INT8),
                (&stamp.updated_at.get(), Type::INT8),
            ],
        )
        .await?;
    tx.wrote(1)?;
    let want = sha256.into_iter().cloned().collect();
    set_refs(tx, owner, "file", &[(ref_id(&[ns, path]), want)]).await?;
    tx.notices
        .push(Notice::new(NoticeKind::Files, NoticeOp::Put, path).in_namespace(ns));
    header(&row)
}

async fn get_file(tx: &mut Tx, owner: &str, ns: &str, path: &str) -> StorageResult<Option<File>> {
    let sql = format!("{} AND path_k = name_key($3)", live_files(", inline"));
    let row = tx
        .opt(
            "read a file",
            &sql,
            &[(&owner, Type::TEXT), (&ns, Type::TEXT), (&path, Type::TEXT)],
        )
        .await?;
    row.map(|row| {
        Ok(File {
            header: header(&row)?,
            inline: column(&row, 9)?,
        })
    })
    .transpose()
}

async fn list_files(
    tx: &mut Tx,
    keyset: &Keyset,
    owner: &str,
    ns: &str,
    prefix: &str,
    page: &PageRequest,
) -> StorageResult<Page<FileHeader>> {
    let prefix = enc(prefix);
    let prefix = prefix.as_ref();
    let listed = Listed::new(keyset.after(page)?, prefix, page.limit);
    // The headers only: a file's own bytes are for `get`.
    let (sql, params) = listed.query(
        &format!("{} AND starts_with(path, $3)", live_files("")),
        vec![
            (&owner, Type::TEXT),
            (&ns, Type::TEXT),
            (&prefix, Type::TEXT),
        ],
        "path",
        "",
    );
    let rows = tx.query("list files", &sql, &params).await?;
    let items = rows.iter().map(header).collect::<StorageResult<Vec<_>>>()?;
    Ok(keyset.page(items, page.limit, |file| file.path.clone()))
}

async fn delete_file(tx: &mut Tx, owner: &str, ns: &str, path: &str) -> StorageResult<bool> {
    if get_file(tx, owner, ns, path).await?.is_none() {
        return Ok(false);
    }
    let stamp = stamp(tx, owner).await?;
    let n = tx
        .exec(
            "delete a file",
            "UPDATE files SET size = 0, mime = NULL, encoding = 'utf8', sha256 = NULL, \
             inline = ''::bytea, change_seq = $4, updated_at = $5, deleted_at = $5 \
             WHERE owner_id = $1 AND ns_k = name_key($2) AND path_k = name_key($3)",
            &[
                (&owner, Type::TEXT),
                (&ns, Type::TEXT),
                (&path, Type::TEXT),
                (&bigint(stamp.change_seq), Type::INT8),
                (&stamp.updated_at.get(), Type::INT8),
            ],
        )
        .await?;
    tx.wrote(n)?;
    drop_refs(tx, owner, "file", &[ref_id(&[ns, path])]).await?;
    tx.notices
        .push(Notice::new(NoticeKind::Files, NoticeOp::Delete, path).in_namespace(ns));
    Ok(true)
}

#[async_trait]
impl FilePort for PostgresStorage {
    async fn put_file(&self, owner: &Owner, file: FilePut) -> StorageResult<FileHeader> {
        let owner = owner.as_str();
        transact!(self, Mode::Write(owner), |tx| put_file(
            &mut tx, owner, &file
        )
        .await)
    }

    async fn get_file(&self, owner: &Owner, ns: &Ns, path: &Id) -> StorageResult<Option<File>> {
        let owner = owner.as_str();
        transact!(self, Mode::Read(owner), |tx| get_file(
            &mut tx,
            owner,
            ns.as_str(),
            path.as_str()
        )
        .await)
    }

    async fn list_files(
        &self,
        owner: &Owner,
        ns: &Ns,
        prefix: &str,
        page: PageRequest,
    ) -> StorageResult<Page<FileHeader>> {
        let keyset = Keyset::new("files.list", Some(owner), &(ns, prefix));
        let owner = owner.as_str();
        transact!(self, Mode::Read(owner), |tx| list_files(
            &mut tx,
            &keyset,
            owner,
            ns.as_str(),
            prefix,
            &page
        )
        .await)
    }

    async fn delete_file(&self, owner: &Owner, ns: &Ns, path: &Id) -> StorageResult<bool> {
        let owner = owner.as_str();
        transact!(self, Mode::Write(owner), |tx| delete_file(
            &mut tx,
            owner,
            ns.as_str(),
            path.as_str()
        )
        .await)
    }
}

// ---- blobs

struct Blob {
    size: u64,
    complete: bool,
}

async fn blob(tx: &mut Tx, owner: &str, sha256: &str) -> StorageResult<Option<Blob>> {
    let row = tx
        .opt(
            "read a blob",
            "SELECT size, complete FROM blobs WHERE owner_id = $1 AND sha256 = $2",
            &[(&owner, Type::TEXT), (&sha256, Type::TEXT)],
        )
        .await?;
    row.map(|row| {
        Ok(Blob {
            size: number(&row, 0)?,
            complete: column(&row, 1)?,
        })
    })
    .transpose()
}

fn not_begun(sha256: &str) -> StorageError {
    not_found(format!("blob {sha256} was not begun"))
}

fn mismatch(why: String) -> StorageError {
    StorageError::new(ErrorCode::BlobMismatch, why)
}

/// The names of a blob's objects, in order.
fn objects(parts: &[Part]) -> Vec<String> {
    parts.iter().map(|p| p.object.clone()).collect()
}

async fn part_count(tx: &mut Tx, owner: &str, sha256: &str) -> StorageResult<u64> {
    let row = tx
        .one(
            "count the parts",
            "SELECT count(*) FROM blob_parts WHERE owner_id = $1 AND sha256 = $2",
            &[(&owner, Type::TEXT), (&sha256, Type::TEXT)],
        )
        .await?;
    number(&row, 0)
}

/// Remove the parts' rows; answers the objects they named, to remove after the commit.
async fn drop_parts(tx: &mut Tx, owner: &str, sha256: &str) -> StorageResult<Vec<String>> {
    let rows = tx
        .query(
            "remove the parts",
            "DELETE FROM blob_parts WHERE owner_id = $1 AND sha256 = $2 RETURNING object",
            &[(&owner, Type::TEXT), (&sha256, Type::TEXT)],
        )
        .await?;
    tx.wrote(rows.len() as u64)?;
    rows.iter().map(|row| column(row, 0)).collect()
}

async fn put_part_row(
    tx: &mut Tx,
    owner: &str,
    sha256: &str,
    index: u64,
    size: usize,
    object: &str,
) -> StorageResult<()> {
    let n = tx
        .exec(
            "write a part",
            "INSERT INTO blob_parts (owner_id, sha256, idx, size, object) \
             VALUES ($1, $2, $3, $4, $5) \
             ON CONFLICT (owner_id, sha256, idx) DO UPDATE SET size = EXCLUDED.size, \
             object = EXCLUDED.object",
            &[
                (&owner, Type::TEXT),
                (&sha256, Type::TEXT),
                (&bigint(index), Type::INT8),
                (&bigint(size as u64), Type::INT8),
                (&object, Type::TEXT),
            ],
        )
        .await?;
    tx.wrote(n)
}

/// What a transaction over a blob settled on: its answer and the objects nothing names any more.
type Settled<T> = Option<(T, Vec<String>)>;

/// Above this many bytes a hash is made off the runtime's threads.
const HASHED_IN_PLACE: usize = 1 << 20;

/// Run `work` over `len` bytes: here, or on a thread for blocking work when they are many.
pub(super) async fn hashing<T: Send + 'static>(
    len: usize,
    work: impl FnOnce() -> T + Send + 'static,
) -> StorageResult<T> {
    if len <= HASHED_IN_PLACE {
        return Ok(work());
    }
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|_| StorageError::internal("postgres: hashing did not finish"))
}

fn keeps_changing(sha256: &str) -> StorageError {
    StorageError::internal(format!("postgres: blob {sha256} keeps changing"))
}

impl PostgresStorage {
    /// The name of a new object. It starts with the time, which the collector reads.
    fn object_name(&self) -> String {
        format!(
            "{}-{}",
            self.clock.now().get(),
            uuid::Uuid::new_v4().simple()
        )
    }

    /// Write bytes as a new object; answers its name.
    pub(super) async fn write_object(
        &self,
        owner: &str,
        sha256: &str,
        data: &[u8],
    ) -> StorageResult<String> {
        let name = self.object_name();
        self.bytes
            .write(&self.object(owner, sha256, &name), data)
            .await
            .map_err(byte_error)?;
        Ok(name)
    }

    /// Remove objects that no row names, as well as it goes: what stays is collected later.
    async fn remove_objects(&self, owner: &str, sha256: &str, names: &[String]) {
        for name in names {
            let _ = self.bytes.remove(&self.object(owner, sha256, name)).await;
        }
    }

    async fn blob_and_parts(
        &self,
        owner: &str,
        sha256: &str,
    ) -> StorageResult<Option<(Blob, Vec<Part>)>> {
        transact!(self, Mode::Read(owner), |tx| async {
            let Some(blob) = blob(&mut tx, owner, sha256).await? else {
                return Ok(None);
            };
            let parts = parts(&mut tx, owner, sha256).await?;
            Ok::<_, StorageError>(Some((blob, parts)))
        }
        .await)
    }

    /// Whether the blob is complete and its bytes are all there.
    async fn holds(&self, owner: &str, sha256: &str) -> StorageResult<bool> {
        match self.blob_and_parts(owner, sha256).await? {
            Some((blob, parts)) if blob.complete => {
                self.intact(owner, sha256, blob.size, &parts).await
            }
            _ => Ok(false),
        }
    }

    /// The bytes of the range, or `None` when an object is not what its row says.
    async fn range(
        &self,
        owner: &str,
        sha256: &str,
        parts: &[Part],
        from: u64,
        to: u64,
    ) -> StorageResult<Option<Vec<u8>>> {
        let mut data = Vec::new();
        let mut start = 0;
        for part in parts {
            let end = start + part.size;
            let (a, b) = (from.max(start), to.min(end));
            if a < b {
                let object = self.object(owner, sha256, &part.object);
                let read = self
                    .bytes
                    .read(&object, a - start, b - a)
                    .await
                    .map_err(byte_error)?;
                match read {
                    Some(bytes) if bytes.len() as u64 == b - a => data.extend(bytes),
                    _ => return Ok(None),
                }
            }
            start = end;
        }
        Ok((start >= to).then_some(data))
    }

    /// The SHA-256 (hex) of the parts' bytes, one part at a time; `None` when one is not there.
    async fn hash_parts(
        &self,
        owner: &str,
        sha256: &str,
        parts: &[Part],
    ) -> StorageResult<Option<String>> {
        let mut hash = Sha256::new();
        for part in parts {
            let object = self.object(owner, sha256, &part.object);
            let read = self
                .bytes
                .read(&object, 0, part.size)
                .await
                .map_err(byte_error)?;
            match read {
                Some(bytes) if bytes.len() as u64 == part.size => {
                    hash = hashing(bytes.len(), move || {
                        hash.update(&bytes);
                        hash
                    })
                    .await?;
                }
                _ => return Ok(None),
            }
        }
        let mut hex = String::with_capacity(64);
        for byte in hash.finalize() {
            let _ = write!(hex, "{byte:02x}");
        }
        Ok(Some(hex))
    }

    /// Remove the owner's objects older than the grace that no row names.
    async fn sweep(&self, owner: &str) -> StorageResult<()> {
        let now = self.clock.now().get();
        let old: Vec<_> = self
            .bytes
            .list(&self.store_id, &owner_key(owner))
            .await
            .map_err(byte_error)?
            .into_iter()
            .filter(|object| {
                object
                    .name
                    .split_once('-')
                    .and_then(|(at, _)| at.parse::<i64>().ok())
                    .is_some_and(|at| now - at > BLOB_GRACE_MS)
            })
            .collect();
        if old.is_empty() {
            return Ok(());
        }
        let names: Vec<&str> = old.iter().map(|o| o.name.as_str()).collect();
        let named: HashSet<String> = transact!(self, Mode::Read(owner), |tx| async {
            let rows = tx
                .query(
                    "look for objects",
                    "SELECT object FROM blob_parts WHERE owner_id = $1 AND object = ANY($2)",
                    &[(&owner, Type::TEXT), (&names, Type::TEXT_ARRAY)],
                )
                .await?;
            rows.iter()
                .map(|row| column(row, 0))
                .collect::<StorageResult<_>>()
        }
        .await)?;
        let mut failed = None;
        for object in old.iter().filter(|o| !named.contains(&o.name)) {
            // One that cannot be removed does not keep the rest.
            if let Err(e) = self.bytes.remove(object).await {
                failed = Some(e);
            }
        }
        failed.map_or(Ok(()), |e| Err(byte_error(e)))
    }
}

async fn begin(tx: &mut Tx, owner: &str, sha256: &str, size: u64) -> StorageResult<()> {
    let n = tx
        .exec(
            "begin a blob",
            "INSERT INTO blobs (owner_id, sha256, size, complete, created_at, last_touched) \
             VALUES ($1, $2, $3, false, $4, $4)",
            &[
                (&owner, Type::TEXT),
                (&sha256, Type::TEXT),
                (&bigint(size), Type::INT8),
                (&tx.now.get(), Type::INT8),
            ],
        )
        .await?;
    tx.wrote(n)
}

#[async_trait]
impl BlobPort for PostgresStorage {
    async fn begin_blob(
        &self,
        owner: &Owner,
        sha256: &BlobHash,
        size: u64,
    ) -> StorageResult<BlobBegun> {
        let (owner, sha) = (owner.as_str(), sha256.as_str());
        if i64::try_from(size).is_err() {
            return Err(StorageError::invalid("a blob that large cannot be kept"));
        }
        for _ in 0..RETRIES {
            // A complete blob whose bytes are gone or cut is begun again. The bytes are looked
            // at before the transaction: its verdict holds for the objects it was formed over.
            let looked = match self.blob_and_parts(owner, sha).await? {
                Some((blob, parts)) if blob.complete && blob.size == size => {
                    let damaged = !self.intact(owner, sha, size, &parts).await?;
                    Some((objects(&parts), damaged))
                }
                _ => None,
            };
            let done: Settled<BlobBegun> = transact!(self, Mode::Write(owner), |tx| async {
                let Some(blob) = blob(&mut tx, owner, sha).await? else {
                    begin(&mut tx, owner, sha, size).await?;
                    let begun = BlobBegun {
                        state: BlobState::New,
                        parts: 0,
                    };
                    return Ok(Some((begun, Vec::new())));
                };
                if blob.size != size {
                    return Err(StorageError::invalid(format!(
                        "{sha} was begun with size {}",
                        blob.size
                    )));
                }
                let mut gone = Vec::new();
                let state = if blob.complete {
                    let now = objects(&parts(&mut tx, owner, sha).await?);
                    match &looked {
                        Some((seen, damaged)) if *seen == now => {
                            if *damaged {
                                gone = drop_parts(&mut tx, owner, sha).await?;
                                let n = tx
                                    .exec(
                                        "begin a blob again",
                                        "UPDATE blobs SET complete = false \
                                         WHERE owner_id = $1 AND sha256 = $2",
                                        &[(&owner, Type::TEXT), (&sha, Type::TEXT)],
                                    )
                                    .await?;
                                tx.wrote(n)?;
                                BlobState::New
                            } else {
                                BlobState::Complete
                            }
                        }
                        // Stored again, or completed, since we looked: look again.
                        _ => return Ok(None),
                    }
                } else {
                    BlobState::Incomplete
                };
                touch_blob(&mut tx, owner, sha).await?;
                let parts = part_count(&mut tx, owner, sha).await?;
                Ok::<_, StorageError>(Some((BlobBegun { state, parts }, gone)))
            }
            .await)?;
            if let Some((begun, gone)) = done {
                self.remove_objects(owner, sha, &gone).await;
                return Ok(begun);
            }
        }
        Err(keeps_changing(sha))
    }

    async fn put_blob_part(
        &self,
        owner: &Owner,
        sha256: &BlobHash,
        index: u64,
        data: Vec<u8>,
    ) -> StorageResult<u64> {
        let (owner, sha) = (owner.as_str(), sha256.as_str());
        if i64::try_from(index).is_err() {
            return Err(StorageError::invalid("no part is that far"));
        }
        let open = |blob: Option<Blob>| match blob {
            None => Err(not_begun(sha)),
            Some(blob) if blob.complete => {
                Err(StorageError::invalid(format!("blob {sha} is complete")))
            }
            Some(_) => Ok(()),
        };
        // Refused before the bytes are written.
        open(self.blob_and_parts(owner, sha).await?.map(|(blob, _)| blob))?;
        let object = self.write_object(owner, sha, &data).await?;
        let (count, gone) = transact!(self, Mode::Write(owner), |tx| async {
            open(blob(&mut tx, owner, sha).await?)?;
            let replaced = tx
                .opt(
                    "read a part",
                    "SELECT object FROM blob_parts \
                     WHERE owner_id = $1 AND sha256 = $2 AND idx = $3",
                    &[
                        (&owner, Type::TEXT),
                        (&sha, Type::TEXT),
                        (&bigint(index), Type::INT8),
                    ],
                )
                .await?;
            let replaced: Option<String> = replaced.map(|row| column(&row, 0)).transpose()?;
            put_part_row(&mut tx, owner, sha, index, data.len(), &object).await?;
            touch_blob(&mut tx, owner, sha).await?;
            let count = part_count(&mut tx, owner, sha).await?;
            Ok::<_, StorageError>((count, replaced))
        }
        .await)?;
        self.remove_objects(owner, sha, gone.as_slice()).await;
        Ok(count)
    }

    async fn commit_blob(&self, owner: &Owner, sha256: &BlobHash) -> StorageResult<u64> {
        let (owner, sha) = (owner.as_str(), sha256.as_str());
        for _ in 0..RETRIES {
            let Some((blob_row, have)) = self.blob_and_parts(owner, sha).await? else {
                return Err(not_begun(sha));
            };
            let size = blob_row.size;
            if blob_row.complete {
                return if self.intact(owner, sha, size, &have).await? {
                    Ok(size)
                } else {
                    Err(StorageError::blob_missing(sha))
                };
            }
            if have.iter().enumerate().any(|(i, p)| p.idx != i as u64) {
                return Err(mismatch(format!("the parts of {sha} have a gap")));
            }
            let total = have.iter().map(|p| p.size).sum::<u64>();
            if total != size {
                return Err(mismatch(format!("{sha}: {total} bytes, declared {size}")));
            }
            let hashed = objects(&have);
            if self.hash_parts(owner, sha, &have).await?.as_deref() != Some(sha) {
                // A part replaced while it was read - by the same bytes, sent again - is no
                // mismatch: only the parts that still stand are judged.
                match self.blob_and_parts(owner, sha).await? {
                    Some((now, parts)) if !now.complete && objects(&parts) == hashed => {
                        return Err(mismatch(format!("the parts do not hash to {sha}")));
                    }
                    _ => continue,
                }
            }
            // Complete only what was hashed: a part written meanwhile has another object.
            let done: Settled<u64> = transact!(self, Mode::Write(owner), |tx| async {
                let now = parts(&mut tx, owner, sha).await?;
                let open = blob(&mut tx, owner, sha)
                    .await?
                    .is_some_and(|b| !b.complete && b.size == size);
                if !open || objects(&now) != hashed {
                    return Ok(None);
                }
                let n = tx
                    .exec(
                        "complete a blob",
                        "UPDATE blobs SET complete = true, \
                         last_touched = GREATEST(last_touched, $3) \
                         WHERE owner_id = $1 AND sha256 = $2",
                        &[
                            (&owner, Type::TEXT),
                            (&sha, Type::TEXT),
                            (&tx.now.get(), Type::INT8),
                        ],
                    )
                    .await?;
                tx.wrote(n)?;
                Ok::<_, StorageError>(Some((size, Vec::new())))
            }
            .await)?;
            if let Some((size, _)) = done {
                return Ok(size);
            }
        }
        Err(keeps_changing(sha))
    }

    async fn put_blob(&self, owner: &Owner, data: Vec<u8>) -> StorageResult<StoredBlob> {
        let (data, sha256) = hashing(data.len(), move || {
            let sha256 = BlobHash::of(&data);
            (data, sha256)
        })
        .await?;
        let (owner, sha) = (owner.as_str(), sha256.as_str());
        let size = data.len() as u64;
        for _ in 0..RETRIES {
            let present = self.holds(owner, sha).await?;
            let object = if present {
                None
            } else {
                Some(self.write_object(owner, sha, &data).await?)
            };
            let done: Settled<()> = transact!(self, Mode::Write(owner), |tx| async {
                let have = blob(&mut tx, owner, sha).await?;
                if have.is_some_and(|b| b.complete) && present {
                    touch_blob(&mut tx, owner, sha).await?;
                    return Ok(Some(((), Vec::new())));
                }
                let Some(object) = &object else {
                    // It went away since we looked: write the bytes.
                    return Ok(None);
                };
                // A set that is not complete, or damaged, is made whole from these bytes.
                let gone = drop_parts(&mut tx, owner, sha).await?;
                let n = tx
                    .exec(
                        "store a blob",
                        "INSERT INTO blobs AS b (owner_id, sha256, size, complete, created_at, \
                         last_touched) VALUES ($1, $2, $3, true, $4, $4) \
                         ON CONFLICT (owner_id, sha256) DO UPDATE SET size = EXCLUDED.size, \
                         complete = true, \
                         last_touched = GREATEST(b.last_touched, EXCLUDED.last_touched)",
                        &[
                            (&owner, Type::TEXT),
                            (&sha, Type::TEXT),
                            (&bigint(size), Type::INT8),
                            (&tx.now.get(), Type::INT8),
                        ],
                    )
                    .await?;
                tx.wrote(n)?;
                put_part_row(&mut tx, owner, sha, 0, data.len(), object).await?;
                Ok::<_, StorageError>(Some(((), gone)))
            }
            .await)?;
            if let Some(((), gone)) = done {
                self.remove_objects(owner, sha, &gone).await;
                return Ok(StoredBlob { sha256, size });
            }
        }
        Err(keeps_changing(sha))
    }

    async fn get_blob(
        &self,
        owner: &Owner,
        sha256: &BlobHash,
        offset: u64,
        length: Option<u64>,
    ) -> StorageResult<Option<BlobBytes>> {
        let (owner, sha) = (owner.as_str(), sha256.as_str());
        // Twice: the collector may take the blob between the catalogue and the bytes.
        for _ in 0..2 {
            let Some((blob, parts)) = self.blob_and_parts(owner, sha).await? else {
                return Ok(None);
            };
            if !blob.complete {
                return Ok(None);
            }
            if !self.intact(owner, sha, blob.size, &parts).await? {
                continue;
            }
            let from = offset.min(blob.size);
            let to = length.map_or(blob.size, |n| from.saturating_add(n).min(blob.size));
            if let Some(data) = self.range(owner, sha, &parts, from, to).await? {
                return Ok(Some(BlobBytes {
                    data,
                    size: blob.size,
                }));
            }
        }
        Err(StorageError::blob_missing(sha))
    }

    async fn has_blob(&self, owner: &Owner, sha256: &BlobHash) -> StorageResult<bool> {
        self.holds(owner.as_str(), sha256.as_str()).await
    }

    async fn collect_blobs(&self, owner: &Owner) -> StorageResult<Vec<BlobHash>> {
        let owner = owner.as_str();
        let removed: Vec<(String, Vec<String>)> =
            transact!(self, Mode::Write(owner), |tx| async {
                let rows = tx
                    .query(
                        "look for unused blobs",
                        "SELECT b.sha256 FROM blobs b WHERE b.owner_id = $1 \
                         AND $2 - b.last_touched > $3 AND NOT EXISTS (SELECT 1 FROM blob_refs r \
                         WHERE r.owner_id = b.owner_id AND r.sha256 = b.sha256) ORDER BY b.sha256",
                        &[
                            (&owner, Type::TEXT),
                            (&tx.now.get(), Type::INT8),
                            (&BLOB_GRACE_MS, Type::INT8),
                        ],
                    )
                    .await?;
                let mut removed = Vec::new();
                for row in &rows {
                    let sha: String = column(row, 0)?;
                    let gone = drop_parts(&mut tx, owner, &sha).await?;
                    let n = tx
                        .exec(
                            "remove a blob",
                            "DELETE FROM blobs WHERE owner_id = $1 AND sha256 = $2",
                            &[(&owner, Type::TEXT), (&sha, Type::TEXT)],
                        )
                        .await?;
                    tx.wrote(n)?;
                    removed.push((sha, gone));
                }
                Ok::<_, StorageError>(removed)
            }
            .await)?;
        for (sha, gone) in &removed {
            self.remove_objects(owner, sha, gone).await;
        }
        // The blobs are gone whatever the byte store says now: what stays is swept next time.
        if let (Err(e), Some(log)) = (self.sweep(owner).await, &self.logger) {
            log(
                "warn",
                &format!("storage: orphans not all removed: {}", e.message),
            );
        }
        removed
            .into_iter()
            .map(|(sha, _)| BlobHash::new(sha))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn many_bytes_are_hashed_off_the_runtime() {
        let here = || std::thread::current().id();
        let at = |len| hashing(len, here);
        assert_eq!(at(HASHED_IN_PLACE).await.unwrap(), here());
        assert_ne!(at(HASHED_IN_PLACE + 1).await.unwrap(), here());
    }
}
