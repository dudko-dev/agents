//! The agent's session context on the storage ports ([`PortContextStore`]), and the
//! conversations a file store kept, read from where they are.

#[cfg(feature = "storage-postgres")]
mod pg_support;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use dudko_agent::ContextStore;
use dudko_agent::memory::store::StoredMessage;
use dudko_agent::storage::{
    ErrorCode, Id, Limit, MemoryStorage, Owner, Page, PageRequest, PortContextStore, SessionItem,
    SessionPort, StorageError, StorageResult,
};
use serde_json::{Value, json};

/// A directory of its own, removed when the test ends.
struct Dir(PathBuf);

impl Dir {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("dudko-context-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(path.join("memory")).unwrap();
        Dir(path)
    }

    fn memory(&self) -> PathBuf {
        self.0.join("memory")
    }

    /// A conversation as the gateway's file store writes it.
    fn file(&self, session: &str, messages: &[StoredMessage]) -> PathBuf {
        let path = self.memory().join(format!("{session}.json"));
        std::fs::write(&path, serde_json::to_string(messages).unwrap()).unwrap();
        path
    }

    fn moved(&self, session: &str) -> bool {
        self.memory().join(format!("{session}.json.moved")).exists()
    }
}

impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn said(text: &str) -> StoredMessage {
    StoredMessage {
        role: "user".into(),
        content: text.into(),
        ts: Some(7),
    }
}

fn texts(messages: &[StoredMessage]) -> Vec<&str> {
    messages.iter().map(|m| m.content.as_str()).collect()
}

fn store(backend: &Arc<MemoryStorage>) -> PortContextStore<MemoryStorage> {
    PortContextStore::new(backend.clone(), Owner::local())
}

/// What the backend itself holds of a session.
async fn held(backend: &MemoryStorage, session: &str) -> Vec<Value> {
    backend
        .read_session(
            &Owner::local(),
            &Id::new(session).unwrap(),
            None,
            PageRequest::first(Limit::MAX),
        )
        .await
        .unwrap()
        .items
        .into_iter()
        .map(|item| item.json)
        .collect()
}

async fn the_context_is_kept(context: &dyn ContextStore, another: &dyn ContextStore) {
    assert_eq!(context.load("s").await.unwrap(), []);
    context.append("s", said("one")).await.unwrap();
    context
        .append("s", StoredMessage::new("assistant", "two"))
        .await
        .unwrap();
    context.append("t", said("elsewhere")).await.unwrap();
    assert_eq!(
        context.load("s").await.unwrap(),
        [said("one"), StoredMessage::new("assistant", "two")]
    );
    // Another owner of the same store sees nothing of it.
    assert_eq!(another.load("s").await.unwrap(), []);
    another.clear("s").await.unwrap();
    context.replace("s", vec![said("short")]).await.unwrap();
    assert_eq!(texts(&context.load("s").await.unwrap()), ["short"]);
    context.clear("s").await.unwrap();
    assert_eq!(context.load("s").await.unwrap(), []);
    assert_eq!(texts(&context.load("t").await.unwrap()), ["elsewhere"]);
}

#[tokio::test]
async fn the_context_is_kept_through_the_ports() {
    let backend = Arc::new(MemoryStorage::new());
    let other = PortContextStore::new(backend.clone(), Owner::new("someone").unwrap());
    the_context_is_kept(&store(&backend), &other).await;
    // A message is an item, as it is.
    store(&backend).append("u", said("hi")).await.unwrap();
    assert_eq!(
        held(&backend, "u").await,
        [json!({"role": "user", "content": "hi", "ts": 7})]
    );
}

#[cfg(feature = "storage-sqlite")]
#[tokio::test]
async fn the_context_is_kept_over_sqlite_and_read_back() {
    use dudko_agent::storage::sqlite::SqliteStorage;

    let dir = Dir::new();
    let path = dir.0.join("store.db");
    {
        let backend = Arc::new(SqliteStorage::open(&path).await.unwrap());
        let context = PortContextStore::new(backend.clone(), Owner::local());
        let other = PortContextStore::new(backend.clone(), Owner::new("someone").unwrap());
        the_context_is_kept(&context, &other).await;
    }
    let context = PortContextStore::new(
        Arc::new(SqliteStorage::open(&path).await.unwrap()),
        Owner::local(),
    );
    assert_eq!(texts(&context.load("t").await.unwrap()), ["elsewhere"]);
}

#[cfg(feature = "storage-postgres")]
#[tokio::test]
async fn the_context_is_kept_over_postgres_and_read_back() {
    use dudko_agent::storage::postgres::{FsByteStore, PostgresOptions, PostgresStorage};

    let Some((app, maintenance)) = pg_support::storage_database().await else {
        return;
    };
    let dir = Dir::new();
    let options = || PostgresOptions::new(Arc::new(FsByteStore::new(&dir.0)));
    {
        let backend = Arc::new(
            PostgresStorage::open(&app, &maintenance, options())
                .await
                .unwrap(),
        );
        let context = PortContextStore::new(backend.clone(), Owner::local());
        let other = PortContextStore::new(backend.clone(), Owner::new("someone").unwrap());
        the_context_is_kept(&context, &other).await;
    }
    let context = PortContextStore::new(
        Arc::new(PostgresStorage::connect(&app, options()).await.unwrap()),
        Owner::local(),
    );
    assert_eq!(texts(&context.load("t").await.unwrap()), ["elsewhere"]);
}

#[tokio::test]
async fn a_long_conversation_is_read_page_by_page() {
    let backend = Arc::new(MemoryStorage::new());
    let all: Vec<_> = (0..Limit::MAX.get() + 3)
        .map(|n| said(&n.to_string()))
        .collect();
    store(&backend).replace("s", all.clone()).await.unwrap();
    assert_eq!(store(&backend).load("s").await.unwrap(), all);
}

#[tokio::test]
async fn a_session_id_that_is_no_id_is_kept_as_an_older_key() {
    let backend = Arc::new(MemoryStorage::new());
    for session in ["", "a\nb", "50%"] {
        store(&backend)
            .append(session, said(session))
            .await
            .unwrap();
        assert_eq!(
            texts(&store(&backend).load(session).await.unwrap()),
            [session]
        );
    }
    assert_eq!(held(&backend, "50%25").await.len(), 1);
    assert_eq!(held(&backend, "a%0Ab").await.len(), 1);
}

#[tokio::test]
async fn another_writers_item_is_left_out() {
    let backend = Arc::new(MemoryStorage::new());
    let items = vec![
        json!({"role": "user", "content": "plain"}),
        json!({"role": "user"}),
        json!({"kind": "note", "content": "not a message"}),
        json!({"role": "assistant", "content": "a fraction", "ts": 12.5}),
    ];
    backend
        .append_session(&Owner::local(), &Id::new("s").unwrap(), items)
        .await
        .unwrap();
    let found = store(&backend).load("s").await.unwrap();
    assert_eq!(texts(&found), ["plain", "a fraction"]);
    assert_eq!((found[0].ts, found[1].ts), (None, Some(12)));
}

#[tokio::test]
async fn guard_the_old_conversation_is_read_and_moved_by_the_first_message() {
    let dir = Dir::new();
    let file = dir.file("s-1", &[said("old"), said("older")]);
    let before = std::fs::read(&file).unwrap();
    let backend = Arc::new(MemoryStorage::new());
    let context = store(&backend).with_files(dir.memory());

    // Reading moves nothing.
    assert_eq!(texts(&context.load("s-1").await.unwrap()), ["old", "older"]);
    assert!(held(&backend, "s-1").await.is_empty() && !dir.moved("s-1"));

    context.append("s-1", said("new")).await.unwrap();
    assert_eq!(
        texts(&context.load("s-1").await.unwrap()),
        ["old", "older", "new"]
    );
    assert_eq!(held(&backend, "s-1").await.len(), 3);
    assert_eq!(std::fs::read(&file).unwrap(), before, "the file stays");
    assert!(dir.moved("s-1"));

    // From now on the file is not read, whatever it says.
    dir.file("s-1", &[said("changed")]);
    context.append("s-1", said("newer")).await.unwrap();
    assert_eq!(held(&backend, "s-1").await.len(), 4);

    // A session without a file is the ports' own.
    context.append("fresh", said("hi")).await.unwrap();
    assert_eq!(texts(&context.load("fresh").await.unwrap()), ["hi"]);
    assert!(!dir.moved("fresh"));
}

#[tokio::test]
async fn guard_a_moved_session_is_not_brought_back_by_its_file() {
    let dir = Dir::new();
    let backend = Arc::new(MemoryStorage::new());
    let context = store(&backend).with_files(dir.memory());

    // Emptied by the agent: by a replace of nothing, of one that was and was not moved.
    dir.file("unmoved", &[said("old")]);
    context.replace("unmoved", vec![]).await.unwrap();
    assert_eq!(context.load("unmoved").await.unwrap(), []);

    // Replaced, then removed through the port (a chat deleted takes its session).
    dir.file("replaced", &[said("old")]);
    context
        .replace("replaced", vec![said("new")])
        .await
        .unwrap();
    assert_eq!(texts(&context.load("replaced").await.unwrap()), ["new"]);
    backend
        .delete_session(&Owner::local(), &Id::new("replaced").unwrap())
        .await
        .unwrap();
    assert_eq!(context.load("replaced").await.unwrap(), []);
}

/// A backend whose writes can be made to fail: after `n` that succeed, one that does not.
#[derive(Default)]
struct Failing {
    kept: MemoryStorage,
    after: Mutex<Option<u32>>,
    /// The next replacement is done, and its answer is lost: a program that died right after it.
    lost: Mutex<bool>,
    /// The next read is answered late, with what there was when it was made; `read` says it was.
    slow: Mutex<bool>,
    read: tokio::sync::Notify,
}

impl Failing {
    fn fail_after(&self, writes: u32) {
        *self.after.lock().unwrap() = Some(writes);
    }

    fn write(&self) -> StorageResult<()> {
        let mut after = self.after.lock().unwrap();
        match *after {
            Some(0) => {
                *after = None;
                Err(StorageError::new(ErrorCode::Crashed, "the write failed"))
            }
            left => {
                *after = left.map(|n| n - 1);
                Ok(())
            }
        }
    }
}

#[async_trait::async_trait]
impl SessionPort for Failing {
    async fn append_session(&self, o: &Owner, id: &Id, items: Vec<Value>) -> StorageResult<u64> {
        self.write()?;
        self.kept.append_session(o, id, items).await
    }

    async fn read_session(
        &self,
        o: &Owner,
        id: &Id,
        from_seq: Option<u64>,
        page: PageRequest,
    ) -> StorageResult<Page<SessionItem>> {
        let found = self.kept.read_session(o, id, from_seq, page).await;
        if std::mem::take(&mut *self.slow.lock().unwrap()) {
            self.read.notify_one();
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        }
        found
    }

    async fn replace_session(&self, o: &Owner, id: &Id, items: Vec<Value>) -> StorageResult<u64> {
        self.write()?;
        let count = self.kept.replace_session(o, id, items).await?;
        if std::mem::take(&mut *self.lost.lock().unwrap()) {
            return Err(StorageError::new(ErrorCode::Crashed, "no answer"));
        }
        Ok(count)
    }

    async fn delete_session(&self, o: &Owner, id: &Id) -> StorageResult<u64> {
        self.write()?;
        self.kept.delete_session(o, id).await
    }
}

/// A backend answers when it answers: what one call read of an unmoved session must still be so
/// when it writes, so the next call waits for it.
#[tokio::test]
async fn guard_a_call_on_an_unmoved_session_waits_for_the_one_before() {
    let dir = Dir::new();
    let backend = Arc::new(Failing::default());
    let context = PortContextStore::new(backend.clone(), Owner::local()).with_files(dir.memory());
    let context = Arc::new(context);
    // A call whose first read of the backend is slow; `read` says it is under way.
    let slowly = |session: &'static str, message: Option<StoredMessage>| {
        dir.file(session, &[said("old")]);
        *backend.slow.lock().unwrap() = true;
        let context = context.clone();
        tokio::spawn(async move {
            match message {
                Some(message) => context.append(session, message).await.map(|()| Vec::new()),
                None => context.load(session).await,
            }
        })
    };

    let first = slowly("appended", Some(said("one")));
    backend.read.notified().await;
    context.append("appended", said("two")).await.unwrap();
    first.await.unwrap().unwrap();
    let kept = context.load("appended").await.unwrap();
    assert_eq!(texts(&kept), ["old", "one", "two"]);

    // Nor is the conversation missing while it moves.
    let load = slowly("loaded", None);
    backend.read.notified().await;
    context.append("loaded", said("new")).await.unwrap();
    assert_eq!(texts(&load.await.unwrap().unwrap()), ["old"]);
}

#[tokio::test]
async fn guard_a_failed_write_loses_nothing_and_moves_nothing() {
    let dir = Dir::new();
    let file = dir.file("s", &[said("old")]);
    let backend = Arc::new(Failing::default());
    let context = PortContextStore::new(backend.clone(), Owner::local()).with_files(dir.memory());

    for messages in [None, Some(vec![said("new")]), Some(vec![])] {
        backend.fail_after(0);
        match messages {
            None => context.append("s", said("new")).await.unwrap_err(),
            Some(messages) => context.replace("s", messages).await.unwrap_err(),
        };
        assert!(!dir.moved("s"));
        assert_eq!(texts(&context.load("s").await.unwrap()), ["old"]);
    }

    // A write that was done with no mark left: the ports' conversation is the session's from
    // then on, and no later message brings the file's back over it.
    let owner = Owner::local();
    let id = Id::new("s").unwrap();
    let newer = vec![json!({"role": "user", "content": "newer"})];
    backend.append_session(&owner, &id, newer).await.unwrap();
    assert_eq!(texts(&context.load("s").await.unwrap()), ["newer"]);
    context.append("s", said("newest")).await.unwrap();
    assert_eq!(
        texts(&context.load("s").await.unwrap()),
        ["newer", "newest"]
    );

    // The same, emptied by a program that dies right after the write: the file stays unread.
    std::fs::remove_file(dir.memory().join("s.json.moved")).unwrap();
    *backend.lost.lock().unwrap() = true;
    context.replace("s", vec![]).await.unwrap_err();
    assert_eq!(context.load("s").await.unwrap(), []);

    context.append("s", said("again")).await.unwrap();
    backend.fail_after(0);
    context.clear("s").await.unwrap_err();
    assert!(!file.exists(), "the file goes first");
    assert_eq!(texts(&context.load("s").await.unwrap()), ["again"]);
    context.clear("s").await.unwrap();
    assert_eq!(context.load("s").await.unwrap(), []);
}

#[tokio::test]
async fn clear_removes_the_file_and_its_mark() {
    let dir = Dir::new();
    let file = dir.file("s", &[said("old")]);
    let backend = Arc::new(MemoryStorage::new());
    let context = store(&backend).with_files(dir.memory());
    context.append("s", said("new")).await.unwrap();
    context.clear("s").await.unwrap();
    assert!(!file.exists() && !dir.moved("s"));
    assert_eq!(context.load("s").await.unwrap(), []);
    assert!(held(&backend, "s").await.is_empty());

    // A file that never was moved goes too, and so does a mark left without its file.
    let file = dir.file("t", &[said("old")]);
    context.clear("t").await.unwrap();
    assert!(!file.exists() && context.load("t").await.unwrap().is_empty());
    std::fs::write(dir.memory().join("u.json.moved"), "").unwrap();
    context.clear("u").await.unwrap();
    assert!(!dir.moved("u"));
}

#[tokio::test]
async fn guard_a_file_that_cannot_be_removed_keeps_its_mark() {
    let dir = Dir::new();
    let file = dir.file("s", &[said("old")]);
    let backend = Arc::new(MemoryStorage::new());
    let context = store(&backend).with_files(dir.memory());
    context.append("s", said("new")).await.unwrap();
    // A directory in the file's place: no program can remove it as a file.
    std::fs::remove_file(&file).unwrap();
    std::fs::create_dir(&file).unwrap();
    context.clear("s").await.unwrap_err();
    assert!(dir.moved("s"));
    assert_eq!(held(&backend, "s").await.len(), 2);
}

#[tokio::test]
async fn guard_only_the_file_stores_ids_reach_the_disk() {
    let dir = Dir::new();
    let backend = Arc::new(MemoryStorage::new());
    let context = store(&backend).with_files(dir.memory());
    // Outside the directory, and a name the file store never made.
    let outside = dir.0.join("secret.json");
    std::fs::write(&outside, r#"[{"role":"user","content":"secret"}]"#).unwrap();
    let dotted = dir.file("a.b", &[said("secret")]);
    let long = "x".repeat(65);
    let longer = dir.file(&long, &[said("secret")]);
    let unnamed = dir.file("", &[said("secret")]);
    for session in ["../secret", "a.b", &long, ""] {
        assert_eq!(context.load(session).await.unwrap(), []);
        context.append(session, said("mine")).await.unwrap();
        assert_eq!(texts(&context.load(session).await.unwrap()), ["mine"]);
        context.clear(session).await.unwrap();
    }
    assert!(outside.exists() && dotted.exists() && longer.exists() && unnamed.exists());
    assert!(!dir.0.join("secret.json.moved").exists() && !dir.moved("a.b"));
}

#[tokio::test]
async fn guard_a_broken_file_is_an_error_and_is_left_as_it_is() {
    let dir = Dir::new();
    let file = dir.memory().join("s.json");
    std::fs::write(&file, "[{\"role\":").unwrap();
    let backend = Arc::new(MemoryStorage::new());
    let context = store(&backend).with_files(dir.memory());
    assert!(context.load("s").await.is_err());
    assert!(context.append("s", said("new")).await.is_err());
    assert!(held(&backend, "s").await.is_empty() && !dir.moved("s"));
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "[{\"role\":");
    // It can still be emptied.
    context.replace("s", vec![]).await.unwrap();
    assert_eq!(context.load("s").await.unwrap(), []);
    context.clear("s").await.unwrap();
    assert!(!file.exists());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn guard_messages_added_at_once_to_an_old_conversation_are_all_kept() {
    let dir = Dir::new();
    let backend = Arc::new(MemoryStorage::new());
    for round in 0..8 {
        let session = format!("s{round}");
        dir.file(&session, &[said("old")]);
        let context = Arc::new(store(&backend).with_files(dir.memory()));
        let mut tasks = tokio::task::JoinSet::new();
        for n in 0..16 {
            let (context, session) = (context.clone(), session.clone());
            tasks.spawn(async move { context.append(&session, said(&n.to_string())).await });
        }
        // Nor is the conversation ever missing while it moves.
        for _ in 0..16 {
            let (context, session) = (context.clone(), session.clone());
            tasks.spawn(async move {
                assert!(!context.load(&session).await?.is_empty());
                Ok(())
            });
        }
        while let Some(done) = tasks.join_next().await {
            done.unwrap().unwrap();
        }
        assert_eq!(context.load(&session).await.unwrap().len(), 17);
    }
}

#[cfg(feature = "gateway")]
#[tokio::test]
async fn the_gateway_file_stores_conversations_are_read() {
    use dudko_agent::gateway::{FileGatewayStore, GatewayStore};

    let dir = Dir::new();
    let gateway = FileGatewayStore::new(&dir.0).unwrap();
    let old = gateway.memory();
    old.append("Session_1-a", said("one")).await.unwrap();
    old.append("Session_1-a", StoredMessage::new("assistant", "two"))
        .await
        .unwrap();
    let context = store(&Arc::new(MemoryStorage::new())).with_files(dir.memory());
    assert_eq!(
        context.load("Session_1-a").await.unwrap(),
        old.load("Session_1-a").await.unwrap()
    );
}

#[tokio::test]
async fn a_directory_that_is_not_there_has_no_conversations() {
    let backend = Arc::new(MemoryStorage::new());
    let context = store(&backend).with_files(Path::new("/nowhere/at/all"));
    assert_eq!(context.load("s").await.unwrap(), []);
    context.append("s", said("hi")).await.unwrap();
    assert_eq!(texts(&context.load("s").await.unwrap()), ["hi"]);
}
