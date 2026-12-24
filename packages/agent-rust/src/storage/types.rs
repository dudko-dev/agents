//! The names and values of the ports. A name or a time is checked when it is made; what an
//! operation answers is plain data.

use super::checks;
use super::error::{StorageError, StorageResult};
use super::keys::legacy_id;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::fmt;

/// The bytes a catalogue entry may hold itself; more goes to the byte store.
pub const INLINE_MAX_BYTES: usize = 65_536;
/// How long the collector keeps a blob nothing references, from the last time it was used.
pub const BLOB_GRACE_MS: i64 = 86_400_000;
pub const PAGE_DEFAULT: u32 = 50;
pub const PAGE_MAX: u32 = 500;
/// The longest [`Id`], in characters (code points).
pub const ID_MAX_CHARS: usize = 1024;
/// The logical version of the model; a store of a newer one is refused.
pub const SCHEMA_VERSION: u32 = 1;
const OWNER_OR_NS_MAX_CHARS: usize = 256;
const MILLIS_MAX: i64 = 8_640_000_000_000_000;

fn checked_text(what: &str, text: &str, max: usize) -> StorageResult<()> {
    let n = text.chars().count();
    if n == 0 || n > max {
        return Err(StorageError::invalid(format!(
            "{what} must be 1..{max} characters"
        )));
    }
    if text.chars().any(|c| c < '\u{20}' || c == '\u{7f}') {
        return Err(StorageError::invalid(format!(
            "{what} must have no control characters"
        )));
    }
    Ok(())
}

macro_rules! name {
    ($(#[$doc:meta])* $name:ident, $check:expr) => {
        $(#[$doc])*
        #[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize)]
        pub struct $name(String);

        impl $name {
            pub fn new(text: impl Into<String>) -> StorageResult<Self> {
                let text = text.into();
                let check: fn(&str) -> StorageResult<()> = $check;
                check(&text)?;
                Ok(Self(text))
            }

            pub fn as_str(&self) -> &str {
                &self.0
            }

            pub fn into_string(self) -> String {
                self.0
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str(&self.0)
            }
        }

        impl<'de> Deserialize<'de> for $name {
            fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
                Self::new(String::deserialize(d)?).map_err(serde::de::Error::custom)
            }
        }
    };
}

name!(
    /// Whose data it is: [`Owner::local`] on a device, the authenticated user on a server. An
    /// owner never sees another's rows, blobs or counters. 1..256 characters, no controls.
    Owner,
    |t| checked_text("an owner", t, OWNER_OR_NS_MAX_CHARS)
);
name!(
    /// A key part: a chat, message, session or run id, a path, a skill's name, a setting's key.
    /// 1..1024 characters, no controls; ordered by code point (the order of `String`).
    Id,
    |t| checked_text("an id", t, ID_MAX_CHARS)
);
name!(
    /// A namespace of files or settings: 1..256 characters, no controls and no `:`.
    Ns,
    |t| {
        checked_text("a namespace", t, OWNER_OR_NS_MAX_CHARS)?;
        if t.contains(':') {
            return Err(StorageError::invalid("a namespace must have no colon"));
        }
        Ok(())
    }
);
name!(
    /// The name of a blob: the lower-case hex SHA-256 of its bytes.
    BlobHash,
    |t| {
        if t.len() == 64 && t.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
            Ok(())
        } else {
            Err(StorageError::invalid(
                "a blob is named by 64 lower-case hex digits",
            ))
        }
    }
);

impl Owner {
    /// The owner of a device's own data.
    pub fn local() -> Self {
        Self("local".into())
    }
}

impl Default for Owner {
    fn default() -> Self {
        Self::local()
    }
}

impl BlobHash {
    /// The name of these bytes.
    pub fn of(bytes: &[u8]) -> Self {
        use fmt::Write;
        let mut hex = String::with_capacity(64);
        for b in Sha256::digest(bytes) {
            let _ = write!(hex, "{b:02x}");
        }
        Self(hex)
    }
}

/// A time in milliseconds since 1970, 0..8 640 000 000 000 000.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize)]
pub struct Millis(i64);

impl Millis {
    pub const ZERO: Millis = Millis(0);

    pub fn new(ms: i64) -> StorageResult<Self> {
        if (0..=MILLIS_MAX).contains(&ms) {
            Ok(Self(ms))
        } else {
            Err(StorageError::invalid(format!("{ms} is not a time")))
        }
    }

    /// The nearest time to `ms`.
    pub fn clamped(ms: i64) -> Self {
        Self(ms.clamp(0, MILLIS_MAX))
    }

    pub fn get(self) -> i64 {
        self.0
    }
}

impl<'de> Deserialize<'de> for Millis {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        Self::new(i64::deserialize(d)?).map_err(serde::de::Error::custom)
    }
}

/// Items of a page: 1..500, 50 by default.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Limit(u32);

impl Limit {
    pub const MAX: Limit = Limit(PAGE_MAX);

    pub fn new(n: u32) -> StorageResult<Self> {
        if (1..=PAGE_MAX).contains(&n) {
            Ok(Self(n))
        } else {
            Err(StorageError::invalid(format!(
                "limit must be 1..{PAGE_MAX}"
            )))
        }
    }

    pub fn get(self) -> u32 {
        self.0
    }
}

impl Default for Limit {
    fn default() -> Self {
        Self(PAGE_DEFAULT)
    }
}

/// Which page of a list: how many items, and the `next` of the page before (none: the first).
#[derive(Clone, Debug, Default)]
pub struct PageRequest {
    pub limit: Limit,
    pub cursor: Option<String>,
}

impl PageRequest {
    pub fn first(limit: Limit) -> Self {
        Self {
            limit,
            cursor: None,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Page<T> {
    pub items: Vec<T>,
    /// The cursor of the next page; none on the last one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
}

/// The key of a record a write names: its id, and - when the record comes from an older store
/// whose key broke the rules of an id - that key, which the row keeps and a backup writes back.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RecordKey {
    id: Id,
    legacy: Option<String>,
}

impl RecordKey {
    pub fn new(id: Id) -> Self {
        Self { id, legacy: None }
    }

    /// `id` with the older store's key: `invalid_argument` unless `id` is its [`legacy_id`].
    pub fn with_legacy(id: Id, original: impl Into<String>) -> StorageResult<Self> {
        let original = original.into();
        if legacy_id(&original) != id.as_str() {
            return Err(StorageError::invalid(format!(
                "{id} is not the id of the legacy key given"
            )));
        }
        Ok(Self {
            id,
            legacy: Some(original),
        })
    }

    /// The key an older store's key gets here (what a migration writes).
    pub fn from_legacy(original: &str) -> Self {
        let id = legacy_id(original);
        let legacy = (id != original).then(|| original.to_string());
        Self { id: Id(id), legacy }
    }

    pub fn id(&self) -> &Id {
        &self.id
    }

    /// The older store's key, when this write names one. A write that names none leaves what the
    /// row has.
    pub fn legacy(&self) -> Option<&str> {
        self.legacy.as_deref()
    }
}

impl From<Id> for RecordKey {
    fn from(id: Id) -> Self {
        Self::new(id)
    }
}

/// Standard padded base64 in JSON.
pub(crate) mod base64_bytes {
    use super::*;

    pub fn serialize<S: Serializer>(bytes: &[u8], s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&STANDARD.encode(bytes))
    }
}

pub(crate) mod optional_base64 {
    use super::*;

    pub fn serialize<S: Serializer>(bytes: &Option<Vec<u8>>, s: S) -> Result<S::Ok, S::Error> {
        match bytes {
            Some(b) => s.serialize_str(&STANDARD.encode(b)),
            None => s.serialize_none(),
        }
    }
}

// ---- chats and messages

/// `chats.put`: a chat's header, whole.
#[derive(Clone, Debug)]
pub struct ChatPut {
    pub key: RecordKey,
    pub title: String,
    pub created_at: Millis,
    /// When the content last changed; the list is ordered by it.
    pub content_at: Millis,
    /// `Value::Null` for none.
    pub usage: Value,
    pub source: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatHeader {
    pub id: String,
    pub title: String,
    pub created_at: Millis,
    pub content_at: Millis,
    pub usage: Value,
    pub source: Option<String>,
    pub legacy_key: Option<String>,
    pub change_seq: u64,
    pub updated_at: Millis,
    /// The chat's live messages, counted in the transaction that read or wrote this header; a
    /// backend may leave it out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message_count: Option<u64>,
}

/// `messages.put`: one message at its place.
#[derive(Clone, Debug)]
pub struct MessagePut {
    pub chat_id: Id,
    pub key: RecordKey,
    pub ord: f64,
    pub json: Value,
    pub content_at: Millis,
    /// The blobs the message holds from now on; each must be complete.
    pub blob_refs: BTreeSet<BlobHash>,
}

/// `messages.list`: a chat's messages, or a stretch of them.
#[derive(Clone, Debug)]
pub struct MessageQuery {
    pub chat_id: Id,
    /// Inclusive.
    pub from_ord: Option<f64>,
    /// Exclusive.
    pub to_ord: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub msg_id: String,
    pub ord: f64,
    pub json: Value,
    pub legacy_key: Option<String>,
    pub change_seq: u64,
    pub updated_at: Millis,
}

/// A message of a chat as the saving rules read it: a JSON object with an `id` and a `role`.
/// Every other field is kept as it is.
#[derive(Clone, Debug, PartialEq)]
pub struct ChatMessage {
    id: Id,
    json: Value,
}

impl ChatMessage {
    /// `invalid_argument` for a value that is not a `ChatMessage` of the contract: an object with
    /// `id` and `role`, whose fields the rules read are of their types.
    pub fn new(json: Value) -> StorageResult<Self> {
        checks::json(&json)?;
        let invalid = |what: &str| StorageError::invalid(format!("a chat message: {what}"));
        let object = json.as_object().ok_or_else(|| invalid("not an object"))?;
        let id = object
            .get("id")
            .and_then(Value::as_str)
            .ok_or_else(|| invalid("no id"))?;
        let id = Id::new(id)?;
        if !object.get("role").is_some_and(Value::is_string) {
            return Err(invalid("no role"));
        }
        if object.get("content").is_some_and(|v| !v.is_string()) {
            return Err(invalid("content is not a string"));
        }
        if object.get("remote").is_some_and(|v| !v.is_boolean()) {
            return Err(invalid("remote is not a boolean"));
        }
        if let Some(usage) = object.get("usage") {
            let usage = usage
                .as_object()
                .ok_or_else(|| invalid("usage is not an object"))?;
            for key in super::merge::USAGE_KEYS {
                if usage.get(key).is_some_and(|v| !v.is_number()) {
                    return Err(invalid("usage holds a value that is not a number"));
                }
            }
        }
        for (list, fields) in [
            ("attachments", ["name", "mediaType"]),
            ("transcripts", ["source", "text"]),
        ] {
            let Some(items) = object.get(list) else {
                continue;
            };
            let items = items
                .as_array()
                .ok_or_else(|| invalid(&format!("{list} is not a list")))?;
            for item in items {
                let item = item
                    .as_object()
                    .ok_or_else(|| invalid(&format!("{list} holds what is not an object")))?;
                if fields
                    .iter()
                    .any(|f| item.get(*f).is_some_and(|v| !v.is_string()))
                {
                    return Err(invalid(&format!(
                        "{list} holds a field that is not a string"
                    )));
                }
            }
        }
        Ok(Self { id, json })
    }

    pub fn id(&self) -> &Id {
        &self.id
    }

    pub fn json(&self) -> &Value {
        &self.json
    }

    /// A turn a window only followed from another; it is never saved from there.
    pub fn is_remote(&self) -> bool {
        self.json.get("remote") == Some(&Value::Bool(true))
    }
}

/// A message of a view being saved, with the blobs it holds.
#[derive(Clone, Debug)]
pub struct SaveChatMessage {
    pub message: ChatMessage,
    pub blob_refs: BTreeSet<BlobHash>,
}

/// What a window last read or wrote of a chat.
#[derive(Clone, Debug)]
pub struct MergeBase {
    pub content_at: Millis,
    /// The header's `changeSeq` it saw (0: it read nothing). It alone says whether the chat was
    /// saved since.
    pub change_seq: u64,
    /// The indexes into `messages` of the messages the window already knew.
    pub known: BTreeSet<usize>,
}

/// `messages.saveChat`: a chat as one window sees it.
#[derive(Clone, Debug)]
pub struct SaveChat {
    pub id: Id,
    pub title: String,
    pub created_at: Millis,
    pub content_at: Millis,
    pub usage: Value,
    pub source: Option<String>,
    /// In reading order.
    pub messages: Vec<SaveChatMessage>,
    pub base: Option<MergeBase>,
    /// The title of a chat of voice messages only, in the person's language.
    pub voice_message: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct SavedChat {
    /// Another window saved the chat since, and the two were merged.
    pub merged: bool,
    pub chat: ChatHeader,
    pub messages: Vec<Message>,
}

/// A message of `messages.patchChat`.
#[derive(Clone, Debug)]
pub struct PatchChatMessage {
    pub message: ChatMessage,
    pub blob_refs: BTreeSet<BlobHash>,
    /// The id right before it in the chat as it will be; none: it is the first.
    pub after: Option<Id>,
}

/// `messages.patchChat`: a chat by what changed in it.
#[derive(Clone, Debug)]
pub struct PatchChat {
    pub id: Id,
    /// The header's `changeSeq` the window last saw.
    pub since: u64,
    pub title: String,
    pub created_at: Millis,
    pub content_at: Millis,
    pub usage: Value,
    pub source: Option<String>,
    /// In reading order.
    pub put: Vec<PatchChatMessage>,
    pub remove: Vec<Id>,
}

/// The answer of `messages.patchChat`.
// One answer, never held in bulk: boxing it would only be noise for a backend.
#[allow(clippy::large_enum_variant)]
#[derive(Clone, Debug)]
pub enum Patched {
    /// The chat is not as the window thinks; nothing was written: save the whole view.
    Stale,
    Saved(ChatHeader),
}

/// The number and time a synced write got.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stamp {
    pub change_seq: u64,
    pub updated_at: Millis,
}

// ---- the session context

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct SessionItem {
    pub seq: u64,
    pub json: Value,
}

// ---- runs

/// `runs.save`: the latest snapshot of a run.
#[derive(Clone, Debug)]
pub struct RunSave {
    pub run: RecordKey,
    pub session_id: Option<Id>,
    pub status: String,
    /// Not finished and steps remain; the port does not read the snapshot.
    pub resumable: bool,
    pub snapshot: Value,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub run_id: String,
    pub session_id: Option<String>,
    pub status: String,
    pub resumable: bool,
    pub snapshot: Value,
    pub legacy_key: Option<String>,
    pub change_seq: u64,
    pub updated_at: Millis,
}

/// A run without its snapshot.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunBrief {
    pub run_id: String,
    pub session_id: Option<String>,
    pub status: String,
    pub updated_at: Millis,
    pub change_seq: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalItem {
    pub n: u64,
    pub entry_id: String,
    pub json: Value,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct JournalAppended {
    pub n: u64,
    /// `false`: the entry was there already and was left as it is.
    pub added: bool,
}

// ---- files and bytes

/// How a file's own tools read its bytes.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FileEncoding {
    #[default]
    Utf8,
    Base64,
}

/// The bytes of a catalogue entry: in it, or a blob of the byte store.
#[derive(Clone, Debug)]
pub enum FileContent {
    /// At most [`INLINE_MAX_BYTES`].
    Inline(Vec<u8>),
    /// A complete blob.
    Blob(BlobHash),
}

/// `files.put`.
#[derive(Clone, Debug)]
pub struct FilePut {
    pub ns: Ns,
    pub path: RecordKey,
    pub mime: Option<String>,
    pub encoding: FileEncoding,
    pub content: FileContent,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileHeader {
    pub ns: String,
    pub path: String,
    pub size: u64,
    pub mime: Option<String>,
    pub encoding: FileEncoding,
    pub sha256: Option<String>,
    pub legacy_key: Option<String>,
    pub change_seq: u64,
    pub updated_at: Millis,
}

/// An entry with its inline bytes (none: its bytes are the blob `header.sha256`).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct File {
    #[serde(flatten)]
    pub header: FileHeader,
    #[serde(serialize_with = "optional_base64::serialize")]
    pub inline: Option<Vec<u8>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum BlobState {
    New,
    Incomplete,
    Complete,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct BlobBegun {
    pub state: BlobState,
    /// The parts written so far.
    pub parts: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct StoredBlob {
    pub sha256: BlobHash,
    pub size: u64,
}

/// A range of a blob's bytes, and the size of the whole.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct BlobBytes {
    #[serde(serialize_with = "base64_bytes::serialize")]
    pub data: Vec<u8>,
    pub size: u64,
}

// ---- records and settings

/// The three record tables of one shape.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RecordKind {
    Skills,
    Lessons,
    /// The memory's facts (`memory_facts`).
    Memory,
}

impl RecordKind {
    /// The group of its operations (`memory` for `memory.put`).
    pub fn op_group(self) -> &'static str {
        match self {
            RecordKind::Skills => "skills",
            RecordKind::Lessons => "lessons",
            RecordKind::Memory => "memory",
        }
    }

    pub fn table(self) -> &'static str {
        match self {
            RecordKind::Skills => "skills",
            RecordKind::Lessons => "lessons",
            RecordKind::Memory => "memory_facts",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    pub id: String,
    pub json: Value,
    pub legacy_key: Option<String>,
    pub change_seq: u64,
    pub updated_at: Millis,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Setting {
    pub key: String,
    pub json: Value,
    pub legacy_key: Option<String>,
    pub change_seq: u64,
    pub updated_at: Millis,
}

// ---- search

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DocKind {
    File,
    Chat,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Chunk {
    pub text: String,
    /// The chunk's words for BM25F; the port stores them as they are.
    pub terms: String,
    /// The key of the chunk's vector.
    pub text_hash: String,
}

/// `search.putDoc`: a document and its chunks, chunk `n` at place `n`.
#[derive(Clone, Debug)]
pub struct SearchDocPut {
    /// `file:<path>` or `chat:<id>`.
    pub key: Id,
    pub kind: DocKind,
    /// Says the document changed; the indexer compares it.
    pub stamp: String,
    pub chunks: Vec<Chunk>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct SearchDoc {
    pub key: String,
    pub kind: DocKind,
    pub stamp: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchChunk {
    pub doc: String,
    pub n: u64,
    pub text: String,
    pub terms: String,
    pub text_hash: String,
}

/// A vector: `dim` little-endian float32 numbers, `4 * dim` bytes.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VectorItem {
    pub text_hash: String,
    pub dim: u32,
    #[serde(serialize_with = "base64_bytes::serialize")]
    pub vec: Vec<u8>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct VectorModelSet {
    pub model: String,
    /// The vectors of the model before that were removed.
    pub cleared: u64,
}

// ---- housekeeping

/// Where a one-time move from an older store got to.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImportState {
    pub store: String,
    pub last_key: Option<String>,
    pub done: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Scrubbed {
    pub scrubbed: u64,
    /// Rows are left to look at from here.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreInfo {
    pub schema_version: u32,
}

// ---- notices

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum NoticeKind {
    Chats,
    Session,
    Runs,
    Files,
    Skills,
    Lessons,
    Memory,
    Kv,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum NoticeOp {
    Put,
    Delete,
    Clear,
}

/// What a backend tells others after a write COMMITTED: which kind of thing, what was done, which
/// one - never a value.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Notice {
    pub kind: NoticeKind,
    pub op: NoticeOp,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub namespace: Option<String>,
}

impl Notice {
    pub fn new(kind: NoticeKind, op: NoticeOp, key: impl Into<String>) -> Self {
        Self {
            kind,
            op,
            key: Some(key.into()),
            namespace: None,
        }
    }

    pub fn in_namespace(mut self, ns: impl Into<String>) -> Self {
        self.namespace = Some(ns.into());
        self
    }
}
