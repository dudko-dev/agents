//! A backend in memory, following the contract's reference (`storage/reference/memory.ts`): rows
//! of the model in ordered maps, a transaction a copy of them that replaces them on commit. For
//! tests and short-lived use: every write copies the whole store.

use super::conformance::{ConformanceBackend, CrashPoint, CrashRows};
use super::rows::*;
use super::*;
use async_trait::async_trait;
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;
use std::cmp::{Ordering, Reverse};
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::sync::{Mutex, MutexGuard, PoisonError};
use tokio::sync::broadcast;

type Key2 = (String, String);
type Key3 = (String, String, String);
type Numbered = (String, String, u64);

fn k2(a: &str, b: &str) -> Key2 {
    (a.into(), b.into())
}

fn k3(a: &str, b: &str, c: &str) -> Key3 {
    (a.into(), b.into(), c.into())
}

#[derive(Clone)]
struct State {
    chats: BTreeMap<Key2, ChatRow>,
    messages: BTreeMap<Key3, MessageRow>,
    session_messages: BTreeMap<Numbered, SessionMessageRow>,
    runs: BTreeMap<Key2, RunRow>,
    run_journal: BTreeMap<Key3, RunJournalRow>,
    files: BTreeMap<Key3, FileRow>,
    blobs: BTreeMap<Key2, BlobRow>,
    blob_parts: BTreeMap<Numbered, BlobPartRow>,
    blob_refs: BTreeMap<(String, String, RefKind, String), BlobRefRow>,
    skills: BTreeMap<Key2, RecordRow>,
    lessons: BTreeMap<Key2, RecordRow>,
    memory_facts: BTreeMap<Key2, RecordRow>,
    kv: BTreeMap<Key3, KvRow>,
    search_docs: BTreeMap<Key2, SearchDocRow>,
    search_chunks: BTreeMap<Numbered, SearchChunkRow>,
    vectors: BTreeMap<Key3, VectorRow>,
    owner_state: BTreeMap<String, OwnerStateRow>,
    import_state: BTreeMap<String, ImportStateRow>,
    meta: BTreeMap<String, String>,
}

impl State {
    fn empty() -> Self {
        Self {
            chats: BTreeMap::new(),
            messages: BTreeMap::new(),
            session_messages: BTreeMap::new(),
            runs: BTreeMap::new(),
            run_journal: BTreeMap::new(),
            files: BTreeMap::new(),
            blobs: BTreeMap::new(),
            blob_parts: BTreeMap::new(),
            blob_refs: BTreeMap::new(),
            skills: BTreeMap::new(),
            lessons: BTreeMap::new(),
            memory_facts: BTreeMap::new(),
            kv: BTreeMap::new(),
            search_docs: BTreeMap::new(),
            search_chunks: BTreeMap::new(),
            vectors: BTreeMap::new(),
            owner_state: BTreeMap::new(),
            import_state: BTreeMap::new(),
            meta: BTreeMap::from([("schema_version".into(), SCHEMA_VERSION.to_string())]),
        }
    }

    fn records(&self, kind: RecordKind) -> &BTreeMap<Key2, RecordRow> {
        match kind {
            RecordKind::Skills => &self.skills,
            RecordKind::Lessons => &self.lessons,
            RecordKind::Memory => &self.memory_facts,
        }
    }

    fn records_mut(&mut self, kind: RecordKind) -> &mut BTreeMap<Key2, RecordRow> {
        match kind {
            RecordKind::Skills => &mut self.skills,
            RecordKind::Lessons => &mut self.lessons,
            RecordKind::Memory => &mut self.memory_facts,
        }
    }

    fn live_chat(&self, owner: &Owner, id: &Id) -> Option<&ChatRow> {
        self.chats
            .get(&k2(owner.as_str(), id.as_str()))
            .filter(|r| r.deleted_at.is_none())
    }

    /// A chat's live messages in reading order.
    fn live_messages(&self, owner: &str, chat_id: &str) -> Vec<&MessageRow> {
        let mut rows: Vec<&MessageRow> = self
            .messages
            .values()
            .filter(|r| r.owner_id == owner && r.chat_id == chat_id && r.deleted_at.is_none())
            .collect();
        rows.sort_by(|a, b| {
            a.ord
                .total_cmp(&b.ord)
                .then_with(|| a.msg_id.cmp(&b.msg_id))
        });
        rows
    }

    fn header(&self, row: &ChatRow) -> ChatHeader {
        ChatHeader {
            id: row.id.clone(),
            title: row.title.clone(),
            created_at: row.created_at,
            content_at: row.content_at,
            usage: row.usage.clone(),
            source: row.source.clone(),
            legacy_key: row.legacy_key.clone(),
            change_seq: row.change_seq,
            updated_at: row.updated_at,
            message_count: Some(self.live_messages(&row.owner_id, &row.id).len() as u64),
        }
    }

    fn holder_refs(&self, owner: &str, kind: RefKind, holder: &str) -> BTreeSet<String> {
        self.blob_refs
            .values()
            .filter(|r| r.owner_id == owner && r.ref_kind == kind && r.ref_id == holder)
            .map(|r| r.sha256.clone())
            .collect()
    }

    fn complete_blob(&self, owner: &str, sha256: &str) -> Option<&BlobRow> {
        self.blobs.get(&k2(owner, sha256)).filter(|b| b.complete)
    }

    /// The chat as the saving rules read it.
    fn stored_chat(&self, owner: &Owner, row: &ChatRow) -> StorageResult<StoredChat> {
        let messages = self
            .live_messages(owner.as_str(), &row.id)
            .into_iter()
            .map(|m| {
                let holder = ref_id(&[&m.chat_id, &m.msg_id]);
                Ok(StoredMessage {
                    msg_id: m.msg_id.clone(),
                    ord: m.ord,
                    json: m.json.clone(),
                    refs: self
                        .holder_refs(owner.as_str(), RefKind::Message, &holder)
                        .into_iter()
                        .map(BlobHash::new)
                        .collect::<StorageResult<_>>()?,
                })
            })
            .collect::<StorageResult<_>>()?;
        Ok(StoredChat {
            title: row.title.clone(),
            created_at: row.created_at,
            content_at: row.content_at,
            usage: row.usage.clone(),
            source: row.source.clone(),
            change_seq: row.change_seq,
            messages,
        })
    }

    fn vectors_model(&self, owner: &str) -> Option<String> {
        self.owner_state
            .get(owner)
            .and_then(|r| r.vectors_model.clone())
    }

    fn owner_row(&mut self, owner: &str) -> &mut OwnerStateRow {
        self.owner_state
            .entry(owner.into())
            .or_insert_with(|| OwnerStateRow {
                owner_id: owner.into(),
                change_seq: 0,
                vectors_model: None,
            })
    }
}

/// A row that keeps a tombstone.
trait Synced: Clone + PartialEq {
    fn owner(&self) -> &str;
    fn deleted_at(&self) -> Option<Millis>;
    fn delete(&mut self, stamp: Stamp);
    /// What a tombstone holds in every column but its key and the sync fields.
    fn blank(&mut self);
}

macro_rules! synced {
    ($row:ty, |$r:ident| $blank:block) => {
        impl Synced for $row {
            fn owner(&self) -> &str {
                &self.owner_id
            }
            fn deleted_at(&self) -> Option<Millis> {
                self.deleted_at
            }
            fn delete(&mut self, stamp: Stamp) {
                self.change_seq = stamp.change_seq;
                self.updated_at = stamp.updated_at;
                self.deleted_at = Some(stamp.updated_at);
            }
            fn blank(&mut self) {
                let $r = self;
                $blank
            }
        }
    };
}

synced!(ChatRow, |r| {
    r.title = String::new();
    r.created_at = Millis::ZERO;
    r.content_at = Millis::ZERO;
    r.usage = Value::Null;
    r.source = None;
});
synced!(MessageRow, |r| {
    r.ord = 0.0;
    r.json = Value::Null;
});
synced!(RunRow, |r| {
    r.session_id = None;
    r.status = String::new();
    r.resumable = false;
    r.snapshot = Value::Null;
});
synced!(FileRow, |r| {
    r.size = 0;
    r.mime = None;
    r.encoding = FileEncoding::Utf8;
    r.sha256 = None;
    r.inline = Some(Vec::new());
});
synced!(RecordRow, |r| {
    r.json = Value::Null;
});
synced!(KvRow, |r| {
    r.json = Value::Null;
});

/// One writing transaction.
struct Tx {
    s: State,
    rows: CrashRows,
    notices: Vec<Notice>,
    now: Millis,
}

impl Tx {
    /// The owner's next `changeSeq`, and now.
    fn stamp(&mut self, owner: &str) -> Stamp {
        let row = self.s.owner_row(owner);
        row.change_seq += 1;
        Stamp {
            change_seq: row.change_seq,
            updated_at: self.now,
        }
    }

    fn notice(&mut self, kind: NoticeKind, op: NoticeOp, key: &str) {
        self.notices.push(Notice::new(kind, op, key));
    }

    /// Mark a live row deleted and blank it, in one write.
    fn tombstone<R: Synced>(&mut self, mut row: R) -> StorageResult<R> {
        let stamp = self.stamp(row.owner());
        row.delete(stamp);
        row.blank();
        self.rows.row()?;
        Ok(row)
    }

    fn touch_blob(&mut self, owner: &str, sha256: &str) -> StorageResult<()> {
        if let Some(blob) = self.s.blobs.get_mut(&k2(owner, sha256)) {
            self.rows.row()?;
            blob.last_touched = blob.last_touched.max(self.now);
        }
        Ok(())
    }

    fn remove_ref(
        &mut self,
        owner: &str,
        sha256: &str,
        kind: RefKind,
        holder: &str,
    ) -> StorageResult<()> {
        self.rows.row()?;
        self.s
            .blob_refs
            .remove(&(owner.into(), sha256.into(), kind, holder.into()));
        self.touch_blob(owner, sha256)
    }

    /// Make the holder's references exactly `want`, each a complete blob.
    fn set_refs(
        &mut self,
        owner: &str,
        kind: RefKind,
        holder: &str,
        want: &BTreeSet<BlobHash>,
    ) -> StorageResult<()> {
        if let Some(sha) = want
            .iter()
            .find(|sha| self.s.complete_blob(owner, sha.as_str()).is_none())
        {
            return Err(StorageError::blob_missing(sha.as_str()));
        }
        let have = self.s.holder_refs(owner, kind, holder);
        for sha in &have {
            if !want.iter().any(|w| w.as_str() == sha) {
                self.remove_ref(owner, sha, kind, holder)?;
            }
        }
        for sha in want.iter().filter(|sha| !have.contains(sha.as_str())) {
            self.rows.row()?;
            self.s.blob_refs.insert(
                (owner.into(), sha.to_string(), kind, holder.into()),
                BlobRefRow {
                    owner_id: owner.into(),
                    sha256: sha.to_string(),
                    ref_kind: kind,
                    ref_id: holder.into(),
                },
            );
        }
        Ok(())
    }

    fn drop_refs(&mut self, owner: &str, kind: RefKind, holder: &str) -> StorageResult<()> {
        for sha in self.s.holder_refs(owner, kind, holder) {
            self.remove_ref(owner, &sha, kind, holder)?;
        }
        Ok(())
    }

    fn put_chat_row(&mut self, row: ChatRow) -> StorageResult<()> {
        self.rows.row()?;
        self.s.chats.insert(k2(&row.owner_id, &row.id), row);
        Ok(())
    }

    fn put_message_row(&mut self, row: MessageRow) -> StorageResult<()> {
        self.rows.row()?;
        self.s
            .messages
            .insert(k3(&row.owner_id, &row.chat_id, &row.msg_id), row);
        Ok(())
    }

    fn delete_message_row(&mut self, owner: &str, chat: &str, msg: &str) -> StorageResult<()> {
        if let Some(row) = self.s.messages.get(&k3(owner, chat, msg)).cloned() {
            let dead = self.tombstone(row)?;
            self.s.messages.insert(k3(owner, chat, msg), dead);
        }
        self.drop_refs(owner, RefKind::Message, &ref_id(&[chat, msg]))
    }

    /// A chat's header after its content changed: `contentAt` only moves forward.
    fn touch_chat(&mut self, mut chat: ChatRow, content_at: Millis) -> StorageResult<()> {
        let stamp = self.stamp(&chat.owner_id);
        chat.content_at = chat.content_at.max(content_at);
        chat.change_seq = stamp.change_seq;
        chat.updated_at = stamp.updated_at;
        self.put_chat_row(chat)
    }

    /// Write what a save or a patch plans.
    fn run_plan(&mut self, owner: &Owner, chat_id: &Id, plan: &SavePlan) -> StorageResult<()> {
        let (owner, chat_id) = (owner.as_str(), chat_id.as_str());
        if let Some(sha) = plan
            .blobs
            .iter()
            .find(|sha| self.s.complete_blob(owner, sha.as_str()).is_none())
        {
            return Err(StorageError::blob_missing(sha.as_str()));
        }
        for msg_id in &plan.remove {
            self.delete_message_row(owner, chat_id, msg_id)?;
        }
        for write in &plan.write {
            let legacy_key = self
                .s
                .messages
                .get(&k3(owner, chat_id, &write.msg_id))
                .and_then(|r| r.legacy_key.clone());
            let stamp = self.stamp(owner);
            self.put_message_row(MessageRow {
                owner_id: owner.into(),
                chat_id: chat_id.into(),
                msg_id: write.msg_id.clone(),
                ord: write.ord,
                json: write.json.clone(),
                legacy_key,
                change_seq: stamp.change_seq,
                updated_at: stamp.updated_at,
                deleted_at: None,
            })?;
            if let Some(refs) = &write.refs {
                let holder = ref_id(&[chat_id, &write.msg_id]);
                self.set_refs(owner, RefKind::Message, &holder, refs)?;
            }
        }
        if let Some(header) = &plan.header {
            let legacy_key = self
                .s
                .chats
                .get(&k2(owner, chat_id))
                .and_then(|r| r.legacy_key.clone());
            let stamp = self.stamp(owner);
            self.put_chat_row(ChatRow {
                owner_id: owner.into(),
                id: chat_id.into(),
                title: header.title.clone(),
                created_at: header.created_at,
                content_at: header.content_at,
                usage: header.usage.clone(),
                source: header.source.clone(),
                legacy_key,
                change_seq: stamp.change_seq,
                updated_at: stamp.updated_at,
                deleted_at: None,
            })?;
        }
        if !plan.is_noop() {
            self.notice(NoticeKind::Chats, NoticeOp::Put, chat_id);
        }
        Ok(())
    }

    /// The header of a chat that is known to be there.
    fn chat_header(&self, owner: &Owner, id: &Id) -> StorageResult<ChatHeader> {
        self.s
            .live_chat(owner, id)
            .map(|row| self.s.header(row))
            .ok_or_else(|| StorageError::internal(format!("chat {id} was not written")))
    }

    fn drop_search_doc(&mut self, owner: &str, key: &str) -> StorageResult<bool> {
        let chunks: Vec<Numbered> = self
            .s
            .search_chunks
            .keys()
            .filter(|(o, doc, _)| o == owner && doc == key)
            .cloned()
            .collect();
        for chunk in chunks {
            self.rows.row()?;
            self.s.search_chunks.remove(&chunk);
        }
        let had = self.s.search_docs.contains_key(&k2(owner, key));
        if had {
            self.rows.row()?;
            self.s.search_docs.remove(&k2(owner, key));
        }
        Ok(had)
    }

    /// Remove the vectors of the owner that `gone` picks; answers how many.
    fn remove_vectors(
        &mut self,
        owner: &str,
        gone: impl Fn(&VectorRow) -> bool,
    ) -> StorageResult<u64> {
        let keys: Vec<Key3> = self
            .s
            .vectors
            .iter()
            .filter(|(_, v)| v.owner_id == owner && gone(v))
            .map(|(k, _)| k.clone())
            .collect();
        for key in &keys {
            self.rows.row()?;
            self.s.vectors.remove(key);
        }
        Ok(keys.len() as u64)
    }

    fn purge<K: Ord + Clone, R: Synced>(
        rows: &mut CrashRows,
        table: &mut BTreeMap<K, R>,
        owner: &str,
        before: Millis,
    ) -> StorageResult<u64> {
        let gone: Vec<K> = table
            .iter()
            .filter(|(_, r)| r.owner() == owner && r.deleted_at().is_some_and(|at| at < before))
            .map(|(k, _)| k.clone())
            .collect();
        for key in &gone {
            rows.row()?;
            table.remove(key);
        }
        Ok(gone.len() as u64)
    }
}

/// An `ord` as a sort key.
#[derive(Clone, Copy, Serialize, serde::Deserialize)]
struct OrdKey(f64);

impl PartialEq for OrdKey {
    fn eq(&self, other: &Self) -> bool {
        self.cmp(other) == Ordering::Equal
    }
}

impl Eq for OrdKey {}

impl PartialOrd for OrdKey {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for OrdKey {
    fn cmp(&self, other: &Self) -> Ordering {
        self.0.total_cmp(&other.0)
    }
}

/// The page of the items after the cursor, in the order of their keys.
fn paged<K: Ord + Clone + Serialize + DeserializeOwned, T>(
    keyset: &Keyset,
    page: &PageRequest,
    items: impl IntoIterator<Item = (K, T)>,
) -> StorageResult<Page<T>> {
    let after: Option<K> = keyset.after(page)?;
    let mut items: Vec<(K, T)> = items
        .into_iter()
        .filter(|(k, _)| after.as_ref().is_none_or(|after| k > after))
        .collect();
    items.sort_by(|a, b| a.0.cmp(&b.0));
    items.truncate(page.limit.get() as usize + 1);
    let page = keyset.page(items, page.limit, |(k, _)| k.clone());
    Ok(Page {
        items: page.items.into_iter().map(|(_, t)| t).collect(),
        next: page.next,
    })
}

/// The tables the scrub walks, in order: the synced ones, then the sessions.
const SCRUB_SESSIONS: u8 = 8;

/// A place in the scrub's walk: the table and the primary key of a row.
type Place = (u8, Vec<String>, u64);

struct Walk {
    from: Option<Place>,
    limit: u32,
    looked: u32,
    scrubbed: u64,
    last: Place,
}

impl Walk {
    fn after(&self, place: &Place) -> bool {
        self.from.as_ref().is_none_or(|from| place > from)
    }

    /// Look at one more row; `false`: the limit is reached and this row is left.
    fn look(&mut self, place: Place) -> bool {
        if self.looked == self.limit {
            return false;
        }
        self.looked += 1;
        self.last = place;
        true
    }

    /// Blank the tombstones of one table; `false`: rows are left.
    fn blank<K: Ord + Clone, R: Synced>(
        &mut self,
        rows: &mut CrashRows,
        table: &mut BTreeMap<K, R>,
        index: u8,
        key: impl Fn(&K) -> Vec<String>,
    ) -> StorageResult<bool> {
        let keys: Vec<K> = table.keys().cloned().collect();
        for k in keys {
            let place = (index, key(&k), 0);
            if !self.after(&place) {
                continue;
            }
            if !self.look(place) {
                return Ok(false);
            }
            let Some(row) = table.get(&k).filter(|r| r.deleted_at().is_some()) else {
                continue;
            };
            let mut blank = row.clone();
            blank.blank();
            if blank != *row {
                rows.row()?;
                table.insert(k, blank);
                self.scrubbed += 1;
            }
        }
        Ok(true)
    }

    fn run(&mut self, tx: &mut Tx) -> StorageResult<bool> {
        let two = |k: &Key2| vec![k.0.clone(), k.1.clone()];
        let three = |k: &Key3| vec![k.0.clone(), k.1.clone(), k.2.clone()];
        let rows = &mut tx.rows;
        let s = &mut tx.s;
        if !(self.blank(rows, &mut s.chats, 0, two)?
            && self.blank(rows, &mut s.messages, 1, three)?
            && self.blank(rows, &mut s.runs, 2, two)?
            && self.blank(rows, &mut s.files, 3, three)?
            && self.blank(rows, &mut s.skills, 4, two)?
            && self.blank(rows, &mut s.lessons, 5, two)?
            && self.blank(rows, &mut s.memory_facts, 6, two)?
            && self.blank(rows, &mut s.kv, 7, three)?)
        {
            return Ok(false);
        }
        let keys: Vec<Numbered> = s.session_messages.keys().cloned().collect();
        for key in keys {
            let place = (SCRUB_SESSIONS, vec![key.0.clone(), key.1.clone()], key.2);
            if !self.after(&place) {
                continue;
            }
            if !self.look(place) {
                return Ok(false);
            }
            // Beside the tombstone of a chat of its owner; no chat at all is not a deleted one.
            let deleted = s
                .chats
                .get(&k2(&key.0, &key.1))
                .is_some_and(|chat| chat.deleted_at.is_some());
            if deleted {
                rows.row()?;
                s.session_messages.remove(&key);
                self.scrubbed += 1;
            }
        }
        Ok(true)
    }
}

struct Store {
    state: State,
    /// The last opening was refused: so is every operation.
    refused: Option<String>,
}

impl Store {
    fn check_open(&self) -> StorageResult<()> {
        match &self.refused {
            Some(why) => Err(StorageError::new(ErrorCode::SchemaTooNew, why.clone())),
            None => Ok(()),
        }
    }
}

/// The store in memory. [`MemoryStorage::new`] stamps with the machine's time,
/// [`MemoryStorage::with_clock`] with yours.
pub struct MemoryStorage {
    store: Mutex<Store>,
    clock: Clock,
    crash: CrashPoint,
    notifier: Notifier,
}

impl Default for MemoryStorage {
    fn default() -> Self {
        Self::new()
    }
}

impl MemoryStorage {
    pub fn new() -> Self {
        Self::with_clock(Clock::system())
    }

    pub fn with_clock(clock: Clock) -> Self {
        Self {
            store: Mutex::new(Store {
                state: State::empty(),
                refused: None,
            }),
            clock,
            crash: CrashPoint::default(),
            notifier: Notifier::default(),
        }
    }

    fn lock(&self) -> MutexGuard<'_, Store> {
        // The state is replaced whole on commit, so a panic leaves nothing half written.
        self.store.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn read<T>(&self, f: impl FnOnce(&State) -> StorageResult<T>) -> StorageResult<T> {
        let store = self.lock();
        store.check_open()?;
        f(&store.state)
    }

    fn write<T>(&self, f: impl FnOnce(&mut Tx) -> StorageResult<T>) -> StorageResult<T> {
        let mut store = self.lock();
        store.check_open()?;
        let mut tx = Tx {
            s: store.state.clone(),
            rows: self.crash.operation(),
            notices: Vec::new(),
            now: self.clock.now(),
        };
        let result = f(&mut tx);
        self.crash.finish(&tx.rows);
        let value = result?;
        let wrote = tx.rows.written() > 0;
        store.state = tx.s;
        if wrote {
            self.notifier.send(tx.notices);
        }
        Ok(value)
    }
}

fn chat_sort(header: &ChatHeader) -> (Reverse<Millis>, Reverse<Millis>, String) {
    (
        Reverse(header.content_at),
        Reverse(header.created_at),
        header.id.clone(),
    )
}

#[async_trait]
impl ChatPort for MemoryStorage {
    async fn put_chat(&self, owner: &Owner, chat: ChatPut) -> StorageResult<ChatHeader> {
        checks::json(&chat.usage)?;
        self.write(|tx| {
            let id = chat.key.id().as_str();
            let kept =
                tx.s.chats
                    .get(&k2(owner.as_str(), id))
                    .and_then(|r| r.legacy_key.clone());
            let stamp = tx.stamp(owner.as_str());
            let row = ChatRow {
                owner_id: owner.to_string(),
                id: id.into(),
                title: chat.title,
                created_at: chat.created_at,
                content_at: chat.content_at,
                usage: chat.usage,
                source: chat.source,
                legacy_key: chat.key.legacy().map(String::from).or(kept),
                change_seq: stamp.change_seq,
                updated_at: stamp.updated_at,
                deleted_at: None,
            };
            tx.put_chat_row(row.clone())?;
            tx.notice(NoticeKind::Chats, NoticeOp::Put, id);
            Ok(tx.s.header(&row))
        })
    }

    async fn get_chat(&self, owner: &Owner, id: &Id) -> StorageResult<Option<ChatHeader>> {
        self.read(|s| Ok(s.live_chat(owner, id).map(|r| s.header(r))))
    }

    async fn list_chats(
        &self,
        owner: &Owner,
        page: PageRequest,
    ) -> StorageResult<Page<ChatHeader>> {
        self.read(|s| {
            let items = s
                .chats
                .values()
                .filter(|r| r.owner_id == owner.as_str() && r.deleted_at.is_none())
                .map(|r| s.header(r))
                .map(|h| (chat_sort(&h), h));
            paged(&Keyset::new("chats.list", Some(owner), &()), &page, items)
        })
    }

    async fn rename_chat(&self, owner: &Owner, id: &Id, title: &str) -> StorageResult<ChatHeader> {
        self.write(|tx| {
            let mut row =
                tx.s.live_chat(owner, id).cloned().ok_or_else(|| {
                    StorageError::new(ErrorCode::NotFound, format!("no chat {id}"))
                })?;
            let stamp = tx.stamp(owner.as_str());
            row.title = title.into();
            row.change_seq = stamp.change_seq;
            row.updated_at = stamp.updated_at;
            tx.put_chat_row(row.clone())?;
            tx.notice(NoticeKind::Chats, NoticeOp::Put, id.as_str());
            Ok(tx.s.header(&row))
        })
    }

    async fn delete_chat(&self, owner: &Owner, id: &Id) -> StorageResult<bool> {
        self.write(|tx| {
            let Some(chat) = tx.s.live_chat(owner, id).cloned() else {
                return Ok(false);
            };
            let mut messages: Vec<String> =
                tx.s.live_messages(owner.as_str(), id.as_str())
                    .iter()
                    .map(|m| m.msg_id.clone())
                    .collect();
            messages.sort();
            for msg_id in &messages {
                tx.delete_message_row(owner.as_str(), id.as_str(), msg_id)?;
            }
            let dead = tx.tombstone(chat)?;
            tx.s.chats.insert(k2(owner.as_str(), id.as_str()), dead);
            // The session of the chat goes with it: derived rows, no tombstone.
            let session: Vec<Numbered> =
                tx.s.session_messages
                    .keys()
                    .filter(|(o, s, _)| o == owner.as_str() && s == id.as_str())
                    .cloned()
                    .collect();
            for key in session {
                tx.rows.row()?;
                tx.s.session_messages.remove(&key);
            }
            tx.notice(NoticeKind::Chats, NoticeOp::Delete, id.as_str());
            Ok(true)
        })
    }
}

fn message_out(row: &MessageRow) -> Message {
    Message {
        msg_id: row.msg_id.clone(),
        ord: row.ord,
        json: row.json.clone(),
        legacy_key: row.legacy_key.clone(),
        change_seq: row.change_seq,
        updated_at: row.updated_at,
    }
}

#[async_trait]
impl MessagePort for MemoryStorage {
    async fn put_message(&self, owner: &Owner, message: MessagePut) -> StorageResult<Stamp> {
        checks::json(&message.json)?;
        self.write(|tx| {
            let chat_id = message.chat_id.as_str();
            let chat =
                tx.s.live_chat(owner, &message.chat_id)
                    .cloned()
                    .ok_or_else(|| {
                        StorageError::new(ErrorCode::NotFound, format!("no chat {chat_id}"))
                    })?;
            if let Some(sha) = message
                .blob_refs
                .iter()
                .find(|sha| tx.s.complete_blob(owner.as_str(), sha.as_str()).is_none())
            {
                return Err(StorageError::blob_missing(sha.as_str()));
            }
            let msg_id = message.key.id().as_str();
            let kept =
                tx.s.messages
                    .get(&k3(owner.as_str(), chat_id, msg_id))
                    .and_then(|r| r.legacy_key.clone());
            let stamp = tx.stamp(owner.as_str());
            tx.put_message_row(MessageRow {
                owner_id: owner.to_string(),
                chat_id: chat_id.into(),
                msg_id: msg_id.into(),
                ord: message.ord,
                json: message.json,
                legacy_key: message.key.legacy().map(String::from).or(kept),
                change_seq: stamp.change_seq,
                updated_at: stamp.updated_at,
                deleted_at: None,
            })?;
            let holder = ref_id(&[chat_id, msg_id]);
            tx.set_refs(
                owner.as_str(),
                RefKind::Message,
                &holder,
                &message.blob_refs,
            )?;
            tx.touch_chat(chat, message.content_at)?;
            tx.notice(NoticeKind::Chats, NoticeOp::Put, chat_id);
            Ok(stamp)
        })
    }

    async fn get_message(
        &self,
        owner: &Owner,
        chat_id: &Id,
        msg_id: &Id,
    ) -> StorageResult<Option<Message>> {
        self.read(|s| {
            Ok(s.messages
                .get(&k3(owner.as_str(), chat_id.as_str(), msg_id.as_str()))
                .filter(|r| r.deleted_at.is_none())
                .map(message_out))
        })
    }

    async fn list_messages(
        &self,
        owner: &Owner,
        query: MessageQuery,
        page: PageRequest,
    ) -> StorageResult<Page<Message>> {
        self.read(|s| {
            let MessageQuery {
                chat_id,
                from_ord,
                to_ord,
            } = &query;
            let keyset = Keyset::new("messages.list", Some(owner), &(chat_id, from_ord, to_ord));
            let items = s
                .live_messages(owner.as_str(), chat_id.as_str())
                .into_iter()
                .filter(|r| from_ord.is_none_or(|from| r.ord >= from))
                .filter(|r| to_ord.is_none_or(|to| r.ord < to))
                .map(|r| ((OrdKey(r.ord), r.msg_id.clone()), message_out(r)));
            paged(&keyset, &page, items)
        })
    }

    async fn delete_message(
        &self,
        owner: &Owner,
        chat_id: &Id,
        msg_id: &Id,
        content_at: Millis,
    ) -> StorageResult<bool> {
        self.write(|tx| {
            let key = k3(owner.as_str(), chat_id.as_str(), msg_id.as_str());
            if tx
                .s
                .messages
                .get(&key)
                .is_none_or(|r| r.deleted_at.is_some())
            {
                return Ok(false);
            }
            tx.delete_message_row(owner.as_str(), chat_id.as_str(), msg_id.as_str())?;
            if let Some(chat) = tx.s.live_chat(owner, chat_id).cloned() {
                tx.touch_chat(chat, content_at)?;
            }
            tx.notice(NoticeKind::Chats, NoticeOp::Put, chat_id.as_str());
            Ok(true)
        })
    }

    async fn save_chat(&self, owner: &Owner, chat: SaveChat) -> StorageResult<SavedChat> {
        checks::json(&chat.usage)?;
        self.write(|tx| {
            let stored =
                tx.s.live_chat(owner, &chat.id)
                    .map(|row| tx.s.stored_chat(owner, row))
                    .transpose()?;
            let plan = plan_save(stored.as_ref(), &chat)?;
            tx.run_plan(owner, &chat.id, &plan)?;
            let messages = plan
                .order
                .iter()
                .filter_map(|msg_id| {
                    tx.s.messages
                        .get(&k3(owner.as_str(), chat.id.as_str(), msg_id))
                })
                .map(message_out)
                .collect();
            Ok(SavedChat {
                merged: plan.merged,
                chat: tx.chat_header(owner, &chat.id)?,
                messages,
            })
        })
    }

    async fn patch_chat(&self, owner: &Owner, patch: PatchChat) -> StorageResult<Patched> {
        checks::json(&patch.usage)?;
        self.write(|tx| {
            let stored =
                tx.s.live_chat(owner, &patch.id)
                    .map(|row| tx.s.stored_chat(owner, row))
                    .transpose()?;
            match plan_patch(stored.as_ref(), &patch)? {
                PatchPlan::Stale => Ok(Patched::Stale),
                PatchPlan::Apply(plan) => {
                    tx.run_plan(owner, &patch.id, &plan)?;
                    Ok(Patched::Saved(tx.chat_header(owner, &patch.id)?))
                }
            }
        })
    }
}

fn session_keys(s: &State, owner: &Owner, session_id: &Id) -> Vec<Numbered> {
    s.session_messages
        .keys()
        .filter(|(o, id, _)| o == owner.as_str() && id == session_id.as_str())
        .cloned()
        .collect()
}

fn append_items(
    tx: &mut Tx,
    owner: &Owner,
    session_id: &Id,
    mut seq: u64,
    items: Vec<Value>,
) -> StorageResult<u64> {
    for json in items {
        seq += 1;
        tx.rows.row()?;
        tx.s.session_messages.insert(
            (owner.to_string(), session_id.to_string(), seq),
            SessionMessageRow {
                owner_id: owner.to_string(),
                session_id: session_id.to_string(),
                seq,
                json,
            },
        );
    }
    Ok(seq)
}

#[async_trait]
impl SessionPort for MemoryStorage {
    async fn append_session(
        &self,
        owner: &Owner,
        session_id: &Id,
        items: Vec<Value>,
    ) -> StorageResult<u64> {
        checks::appended(&items)?;
        items.iter().try_for_each(checks::json)?;
        self.write(|tx| {
            let last = session_keys(&tx.s, owner, session_id)
                .last()
                .map_or(0, |k| k.2);
            let count = append_items(tx, owner, session_id, last, items)?;
            tx.notice(NoticeKind::Session, NoticeOp::Put, session_id.as_str());
            Ok(count)
        })
    }

    async fn read_session(
        &self,
        owner: &Owner,
        session_id: &Id,
        from_seq: Option<u64>,
        page: PageRequest,
    ) -> StorageResult<Page<SessionItem>> {
        checks::from_one("fromSeq", from_seq)?;
        self.read(|s| {
            let keyset = Keyset::new("session.read", Some(owner), &(session_id, from_seq));
            let items = s
                .session_messages
                .values()
                .filter(|r| {
                    r.owner_id == owner.as_str()
                        && r.session_id == session_id.as_str()
                        && r.seq >= from_seq.unwrap_or(1)
                })
                .map(|r| {
                    let item = SessionItem {
                        seq: r.seq,
                        json: r.json.clone(),
                    };
                    (r.seq, item)
                });
            paged(&keyset, &page, items)
        })
    }

    async fn replace_session(
        &self,
        owner: &Owner,
        session_id: &Id,
        items: Vec<Value>,
    ) -> StorageResult<u64> {
        items.iter().try_for_each(checks::json)?;
        self.write(|tx| {
            for key in session_keys(&tx.s, owner, session_id) {
                tx.rows.row()?;
                tx.s.session_messages.remove(&key);
            }
            let count = append_items(tx, owner, session_id, 0, items)?;
            tx.notice(NoticeKind::Session, NoticeOp::Put, session_id.as_str());
            Ok(count)
        })
    }

    async fn delete_session(&self, owner: &Owner, session_id: &Id) -> StorageResult<u64> {
        self.write(|tx| {
            let keys = session_keys(&tx.s, owner, session_id);
            for key in &keys {
                tx.rows.row()?;
                tx.s.session_messages.remove(key);
            }
            tx.notice(NoticeKind::Session, NoticeOp::Delete, session_id.as_str());
            Ok(keys.len() as u64)
        })
    }
}

fn journal_of<'a>(
    s: &'a State,
    owner: &'a Owner,
    run_id: &'a Id,
) -> impl Iterator<Item = &'a RunJournalRow> {
    s.run_journal
        .values()
        .filter(move |r| r.owner_id == owner.as_str() && r.run_id == run_id.as_str())
}

#[async_trait]
impl RunPort for MemoryStorage {
    async fn save_run(&self, owner: &Owner, run: RunSave) -> StorageResult<Stamp> {
        checks::json(&run.snapshot)?;
        self.write(|tx| {
            let id = run.run.id().as_str();
            let key = k2(owner.as_str(), id);
            let kept = tx.s.runs.get(&key).and_then(|r| r.legacy_key.clone());
            let stamp = tx.stamp(owner.as_str());
            tx.rows.row()?;
            tx.s.runs.insert(
                key,
                RunRow {
                    owner_id: owner.to_string(),
                    run_id: id.into(),
                    session_id: run.session_id.map(Id::into_string),
                    status: run.status,
                    resumable: run.resumable,
                    snapshot: run.snapshot,
                    legacy_key: run.run.legacy().map(String::from).or(kept),
                    change_seq: stamp.change_seq,
                    updated_at: stamp.updated_at,
                    deleted_at: None,
                },
            );
            tx.notice(NoticeKind::Runs, NoticeOp::Put, id);
            Ok(stamp)
        })
    }

    async fn get_run(&self, owner: &Owner, run_id: &Id) -> StorageResult<Option<Run>> {
        self.read(|s| {
            Ok(s.runs
                .get(&k2(owner.as_str(), run_id.as_str()))
                .filter(|r| r.deleted_at.is_none())
                .map(|r| Run {
                    run_id: r.run_id.clone(),
                    session_id: r.session_id.clone(),
                    status: r.status.clone(),
                    resumable: r.resumable,
                    snapshot: r.snapshot.clone(),
                    legacy_key: r.legacy_key.clone(),
                    change_seq: r.change_seq,
                    updated_at: r.updated_at,
                }))
        })
    }

    async fn list_interrupted_runs(
        &self,
        owner: &Owner,
        session_id: Option<&Id>,
        page: PageRequest,
    ) -> StorageResult<Page<RunBrief>> {
        self.read(|s| {
            let keyset = Keyset::new("runs.listInterrupted", Some(owner), &session_id);
            let items = s
                .runs
                .values()
                .filter(|r| {
                    r.owner_id == owner.as_str()
                        && r.deleted_at.is_none()
                        && r.resumable
                        && session_id.is_none_or(|id| r.session_id.as_deref() == Some(id.as_str()))
                })
                .map(|r| {
                    let brief = RunBrief {
                        run_id: r.run_id.clone(),
                        session_id: r.session_id.clone(),
                        status: r.status.clone(),
                        updated_at: r.updated_at,
                        change_seq: r.change_seq,
                    };
                    ((Reverse(r.updated_at), r.run_id.clone()), brief)
                });
            paged(&keyset, &page, items)
        })
    }

    async fn delete_run(&self, owner: &Owner, run_id: &Id) -> StorageResult<bool> {
        self.write(|tx| {
            let journal: Vec<Key3> = journal_of(&tx.s, owner, run_id)
                .map(|r| k3(&r.owner_id, &r.run_id, &r.entry_id))
                .collect();
            for key in &journal {
                tx.rows.row()?;
                tx.s.run_journal.remove(key);
            }
            let key = k2(owner.as_str(), run_id.as_str());
            let live = tx.s.runs.get(&key).filter(|r| r.deleted_at.is_none());
            let Some(run) = live.cloned() else {
                if !journal.is_empty() {
                    tx.notice(NoticeKind::Runs, NoticeOp::Delete, run_id.as_str());
                }
                return Ok(false);
            };
            let dead = tx.tombstone(run)?;
            tx.s.runs.insert(key, dead);
            tx.notice(NoticeKind::Runs, NoticeOp::Delete, run_id.as_str());
            Ok(true)
        })
    }

    async fn append_journal(
        &self,
        owner: &Owner,
        run_id: &Id,
        entry_id: &Id,
        json: Value,
    ) -> StorageResult<JournalAppended> {
        checks::json(&json)?;
        self.write(|tx| {
            let key = k3(owner.as_str(), run_id.as_str(), entry_id.as_str());
            if let Some(entry) = tx.s.run_journal.get(&key) {
                return Ok(JournalAppended {
                    n: entry.n,
                    added: false,
                });
            }
            let n = journal_of(&tx.s, owner, run_id)
                .map(|r| r.n)
                .max()
                .unwrap_or(0)
                + 1;
            tx.rows.row()?;
            tx.s.run_journal.insert(
                key,
                RunJournalRow {
                    owner_id: owner.to_string(),
                    run_id: run_id.to_string(),
                    entry_id: entry_id.to_string(),
                    n,
                    json,
                },
            );
            Ok(JournalAppended { n, added: true })
        })
    }

    async fn read_journal(
        &self,
        owner: &Owner,
        run_id: &Id,
        from_n: Option<u64>,
        page: PageRequest,
    ) -> StorageResult<Page<JournalItem>> {
        checks::from_one("fromN", from_n)?;
        self.read(|s| {
            let keyset = Keyset::new("runs.journalRead", Some(owner), &(run_id, from_n));
            let items = journal_of(s, owner, run_id)
                .filter(|r| r.n >= from_n.unwrap_or(1))
                .map(|r| {
                    let item = JournalItem {
                        n: r.n,
                        entry_id: r.entry_id.clone(),
                        json: r.json.clone(),
                    };
                    (r.n, item)
                });
            paged(&keyset, &page, items)
        })
    }
}

fn file_header(r: &FileRow) -> FileHeader {
    FileHeader {
        ns: r.ns.clone(),
        path: r.path.clone(),
        size: r.size,
        mime: r.mime.clone(),
        encoding: r.encoding,
        sha256: r.sha256.clone(),
        legacy_key: r.legacy_key.clone(),
        change_seq: r.change_seq,
        updated_at: r.updated_at,
    }
}

#[async_trait]
impl FilePort for MemoryStorage {
    async fn put_file(&self, owner: &Owner, file: FilePut) -> StorageResult<FileHeader> {
        self.write(|tx| {
            let (size, inline, sha256) = match file.content {
                FileContent::Inline(bytes) => {
                    if bytes.len() > INLINE_MAX_BYTES {
                        return Err(StorageError::new(
                            ErrorCode::InlineTooLarge,
                            format!("{} bytes inline, at most {INLINE_MAX_BYTES}", bytes.len()),
                        ));
                    }
                    (bytes.len() as u64, Some(bytes), None)
                }
                FileContent::Blob(sha) => {
                    let blob =
                        tx.s.complete_blob(owner.as_str(), sha.as_str())
                            .ok_or_else(|| StorageError::blob_missing(sha.as_str()))?;
                    (blob.size, None, Some(sha))
                }
            };
            let (ns, path) = (file.ns.as_str(), file.path.id().as_str());
            let key = k3(owner.as_str(), ns, path);
            let kept = tx.s.files.get(&key).and_then(|r| r.legacy_key.clone());
            let stamp = tx.stamp(owner.as_str());
            let row = FileRow {
                owner_id: owner.to_string(),
                ns: ns.into(),
                path: path.into(),
                size,
                mime: file.mime,
                encoding: file.encoding,
                sha256: sha256.as_ref().map(BlobHash::to_string),
                inline,
                legacy_key: file.path.legacy().map(String::from).or(kept),
                change_seq: stamp.change_seq,
                updated_at: stamp.updated_at,
                deleted_at: None,
            };
            tx.rows.row()?;
            tx.s.files.insert(key, row.clone());
            let want = sha256.into_iter().collect();
            tx.set_refs(owner.as_str(), RefKind::File, &ref_id(&[ns, path]), &want)?;
            tx.notices
                .push(Notice::new(NoticeKind::Files, NoticeOp::Put, path).in_namespace(ns));
            Ok(file_header(&row))
        })
    }

    async fn get_file(&self, owner: &Owner, ns: &Ns, path: &Id) -> StorageResult<Option<File>> {
        self.read(|s| {
            Ok(s.files
                .get(&k3(owner.as_str(), ns.as_str(), path.as_str()))
                .filter(|r| r.deleted_at.is_none())
                .map(|r| File {
                    header: file_header(r),
                    inline: r.inline.clone(),
                }))
        })
    }

    async fn list_files(
        &self,
        owner: &Owner,
        ns: &Ns,
        prefix: &str,
        page: PageRequest,
    ) -> StorageResult<Page<FileHeader>> {
        self.read(|s| {
            let keyset = Keyset::new("files.list", Some(owner), &(ns, prefix));
            let items = s
                .files
                .values()
                .filter(|r| {
                    r.owner_id == owner.as_str()
                        && r.ns == ns.as_str()
                        && r.deleted_at.is_none()
                        && r.path.starts_with(prefix)
                })
                .map(|r| (r.path.clone(), file_header(r)));
            paged(&keyset, &page, items)
        })
    }

    async fn delete_file(&self, owner: &Owner, ns: &Ns, path: &Id) -> StorageResult<bool> {
        self.write(|tx| {
            let key = k3(owner.as_str(), ns.as_str(), path.as_str());
            let live = tx.s.files.get(&key).filter(|r| r.deleted_at.is_none());
            let Some(file) = live.cloned() else {
                return Ok(false);
            };
            let dead = tx.tombstone(file)?;
            tx.s.files.insert(key, dead);
            let holder = ref_id(&[ns.as_str(), path.as_str()]);
            tx.drop_refs(owner.as_str(), RefKind::File, &holder)?;
            tx.notices.push(
                Notice::new(NoticeKind::Files, NoticeOp::Delete, path.as_str())
                    .in_namespace(ns.as_str()),
            );
            Ok(true)
        })
    }
}

fn part_keys(s: &State, owner: &str, sha256: &str) -> Vec<Numbered> {
    s.blob_parts
        .keys()
        .filter(|(o, sha, _)| o == owner && sha == sha256)
        .cloned()
        .collect()
}

/// The parts of a blob, in order.
fn bytes_of(s: &State, owner: &str, sha256: &str) -> Vec<u8> {
    part_keys(s, owner, sha256)
        .iter()
        .filter_map(|k| s.blob_parts.get(k))
        .flat_map(|p| p.data.iter().copied())
        .collect()
}

#[async_trait]
impl BlobPort for MemoryStorage {
    async fn begin_blob(
        &self,
        owner: &Owner,
        sha256: &BlobHash,
        size: u64,
    ) -> StorageResult<BlobBegun> {
        self.write(|tx| {
            let (o, sha) = (owner.as_str(), sha256.as_str());
            if let Some(blob) = tx.s.blobs.get(&k2(o, sha)) {
                if blob.size != size {
                    return Err(StorageError::invalid(format!(
                        "{sha} was begun with size {}",
                        blob.size
                    )));
                }
                let state = if blob.complete {
                    BlobState::Complete
                } else {
                    BlobState::Incomplete
                };
                tx.touch_blob(o, sha)?;
                let parts = part_keys(&tx.s, o, sha).len() as u64;
                return Ok(BlobBegun { state, parts });
            }
            tx.rows.row()?;
            tx.s.blobs.insert(
                k2(o, sha),
                BlobRow {
                    owner_id: o.into(),
                    sha256: sha.into(),
                    size,
                    complete: false,
                    created_at: tx.now,
                    last_touched: tx.now,
                },
            );
            Ok(BlobBegun {
                state: BlobState::New,
                parts: 0,
            })
        })
    }

    async fn put_blob_part(
        &self,
        owner: &Owner,
        sha256: &BlobHash,
        index: u64,
        data: Vec<u8>,
    ) -> StorageResult<u64> {
        self.write(|tx| {
            let (o, sha) = (owner.as_str(), sha256.as_str());
            let blob = tx.s.blobs.get(&k2(o, sha)).ok_or_else(|| {
                StorageError::new(ErrorCode::NotFound, format!("blob {sha} was not begun"))
            })?;
            if blob.complete {
                return Err(StorageError::invalid(format!("blob {sha} is complete")));
            }
            tx.rows.row()?;
            tx.s.blob_parts.insert(
                (o.into(), sha.into(), index),
                BlobPartRow {
                    owner_id: o.into(),
                    sha256: sha.into(),
                    idx: index,
                    data,
                },
            );
            tx.touch_blob(o, sha)?;
            Ok(part_keys(&tx.s, o, sha).len() as u64)
        })
    }

    async fn commit_blob(&self, owner: &Owner, sha256: &BlobHash) -> StorageResult<u64> {
        self.write(|tx| {
            let (o, sha) = (owner.as_str(), sha256.as_str());
            let mut blob = tx.s.blobs.get(&k2(o, sha)).cloned().ok_or_else(|| {
                StorageError::new(ErrorCode::NotFound, format!("blob {sha} was not begun"))
            })?;
            if blob.complete {
                return Ok(blob.size);
            }
            let refuse = |why: String| Err(StorageError::new(ErrorCode::BlobMismatch, why));
            let keys = part_keys(&tx.s, o, sha);
            if keys.iter().enumerate().any(|(i, k)| k.2 != i as u64) {
                return refuse(format!("the parts of {sha} have a gap"));
            }
            let bytes = bytes_of(&tx.s, o, sha);
            if bytes.len() as u64 != blob.size {
                return refuse(format!(
                    "{sha}: {} bytes, declared {}",
                    bytes.len(),
                    blob.size
                ));
            }
            if BlobHash::of(&bytes) != *sha256 {
                return refuse(format!("the parts do not hash to {sha}"));
            }
            tx.rows.row()?;
            blob.complete = true;
            blob.last_touched = blob.last_touched.max(tx.now);
            let size = blob.size;
            tx.s.blobs.insert(k2(o, sha), blob);
            Ok(size)
        })
    }

    async fn put_blob(&self, owner: &Owner, data: Vec<u8>) -> StorageResult<StoredBlob> {
        self.write(|tx| {
            let sha256 = BlobHash::of(&data);
            let (o, sha) = (owner.as_str(), sha256.as_str());
            let size = data.len() as u64;
            let have = tx.s.blobs.get(&k2(o, sha)).cloned();
            if have.as_ref().is_some_and(|b| b.complete) {
                tx.touch_blob(o, sha)?;
                return Ok(StoredBlob { sha256, size });
            }
            // A set that is not complete is made whole from these bytes.
            for key in part_keys(&tx.s, o, sha) {
                tx.rows.row()?;
                tx.s.blob_parts.remove(&key);
            }
            tx.rows.row()?;
            tx.s.blobs.insert(
                k2(o, sha),
                BlobRow {
                    owner_id: o.into(),
                    sha256: sha.into(),
                    size,
                    complete: true,
                    created_at: have.as_ref().map_or(tx.now, |b| b.created_at),
                    // It only moves forward.
                    last_touched: have.map_or(tx.now, |b| b.last_touched.max(tx.now)),
                },
            );
            tx.rows.row()?;
            tx.s.blob_parts.insert(
                (o.into(), sha.into(), 0),
                BlobPartRow {
                    owner_id: o.into(),
                    sha256: sha.into(),
                    idx: 0,
                    data,
                },
            );
            Ok(StoredBlob { sha256, size })
        })
    }

    async fn get_blob(
        &self,
        owner: &Owner,
        sha256: &BlobHash,
        offset: u64,
        length: Option<u64>,
    ) -> StorageResult<Option<BlobBytes>> {
        self.read(|s| {
            let (o, sha) = (owner.as_str(), sha256.as_str());
            let Some(blob) = s.complete_blob(o, sha) else {
                return Ok(None);
            };
            let all = bytes_of(s, o, sha);
            let from = offset.min(all.len() as u64);
            let to = length.map_or(all.len() as u64, |n| {
                from.saturating_add(n).min(all.len() as u64)
            });
            Ok(Some(BlobBytes {
                data: all[from as usize..to as usize].to_vec(),
                size: blob.size,
            }))
        })
    }

    async fn has_blob(&self, owner: &Owner, sha256: &BlobHash) -> StorageResult<bool> {
        self.read(|s| Ok(s.complete_blob(owner.as_str(), sha256.as_str()).is_some()))
    }

    async fn collect_blobs(&self, owner: &Owner) -> StorageResult<Vec<BlobHash>> {
        self.write(|tx| {
            let o = owner.as_str();
            let held: HashSet<&str> =
                tx.s.blob_refs
                    .values()
                    .filter(|r| r.owner_id == o)
                    .map(|r| r.sha256.as_str())
                    .collect();
            let unused: Vec<String> =
                tx.s.blobs
                    .values()
                    .filter(|b| {
                        b.owner_id == o
                            && !held.contains(b.sha256.as_str())
                            && tx.now.get() - b.last_touched.get() > BLOB_GRACE_MS
                    })
                    .map(|b| b.sha256.clone())
                    .collect();
            for sha in &unused {
                for key in part_keys(&tx.s, o, sha) {
                    tx.rows.row()?;
                    tx.s.blob_parts.remove(&key);
                }
                tx.rows.row()?;
                tx.s.blobs.remove(&k2(o, sha));
            }
            unused.into_iter().map(BlobHash::new).collect()
        })
    }
}

fn record_out(r: &RecordRow) -> Record {
    Record {
        id: r.id.clone(),
        json: r.json.clone(),
        legacy_key: r.legacy_key.clone(),
        change_seq: r.change_seq,
        updated_at: r.updated_at,
    }
}

fn record_notice(kind: RecordKind) -> NoticeKind {
    match kind {
        RecordKind::Skills => NoticeKind::Skills,
        RecordKind::Lessons => NoticeKind::Lessons,
        RecordKind::Memory => NoticeKind::Memory,
    }
}

#[async_trait]
impl RecordPort for MemoryStorage {
    async fn put_record(
        &self,
        owner: &Owner,
        kind: RecordKind,
        key: RecordKey,
        json: Value,
    ) -> StorageResult<Stamp> {
        checks::json(&json)?;
        self.write(|tx| {
            let id = key.id().as_str();
            let at = k2(owner.as_str(), id);
            let kept =
                tx.s.records(kind)
                    .get(&at)
                    .and_then(|r| r.legacy_key.clone());
            let stamp = tx.stamp(owner.as_str());
            tx.rows.row()?;
            tx.s.records_mut(kind).insert(
                at,
                RecordRow {
                    owner_id: owner.to_string(),
                    id: id.into(),
                    json,
                    legacy_key: key.legacy().map(String::from).or(kept),
                    change_seq: stamp.change_seq,
                    updated_at: stamp.updated_at,
                    deleted_at: None,
                },
            );
            tx.notice(record_notice(kind), NoticeOp::Put, id);
            Ok(stamp)
        })
    }

    async fn get_record(
        &self,
        owner: &Owner,
        kind: RecordKind,
        id: &Id,
    ) -> StorageResult<Option<Record>> {
        self.read(|s| {
            Ok(s.records(kind)
                .get(&k2(owner.as_str(), id.as_str()))
                .filter(|r| r.deleted_at.is_none())
                .map(record_out))
        })
    }

    async fn list_records(
        &self,
        owner: &Owner,
        kind: RecordKind,
        page: PageRequest,
    ) -> StorageResult<Page<Record>> {
        self.read(|s| {
            let op = match kind {
                RecordKind::Skills => "skills.list",
                RecordKind::Lessons => "lessons.list",
                RecordKind::Memory => "memory.list",
            };
            let items = s
                .records(kind)
                .values()
                .filter(|r| r.owner_id == owner.as_str() && r.deleted_at.is_none())
                .map(|r| (r.id.clone(), record_out(r)));
            paged(&Keyset::new(op, Some(owner), &()), &page, items)
        })
    }

    async fn delete_record(&self, owner: &Owner, kind: RecordKind, id: &Id) -> StorageResult<bool> {
        self.write(|tx| {
            let at = k2(owner.as_str(), id.as_str());
            let live =
                tx.s.records(kind)
                    .get(&at)
                    .filter(|r| r.deleted_at.is_none());
            let Some(record) = live.cloned() else {
                return Ok(false);
            };
            let dead = tx.tombstone(record)?;
            tx.s.records_mut(kind).insert(at, dead);
            tx.notice(record_notice(kind), NoticeOp::Delete, id.as_str());
            Ok(true)
        })
    }
}

fn setting_out(r: &KvRow) -> Setting {
    Setting {
        key: r.key.clone(),
        json: r.json.clone(),
        legacy_key: r.legacy_key.clone(),
        change_seq: r.change_seq,
        updated_at: r.updated_at,
    }
}

#[async_trait]
impl SettingsPort for MemoryStorage {
    async fn put_setting(
        &self,
        owner: &Owner,
        ns: &Ns,
        key: RecordKey,
        json: Value,
    ) -> StorageResult<Stamp> {
        checks::json(&json)?;
        self.write(|tx| {
            let id = key.id().as_str();
            let at = k3(owner.as_str(), ns.as_str(), id);
            let kept = tx.s.kv.get(&at).and_then(|r| r.legacy_key.clone());
            let stamp = tx.stamp(owner.as_str());
            tx.rows.row()?;
            tx.s.kv.insert(
                at,
                KvRow {
                    owner_id: owner.to_string(),
                    ns: ns.to_string(),
                    key: id.into(),
                    json,
                    legacy_key: key.legacy().map(String::from).or(kept),
                    change_seq: stamp.change_seq,
                    updated_at: stamp.updated_at,
                    deleted_at: None,
                },
            );
            tx.notices
                .push(Notice::new(NoticeKind::Kv, NoticeOp::Put, id).in_namespace(ns.as_str()));
            Ok(stamp)
        })
    }

    async fn get_setting(
        &self,
        owner: &Owner,
        ns: &Ns,
        key: &Id,
    ) -> StorageResult<Option<Setting>> {
        self.read(|s| {
            Ok(s.kv
                .get(&k3(owner.as_str(), ns.as_str(), key.as_str()))
                .filter(|r| r.deleted_at.is_none())
                .map(setting_out))
        })
    }

    async fn list_settings(
        &self,
        owner: &Owner,
        ns: &Ns,
        prefix: &str,
        page: PageRequest,
    ) -> StorageResult<Page<Setting>> {
        self.read(|s| {
            let keyset = Keyset::new("kv.list", Some(owner), &(ns, prefix));
            let items =
                s.kv.values()
                    .filter(|r| {
                        r.owner_id == owner.as_str()
                            && r.ns == ns.as_str()
                            && r.deleted_at.is_none()
                            && r.key.starts_with(prefix)
                    })
                    .map(|r| (r.key.clone(), setting_out(r)));
            paged(&keyset, &page, items)
        })
    }

    async fn delete_setting(&self, owner: &Owner, ns: &Ns, key: &Id) -> StorageResult<bool> {
        self.write(|tx| {
            let at = k3(owner.as_str(), ns.as_str(), key.as_str());
            let live = tx.s.kv.get(&at).filter(|r| r.deleted_at.is_none());
            let Some(setting) = live.cloned() else {
                return Ok(false);
            };
            let dead = tx.tombstone(setting)?;
            tx.s.kv.insert(at, dead);
            tx.notices.push(
                Notice::new(NoticeKind::Kv, NoticeOp::Delete, key.as_str())
                    .in_namespace(ns.as_str()),
            );
            Ok(true)
        })
    }
}

#[async_trait]
impl SearchIndexPort for MemoryStorage {
    async fn put_search_doc(&self, owner: &Owner, doc: SearchDocPut) -> StorageResult<u64> {
        self.write(|tx| {
            let (o, key) = (owner.as_str(), doc.key.as_str());
            tx.drop_search_doc(o, key)?;
            tx.rows.row()?;
            tx.s.search_docs.insert(
                k2(o, key),
                SearchDocRow {
                    owner_id: o.into(),
                    key: key.into(),
                    kind: doc.kind,
                    stamp: doc.stamp,
                },
            );
            let count = doc.chunks.len() as u64;
            for (n, chunk) in doc.chunks.into_iter().enumerate() {
                tx.rows.row()?;
                tx.s.search_chunks.insert(
                    (o.into(), key.into(), n as u64),
                    SearchChunkRow {
                        owner_id: o.into(),
                        doc: key.into(),
                        n: n as u64,
                        text: chunk.text,
                        terms: chunk.terms,
                        text_hash: chunk.text_hash,
                    },
                );
            }
            Ok(count)
        })
    }

    async fn delete_search_doc(&self, owner: &Owner, key: &Id) -> StorageResult<bool> {
        self.write(|tx| tx.drop_search_doc(owner.as_str(), key.as_str()))
    }

    async fn list_search_docs(
        &self,
        owner: &Owner,
        page: PageRequest,
    ) -> StorageResult<Page<SearchDoc>> {
        self.read(|s| {
            let items = s
                .search_docs
                .values()
                .filter(|r| r.owner_id == owner.as_str())
                .map(|r| {
                    let doc = SearchDoc {
                        key: r.key.clone(),
                        kind: r.kind,
                        stamp: r.stamp.clone(),
                    };
                    (r.key.clone(), doc)
                });
            paged(&Keyset::new("search.docs", Some(owner), &()), &page, items)
        })
    }

    async fn list_search_chunks(
        &self,
        owner: &Owner,
        doc: Option<&Id>,
        page: PageRequest,
    ) -> StorageResult<Page<SearchChunk>> {
        self.read(|s| {
            let items = s
                .search_chunks
                .values()
                .filter(|r| r.owner_id == owner.as_str() && doc.is_none_or(|d| r.doc == d.as_str()))
                .map(|r| {
                    let chunk = SearchChunk {
                        doc: r.doc.clone(),
                        n: r.n,
                        text: r.text.clone(),
                        terms: r.terms.clone(),
                        text_hash: r.text_hash.clone(),
                    };
                    ((r.doc.clone(), r.n), chunk)
                });
            paged(
                &Keyset::new("search.chunks", Some(owner), &doc),
                &page,
                items,
            )
        })
    }
}

fn vector_out(r: &VectorRow) -> VectorItem {
    VectorItem {
        text_hash: r.text_hash.clone(),
        dim: r.dim,
        vec: r.vec.clone(),
    }
}

#[async_trait]
impl VectorPort for MemoryStorage {
    async fn set_vector_model(&self, owner: &Owner, model: &str) -> StorageResult<VectorModelSet> {
        checks::model(model)?;
        self.write(|tx| {
            let o = owner.as_str();
            let mut cleared = 0;
            if tx.s.vectors_model(o).as_deref() != Some(model) {
                cleared = tx.remove_vectors(o, |_| true)?;
                tx.s.owner_row(o).vectors_model = Some(model.into());
            }
            Ok(VectorModelSet {
                model: model.into(),
                cleared,
            })
        })
    }

    async fn vector_model(&self, owner: &Owner) -> StorageResult<Option<String>> {
        self.read(|s| Ok(s.vectors_model(owner.as_str())))
    }

    async fn put_vectors(
        &self,
        owner: &Owner,
        model: &str,
        items: Vec<VectorItem>,
    ) -> StorageResult<u64> {
        checks::vectors(model, &items)?;
        self.write(|tx| {
            let o = owner.as_str();
            let current = tx.s.vectors_model(o);
            if current.as_deref() != Some(model) {
                return Err(StorageError::new(
                    ErrorCode::ModelMismatch,
                    format!("the current model is {current:?}, not {model}"),
                ));
            }
            if let Some(item) = items
                .iter()
                .find(|i| i.vec.len() as u64 != u64::from(i.dim) * 4)
            {
                return Err(StorageError::invalid(format!(
                    "vec of {} is not {} float32 numbers",
                    item.text_hash, item.dim
                )));
            }
            let count = items.len() as u64;
            for item in items {
                tx.rows.row()?;
                tx.s.vectors.insert(
                    k3(o, model, &item.text_hash),
                    VectorRow {
                        owner_id: o.into(),
                        model: model.into(),
                        text_hash: item.text_hash,
                        dim: item.dim,
                        vec: item.vec,
                    },
                );
            }
            Ok(count)
        })
    }

    async fn list_vectors(
        &self,
        owner: &Owner,
        page: PageRequest,
    ) -> StorageResult<Page<VectorItem>> {
        self.read(|s| {
            let current = s.vectors_model(owner.as_str());
            let items = s
                .vectors
                .values()
                .filter(|r| {
                    r.owner_id == owner.as_str() && Some(r.model.as_str()) == current.as_deref()
                })
                .map(|r| (r.text_hash.clone(), vector_out(r)));
            paged(&Keyset::new("vectors.list", Some(owner), &()), &page, items)
        })
    }

    async fn keep_vectors(&self, owner: &Owner, hashes: Vec<String>) -> StorageResult<u64> {
        checks::hashes(&hashes)?;
        let keep: HashSet<String> = hashes.into_iter().collect();
        self.write(|tx| tx.remove_vectors(owner.as_str(), |v| !keep.contains(&v.text_hash)))
    }

    async fn clear_vectors(&self, owner: &Owner) -> StorageResult<u64> {
        self.write(|tx| tx.remove_vectors(owner.as_str(), |_| true))
    }

    async fn forget_vectors(&self, owner: &Owner) -> StorageResult<u64> {
        self.write(|tx| {
            let o = owner.as_str();
            let removed = tx.remove_vectors(o, |_| true)?;
            // Only an owner who has a model: forgetting what was never set writes nothing.
            if tx.s.vectors_model(o).is_some() {
                tx.rows.row()?;
                tx.s.owner_row(o).vectors_model = None;
            }
            Ok(removed)
        })
    }

    async fn get_vectors(
        &self,
        owner: &Owner,
        model: &str,
        hashes: Vec<String>,
    ) -> StorageResult<Vec<VectorItem>> {
        checks::model(model)?;
        checks::some_hashes(&hashes)?;
        self.read(|s| {
            let o = owner.as_str();
            if s.vectors_model(o).as_deref() != Some(model) {
                return Ok(Vec::new());
            }
            let want: BTreeSet<String> = hashes.into_iter().collect();
            Ok(want
                .iter()
                .filter_map(|hash| s.vectors.get(&k3(o, model, hash)))
                .map(vector_out)
                .collect())
        })
    }

    async fn delete_vectors(&self, owner: &Owner, hashes: Vec<String>) -> StorageResult<u64> {
        checks::some_hashes(&hashes)?;
        let gone: HashSet<String> = hashes.into_iter().collect();
        self.write(|tx| tx.remove_vectors(owner.as_str(), |v| gone.contains(&v.text_hash)))
    }
}

#[async_trait]
impl StorePort for MemoryStorage {
    async fn store_info(&self) -> StorageResult<StoreInfo> {
        self.read(|s| {
            let version = s.meta.get("schema_version").and_then(|v| v.parse().ok());
            Ok(StoreInfo {
                schema_version: version.unwrap_or(SCHEMA_VERSION),
            })
        })
    }

    async fn import_state(&self, store: &str) -> StorageResult<Option<ImportState>> {
        checks::store_name(store)?;
        self.read(|s| {
            Ok(s.import_state.get(store).map(|r| ImportState {
                store: r.store.clone(),
                last_key: r.last_key.clone(),
                done: r.done,
            }))
        })
    }

    async fn set_import_state(&self, state: ImportState) -> StorageResult<ImportState> {
        checks::store_name(&state.store)?;
        self.write(|tx| {
            tx.rows.row()?;
            tx.s.import_state.insert(
                state.store.clone(),
                ImportStateRow {
                    store: state.store.clone(),
                    last_key: state.last_key.clone(),
                    done: state.done,
                },
            );
            Ok(state)
        })
    }

    async fn purge_tombstones(&self, owner: &Owner, before: Millis) -> StorageResult<u64> {
        self.write(|tx| {
            let o = owner.as_str();
            let (rows, s) = (&mut tx.rows, &mut tx.s);
            Ok(Tx::purge(rows, &mut s.chats, o, before)?
                + Tx::purge(rows, &mut s.messages, o, before)?
                + Tx::purge(rows, &mut s.runs, o, before)?
                + Tx::purge(rows, &mut s.files, o, before)?
                + Tx::purge(rows, &mut s.skills, o, before)?
                + Tx::purge(rows, &mut s.lessons, o, before)?
                + Tx::purge(rows, &mut s.memory_facts, o, before)?
                + Tx::purge(rows, &mut s.kv, o, before)?)
        })
    }

    async fn scrub_tombstones(&self, page: PageRequest) -> StorageResult<Scrubbed> {
        self.write(|tx| {
            let keyset = Keyset::new("tombstones.scrub", None, &());
            let mut walk = Walk {
                from: keyset.after(&page)?,
                limit: page.limit.get(),
                looked: 0,
                scrubbed: 0,
                last: (0, Vec::new(), 0),
            };
            let done = walk.run(tx)?;
            Ok(Scrubbed {
                scrubbed: walk.scrubbed,
                next: (!done).then(|| keyset.cursor(&walk.last)),
            })
        })
    }

    fn notices(&self) -> broadcast::Receiver<Notice> {
        self.notifier.subscribe()
    }
}

/// Rows of the owners asked for.
fn dumped<K, R: Clone>(
    table: &BTreeMap<K, R>,
    owners: &Option<HashSet<String>>,
    owner: impl Fn(&R) -> &str,
) -> Vec<R> {
    table
        .values()
        .filter(|r| owners.as_ref().is_none_or(|o| o.contains(owner(r))))
        .cloned()
        .collect()
}

fn loaded<K: Ord, R>(rows: Option<Vec<R>>, key: impl Fn(&R) -> K) -> BTreeMap<K, R> {
    rows.into_iter().flatten().map(|r| (key(&r), r)).collect()
}

#[async_trait]
impl ConformanceBackend for MemoryStorage {
    fn clock(&self) -> &Clock {
        &self.clock
    }

    async fn dump(
        &self,
        tables: Option<Vec<Table>>,
        owners: Option<Vec<String>>,
    ) -> StorageResult<Dump> {
        let store = self.lock();
        let s = &store.state;
        let owners: Option<HashSet<String>> = owners.map(|o| o.into_iter().collect());
        let want = |t: Table| tables.as_ref().is_none_or(|asked| asked.contains(&t));
        macro_rules! table {
            ($table:ident, $name:ident) => {
                want(Table::$name).then(|| dumped(&s.$table, &owners, |r| &r.owner_id))
            };
        }
        Ok(Dump {
            chats: table!(chats, Chats),
            messages: table!(messages, Messages),
            session_messages: table!(session_messages, SessionMessages),
            runs: table!(runs, Runs),
            run_journal: table!(run_journal, RunJournal),
            files: table!(files, Files),
            blobs: table!(blobs, Blobs),
            blob_parts: table!(blob_parts, BlobParts),
            blob_refs: table!(blob_refs, BlobRefs),
            skills: table!(skills, Skills),
            lessons: table!(lessons, Lessons),
            memory_facts: table!(memory_facts, MemoryFacts),
            kv: table!(kv, Kv),
            search_docs: table!(search_docs, SearchDocs),
            search_chunks: table!(search_chunks, SearchChunks),
            vectors: table!(vectors, Vectors),
            meta: want(Table::Meta).then(|| {
                s.meta
                    .iter()
                    .map(|(key, value)| MetaRow {
                        key: key.clone(),
                        value: value.clone(),
                    })
                    .collect()
            }),
            owner_state: table!(owner_state, OwnerState),
            import_state: want(Table::ImportState)
                .then(|| s.import_state.values().cloned().collect()),
        })
    }

    async fn load(&self, t: Dump) -> StorageResult<()> {
        let two = |o: &str, id: &str| k2(o, id);
        let state = State {
            chats: loaded(t.chats, |r| two(&r.owner_id, &r.id)),
            messages: loaded(t.messages, |r| k3(&r.owner_id, &r.chat_id, &r.msg_id)),
            session_messages: loaded(t.session_messages, |r| {
                (r.owner_id.clone(), r.session_id.clone(), r.seq)
            }),
            runs: loaded(t.runs, |r| two(&r.owner_id, &r.run_id)),
            run_journal: loaded(t.run_journal, |r| k3(&r.owner_id, &r.run_id, &r.entry_id)),
            files: loaded(t.files, |r| k3(&r.owner_id, &r.ns, &r.path)),
            blobs: loaded(t.blobs, |r| two(&r.owner_id, &r.sha256)),
            blob_parts: loaded(t.blob_parts, |r| {
                (r.owner_id.clone(), r.sha256.clone(), r.idx)
            }),
            blob_refs: loaded(t.blob_refs, |r| {
                (
                    r.owner_id.clone(),
                    r.sha256.clone(),
                    r.ref_kind,
                    r.ref_id.clone(),
                )
            }),
            skills: loaded(t.skills, |r| two(&r.owner_id, &r.id)),
            lessons: loaded(t.lessons, |r| two(&r.owner_id, &r.id)),
            memory_facts: loaded(t.memory_facts, |r| two(&r.owner_id, &r.id)),
            kv: loaded(t.kv, |r| k3(&r.owner_id, &r.ns, &r.key)),
            search_docs: loaded(t.search_docs, |r| two(&r.owner_id, &r.key)),
            search_chunks: loaded(t.search_chunks, |r| {
                (r.owner_id.clone(), r.doc.clone(), r.n)
            }),
            vectors: loaded(t.vectors, |r| k3(&r.owner_id, &r.model, &r.text_hash)),
            owner_state: loaded(t.owner_state, |r| r.owner_id.clone()),
            import_state: loaded(t.import_state, |r| r.store.clone()),
            meta: t
                .meta
                .into_iter()
                .flatten()
                .map(|r| (r.key, r.value))
                .collect(),
        };
        self.lock().state = state;
        Ok(())
    }

    async fn crash_after(&self, rows: u64) -> StorageResult<()> {
        self.crash.arm(rows);
        Ok(())
    }

    async fn reopen(&self) -> StorageResult<()> {
        self.crash.disarm();
        let mut store = self.lock();
        match store.state.meta.get("schema_version") {
            None => {
                store
                    .state
                    .meta
                    .insert("schema_version".into(), SCHEMA_VERSION.to_string());
            }
            Some(v) => {
                if v.parse::<u64>()
                    .is_ok_and(|v| v > u64::from(SCHEMA_VERSION))
                {
                    let why = format!("schema {v} is newer than {SCHEMA_VERSION}");
                    store.refused = Some(why.clone());
                    return Err(StorageError::new(ErrorCode::SchemaTooNew, why));
                }
            }
        }
        store.refused = None;
        Ok(())
    }
}
