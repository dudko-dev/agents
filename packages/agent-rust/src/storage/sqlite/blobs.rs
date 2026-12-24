//! The byte store: a blob's row, its references and its files.

use super::super::*;
use super::blob_files::BlobFiles;
use super::db::*;
use rusqlite::{Connection, params};
use sha2::{Digest, Sha256};
use std::fmt::Write as _;

struct Row {
    size: u64,
    complete: bool,
}

fn row(db: &Connection, owner: &str, sha256: &str) -> StorageResult<Option<Row>> {
    one(
        db,
        "SELECT size, complete FROM blobs WHERE owner_id = ?1 AND sha256 = ?2",
        [owner, sha256],
        |r| {
            Ok(Row {
                size: number_at(r, 0)?,
                complete: r.get(1)?,
            })
        },
    )
}

/// The row of a blob that was begun.
fn begun(db: &Connection, owner: &str, sha256: &str) -> StorageResult<Row> {
    row(db, owner, sha256)?.ok_or_else(|| {
        StorageError::new(ErrorCode::NotFound, format!("blob {sha256} was not begun"))
    })
}

/// Make `complete` and `lastTouched` say the blob was used now.
fn set_complete(tx: &mut Tx<'_>, owner: &str, sha256: &str, complete: bool) -> StorageResult<()> {
    tx.write_row(
        "UPDATE blobs SET complete = ?3, last_touched = MAX(last_touched, ?4) \
         WHERE owner_id = ?1 AND sha256 = ?2",
        params![owner, sha256, complete, tx.now.get()],
    )
}

/// Count the rows of the parts there are: a part is a row of the model, kept here as a file.
fn count_parts(tx: &mut Tx<'_>, owner: &str, sha256: &str) -> StorageResult<()> {
    for _ in tx.files.parts(owner, sha256)? {
        tx.rows.row()?;
    }
    Ok(())
}

pub(super) fn begin_blob(
    tx: &mut Tx<'_>,
    owner: &Owner,
    sha256: &BlobHash,
    size: u64,
) -> StorageResult<BlobBegun> {
    let (owner, sha256) = (owner.as_str(), sha256.as_str());
    let new = BlobBegun {
        state: BlobState::New,
        parts: 0,
    };
    if let Some(blob) = row(tx.db, owner, sha256)? {
        if blob.size != size {
            return Err(StorageError::invalid(format!(
                "{sha256} was begun with size {}",
                blob.size
            )));
        }
        if blob.complete && !tx.files.intact(owner, sha256, size)? {
            // Its files are gone or cut: the upload starts again.
            count_parts(tx, owner, sha256)?;
            set_complete(tx, owner, sha256, false)?;
            tx.files.delete_blob(owner, sha256)?;
            return Ok(new);
        }
        tx.touch_blob(owner, sha256)?;
        let state = if blob.complete {
            BlobState::Complete
        } else {
            BlobState::Incomplete
        };
        let parts = tx.files.parts(owner, sha256)?.len() as u64;
        return Ok(BlobBegun { state, parts });
    }
    tx.write_row(
        "INSERT INTO blobs (owner_id, sha256, size, complete, created_at, last_touched) \
         VALUES (?1, ?2, ?3, 0, ?4, ?4)",
        params![owner, sha256, integer("size", size)?, tx.now.get()],
    )?;
    // What a crashed upload left under this name is not part of this one.
    tx.files.delete_blob(owner, sha256)?;
    Ok(new)
}

pub(super) fn put_blob_part(
    tx: &mut Tx<'_>,
    owner: &Owner,
    sha256: &BlobHash,
    index: u64,
    data: &[u8],
) -> StorageResult<u64> {
    let (owner, sha256) = (owner.as_str(), sha256.as_str());
    if begun(tx.db, owner, sha256)?.complete {
        return Err(StorageError::invalid(format!("blob {sha256} is complete")));
    }
    // A part's file name holds at most 16 digits.
    if index >= 10_000_000_000_000_000 {
        return Err(StorageError::invalid("index is too large"));
    }
    let parts = tx.files.parts(owner, sha256)?;
    tx.rows.row()?;
    tx.touch_blob(owner, sha256)?;
    // The file after the rows: a crash before them leaves none.
    tx.files.write_part(owner, sha256, index, data)?;
    let had = parts.iter().any(|(i, _)| *i == index);
    Ok(parts.len() as u64 + u64::from(!had))
}

/// The hash and the length of a blob's parts, read one at a time.
fn digest(
    files: &BlobFiles,
    owner: &str,
    sha256: &str,
    parts: &[(u64, u64)],
) -> StorageResult<(String, u64)> {
    let mut hash = Sha256::new();
    let mut length = 0;
    for (index, _) in parts {
        let data = files.read_part(owner, sha256, *index)?;
        length += data.len() as u64;
        hash.update(data);
    }
    let mut hex = String::with_capacity(64);
    for b in hash.finalize() {
        let _ = write!(hex, "{b:02x}");
    }
    Ok((hex, length))
}

pub(super) fn commit_blob(tx: &mut Tx<'_>, owner: &Owner, sha256: &BlobHash) -> StorageResult<u64> {
    let (owner, sha256) = (owner.as_str(), sha256.as_str());
    let blob = begun(tx.db, owner, sha256)?;
    if blob.complete {
        return Ok(blob.size);
    }
    let refuse = |why: String| Err(StorageError::new(ErrorCode::BlobMismatch, why));
    let parts = tx.files.parts(owner, sha256)?;
    if parts.iter().zip(0..).any(|((index, _), n)| *index != n) {
        return refuse(format!("the parts of {sha256} have a gap"));
    }
    let (hex, length) = digest(tx.files, owner, sha256, &parts)?;
    if length != blob.size {
        return refuse(format!("{sha256}: {length} bytes, declared {}", blob.size));
    }
    if hex != sha256 {
        return refuse(format!("the parts do not hash to {sha256}"));
    }
    set_complete(tx, owner, sha256, true)?;
    Ok(blob.size)
}

pub(super) fn put_blob(tx: &mut Tx<'_>, owner: &Owner, data: &[u8]) -> StorageResult<StoredBlob> {
    let sha256 = BlobHash::of(data);
    let (o, sha) = (owner.as_str(), sha256.as_str());
    let size = data.len() as u64;
    let have = row(tx.db, o, sha)?;
    if have.is_some_and(|b| b.complete) && tx.files.intact(o, sha, size)? {
        tx.touch_blob(o, sha)?;
        return Ok(StoredBlob { sha256, size });
    }
    // A set that is not whole is made whole from these bytes.
    count_parts(tx, o, sha)?;
    tx.write_row(
        "INSERT INTO blobs (owner_id, sha256, size, complete, created_at, last_touched) \
         VALUES (?1, ?2, ?3, 1, ?4, ?4) ON CONFLICT (owner_id, sha256) DO UPDATE SET \
         size = excluded.size, complete = 1, \
         last_touched = MAX(last_touched, excluded.last_touched)",
        params![o, sha, integer("size", size)?, tx.now.get()],
    )?;
    tx.rows.row()?;
    tx.files.replace(o, sha, data)?;
    Ok(StoredBlob { sha256, size })
}

pub(super) fn get_blob(
    db: &Connection,
    files: &BlobFiles,
    owner: &Owner,
    sha256: &BlobHash,
    offset: u64,
    length: Option<u64>,
) -> StorageResult<Option<BlobBytes>> {
    let (owner, sha256) = (owner.as_str(), sha256.as_str());
    let Some(blob) = row(db, owner, sha256)?.filter(|b| b.complete) else {
        return Ok(None);
    };
    // Never empty or cut bytes for a blob whose files are not all there.
    let data = files
        .read(owner, sha256, blob.size, offset, length)?
        .ok_or_else(|| {
            StorageError::new(
                ErrorCode::BlobMissing,
                format!("the bytes of blob {sha256} are not all there"),
            )
        })?;
    Ok(Some(BlobBytes {
        data,
        size: blob.size,
    }))
}

pub(super) fn has_blob(
    db: &Connection,
    files: &BlobFiles,
    owner: &Owner,
    sha256: &BlobHash,
) -> StorageResult<bool> {
    Ok(complete_blob(db, files, owner.as_str(), sha256.as_str())?.is_some())
}

pub(super) fn collect_blobs(tx: &mut Tx<'_>, owner: &Owner) -> StorageResult<Vec<BlobHash>> {
    let owner = owner.as_str();
    let unused: Vec<String> = all(
        tx.db,
        "SELECT sha256 FROM blobs WHERE owner_id = ?1 AND ?2 - last_touched > ?3 \
         AND NOT EXISTS (SELECT 1 FROM blob_refs r \
         WHERE r.owner_id = blobs.owner_id AND r.sha256 = blobs.sha256) ORDER BY sha256",
        params![owner, tx.now.get(), BLOB_GRACE_MS],
        |r| r.get(0),
    )?;
    for sha256 in &unused {
        count_parts(tx, owner, sha256)?;
        tx.write_row(
            "DELETE FROM blobs WHERE owner_id = ?1 AND sha256 = ?2",
            [owner, sha256.as_str()],
        )?;
    }
    // The files go once the rows are gone for good.
    tx.sweep = Some(owner.to_string());
    unused.into_iter().map(BlobHash::new).collect()
}

#[cfg(test)]
mod tests {
    use super::super::db::Core;
    use super::*;
    use crate::storage::conformance::CrashPoint;
    use std::time::Duration;

    /// `blobs.put` over an unfinished upload, on a disk that is full.
    #[test]
    fn guard_a_put_that_fails_leaves_the_parts_of_an_upload() {
        let dir = std::env::temp_dir().join(format!("dudko-put-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut core = Core::open(
            dir.join("store.db"),
            dir.join("blobs"),
            Duration::from_secs(5),
            Clock::system(),
            CrashPoint::default(),
            Notifier::default(),
        )
        .unwrap();
        let (owner, sha256) = (Owner::local(), BlobHash::of(b"whole"));
        core.write(|tx| begin_blob(tx, &owner, &sha256, 5)).unwrap();
        core.write(|tx| put_blob_part(tx, &owner, &sha256, 0, b"wh"))
            .unwrap();
        core.files.write_file = |_, _| Err(std::io::Error::other("no space"));
        assert!(core.write(|tx| put_blob(tx, &owner, b"whole")).is_err());
        let parts = core.files.parts(owner.as_str(), sha256.as_str()).unwrap();
        assert_eq!(parts, [(0, 2)]);
        drop(core);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
