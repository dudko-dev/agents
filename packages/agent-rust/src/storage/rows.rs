//! The model's rows, one struct per table, with the names `spec/model.schema.json` gives their
//! columns: what `conformance.dump` shows and `conformance.load` takes. A backend may keep its
//! tables any way it likes; these are what it must be able to show.

use super::types::{DocKind, FileEncoding, Millis};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Bytes as standard padded base64 in a row.
mod b64 {
    use base64::Engine;
    use base64::engine::general_purpose::STANDARD;
    use serde::{Deserialize, Deserializer, Serializer};

    pub fn serialize<S: Serializer>(bytes: &[u8], s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&STANDARD.encode(bytes))
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<u8>, D::Error> {
        STANDARD
            .decode(String::deserialize(d)?)
            .map_err(serde::de::Error::custom)
    }
}

mod optional_b64 {
    use base64::Engine;
    use base64::engine::general_purpose::STANDARD;
    use serde::{Deserialize, Deserializer, Serializer};

    pub fn serialize<S: Serializer>(bytes: &Option<Vec<u8>>, s: S) -> Result<S::Ok, S::Error> {
        match bytes {
            Some(b) => s.serialize_str(&STANDARD.encode(b)),
            None => s.serialize_none(),
        }
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Vec<u8>>, D::Error> {
        Option::<String>::deserialize(d)?
            .map(|text| STANDARD.decode(text).map_err(serde::de::Error::custom))
            .transpose()
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChatRow {
    pub owner_id: String,
    pub id: String,
    pub title: String,
    pub created_at: Millis,
    pub content_at: Millis,
    pub usage: Value,
    pub source: Option<String>,
    pub legacy_key: Option<String>,
    pub change_seq: u64,
    pub updated_at: Millis,
    pub deleted_at: Option<Millis>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MessageRow {
    pub owner_id: String,
    pub chat_id: String,
    pub msg_id: String,
    pub ord: f64,
    pub json: Value,
    pub legacy_key: Option<String>,
    pub change_seq: u64,
    pub updated_at: Millis,
    pub deleted_at: Option<Millis>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SessionMessageRow {
    pub owner_id: String,
    pub session_id: String,
    pub seq: u64,
    pub json: Value,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunRow {
    pub owner_id: String,
    pub run_id: String,
    pub session_id: Option<String>,
    pub status: String,
    pub resumable: bool,
    pub snapshot: Value,
    pub legacy_key: Option<String>,
    pub change_seq: u64,
    pub updated_at: Millis,
    pub deleted_at: Option<Millis>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunJournalRow {
    pub owner_id: String,
    pub run_id: String,
    pub entry_id: String,
    pub n: u64,
    pub json: Value,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FileRow {
    pub owner_id: String,
    pub ns: String,
    pub path: String,
    pub size: u64,
    pub mime: Option<String>,
    pub encoding: FileEncoding,
    pub sha256: Option<String>,
    #[serde(with = "optional_b64")]
    pub inline: Option<Vec<u8>>,
    pub legacy_key: Option<String>,
    pub change_seq: u64,
    pub updated_at: Millis,
    pub deleted_at: Option<Millis>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BlobRow {
    pub owner_id: String,
    pub sha256: String,
    pub size: u64,
    pub complete: bool,
    pub created_at: Millis,
    pub last_touched: Millis,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BlobPartRow {
    pub owner_id: String,
    pub sha256: String,
    pub idx: u64,
    #[serde(with = "b64")]
    pub data: Vec<u8>,
}

/// Who holds a blob, ordered as the dump orders them.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RefKind {
    File,
    Message,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BlobRefRow {
    pub owner_id: String,
    pub sha256: String,
    pub ref_kind: RefKind,
    /// [`ref_id`](super::ref_id) of the holder's key.
    pub ref_id: String,
}

/// A row of `skills`, `lessons` or `memory_facts`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecordRow {
    pub owner_id: String,
    pub id: String,
    pub json: Value,
    pub legacy_key: Option<String>,
    pub change_seq: u64,
    pub updated_at: Millis,
    pub deleted_at: Option<Millis>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KvRow {
    pub owner_id: String,
    pub ns: String,
    pub key: String,
    pub json: Value,
    pub legacy_key: Option<String>,
    pub change_seq: u64,
    pub updated_at: Millis,
    pub deleted_at: Option<Millis>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SearchDocRow {
    pub owner_id: String,
    pub key: String,
    pub kind: DocKind,
    pub stamp: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SearchChunkRow {
    pub owner_id: String,
    pub doc: String,
    pub n: u64,
    pub text: String,
    pub terms: String,
    pub text_hash: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VectorRow {
    pub owner_id: String,
    pub model: String,
    pub text_hash: String,
    pub dim: u32,
    #[serde(with = "b64")]
    pub vec: Vec<u8>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MetaRow {
    pub key: String,
    pub value: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OwnerStateRow {
    pub owner_id: String,
    /// The last `changeSeq` issued to the owner; 0 before the first write.
    pub change_seq: u64,
    pub vectors_model: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImportStateRow {
    pub store: String,
    pub last_key: Option<String>,
    pub done: bool,
}

/// A table of the model, as `conformance.dump` names it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Table {
    Chats,
    Messages,
    SessionMessages,
    Runs,
    RunJournal,
    Files,
    Blobs,
    BlobParts,
    BlobRefs,
    Skills,
    Lessons,
    MemoryFacts,
    Kv,
    SearchDocs,
    SearchChunks,
    Vectors,
    Meta,
    OwnerState,
    ImportState,
}

/// Tables with their rows, each in the order of its primary key (strings by code point, numbers
/// by value). `None`: the table was not asked for (dump), or is empty (load).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Dump {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chats: Option<Vec<ChatRow>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub messages: Option<Vec<MessageRow>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_messages: Option<Vec<SessionMessageRow>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runs: Option<Vec<RunRow>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_journal: Option<Vec<RunJournalRow>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub files: Option<Vec<FileRow>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blobs: Option<Vec<BlobRow>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blob_parts: Option<Vec<BlobPartRow>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blob_refs: Option<Vec<BlobRefRow>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skills: Option<Vec<RecordRow>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lessons: Option<Vec<RecordRow>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub memory_facts: Option<Vec<RecordRow>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kv: Option<Vec<KvRow>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub search_docs: Option<Vec<SearchDocRow>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub search_chunks: Option<Vec<SearchChunkRow>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vectors: Option<Vec<VectorRow>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub meta: Option<Vec<MetaRow>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner_state: Option<Vec<OwnerStateRow>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub import_state: Option<Vec<ImportStateRow>>,
}
