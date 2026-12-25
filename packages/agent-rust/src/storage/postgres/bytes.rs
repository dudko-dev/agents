//! Where the bytes of blobs are kept: objects written once, never changed. The database says
//! which object holds which part, so a transaction that does not commit leaves only objects no
//! row names, and the collector removes those.

use async_trait::async_trait;
use std::collections::HashMap;
use std::fmt;
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

/// One object. Every part is safe as a segment of a path or a key: lower case hex, digits, `-`.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct ObjectName {
    /// The id of the store the object belongs to, made at its migration: stores that share a
    /// byte store share no object, and none collects another's.
    pub store: String,
    /// The SHA-256 (hex) of the owner's id: an owner's id itself may hold anything, and file
    /// systems that ignore case would mix two owners up.
    pub owner: String,
    /// The blob.
    pub sha256: String,
    /// The object among the blob's.
    pub name: String,
}

/// Why the byte store failed. Holds no secret and no stored bytes.
#[derive(Clone, Debug, thiserror::Error)]
#[error("{0}")]
pub struct ByteStoreError(pub String);

/// A byte store of the Postgres backend: a directory ([`FsByteStore`]) or an S3 bucket
/// ([`S3ByteStore`](super::S3ByteStore)). The collector removes the objects under a store's id
/// that the store's database does not name. Several stores (schemas, databases) may share a byte
/// store, each under its own id - but a RESTORED or cloned copy of a database has the same id as
/// its source: give such a copy a byte store of its own.
#[async_trait]
pub trait ByteStore: Send + Sync + fmt::Debug {
    /// Make the object with these bytes, durable when this returns.
    async fn write(&self, object: &ObjectName, data: &[u8]) -> Result<(), ByteStoreError>;

    /// Up to `length` bytes from `offset`; `None`: there is no such object.
    async fn read(
        &self,
        object: &ObjectName,
        offset: u64,
        length: u64,
    ) -> Result<Option<Vec<u8>>, ByteStoreError>;

    /// The sizes of one blob's objects, by name.
    async fn sizes(
        &self,
        store: &str,
        owner: &str,
        sha256: &str,
    ) -> Result<HashMap<String, u64>, ByteStoreError>;

    /// The size of one object; `None`: there is no such object. By default from
    /// [`sizes`](Self::sizes): a byte store that can ask for one object alone does that.
    async fn size(&self, object: &ObjectName) -> Result<Option<u64>, ByteStoreError> {
        let sizes = self
            .sizes(&object.store, &object.owner, &object.sha256)
            .await?;
        Ok(sizes.get(&object.name).copied())
    }

    /// Remove the object; one that is not there is removed already.
    async fn remove(&self, object: &ObjectName) -> Result<(), ByteStoreError>;

    /// Every object of one owner in one store.
    async fn list(&self, store: &str, owner: &str) -> Result<Vec<ObjectName>, ByteStoreError>;
}

/// The bytes as files: `<root>/<store>/<owner>/<sha256>/<name>`, readable by this user only
/// (Unix).
#[derive(Clone)]
pub struct FsByteStore {
    root: PathBuf,
}

impl fmt::Debug for FsByteStore {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("FsByteStore")
    }
}

fn failed(op: &str, error: &io::Error) -> ByteStoreError {
    // The kind only: a message may hold a path.
    ByteStoreError(format!("byte store: {op}: {}", error.kind()))
}

/// A part of a name, as long as it cannot lead out of its directory.
pub(super) fn segment(part: &str) -> io::Result<&str> {
    let safe = !part.is_empty()
        && part
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    if safe {
        Ok(part)
    } else {
        Err(io::ErrorKind::InvalidInput.into())
    }
}

/// `Ok(None)` for what is not there.
fn absent<T>(result: io::Result<T>) -> io::Result<Option<T>> {
    match result {
        Ok(value) => Ok(Some(value)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

fn make_dirs(path: &Path) -> io::Result<()> {
    let mut builder = std::fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(path)
}

/// Make the names in a directory durable.
fn sync_dir(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    std::fs::File::open(path)?.sync_all()?;
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

fn entries(dir: &Path) -> io::Result<Vec<(String, std::fs::DirEntry)>> {
    let Some(read) = absent(std::fs::read_dir(dir))? else {
        return Ok(Vec::new());
    };
    let mut found = Vec::new();
    for entry in read {
        let entry = entry?;
        if let Ok(name) = entry.file_name().into_string() {
            found.push((name, entry));
        }
    }
    Ok(found)
}

impl FsByteStore {
    /// The directory is made when the first object is.
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    fn owner_dir(&self, store: &str, owner: &str) -> io::Result<PathBuf> {
        Ok(self.root.join(segment(store)?).join(segment(owner)?))
    }

    fn blob_dir(&self, store: &str, owner: &str, sha256: &str) -> io::Result<PathBuf> {
        Ok(self.owner_dir(store, owner)?.join(segment(sha256)?))
    }

    fn path(&self, object: &ObjectName) -> io::Result<PathBuf> {
        Ok(self
            .blob_dir(&object.store, &object.owner, &object.sha256)?
            .join(segment(&object.name)?))
    }

    async fn blocking<T: Send + 'static>(
        &self,
        op: &'static str,
        work: impl FnOnce(&FsByteStore) -> io::Result<T> + Send + 'static,
    ) -> Result<T, ByteStoreError> {
        let store = self.clone();
        tokio::task::spawn_blocking(move || work(&store))
            .await
            .map_err(|_| ByteStoreError(format!("byte store: {op} did not finish")))?
            .map_err(|e| failed(op, &e))
    }
}

#[async_trait]
impl ByteStore for FsByteStore {
    async fn write(&self, object: &ObjectName, data: &[u8]) -> Result<(), ByteStoreError> {
        let (object, data) = (object.clone(), data.to_vec());
        self.blocking("write", move |store| {
            let dir = store.blob_dir(&object.store, &object.owner, &object.sha256)?;
            let path = dir.join(segment(&object.name)?);
            let mut options = std::fs::OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
            // A listing may take the directory away between making it and writing into it.
            let mut tries = 0;
            let mut file = loop {
                make_dirs(&dir)?;
                match options.open(&path) {
                    Err(e) if e.kind() == io::ErrorKind::NotFound && tries < 3 => tries += 1,
                    opened => break opened?,
                }
            };
            file.write_all(&data)?;
            file.sync_all()?;
            // The file's name, and the names of the directories that may be new.
            for dir in dir.ancestors().take(4) {
                sync_dir(dir)?;
            }
            Ok(())
        })
        .await
    }

    async fn read(
        &self,
        object: &ObjectName,
        offset: u64,
        length: u64,
    ) -> Result<Option<Vec<u8>>, ByteStoreError> {
        let object = object.clone();
        self.blocking("read", move |store| {
            let Some(mut file) = absent(std::fs::File::open(store.path(&object)?))? else {
                return Ok(None);
            };
            file.seek(SeekFrom::Start(offset))?;
            let mut data = Vec::new();
            file.take(length).read_to_end(&mut data)?;
            Ok(Some(data))
        })
        .await
    }

    async fn sizes(
        &self,
        store: &str,
        owner: &str,
        sha256: &str,
    ) -> Result<HashMap<String, u64>, ByteStoreError> {
        let (id, owner, sha256) = (store.to_string(), owner.to_string(), sha256.to_string());
        self.blocking("list", move |store| {
            let mut sizes = HashMap::new();
            for (name, entry) in entries(&store.blob_dir(&id, &owner, &sha256)?)? {
                if let Some(meta) = absent(entry.metadata())? {
                    sizes.insert(name, meta.len());
                }
            }
            Ok(sizes)
        })
        .await
    }

    async fn remove(&self, object: &ObjectName) -> Result<(), ByteStoreError> {
        let object = object.clone();
        self.blocking("remove", move |store| {
            absent(std::fs::remove_file(store.path(&object)?))?;
            Ok(())
        })
        .await
    }

    async fn list(&self, store: &str, owner: &str) -> Result<Vec<ObjectName>, ByteStoreError> {
        let (id, owner) = (store.to_string(), owner.to_string());
        self.blocking("list", move |store| {
            let mut found = Vec::new();
            for (sha256, blob) in entries(&store.owner_dir(&id, &owner)?)? {
                // What this store did not make is passed over, as is a directory that cannot be
                // read: one of them must not end the collecting of the rest.
                if segment(&sha256).is_err() || !blob.file_type().is_ok_and(|t| t.is_dir()) {
                    continue;
                }
                let Ok(objects) = entries(&blob.path()) else {
                    continue;
                };
                if objects.is_empty() {
                    // It fails when an object arrives meanwhile, which is right.
                    let _ = std::fs::remove_dir(blob.path());
                }
                for (name, object) in objects {
                    if segment(&name).is_err() || !object.file_type().is_ok_and(|t| t.is_file()) {
                        continue;
                    }
                    found.push(ObjectName {
                        store: id.clone(),
                        owner: owner.clone(),
                        sha256: sha256.clone(),
                        name,
                    });
                }
            }
            Ok(found)
        })
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn object(owner: &str, sha256: &str, name: &str) -> ObjectName {
        ObjectName {
            store: "s".into(),
            owner: owner.into(),
            sha256: sha256.into(),
            name: name.into(),
        }
    }

    fn root() -> PathBuf {
        let name = format!("agent-rust-bytes-{}", uuid::Uuid::new_v4().simple());
        std::env::temp_dir().join(name)
    }

    #[tokio::test]
    async fn guard_no_part_of_a_name_leads_out_of_its_directory() {
        let root = root();
        let store = FsByteStore::new(root.join("store"));
        for bad in ["", ".", "..", "a/b", "../x", "a\\b", "A", "a.b", "a\u{0}"] {
            assert!(segment(bad).is_err(), "{bad:?}");
            for named in [
                object(bad, "ab", "1"),
                object("ab", bad, "1"),
                object("ab", "cd", bad),
            ] {
                assert!(store.write(&named, b"x").await.is_err(), "{named:?}");
                assert!(store.read(&named, 0, 1).await.is_err(), "{named:?}");
                assert!(store.remove(&named).await.is_err(), "{named:?}");
            }
            let elsewhere = ObjectName {
                store: bad.into(),
                ..object("ab", "cd", "1")
            };
            assert!(store.write(&elsewhere, b"x").await.is_err(), "{bad:?}");
            assert!(store.list("s", bad).await.is_err(), "{bad:?}");
            assert!(store.list(bad, "ab").await.is_err(), "{bad:?}");
            assert!(store.sizes("s", bad, "ab").await.is_err(), "{bad:?}");
            assert!(store.sizes(bad, "ab", "cd").await.is_err(), "{bad:?}");
        }
        assert!(!root.join("x").exists());
        let _ = std::fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn an_object_is_written_once_read_by_range_listed_and_removed() {
        let root = root();
        let store = FsByteStore::new(&root);
        let one = object("aa", "bb", "1-x");
        store.write(&one, b"hello").await.unwrap();
        // Never rewritten.
        assert!(store.write(&one, b"other").await.is_err());
        assert_eq!(store.read(&one, 1, 3).await.unwrap().unwrap(), b"ell");
        assert_eq!(store.read(&one, 4, 10).await.unwrap().unwrap(), b"o");
        assert_eq!(store.read(&one, 9, 1).await.unwrap().unwrap(), b"");
        let sizes = store.sizes("s", "aa", "bb").await.unwrap();
        assert_eq!(sizes.get("1-x"), Some(&5));
        // A file or a directory this store did not make ends no listing.
        std::fs::write(root.join("s/aa/stray"), b"x").unwrap();
        std::fs::create_dir(root.join("s/aa/bb/2-dir")).unwrap();
        std::fs::write(root.join("s/aa/bb/3.tmp"), b"x").unwrap();
        assert_eq!(store.list("s", "aa").await.unwrap(), vec![one.clone()]);
        assert!(store.list("s", "cc").await.unwrap().is_empty());
        assert!(store.list("t", "aa").await.unwrap().is_empty());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |path: &Path| std::fs::metadata(path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode(&root.join("s/aa/bb/1-x")), 0o600);
            assert_eq!(mode(&root.join("s")), 0o700);
            assert_eq!(mode(&root.join("s/aa")), 0o700);
            assert_eq!(mode(&root.join("s/aa/bb")), 0o700);
        }
        store.remove(&one).await.unwrap();
        store.remove(&one).await.unwrap();
        assert!(store.read(&one, 0, 1).await.unwrap().is_none());
        std::fs::remove_dir(root.join("s/aa/bb/2-dir")).unwrap();
        std::fs::remove_file(root.join("s/aa/bb/3.tmp")).unwrap();
        assert!(store.sizes("s", "aa", "bb").await.unwrap().is_empty());
        let _ = std::fs::remove_dir_all(root);
    }
}
