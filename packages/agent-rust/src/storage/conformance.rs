//! Putting a backend through the contract's shared scenarios
//! (`packages/agent-protocol/storage`).
//!
//! 1. Implement [`ConformanceBackend`]: the ports, and the hooks only tests use (a clock to move,
//!    a dump and a load of the rows, a crash to arm). Count rows against a [`CrashPoint`] in every
//!    writing transaction.
//! 2. Make a program that serves it: `Harness::new(backend).serve(name, version)` - one operation
//!    a line on stdin, one answer a line on stdout (the crate's `storage_harness` binary does this
//!    for [`MemoryStorage`]).
//! 3. Run the contract's runner over it, from `packages/agent-protocol`:
//!    `node --experimental-strip-types storage/src/cli.ts -- <the program>`. It starts one
//!    program per scenario, each with an empty store.

use super::rows::{Dump, Table};
use super::*;
use async_trait::async_trait;
use base64::Engine;
use base64::alphabet;
use base64::engine::general_purpose::{GeneralPurpose, GeneralPurposeConfig};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value, json};
use std::collections::BTreeSet;
use std::sync::{Arc, Mutex, PoisonError};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::broadcast;

/// A backend the runner can drive. None of this is for a program that only uses a store.
#[async_trait]
pub trait ConformanceBackend: StorageBackend {
    /// The clock the backend stamps with; a manual one here (it starts at 0).
    fn clock(&self) -> &Clock;

    /// `conformance.dump`: every row of the tables asked for (none: all) of the owners asked for
    /// (none: all), in primary-key order. `import_state` and `meta` belong to no owner.
    async fn dump(
        &self,
        tables: Option<Vec<Table>>,
        owners: Option<Vec<String>>,
    ) -> StorageResult<Dump>;

    /// `conformance.load`: replace everything with these rows.
    async fn load(&self, tables: Dump) -> StorageResult<()>;

    /// `conformance.crashAfter`: the next operation that writes dies (`crashed`) as it is about
    /// to write its row number `rows + 1`, and nothing of it remains ([`CrashPoint`]).
    async fn crash_after(&self, rows: u64) -> StorageResult<()>;

    /// `store.reopen`: close and open the same files again. A store of a newer schema version is
    /// refused (`schema_too_new`), and every operation after that until one this code knows is
    /// opened.
    async fn reopen(&self) -> StorageResult<()>;
}

/// The armed crash of `conformance.crashAfter`.
#[derive(Clone, Debug, Default)]
pub struct CrashPoint(Arc<Mutex<Option<u64>>>);

impl CrashPoint {
    fn armed(&self) -> std::sync::MutexGuard<'_, Option<u64>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn arm(&self, rows: u64) {
        *self.armed() = Some(rows);
    }

    pub fn disarm(&self) {
        *self.armed() = None;
    }

    /// The count of one writing operation's rows.
    pub fn operation(&self) -> CrashRows {
        CrashRows {
            at: *self.armed(),
            written: 0,
            fired: false,
        }
    }

    /// The operation is over: the armed crash is used up by one that wrote, or died.
    pub fn finish(&self, rows: &CrashRows) {
        if rows.written > 0 || rows.fired {
            self.disarm();
        }
    }
}

/// The rows one operation has written.
#[derive(Debug)]
pub struct CrashRows {
    at: Option<u64>,
    written: u64,
    fired: bool,
}

impl CrashRows {
    /// A row of a table of the model is about to be written or removed (`meta` and `owner_state`
    /// do not count). An error is the crash: give up the transaction.
    pub fn row(&mut self) -> StorageResult<()> {
        if self.at == Some(self.written) {
            self.fired = true;
            return Err(StorageError::new(
                ErrorCode::Crashed,
                format!("simulated crash before row {}", self.written + 1),
            ));
        }
        self.written += 1;
        Ok(())
    }

    /// How many rows were written.
    pub fn written(&self) -> u64 {
        self.written
    }
}

// ---- the arguments, as JSON

/// An optional argument that may not be `null`.
fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

/// An argument that must be there and may be `null`.
fn nullable<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<T, D::Error> {
    T::deserialize(d)
}

/// The contract's base64: standard, padded.
const BASE64: GeneralPurpose = GeneralPurpose::new(
    &alphabet::STANDARD,
    GeneralPurposeConfig::new().with_decode_allow_trailing_bits(true),
);

struct Bytes(Vec<u8>);

impl<'de> Deserialize<'de> for Bytes {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let text = String::deserialize(d)?;
        BASE64
            .decode(text)
            .map(Bytes)
            .map_err(|_| serde::de::Error::custom("not base64"))
    }
}

macro_rules! args {
    ($name:ident { $($(#[$attr:meta])* $field:ident : $type:ty),* $(,)? }) => {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        struct $name { $($(#[$attr])* $field: $type,)* }
    };
}

args!(Nothing {});
args!(ById { id: Id });
args!(Paged {
    #[serde(default, deserialize_with = "present")] limit: Option<u32>,
    #[serde(default, deserialize_with = "present")] cursor: Option<String>,
});
args!(ChatPutArgs {
    id: Id,
    title: String,
    created_at: Millis,
    content_at: Millis,
    #[serde(default)] usage: Value,
    #[serde(default)] source: Option<String>,
    #[serde(default, deserialize_with = "present")] legacy_key: Option<String>,
});
args!(Rename {
    id: Id,
    title: String,
});
args!(MessagePutArgs {
    chat_id: Id,
    msg_id: Id,
    ord: f64,
    json: Value,
    content_at: Millis,
    #[serde(default)] blob_refs: Vec<BlobHash>,
    #[serde(default, deserialize_with = "present")] legacy_key: Option<String>,
});
args!(OneMessage {
    chat_id: Id,
    msg_id: Id,
});
args!(ListMessages {
    chat_id: Id,
    #[serde(default, deserialize_with = "present")] from_ord: Option<f64>,
    #[serde(default, deserialize_with = "present")] to_ord: Option<f64>,
    #[serde(default, deserialize_with = "present")] limit: Option<u32>,
    #[serde(default, deserialize_with = "present")] cursor: Option<String>,
});
args!(DeleteMessage {
    chat_id: Id,
    msg_id: Id,
    content_at: Millis,
});
args!(ViewMessage {
    json: Value,
    #[serde(default)] blob_refs: Vec<BlobHash>,
});
args!(Base {
    content_at: Millis,
    change_seq: u64,
    known: Vec<usize>,
});
args!(Texts {
    #[serde(default, deserialize_with = "present")] voice_message: Option<String>,
});
args!(SaveChatArgs {
    id: Id,
    title: String,
    created_at: Millis,
    content_at: Millis,
    #[serde(default)] usage: Value,
    #[serde(default)] source: Option<String>,
    messages: Vec<ViewMessage>,
    #[serde(default, deserialize_with = "present")] base: Option<Base>,
    #[serde(default, deserialize_with = "present")] texts: Option<Texts>,
});
args!(PutEntry {
    json: Value,
    #[serde(default)] blob_refs: Vec<BlobHash>,
    #[serde(deserialize_with = "nullable")] after: Option<Id>,
});
args!(PatchChatArgs {
    id: Id,
    since: u64,
    title: String,
    created_at: Millis,
    content_at: Millis,
    #[serde(default)] usage: Value,
    #[serde(default)] source: Option<String>,
    put: Vec<PutEntry>,
    remove: Vec<Id>,
});
args!(SessionItems {
    session_id: Id,
    items: Vec<Value>,
});
args!(SessionRead {
    session_id: Id,
    #[serde(default, deserialize_with = "present")] from_seq: Option<u64>,
    #[serde(default, deserialize_with = "present")] limit: Option<u32>,
    #[serde(default, deserialize_with = "present")] cursor: Option<String>,
});
args!(BySession { session_id: Id });
args!(RunSaveArgs {
    run_id: Id,
    #[serde(default)] session_id: Option<Id>,
    status: String,
    resumable: bool,
    snapshot: Value,
    #[serde(default, deserialize_with = "present")] legacy_key: Option<String>,
});
args!(ByRun { run_id: Id });
args!(Interrupted {
    #[serde(default, deserialize_with = "present")] session_id: Option<Id>,
    #[serde(default, deserialize_with = "present")] limit: Option<u32>,
    #[serde(default, deserialize_with = "present")] cursor: Option<String>,
});
args!(Journal {
    run_id: Id,
    entry_id: Id,
    json: Value,
});
args!(JournalRead {
    run_id: Id,
    #[serde(default, deserialize_with = "present")] from_n: Option<u64>,
    #[serde(default, deserialize_with = "present")] limit: Option<u32>,
    #[serde(default, deserialize_with = "present")] cursor: Option<String>,
});
args!(FilePutArgs {
    ns: Ns,
    path: Id,
    #[serde(default)] mime: Option<String>,
    #[serde(default, deserialize_with = "present")] encoding: Option<FileEncoding>,
    #[serde(default, deserialize_with = "present")] sha256: Option<BlobHash>,
    #[serde(default, deserialize_with = "present")] inline: Option<Bytes>,
    #[serde(default, deserialize_with = "present")] legacy_key: Option<String>,
});
args!(OneFile { ns: Ns, path: Id });
args!(ListFiles {
    ns: Ns,
    #[serde(default, deserialize_with = "present")] prefix: Option<String>,
    #[serde(default, deserialize_with = "present")] limit: Option<u32>,
    #[serde(default, deserialize_with = "present")] cursor: Option<String>,
});
args!(Begin {
    sha256: BlobHash,
    size: u64,
});
args!(Part {
    sha256: BlobHash,
    index: u64,
    data: Bytes,
});
args!(ByHash { sha256: BlobHash });
args!(PutBlob { data: Bytes });
args!(GetBlob {
    sha256: BlobHash,
    #[serde(default, deserialize_with = "present")] offset: Option<u64>,
    #[serde(default, deserialize_with = "present")] length: Option<u64>,
});
args!(RecordPutArgs {
    id: Id,
    json: Value,
    #[serde(default, deserialize_with = "present")] legacy_key: Option<String>,
});
args!(SettingPutArgs {
    ns: Ns,
    key: Id,
    json: Value,
    #[serde(default, deserialize_with = "present")] legacy_key: Option<String>,
});
args!(OneSetting { ns: Ns, key: Id });
args!(ListSettings {
    ns: Ns,
    #[serde(default, deserialize_with = "present")] prefix: Option<String>,
    #[serde(default, deserialize_with = "present")] limit: Option<u32>,
    #[serde(default, deserialize_with = "present")] cursor: Option<String>,
});
args!(PutDoc {
    key: Id,
    kind: DocKind,
    stamp: String,
    chunks: Vec<Chunk>,
});
args!(ByKey { key: Id });
args!(Chunks {
    #[serde(default, deserialize_with = "present")] doc: Option<Id>,
    #[serde(default, deserialize_with = "present")] limit: Option<u32>,
    #[serde(default, deserialize_with = "present")] cursor: Option<String>,
});
args!(Model { model: String });
args!(Vector {
    text_hash: String,
    dim: u32,
    vec: Bytes,
});
args!(PutVectors {
    model: String,
    items: Vec<Vector>,
});
args!(Hashes { hashes: Vec<String>, });
args!(ModelHashes {
    model: String,
    hashes: Vec<String>,
});
args!(ByStore { store: String });
args!(SetImport {
    store: String,
    #[serde(deserialize_with = "nullable")] last_key: Option<String>,
    done: bool,
});
args!(Purge { before: Millis });
args!(ClockSet { now: Millis });
args!(ClockAdvance { ms: u64 });
args!(DumpArgs {
    #[serde(default, deserialize_with = "present")] tables: Option<Vec<Table>>,
    #[serde(default, deserialize_with = "present")] owners: Option<Vec<Owner>>,
});
args!(LoadArgs { tables: Dump });
args!(CrashAfter { rows: u64 });

fn parse<T: DeserializeOwned>(args: Map<String, Value>) -> StorageResult<T> {
    serde_json::from_value(Value::Object(args)).map_err(|e| StorageError::invalid(e.to_string()))
}

fn answer(value: impl Serialize) -> StorageResult<Value> {
    serde_json::to_value(value).map_err(|e| StorageError::internal(e.to_string()))
}

fn page(limit: Option<u32>, cursor: Option<String>) -> StorageResult<PageRequest> {
    if cursor
        .as_ref()
        .is_some_and(|c| c.is_empty() || c.chars().count() > 4096)
    {
        return Err(StorageError::invalid("a cursor is 1..4096 characters"));
    }
    Ok(PageRequest {
        limit: limit.map(Limit::new).transpose()?.unwrap_or_default(),
        cursor,
    })
}

fn record_key(id: Id, legacy_key: Option<String>) -> StorageResult<RecordKey> {
    match legacy_key {
        Some(original) => RecordKey::with_legacy(id, original),
        None => Ok(RecordKey::new(id)),
    }
}

/// A list the contract says has no value twice.
fn unique<T: Ord>(what: &str, items: Vec<T>) -> StorageResult<BTreeSet<T>> {
    let n = items.len();
    let set: BTreeSet<T> = items.into_iter().collect();
    if set.len() == n {
        Ok(set)
    } else {
        Err(StorageError::invalid(format!("{what} holds a value twice")))
    }
}

fn filled(what: &str, text: String) -> StorageResult<String> {
    if text.is_empty() {
        Err(StorageError::invalid(format!("{what} is empty")))
    } else {
        Ok(text)
    }
}

/// 1-based places (`fromSeq`, `fromN`).
fn from_one(what: &str, n: Option<u64>) -> StorageResult<Option<u64>> {
    if n == Some(0) {
        Err(StorageError::invalid(format!("{what} starts at 1")))
    } else {
        Ok(n)
    }
}

fn hashes(list: Vec<String>, max: Option<usize>) -> StorageResult<Vec<String>> {
    if max.is_some_and(|max| list.len() > max) {
        return Err(StorageError::invalid("too many hashes"));
    }
    list.into_iter().map(|h| filled("a hash", h)).collect()
}

/// A backend behind the contract's operations by name, arguments and answers as JSON.
pub struct Harness<B> {
    backend: B,
    notices: broadcast::Receiver<Notice>,
}

impl<B: ConformanceBackend> Harness<B> {
    pub fn new(backend: B) -> Self {
        let notices = backend.notices();
        Self { backend, notices }
    }

    pub fn backend(&self) -> &B {
        &self.backend
    }

    /// One operation of `spec/ports.json`.
    pub async fn call(&mut self, op: &str, args: Value) -> StorageResult<Value> {
        let Value::Object(mut args) = args else {
            return Err(StorageError::invalid("the arguments are not an object"));
        };
        if let Some(result) = self.global(op, &mut args).await {
            return result;
        }
        let owner = match args.remove("owner") {
            Some(Value::String(text)) => Owner::new(text)?,
            Some(_) => return Err(StorageError::invalid("an owner is a string")),
            None => Owner::local(),
        };
        self.owned(op, &owner, args).await
    }

    /// The operations of no owner; `None` for any other.
    async fn global(
        &mut self,
        op: &str,
        args: &mut Map<String, Value>,
    ) -> Option<StorageResult<Value>> {
        const GLOBAL: [&str; 11] = [
            "importState.get",
            "importState.set",
            "tombstones.scrub",
            "store.info",
            "store.reopen",
            "clock.set",
            "clock.advance",
            "conformance.dump",
            "conformance.load",
            "conformance.crashAfter",
            "conformance.drainNotices",
        ];
        if !GLOBAL.contains(&op) {
            return None;
        }
        Some(self.of_no_owner(op, std::mem::take(args)).await)
    }

    async fn of_no_owner(&mut self, op: &str, args: Map<String, Value>) -> StorageResult<Value> {
        let backend = &self.backend;
        match op {
            "importState.get" => {
                let a: ByStore = parse(args)?;
                answer(backend.import_state(&filled("a store", a.store)?).await?)
            }
            "importState.set" => {
                let a: SetImport = parse(args)?;
                let state = ImportState {
                    store: filled("a store", a.store)?,
                    last_key: a.last_key,
                    done: a.done,
                };
                answer(backend.set_import_state(state).await?)
            }
            "tombstones.scrub" => {
                let a: Paged = parse(args)?;
                answer(backend.scrub_tombstones(page(a.limit, a.cursor)?).await?)
            }
            "store.info" => {
                let Nothing {} = parse(args)?;
                answer(backend.store_info().await?)
            }
            "store.reopen" => {
                let Nothing {} = parse(args)?;
                backend.reopen().await?;
                Ok(json!({}))
            }
            "clock.set" => {
                let a: ClockSet = parse(args)?;
                if !backend.clock().set(a.now) {
                    return Err(StorageError::invalid(
                        "the store's clock is not a manual one",
                    ));
                }
                Ok(json!({ "now": backend.clock().now() }))
            }
            "clock.advance" => {
                let a: ClockAdvance = parse(args)?;
                if !backend.clock().advance(a.ms) {
                    return Err(StorageError::invalid(
                        "the store's clock is not a manual one",
                    ));
                }
                Ok(json!({ "now": backend.clock().now() }))
            }
            "conformance.dump" => {
                let a: DumpArgs = parse(args)?;
                let owners = a
                    .owners
                    .map(|o| o.into_iter().map(Owner::into_string).collect());
                let tables = backend.dump(a.tables, owners).await?;
                Ok(json!({ "tables": answer(tables)? }))
            }
            "conformance.load" => {
                let a: LoadArgs = parse(args)?;
                backend.load(a.tables).await?;
                Ok(json!({}))
            }
            "conformance.crashAfter" => {
                let a: CrashAfter = parse(args)?;
                backend.crash_after(a.rows).await?;
                Ok(json!({}))
            }
            "conformance.drainNotices" => {
                let Nothing {} = parse(args)?;
                let mut notices = Vec::new();
                while let Ok(notice) = self.notices.try_recv() {
                    notices.push(notice);
                }
                Ok(json!({ "notices": notices }))
            }
            _ => Err(no_such(op)),
        }
    }

    async fn owned(
        &self,
        op: &str,
        owner: &Owner,
        args: Map<String, Value>,
    ) -> StorageResult<Value> {
        let backend = &self.backend;
        if let Some((group, verb)) = op.split_once('.') {
            let kind = match group {
                "skills" => Some(RecordKind::Skills),
                "lessons" => Some(RecordKind::Lessons),
                "memory" => Some(RecordKind::Memory),
                _ => None,
            };
            if let Some(kind) = kind {
                return records(backend, owner, kind, verb, op, args).await;
            }
        }
        match op {
            "chats.put" => {
                let a: ChatPutArgs = parse(args)?;
                let chat = ChatPut {
                    key: record_key(a.id, a.legacy_key)?,
                    title: a.title,
                    created_at: a.created_at,
                    content_at: a.content_at,
                    usage: a.usage,
                    source: a.source,
                };
                answer(backend.put_chat(owner, chat).await?)
            }
            "chats.get" => {
                let a: ById = parse(args)?;
                answer(backend.get_chat(owner, &a.id).await?)
            }
            "chats.list" => {
                let a: Paged = parse(args)?;
                answer(backend.list_chats(owner, page(a.limit, a.cursor)?).await?)
            }
            "chats.rename" => {
                let a: Rename = parse(args)?;
                answer(backend.rename_chat(owner, &a.id, &a.title).await?)
            }
            "chats.delete" => {
                let a: ById = parse(args)?;
                Ok(json!({ "deleted": backend.delete_chat(owner, &a.id).await? }))
            }
            "messages.put" => {
                let a: MessagePutArgs = parse(args)?;
                let message = MessagePut {
                    chat_id: a.chat_id,
                    key: record_key(a.msg_id, a.legacy_key)?,
                    ord: a.ord,
                    json: a.json,
                    content_at: a.content_at,
                    blob_refs: unique("blobRefs", a.blob_refs)?,
                };
                answer(backend.put_message(owner, message).await?)
            }
            "messages.get" => {
                let a: OneMessage = parse(args)?;
                answer(backend.get_message(owner, &a.chat_id, &a.msg_id).await?)
            }
            "messages.list" => {
                let a: ListMessages = parse(args)?;
                let query = MessageQuery {
                    chat_id: a.chat_id,
                    from_ord: a.from_ord,
                    to_ord: a.to_ord,
                };
                let page = page(a.limit, a.cursor)?;
                answer(backend.list_messages(owner, query, page).await?)
            }
            "messages.delete" => {
                let a: DeleteMessage = parse(args)?;
                let deleted = backend
                    .delete_message(owner, &a.chat_id, &a.msg_id, a.content_at)
                    .await?;
                Ok(json!({ "deleted": deleted }))
            }
            "messages.saveChat" => {
                let a: SaveChatArgs = parse(args)?;
                let messages = a
                    .messages
                    .into_iter()
                    .map(|m| {
                        Ok(SaveChatMessage {
                            message: ChatMessage::new(m.json)?,
                            blob_refs: unique("blobRefs", m.blob_refs)?,
                        })
                    })
                    .collect::<StorageResult<_>>()?;
                let base = a
                    .base
                    .map(|b| {
                        StorageResult::Ok(MergeBase {
                            content_at: b.content_at,
                            change_seq: b.change_seq,
                            known: unique("base.known", b.known)?,
                        })
                    })
                    .transpose()?;
                let chat = SaveChat {
                    id: a.id,
                    title: a.title,
                    created_at: a.created_at,
                    content_at: a.content_at,
                    usage: a.usage,
                    source: a.source,
                    messages,
                    base,
                    voice_message: a.texts.and_then(|t| t.voice_message),
                };
                answer(backend.save_chat(owner, chat).await?)
            }
            "messages.patchChat" => {
                let a: PatchChatArgs = parse(args)?;
                let put = a
                    .put
                    .into_iter()
                    .map(|p| {
                        Ok(PatchChatMessage {
                            message: ChatMessage::new(p.json)?,
                            blob_refs: unique("blobRefs", p.blob_refs)?,
                            after: p.after,
                        })
                    })
                    .collect::<StorageResult<_>>()?;
                let patch = PatchChat {
                    id: a.id,
                    since: a.since,
                    title: a.title,
                    created_at: a.created_at,
                    content_at: a.content_at,
                    usage: a.usage,
                    source: a.source,
                    put,
                    remove: a.remove,
                };
                Ok(match backend.patch_chat(owner, patch).await? {
                    Patched::Stale => json!({ "stale": true, "chat": null }),
                    Patched::Saved(chat) => json!({ "stale": false, "chat": chat }),
                })
            }
            "session.append" => {
                let a: SessionItems = parse(args)?;
                if a.items.is_empty() {
                    return Err(StorageError::invalid("items is empty"));
                }
                let count = backend
                    .append_session(owner, &a.session_id, a.items)
                    .await?;
                Ok(json!({ "count": count }))
            }
            "session.read" => {
                let a: SessionRead = parse(args)?;
                let from = from_one("fromSeq", a.from_seq)?;
                let page = page(a.limit, a.cursor)?;
                answer(
                    backend
                        .read_session(owner, &a.session_id, from, page)
                        .await?,
                )
            }
            "session.replace" => {
                let a: SessionItems = parse(args)?;
                let count = backend
                    .replace_session(owner, &a.session_id, a.items)
                    .await?;
                Ok(json!({ "count": count }))
            }
            "session.delete" => {
                let a: BySession = parse(args)?;
                let deleted = backend.delete_session(owner, &a.session_id).await?;
                Ok(json!({ "deleted": deleted }))
            }
            "runs.save" => {
                let a: RunSaveArgs = parse(args)?;
                let run = RunSave {
                    run: record_key(a.run_id, a.legacy_key)?,
                    session_id: a.session_id,
                    status: a.status,
                    resumable: a.resumable,
                    snapshot: a.snapshot,
                };
                answer(backend.save_run(owner, run).await?)
            }
            "runs.get" => {
                let a: ByRun = parse(args)?;
                answer(backend.get_run(owner, &a.run_id).await?)
            }
            "runs.listInterrupted" => {
                let a: Interrupted = parse(args)?;
                let page = page(a.limit, a.cursor)?;
                answer(
                    backend
                        .list_interrupted_runs(owner, a.session_id.as_ref(), page)
                        .await?,
                )
            }
            "runs.delete" => {
                let a: ByRun = parse(args)?;
                Ok(json!({ "deleted": backend.delete_run(owner, &a.run_id).await? }))
            }
            "runs.journalAppend" => {
                let a: Journal = parse(args)?;
                answer(
                    backend
                        .append_journal(owner, &a.run_id, &a.entry_id, a.json)
                        .await?,
                )
            }
            "runs.journalRead" => {
                let a: JournalRead = parse(args)?;
                let from = from_one("fromN", a.from_n)?;
                let page = page(a.limit, a.cursor)?;
                answer(backend.read_journal(owner, &a.run_id, from, page).await?)
            }
            "files.put" => {
                let a: FilePutArgs = parse(args)?;
                let content = match (a.inline, a.sha256) {
                    (Some(bytes), None) => FileContent::Inline(bytes.0),
                    (None, Some(sha256)) => FileContent::Blob(sha256),
                    _ => {
                        return Err(StorageError::invalid(
                            "exactly one of sha256 and inline is needed",
                        ));
                    }
                };
                let file = FilePut {
                    ns: a.ns,
                    path: record_key(a.path, a.legacy_key)?,
                    mime: a.mime,
                    encoding: a.encoding.unwrap_or_default(),
                    content,
                };
                answer(backend.put_file(owner, file).await?)
            }
            "files.get" => {
                let a: OneFile = parse(args)?;
                answer(backend.get_file(owner, &a.ns, &a.path).await?)
            }
            "files.list" => {
                let a: ListFiles = parse(args)?;
                let prefix = a.prefix.unwrap_or_default();
                let page = page(a.limit, a.cursor)?;
                answer(backend.list_files(owner, &a.ns, &prefix, page).await?)
            }
            "files.delete" => {
                let a: OneFile = parse(args)?;
                Ok(json!({ "deleted": backend.delete_file(owner, &a.ns, &a.path).await? }))
            }
            "blobs.begin" => {
                let a: Begin = parse(args)?;
                answer(backend.begin_blob(owner, &a.sha256, a.size).await?)
            }
            "blobs.putPart" => {
                let a: Part = parse(args)?;
                let parts = backend
                    .put_blob_part(owner, &a.sha256, a.index, a.data.0)
                    .await?;
                Ok(json!({ "parts": parts }))
            }
            "blobs.commit" => {
                let a: ByHash = parse(args)?;
                Ok(json!({ "size": backend.commit_blob(owner, &a.sha256).await? }))
            }
            "blobs.put" => {
                let a: PutBlob = parse(args)?;
                answer(backend.put_blob(owner, a.data.0).await?)
            }
            "blobs.get" => {
                let a: GetBlob = parse(args)?;
                let offset = a.offset.unwrap_or(0);
                answer(backend.get_blob(owner, &a.sha256, offset, a.length).await?)
            }
            "blobs.has" => {
                let a: ByHash = parse(args)?;
                Ok(json!({ "exists": backend.has_blob(owner, &a.sha256).await? }))
            }
            "blobs.collect" => {
                let Nothing {} = parse(args)?;
                Ok(json!({ "removed": backend.collect_blobs(owner).await? }))
            }
            "kv.put" => {
                let a: SettingPutArgs = parse(args)?;
                let key = record_key(a.key, a.legacy_key)?;
                answer(backend.put_setting(owner, &a.ns, key, a.json).await?)
            }
            "kv.get" => {
                let a: OneSetting = parse(args)?;
                answer(backend.get_setting(owner, &a.ns, &a.key).await?)
            }
            "kv.list" => {
                let a: ListSettings = parse(args)?;
                let prefix = a.prefix.unwrap_or_default();
                let page = page(a.limit, a.cursor)?;
                answer(backend.list_settings(owner, &a.ns, &prefix, page).await?)
            }
            "kv.delete" => {
                let a: OneSetting = parse(args)?;
                Ok(json!({ "deleted": backend.delete_setting(owner, &a.ns, &a.key).await? }))
            }
            "search.putDoc" => {
                let a: PutDoc = parse(args)?;
                let doc = SearchDocPut {
                    key: a.key,
                    kind: a.kind,
                    stamp: a.stamp,
                    chunks: a.chunks,
                };
                Ok(json!({ "chunks": backend.put_search_doc(owner, doc).await? }))
            }
            "search.deleteDoc" => {
                let a: ByKey = parse(args)?;
                Ok(json!({ "deleted": backend.delete_search_doc(owner, &a.key).await? }))
            }
            "search.docs" => {
                let a: Paged = parse(args)?;
                let page = page(a.limit, a.cursor)?;
                answer(backend.list_search_docs(owner, page).await?)
            }
            "search.chunks" => {
                let a: Chunks = parse(args)?;
                let page = page(a.limit, a.cursor)?;
                answer(
                    backend
                        .list_search_chunks(owner, a.doc.as_ref(), page)
                        .await?,
                )
            }
            "vectors.setModel" => {
                let a: Model = parse(args)?;
                let model = filled("model", a.model)?;
                answer(backend.set_vector_model(owner, &model).await?)
            }
            "vectors.model" => {
                let Nothing {} = parse(args)?;
                Ok(json!({ "model": backend.vector_model(owner).await? }))
            }
            "vectors.put" => {
                let a: PutVectors = parse(args)?;
                let model = filled("model", a.model)?;
                if a.items.is_empty() {
                    return Err(StorageError::invalid("items is empty"));
                }
                let items = a
                    .items
                    .into_iter()
                    .map(|v| {
                        if v.dim == 0 {
                            return Err(StorageError::invalid("dim starts at 1"));
                        }
                        Ok(VectorItem {
                            text_hash: filled("textHash", v.text_hash)?,
                            dim: v.dim,
                            vec: v.vec.0,
                        })
                    })
                    .collect::<StorageResult<_>>()?;
                Ok(json!({ "count": backend.put_vectors(owner, &model, items).await? }))
            }
            "vectors.list" => {
                let a: Paged = parse(args)?;
                let page = page(a.limit, a.cursor)?;
                answer(backend.list_vectors(owner, page).await?)
            }
            "vectors.keep" => {
                let a: Hashes = parse(args)?;
                let keep = hashes(a.hashes, None)?;
                Ok(json!({ "removed": backend.keep_vectors(owner, keep).await? }))
            }
            "vectors.clear" => {
                let Nothing {} = parse(args)?;
                Ok(json!({ "removed": backend.clear_vectors(owner).await? }))
            }
            "vectors.forget" => {
                let Nothing {} = parse(args)?;
                Ok(json!({ "removed": backend.forget_vectors(owner).await? }))
            }
            "vectors.get" => {
                let a: ModelHashes = parse(args)?;
                let model = filled("model", a.model)?;
                let want = hashes(a.hashes, Some(500))?;
                Ok(json!({ "items": backend.get_vectors(owner, &model, want).await? }))
            }
            "vectors.delete" => {
                let a: Hashes = parse(args)?;
                let gone = hashes(a.hashes, Some(500))?;
                Ok(json!({ "removed": backend.delete_vectors(owner, gone).await? }))
            }
            "tombstones.purge" => {
                let a: Purge = parse(args)?;
                Ok(json!({ "removed": backend.purge_tombstones(owner, a.before).await? }))
            }
            _ => Err(no_such(op)),
        }
    }

    /// Serve the runner over stdio until stdin closes: a first line that names the backend, then
    /// an answer for every request line. Nothing else may be written to stdout. The backend is
    /// closed at the end.
    pub async fn serve(mut self, name: &str, version: &str) -> std::io::Result<()> {
        let mut out = tokio::io::stdout();
        let hello = json!({ "harness": { "backend": name, "version": version } });
        out.write_all(line(&hello).as_bytes()).await?;
        out.flush().await?;
        let mut lines = BufReader::new(tokio::io::stdin()).lines();
        while let Some(text) = lines.next_line().await? {
            if text.trim().is_empty() {
                continue;
            }
            let reply = match serde_json::from_str::<Value>(&text) {
                Ok(mut request) => {
                    let id = request.get("id").cloned().unwrap_or(Value::Null);
                    let op = request
                        .get("op")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string();
                    let args = request
                        .get_mut("args")
                        .map_or_else(|| json!({}), Value::take);
                    match self.call(&op, args).await {
                        Ok(result) => json!({ "id": id, "result": result }),
                        Err(e) => json!({
                            "id": id,
                            "error": { "code": e.code.as_str(), "message": e.message },
                        }),
                    }
                }
                Err(e) => json!({
                    "id": null,
                    "error": { "code": "invalid_argument", "message": e.to_string() },
                }),
            };
            out.write_all(line(&reply).as_bytes()).await?;
            out.flush().await?;
        }
        self.backend.close().await.map_err(std::io::Error::other)
    }
}

fn no_such(op: &str) -> StorageError {
    StorageError::invalid(format!("no such operation: {op}"))
}

/// A line of the protocol: a reader may take U+2028 and U+2029 for the end of one, so they go as
/// their escapes.
fn line(value: &Value) -> String {
    let mut text = value
        .to_string()
        .replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029");
    text.push('\n');
    text
}

async fn records(
    backend: &impl ConformanceBackend,
    owner: &Owner,
    kind: RecordKind,
    verb: &str,
    op: &str,
    args: Map<String, Value>,
) -> StorageResult<Value> {
    match verb {
        "put" => {
            let a: RecordPutArgs = parse(args)?;
            let key = record_key(a.id, a.legacy_key)?;
            answer(backend.put_record(owner, kind, key, a.json).await?)
        }
        "get" => {
            let a: ById = parse(args)?;
            answer(backend.get_record(owner, kind, &a.id).await?)
        }
        "list" => {
            let a: Paged = parse(args)?;
            let page = page(a.limit, a.cursor)?;
            answer(backend.list_records(owner, kind, page).await?)
        }
        "delete" => {
            let a: ById = parse(args)?;
            let deleted = backend.delete_record(owner, kind, &a.id).await?;
            Ok(json!({ "deleted": deleted }))
        }
        _ => Err(no_such(op)),
    }
}
