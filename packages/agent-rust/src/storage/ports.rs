//! The port traits. One method is one operation of the contract, one transaction: it happens
//! whole or not at all. A backend implements all of them and is then a [`StorageBackend`].
//!
//! What every backend keeps to (the contract's README has the whole of it):
//! - rows of an owner are theirs alone, and so are their `changeSeq` counter, blobs and vectors;
//! - every accepted write of a synced row (chats, messages, runs, files, skills, lessons, memory
//!   facts, settings) takes the owner's next `changeSeq` and the clock's `updatedAt`, in the same
//!   transaction; a refused write and a delete of nothing take none;
//! - a delete of a synced row leaves a tombstone with nothing in it but its key;
//! - a list is ordered as its method says, strings by code point, and paged by [`Keyset`];
//! - after a transaction that wrote commits, the notices of what changed go out ([`Notifier`]).
//!
//! [`Keyset`]: super::Keyset

use super::error::{StorageError, StorageResult};
use super::types::*;
use async_trait::async_trait;
use serde_json::Value;
use tokio::sync::broadcast;

/// Chat headers.
#[async_trait]
pub trait ChatPort: Send + Sync {
    /// `chats.put`: create a header or replace one; a tombstoned id comes back to life (its old
    /// messages stay deleted).
    async fn put_chat(&self, owner: &Owner, chat: ChatPut) -> StorageResult<ChatHeader>;

    /// `chats.get`: a live header.
    async fn get_chat(&self, owner: &Owner, id: &Id) -> StorageResult<Option<ChatHeader>>;

    /// `chats.list`: live headers by `contentAt` and `createdAt` (newest first), then `id`.
    async fn list_chats(&self, owner: &Owner, page: PageRequest)
    -> StorageResult<Page<ChatHeader>>;

    /// `chats.rename`: the title only; `contentAt` does not move. `not_found` for a chat that is
    /// not live.
    async fn rename_chat(&self, owner: &Owner, id: &Id, title: &str) -> StorageResult<ChatHeader>;

    /// `chats.delete`: tombstone the messages (in id order) and then the header, release their
    /// blobs, and remove the session of the same id. `false`: there was no live chat, nothing was
    /// written.
    async fn delete_chat(&self, owner: &Owner, id: &Id) -> StorageResult<bool>;
}

/// The messages of chats.
#[async_trait]
pub trait MessagePort: Send + Sync {
    /// `messages.put`: one message by id at a position, and the chat's `contentAt` raised to the
    /// given one. `not_found` for a chat that is not live; `blob_missing` for a reference to
    /// bytes that are not complete.
    async fn put_message(&self, owner: &Owner, message: MessagePut) -> StorageResult<Stamp>;

    /// `messages.get`: a live message.
    async fn get_message(
        &self,
        owner: &Owner,
        chat_id: &Id,
        msg_id: &Id,
    ) -> StorageResult<Option<Message>>;

    /// `messages.list`: the live messages in reading order (`ord`, then `msgId`).
    async fn list_messages(
        &self,
        owner: &Owner,
        query: MessageQuery,
        page: PageRequest,
    ) -> StorageResult<Page<Message>>;

    /// `messages.delete`: a tombstone, its blobs released, the chat's `contentAt` raised.
    /// `false`: there was no live message, nothing was written.
    async fn delete_message(
        &self,
        owner: &Owner,
        chat_id: &Id,
        msg_id: &Id,
        content_at: Millis,
    ) -> StorageResult<bool>;

    /// `messages.saveChat`: a chat as one window sees it, merged with what another may have
    /// saved. [`plan_save`](super::plan_save) has the rules; the backend reads the stored chat,
    /// plans and writes in one transaction.
    async fn save_chat(&self, owner: &Owner, chat: SaveChat) -> StorageResult<SavedChat>;

    /// `messages.patchChat` (optional): a chat by what changed in it
    /// ([`plan_patch`](super::plan_patch)).
    async fn patch_chat(&self, _owner: &Owner, _patch: PatchChat) -> StorageResult<Patched> {
        Err(StorageError::not_implemented("messages.patchChat"))
    }
}

/// A session's context: what the model sees. Derived data: removed physically, no tombstones.
#[async_trait]
pub trait SessionPort: Send + Sync {
    /// `session.append`: items at the end, `seq` 1-based and without gaps. Answers how many the
    /// session holds.
    async fn append_session(
        &self,
        owner: &Owner,
        session_id: &Id,
        items: Vec<Value>,
    ) -> StorageResult<u64>;

    /// `session.read`: items from `from_seq` (inclusive; none: the first) in `seq` order.
    async fn read_session(
        &self,
        owner: &Owner,
        session_id: &Id,
        from_seq: Option<u64>,
        page: PageRequest,
    ) -> StorageResult<Page<SessionItem>>;

    /// `session.replace`: the items become `seq` 1..n.
    async fn replace_session(
        &self,
        owner: &Owner,
        session_id: &Id,
        items: Vec<Value>,
    ) -> StorageResult<u64>;

    /// `session.delete`: answers how many items it held.
    async fn delete_session(&self, owner: &Owner, session_id: &Id) -> StorageResult<u64>;
}

/// Runs and their call journals.
#[async_trait]
pub trait RunPort: Send + Sync {
    /// `runs.save`: create or replace a run's snapshot.
    async fn save_run(&self, owner: &Owner, run: RunSave) -> StorageResult<Stamp>;

    /// `runs.get`: a live run.
    async fn get_run(&self, owner: &Owner, run_id: &Id) -> StorageResult<Option<Run>>;

    /// `runs.listInterrupted`: live resumable runs, `updatedAt` newest first, then `runId`.
    async fn list_interrupted_runs(
        &self,
        owner: &Owner,
        session_id: Option<&Id>,
        page: PageRequest,
    ) -> StorageResult<Page<RunBrief>>;

    /// `runs.delete`: a tombstone for the run, its journal removed physically. `false`: there was
    /// no live run (a journal left without one is still removed).
    async fn delete_run(&self, owner: &Owner, run_id: &Id) -> StorageResult<bool>;

    /// `runs.journalAppend`: idempotent by `entry_id`; `n` is the highest plus one. The run need
    /// not exist.
    async fn append_journal(
        &self,
        owner: &Owner,
        run_id: &Id,
        entry_id: &Id,
        json: Value,
    ) -> StorageResult<JournalAppended>;

    /// `runs.journalRead`: entries from `from_n` (inclusive; none: the first) in `n` order.
    async fn read_journal(
        &self,
        owner: &Owner,
        run_id: &Id,
        from_n: Option<u64>,
        page: PageRequest,
    ) -> StorageResult<Page<JournalItem>>;
}

/// The file catalogue.
#[async_trait]
pub trait FilePort: Send + Sync {
    /// `files.put`: an entry and its reference to a blob, replacing what the path held.
    /// `inline_too_large`, `blob_missing`.
    async fn put_file(&self, owner: &Owner, file: FilePut) -> StorageResult<FileHeader>;

    /// `files.get`: a live entry with its inline bytes.
    async fn get_file(&self, owner: &Owner, ns: &Ns, path: &Id) -> StorageResult<Option<File>>;

    /// `files.list`: live entries whose path starts with `prefix` (literal text), by path.
    async fn list_files(
        &self,
        owner: &Owner,
        ns: &Ns,
        prefix: &str,
        page: PageRequest,
    ) -> StorageResult<Page<FileHeader>>;

    /// `files.delete`: a tombstone, the blob released.
    async fn delete_file(&self, owner: &Owner, ns: &Ns, path: &Id) -> StorageResult<bool>;
}

/// The byte store: blobs named by the SHA-256 of their bytes, per owner.
///
/// Every use renews a blob's `lastTouched` (begun, a part written, committed, stored again, a
/// reference released); the collector removes only what nothing references and was last used
/// more than [`BLOB_GRACE_MS`] ago.
#[async_trait]
pub trait BlobPort: Send + Sync {
    /// `blobs.begin`: start a part set, or find it. `invalid_argument` for another size than it
    /// was begun with.
    async fn begin_blob(
        &self,
        owner: &Owner,
        sha256: &BlobHash,
        size: u64,
    ) -> StorageResult<BlobBegun>;

    /// `blobs.putPart`: write part `index` (again replaces it). Answers how many parts there are.
    /// `not_found` before `begin_blob`, `invalid_argument` for a complete blob.
    async fn put_blob_part(
        &self,
        owner: &Owner,
        sha256: &BlobHash,
        index: u64,
        data: Vec<u8>,
    ) -> StorageResult<u64>;

    /// `blobs.commit`: complete the set when its parts are 0..k-1, of the declared size and of
    /// this hash; else `blob_mismatch` and the set stays as it was. Answers the size.
    async fn commit_blob(&self, owner: &Owner, sha256: &BlobHash) -> StorageResult<u64>;

    /// `blobs.put`: a small blob in one call.
    async fn put_blob(&self, owner: &Owner, data: Vec<u8>) -> StorageResult<StoredBlob>;

    /// `blobs.get`: the bytes of a COMPLETE blob, or the range from `offset` (`length`: none is
    /// to the end), clamped to the size.
    async fn get_blob(
        &self,
        owner: &Owner,
        sha256: &BlobHash,
        offset: u64,
        length: Option<u64>,
    ) -> StorageResult<Option<BlobBytes>>;

    /// `blobs.has`: whether a complete blob is there.
    async fn has_blob(&self, owner: &Owner, sha256: &BlobHash) -> StorageResult<bool>;

    /// `blobs.collect`: remove the owner's unused blobs; answers their names, sorted.
    async fn collect_blobs(&self, owner: &Owner) -> StorageResult<Vec<BlobHash>>;
}

/// Skills, lessons and memory facts: three tables of one shape.
#[async_trait]
pub trait RecordPort: Send + Sync {
    /// `skills.put`, `lessons.put`, `memory.put`.
    async fn put_record(
        &self,
        owner: &Owner,
        kind: RecordKind,
        key: RecordKey,
        json: Value,
    ) -> StorageResult<Stamp>;

    /// `….get`: a live record.
    async fn get_record(
        &self,
        owner: &Owner,
        kind: RecordKind,
        id: &Id,
    ) -> StorageResult<Option<Record>>;

    /// `….list`: live records by id.
    async fn list_records(
        &self,
        owner: &Owner,
        kind: RecordKind,
        page: PageRequest,
    ) -> StorageResult<Page<Record>>;

    /// `….delete`: a tombstone.
    async fn delete_record(&self, owner: &Owner, kind: RecordKind, id: &Id) -> StorageResult<bool>;
}

/// Settings: a value per namespace and key.
#[async_trait]
pub trait SettingsPort: Send + Sync {
    /// `kv.put`.
    async fn put_setting(
        &self,
        owner: &Owner,
        ns: &Ns,
        key: RecordKey,
        json: Value,
    ) -> StorageResult<Stamp>;

    /// `kv.get`: a live value.
    async fn get_setting(&self, owner: &Owner, ns: &Ns, key: &Id)
    -> StorageResult<Option<Setting>>;

    /// `kv.list`: live values whose key starts with `prefix` (literal text), by key.
    async fn list_settings(
        &self,
        owner: &Owner,
        ns: &Ns,
        prefix: &str,
        page: PageRequest,
    ) -> StorageResult<Page<Setting>>;

    /// `kv.delete`: a tombstone.
    async fn delete_setting(&self, owner: &Owner, ns: &Ns, key: &Id) -> StorageResult<bool>;
}

/// The search index: documents and their chunks. Derived data, removed physically.
#[async_trait]
pub trait SearchIndexPort: Send + Sync {
    /// `search.putDoc`: replace the document and its chunks. Answers how many chunks.
    async fn put_search_doc(&self, owner: &Owner, doc: SearchDocPut) -> StorageResult<u64>;

    /// `search.deleteDoc`.
    async fn delete_search_doc(&self, owner: &Owner, key: &Id) -> StorageResult<bool>;

    /// `search.docs`: the documents by key.
    async fn list_search_docs(
        &self,
        owner: &Owner,
        page: PageRequest,
    ) -> StorageResult<Page<SearchDoc>>;

    /// `search.chunks`: chunks by (doc, n), of one document or of all.
    async fn list_search_chunks(
        &self,
        owner: &Owner,
        doc: Option<&Id>,
        page: PageRequest,
    ) -> StorageResult<Page<SearchChunk>>;
}

/// The vectors of chunks' texts, all of ONE model per owner.
#[async_trait]
pub trait VectorPort: Send + Sync {
    /// `vectors.setModel`: another model than the current one empties the vectors first.
    async fn set_vector_model(&self, owner: &Owner, model: &str) -> StorageResult<VectorModelSet>;

    /// `vectors.model`: the current model.
    async fn vector_model(&self, owner: &Owner) -> StorageResult<Option<String>>;

    /// `vectors.put`: `model_mismatch` unless `model` is the current one; `invalid_argument` for
    /// a vector that is not `4 * dim` bytes. Answers how many were written.
    async fn put_vectors(
        &self,
        owner: &Owner,
        model: &str,
        items: Vec<VectorItem>,
    ) -> StorageResult<u64>;

    /// `vectors.list`: the current model's vectors by text hash.
    async fn list_vectors(
        &self,
        owner: &Owner,
        page: PageRequest,
    ) -> StorageResult<Page<VectorItem>>;

    /// `vectors.keep`: remove every other vector; answers how many.
    async fn keep_vectors(&self, owner: &Owner, hashes: Vec<String>) -> StorageResult<u64>;

    /// `vectors.clear`: remove every vector, keep the model.
    async fn clear_vectors(&self, owner: &Owner) -> StorageResult<u64>;

    /// `vectors.forget` (optional): remove every vector and the model.
    async fn forget_vectors(&self, _owner: &Owner) -> StorageResult<u64> {
        Err(StorageError::not_implemented("vectors.forget"))
    }

    /// `vectors.get` (optional): the vectors of these hashes, by hash, each once; nothing while
    /// `model` is not the current one.
    async fn get_vectors(
        &self,
        _owner: &Owner,
        _model: &str,
        _hashes: Vec<String>,
    ) -> StorageResult<Vec<VectorItem>> {
        Err(StorageError::not_implemented("vectors.get"))
    }

    /// `vectors.delete` (optional): remove the vectors of these hashes; answers how many.
    async fn delete_vectors(&self, _owner: &Owner, _hashes: Vec<String>) -> StorageResult<u64> {
        Err(StorageError::not_implemented("vectors.delete"))
    }
}

/// The store itself.
#[async_trait]
pub trait StorePort: Send + Sync {
    /// `store.info`.
    async fn store_info(&self) -> StorageResult<StoreInfo>;

    /// `importState.get`: where a one-time move from an older store got to. Of no owner.
    async fn import_state(&self, store: &str) -> StorageResult<Option<ImportState>>;

    /// `importState.set`.
    async fn set_import_state(&self, state: ImportState) -> StorageResult<ImportState>;

    /// `tombstones.purge`: physically remove the owner's tombstones deleted before `before`;
    /// answers how many.
    async fn purge_tombstones(&self, owner: &Owner, before: Millis) -> StorageResult<u64>;

    /// `tombstones.scrub`: blank what old tombstones of every owner still hold, and remove the
    /// sessions of deleted chats, `page.limit` rows at a time.
    async fn scrub_tombstones(&self, page: PageRequest) -> StorageResult<Scrubbed>;

    /// What changes, as committed writes report it.
    fn notices(&self) -> broadcast::Receiver<Notice>;

    /// Release what the backend holds (a database's connections).
    async fn close(&self) -> StorageResult<()> {
        Ok(())
    }
}

/// A backend: every port.
pub trait StorageBackend:
    ChatPort
    + MessagePort
    + SessionPort
    + RunPort
    + FilePort
    + BlobPort
    + RecordPort
    + SettingsPort
    + SearchIndexPort
    + VectorPort
    + StorePort
{
}

impl<T> StorageBackend for T where
    T: ?Sized
        + ChatPort
        + MessagePort
        + SessionPort
        + RunPort
        + FilePort
        + BlobPort
        + RecordPort
        + SettingsPort
        + SearchIndexPort
        + VectorPort
        + StorePort
{
}

/// Where a backend sends its notices: hand it those of a transaction once it has committed.
#[derive(Clone, Debug)]
pub struct Notifier(broadcast::Sender<Notice>);

impl Default for Notifier {
    fn default() -> Self {
        Self(broadcast::channel(1024).0)
    }
}

impl Notifier {
    pub fn send(&self, notices: impl IntoIterator<Item = Notice>) {
        for notice in notices {
            // An error says nobody listens.
            let _ = self.0.send(notice);
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<Notice> {
        self.0.subscribe()
    }
}
