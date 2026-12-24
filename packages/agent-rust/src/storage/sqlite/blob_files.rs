//! Blobs' bytes on disk, laid out as the Dart store lays them out:
//! `<root>/o-<hash of the owner>/<sha[0..2]>/<sha>/<index>.part`.
//!
//! A part is durable before the transaction that names it commits: written to a temporary file,
//! flushed, renamed, and the directory flushed - and the parent of every directory the write made.

use super::super::error::StorageResult;
use super::db::io_error;
use sha2::{Digest, Sha256};
use std::fmt::Write as _;
use std::fs::{self, File};
use std::io::{self, ErrorKind, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

pub(super) struct BlobFiles {
    root: PathBuf,
    /// Flush a directory: the names in it are on the disk. A test counts the calls.
    sync_dir: fn(&Path) -> io::Result<()>,
    /// Write a file and flush it. A test fails it, as a full disk would.
    pub(super) write_file: fn(&Path, &[u8]) -> io::Result<()>,
}

fn write_flushed(path: &Path, data: &[u8]) -> io::Result<()> {
    let mut file = File::create(path)?;
    file.write_all(data)?;
    file.sync_all()
}

fn flush_directory(dir: &Path) -> io::Result<()> {
    // Windows cannot open a directory as a file, and NTFS journals a rename.
    #[cfg(unix)]
    File::open(dir)?.sync_all()?;
    #[cfg(not(unix))]
    let _ = dir;
    Ok(())
}

/// `<index>.part`, the index written without leading zeros.
fn part_index(name: &str) -> Option<u64> {
    let digits = name.strip_suffix(".part")?;
    if digits.is_empty()
        || digits.len() > 16
        || !digits.bytes().all(|b| b.is_ascii_digit())
        || (digits.len() > 1 && digits.starts_with('0'))
    {
        return None;
    }
    digits.parse().ok()
}

/// `<index>.tmp-<process>`: a write that did not finish.
fn is_temporary(name: &str) -> bool {
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    name.split_once(".tmp-")
        .is_some_and(|(index, process)| digits(index) && digits(process))
}

/// The names in a directory; none when it is not there.
fn names(dir: &Path) -> io::Result<Vec<String>> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    let mut names = Vec::new();
    for entry in entries {
        if let Ok(name) = entry?.file_name().into_string() {
            names.push(name);
        }
    }
    Ok(names)
}

fn gone_is_fine(result: io::Result<()>) -> io::Result<()> {
    match result {
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

impl BlobFiles {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            sync_dir: flush_directory,
            write_file: write_flushed,
        }
    }

    fn owner_dir(&self, owner: &str) -> PathBuf {
        let mut name = String::from("o-");
        for b in &Sha256::digest(owner.as_bytes())[..16] {
            let _ = write!(name, "{b:02x}");
        }
        self.root.join(name)
    }

    /// `sha256` is a blob's name: 64 hex digits, checked where it came from.
    fn dir(&self, owner: &str, sha256: &str) -> PathBuf {
        let shard = sha256.get(..2).unwrap_or(sha256);
        self.owner_dir(owner).join(shard).join(sha256)
    }

    fn part(&self, owner: &str, sha256: &str, index: u64) -> PathBuf {
        self.dir(owner, sha256).join(format!("{index}.part"))
    }

    /// The parts there are, `(index, length)`, in order.
    pub fn parts(&self, owner: &str, sha256: &str) -> StorageResult<Vec<(u64, u64)>> {
        let dir = self.dir(owner, sha256);
        let mut parts = Vec::new();
        for name in names(&dir).map_err(io_error)? {
            let Some(index) = part_index(&name) else {
                continue;
            };
            match fs::metadata(dir.join(&name)) {
                Ok(file) => parts.push((index, file.len())),
                Err(e) if e.kind() == ErrorKind::NotFound => {}
                Err(e) => return Err(io_error(e)),
            }
        }
        parts.sort_unstable();
        Ok(parts)
    }

    /// Whether the files are what a blob of this size is: parts 0..n-1, together `size` bytes.
    pub fn intact(&self, owner: &str, sha256: &str, size: u64) -> StorageResult<bool> {
        let parts = self.parts(owner, sha256)?;
        let in_order = parts.iter().zip(0..).all(|((index, _), n)| *index == n);
        Ok(in_order && parts.iter().map(|(_, len)| len).sum::<u64>() == size)
    }

    /// The bytes of one part.
    pub fn read_part(&self, owner: &str, sha256: &str, index: u64) -> StorageResult<Vec<u8>> {
        fs::read(self.part(owner, sha256, index)).map_err(io_error)
    }

    /// The bytes from `offset` on, at most `length`, of a blob of `size` bytes; `None` when its
    /// files are not all there, or one goes while they are read.
    pub fn read(
        &self,
        owner: &str,
        sha256: &str,
        size: u64,
        offset: u64,
        length: Option<u64>,
    ) -> StorageResult<Option<Vec<u8>>> {
        if !self.intact(owner, sha256, size)? {
            return Ok(None);
        }
        let from = offset.min(size);
        let to = length.map_or(size, |n| from.saturating_add(n).min(size));
        let mut out = Vec::with_capacity(usize::try_from(to - from).unwrap_or(0));
        let mut start = 0;
        for (index, len) in self.parts(owner, sha256)? {
            let end = start + len;
            if end > from && start < to {
                let mut file = match File::open(self.part(owner, sha256, index)) {
                    Ok(file) => file,
                    Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
                    Err(e) => return Err(io_error(e)),
                };
                file.seek(SeekFrom::Start(from.saturating_sub(start)))
                    .map_err(io_error)?;
                let wanted = to.min(end) - from.max(start);
                file.take(wanted).read_to_end(&mut out).map_err(io_error)?;
            }
            start = end;
        }
        Ok((out.len() as u64 == to - from).then_some(out))
    }

    pub fn write_part(
        &self,
        owner: &str,
        sha256: &str,
        index: u64,
        data: &[u8],
    ) -> StorageResult<()> {
        self.write(owner, sha256, index, data, false)
            .map_err(io_error)
    }

    /// The blob's bytes as one part, in place of whatever parts there are. The new bytes are on
    /// the disk before anything is removed: a write that fails leaves the old parts.
    pub fn replace(&self, owner: &str, sha256: &str, data: &[u8]) -> StorageResult<()> {
        self.write(owner, sha256, 0, data, true).map_err(io_error)
    }

    fn write(
        &self,
        owner: &str,
        sha256: &str,
        index: u64,
        data: &[u8],
        alone: bool,
    ) -> io::Result<()> {
        let dir = self.dir(owner, sha256);
        let missing: Vec<&Path> = dir.ancestors().take_while(|d| !d.exists()).collect();
        for made in missing.iter().rev() {
            match fs::create_dir(made) {
                Ok(()) => {}
                Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
                Err(e) => return Err(e),
            }
        }
        self.remove_temporaries(&dir)?;
        let temporary = dir.join(format!("{index}.tmp-{}", std::process::id()));
        if let Err(e) = (self.write_file)(&temporary, data) {
            // What was written of it would keep the disk's space.
            let _ = fs::remove_file(&temporary);
            return Err(e);
        }
        if alone {
            for name in names(&dir)? {
                if part_index(&name).is_some_and(|other| other != index) {
                    gone_is_fine(fs::remove_file(dir.join(name)))?;
                }
            }
        }
        fs::rename(&temporary, self.part(owner, sha256, index))?;
        (self.sync_dir)(&dir)?;
        // A new directory is a name in its parent, which has to be on the disk too.
        for made in &missing {
            if let Some(parent) = made.parent() {
                (self.sync_dir)(parent)?;
            }
        }
        Ok(())
    }

    fn remove_temporaries(&self, dir: &Path) -> io::Result<()> {
        for name in names(dir)?.iter().filter(|name| is_temporary(name)) {
            gone_is_fine(fs::remove_file(dir.join(name)))?;
        }
        Ok(())
    }

    pub fn remove_temps(&self, owner: &str, sha256: &str) -> StorageResult<()> {
        self.remove_temporaries(&self.dir(owner, sha256))
            .map_err(io_error)
    }

    /// Remove a blob's files, and its shard directory once it is empty.
    pub fn delete_blob(&self, owner: &str, sha256: &str) -> StorageResult<()> {
        let dir = self.dir(owner, sha256);
        gone_is_fine(fs::remove_dir_all(&dir)).map_err(io_error)?;
        if let Some(shard) = dir.parent() {
            // Fails while another blob is in it, which is the point.
            let _ = fs::remove_dir(shard);
        }
        Ok(())
    }

    /// The blobs the owner has a directory of, in order. What cannot be listed is left out: the
    /// next collection meets it again.
    pub fn blobs_of(&self, owner: &str) -> Vec<String> {
        let root = self.owner_dir(owner);
        let mut blobs = Vec::new();
        for shard in names(&root).unwrap_or_default() {
            for name in names(&root.join(&shard)).unwrap_or_default() {
                // Only what this code could have made.
                if name.len() == 64 && name.starts_with(&shard) {
                    blobs.push(name);
                }
            }
        }
        blobs.sort_unstable();
        blobs
    }

    /// Everything under the root (`conformance.load`).
    pub fn delete_all(&self) -> StorageResult<()> {
        for name in names(&self.root).map_err(io_error)? {
            let path = self.root.join(name);
            let removed = if path.is_dir() {
                fs::remove_dir_all(&path)
            } else {
                fs::remove_file(&path)
            };
            gone_is_fine(removed).map_err(io_error)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    thread_local! {
        static FLUSHED: RefCell<Vec<PathBuf>> = const { RefCell::new(Vec::new()) };
    }

    fn scratch() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("dudko-blobs-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    const SHA: &str = "ab00000000000000000000000000000000000000000000000000000000000000";

    #[test]
    fn a_part_and_every_directory_it_made_are_flushed() {
        let scratch = scratch();
        let mut files = BlobFiles::new(scratch.join("blobs"));
        files.sync_dir = |dir| {
            FLUSHED.with_borrow_mut(|f| f.push(dir.to_path_buf()));
            flush_directory(dir)
        };
        files.write_part("local", SHA, 0, b"one").unwrap();
        let dir = files.dir("local", SHA);
        // The part's directory, then the parent of each directory the write made: the shard,
        // the owner's, the root and what holds the root.
        let made: Vec<PathBuf> = dir.ancestors().take(5).map(Path::to_path_buf).collect();
        assert_eq!(made.last(), Some(&scratch));
        assert_eq!(FLUSHED.with_borrow_mut(std::mem::take), made);
        files.write_part("local", SHA, 1, b"two").unwrap();
        assert_eq!(FLUSHED.with_borrow_mut(std::mem::take), [dir]);
        fs::remove_dir_all(scratch).unwrap();
    }

    #[test]
    fn a_flush_that_fails_fails_the_write() {
        let scratch = scratch();
        let mut files = BlobFiles::new(scratch.join("blobs"));
        files.sync_dir = |_| Err(io::Error::other("no"));
        assert!(files.write_part("local", SHA, 0, b"one").is_err());
        fs::remove_dir_all(scratch).unwrap();
    }

    #[test]
    fn a_replacement_leaves_one_part_and_one_that_fails_leaves_the_old_ones() {
        let scratch = scratch();
        let mut files = BlobFiles::new(scratch.join("blobs"));
        files.write_part("local", SHA, 0, b"one").unwrap();
        files.write_part("local", SHA, 1, b"two").unwrap();
        files.write_file = |path, data| {
            fs::write(path, &data[..1])?;
            Err(io::Error::other("no space"))
        };
        assert!(files.replace("local", SHA, b"whole").is_err());
        assert_eq!(files.parts("local", SHA).unwrap(), [(0, 3), (1, 3)]);
        // Nothing of the write that failed stays.
        let dir = files.dir("local", SHA);
        assert_eq!(names(&dir).unwrap().len(), 2);
        files.write_file = write_flushed;
        files.replace("local", SHA, b"whole").unwrap();
        assert_eq!(files.parts("local", SHA).unwrap(), [(0, 5)]);
        fs::remove_dir_all(scratch).unwrap();
    }

    #[test]
    fn part_names() {
        assert_eq!(part_index("0.part"), Some(0));
        assert_eq!(part_index("10.part"), Some(10));
        for no in ["01.part", ".part", "a.part", "1.part.bak", "1", "-1.part"] {
            assert_eq!(part_index(no), None, "{no}");
        }
        assert!(is_temporary("0.tmp-12"));
        assert!(!is_temporary("0.part"));
        assert!(!is_temporary("x.tmp-1"));
    }
}
