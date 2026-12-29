//! The SQLite backend of the storage ports (feature `storage-sqlite`): the contract's scenarios
//! and merge cases over it, the promises of the file (what is deleted does not stay, a newer
//! store is left alone, several processes share it) and its guards. Node (>= 22.6) and the
//! workspace's `pnpm install` are needed for the contract's runner.

#![cfg(feature = "storage-sqlite")]

use dudko_agent::storage::conformance::ConformanceBackend;
use dudko_agent::storage::rows::Dump;
use dudko_agent::storage::sqlite::{SqliteOptions, SqliteStorage};
use dudko_agent::storage::*;
use rusqlite::Connection;
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::time::{Duration, Instant};

const HARNESS: &str = env!("CARGO_BIN_EXE_storage_sqlite_harness");

fn manifest(path: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(path)
}

/// Run a script of Node with the SQLite harness as its last argument.
fn run_node(script: PathBuf, args: &[&str], passed: &str) {
    let out = Command::new("node")
        .args([
            "--experimental-strip-types",
            "--disable-warning=ExperimentalWarning",
        ])
        .arg(script)
        .args(args)
        .arg(HARNESS)
        .output()
        .expect("node runs the contract's runner");
    let said = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(out.status.success(), "{said}");
    assert!(said.contains(passed), "{said}");
}

#[test]
fn every_scenario_of_the_contract_passes_on_sqlite() {
    run_node(
        manifest("../agent-protocol/storage/src/cli.ts"),
        &["--require-all", "--"],
        "scenarios passed",
    );
}

#[test]
fn every_merge_case_saved_into_sqlite_is_answered_as_the_fixtures_say() {
    run_node(
        manifest("tests/helpers/storage_merge_cases.ts"),
        &[],
        "merge cases passed",
    );
}

/// A directory that goes when the test ends.
struct Scratch(PathBuf);

impl Scratch {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("dudko-sqlite-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn db(&self) -> PathBuf {
        self.0.join("store.db")
    }

    fn file(&self, suffix: &str) -> PathBuf {
        self.0.join(format!("store.db{suffix}"))
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn quiet() -> SqliteOptions {
    SqliteOptions {
        scrub_after_open: None,
        truncate_wal_after: None,
        clock: Clock::manual(Millis::ZERO),
        ..SqliteOptions::default()
    }
}

async fn open(scratch: &Scratch, options: SqliteOptions) -> SqliteStorage {
    SqliteStorage::open_with(scratch.db(), options)
        .await
        .unwrap()
}

fn raw(path: &Path) -> Connection {
    let db = Connection::open(path).unwrap();
    db.busy_timeout(Duration::from_secs(10)).unwrap();
    db
}

fn id(text: &str) -> Id {
    Id::new(text).unwrap()
}

fn ns() -> Ns {
    Ns::new("n").unwrap()
}

async fn put_setting(store: &SqliteStorage, key: &str, value: Value) -> StorageResult<Stamp> {
    store
        .put_setting(&Owner::local(), &ns(), RecordKey::new(id(key)), value)
        .await
}

/// Whether the bytes hold the text.
fn holds(path: &Path, text: &str) -> bool {
    std::fs::read(path).is_ok_and(|bytes| {
        bytes
            .windows(text.len())
            .any(|window| window == text.as_bytes())
    })
}

fn length(path: &Path) -> u64 {
    std::fs::metadata(path).map_or(0, |m| m.len())
}

// ---- the file

#[path = "helpers/storage_limits.rs"]
mod limits;

#[tokio::test]
async fn guard_the_sqlite_backend_refuses_what_the_contract_refuses() {
    let scratch = Scratch::new();
    let store = open(&scratch, quiet()).await;
    limits::refuses_what_the_contract_refuses(&store).await;
    store.close().await.unwrap();
}

/// What Dart writes of a string cut inside an emoji is read, and does not stop the rows beside it
/// from being listed or saved.
#[tokio::test]
async fn a_text_cut_inside_a_surrogate_pair_is_read() {
    let scratch = Scratch::new();
    let store = open(&scratch, quiet()).await;
    let owner = Owner::local();
    let message = |name: &str| SaveChatMessage {
        message: ChatMessage::new(json!({ "id": name, "role": "user", "text": "fine" })).unwrap(),
        blob_refs: Default::default(),
    };
    let chat = SaveChat {
        id: id("c"),
        title: "t".into(),
        created_at: Millis::ZERO,
        content_at: Millis::ZERO,
        usage: json!({}),
        source: None,
        messages: vec![message("m1"), message("m2")],
        base: None,
        voice_message: None,
    };
    store.save_chat(&owner, chat.clone()).await.unwrap();
    let key = RecordKey::new(id("a"));
    store
        .put_record(&owner, RecordKind::Memory, key, json!({}))
        .await
        .unwrap();
    let other = raw(&scratch.db());
    other
        .execute_batch(
            r#"UPDATE messages SET json = '{"id":"m2","role":"user","text":"cut \ud83d"}'
                 WHERE msg_id = 'm2';
               UPDATE memory_facts SET json = '{"note":"cut \ud83d"}';"#,
        )
        .unwrap();
    drop(other);
    let query = MessageQuery {
        chat_id: id("c"),
        from_ord: None,
        to_ord: None,
    };
    let listed = store
        .list_messages(&owner, query, PageRequest::default())
        .await
        .unwrap();
    assert_eq!(listed.items[1].json["text"], "cut \u{fffd}");
    let records = store
        .list_records(&owner, RecordKind::Memory, PageRequest::default())
        .await
        .unwrap();
    assert_eq!(records.items[0].json["note"], "cut \u{fffd}");
    let more = SaveChat {
        messages: vec![message("m1"), message("m2"), message("m3")],
        ..chat
    };
    store.save_chat(&owner, more).await.unwrap();
    store.close().await.unwrap();
}

/// SQLite names the log after a link's target: looked for beside the link there is none, and the
/// header would be read while this process has the store open.
#[cfg(target_os = "linux")]
#[tokio::test]
async fn guard_a_linked_database_file_keeps_the_first_openings_lock() {
    let scratch = Scratch::new();
    let data = scratch.0.join("data");
    std::fs::create_dir(&data).unwrap();
    std::os::unix::fs::symlink(data.join("store.db"), scratch.db()).unwrap();
    let first = open(&scratch, quiet()).await;
    put_setting(&first, "before", json!(1)).await.unwrap();
    assert!(data.join("store.db-wal").exists());
    assert!(locked_by_this_process(&scratch.db()));
    let second = open(&scratch, quiet()).await;
    assert!(locked_by_this_process(&scratch.db()));
    second.close().await.unwrap();
    first.close().await.unwrap();
}

#[tokio::test]
async fn guard_the_database_is_in_wal_mode() {
    let scratch = Scratch::new();
    let store = open(&scratch, quiet()).await;
    let mode: String = raw(&scratch.db())
        .query_row("PRAGMA journal_mode", [], |r| r.get(0))
        .unwrap();
    assert_eq!(mode, "wal");
    store.close().await.unwrap();
}

#[tokio::test]
async fn guard_what_is_deleted_does_not_stay_in_the_files() {
    let scratch = Scratch::new();
    let store = open(&scratch, quiet()).await;
    let owner = Owner::local();
    let secret = "deleted-words-that-must-go";
    let long = format!("{secret} ").repeat(400);
    // A setting, a session and a file inline: each removed in its own way.
    put_setting(&store, "k", json!(long)).await.unwrap();
    store
        .append_session(&owner, &id("s"), vec![json!({ "content": long })])
        .await
        .unwrap();
    store
        .put_file(
            &owner,
            FilePut {
                ns: ns(),
                path: RecordKey::new(id("f")),
                mime: None,
                encoding: FileEncoding::Utf8,
                content: FileContent::Inline(long.clone().into_bytes()),
            },
        )
        .await
        .unwrap();
    // As a checkpoint would have it: the words are in the database itself.
    store.close().await.unwrap();
    assert!(holds(&scratch.db(), secret));
    let store = open(&scratch, quiet()).await;
    assert!(store.delete_setting(&owner, &ns(), &id("k")).await.unwrap());
    assert_eq!(store.delete_session(&owner, &id("s")).await.unwrap(), 1);
    assert!(store.delete_file(&owner, &ns(), &id("f")).await.unwrap());
    store.close().await.unwrap();
    assert!(!holds(&scratch.db(), secret));
    assert!(!holds(&scratch.file("-wal"), secret));
}

#[tokio::test]
async fn guard_the_log_is_emptied_when_the_store_is_idle() {
    let scratch = Scratch::new();
    let options = SqliteOptions {
        truncate_wal_after: Some(Duration::from_millis(100)),
        ..quiet()
    };
    let store = open(&scratch, options).await;
    put_setting(&store, "k", json!(1)).await.unwrap();
    assert!(length(&scratch.file("-wal")) > 0);
    let deadline = Instant::now() + Duration::from_secs(10);
    while length(&scratch.file("-wal")) > 0 {
        assert!(Instant::now() < deadline, "the log was not emptied");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    store.close().await.unwrap();
}

#[tokio::test]
async fn guard_the_log_is_emptied_on_close_while_another_process_has_the_file() {
    let scratch = Scratch::new();
    let store = open(&scratch, quiet()).await;
    // SQLite removes the log with the last connection; this one stays.
    let other = raw(&scratch.db());
    let _: i64 = other
        .query_row("SELECT COUNT(*) FROM kv", [], |r| r.get(0))
        .unwrap();
    put_setting(&store, "k", json!(1)).await.unwrap();
    assert!(length(&scratch.file("-wal")) > 0);
    store.close().await.unwrap();
    assert_eq!(length(&scratch.file("-wal")), 0);
    drop(other);
}

#[tokio::test]
async fn guard_emptying_the_log_waits_for_nobody() {
    let scratch = Scratch::new();
    let options = SqliteOptions {
        busy_timeout: Duration::from_secs(120),
        ..quiet()
    };
    let store = open(&scratch, options).await;
    put_setting(&store, "k", json!(1)).await.unwrap();
    // A reader in the middle of its snapshot: the log cannot be cut under it.
    let reader = raw(&scratch.db());
    reader.execute_batch("BEGIN").unwrap();
    let _: i64 = reader
        .query_row("SELECT COUNT(*) FROM kv", [], |r| r.get(0))
        .unwrap();
    put_setting(&store, "k", json!(2)).await.unwrap();
    tokio::time::timeout(Duration::from_secs(30), store.close())
        .await
        .expect("closing waited for the reader")
        .unwrap();
    reader.execute_batch("COMMIT").unwrap();
}

#[tokio::test]
async fn guard_a_closed_store_refuses_calls() {
    let scratch = Scratch::new();
    let store = open(&scratch, quiet()).await;
    store.close().await.unwrap();
    store.close().await.unwrap();
    let error = put_setting(&store, "k", json!(1)).await.unwrap_err();
    assert_eq!(error.code, ErrorCode::Internal);
}

// ---- versions

/// A store made and closed, its header stamped `version`.
async fn stamped(scratch: &Scratch, version: i64) {
    open(scratch, quiet()).await.close().await.unwrap();
    let db = raw(&scratch.db());
    db.execute_batch(&format!(
        "PRAGMA user_version = {version}; PRAGMA journal_mode = DELETE"
    ))
    .unwrap();
}

#[tokio::test]
async fn guard_a_store_of_a_newer_release_is_refused_and_left_untouched() {
    let scratch = Scratch::new();
    stamped(&scratch, 99).await;
    let before = std::fs::read(scratch.db()).unwrap();
    let error = SqliteStorage::open_with(scratch.db(), quiet())
        .await
        .map(|_| ())
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::SchemaTooNew);
    assert_eq!(std::fs::read(scratch.db()).unwrap(), before);
    // Not even a journal beside it.
    assert!(!scratch.file("-wal").exists());
    assert!(!scratch.file("-shm").exists());
}

#[tokio::test]
async fn guard_a_newer_version_in_meta_alone_is_refused() {
    let scratch = Scratch::new();
    stamped(&scratch, 1).await;
    raw(&scratch.db())
        .execute(
            "UPDATE meta SET value = '2' WHERE key = 'schema_version'",
            [],
        )
        .unwrap();
    let error = SqliteStorage::open_with(scratch.db(), quiet())
        .await
        .map(|_| ())
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::SchemaTooNew);
    let mode: String = raw(&scratch.db())
        .query_row("PRAGMA journal_mode", [], |r| r.get(0))
        .unwrap();
    assert_eq!(mode, "delete");
}

#[tokio::test]
async fn guard_a_store_another_release_migrated_is_no_longer_written() {
    let scratch = Scratch::new();
    let store = open(&scratch, quiet()).await;
    put_setting(&store, "k", json!(1)).await.unwrap();
    let other = raw(&scratch.db());
    other.execute_batch("PRAGMA user_version = 2").unwrap();
    let error = put_setting(&store, "k", json!(2)).await.unwrap_err();
    assert_eq!(error.code, ErrorCode::SchemaTooNew);
    // Nor read from then on: this code does not know what is there now.
    let error = store
        .get_setting(&Owner::local(), &ns(), &id("k"))
        .await
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::SchemaTooNew);
    let kept: String = raw(&scratch.db())
        .query_row("SELECT json FROM kv", [], |r| r.get(0))
        .unwrap();
    assert_eq!(kept, "1");
    store.close().await.unwrap();
    // Its log is left to the release that wrote it.
    assert!(length(&scratch.file("-wal")) > 0);
    drop(other);
}

// Migrated while this store sits idle: it has not met the new version in any call when it closes.
/// A newer release died with the new version in the log only: the store is refused, and its
/// files are as they were. With the log's index, and without it.
#[tokio::test]
async fn guard_a_newer_store_left_with_its_log_is_not_folded_into_the_file() {
    let scratch = Scratch::new();
    open(&scratch, quiet()).await.close().await.unwrap();
    let newer = raw(&scratch.db());
    newer
        .execute_batch("PRAGMA wal_autocheckpoint = 0")
        .unwrap();
    newer
        .execute_batch(
            "BEGIN; UPDATE meta SET value = '99' WHERE key = 'schema_version'; \
             PRAGMA user_version = 99; COMMIT;",
        )
        .unwrap();
    for files in [&["", "-wal", "-shm"][..], &["", "-wal"]] {
        // What a program that dies leaves: the files as they are while it has them open.
        let left = Scratch::new();
        for suffix in files {
            std::fs::copy(scratch.file(suffix), left.file(suffix)).unwrap();
        }
        let before = std::fs::read(left.db()).unwrap();
        let refused = SqliteStorage::open_with(left.db(), quiet()).await;
        assert_eq!(refused.err().unwrap().code, ErrorCode::SchemaTooNew);
        assert!(std::fs::read(left.db()).unwrap() == before, "{files:?}");
        assert!(length(&left.file("-wal")) > 0);
    }
    drop(newer);
}

#[tokio::test]
async fn guard_the_log_of_a_newer_store_is_left_to_it_on_close() {
    let scratch = Scratch::new();
    let store = open(&scratch, quiet()).await;
    put_setting(&store, "k", json!(1)).await.unwrap();
    let other = raw(&scratch.db());
    other.execute_batch("PRAGMA user_version = 2").unwrap();
    store.close().await.unwrap();
    assert!(length(&scratch.file("-wal")) > 0);
    drop(other);
}

#[tokio::test]
async fn guard_data_without_a_version_is_never_stamped() {
    let scratch = Scratch::new();
    let store = open(&scratch, quiet()).await;
    put_setting(&store, "k", json!(1)).await.unwrap();
    store.close().await.unwrap();
    raw(&scratch.db())
        .execute_batch("DELETE FROM meta; PRAGMA user_version = 0")
        .unwrap();
    let error = SqliteStorage::open_with(scratch.db(), quiet())
        .await
        .map(|_| ())
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::Internal);
}

// ---- waiting for other writers

/// Hold the write lock of the file for a while, on a thread.
fn hold_the_lock(path: &Path, time: Duration) -> std::thread::JoinHandle<()> {
    let db = raw(path);
    db.execute_batch("BEGIN IMMEDIATE").unwrap();
    std::thread::spawn(move || {
        std::thread::sleep(time);
        db.execute_batch("COMMIT").unwrap();
    })
}

#[tokio::test]
async fn guard_a_write_waits_for_another_writer_as_long_as_it_is_told() {
    let scratch = Scratch::new();
    let patient = open(&scratch, quiet()).await;
    let options = SqliteOptions {
        busy_timeout: Duration::from_millis(50),
        ..quiet()
    };
    let hasty = open(&scratch, options).await;
    let held = hold_the_lock(&scratch.db(), Duration::from_secs(1));
    let error = put_setting(&hasty, "k", json!(1)).await.unwrap_err();
    assert_eq!(error.code, ErrorCode::Internal);
    put_setting(&patient, "k", json!(2)).await.unwrap();
    held.join().unwrap();
}

#[tokio::test]
async fn guard_a_read_never_waits_for_the_writer() {
    let scratch = Scratch::new();
    let options = SqliteOptions {
        busy_timeout: Duration::from_millis(50),
        ..quiet()
    };
    let store = open(&scratch, options).await;
    let held = hold_the_lock(&scratch.db(), Duration::from_secs(1));
    let chats = store
        .list_chats(&Owner::local(), PageRequest::default())
        .await
        .unwrap();
    assert!(chats.items.is_empty());
    held.join().unwrap();
}

// ---- blobs

fn blob_files(dir: &Path) -> Vec<PathBuf> {
    let mut found = Vec::new();
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.is_dir() {
            found.extend(blob_files(&path));
        } else {
            found.push(path);
        }
    }
    found
}

#[tokio::test]
async fn guard_a_blob_whose_files_are_gone_or_cut_is_missing_and_never_empty() {
    let scratch = Scratch::new();
    let store = open(&scratch, quiet()).await;
    let owner = Owner::local();
    for damage in ["cut", "gone"] {
        let data = format!("the bytes, {damage}").into_bytes();
        let stored = store.put_blob(&owner, data.clone()).await.unwrap();
        let part = blob_files(&scratch.file("-blobs"))
            .into_iter()
            .find(|path| path.to_string_lossy().contains(stored.sha256.as_str()))
            .unwrap();
        match damage {
            "cut" => std::fs::write(&part, b"the").unwrap(),
            _ => std::fs::remove_file(&part).unwrap(),
        }
        let error = store
            .get_blob(&owner, &stored.sha256, 0, None)
            .await
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::BlobMissing);
        assert!(!store.has_blob(&owner, &stored.sha256).await.unwrap());
        // Nothing may refer to it either.
        let error = store
            .put_file(
                &owner,
                FilePut {
                    ns: ns(),
                    path: RecordKey::new(id("f")),
                    mime: None,
                    encoding: FileEncoding::Utf8,
                    content: FileContent::Blob(stored.sha256.clone()),
                },
            )
            .await
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::BlobMissing);
        // The bytes given again make it whole.
        store.put_blob(&owner, data.clone()).await.unwrap();
        let read = store
            .get_blob(&owner, &stored.sha256, 0, None)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(read.data, data);
    }
    store.close().await.unwrap();
}

// The row of a message that did not change is not written again, so only the save's own check
// can see that its bytes are gone.
#[tokio::test]
async fn guard_a_chat_saved_again_needs_the_bytes_it_names() {
    let scratch = Scratch::new();
    let store = open(&scratch, quiet()).await;
    let owner = Owner::local();
    let stored = store.put_blob(&owner, b"a picture".to_vec()).await.unwrap();
    let message = json!({"id": "m1", "role": "user", "text": "look"});
    let chat = SaveChat {
        id: id("c1"),
        title: "look".to_string(),
        created_at: Millis::ZERO,
        content_at: Millis::ZERO,
        usage: serde_json::Value::Null,
        source: None,
        messages: vec![SaveChatMessage {
            message: ChatMessage::new(message).unwrap(),
            blob_refs: [stored.sha256.clone()].into(),
        }],
        base: None,
        voice_message: None,
    };
    let saved = store.save_chat(&owner, chat.clone()).await.unwrap();
    // The same window saves what it has: the message is as it is stored.
    let again = SaveChat {
        base: Some(MergeBase {
            content_at: saved.chat.content_at,
            change_seq: saved.chat.change_seq,
            known: [0].into(),
        }),
        ..chat
    };
    store.save_chat(&owner, again.clone()).await.unwrap();
    let part = blob_files(&scratch.file("-blobs")).remove(0);
    std::fs::remove_file(part).unwrap();
    let error = store.save_chat(&owner, again).await.unwrap_err();
    assert_eq!(error.code, ErrorCode::BlobMissing);
    store.close().await.unwrap();
}

#[tokio::test]
async fn guard_an_upload_of_a_damaged_blob_starts_again() {
    let scratch = Scratch::new();
    let store = open(&scratch, quiet()).await;
    let owner = Owner::local();
    let data = b"in two parts".to_vec();
    let sha256 = BlobHash::of(&data);
    store.begin_blob(&owner, &sha256, 12).await.unwrap();
    for (index, part) in data.chunks(6).enumerate() {
        store
            .put_blob_part(&owner, &sha256, index as u64, part.to_vec())
            .await
            .unwrap();
    }
    store.commit_blob(&owner, &sha256).await.unwrap();
    let second = blob_files(&scratch.file("-blobs"))
        .into_iter()
        .find(|path| path.ends_with("1.part"))
        .unwrap();
    std::fs::remove_file(second).unwrap();
    let begun = store.begin_blob(&owner, &sha256, 12).await.unwrap();
    assert_eq!(begun.state, BlobState::New);
    assert_eq!(begun.parts, 0);
    store.close().await.unwrap();
}

#[tokio::test]
async fn guard_an_upload_takes_nothing_of_files_left_under_its_name() {
    let scratch = Scratch::new();
    let store = open(&scratch, quiet()).await;
    let owner = Owner::local();
    let data = b"in two parts".to_vec();
    let sha256 = BlobHash::of(&data);
    store.begin_blob(&owner, &sha256, 12).await.unwrap();
    for (index, part) in data.chunks(6).enumerate() {
        store
            .put_blob_part(&owner, &sha256, index as u64, part.to_vec())
            .await
            .unwrap();
    }
    // As a crashed upload leaves it: the files, and no row.
    raw(&scratch.db())
        .execute_batch("DELETE FROM blobs")
        .unwrap();
    store.begin_blob(&owner, &sha256, 12).await.unwrap();
    // In one part this time: a second one left from before would spoil it.
    store
        .put_blob_part(&owner, &sha256, 0, data.clone())
        .await
        .unwrap();
    store.commit_blob(&owner, &sha256).await.unwrap();
    store.close().await.unwrap();
}

#[tokio::test]
async fn guard_the_collector_takes_the_files_of_what_no_row_names() {
    let scratch = Scratch::new();
    let clock = Clock::manual(Millis::ZERO);
    let options = SqliteOptions {
        clock: clock.clone(),
        ..quiet()
    };
    let store = open(&scratch, options).await;
    let owner = Owner::local();
    let kept = store.put_blob(&owner, b"kept".to_vec()).await.unwrap();
    store
        .put_file(
            &owner,
            FilePut {
                ns: ns(),
                path: RecordKey::new(id("f")),
                mime: None,
                encoding: FileEncoding::Utf8,
                content: FileContent::Blob(kept.sha256.clone()),
            },
        )
        .await
        .unwrap();
    let unused = store.put_blob(&owner, b"unused".to_vec()).await.unwrap();
    // Files a crash left between the write and the commit.
    let orphan = "0".repeat(64);
    let part = blob_files(&scratch.file("-blobs"))
        .into_iter()
        .find(|path| path.to_string_lossy().contains(kept.sha256.as_str()))
        .unwrap();
    // A write of the kept blob that did not finish.
    std::fs::write(part.with_file_name("7.tmp-1"), b"half").unwrap();
    let owner_dir = part.ancestors().nth(3).unwrap().to_path_buf();
    let orphaned = owner_dir.join("00").join(&orphan);
    std::fs::create_dir_all(&orphaned).unwrap();
    std::fs::write(orphaned.join("0.part"), b"left").unwrap();
    clock.advance(BLOB_GRACE_MS as u64 + 1);
    let collected = store.collect_blobs(&owner).await.unwrap();
    assert_eq!(collected, std::slice::from_ref(&unused.sha256));
    let left = blob_files(&scratch.file("-blobs"));
    assert_eq!(left.len(), 1, "{left:?}");
    assert!(left[0].to_string_lossy().contains(kept.sha256.as_str()));
    store.close().await.unwrap();
}

// ---- values

#[tokio::test]
async fn guard_vectors_of_a_model_that_is_not_current_are_never_answered() {
    let scratch = Scratch::new();
    let store = open(&scratch, quiet()).await;
    let owner = Owner::local();
    // No operation leaves such rows behind; a store that holds them was loaded that way.
    let tables: Dump = serde_json::from_value(json!({
        "owner_state": [{ "ownerId": "local", "changeSeq": 0, "vectorsModel": "model-a" }],
        "vectors": [{
            "ownerId": "local", "model": "model-b", "textHash": "h", "dim": 1, "vec": "AAAAAA==",
        }],
    }))
    .unwrap();
    store.load(tables).await.unwrap();
    let asked = store
        .get_vectors(&owner, "model-b", vec!["h".into()])
        .await
        .unwrap();
    assert!(asked.is_empty());
    let listed = store
        .list_vectors(&owner, PageRequest::default())
        .await
        .unwrap();
    assert!(listed.items.is_empty());
    store.close().await.unwrap();
}

#[tokio::test]
async fn guard_a_value_as_deep_as_allowed_is_read_back() {
    let scratch = Scratch::new();
    let store = open(&scratch, quiet()).await;
    limits::keeps_a_value_as_deep_as_allowed(&store).await;
    store.close().await.unwrap();
}

// ---- the scrub the store runs by itself

#[tokio::test]
async fn guard_an_opening_blanks_what_old_tombstones_hold() {
    let scratch = Scratch::new();
    let store = open(&scratch, quiet()).await;
    put_setting(&store, "k", json!("v")).await.unwrap();
    store.close().await.unwrap();
    // A tombstone as a release that kept the value left it.
    raw(&scratch.db())
        .execute("UPDATE kv SET deleted_at = 1", [])
        .unwrap();
    let options = SqliteOptions {
        scrub_after_open: Some(Duration::from_millis(50)),
        ..quiet()
    };
    let store = open(&scratch, options).await;
    let db = raw(&scratch.db());
    let held = || -> String {
        db.query_row("SELECT json FROM kv", [], |r| r.get(0))
            .unwrap()
    };
    let deadline = Instant::now() + Duration::from_secs(10);
    while held() != "null" {
        assert!(Instant::now() < deadline, "not scrubbed");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    store.close().await.unwrap();
}

#[tokio::test]
async fn guard_calls_behind_one_that_waited_do_not_each_wait_again() {
    let scratch = Scratch::new();
    let mut options = quiet();
    options.busy_timeout = Duration::from_secs(1);
    let store = std::sync::Arc::new(open(&scratch, options).await);
    let held = hold_the_lock(&scratch.db(), Duration::from_secs(4));

    let asked = Instant::now();
    let calls: Vec<_> = (0..5)
        .map(|n| {
            let store = store.clone();
            tokio::spawn(async move { put_setting(&store, &format!("k{n}"), json!(n)).await })
        })
        .collect();
    for call in calls {
        assert!(call.await.unwrap().is_err());
    }
    // One timeout and a moment for each of the rest, not five timeouts.
    assert!(
        asked.elapsed() < Duration::from_secs(3),
        "{:?}",
        asked.elapsed()
    );
    held.join().unwrap();
    // A call made later has its whole timeout.
    tokio::time::sleep(Duration::from_millis(1100)).await;
    let held = hold_the_lock(&scratch.db(), Duration::from_millis(400));
    put_setting(&store, "after", json!(1)).await.unwrap();
    held.join().unwrap();
}

#[tokio::test]
async fn guard_a_store_that_failed_to_open_again_is_not_written() {
    let scratch = Scratch::new();
    let store = open(&scratch, quiet()).await;
    put_setting(&store, "before", json!(1)).await.unwrap();
    // The database is moved away and something that is no database is where it was.
    std::fs::rename(scratch.db(), scratch.file(".away")).unwrap();
    std::fs::create_dir(scratch.db()).unwrap();
    assert!(store.reopen().await.is_err());
    assert!(put_setting(&store, "after", json!(1)).await.is_err());
    std::fs::remove_dir(scratch.db()).unwrap();
}

#[tokio::test]
async fn guard_a_size_beyond_a_doubles_reach_is_kept_exactly_or_refused() {
    let scratch = Scratch::new();
    let store = open(&scratch, quiet()).await;
    let owner = Owner::local();
    let hash = |digit: &str| BlobHash::new(digit.repeat(64)).unwrap();
    let beyond = (1u64 << 53) + 1;
    store.begin_blob(&owner, &hash("a"), beyond).await.unwrap();
    store.begin_blob(&owner, &hash("a"), beyond).await.unwrap();
    let other = store
        .begin_blob(&owner, &hash("a"), beyond - 1)
        .await
        .unwrap_err();
    assert!(other.message.ends_with("9007199254740993"), "{other}");
    assert!(
        store
            .begin_blob(&owner, &hash("b"), u64::MAX)
            .await
            .is_err()
    );
}

// ---- several processes

/// A store harness on a database, spoken to over its pipes: this crate's, or the Dart one.
struct Process {
    child: Child,
    input: Option<ChildStdin>,
    output: BufReader<ChildStdout>,
}

impl Process {
    fn start(program: &Path, db: &Path) -> Self {
        let mut child = Command::new(program)
            .arg(db)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let input = child.stdin.take();
        let mut output = BufReader::new(child.stdout.take().unwrap());
        let mut hello = String::new();
        output.read_line(&mut hello).unwrap();
        assert!(hello.contains("\"harness\""), "{hello}");
        Self {
            child,
            input,
            output,
        }
    }

    fn call(&mut self, op: &str, args: Value) -> Value {
        let request = json!({ "id": 1, "op": op, "args": args });
        writeln!(self.input.as_mut().unwrap(), "{request}").unwrap();
        let mut line = String::new();
        self.output.read_line(&mut line).unwrap();
        let mut reply: Value = serde_json::from_str(&line).unwrap();
        assert!(reply.get("error").is_none(), "{op}: {reply}");
        reply["result"].take()
    }

    fn end(mut self) {
        drop(self.input.take());
        assert!(self.child.wait().unwrap().success());
    }
}

/// Whether this process holds a lock on the file, as the kernel lists them by descriptor.
/// (`/proc/locks` is read in parts: a lock let go meanwhile, on any file of the machine, can hide
/// one that is held.)
#[cfg(target_os = "linux")]
fn locked_by_this_process(path: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    let file = std::fs::metadata(path).unwrap();
    std::fs::read_dir("/proc/self/fd")
        .unwrap()
        .flatten()
        .filter(|fd| {
            std::fs::metadata(fd.path())
                .is_ok_and(|open| (open.dev(), open.ino()) == (file.dev(), file.ino()))
        })
        .filter_map(|fd| {
            std::fs::read_to_string(Path::new("/proc/self/fdinfo").join(fd.file_name())).ok()
        })
        .any(|info| info.lines().any(|line| line.starts_with("lock:")))
}

/// Closing any descriptor of a file drops every POSIX lock the process holds on it: an opening
/// that read the database file by itself would take the locks of the ones this process has.
#[cfg(target_os = "linux")]
#[tokio::test]
async fn guard_an_opening_takes_no_lock_from_the_one_before() {
    let scratch = Scratch::new();
    let first = open(&scratch, quiet()).await;
    put_setting(&first, "before", json!(1)).await.unwrap();
    assert!(locked_by_this_process(&scratch.db()));
    let second = open(&scratch, quiet()).await;
    assert!(locked_by_this_process(&scratch.db()));
    second.close().await.unwrap();
    assert!(locked_by_this_process(&scratch.db()));
    first.close().await.unwrap();
}

/// Two openings in one process and another program that comes and goes: a program that closes
/// takes itself for the last one if the others' locks are gone, and removes the log they still
/// write.
#[tokio::test]
async fn guard_nothing_is_lost_with_two_openings_in_one_process_and_another_program() {
    let scratch = Scratch::new();
    let first = open(&scratch, quiet()).await;
    put_setting(&first, "before", json!(1)).await.unwrap();
    let second = open(&scratch, quiet()).await;

    let mut other = Process::start(Path::new(HARNESS), &scratch.db());
    other.call("chats.list", json!({}));
    other.end();
    for key in ["own-1", "own-2", "own-3"] {
        put_setting(&first, key, json!(1)).await.unwrap();
    }
    let mut other = Process::start(Path::new(HARNESS), &scratch.db());
    other.call("kv.put", json!({ "ns": "n", "key": "theirs", "json": 1 }));
    other.end();
    put_setting(&first, "later", json!(1)).await.unwrap();
    first.close().await.unwrap();
    second.close().await.unwrap();

    let db = raw(&scratch.db());
    let sound: String = db
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .unwrap();
    assert_eq!(sound, "ok");
    let mut statement = db.prepare("SELECT key FROM kv ORDER BY key").unwrap();
    let keys: Vec<String> = statement
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(
        keys,
        ["before", "later", "own-1", "own-2", "own-3", "theirs"]
    );
}

/// Every program writes the one database at once, round after round, the same things: nothing
/// may be lost, numbered twice or left broken.
fn write_at_once(db: &Path, programs: &[PathBuf]) {
    const ROUNDS: usize = 40;
    let writers: Vec<_> = programs
        .iter()
        .cloned()
        .enumerate()
        .map(|(p, program)| {
            let db = db.to_path_buf();
            std::thread::spawn(move || {
                let mut process = Process::start(&program, &db);
                for i in 0..ROUNDS {
                    let name = format!("p{p}-{i}");
                    process.call("kv.put", json!({ "ns": "n", "key": name, "json": i }));
                    process.call(
                        "session.append",
                        json!({ "sessionId": "s", "items": [name] }),
                    );
                    process.call(
                        "runs.journalAppend",
                        json!({ "runId": "r", "entryId": name, "json": i }),
                    );
                    process.call(
                        "messages.saveChat",
                        json!({
                            "id": "c", "title": "", "createdAt": 1, "contentAt": 2,
                            "messages": [{ "json": { "id": name, "role": "user" } }],
                        }),
                    );
                    process.call("blobs.put", json!({ "data": "c2hhcmVk" }));
                }
                process.end();
            })
        })
        .collect();
    for writer in writers {
        writer.join().unwrap();
    }
    let total = programs.len() * ROUNDS;
    let db = raw(db);
    let sound: String = db
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .unwrap();
    assert_eq!(sound, "ok");
    let numbers = |sql: &str| -> Vec<usize> {
        let mut statement = db.prepare(sql).unwrap();
        let rows = statement.query_map([], |r| r.get::<_, i64>(0)).unwrap();
        rows.map(|n| n.unwrap() as usize).collect()
    };
    let all: Vec<usize> = (1..=total).collect();
    assert_eq!(
        numbers("SELECT seq FROM session_messages ORDER BY seq"),
        all
    );
    assert_eq!(numbers("SELECT n FROM run_journal ORDER BY n"), all);
    assert_eq!(numbers("SELECT COUNT(*) FROM kv"), [total]);
    // Every window's messages are in the one chat.
    assert_eq!(numbers("SELECT COUNT(*) FROM messages"), [total]);
    // The owner's counter gave every synced write a number of its own.
    let stamps = numbers(
        "SELECT change_seq FROM kv UNION ALL SELECT change_seq FROM messages \
         UNION ALL SELECT change_seq FROM chats ORDER BY 1",
    );
    let mut distinct = stamps.clone();
    distinct.dedup();
    assert_eq!(distinct, stamps);
}

#[test]
fn three_processes_write_one_file_and_nothing_is_lost() {
    // The first openings race to make the schema.
    let scratch = Scratch::new();
    write_at_once(&scratch.db(), &vec![PathBuf::from(HARNESS); 3]);
}

// ---- one file, two languages

/// The Dart package's harness, built here; `None` without a Dart SDK, which fails the test where
/// `DUDKO_REQUIRE_DART` is set (the crate's CI job).
fn dart_harness(scratch: &Scratch) -> Option<PathBuf> {
    let required = std::env::var_os("DUDKO_REQUIRE_DART").is_some();
    let dart = std::env::var_os("DART").unwrap_or_else(|| "dart".into());
    if Command::new(&dart).arg("--version").output().is_err() {
        assert!(!required, "DUDKO_REQUIRE_DART is set and there is no Dart");
        eprintln!("skipped: no Dart SDK (`dart` on PATH, or DART)");
        return None;
    }
    let packages = manifest("..").canonicalize().unwrap();
    let package = scratch.0.join("dart_store");
    std::fs::create_dir_all(package.join("bin")).unwrap();
    // As the Dart package builds itself: against the repository's SQLite amalgamation.
    let pubspec = json!({
        "name": "dudko_store_cross",
        "publish_to": "none",
        "environment": { "sdk": "^3.10.0" },
        "dependencies": {
            "dudko_agent_store_sqlite": { "path": packages.join("agent-store-sqlite-dart") },
        },
        "dependency_overrides": {
            "dudko_agent_store": { "path": packages.join("agent-store-dart") },
        },
        "hooks": { "user_defines": { "sqlite3": {
            "source": "source",
            "path": packages.join("agent-dart-sqlite/third_party/sqlite/sqlite3.c"),
        } } },
    });
    // JSON is YAML.
    std::fs::write(package.join("pubspec.yaml"), pubspec.to_string()).unwrap();
    std::fs::copy(
        manifest("tests/helpers/dart_store_harness.dart"),
        package.join("bin/dart_store_harness.dart"),
    )
    .unwrap();
    for args in [
        &["pub", "get"][..],
        &[
            "build",
            "cli",
            "-t",
            "bin/dart_store_harness.dart",
            "-o",
            "out",
        ],
    ] {
        let out = Command::new(&dart)
            .args(args)
            .current_dir(&package)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "dart {args:?}: {}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
    }
    let name = format!("dart_store_harness{}", std::env::consts::EXE_SUFFIX);
    Some(package.join("out/bundle/bin").join(name))
}

/// The tables and indexes as the file has them.
fn layout(path: &Path) -> Vec<(String, String)> {
    let db = raw(path);
    let mut statement = db
        .prepare("SELECT name, COALESCE(sql, '') FROM sqlite_schema ORDER BY name")
        .unwrap();
    let rows = statement
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap();
    rows.map(Result::unwrap).collect()
}

/// Records of every kind, each under a name that starts with `by`.
fn write_everything(process: &mut Process, by: &str) {
    let chat = format!("{by}-chat");
    let blob = process.call(
        "blobs.put",
        json!({ "data": base64(&format!("{by} bytes")) }),
    );
    let sha256 = blob["sha256"].as_str().unwrap().to_string();
    process.call(
        "messages.saveChat",
        json!({
            "id": chat, "title": "T \u{2028} é 😀", "createdAt": 1, "contentAt": 2,
            "usage": { "input": 1.5 }, "source": "s",
            "messages": [
                { "json": { "id": "one", "role": "user", "text": "hello" }, "blobRefs": [sha256] },
                { "json": { "id": "two", "role": "assistant", "n": 1e300 } },
            ],
        }),
    );
    process.call(
        "messages.delete",
        json!({ "chatId": chat, "msgId": "two", "contentAt": 3 }),
    );
    process.call(
        "session.append",
        json!({ "sessionId": by, "items": [{ "role": "user" }, null] }),
    );
    process.call(
        "runs.save",
        json!({
            "runId": by, "sessionId": by, "status": "done", "resumable": true,
            "snapshot": { "k": [] },
        }),
    );
    process.call(
        "runs.journalAppend",
        json!({ "runId": by, "entryId": "e", "json": {} }),
    );
    process.call(
        "files.put",
        json!({ "ns": "n", "path": format!("{by}/inline"), "inline": "aGk=", "encoding": "utf8" }),
    );
    process.call(
        "files.put",
        json!({ "ns": "n", "path": format!("{by}/blob"), "sha256": sha256, "mime": "a/b" }),
    );
    for port in ["skills", "lessons", "memory"] {
        process.call(
            &format!("{port}.put"),
            json!({ "id": by, "json": { "by": by } }),
        );
    }
    process.call(
        "kv.put",
        json!({ "ns": "n", "key": by, "json": [by, null, -0.5] }),
    );
    process.call(
        "kv.put",
        json!({ "ns": "n", "key": format!("{by}-gone"), "json": 1 }),
    );
    process.call(
        "kv.delete",
        json!({ "ns": "n", "key": format!("{by}-gone") }),
    );
    process.call(
        "search.putDoc",
        json!({
            "key": by, "kind": "chat", "stamp": "3",
            "chunks": [{ "text": "some words", "terms": "some words", "textHash": "h" }],
        }),
    );
    process.call("vectors.setModel", json!({ "model": "m" }));
    process.call(
        "vectors.put",
        json!({ "model": "m", "items": [{ "textHash": by, "dim": 1, "vec": "AACAPw==" }] }),
    );
    process.call(
        "importState.set",
        json!({ "store": by, "lastKey": "k", "done": true }),
    );
}

fn base64(text: &str) -> String {
    use ::base64::Engine;
    ::base64::engine::general_purpose::STANDARD.encode(text)
}

fn read_blob_of(process: &mut Process, by: &str) {
    let file = process.call(
        "files.get",
        json!({ "ns": "n", "path": format!("{by}/blob") }),
    );
    let read = process.call("blobs.get", json!({ "sha256": file["sha256"] }));
    assert_eq!(
        read["data"],
        json!(base64(&format!("{by} bytes"))),
        "{read}"
    );
}

#[test]
fn one_file_opens_in_rust_and_in_dart() {
    let scratch = Scratch::new();
    let Some(dart) = dart_harness(&scratch) else {
        return;
    };
    let rust = PathBuf::from(HARNESS);

    // Made by either, the tables are the same, character for character.
    let made_by = |program: &Path, name: &str| {
        let db = scratch.0.join(name);
        Process::start(program, &db).end();
        db
    };
    let by_rust = made_by(&rust, "by-rust.db");
    let by_dart = made_by(&dart, "by-dart.db");
    assert_eq!(layout(&by_rust), layout(&by_dart));
    assert!(layout(&by_rust).len() > 15);

    // Each writes a file the other then reads, writes and hands back.
    for (first, second, name) in [(&rust, &dart, "rust-first"), (&dart, &rust, "dart-first")] {
        let db = scratch.0.join(format!("{name}.db"));
        let mut one = Process::start(first, &db);
        write_everything(&mut one, "one");
        let wrote = one.call("conformance.dump", json!({}));
        one.end();

        let mut two = Process::start(second, &db);
        assert_eq!(two.call("conformance.dump", json!({})), wrote, "{name}");
        read_blob_of(&mut two, "one");
        write_everything(&mut two, "two");
        let added = two.call("conformance.dump", json!({}));
        two.end();

        let mut one = Process::start(first, &db);
        assert_eq!(one.call("conformance.dump", json!({})), added, "{name}");
        read_blob_of(&mut one, "two");
        one.end();
    }

    // And both at once.
    write_at_once(
        &scratch.0.join("both.db"),
        &[rust.clone(), dart.clone(), rust, dart],
    );
}

// ---- what a patch and a chat's references read

fn said(message: &str, after: Option<&str>, data: &[u8]) -> PatchChatMessage {
    PatchChatMessage {
        message: ChatMessage::new(json!({ "id": message, "role": "user" })).unwrap(),
        blob_refs: [BlobHash::of(data)].into(),
        after: after.map(id),
    }
}

fn patch_of(chat: &str, since: u64, put: Vec<PatchChatMessage>, remove: &[&str]) -> PatchChat {
    PatchChat {
        id: id(chat),
        since,
        title: "t".into(),
        created_at: Millis::ZERO,
        content_at: Millis::ZERO,
        usage: json!({}),
        source: None,
        put,
        remove: remove.iter().map(|m| id(m)).collect(),
    }
}

async fn since(store: &SqliteStorage, chat: &str) -> u64 {
    let header = store.get_chat(&Owner::local(), &id(chat)).await.unwrap();
    header.unwrap().change_seq
}

#[tokio::test]
async fn a_patch_reads_the_json_of_the_messages_it_puts_only() {
    let scratch = Scratch::new();
    let store = open(&scratch, quiet()).await;
    let owner = Owner::local();
    let message = |name: &str| SaveChatMessage {
        message: ChatMessage::new(json!({ "id": name, "role": "user" })).unwrap(),
        blob_refs: Default::default(),
    };
    let chat = SaveChat {
        id: id("c"),
        title: "t".into(),
        created_at: Millis::ZERO,
        content_at: Millis::ZERO,
        usage: json!({}),
        source: None,
        messages: vec![message("m1"), message("m2")],
        base: None,
        voice_message: None,
    };
    store.save_chat(&owner, chat).await.unwrap();
    store.put_blob(&owner, b"new".to_vec()).await.unwrap();
    let before = since(&store, "c").await;
    // One message that can no longer be read.
    raw(&scratch.db())
        .execute_batch("UPDATE messages SET json = '{' WHERE msg_id = 'm1'")
        .unwrap();
    let added = patch_of("c", before, vec![said("m3", Some("m2"), b"new")], &[]);
    let Patched::Saved(header) = store.patch_chat(&owner, added).await.unwrap() else {
        panic!("stale");
    };
    assert_eq!(header.message_count, Some(3));
    // What it does put, it reads.
    let over = patch_of("c", header.change_seq, vec![said("m1", None, b"new")], &[]);
    assert!(store.patch_chat(&owner, over).await.is_err());
    // A patch of a chat saved since reads no message at all.
    raw(&scratch.db())
        .execute_batch("UPDATE messages SET json = '{'")
        .unwrap();
    let late = patch_of("c", before, vec![said("m1", None, b"new")], &[]);
    let answer = store.patch_chat(&owner, late).await.unwrap();
    assert!(matches!(answer, Patched::Stale));
    store.close().await.unwrap();
}

/// A chat's references are read together, by the start of their holders' names: ids that start
/// alike keep their own.
#[tokio::test]
async fn a_chat_changes_no_references_of_another_whose_id_starts_like_it() {
    let scratch = Scratch::new();
    let store = open(&scratch, quiet()).await;
    let owner = Owner::local();
    let chats = ["a", "a0", "a.", "a/", "a%", "A"];
    let message = |name: &str, data: &[u8]| SaveChatMessage {
        message: ChatMessage::new(json!({ "id": name, "role": "user" })).unwrap(),
        blob_refs: [BlobHash::of(data)].into(),
    };
    for data in [b"one".as_slice(), b"two", b"three"] {
        store.put_blob(&owner, data.to_vec()).await.unwrap();
    }
    for chat in chats {
        let saved = SaveChat {
            id: id(chat),
            title: "t".into(),
            created_at: Millis::ZERO,
            content_at: Millis::ZERO,
            usage: json!({}),
            source: None,
            messages: vec![message("m1", b"one"), message("m2", b"two")],
            base: None,
            voice_message: None,
        };
        store.save_chat(&owner, saved).await.unwrap();
    }
    let held = || -> Vec<(String, String)> {
        let db = raw(&scratch.db());
        let mut statement = db
            .prepare("SELECT ref_id, sha256 FROM blob_refs ORDER BY ref_id, sha256")
            .unwrap();
        let rows = statement
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        rows.collect::<Result<_, _>>().unwrap()
    };
    let of_others = |rows: Vec<(String, String)>| -> Vec<(String, String)> {
        rows.into_iter()
            .filter(|(holder, _)| !holder.starts_with("a/"))
            .collect()
    };
    let others = of_others(held());
    assert_eq!(others.len(), 10);
    // Change what one message holds, remove the other; then delete the chat.
    let put = vec![said("m1", None, b"three")];
    let change = patch_of("a", since(&store, "a").await, put, &["m2"]);
    let answer = store.patch_chat(&owner, change).await.unwrap();
    assert!(matches!(answer, Patched::Saved(_)));
    let mine: Vec<_> = held()
        .into_iter()
        .filter(|(holder, _)| holder.starts_with("a/"))
        .collect();
    assert_eq!(
        mine,
        [("a/m1".to_string(), BlobHash::of(b"three").to_string())]
    );
    assert_eq!(of_others(held()), others);
    assert!(store.delete_chat(&owner, &id("a")).await.unwrap());
    assert_eq!(held(), others);
    store.close().await.unwrap();
}
