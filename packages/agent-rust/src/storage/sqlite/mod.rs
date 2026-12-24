//! The storage ports over one SQLite file (the cargo feature `storage-sqlite`; SQLite is
//! compiled in).
//!
//! ```no_run
//! # #[cfg(feature = "storage-sqlite")]
//! # async fn example() -> dudko_agent::storage::StorageResult<()> {
//! use dudko_agent::storage::sqlite::SqliteStorage;
//! use dudko_agent::storage::{Owner, PageRequest, ChatPort, StorePort};
//!
//! let store = SqliteStorage::open("data/agent.db").await?;
//! let chats = store.list_chats(&Owner::local(), PageRequest::default()).await?;
//! store.close().await?;
//! # Ok(())
//! # }
//! ```
//!
//! - One file in WAL mode, shared by any number of processes: a write starts with
//!   `BEGIN IMMEDIATE` and waits its turn ([`SqliteOptions::busy_timeout`]).
//! - The bytes of blobs are files in a directory beside the database, on the disk before the row
//!   that names them commits.
//! - What is deleted does not stay: `secure_delete` fills freed space with zeros, and the
//!   write-ahead log is emptied when the store is idle and when it closes.
//! - A store a newer release wrote is refused (`schema_too_new`) and left untouched.
//! - The schema is the Dart store's (`dudko_agent_store_sqlite`): one file opens in both.
//!
//! All the work happens on one thread of the store's own, so no call blocks the async runtime.
//! A call whose future is dropped still happens, whole or not at all.

mod blob_files;
mod blobs;
mod chats;
mod conformance;
mod db;
mod records;
mod schema;
mod search;

use self::blob_files::BlobFiles;
use self::db::{Core, Tx, closed, io_error};
use super::conformance::CrashPoint;
use super::*;
use async_trait::async_trait;
use rusqlite::Connection;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::time::{Duration, Instant};
use tokio::sync::{broadcast, oneshot};

/// How a [`SqliteStorage`] is opened.
#[derive(Clone, Debug)]
pub struct SqliteOptions {
    /// How long a call waits for another process that holds the file, counted from when it was
    /// made: the calls behind one that waited do not each wait as long again.
    pub busy_timeout: Duration,
    /// Where the bytes of blobs are kept; none: the database's path with `-blobs` after it. The
    /// directory belongs to one database: a collection removes what that database has no row for,
    /// so one that two databases share loses the other's blobs. The same goes for opening one
    /// database by two paths (a link and its target): each path would name a directory.
    pub blob_dir: Option<PathBuf>,
    /// The time after the opening at which the store blanks what old tombstones still hold
    /// (`tombstones.scrub`); none: never by itself.
    pub scrub_after_open: Option<Duration>,
    /// How long the store is idle before the write-ahead log is emptied; none: only on close.
    pub truncate_wal_after: Option<Duration>,
    /// The time the store stamps with.
    pub clock: Clock,
}

impl Default for SqliteOptions {
    fn default() -> Self {
        Self {
            busy_timeout: Duration::from_secs(15),
            blob_dir: None,
            scrub_after_open: Some(Duration::from_secs(3)),
            truncate_wal_after: Some(Duration::from_secs(2)),
            clock: Clock::system(),
        }
    }
}

type Job = Box<dyn FnOnce(&mut Core) + Send>;

/// What the store's thread is asked.
enum Request {
    Job(Job),
    Close(oneshot::Sender<()>),
}

/// The store: every port of [`StorageBackend`] over one database file and a directory of blobs.
/// Cheap to share behind an `Arc`; dropping it closes the store.
pub struct SqliteStorage {
    jobs: Sender<Request>,
    clock: Clock,
    crash: CrashPoint,
    notifier: Notifier,
}

/// The rows one call of the scrub looks at.
const SCRUB_BATCH: u32 = 500;
/// The stack of the store's thread, room to read a value [`checks::MAX_DEPTH`] deep (the parsing
/// recurses). Reserved address space: only what is used is taken.
const STACK: usize = 16 << 20;

/// What the store does by itself between calls.
struct Chores {
    /// When the next batch of the scrub is due, and where it starts.
    scrub: Option<(Instant, Option<String>)>,
    /// When the write-ahead log is to be emptied.
    truncate: Option<Instant>,
    truncate_after: Option<Duration>,
}

impl Chores {
    fn next(&self) -> Option<Instant> {
        [self.scrub.as_ref().map(|(at, _)| *at), self.truncate]
            .into_iter()
            .flatten()
            .min()
    }

    fn idle_again(&mut self) {
        self.truncate = self.truncate_after.map(|after| Instant::now() + after);
    }

    /// Do what is due, one batch at most.
    fn run(&mut self, core: &mut Core) {
        let now = Instant::now();
        core.made = now;
        if let Some((_, cursor)) = self.scrub.take_if(|(at, _)| *at <= now) {
            let page = PageRequest {
                limit: Limit::new(SCRUB_BATCH).unwrap_or_default(),
                cursor,
            };
            // A scrub that fails is left to the next opening.
            if let Ok(done) = core.write(|tx| search::scrub_tombstones(tx, page)) {
                if done.next.is_some() {
                    self.scrub = Some((now, done.next));
                }
                if done.scrubbed > 0 {
                    self.idle_again();
                }
            }
        }
        if self.truncate.is_some_and(|at| at <= now) {
            self.truncate = None;
            if !core.truncate_wal() {
                self.idle_again();
            }
        }
    }
}

/// The store's thread: the calls in the order they came, and the chores when there is none.
fn work(mut core: Core, jobs: Receiver<Request>, mut chores: Chores) {
    loop {
        let request = match chores.next() {
            None => jobs.recv().map_err(|_| RecvTimeoutError::Disconnected),
            Some(at) => jobs.recv_timeout(at.saturating_duration_since(Instant::now())),
        };
        match request {
            Ok(Request::Job(job)) => {
                job(&mut core);
                chores.idle_again();
            }
            Ok(Request::Close(done)) => {
                core.close();
                let _ = done.send(());
                return;
            }
            Err(RecvTimeoutError::Timeout) => chores.run(&mut core),
            Err(RecvTimeoutError::Disconnected) => {
                core.close();
                return;
            }
        }
    }
}

impl SqliteStorage {
    /// Open the store at `path`, creating it (and the directory it is in) when it is not there.
    pub async fn open(path: impl AsRef<Path>) -> StorageResult<Self> {
        Self::open_with(path, SqliteOptions::default()).await
    }

    pub async fn open_with(path: impl AsRef<Path>, options: SqliteOptions) -> StorageResult<Self> {
        // Absolute: a change of the working directory moves nothing, and a path is never read as
        // a URI.
        let path = std::path::absolute(path).map_err(io_error)?;
        let blob_dir = match &options.blob_dir {
            Some(dir) => std::path::absolute(dir).map_err(io_error)?,
            None => {
                let mut dir = path.clone().into_os_string();
                dir.push("-blobs");
                dir.into()
            }
        };
        let clock = options.clock.clone();
        let crash = CrashPoint::default();
        let notifier = Notifier::default();
        let (jobs, inbox) = mpsc::channel();
        let (opened, opening) = oneshot::channel();
        let core = {
            let (clock, crash, notifier) = (clock.clone(), crash.clone(), notifier.clone());
            move || Core::open(path, blob_dir, options.busy_timeout, clock, crash, notifier)
        };
        std::thread::Builder::new()
            .name("dudko-storage".into())
            .stack_size(STACK)
            .spawn(move || match core() {
                Ok(core) => {
                    let now = Instant::now();
                    let chores = Chores {
                        scrub: options.scrub_after_open.map(|after| (now + after, None)),
                        truncate: options.truncate_wal_after.map(|after| now + after),
                        truncate_after: options.truncate_wal_after,
                    };
                    // Nobody waits for the store any more: it is dropped at once.
                    if opened.send(Ok(())).is_ok() {
                        work(core, inbox, chores);
                    }
                }
                Err(e) => {
                    let _ = opened.send(Err(e));
                }
            })
            .map_err(io_error)?;
        opening.await.map_err(|_| closed())??;
        Ok(Self {
            jobs,
            clock,
            crash,
            notifier,
        })
    }

    /// Run `f` on the store's thread.
    async fn run<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Core) -> StorageResult<T> + Send + 'static,
    ) -> StorageResult<T> {
        let (answer, waiting) = oneshot::channel();
        let made = Instant::now();
        let job: Job = Box::new(move |core| {
            core.made = made;
            let _ = answer.send(f(core));
        });
        self.jobs.send(Request::Job(job)).map_err(|_| closed())?;
        waiting.await.map_err(|_| closed())?
    }

    /// One reading operation.
    async fn read<T: Send + 'static>(
        &self,
        f: impl FnOnce(&Connection, &BlobFiles) -> StorageResult<T> + Send + 'static,
    ) -> StorageResult<T> {
        self.run(move |core| core.read(f)).await
    }

    /// One writing operation.
    async fn write<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Tx<'_>) -> StorageResult<T> + Send + 'static,
    ) -> StorageResult<T> {
        self.run(move |core| core.write(f)).await
    }
}

#[async_trait]
impl ChatPort for SqliteStorage {
    async fn put_chat(&self, owner: &Owner, chat: ChatPut) -> StorageResult<ChatHeader> {
        checks::json(&chat.usage)?;
        let owner = owner.clone();
        self.write(move |tx| chats::put_chat(tx, &owner, chat))
            .await
    }

    async fn get_chat(&self, owner: &Owner, id: &Id) -> StorageResult<Option<ChatHeader>> {
        let (owner, id) = (owner.clone(), id.clone());
        self.read(move |db, _| chats::get_chat(db, &owner, &id))
            .await
    }

    async fn list_chats(
        &self,
        owner: &Owner,
        page: PageRequest,
    ) -> StorageResult<Page<ChatHeader>> {
        let owner = owner.clone();
        self.read(move |db, _| chats::list_chats(db, &owner, page))
            .await
    }

    async fn rename_chat(&self, owner: &Owner, id: &Id, title: &str) -> StorageResult<ChatHeader> {
        let (owner, id, title) = (owner.clone(), id.clone(), title.to_string());
        self.write(move |tx| chats::rename_chat(tx, &owner, &id, &title))
            .await
    }

    async fn delete_chat(&self, owner: &Owner, id: &Id) -> StorageResult<bool> {
        let (owner, id) = (owner.clone(), id.clone());
        self.write(move |tx| chats::delete_chat(tx, &owner, &id))
            .await
    }
}

#[async_trait]
impl MessagePort for SqliteStorage {
    async fn put_message(&self, owner: &Owner, message: MessagePut) -> StorageResult<Stamp> {
        checks::json(&message.json)?;
        let owner = owner.clone();
        self.write(move |tx| chats::put_message(tx, &owner, message))
            .await
    }

    async fn get_message(
        &self,
        owner: &Owner,
        chat_id: &Id,
        msg_id: &Id,
    ) -> StorageResult<Option<Message>> {
        let (owner, chat_id, msg_id) = (owner.clone(), chat_id.clone(), msg_id.clone());
        self.read(move |db, _| chats::get_message(db, &owner, &chat_id, &msg_id))
            .await
    }

    async fn list_messages(
        &self,
        owner: &Owner,
        query: MessageQuery,
        page: PageRequest,
    ) -> StorageResult<Page<Message>> {
        let owner = owner.clone();
        self.read(move |db, _| chats::list_messages(db, &owner, query, page))
            .await
    }

    async fn delete_message(
        &self,
        owner: &Owner,
        chat_id: &Id,
        msg_id: &Id,
        content_at: Millis,
    ) -> StorageResult<bool> {
        let (owner, chat_id, msg_id) = (owner.clone(), chat_id.clone(), msg_id.clone());
        self.write(move |tx| chats::delete_message(tx, &owner, &chat_id, &msg_id, content_at))
            .await
    }

    async fn save_chat(&self, owner: &Owner, chat: SaveChat) -> StorageResult<SavedChat> {
        checks::json(&chat.usage)?;
        let owner = owner.clone();
        self.write(move |tx| chats::save_chat(tx, &owner, chat))
            .await
    }

    async fn patch_chat(&self, owner: &Owner, patch: PatchChat) -> StorageResult<Patched> {
        checks::json(&patch.usage)?;
        let owner = owner.clone();
        self.write(move |tx| chats::patch_chat(tx, &owner, patch))
            .await
    }
}

#[async_trait]
impl SessionPort for SqliteStorage {
    async fn append_session(
        &self,
        owner: &Owner,
        session_id: &Id,
        items: Vec<Value>,
    ) -> StorageResult<u64> {
        checks::appended(&items)?;
        items.iter().try_for_each(checks::json)?;
        let (owner, session_id) = (owner.clone(), session_id.clone());
        self.write(move |tx| records::append_session(tx, &owner, &session_id, items))
            .await
    }

    async fn read_session(
        &self,
        owner: &Owner,
        session_id: &Id,
        from_seq: Option<u64>,
        page: PageRequest,
    ) -> StorageResult<Page<SessionItem>> {
        checks::from_one("fromSeq", from_seq)?;
        let (owner, session_id) = (owner.clone(), session_id.clone());
        self.read(move |db, _| records::read_session(db, &owner, &session_id, from_seq, page))
            .await
    }

    async fn replace_session(
        &self,
        owner: &Owner,
        session_id: &Id,
        items: Vec<Value>,
    ) -> StorageResult<u64> {
        items.iter().try_for_each(checks::json)?;
        let (owner, session_id) = (owner.clone(), session_id.clone());
        self.write(move |tx| records::replace_session(tx, &owner, &session_id, items))
            .await
    }

    async fn delete_session(&self, owner: &Owner, session_id: &Id) -> StorageResult<u64> {
        let (owner, session_id) = (owner.clone(), session_id.clone());
        self.write(move |tx| records::delete_session(tx, &owner, &session_id))
            .await
    }
}

#[async_trait]
impl RunPort for SqliteStorage {
    async fn save_run(&self, owner: &Owner, run: RunSave) -> StorageResult<Stamp> {
        checks::json(&run.snapshot)?;
        let owner = owner.clone();
        self.write(move |tx| records::save_run(tx, &owner, run))
            .await
    }

    async fn get_run(&self, owner: &Owner, run_id: &Id) -> StorageResult<Option<Run>> {
        let (owner, run_id) = (owner.clone(), run_id.clone());
        self.read(move |db, _| records::get_run(db, &owner, &run_id))
            .await
    }

    async fn list_interrupted_runs(
        &self,
        owner: &Owner,
        session_id: Option<&Id>,
        page: PageRequest,
    ) -> StorageResult<Page<RunBrief>> {
        let (owner, session_id) = (owner.clone(), session_id.cloned());
        self.read(move |db, _| {
            records::list_interrupted_runs(db, &owner, session_id.as_ref(), page)
        })
        .await
    }

    async fn delete_run(&self, owner: &Owner, run_id: &Id) -> StorageResult<bool> {
        let (owner, run_id) = (owner.clone(), run_id.clone());
        self.write(move |tx| records::delete_run(tx, &owner, &run_id))
            .await
    }

    async fn append_journal(
        &self,
        owner: &Owner,
        run_id: &Id,
        entry_id: &Id,
        json: Value,
    ) -> StorageResult<JournalAppended> {
        checks::json(&json)?;
        let (owner, run_id, entry_id) = (owner.clone(), run_id.clone(), entry_id.clone());
        self.write(move |tx| records::append_journal(tx, &owner, &run_id, &entry_id, json))
            .await
    }

    async fn read_journal(
        &self,
        owner: &Owner,
        run_id: &Id,
        from_n: Option<u64>,
        page: PageRequest,
    ) -> StorageResult<Page<JournalItem>> {
        checks::from_one("fromN", from_n)?;
        let (owner, run_id) = (owner.clone(), run_id.clone());
        self.read(move |db, _| records::read_journal(db, &owner, &run_id, from_n, page))
            .await
    }
}

#[async_trait]
impl FilePort for SqliteStorage {
    async fn put_file(&self, owner: &Owner, file: FilePut) -> StorageResult<FileHeader> {
        let owner = owner.clone();
        self.write(move |tx| records::put_file(tx, &owner, file))
            .await
    }

    async fn get_file(&self, owner: &Owner, ns: &Ns, path: &Id) -> StorageResult<Option<File>> {
        let (owner, ns, path) = (owner.clone(), ns.clone(), path.clone());
        self.read(move |db, _| records::get_file(db, &owner, &ns, &path))
            .await
    }

    async fn list_files(
        &self,
        owner: &Owner,
        ns: &Ns,
        prefix: &str,
        page: PageRequest,
    ) -> StorageResult<Page<FileHeader>> {
        let (owner, ns, prefix) = (owner.clone(), ns.clone(), prefix.to_string());
        self.read(move |db, _| records::list_files(db, &owner, &ns, &prefix, page))
            .await
    }

    async fn delete_file(&self, owner: &Owner, ns: &Ns, path: &Id) -> StorageResult<bool> {
        let (owner, ns, path) = (owner.clone(), ns.clone(), path.clone());
        self.write(move |tx| records::delete_file(tx, &owner, &ns, &path))
            .await
    }
}

#[async_trait]
impl BlobPort for SqliteStorage {
    async fn begin_blob(
        &self,
        owner: &Owner,
        sha256: &BlobHash,
        size: u64,
    ) -> StorageResult<BlobBegun> {
        let (owner, sha256) = (owner.clone(), sha256.clone());
        self.write(move |tx| blobs::begin_blob(tx, &owner, &sha256, size))
            .await
    }

    async fn put_blob_part(
        &self,
        owner: &Owner,
        sha256: &BlobHash,
        index: u64,
        data: Vec<u8>,
    ) -> StorageResult<u64> {
        let (owner, sha256) = (owner.clone(), sha256.clone());
        self.write(move |tx| blobs::put_blob_part(tx, &owner, &sha256, index, &data))
            .await
    }

    async fn commit_blob(&self, owner: &Owner, sha256: &BlobHash) -> StorageResult<u64> {
        let (owner, sha256) = (owner.clone(), sha256.clone());
        self.write(move |tx| blobs::commit_blob(tx, &owner, &sha256))
            .await
    }

    async fn put_blob(&self, owner: &Owner, data: Vec<u8>) -> StorageResult<StoredBlob> {
        let owner = owner.clone();
        self.write(move |tx| blobs::put_blob(tx, &owner, &data))
            .await
    }

    async fn get_blob(
        &self,
        owner: &Owner,
        sha256: &BlobHash,
        offset: u64,
        length: Option<u64>,
    ) -> StorageResult<Option<BlobBytes>> {
        let (owner, sha256) = (owner.clone(), sha256.clone());
        self.read(move |db, files| blobs::get_blob(db, files, &owner, &sha256, offset, length))
            .await
    }

    async fn has_blob(&self, owner: &Owner, sha256: &BlobHash) -> StorageResult<bool> {
        let (owner, sha256) = (owner.clone(), sha256.clone());
        self.read(move |db, files| blobs::has_blob(db, files, &owner, &sha256))
            .await
    }

    async fn collect_blobs(&self, owner: &Owner) -> StorageResult<Vec<BlobHash>> {
        let owner = owner.clone();
        self.write(move |tx| blobs::collect_blobs(tx, &owner)).await
    }
}

#[async_trait]
impl RecordPort for SqliteStorage {
    async fn put_record(
        &self,
        owner: &Owner,
        kind: RecordKind,
        key: RecordKey,
        json: Value,
    ) -> StorageResult<Stamp> {
        checks::json(&json)?;
        let owner = owner.clone();
        self.write(move |tx| records::put_record(tx, &owner, kind, key, json))
            .await
    }

    async fn get_record(
        &self,
        owner: &Owner,
        kind: RecordKind,
        id: &Id,
    ) -> StorageResult<Option<Record>> {
        let (owner, id) = (owner.clone(), id.clone());
        self.read(move |db, _| records::get_record(db, &owner, kind, &id))
            .await
    }

    async fn list_records(
        &self,
        owner: &Owner,
        kind: RecordKind,
        page: PageRequest,
    ) -> StorageResult<Page<Record>> {
        let owner = owner.clone();
        self.read(move |db, _| records::list_records(db, &owner, kind, page))
            .await
    }

    async fn delete_record(&self, owner: &Owner, kind: RecordKind, id: &Id) -> StorageResult<bool> {
        let (owner, id) = (owner.clone(), id.clone());
        self.write(move |tx| records::delete_record(tx, &owner, kind, &id))
            .await
    }
}

#[async_trait]
impl SettingsPort for SqliteStorage {
    async fn put_setting(
        &self,
        owner: &Owner,
        ns: &Ns,
        key: RecordKey,
        json: Value,
    ) -> StorageResult<Stamp> {
        checks::json(&json)?;
        let (owner, ns) = (owner.clone(), ns.clone());
        self.write(move |tx| records::put_setting(tx, &owner, &ns, key, json))
            .await
    }

    async fn get_setting(
        &self,
        owner: &Owner,
        ns: &Ns,
        key: &Id,
    ) -> StorageResult<Option<Setting>> {
        let (owner, ns, key) = (owner.clone(), ns.clone(), key.clone());
        self.read(move |db, _| records::get_setting(db, &owner, &ns, &key))
            .await
    }

    async fn list_settings(
        &self,
        owner: &Owner,
        ns: &Ns,
        prefix: &str,
        page: PageRequest,
    ) -> StorageResult<Page<Setting>> {
        let (owner, ns, prefix) = (owner.clone(), ns.clone(), prefix.to_string());
        self.read(move |db, _| records::list_settings(db, &owner, &ns, &prefix, page))
            .await
    }

    async fn delete_setting(&self, owner: &Owner, ns: &Ns, key: &Id) -> StorageResult<bool> {
        let (owner, ns, key) = (owner.clone(), ns.clone(), key.clone());
        self.write(move |tx| records::delete_setting(tx, &owner, &ns, &key))
            .await
    }
}

#[async_trait]
impl SearchIndexPort for SqliteStorage {
    async fn put_search_doc(&self, owner: &Owner, doc: SearchDocPut) -> StorageResult<u64> {
        let owner = owner.clone();
        self.write(move |tx| search::put_search_doc(tx, &owner, doc))
            .await
    }

    async fn delete_search_doc(&self, owner: &Owner, key: &Id) -> StorageResult<bool> {
        let (owner, key) = (owner.clone(), key.clone());
        self.write(move |tx| search::delete_search_doc(tx, &owner, &key))
            .await
    }

    async fn list_search_docs(
        &self,
        owner: &Owner,
        page: PageRequest,
    ) -> StorageResult<Page<SearchDoc>> {
        let owner = owner.clone();
        self.read(move |db, _| search::list_search_docs(db, &owner, page))
            .await
    }

    async fn list_search_chunks(
        &self,
        owner: &Owner,
        doc: Option<&Id>,
        page: PageRequest,
    ) -> StorageResult<Page<SearchChunk>> {
        let (owner, doc) = (owner.clone(), doc.cloned());
        self.read(move |db, _| search::list_search_chunks(db, &owner, doc.as_ref(), page))
            .await
    }
}

#[async_trait]
impl VectorPort for SqliteStorage {
    async fn set_vector_model(&self, owner: &Owner, model: &str) -> StorageResult<VectorModelSet> {
        let (owner, model) = (owner.clone(), model.to_string());
        checks::model(&model)?;
        self.write(move |tx| search::set_vector_model(tx, &owner, &model))
            .await
    }

    async fn vector_model(&self, owner: &Owner) -> StorageResult<Option<String>> {
        let owner = owner.clone();
        self.read(move |db, _| search::vector_model(db, &owner))
            .await
    }

    async fn put_vectors(
        &self,
        owner: &Owner,
        model: &str,
        items: Vec<VectorItem>,
    ) -> StorageResult<u64> {
        let (owner, model) = (owner.clone(), model.to_string());
        checks::vectors(&model, &items)?;
        self.write(move |tx| search::put_vectors(tx, &owner, &model, items))
            .await
    }

    async fn list_vectors(
        &self,
        owner: &Owner,
        page: PageRequest,
    ) -> StorageResult<Page<VectorItem>> {
        let owner = owner.clone();
        self.read(move |db, _| search::list_vectors(db, &owner, page))
            .await
    }

    async fn keep_vectors(&self, owner: &Owner, hashes: Vec<String>) -> StorageResult<u64> {
        let owner = owner.clone();
        checks::hashes(&hashes)?;
        self.write(move |tx| search::keep_vectors(tx, &owner, hashes))
            .await
    }

    async fn clear_vectors(&self, owner: &Owner) -> StorageResult<u64> {
        let owner = owner.clone();
        self.write(move |tx| search::clear_vectors(tx, &owner))
            .await
    }

    async fn forget_vectors(&self, owner: &Owner) -> StorageResult<u64> {
        let owner = owner.clone();
        self.write(move |tx| search::forget_vectors(tx, &owner))
            .await
    }

    async fn get_vectors(
        &self,
        owner: &Owner,
        model: &str,
        hashes: Vec<String>,
    ) -> StorageResult<Vec<VectorItem>> {
        let (owner, model) = (owner.clone(), model.to_string());
        checks::model(&model)?;
        checks::some_hashes(&hashes)?;
        self.read(move |db, _| search::get_vectors(db, &owner, &model, hashes))
            .await
    }

    async fn delete_vectors(&self, owner: &Owner, hashes: Vec<String>) -> StorageResult<u64> {
        let owner = owner.clone();
        checks::some_hashes(&hashes)?;
        self.write(move |tx| search::delete_vectors(tx, &owner, hashes))
            .await
    }
}

#[async_trait]
impl StorePort for SqliteStorage {
    async fn store_info(&self) -> StorageResult<StoreInfo> {
        self.read(|db, _| search::store_info(db)).await
    }

    async fn import_state(&self, store: &str) -> StorageResult<Option<ImportState>> {
        checks::store_name(store)?;
        let store = store.to_string();
        self.read(move |db, _| search::import_state(db, &store))
            .await
    }

    async fn set_import_state(&self, state: ImportState) -> StorageResult<ImportState> {
        checks::store_name(&state.store)?;
        self.write(move |tx| search::set_import_state(tx, state))
            .await
    }

    async fn purge_tombstones(&self, owner: &Owner, before: Millis) -> StorageResult<u64> {
        let owner = owner.clone();
        self.write(move |tx| search::purge_tombstones(tx, &owner, before))
            .await
    }

    async fn scrub_tombstones(&self, page: PageRequest) -> StorageResult<Scrubbed> {
        self.write(move |tx| search::scrub_tombstones(tx, page))
            .await
    }

    fn notices(&self) -> broadcast::Receiver<Notice> {
        self.notifier.subscribe()
    }

    async fn close(&self) -> StorageResult<()> {
        let (done, waiting) = oneshot::channel();
        if self.jobs.send(Request::Close(done)).is_ok() {
            // An error says the store was closed already.
            let _ = waiting.await;
        }
        Ok(())
    }
}
