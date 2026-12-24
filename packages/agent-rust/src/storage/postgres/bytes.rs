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
/// ([`S3ByteStore`](super::S3ByteStore)). One byte store belongs to ONE database: the collector
/// removes the objects of an owner that the database does not name.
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
        owner: &str,
        sha256: &str,
    ) -> Result<HashMap<String, u64>, ByteStoreError>;

    /// Remove the object; one that is not there is removed already.
    async fn remove(&self, object: &ObjectName) -> Result<(), ByteStoreError>;

    /// Every object of one owner.
    async fn list(&self, owner: &str) -> Result<Vec<ObjectName>, ByteStoreError>;
}

/// The bytes as files: `<root>/<owner>/<sha256>/<name>`, readable by this user only (Unix).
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

    fn blob_dir(&self, owner: &str, sha256: &str) -> io::Result<PathBuf> {
        Ok(self.root.join(segment(owner)?).join(segment(sha256)?))
    }

    fn path(&self, object: &ObjectName) -> io::Result<PathBuf> {
        Ok(self
            .blob_dir(&object.owner, &object.sha256)?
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
            let dir = store.blob_dir(&object.owner, &object.sha256)?;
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
            for dir in dir.ancestors().take(3) {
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
        owner: &str,
        sha256: &str,
    ) -> Result<HashMap<String, u64>, ByteStoreError> {
        let (owner, sha256) = (owner.to_string(), sha256.to_string());
        self.blocking("list", move |store| {
            let mut sizes = HashMap::new();
            for (name, entry) in entries(&store.blob_dir(&owner, &sha256)?)? {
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

    async fn list(&self, owner: &str) -> Result<Vec<ObjectName>, ByteStoreError> {
        let owner = owner.to_string();
        self.blocking("list", move |store| {
            let mut found = Vec::new();
            for (sha256, blob) in entries(&store.root.join(segment(&owner)?))? {
                let objects = entries(&blob.path())?;
                if objects.is_empty() {
                    // It fails when an object arrives meanwhile, which is right.
                    let _ = std::fs::remove_dir(blob.path());
                }
                for (name, _) in objects {
                    found.push(ObjectName {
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
            assert!(store.list(bad).await.is_err(), "{bad:?}");
            assert!(store.sizes(bad, "ab").await.is_err(), "{bad:?}");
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
        let sizes = store.sizes("aa", "bb").await.unwrap();
        assert_eq!(sizes.get("1-x"), Some(&5));
        assert_eq!(store.list("aa").await.unwrap(), vec![one.clone()]);
        assert!(store.list("cc").await.unwrap().is_empty());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |path: &Path| std::fs::metadata(path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode(&root.join("aa/bb/1-x")), 0o600);
            assert_eq!(mode(&root.join("aa")), 0o700);
            assert_eq!(mode(&root.join("aa/bb")), 0o700);
        }
        store.remove(&one).await.unwrap();
        store.remove(&one).await.unwrap();
        assert!(store.read(&one, 0, 1).await.unwrap().is_none());
        assert!(store.sizes("aa", "bb").await.unwrap().is_empty());
        let _ = std::fs::remove_dir_all(root);
    }
}
