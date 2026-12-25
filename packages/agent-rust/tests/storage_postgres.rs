//! The storage ports in Postgres (the `storage-postgres` feature), against a REAL Postgres
//! (`pg_support`): the contract's scenarios and merge cases, with pgvector and without; the
//! isolation of owners, checked with raw SQL as the application's role on every table; and what
//! only a database can show - two processes writing at once, a transaction run again,
//! migrations at once - and the byte stores. Every `guard_*` test has a mutation check.
#![cfg(feature = "storage-postgres")]

mod common;
mod pg_support;

use common::{Reply, Seen, serve_with};
use dudko_agent::AwsCredentials;
use dudko_agent::providers::aws_credentials::{AwsCredentialProvider, ProvidedCredentials};
use dudko_agent::providers::bedrock::sign_v4;
use dudko_agent::storage::postgres::{
    ByteStore, ByteStoreError, DEFAULT_SCHEMA, FsByteStore, ObjectName, PostgresMaintenance,
    PostgresOptions, PostgresStorage, S3ByteStore, S3Options, VectorStorage,
};
use dudko_agent::storage::*;
use pg_support::url_for;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::PathBuf;
use std::pin::Pin;
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio_postgres::error::SqlState;
use tokio_postgres::{Client, NoTls};

// ---- a database of the test's own, with its two roles

static NEXT: AtomicU32 = AtomicU32::new(0);

/// The tables whose rows belong to an owner, as the model has them.
const OWNER_TABLES: [&str; 17] = [
    "owner_state",
    "chats",
    "messages",
    "session_messages",
    "runs",
    "run_journal",
    "files",
    "blobs",
    "blob_parts",
    "blob_refs",
    "skills",
    "lessons",
    "memory_facts",
    "kv",
    "search_docs",
    "search_chunks",
    "vectors",
];

struct Db {
    /// The server's superuser.
    admin: Client,
    admin_url: String,
    maint_url: String,
    app_url: String,
    maint_role: String,
    app_role: String,
    password: String,
    name: String,
    pgvector: bool,
    bytes: PathBuf,
}

impl Drop for Db {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.bytes);
    }
}

async fn connect(url: &str) -> Client {
    let (client, connection) = tokio_postgres::connect(url, NoTls)
        .await
        .expect("connect to the test database");
    tokio::spawn(connection);
    client
}

/// A new database of a role that is not a superuser, and the application's role beside it.
/// `None`: no Postgres, or (when `pgvector` is wanted) no pgvector; CI must have both.
async fn database(pgvector: bool) -> Option<Db> {
    let server = pg_support::database().await?;
    let n = NEXT.fetch_add(1, Ordering::SeqCst);
    let tag = format!("{}_{n}", std::process::id());
    let (name, maint_role, app_role) = (format!("s_{tag}"), format!("m_{tag}"), format!("a_{tag}"));
    let password = uuid::Uuid::new_v4().simple().to_string();
    let first = connect(&server).await;
    if pgvector {
        let available = first
            .query(
                "SELECT 1 FROM pg_available_extensions WHERE name = 'vector'",
                &[],
            )
            .await
            .unwrap();
        if available.is_empty() {
            assert!(
                std::env::var("CI").is_err(),
                "no pgvector on the test server: install postgresql-<n>-pgvector"
            );
            eprintln!("SKIPPED: no pgvector (install postgresql-<n>-pgvector)");
            return None;
        }
    }
    for statement in [
        format!("CREATE ROLE {maint_role} LOGIN PASSWORD '{password}' NOSUPERUSER NOBYPASSRLS"),
        format!("CREATE ROLE {app_role} LOGIN PASSWORD '{password}' NOSUPERUSER NOBYPASSRLS"),
        format!(
            "CREATE DATABASE {name} OWNER {maint_role} ENCODING 'UTF8' LC_COLLATE 'C' \
             LC_CTYPE 'C' TEMPLATE template0"
        ),
    ] {
        first.batch_execute(&statement).await.unwrap();
    }
    let (base, query) = server.split_once('?').unwrap_or((&server, ""));
    let base = base.rsplit_once('/').map_or(base, |(b, _)| b);
    let admin_url = if query.is_empty() {
        format!("{base}/{name}")
    } else {
        format!("{base}/{name}?{query}")
    };
    let admin = connect(&admin_url).await;
    if pgvector {
        admin
            .batch_execute("CREATE EXTENSION vector")
            .await
            .unwrap();
    }
    Some(Db {
        admin,
        maint_url: url_for(&server, &maint_role, &password, &name),
        app_url: url_for(&server, &app_role, &password, &name),
        admin_url,
        maint_role,
        app_role,
        password,
        pgvector,
        bytes: std::env::temp_dir().join(format!("agent-rust-storage-{name}")),
        name,
    })
}

impl Db {
    fn options(&self) -> PostgresOptions {
        PostgresOptions::new(Arc::new(FsByteStore::new(&self.bytes)))
    }

    async fn open_with(&self, options: PostgresOptions) -> PostgresStorage {
        PostgresStorage::open(&self.app_url, &self.maint_url, options)
            .await
            .unwrap()
    }

    async fn open(&self) -> PostgresStorage {
        self.open_with(self.options()).await
    }

    /// A raw connection as the application's role, looking at the storage's schema.
    async fn app(&self) -> Client {
        let client = connect(&self.app_url).await;
        client
            .batch_execute(&format!("SET search_path = {DEFAULT_SCHEMA}"))
            .await
            .unwrap();
        client
    }

    async fn admin_do(&self, sql: &str) {
        self.admin
            .batch_execute(&format!(
                "SET search_path = {DEFAULT_SCHEMA}, public; {sql}"
            ))
            .await
            .unwrap_or_else(|e| panic!("{sql}: {e:?}"));
    }

    async fn count(&self, sql: &str) -> i64 {
        self.admin_do("SELECT 1").await;
        self.admin.query_one(sql, &[]).await.unwrap().get(0)
    }
}

// ---- the contract

fn contract() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../agent-protocol/storage")
}

/// Run a script of Node with the Postgres harness, on this database, as its last argument.
fn run_node(db: &Db, script: PathBuf, args: &[&str], passed: &str) {
    let out = Command::new("node")
        .args([
            "--experimental-strip-types",
            "--disable-warning=ExperimentalWarning",
        ])
        .arg(script)
        .args(args)
        .arg(env!("CARGO_BIN_EXE_storage_postgres_harness"))
        .env("AGENT_STORAGE_PG_URL", &db.app_url)
        .env("AGENT_STORAGE_PG_MAINTENANCE_URL", &db.maint_url)
        .env("AGENT_STORAGE_PG_BYTES_DIR", &db.bytes)
        .env_remove("AGENT_STORAGE_PG_VECTORS")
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

fn scenarios(db: &Db) {
    run_node(
        db,
        contract().join("src/cli.ts"),
        &["--require-all", "--"],
        "scenarios passed",
    );
}

#[tokio::test]
async fn every_scenario_of_the_contract_passes_with_pgvector() {
    let Some(db) = database(true).await else {
        return;
    };
    scenarios(&db);
    let tables = db
        .count("SELECT count(*) FROM pg_tables WHERE starts_with(tablename::text, 'vec_')")
        .await;
    assert!(tables > 0, "no scenario reached a vector table");
}

#[tokio::test]
async fn every_scenario_of_the_contract_passes_without_pgvector() {
    let Some(db) = database(false).await else {
        return;
    };
    scenarios(&db);
    let extensions = db
        .count("SELECT count(*) FROM pg_extension WHERE extname = 'vector'")
        .await;
    assert_eq!(extensions, 0);
}

#[tokio::test]
async fn every_merge_case_saved_through_the_store_is_answered_as_the_fixtures_say() {
    let Some(db) = database(false).await else {
        return;
    };
    let script =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/helpers/storage_merge_cases.ts");
    run_node(&db, script, &[], "merge cases passed");
}

// ---- isolation

fn owner(name: &str) -> Owner {
    Owner::new(name).unwrap()
}

fn id(text: &str) -> Id {
    Id::new(text).unwrap()
}

fn ns(text: &str) -> Ns {
    Ns::new(text).unwrap()
}

fn key(text: &str) -> RecordKey {
    RecordKey::new(id(text))
}

fn at(ms: i64) -> Millis {
    Millis::new(ms).unwrap()
}

fn page(n: u32) -> PageRequest {
    PageRequest::first(Limit::new(n).unwrap())
}

fn chat(chat_id: &str, title: &str) -> ChatPut {
    ChatPut {
        key: key(chat_id),
        title: title.into(),
        created_at: at(1),
        content_at: at(1),
        usage: Value::Null,
        source: None,
    }
}

fn floats(numbers: &[f32]) -> Vec<u8> {
    numbers.iter().flat_map(|n| n.to_le_bytes()).collect()
}

fn vector(hash: &str, numbers: &[f32]) -> VectorItem {
    VectorItem {
        text_hash: hash.into(),
        dim: numbers.len() as u32,
        vec: floats(numbers),
    }
}

/// One row (at least) of the owner in every table, under the SAME names for every owner.
async fn fill(store: &PostgresStorage, who: &Owner) {
    let c = id("c1");
    let blob = store
        .put_blob(who, b"the same bytes".to_vec())
        .await
        .unwrap();
    store.put_chat(who, chat("c1", who.as_str())).await.unwrap();
    store
        .put_message(
            who,
            MessagePut {
                chat_id: c.clone(),
                key: key("m1"),
                ord: 1.0,
                json: json!({"id": "m1", "role": "user"}),
                content_at: at(2),
                blob_refs: BTreeSet::from([blob.sha256.clone()]),
            },
        )
        .await
        .unwrap();
    store
        .append_session(who, &id("s1"), vec![json!(who.as_str())])
        .await
        .unwrap();
    store
        .save_run(
            who,
            RunSave {
                run: key("r1"),
                session_id: Some(id("s1")),
                status: "running".into(),
                resumable: true,
                snapshot: json!({"of": who.as_str()}),
            },
        )
        .await
        .unwrap();
    store
        .append_journal(who, &id("r1"), &id("e1"), json!(1))
        .await
        .unwrap();
    store
        .put_file(
            who,
            FilePut {
                ns: ns("w"),
                path: key("a.txt"),
                mime: None,
                encoding: FileEncoding::Utf8,
                content: FileContent::Blob(blob.sha256.clone()),
            },
        )
        .await
        .unwrap();
    for kind in [RecordKind::Skills, RecordKind::Lessons, RecordKind::Memory] {
        store
            .put_record(who, kind, key("x"), json!(who.as_str()))
            .await
            .unwrap();
    }
    store
        .put_setting(who, &ns("n"), key("k"), json!(who.as_str()))
        .await
        .unwrap();
    store
        .put_search_doc(
            who,
            SearchDocPut {
                key: id("file:a.txt"),
                kind: DocKind::File,
                stamp: "1".into(),
                chunks: vec![Chunk {
                    text: who.as_str().into(),
                    terms: who.as_str().into(),
                    text_hash: "h".into(),
                }],
            },
        )
        .await
        .unwrap();
    store.set_vector_model(who, "model").await.unwrap();
    store
        .put_vectors(who, "model", vec![vector("h", &[1.0, 2.0])])
        .await
        .unwrap();
}

/// The columns an INSERT names: all but the generated ones.
async fn columns(db: &Db, table: &str) -> Vec<String> {
    db.admin
        .query(
            "SELECT attname::text FROM pg_attribute WHERE attrelid = to_regclass($1) \
             AND attnum > 0 AND NOT attisdropped AND attgenerated = '' ORDER BY attnum",
            &[&format!("{DEFAULT_SCHEMA}.{table}")],
        )
        .await
        .unwrap()
        .iter()
        .map(|row| row.get(0))
        .collect()
}

async fn tables(db: &Db) -> Vec<String> {
    db.admin
        .query(
            "SELECT c.relname::text FROM pg_class c JOIN pg_namespace n ON n.oid = \
             c.relnamespace WHERE n.nspname = $1 AND c.relkind IN ('r', 'p') ORDER BY 1",
            &[&DEFAULT_SCHEMA],
        )
        .await
        .unwrap()
        .iter()
        .map(|row| row.get(0))
        .collect()
}

/// The statement must be refused for want of a right: by row level security or a privilege.
/// Anything else - done, or a key that collides - tells the role something.
async fn refused(client: &Client, sql: &str) -> Result<(), String> {
    client.batch_execute("SAVEPOINT s").await.unwrap();
    let result = client.execute(sql, &[]).await;
    client
        .batch_execute("ROLLBACK TO SAVEPOINT s")
        .await
        .unwrap();
    match result {
        Ok(rows) => Err(format!("done ({rows} rows): {sql}")),
        Err(e) if e.code() == Some(&SqlState::INSUFFICIENT_PRIVILEGE) => Ok(()),
        Err(e) => Err(format!("{:?}: {sql}", e.code())),
    }
}

/// As alice, on one table: her rows are there; bob's cannot be read, changed, removed or
/// guessed; with no owner there is nothing at all. `Err` says what was possible.
async fn isolated(app: &Client, table: &str, columns: &[String]) -> Result<(), String> {
    let all = columns.join(", ");
    let others: Vec<&str> = columns
        .iter()
        .filter(|c| *c != "owner_id")
        .map(String::as_str)
        .collect();
    let others = others.join(", ");
    let others = if others.is_empty() {
        String::new()
    } else {
        format!(", {others}")
    };
    assert!(columns.iter().any(|c| c == "owner_id"), "{table}");
    app.batch_execute("BEGIN").await.unwrap();
    app.execute(
        "SELECT set_config('agent_storage.owner', 'alice', true)",
        &[],
    )
    .await
    .unwrap();
    let result = async {
        let row = app
            .query_one(
                &format!(
                    "SELECT count(*) FILTER (WHERE owner_id = 'alice'), \
                     count(*) FILTER (WHERE owner_id <> 'alice') FROM {table}"
                ),
                &[],
            )
            .await
            .map_err(|e| format!("read: {:?}", e.code()))?;
        let (mine, foreign): (i64, i64) = (row.get(0), row.get(1));
        if mine == 0 {
            return Err(format!("{table}: the owner's own rows are not visible"));
        }
        if foreign != 0 {
            return Err(format!("{table}: {foreign} foreign rows are visible"));
        }
        for sql in [
            format!("UPDATE {table} SET owner_id = owner_id WHERE owner_id <> 'alice'"),
            format!("DELETE FROM {table} WHERE owner_id <> 'alice'"),
        ] {
            app.batch_execute("SAVEPOINT s").await.unwrap();
            let done = app.execute(&sql, &[]).await;
            app.batch_execute("ROLLBACK TO SAVEPOINT s").await.unwrap();
            match done {
                Ok(0) => {}
                other => return Err(format!("{sql}: {other:?}")),
            }
        }
        // Writing into another owner: by moving a row of one's own, by copying it under the
        // other's name - onto a key bob has, so a collision would tell that it is there -, and
        // under a name nobody has.
        for sql in [
            format!("UPDATE {table} SET owner_id = 'bob'"),
            format!(
                "INSERT INTO {table} ({all}) SELECT {} FROM {table} LIMIT 1",
                columns
                    .iter()
                    .map(|c| if c == "owner_id" { "'bob'" } else { c.as_str() })
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
            format!(
                "INSERT INTO {table} (owner_id{others}) SELECT 'carol'{others} FROM {table} LIMIT 1"
            ),
        ] {
            refused(app, &sql).await?;
        }
        Ok(())
    }
    .await;
    app.batch_execute("ROLLBACK").await.unwrap();
    result?;
    for setting in [None, Some("")] {
        app.batch_execute("BEGIN").await.unwrap();
        if let Some(setting) = setting {
            app.execute(
                "SELECT set_config('agent_storage.owner', $1, true)",
                &[&setting],
            )
            .await
            .unwrap();
        }
        let seen: i64 = app
            .query_one(&format!("SELECT count(*) FROM {table}"), &[])
            .await
            .unwrap()
            .get(0);
        app.batch_execute("ROLLBACK").await.unwrap();
        if seen != 0 {
            return Err(format!(
                "{table}: {seen} rows with no owner set ({setting:?})"
            ));
        }
    }
    Ok(())
}

/// Every table of the schema, the vector tables included.
#[tokio::test]
async fn guard_row_level_security_keeps_every_table_to_its_owner() {
    // With pgvector where the server has it, so that a vector table is among them.
    let db = match database(true).await {
        Some(db) => db,
        None => match database(false).await {
            Some(db) => db,
            None => return,
        },
    };
    let store = db.open().await;
    fill(&store, &owner("alice")).await;
    fill(&store, &owner("bob")).await;
    let app = db.app().await;
    let tables = tables(&db).await;
    let vector_tables = tables.iter().filter(|t| t.starts_with("vec_")).count();
    assert_eq!(vector_tables, usize::from(db.pgvector));
    // A table this test does not know is a table nothing here checks.
    let known: BTreeSet<&str> = OWNER_TABLES
        .into_iter()
        .chain(["meta", "import_state"])
        .collect();
    let there: BTreeSet<&str> = tables
        .iter()
        .map(String::as_str)
        .filter(|t| !t.starts_with("vec_"))
        .collect();
    assert_eq!(there, known);

    let flags = db
        .admin
        .query(
            "SELECT c.relname::text, c.relrowsecurity AND c.relforcerowsecurity FROM pg_class c \
             JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 \
             AND c.relkind IN ('r', 'p')",
            &[&DEFAULT_SCHEMA],
        )
        .await
        .unwrap();
    for row in &flags {
        assert!(row.get::<_, bool>(1), "{}", row.get::<_, String>(0));
    }

    let mine = "owner_id = NULLIF(current_setting('agent_storage.owner', true), '')";
    for table in tables
        .iter()
        .filter(|t| !["meta", "import_state"].contains(&t.as_str()))
    {
        let columns = columns(&db, table).await;
        isolated(&app, table, &columns)
            .await
            .unwrap_or_else(|why| panic!("{why}"));
        // The check is no check unless it fails when the guard is gone: the policy removed
        // (nothing is visible, not even one's own), widened, or security turned off.
        for (broken, mended) in [
            (
                format!("DROP POLICY owner_isolation ON {table}"),
                format!(
                    "CREATE POLICY owner_isolation ON {table} USING ({mine}) WITH CHECK ({mine})"
                ),
            ),
            (
                format!("ALTER POLICY owner_isolation ON {table} USING (true)"),
                format!("ALTER POLICY owner_isolation ON {table} USING ({mine})"),
            ),
            (
                format!("ALTER POLICY owner_isolation ON {table} WITH CHECK (true)"),
                format!("ALTER POLICY owner_isolation ON {table} WITH CHECK ({mine})"),
            ),
            (
                format!("ALTER TABLE {table} DISABLE ROW LEVEL SECURITY"),
                format!("ALTER TABLE {table} ENABLE ROW LEVEL SECURITY"),
            ),
        ] {
            db.admin_do(&broken).await;
            let caught = isolated(&app, table, &columns).await;
            db.admin_do(&mended).await;
            assert!(caught.is_err(), "not noticed: {broken}");
        }
        isolated(&app, table, &columns)
            .await
            .unwrap_or_else(|why| panic!("after mending: {why}"));
    }

    // What the role may not do at all.
    app.batch_execute("BEGIN").await.unwrap();
    app.execute(
        "SELECT set_config('agent_storage.owner', 'alice', true)",
        &[],
    )
    .await
    .unwrap();
    for sql in [
        "INSERT INTO meta (key, value) VALUES ('k', 'v')".to_string(),
        "UPDATE meta SET value = '99'".to_string(),
        "DELETE FROM meta".to_string(),
        "SELECT * FROM import_state".to_string(),
        "INSERT INTO import_state (store, done) VALUES ('s', true)".to_string(),
        "TRUNCATE chats".to_string(),
        "ALTER TABLE chats DISABLE ROW LEVEL SECURITY".to_string(),
        "DROP POLICY owner_isolation ON chats".to_string(),
        "CREATE POLICY mine ON chats USING (true)".to_string(),
        "CREATE TABLE other (x int)".to_string(),
        format!("SET ROLE {}", db.maint_role),
    ] {
        refused(&app, &sql)
            .await
            .unwrap_or_else(|why| panic!("{why}"));
    }
    app.batch_execute("ROLLBACK").await.unwrap();
    app.batch_execute("SET row_security = off").await.unwrap();
    assert!(app.query("SELECT * FROM chats", &[]).await.is_err());

    // The other side: the maintenance role reads every owner's rows.
    let maint = connect(&db.maint_url).await;
    let owners: i64 = maint
        .query_one(
            &format!("SELECT count(DISTINCT owner_id) FROM {DEFAULT_SCHEMA}.chats"),
            &[],
        )
        .await
        .unwrap()
        .get(0);
    assert_eq!(owners, 2);
}

#[tokio::test]
async fn guard_no_connection_of_the_pool_carries_an_owner_over() {
    let Some(db) = database(false).await else {
        return;
    };
    let mut options = db.options();
    options.max_connections = 3;
    let store = db.open_with(options).await;
    let alice = owner("alice");
    fill(&store, &alice).await;
    store.get_chat(&alice, &id("c1")).await.unwrap();
    let idle = store.idle_owner_settings().await.unwrap();
    assert!(!idle.is_empty());
    assert!(idle.iter().all(String::is_empty), "{idle:?}");
    // And through the ports: bob, on the same connections, has none of it.
    let bob = owner("bob");
    assert!(store.get_chat(&bob, &id("c1")).await.unwrap().is_none());
    assert!(
        store
            .list_chats(&bob, page(10))
            .await
            .unwrap()
            .items
            .is_empty()
    );
}

#[tokio::test]
async fn guard_a_role_that_row_level_security_does_not_hold_is_refused() {
    let Some(db) = database(false).await else {
        return;
    };
    db.open().await;
    let connect_as = async |url: &str| {
        PostgresStorage::connect(url, db.options())
            .await
            .map(drop)
            .map_err(|e| e.message)
    };
    let refused = async |url: &str, why: &str| {
        let message = connect_as(url).await.expect_err(why);
        assert!(message.contains(why), "{message}");
        assert!(!message.contains(&db.password), "{message}");
    };
    connect_as(&db.app_url).await.unwrap();
    refused(&db.admin_url, "superuser or has BYPASSRLS").await;
    refused(&db.maint_url, "owns the schema").await;
    let role = |suffix: &str| format!("{}_{suffix}", db.app_role);
    let password = &db.password;
    let make = async |name: &str, attributes: &str| {
        db.admin_do(&format!(
            "CREATE ROLE {name} LOGIN PASSWORD '{password}' {attributes}; \
             GRANT USAGE ON SCHEMA {DEFAULT_SCHEMA} TO {name}; \
             GRANT SELECT ON meta TO {name};"
        ))
        .await;
        url_for(&db.admin_url, name, password, &db.name)
    };
    let bypass = make(&role("bypass"), "BYPASSRLS").await;
    refused(&bypass, "superuser or has BYPASSRLS").await;
    let member = make(&role("member"), "").await;
    db.admin_do(&format!("GRANT {} TO {}", db.maint_role, role("member")))
        .await;
    refused(&member, "owns the schema").await;
    // A role that a policy of the schema names, without owning anything.
    let grouped = make(&role("grouped"), "").await;
    db.admin_do(&format!(
        "CREATE ROLE {group}; GRANT {group} TO {grouped}; \
         CREATE POLICY extra ON chats TO {group} USING (true);",
        group = role("group"),
        grouped = role("grouped"),
    ))
    .await;
    refused(&grouped, "maintenance role, or a member").await;
    db.admin_do("DROP POLICY extra ON chats").await;
    connect_as(&grouped).await.unwrap();
    for (broken, mended) in [
        (
            "ALTER TABLE kv DISABLE ROW LEVEL SECURITY",
            "ALTER TABLE kv ENABLE ROW LEVEL SECURITY",
        ),
        (
            "ALTER TABLE meta NO FORCE ROW LEVEL SECURITY",
            "ALTER TABLE meta FORCE ROW LEVEL SECURITY",
        ),
    ] {
        db.admin_do(broken).await;
        refused(&db.app_url, "not enabled and forced").await;
        db.admin_do(mended).await;
    }
    // A policy more, or one changed: the schema is not the one that was made.
    let elsewhere = format!("ALTER POLICY owner_isolation ON kv TO {}", role("group"));
    for (broken, mended, table) in [
        (
            "CREATE POLICY open ON chats USING (true)",
            "DROP POLICY open ON chats",
            "chats",
        ),
        (
            elsewhere.as_str(),
            "ALTER POLICY owner_isolation ON kv TO public",
            "kv",
        ),
        (
            "CREATE POLICY more ON meta FOR UPDATE USING (true)",
            "DROP POLICY more ON meta",
            "meta",
        ),
    ] {
        db.admin_do(broken).await;
        refused(&db.app_url, &format!("the policies of {table}")).await;
        db.admin_do(mended).await;
    }
    connect_as(&db.app_url).await.unwrap();
}

#[tokio::test]
async fn guard_no_error_or_debug_output_holds_a_connection_string() {
    let Some(db) = database(false).await else {
        return;
    };
    let wrong = db.app_url.replace(&db.password, "not-the-password");
    let store = db.open().await;
    let said = [
        format!("{store:?}"),
        format!("{:?}", db.options()),
        format!(
            "{:?}",
            PostgresMaintenance::connect(&db.maint_url, "a_schema")
                .await
                .unwrap()
        ),
        match PostgresStorage::connect(&wrong, db.options()).await {
            // With trust authentication any password is let in: nothing failed to say anything.
            Ok(_) => String::new(),
            Err(e) => format!("{e:?}"),
        },
        format!(
            "{:?}",
            PostgresStorage::connect("postgres://u:not-the-password@", db.options())
                .await
                .unwrap_err()
        ),
    ]
    .concat();
    assert!(!said.contains(&db.password), "{said}");
    assert!(!said.contains("not-the-password"), "{said}");
    assert!(!said.contains("127.0.0.1"), "{said}");
}

// ---- two processes, one database

/// A transaction of the superuser's that holds others back, with what `sql` locks or creates.
async fn held(db: &Db, sql: &str) -> Client {
    let holder = connect(&db.admin_url).await;
    holder
        .batch_execute(&format!("BEGIN; {sql}"))
        .await
        .unwrap();
    holder
}

const WAITING: &str = "FROM pg_stat_activity \
                       WHERE datname = current_database() AND wait_event_type = 'Lock'";

/// Until `waiting` connections of this database wait for a lock.
async fn wait_for_waiting(db: &Db, waiting: i64) {
    let sql = format!("SELECT count(*) {WAITING}");
    let mut seen = 0;
    for _ in 0..1500 {
        seen = db.admin.query_one(&sql, &[]).await.unwrap().get(0);
        if seen >= waiting {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert!(seen >= waiting, "only {seen} of {waiting} came to wait");
}

async fn release(holder: &Client) {
    holder.batch_execute("ROLLBACK").await.unwrap();
}

/// Let go once `waiting` connections wait: what was started runs at the same time for sure,
/// however fast or slow the machine is.
async fn let_go(db: &Db, holder: Client, waiting: i64) {
    wait_for_waiting(db, waiting).await;
    release(&holder).await;
}

#[tokio::test]
async fn guard_two_stores_writing_one_owner_lose_nothing_and_leave_no_gap() {
    let Some(db) = database(false).await else {
        return;
    };
    // Four processes: one of them lets one write of an owner at a time into the database.
    let mut stores = Vec::new();
    for _ in 0..4 {
        stores.push(Arc::new(db.open().await));
    }
    let a = stores[0].clone();
    let pick = |i: usize| stores[i % stores.len()].clone();
    let who = owner("alice");

    // `changeSeq`: every number once, none skipped.
    let writes = (0..40).map(|i| {
        let (store, who) = (pick(i), who.clone());
        tokio::spawn(async move {
            store
                .put_setting(&who, &ns("n"), key(&format!("k{i}")), json!(i))
                .await
                .unwrap()
                .change_seq
        })
    });
    let mut seqs = Vec::new();
    for write in writes {
        seqs.push(write.await.unwrap());
    }
    seqs.sort_unstable();
    assert_eq!(seqs, (1..=40).collect::<Vec<u64>>());

    // A journal's numbers, a session's items and a chat's messages are all read before they
    // are written. Each round is held back until every process's write waits, so that they have
    // all read, or queued for their turn to.
    let message = |mid: &str| SaveChatMessage {
        message: ChatMessage::new(json!({"id": mid, "role": "user", "content": mid})).unwrap(),
        blob_refs: BTreeSet::new(),
    };
    let save = |messages: Vec<SaveChatMessage>, base: Option<MergeBase>| SaveChat {
        id: id("chat"),
        title: "t".into(),
        created_at: at(1),
        content_at: at(2),
        usage: Value::Null,
        source: None,
        messages,
        base,
        voice_message: None,
    };
    let first = a
        .save_chat(&who, save(vec![message("m0")], None))
        .await
        .unwrap();
    let base = MergeBase {
        content_at: at(2),
        change_seq: first.chat.change_seq,
        known: BTreeSet::from([0]),
    };
    let tables = format!(
        "LOCK TABLE {DEFAULT_SCHEMA}.owner_state, {DEFAULT_SCHEMA}.chats, \
         {DEFAULT_SCHEMA}.messages, {DEFAULT_SCHEMA}.session_messages, \
         {DEFAULT_SCHEMA}.run_journal IN EXCLUSIVE MODE"
    );

    let holder = held(&db, &tables).await;
    let appends: Vec<_> = (0..4)
        .map(|i| {
            let (store, who) = (pick(i), who.clone());
            tokio::spawn(async move {
                store
                    .append_journal(&who, &id("run"), &id(&format!("e{i}")), json!(i))
                    .await
                    .unwrap()
                    .n
            })
        })
        .collect();
    let_go(&db, holder, 4).await;
    let mut given = Vec::new();
    for append in appends {
        given.push(append.await.unwrap());
    }
    given.sort_unstable();
    assert_eq!(given, [1, 2, 3, 4]);

    let holder = held(&db, &tables).await;
    let lasts: Vec<_> = (0..4)
        .map(|i| {
            let (store, who) = (pick(i), who.clone());
            tokio::spawn(async move {
                store
                    .append_session(&who, &id("session"), vec![json!(i), json!(i)])
                    .await
                    .unwrap()
            })
        })
        .collect();
    let_go(&db, holder, 4).await;
    let mut ends = Vec::new();
    for last in lasts {
        ends.push(last.await.unwrap());
    }
    ends.sort_unstable();
    assert_eq!(ends, [2, 4, 6, 8]);

    let holder = held(&db, &tables).await;
    let saves: Vec<_> = (0..4)
        .map(|i| {
            let (store, who) = (pick(i), who.clone());
            let chat = save(
                vec![message("m0"), message(&format!("new{i}"))],
                Some(base.clone()),
            );
            tokio::spawn(async move { store.save_chat(&who, chat).await.unwrap() })
        })
        .collect();
    let_go(&db, holder, 4).await;
    for save in saves {
        save.await.unwrap();
    }
    let kept = a
        .list_messages(
            &who,
            MessageQuery {
                chat_id: id("chat"),
                from_ord: None,
                to_ord: None,
            },
            page(100),
        )
        .await
        .unwrap()
        .items;
    assert_eq!(kept.len(), 5, "{kept:?}");
    let ords: BTreeSet<u64> = kept.iter().map(|m| m.ord.to_bits()).collect();
    assert_eq!(ords.len(), 5, "two messages share a place");
}

#[tokio::test]
async fn guard_a_serialization_failure_or_a_deadlock_runs_the_transaction_again() {
    let Some(db) = database(false).await else {
        return;
    };
    let store = db.open().await;
    let who = owner("alice");
    let app = &db.app_role;
    db.admin_do(&format!(
        "CREATE SEQUENCE at_insert; CREATE SEQUENCE at_commit; CREATE SEQUENCE always;
         CREATE SEQUENCE once; CREATE SEQUENCE late;
         GRANT USAGE ON SEQUENCE at_insert, at_commit, always, once, late TO {app};
         CREATE FUNCTION flaky() RETURNS trigger LANGUAGE plpgsql AS $$
         BEGIN
           IF nextval(TG_ARGV[0]::regclass) <= TG_ARGV[1]::int THEN
             RAISE EXCEPTION 'flaky' USING ERRCODE = TG_ARGV[2];
           END IF;
           RETURN NEW;
         END $$;
         CREATE TRIGGER a BEFORE INSERT ON kv FOR EACH ROW WHEN (NEW.ns = 'insert')
           EXECUTE FUNCTION flaky('{DEFAULT_SCHEMA}.at_insert', '3', '40001');
         CREATE CONSTRAINT TRIGGER b AFTER INSERT ON kv DEFERRABLE INITIALLY DEFERRED
           FOR EACH ROW WHEN (NEW.ns = 'commit')
           EXECUTE FUNCTION flaky('{DEFAULT_SCHEMA}.at_commit', '2', '40P01');
         CREATE TRIGGER c BEFORE INSERT ON kv FOR EACH ROW WHEN (NEW.ns = 'always')
           EXECUTE FUNCTION flaky('{DEFAULT_SCHEMA}.always', '1000', '40001');
         CREATE TRIGGER d BEFORE INSERT ON kv FOR EACH ROW WHEN (NEW.ns = 'once')
           EXECUTE FUNCTION flaky('{DEFAULT_SCHEMA}.once', '1000', '23000');
         CREATE CONSTRAINT TRIGGER e AFTER INSERT ON kv DEFERRABLE INITIALLY DEFERRED
           FOR EACH ROW WHEN (NEW.ns = 'late')
           EXECUTE FUNCTION flaky('{DEFAULT_SCHEMA}.late', '1000', '23000');"
    ))
    .await;
    let mut notices = store.notices();
    for (space, tries) in [("insert", 4), ("commit", 3)] {
        let stamp = store
            .put_setting(&who, &ns(space), key("k"), json!(space))
            .await
            .unwrap();
        // A transaction that did not commit took no number.
        assert_eq!(stamp.change_seq, if space == "insert" { 1 } else { 2 });
        let ran = db
            .count(&format!("SELECT last_value FROM at_{space}"))
            .await;
        assert_eq!(ran, tries);
        let notice = notices.try_recv().unwrap();
        assert_eq!(notice.namespace.as_deref(), Some(space));
        assert!(notices.try_recv().is_err(), "a notice of a try that failed");
    }
    for (space, fewest, most) in [("always", 2, 20), ("once", 1, 1), ("late", 1, 1)] {
        let error = store
            .put_setting(&who, &ns(space), key("k"), json!(1))
            .await
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::Internal);
        assert!(!error.message.contains("flaky"), "{}", error.message);
        let ran = db.count(&format!("SELECT last_value FROM {space}")).await;
        assert!((fewest..=most).contains(&ran), "{space}: {ran}");
        assert!(
            store
                .get_setting(&who, &ns(space), &id("k"))
                .await
                .unwrap()
                .is_none()
        );
        assert!(notices.try_recv().is_err());
    }
}

#[tokio::test]
async fn guard_servers_starting_at_once_migrate_once() {
    let Some(db) = database(true).await else {
        return;
    };
    // The schema, half made by someone else who then gives up: every server comes to wait for
    // it at the same time, and none has seen another's work.
    let holder = held(
        &db,
        &format!(
            "CREATE SCHEMA {DEFAULT_SCHEMA} AUTHORIZATION {}",
            db.maint_role
        ),
    )
    .await;
    let db = Arc::new(db);
    let opened: Vec<_> = (0..6)
        .map(|_| {
            let db = db.clone();
            tokio::spawn(async move {
                PostgresStorage::open(&db.app_url, &db.maint_url, db.options())
                    .await
                    .map(drop)
                    .map_err(|e| e.message)
            })
        })
        .collect();
    let_go(&db, holder, 6).await;
    for open in opened {
        open.await.unwrap().unwrap();
    }
    assert_eq!(
        db.count(&format!("SELECT count(*) FROM {DEFAULT_SCHEMA}.meta"))
            .await,
        2
    );
    // And again over what is there.
    db.open().await;
}

#[tokio::test]
async fn guard_a_newer_schema_is_refused_and_left_as_it_is() {
    let Some(db) = database(false).await else {
        return;
    };
    let store = db.open().await;
    let who = owner("alice");
    store.put_chat(&who, chat("c1", "t")).await.unwrap();
    db.admin_do("UPDATE meta SET value = '99' WHERE key = 'schema_version'")
        .await;
    let too_new = |result: StorageResult<()>| {
        assert_eq!(result.unwrap_err().code, ErrorCode::SchemaTooNew);
    };
    too_new(store.get_chat(&who, &id("c1")).await.map(drop));
    too_new(store.put_chat(&who, chat("c2", "t")).await.map(drop));
    too_new(store.put_blob(&who, b"x".to_vec()).await.map(drop));
    too_new(store.collect_blobs(&who).await.map(drop));
    too_new(store.scrub_tombstones(page(10)).await.map(drop));
    too_new(
        PostgresStorage::connect(&db.app_url, db.options())
            .await
            .map(drop),
    );
    too_new(
        PostgresStorage::open(&db.app_url, &db.maint_url, db.options())
            .await
            .map(drop),
    );
    let version: i64 = db
        .count("SELECT value::bigint FROM meta WHERE key = 'schema_version'")
        .await;
    assert_eq!(version, 99);
    assert_eq!(db.count("SELECT count(*) FROM chats").await, 1);
}

// ---- the arguments a backend refuses itself

#[tokio::test]
async fn guard_the_backend_refuses_what_the_contract_refuses() {
    let Some(db) = database(false).await else {
        return;
    };
    let store = db.open().await;
    let who = owner("alice");
    let w = &who;
    let session = id("s");
    store.set_vector_model(w, "m").await.unwrap();
    store
        .put_vectors(w, "m", vec![vector("h", &[1.0])])
        .await
        .unwrap();
    let before = db
        .count("SELECT change_seq FROM agent_storage.owner_state WHERE owner_id = 'alice'")
        .await;

    fn refused<T: std::fmt::Debug>(got: StorageResult<T>, what: &str) {
        let code = got.as_ref().err().map(|e| e.code);
        assert_eq!(code, Some(ErrorCode::InvalidArgument), "{what}: {got:?}");
    }
    refused(
        store.append_session(w, &session, Vec::new()).await,
        "no items",
    );
    refused(
        store.read_session(w, &session, Some(0), page(5)).await,
        "fromSeq 0",
    );
    refused(
        store.read_journal(w, &session, Some(0), page(5)).await,
        "fromN 0",
    );
    let empty = || vec![String::new()];
    let many = || vec!["h".to_string(); 501];
    let one = |hash: &str| vec![vector(hash, &[1.0])];
    let no_size = VectorItem {
        text_hash: "h".into(),
        dim: 0,
        vec: Vec::new(),
    };
    refused(store.set_vector_model(w, "").await, "a model of no name");
    refused(store.put_vectors(w, "", one("h")).await, "put: model");
    refused(store.put_vectors(w, "m", Vec::new()).await, "no vectors");
    refused(store.put_vectors(w, "m", one("")).await, "no hash");
    refused(store.put_vectors(w, "m", vec![no_size]).await, "dim 0");
    refused(store.keep_vectors(w, empty()).await, "keep: an empty hash");
    refused(
        store.get_vectors(w, "", vec!["h".into()]).await,
        "get: model",
    );
    refused(
        store.get_vectors(w, "m", empty()).await,
        "get: an empty hash",
    );
    refused(store.get_vectors(w, "m", many()).await, "get: 501 hashes");
    refused(
        store.delete_vectors(w, empty()).await,
        "delete: an empty hash",
    );
    refused(store.delete_vectors(w, many()).await, "delete: 501 hashes");
    refused(store.import_state("").await, "importState.get of no name");
    let state = ImportState {
        store: String::new(),
        last_key: None,
        done: false,
    };
    refused(
        store.set_import_state(state).await,
        "importState.set of no name",
    );

    // Refused before anything was done: nothing is changed.
    assert_eq!(
        db.count("SELECT change_seq FROM agent_storage.owner_state WHERE owner_id = 'alice'")
            .await,
        before
    );
    assert_eq!(
        db.count("SELECT count(*) FROM agent_storage.vectors").await,
        1
    );
    assert_eq!(
        db.count("SELECT count(*) FROM agent_storage.import_state")
            .await,
        0
    );
}

// ---- names, vectors, pgvector's absence

#[tokio::test]
async fn names_as_long_as_the_model_allows_are_kept() {
    let Some(db) = database(false).await else {
        return;
    };
    let store = db.open().await;
    // Four bytes a character: far past what an index entry holds.
    let long = "𝔸".repeat(1024);
    let who = Owner::new("é".repeat(256)).unwrap();
    let space = Ns::new("ñ".repeat(256)).unwrap();
    let name = id(&long);
    store.put_chat(&who, chat(&long, "t")).await.unwrap();
    store
        .put_message(
            &who,
            MessagePut {
                chat_id: name.clone(),
                key: key(&long),
                ord: 1.0,
                json: json!({"id": long, "role": "user"}),
                content_at: at(1),
                blob_refs: BTreeSet::new(),
            },
        )
        .await
        .unwrap();
    store
        .append_session(&who, &name, vec![json!(1)])
        .await
        .unwrap();
    store
        .append_journal(&who, &name, &name, json!(1))
        .await
        .unwrap();
    let blob = store.put_blob(&who, b"b".to_vec()).await.unwrap();
    store
        .put_file(
            &who,
            FilePut {
                ns: space.clone(),
                path: key(&long),
                mime: None,
                encoding: FileEncoding::Utf8,
                content: FileContent::Blob(blob.sha256.clone()),
            },
        )
        .await
        .unwrap();
    store
        .put_setting(&who, &space, key(&long), json!(1))
        .await
        .unwrap();
    assert!(store.get_chat(&who, &name).await.unwrap().is_some());
    assert!(
        store
            .get_message(&who, &name, &name)
            .await
            .unwrap()
            .is_some()
    );
    assert!(store.get_file(&who, &space, &name).await.unwrap().is_some());
    assert_eq!(
        store.list_chats(&who, page(5)).await.unwrap().items.len(),
        1
    );
    assert_eq!(
        store
            .list_settings(&who, &space, "𝔸𝔸", page(5))
            .await
            .unwrap()
            .items
            .len(),
        1
    );
    assert!(store.delete_file(&who, &space, &name).await.unwrap());
    assert!(store.delete_chat(&who, &name).await.unwrap());
}

/// U+0000, which Postgres keeps in no `text`, comes back as it was, and sorts where it did.
#[tokio::test]
async fn a_zero_character_inside_a_string_comes_back_as_it_was() {
    let Some(db) = database(false).await else {
        return;
    };
    let store = db.open().await;
    let who = owner("alice");
    let odd = "a\u{0}b\u{1}c\u{1}\u{1}d";
    let header = store.put_chat(&who, chat("c1", odd)).await.unwrap();
    assert_eq!(header.title, odd);
    let json = json!({ (odd): [odd, "\\u0000"] });
    store
        .put_setting(&who, &ns("n"), key("k"), json.clone())
        .await
        .unwrap();
    let read = store
        .get_setting(&who, &ns("n"), &id("k"))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(read.json, json);
    store.set_vector_model(&who, odd).await.unwrap();
    assert_eq!(
        store.vector_model(&who).await.unwrap().as_deref(),
        Some(odd)
    );
    let hashes = ["\u{0}", "\u{0}a", "\u{1}", "\u{2}"];
    let items = hashes.iter().rev().map(|h| vector(h, &[1.0])).collect();
    store.put_vectors(&who, odd, items).await.unwrap();
    let listed: Vec<String> = store
        .list_vectors(&who, page(10))
        .await
        .unwrap()
        .items
        .into_iter()
        .map(|v| v.text_hash)
        .collect();
    assert_eq!(listed, hashes);
    assert_eq!(
        store
            .delete_vectors(&who, vec!["\u{0}".into()])
            .await
            .unwrap(),
        1
    );
}

#[tokio::test]
async fn guard_vectors_pgvector_cannot_hold_and_new_models_past_the_cap_stay_bytes() {
    let Some(db) = database(true).await else {
        return;
    };
    let mut options = db.options();
    options.max_vector_tables = 1;
    let store = db.open_with(options).await;
    let (alice, bob) = (owner("alice"), owner("bob"));
    store.set_vector_model(&alice, "one").await.unwrap();
    store.set_vector_model(&bob, "two").await.unwrap();
    // Numbers a `vector` refuses, and one dimension past what it takes.
    let odd = vec![
        vector("nan", &[f32::NAN, 1.0, -0.0]),
        vector("inf", &[f32::INFINITY, 0.0, 1e-45]),
        vector("plain", &[-0.0, 1e-45, 3.5]),
        vector("wide", &vec![0.5; 16_001]),
    ];
    store.put_vectors(&alice, "one", odd.clone()).await.unwrap();
    store
        .put_vectors(&bob, "two", vec![vector("h", &[1.0, 2.0])])
        .await
        .unwrap();
    let mut listed = store.list_vectors(&alice, page(10)).await.unwrap().items;
    listed.sort_by(|a, b| a.text_hash.cmp(&b.text_hash));
    let mut expected = odd.clone();
    expected.sort_by(|a, b| a.text_hash.cmp(&b.text_hash));
    assert_eq!(listed, expected);
    let bob_has = store.list_vectors(&bob, page(10)).await.unwrap().items;
    assert_eq!(bob_has, vec![vector("h", &[1.0, 2.0])]);
    let spaces = db
        .count("SELECT count(*) FROM pg_tables WHERE starts_with(tablename::text, 'vec_')")
        .await;
    assert_eq!(spaces, 1);
    // Only the plain one is in the table; the rest are bytes.
    assert_eq!(
        db.count("SELECT count(*) FROM vectors WHERE vec IS NULL")
            .await,
        1
    );
    assert_eq!(store.clear_vectors(&alice).await.unwrap(), 4);
    let left = db.count("SELECT count(*) FROM vectors").await;
    assert_eq!(left, 1);

    // Without the maintenance connection no table is made: the vectors are bytes.
    let plain = PostgresStorage::connect(&db.app_url, db.options())
        .await
        .unwrap();
    let carol = owner("carol");
    plain.set_vector_model(&carol, "three").await.unwrap();
    plain
        .put_vectors(&carol, "three", vec![vector("h", &[1.0, 2.0, 3.0, 4.0])])
        .await
        .unwrap();
    assert_eq!(
        plain
            .get_vectors(&carol, "three", vec!["h".into()])
            .await
            .unwrap(),
        vec![vector("h", &[1.0, 2.0, 3.0, 4.0])]
    );
    let error = plain.scrub_tombstones(page(10)).await.unwrap_err();
    assert_eq!(error.code, ErrorCode::Internal);

    // And a store told to keep bytes puts nothing into a table that is there.
    let mut options = db.options();
    options.vectors = VectorStorage::Bytes;
    let bytes = db.open_with(options).await;
    bytes.set_vector_model(&carol, "two").await.unwrap();
    bytes
        .put_vectors(&carol, "two", vec![vector("h", &[1.0, 2.0])])
        .await
        .unwrap();
    assert_eq!(
        db.count("SELECT count(*) FROM vectors WHERE owner_id = 'carol' AND vec IS NULL")
            .await,
        0
    );
}

// ---- the byte stores

fn object_files(root: &std::path::Path) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let mut dirs = vec![root.to_path_buf()];
    while let Some(dir) = dirs.pop() {
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let path = entry.path();
            if path.is_dir() {
                dirs.push(path);
            } else {
                found.push(path);
            }
        }
    }
    found
}

#[tokio::test]
async fn guard_bytes_gone_are_blob_missing_until_stored_again_and_owners_share_nothing() {
    let Some(db) = database(false).await else {
        return;
    };
    let store = db.open().await;
    let (alice, bob) = (owner("alice"), owner("bob"));
    let data = b"the same for both".to_vec();
    let sha = store.put_blob(&alice, data.clone()).await.unwrap().sha256;
    assert!(!store.has_blob(&bob, &sha).await.unwrap());
    assert!(store.get_blob(&bob, &sha, 0, None).await.unwrap().is_none());
    store.put_blob(&bob, data.clone()).await.unwrap();
    // One object each.
    let files = object_files(&db.bytes);
    assert_eq!(files.len(), 2);
    for file in &files {
        std::fs::remove_file(file).unwrap();
    }
    assert!(!store.has_blob(&alice, &sha).await.unwrap());
    let gone = store.get_blob(&alice, &sha, 0, None).await.unwrap_err();
    assert_eq!(gone.code, ErrorCode::BlobMissing);
    let commit = store.commit_blob(&alice, &sha).await.unwrap_err();
    assert_eq!(commit.code, ErrorCode::BlobMissing);
    store.put_blob(&alice, data.clone()).await.unwrap();
    let back = store
        .get_blob(&alice, &sha, 0, None)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(back.data, data);
    // Cut short, and begun again.
    let file = object_files(&db.bytes).pop().unwrap();
    std::fs::write(&file, b"cut").unwrap();
    assert!(!store.has_blob(&alice, &sha).await.unwrap());
    let begun = store
        .begin_blob(&alice, &sha, data.len() as u64)
        .await
        .unwrap();
    assert_eq!((begun.state, begun.parts), (BlobState::New, 0));
    store
        .put_blob_part(&alice, &sha, 0, data.clone())
        .await
        .unwrap();
    store.commit_blob(&alice, &sha).await.unwrap();
    assert!(store.has_blob(&alice, &sha).await.unwrap());
    assert_eq!(object_files(&db.bytes).len(), 1);
}

#[tokio::test]
async fn guard_the_collector_removes_an_object_no_row_names_only_past_the_grace() {
    let Some(db) = database(false).await else {
        return;
    };
    let clock = Clock::manual(at(1_000_000));
    let mut options = db.options();
    options.clock = clock.clone();
    let bytes = options.bytes.clone();
    let store = db.open_with(options).await;
    let who = owner("alice");
    let kept = store.put_blob(&who, b"held".to_vec()).await.unwrap().sha256;
    store
        .put_file(
            &who,
            FilePut {
                ns: ns("n"),
                path: key("p"),
                mime: None,
                encoding: FileEncoding::Utf8,
                content: FileContent::Blob(kept.clone()),
            },
        )
        .await
        .unwrap();
    // What a write that never committed leaves: an object of the owner that no row names.
    let orphan = orphan(&db, "ab", &format!("{}-left", clock.now().get()));
    bytes.write(&orphan, b"left").await.unwrap();
    clock.advance(BLOB_GRACE_MS as u64);
    assert!(store.collect_blobs(&who).await.unwrap().is_empty());
    assert_eq!(object_files(&db.bytes).len(), 2, "within the grace");
    clock.advance(1);
    assert!(store.collect_blobs(&who).await.unwrap().is_empty());
    assert_eq!(object_files(&db.bytes).len(), 1, "past the grace");
    // The held one, however old, stays.
    assert!(store.has_blob(&who, &kept).await.unwrap());
}

// ---- S3

struct Keys;

#[async_trait::async_trait]
impl AwsCredentialProvider for Keys {
    async fn provide(&self) -> dudko_agent::Result<ProvidedCredentials> {
        Ok(ProvidedCredentials {
            credentials: dudko_agent::AwsCredentials {
                // Built at run time: nothing here is shaped like a key.
                access_key_id: ["test", "access", "id"].join("-"),
                secret_access_key: ["test", "secret", "value"].join("-"),
                session_token: None,
            },
            expires_at: None,
        })
    }
}

type Objects = Arc<Mutex<BTreeMap<String, Vec<u8>>>>;

fn percent_decoded(text: &str) -> String {
    let mut out = Vec::new();
    let mut bytes = text.bytes();
    while let Some(b) = bytes.next() {
        if b == b'%' {
            let hex = [bytes.next().unwrap_or(0), bytes.next().unwrap_or(0)];
            let hex = std::str::from_utf8(&hex).unwrap_or("00");
            out.push(u8::from_str_radix(hex, 16).unwrap_or(0));
        } else {
            out.push(b);
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Whether the request's signature is the one of exactly what arrived: its method, path,
/// query, body and the signed headers.
fn signed(seen: &Seen) -> bool {
    let (Some(said), Some(date), Some(hash), Some(host)) = (
        seen.header("authorization"),
        seen.header("x-amz-date"),
        seen.header("x-amz-content-sha256"),
        seen.header("host"),
    ) else {
        return false;
    };
    let of_body: String = Sha256::digest(&seen.raw)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    let (path, query) = seen.path.split_once('?').unwrap_or((&seen.path, ""));
    let query = query
        .split('&')
        .filter_map(|p| p.split_once('='))
        .map(|(k, v)| format!("{}={}", percent_decoded(k), percent_decoded(v)))
        .collect::<Vec<_>>()
        .join("&");
    let headers = [
        ("host".to_string(), host.to_string()),
        ("x-amz-content-sha256".to_string(), hash.to_string()),
    ];
    let credentials = AwsCredentials {
        access_key_id: ["test", "access", "id"].join("-"),
        secret_access_key: ["test", "secret", "value"].join("-"),
        session_token: None,
    };
    let expected = sign_v4(
        &seen.method,
        path,
        &query,
        &headers,
        &seen.raw,
        "eu-test-1",
        "s3",
        &credentials,
        date,
    );
    hash == of_body
        && expected
            .iter()
            .any(|(k, v)| k == "authorization" && v == said)
}

/// Enough of S3 for the store: objects by path, ranges, and a listing two keys a page.
fn s3(objects: Objects) -> impl Fn(usize, &Seen) -> Reply + Send + Sync + 'static {
    move |_, seen| {
        if !signed(seen) {
            return Reply::json(403, Value::Null);
        }
        let mut objects = objects.lock().unwrap();
        let (path, query) = seen.path.split_once('?').unwrap_or((&seen.path, ""));
        let mut reply = Reply::json(200, Value::Null);
        reply.body = String::new();
        if query.contains("list-type=2") {
            let value = |name: &str| {
                query
                    .split('&')
                    .find_map(|p| p.strip_prefix(&format!("{name}=")))
                    .map(percent_decoded)
                    .unwrap_or_default()
            };
            let (prefix, after) = (value("prefix"), value("start-after"));
            let base = format!("{path}/");
            let keys: Vec<(&str, usize)> = objects
                .iter()
                .filter_map(|(p, data)| Some((p.strip_prefix(&base)?, data.len())))
                .filter(|(k, _)| k.starts_with(&prefix) && *k > after.as_str())
                .collect();
            let mut xml = String::from("<ListBucketResult>");
            for (key, size) in keys.iter().take(2) {
                xml.push_str(&format!(
                    "<Contents><Key>{key}</Key><Size>{size}</Size></Contents>"
                ));
            }
            xml.push_str(&format!(
                "<IsTruncated>{}</IsTruncated></ListBucketResult>",
                keys.len() > 2
            ));
            reply.body = xml;
            return reply;
        }
        match seen.method.as_str() {
            "PUT" => {
                objects.insert(path.into(), seen.raw.clone());
            }
            "DELETE" => {
                reply.status = if objects.remove(path).is_some() {
                    204
                } else {
                    404
                };
            }
            // The length of the answer is all a HEAD is read for.
            "HEAD" => match objects.get(path) {
                None => reply.status = 404,
                Some(data) => reply.body = "x".repeat(data.len()),
            },
            "GET" => match objects.get(path) {
                None => reply.status = 404,
                Some(data) => {
                    let range = seen
                        .header("range")
                        .and_then(|r| r.strip_prefix("bytes="))
                        .and_then(|r| r.split_once('-'))
                        .and_then(|(a, b)| Some((a.parse().ok()?, b.parse::<usize>().ok()?)));
                    let data = match range {
                        Some((a, _)) if a >= data.len() => {
                            reply.status = 416;
                            &[][..]
                        }
                        Some((a, b)) => {
                            reply.status = 206;
                            &data[a..data.len().min(b + 1)]
                        }
                        None => &data[..],
                    };
                    reply.body = String::from_utf8_lossy(data).into_owned();
                }
            },
            _ => reply.status = 405,
        }
        reply
    }
}

fn s3_store(endpoint: &str) -> S3ByteStore {
    let mut options = S3Options::new(endpoint, "eu-test-1", "bucket", Arc::new(Keys));
    options.prefix = "agent/".into();
    S3ByteStore::new(options).unwrap()
}

#[tokio::test]
async fn the_s3_store_writes_reads_lists_and_removes_objects_under_their_owner() {
    let objects: Objects = Arc::default();
    let server = serve_with(s3(objects.clone())).await;
    let store = s3_store(&server.url);
    let object = |sha256: &str, name: &str| ObjectName {
        store: "s1".into(),
        owner: "aa".into(),
        sha256: sha256.into(),
        name: name.into(),
    };
    for (sha256, name) in [("b1", "1-a"), ("b1", "1-b"), ("b1", "1-c"), ("b2", "1-d")] {
        store.write(&object(sha256, name), b"hello").await.unwrap();
    }
    assert!(
        objects
            .lock()
            .unwrap()
            .contains_key("/bucket/agent/s1/aa/b1/1-a")
    );
    let one = object("b1", "1-a");
    assert_eq!(store.read(&one, 1, 3).await.unwrap().unwrap(), b"ell");
    assert_eq!(store.read(&one, 9, 1).await.unwrap().unwrap(), b"");
    // Three keys over two pages.
    let sizes = store.sizes("s1", "aa", "b1").await.unwrap();
    assert_eq!(sizes.len(), 3);
    assert_eq!(sizes.get("1-c"), Some(&5));
    assert_eq!(store.list("s1", "aa").await.unwrap().len(), 4);
    assert!(store.list("s1", "bb").await.unwrap().is_empty());
    assert!(store.list("s2", "aa").await.unwrap().is_empty());
    store.remove(&one).await.unwrap();
    store.remove(&one).await.unwrap();
    assert!(store.read(&one, 0, 1).await.unwrap().is_none());
    let outside = object("b1", "../x");
    assert!(store.write(&outside, b"x").await.is_err());
}

#[tokio::test]
async fn the_ports_keep_blobs_in_an_s3_store() {
    let Some(db) = database(false).await else {
        return;
    };
    let objects: Objects = Arc::default();
    let server = serve_with(s3(objects.clone())).await;
    let mut options = db.options();
    options.bytes = Arc::new(s3_store(&server.url));
    let store = db.open_with(options).await;
    let who = owner("alice");
    let data = b"one part and another".to_vec();
    let sha = BlobHash::of(&data);
    store
        .begin_blob(&who, &sha, data.len() as u64)
        .await
        .unwrap();
    store
        .put_blob_part(&who, &sha, 0, data[..8].to_vec())
        .await
        .unwrap();
    store
        .put_blob_part(&who, &sha, 1, data[8..].to_vec())
        .await
        .unwrap();
    store.commit_blob(&who, &sha).await.unwrap();
    let part = store
        .get_blob(&who, &sha, 4, Some(10))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(part.data, data[4..14]);
    assert_eq!(objects.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn guard_the_s3_store_signs_only_for_https_or_loopback_and_follows_nothing() {
    for endpoint in [
        "http://example.com",
        "ftp://127.0.0.1",
        "https://user:pw@example.com",
        "https://example.com?x=1",
        "https://example.com#x",
        "not a url",
    ] {
        let options = S3Options::new(endpoint, "r", "b", Arc::new(Keys));
        assert!(S3ByteStore::new(options).is_err(), "{endpoint}");
    }
    for (bucket, prefix) in [
        ("a/b", ""),
        ("", ""),
        ("b", "/x/"),
        ("b", "x"),
        ("b", "../"),
    ] {
        let mut options = S3Options::new("https://example.com", "r", bucket, Arc::new(Keys));
        options.prefix = prefix.into();
        assert!(S3ByteStore::new(options).is_err(), "{bucket} {prefix}");
    }
    let elsewhere = serve_with(|_, _| Reply::json(200, Value::Null)).await;
    let target = format!("{}/x", elsewhere.url);
    let redirect =
        serve_with(move |_, _| Reply::json(307, Value::Null).header("location", &target)).await;
    let store = s3_store(&redirect.url);
    let object = ObjectName {
        store: "s1".into(),
        owner: "aa".into(),
        sha256: "bb".into(),
        name: "1-a".into(),
    };
    let error = store.write(&object, b"x").await.unwrap_err();
    assert_eq!(error.to_string(), "byte store: s3: PUT answered 307");
    assert!(store.read(&object, 0, 1).await.is_err());
    assert!(store.remove(&object).await.is_err());
    assert!(elsewhere.requests().is_empty());
}

/// A service that says it sends more than it does: nothing of a cut answer is taken.
#[tokio::test]
async fn guard_a_cut_off_answer_of_s3_is_an_error_and_never_less_data() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let server = tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                return;
            };
            let mut request = [0u8; 4096];
            let n = socket.read(&mut request).await.unwrap_or(0);
            let body = if String::from_utf8_lossy(&request[..n]).contains("list-type=2") {
                "<ListBucketResult><Contents><Key>agent/s1/aa/bb/1-a</Key><Size>5</Size></Contents>"
            } else {
                "hel"
            };
            let head = "HTTP/1.1 200 X\r\ncontent-length: 5000\r\nconnection: close\r\n\r\n";
            let _ = socket.write_all(format!("{head}{body}").as_bytes()).await;
            let _ = socket.shutdown().await;
        }
    });
    let store = s3_store(&url);
    let object = ObjectName {
        store: "s1".into(),
        owner: "aa".into(),
        sha256: "bb".into(),
        name: "1-a".into(),
    };
    let cut = "byte store: s3: an answer was cut off";
    let read = store.read(&object, 0, 5).await.unwrap_err();
    assert_eq!(read.to_string(), cut);
    let sizes = store.sizes("s1", "aa", "bb").await.unwrap_err();
    assert_eq!(sizes.to_string(), cut);
    let list = store.list("s1", "aa").await.unwrap_err();
    assert_eq!(list.to_string(), cut);
    server.abort();
}

// ---- what another process does between two steps

/// The name of an object no test made through the store: beside its owner's one object.
fn orphan(db: &Db, sha256: &str, name: &str) -> ObjectName {
    let named = object_files(&db.bytes).pop().unwrap();
    let owner_dir = named.parent().unwrap().parent().unwrap();
    let part = |path: &std::path::Path| path.file_name().unwrap().to_string_lossy().into_owned();
    ObjectName {
        store: part(owner_dir.parent().unwrap()),
        owner: part(owner_dir),
        sha256: sha256.into(),
        name: name.into(),
    }
}

type Step = Pin<Box<dyn Future<Output = ()> + Send>>;

/// A byte store that does something else in the middle of one call, and can fail one removal.
struct Hooked {
    inner: FsByteStore,
    hook: Mutex<Option<(&'static str, Step)>>,
    fail_a_removal: AtomicBool,
}

impl std::fmt::Debug for Hooked {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Hooked")
    }
}

impl Hooked {
    fn new(db: &Db) -> Arc<Self> {
        Arc::new(Self {
            inner: FsByteStore::new(&db.bytes),
            hook: Mutex::default(),
            fail_a_removal: AtomicBool::new(false),
        })
    }

    fn on(&self, at: &'static str, step: impl Future<Output = ()> + Send + 'static) {
        *self.hook.lock().unwrap() = Some((at, Box::pin(step)));
    }

    async fn reached(&self, at: &str) {
        let step = self.hook.lock().unwrap().take_if(|(when, _)| *when == at);
        if let Some((_, step)) = step {
            step.await;
        }
    }

    fn done(&self) -> bool {
        self.hook.lock().unwrap().is_none()
    }
}

#[async_trait::async_trait]
impl ByteStore for Hooked {
    async fn write(&self, object: &ObjectName, data: &[u8]) -> Result<(), ByteStoreError> {
        self.inner.write(object, data).await
    }

    async fn read(
        &self,
        object: &ObjectName,
        offset: u64,
        length: u64,
    ) -> Result<Option<Vec<u8>>, ByteStoreError> {
        self.reached("before read").await;
        self.inner.read(object, offset, length).await
    }

    async fn sizes(
        &self,
        store: &str,
        owner: &str,
        sha256: &str,
    ) -> Result<HashMap<String, u64>, ByteStoreError> {
        self.reached("before sizes").await;
        let sizes = self.inner.sizes(store, owner, sha256).await;
        self.reached("after sizes").await;
        sizes
    }

    async fn remove(&self, object: &ObjectName) -> Result<(), ByteStoreError> {
        if self.fail_a_removal.swap(false, Ordering::SeqCst) {
            return Err(ByteStoreError("byte store: remove: refused".into()));
        }
        self.inner.remove(object).await
    }

    async fn list(&self, store: &str, owner: &str) -> Result<Vec<ObjectName>, ByteStoreError> {
        self.inner.list(store, owner).await
    }
}

#[tokio::test]
async fn guard_a_blob_stored_again_after_the_look_is_not_begun_again() {
    let Some(db) = database(false).await else {
        return;
    };
    let hooked = Hooked::new(&db);
    let mut options = db.options();
    options.bytes = hooked.clone();
    let store = db.open_with(options).await;
    let other = Arc::new(db.open().await);
    let who = owner("alice");
    let data = b"stored twice".to_vec();
    let sha = other.put_blob(&who, data.clone()).await.unwrap().sha256;
    // Stored again - the old object gone, a new one - either side of the look at the objects:
    // before it, over a blob that was whole; after it, over one that was damaged.
    for (when, damaged) in [("before sizes", false), ("after sizes", true)] {
        let gone = object_files(&db.bytes);
        assert_eq!(gone.len(), 1);
        if damaged {
            std::fs::remove_file(&gone[0]).unwrap();
        }
        let (again, who2, data2) = (other.clone(), who.clone(), data.clone());
        hooked.on(when, async move {
            let _ = std::fs::remove_file(&gone[0]);
            again.put_blob(&who2, data2).await.unwrap();
        });
        let begun = store
            .begin_blob(&who, &sha, data.len() as u64)
            .await
            .unwrap();
        assert!(hooked.done(), "{when}");
        assert_eq!(begun.state, BlobState::Complete, "{when}");
        let back = store.get_blob(&who, &sha, 0, None).await.unwrap().unwrap();
        assert_eq!(back.data, data, "{when}");
    }
}

#[tokio::test]
async fn guard_a_part_sent_again_while_it_is_hashed_is_no_mismatch() {
    let Some(db) = database(false).await else {
        return;
    };
    let hooked = Hooked::new(&db);
    let mut options = db.options();
    options.bytes = hooked.clone();
    let store = db.open_with(options).await;
    let other = Arc::new(db.open().await);
    let who = owner("alice");
    let data = b"sent by two at once".to_vec();
    let sha = BlobHash::of(&data);
    let size = data.len() as u64;
    store.begin_blob(&who, &sha, size).await.unwrap();
    store
        .put_blob_part(&who, &sha, 0, data.clone())
        .await
        .unwrap();
    let (again, who2, sha2, data2) = (other.clone(), who.clone(), sha.clone(), data.clone());
    hooked.on("before read", async move {
        again.put_blob_part(&who2, &sha2, 0, data2).await.unwrap();
    });
    assert_eq!(store.commit_blob(&who, &sha).await.unwrap(), size);
    assert!(hooked.done());
    assert!(store.has_blob(&who, &sha).await.unwrap());
}

#[tokio::test]
async fn guard_last_touched_only_moves_forward() {
    let Some(db) = database(false).await else {
        return;
    };
    let early = Clock::manual(at(1_000_000));
    let late = Clock::manual(at(1_100_000));
    let open = async |clock: &Clock| {
        let mut options = db.options();
        options.clock = clock.clone();
        db.open_with(options).await
    };
    let (ahead, behind) = (open(&late).await, open(&early).await);
    let who = owner("alice");
    let (in_parts, at_once) = (b"in parts".to_vec(), b"at once".to_vec());
    for data in [&in_parts, &at_once] {
        let size = data.len() as u64;
        ahead
            .begin_blob(&who, &BlobHash::of(data), size)
            .await
            .unwrap();
    }
    // Completed by a process whose clock is behind: by commit, and by put.
    let sha = BlobHash::of(&in_parts);
    behind
        .put_blob_part(&who, &sha, 0, in_parts.clone())
        .await
        .unwrap();
    behind.commit_blob(&who, &sha).await.unwrap();
    behind.put_blob(&who, at_once).await.unwrap();
    early.advance(BLOB_GRACE_MS as u64 + 50_000);
    assert!(behind.collect_blobs(&who).await.unwrap().is_empty());
}

#[tokio::test]
async fn guard_stores_that_share_a_byte_store_collect_none_of_each_others_objects() {
    let Some(db) = database(false).await else {
        return;
    };
    let clock = Clock::manual(at(1_000_000));
    let open = async |schema: &str| {
        let mut options = db.options();
        options.schema = schema.into();
        options.clock = clock.clone();
        db.open_with(options).await
    };
    let one = open(DEFAULT_SCHEMA).await;
    let two = open("second").await;
    let who = owner("alice");
    let held = async |store: &PostgresStorage, data: &[u8]| {
        let sha = store.put_blob(&who, data.to_vec()).await.unwrap().sha256;
        let file = FilePut {
            ns: ns("n"),
            path: key("p"),
            mime: None,
            encoding: FileEncoding::Utf8,
            content: FileContent::Blob(sha.clone()),
        };
        store.put_file(&who, file).await.unwrap();
        sha
    };
    let first = held(&one, b"of the first").await;
    let second = held(&two, b"of the second").await;
    clock.advance(BLOB_GRACE_MS as u64 + 1);
    one.collect_blobs(&who).await.unwrap();
    two.collect_blobs(&who).await.unwrap();
    assert!(one.has_blob(&who, &first).await.unwrap());
    assert!(two.has_blob(&who, &second).await.unwrap());
    // The id stays with the schema: opened again, it finds its objects.
    let again = open(DEFAULT_SCHEMA).await;
    assert!(again.has_blob(&who, &first).await.unwrap());
}

#[tokio::test]
async fn guard_one_object_that_cannot_be_removed_keeps_none_of_the_others() {
    let Some(db) = database(false).await else {
        return;
    };
    let clock = Clock::manual(at(1_000_000));
    let hooked = Hooked::new(&db);
    let said: Arc<Mutex<Vec<String>>> = Arc::default();
    let log = said.clone();
    let mut options = db.options();
    options.clock = clock.clone();
    options.bytes = hooked.clone();
    options.logger = Some(Arc::new(move |level: &str, message: &str| {
        log.lock().unwrap().push(format!("{level} {message}"));
    }));
    let store = db.open_with(options).await;
    let who = owner("alice");
    store.put_blob(&who, b"one".to_vec()).await.unwrap();
    // Two orphans as old as their names say; the blob beside them is young.
    for name in ["1-a", "1-b"] {
        hooked.write(&orphan(&db, "ab", name), b"x").await.unwrap();
    }
    clock.set(at(BLOB_GRACE_MS + 2));
    hooked.fail_a_removal.store(true, Ordering::SeqCst);
    assert!(store.collect_blobs(&who).await.unwrap().is_empty());
    assert_eq!(object_files(&db.bytes).len(), 2, "one orphan is left");
    let said = said.lock().unwrap().clone();
    assert_eq!(
        said,
        ["warn storage: orphans not all removed: byte store: remove: refused"]
    );
}

// ---- what waits, and who hears of it

/// The advisory lock an owner's writes take (`OWNER_LOCKS` of the store).
fn owner_lock(owner: &str) -> String {
    format!("SELECT pg_advisory_xact_lock(1935763249, hashtext('{owner}'))")
}

async fn soon<T>(work: impl Future<Output = T>, what: &str) -> T {
    tokio::time::timeout(Duration::from_secs(20), work)
        .await
        .unwrap_or_else(|_| panic!("{what}"))
}

#[tokio::test]
async fn guard_a_write_that_waited_is_stamped_when_it_writes() {
    let Some(db) = database(false).await else {
        return;
    };
    let clock = Clock::manual(at(1_000_000));
    let mut options = db.options();
    options.clock = clock.clone();
    let store = Arc::new(db.open_with(options).await);
    let holder = held(&db, &owner_lock("alice")).await;
    let write = tokio::spawn({
        let store = store.clone();
        async move {
            store
                .put_setting(&owner("alice"), &ns("n"), key("k"), json!(1))
                .await
                .unwrap()
        }
    });
    wait_for_waiting(&db, 1).await;
    clock.advance(5_000);
    release(&holder).await;
    assert_eq!(write.await.unwrap().updated_at, at(1_005_000));
}

#[tokio::test]
async fn guard_a_write_waits_for_a_lock_only_so_long() {
    let Some(db) = database(false).await else {
        return;
    };
    let mut options = db.options();
    options.lock_timeout = Duration::from_millis(200);
    let store = db.open_with(options).await;
    let who = owner("alice");
    let holder = held(&db, &owner_lock("alice")).await;
    let namespace = ns("n");
    let write = store.put_setting(&who, &namespace, key("k"), json!(1));
    let failed = soon(write, "it gives up").await.unwrap_err();
    assert_eq!(failed.code, ErrorCode::Internal);
    release(&holder).await;
    store
        .put_setting(&who, &ns("n"), key("k"), json!(1))
        .await
        .unwrap();
}

#[tokio::test]
async fn guard_one_owners_writes_take_one_connection_while_they_wait() {
    let Some(db) = database(false).await else {
        return;
    };
    let mut options = db.options();
    options.max_connections = 2;
    let store = Arc::new(db.open_with(options).await);
    let holder = held(&db, &owner_lock("alice")).await;
    let hers: Vec<_> = (0..4)
        .map(|i| {
            let store = store.clone();
            tokio::spawn(async move {
                let k = key(&format!("k{i}"));
                store
                    .put_setting(&owner("alice"), &ns("n"), k, json!(i))
                    .await
                    .unwrap()
            })
        })
        .collect();
    wait_for_waiting(&db, 1).await;
    let (bob, namespace) = (owner("bob"), ns("n"));
    let write = store.put_setting(&bob, &namespace, key("k"), json!(1));
    soon(write, "another owner is not kept waiting")
        .await
        .unwrap();
    let waiting = db.count(&format!("SELECT count(*) {WAITING}")).await;
    assert_eq!(waiting, 1, "one of hers in the database, the rest here");
    release(&holder).await;
    for write in hers {
        write.await.unwrap();
    }
}

#[tokio::test]
async fn guard_a_write_given_up_while_it_waits_leaves_nothing_and_no_connection() {
    let Some(db) = database(false).await else {
        return;
    };
    let mut options = db.options();
    options.max_connections = 1;
    let store = Arc::new(db.open_with(options).await);
    let holder = held(&db, &owner_lock("alice")).await;
    let write = tokio::spawn({
        let store = store.clone();
        async move {
            store
                .put_setting(&owner("alice"), &ns("n"), key("given-up"), json!(1))
                .await
        }
    });
    wait_for_waiting(&db, 1).await;
    let pid: i32 = db
        .admin
        .query_one(&format!("SELECT pid {WAITING}"), &[])
        .await
        .unwrap()
        .get(0);
    write.abort();
    assert!(write.await.unwrap_err().is_cancelled());
    // The pool has its one connection to give again, while the old one still waits.
    let (bob, alice) = (owner("bob"), owner("alice"));
    let namespace = ns("n");
    let read = id("k");
    soon(
        store.get_setting(&bob, &namespace, &read),
        "the connection that waits is not used again",
    )
    .await
    .unwrap();
    release(&holder).await;
    let alive = format!("SELECT count(*) FROM pg_stat_activity WHERE pid = {pid}");
    for _ in 0..1500 {
        if db.count(&alive).await == 0 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert_eq!(db.count(&alive).await, 0);
    let written = store
        .get_setting(&alice, &namespace, &id("given-up"))
        .await
        .unwrap();
    assert!(written.is_none());
    store
        .put_setting(&alice, &namespace, key("k"), json!(1))
        .await
        .unwrap();
}

#[tokio::test]
async fn guard_the_notices_of_one_owner_are_of_their_writes_only() {
    let Some(db) = database(false).await else {
        return;
    };
    let store = db.open().await;
    let (alice, bob) = (owner("alice"), owner("bob"));
    let mut hers = store.notices_for(&alice);
    let mut all = store.notices();
    for (who, space) in [(&bob, "of-bob"), (&alice, "of-alice")] {
        store
            .put_setting(who, &ns(space), key("k"), json!(1))
            .await
            .unwrap();
    }
    assert_eq!(
        hers.try_recv().unwrap().namespace.as_deref(),
        Some("of-alice")
    );
    assert!(hers.try_recv().is_err());
    for space in ["of-bob", "of-alice"] {
        assert_eq!(all.try_recv().unwrap().namespace.as_deref(), Some(space));
    }
}

/// The driver's own time limit is the socket's: a server that takes the connection and then
/// says nothing would hold it for ever.
#[tokio::test]
async fn guard_a_server_that_never_answers_is_given_up_on() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let silent = tokio::spawn(async move {
        let mut held = Vec::new();
        while let Ok((socket, _)) = listener.accept().await {
            held.push(socket);
        }
    });
    let url = format!("postgres://u:p@127.0.0.1:{port}/db?connect_timeout=1");
    let bytes = Arc::new(FsByteStore::new(std::env::temp_dir().join("never-made")));
    let connect = PostgresStorage::connect(&url, PostgresOptions::new(bytes));
    let failed = soon(connect, "it gives up").await.unwrap_err();
    assert_eq!(failed.code, ErrorCode::Internal);
    silent.abort();
}

// ---- vector tables, made while the store runs

const VECTOR_TABLES: &str =
    "SELECT count(*) FROM pg_tables WHERE starts_with(tablename::text, 'vec_')";

#[tokio::test]
async fn guard_a_model_without_a_table_is_not_asked_for_one_again_at_once() {
    let Some(db) = database(true).await else {
        return;
    };
    let mut options = db.options();
    options.max_vector_tables = 0;
    let store = db.open_with(options).await;
    let who = owner("alice");
    store.set_vector_model(&who, "m").await.unwrap();
    store
        .put_vectors(&who, "m", vec![vector("a", &[1.0, 2.0])])
        .await
        .unwrap();
    // The lock every new table waits for (`SCHEMA_LOCKS`), held: a second ask would wait.
    let holder = held(
        &db,
        &format!("SELECT pg_advisory_xact_lock(1935763250, hashtext('{DEFAULT_SCHEMA}'))"),
    )
    .await;
    let put = store.put_vectors(&who, "m", vec![vector("b", &[3.0, 4.0])]);
    soon(put, "no table is asked for again").await.unwrap();
    release(&holder).await;
    let kept = store.list_vectors(&who, page(10)).await.unwrap().items;
    assert_eq!(kept.len(), 2);
}

#[tokio::test]
async fn guard_vectors_are_bytes_while_the_maintenance_connection_is_down() {
    let Some(db) = database(true).await else {
        return;
    };
    let store = db.open().await;
    let who = owner("alice");
    store.set_vector_model(&who, "m").await.unwrap();
    let maint = &db.maint_role;
    db.admin_do(&format!(
        "ALTER ROLE {maint} NOLOGIN; \
         SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = '{maint}'"
    ))
    .await;
    store
        .put_vectors(&who, "m", vec![vector("a", &[1.0, 2.0])])
        .await
        .unwrap();
    assert_eq!(db.count(VECTOR_TABLES).await, 0);
    // And the failure is not remembered as "no table": the next call makes it.
    db.admin_do(&format!("ALTER ROLE {maint} LOGIN")).await;
    store
        .put_vectors(&who, "m", vec![vector("b", &[3.0, 4.0])])
        .await
        .unwrap();
    assert_eq!(db.count(VECTOR_TABLES).await, 1);
    let kept = store.list_vectors(&who, page(10)).await.unwrap().items;
    assert_eq!(kept.len(), 2);
}

#[tokio::test]
async fn guard_a_table_made_later_is_reached_by_every_role_that_was_migrated_for() {
    let Some(db) = database(true).await else {
        return;
    };
    let first = db.open().await;
    let second = format!("{}_two", db.app_role);
    db.admin_do(&format!(
        "CREATE ROLE {second} LOGIN PASSWORD '{}' NOSUPERUSER NOBYPASSRLS",
        db.password
    ))
    .await;
    PostgresMaintenance::connect(&db.maint_url, DEFAULT_SCHEMA)
        .await
        .unwrap()
        .migrate(&second)
        .await
        .unwrap();
    let who = owner("alice");
    first.set_vector_model(&who, "m").await.unwrap();
    first
        .put_vectors(&who, "m", vec![vector("a", &[1.0, 2.0])])
        .await
        .unwrap();
    assert_eq!(db.count(VECTOR_TABLES).await, 1);
    let url = url_for(&db.admin_url, &second, &db.password, &db.name);
    let other = PostgresStorage::connect(&url, db.options()).await.unwrap();
    other
        .put_vectors(&who, "m", vec![vector("b", &[3.0, 4.0])])
        .await
        .unwrap();
    let kept = other.list_vectors(&who, page(10)).await.unwrap().items;
    assert_eq!(kept.len(), 2);
}

#[tokio::test]
async fn guard_a_role_that_may_not_name_pgvectors_types_keeps_vectors_as_bytes() {
    let Some(db) = database(false).await else {
        return;
    };
    let available = db
        .count("SELECT count(*) FROM pg_available_extensions WHERE name = 'vector'")
        .await;
    if available == 0 {
        assert!(std::env::var("CI").is_err(), "no pgvector on the server");
        eprintln!("SKIPPED: no pgvector (install postgresql-<n>-pgvector)");
        return;
    }
    // Installed in a schema the application's role has no right to.
    db.admin
        .batch_execute(&format!(
            "CREATE SCHEMA ext; CREATE EXTENSION vector SCHEMA ext; \
             GRANT USAGE ON SCHEMA ext TO {}",
            db.maint_role
        ))
        .await
        .unwrap();
    let store = db.open().await;
    let who = owner("alice");
    store.set_vector_model(&who, "m").await.unwrap();
    store
        .put_vectors(&who, "m", vec![vector("a", &[1.0, 2.0])])
        .await
        .unwrap();
    assert_eq!(db.count(VECTOR_TABLES).await, 0);
    let kept = store.list_vectors(&who, page(10)).await.unwrap().items;
    assert_eq!(kept, vec![vector("a", &[1.0, 2.0])]);
}

// ---- the arguments a backend refuses itself

#[path = "helpers/storage_limits.rs"]
mod limits;

#[tokio::test]
async fn a_value_as_deep_as_allowed_is_kept_in_postgres() {
    let Some(db) = database(false).await else {
        return;
    };
    limits::keeps_a_value_as_deep_as_allowed(&db.open().await).await;
}

#[tokio::test]
async fn guard_the_postgres_backend_refuses_what_the_contract_refuses() {
    let Some(db) = database(false).await else {
        return;
    };
    limits::refuses_what_the_contract_refuses(&db.open().await).await;
}

// ---- what a list, a patch and a blob check read

/// Names that share, fill and pass the characters an index of a list holds (256), with
/// characters of every width and those at the edges of the order.
fn listed_names() -> Vec<String> {
    let n = "n".repeat(256);
    let mut names: Vec<String> = [
        "a",
        "a%",
        "a_",
        "a\\",
        "A",
        "Z",
        "b",
        "a\u{d7ff}",
        "a\u{e000}",
        "a\u{ffff}",
        "a\u{10000}",
        "a\u{10ffff}",
        "a\u{10ffff}b",
        "\u{10ffff}",
    ]
    .map(String::from)
    .to_vec();
    names.extend(["", "a", "aa", "b", "\u{10ffff}"].map(|end| format!("{n}{end}")));
    names.push("n".repeat(255));
    names.push(format!("{}o", "n".repeat(255)));
    names.push("é".repeat(256));
    names.push("é".repeat(257));
    names.push("😀".repeat(256));
    names.push(format!("{}a", "😀".repeat(256)));
    names.push(format!("{}b", "p".repeat(1023)));
    names.push(format!("{}a", "p".repeat(1023)));
    names
}

/// The prefixes to list by: none, short ones, and those about as long as an index holds.
fn listed_prefixes() -> Vec<String> {
    let mut prefixes: Vec<String> = [
        "",
        "a",
        "a\u{d7ff}",
        "a\u{10ffff}",
        "\u{10ffff}",
        "é",
        "😀",
        "zz",
    ]
    .map(String::from)
    .to_vec();
    prefixes.extend([255, 256, 257, 258].map(|k| "n".repeat(k)));
    prefixes.push("é".repeat(256));
    prefixes.push("p".repeat(1000));
    prefixes
}

/// The names of every list of a page of `limit` after `cursor`, and the next cursor.
async fn page_of(
    store: &PostgresStorage,
    who: &Owner,
    list: &str,
    prefix: &str,
    limit: u32,
    cursor: Option<String>,
) -> (Vec<String>, Option<String>) {
    fn of<T>(page: Page<T>, name: impl Fn(T) -> String) -> (Vec<String>, Option<String>) {
        (page.items.into_iter().map(name).collect(), page.next)
    }
    let request = PageRequest {
        limit: Limit::new(limit).unwrap(),
        cursor,
    };
    let chunk = |c: SearchChunk| format!("{}\u{1f}{}", c.doc, c.n);
    match list {
        "files" => of(
            store
                .list_files(who, &ns("n"), prefix, request)
                .await
                .unwrap(),
            |f| f.path,
        ),
        "settings" => of(
            store
                .list_settings(who, &ns("n"), prefix, request)
                .await
                .unwrap(),
            |s| s.key,
        ),
        "skills" => of(
            store
                .list_records(who, RecordKind::Skills, request)
                .await
                .unwrap(),
            |r| r.id,
        ),
        "docs" => of(store.list_search_docs(who, request).await.unwrap(), |d| {
            d.key
        }),
        "chunks" => of(
            store.list_search_chunks(who, None, request).await.unwrap(),
            chunk,
        ),
        "chunks of one" => of(
            store
                .list_search_chunks(who, Some(&id(&"p".repeat(1023))), request)
                .await
                .unwrap(),
            chunk,
        ),
        "vectors" => of(store.list_vectors(who, request).await.unwrap(), |v| {
            v.text_hash
        }),
        _ => panic!("{list}"),
    }
}

const LISTS: [&str; 7] = [
    "files",
    "settings",
    "skills",
    "docs",
    "chunks",
    "chunks of one",
    "vectors",
];

/// Every name of a list, a page after another.
async fn walked(
    store: &PostgresStorage,
    who: &Owner,
    list: &str,
    prefix: &str,
    limit: u32,
    mut cursor: Option<String>,
) -> Vec<String> {
    let mut all = Vec::new();
    loop {
        let (names, next) = page_of(store, who, list, prefix, limit, cursor).await;
        assert!(names.len() <= limit as usize);
        all.extend(names);
        assert!(all.len() < 1000, "{list}: the cursors go round");
        match next {
            Some(next) => cursor = Some(next),
            None => return all,
        }
    }
}

/// A row in every list for each of [`listed_names`], and more chunks under one of them.
async fn fill_lists(store: &PostgresStorage, who: &Owner) {
    let many = "p".repeat(1023);
    store.set_vector_model(who, "m").await.unwrap();
    for name in listed_names().iter().chain([&many]) {
        let file = FilePut {
            ns: ns("n"),
            path: key(name),
            mime: None,
            encoding: FileEncoding::Utf8,
            content: FileContent::Inline(b"x".to_vec()),
        };
        store.put_file(who, file).await.unwrap();
        store
            .put_setting(who, &ns("n"), key(name), json!(1))
            .await
            .unwrap();
        store
            .put_record(who, RecordKind::Skills, key(name), json!(1))
            .await
            .unwrap();
        let chunk = Chunk {
            text: "t".into(),
            terms: "t".into(),
            text_hash: "h".into(),
        };
        let doc = SearchDocPut {
            key: id(name),
            kind: DocKind::File,
            stamp: "1".into(),
            chunks: vec![chunk; if *name == many { 9 } else { 2 }],
        };
        store.put_search_doc(who, doc).await.unwrap();
        store
            .put_vectors(who, "m", vec![vector(name, &[1.0])])
            .await
            .unwrap();
    }
    // Hashes are any text: what Postgres cannot hold is written escaped, in the same order.
    let hashes = ["h", "h\u{0}", "h\u{1}", "h\u{1}\u{1}", "h "];
    store
        .put_vectors(who, "m", hashes.map(|h| vector(h, &[1.0])).to_vec())
        .await
        .unwrap();
}

/// What each list of `fill_lists` holds, in the order of the contract: by code point, which is
/// the order of Rust's strings.
fn expected(list: &str, prefix: &str) -> Vec<String> {
    let many = "p".repeat(1023);
    let mut names = listed_names();
    names.push(many.clone());
    if list == "vectors" {
        names.extend(["h", "h\u{0}", "h\u{1}", "h\u{1}\u{1}", "h "].map(String::from));
    }
    names.retain(|n| n.starts_with(prefix));
    names.sort();
    names.dedup();
    let chunks = |name: &String| {
        let count = if *name == many { 9 } else { 2 };
        (0..count)
            .map(|n| format!("{name}\u{1f}{n}"))
            .collect::<Vec<_>>()
    };
    match list {
        "chunks" => names.iter().flat_map(chunks).collect(),
        "chunks of one" => chunks(&many),
        _ => names,
    }
}

#[tokio::test]
async fn the_lists_by_name_are_in_code_point_order_however_long_the_names() {
    let Some(db) = database(false).await else {
        return;
    };
    let store = db.open().await;
    let who = owner("alice");
    fill_lists(&store, &who).await;
    // Another owner's rows under the same names are not in them.
    fill_lists(&store, &owner("bob")).await;
    for list in LISTS {
        for limit in [1, 3, 500] {
            let all = walked(&store, &who, list, "", limit, None).await;
            assert_eq!(all, expected(list, ""), "{list} by {limit}");
        }
    }
    for list in ["files", "settings"] {
        for prefix in listed_prefixes() {
            for limit in [1, 500] {
                let all = walked(&store, &who, list, &prefix, limit, None).await;
                assert_eq!(all, expected(list, &prefix), "{list} {prefix:?} by {limit}");
            }
        }
    }
}

#[tokio::test]
async fn guard_a_schema_without_the_list_indexes_is_migrated_with_its_data_and_cursors() {
    let Some(db) = database(false).await else {
        return;
    };
    let who = owner("alice");
    let store = db.open().await;
    fill_lists(&store, &who).await;
    // Cursors handed out before the migration, and what came after them.
    let mut before = Vec::new();
    for list in LISTS {
        let (_, cursor) = page_of(&store, &who, list, "", 5, None).await;
        let rest = walked(&store, &who, list, "", 4, cursor.clone()).await;
        before.push((list, cursor, rest));
    }
    drop(store);
    // The schema as the releases before made it.
    for (table, name) in [
        ("files", "path"),
        ("kv", "key"),
        ("skills", "id"),
        ("lessons", "id"),
        ("memory_facts", "id"),
        ("search_docs", "key"),
        ("search_chunks", "doc"),
        ("vectors", "text_hash"),
    ] {
        db.admin_do(&format!("ALTER TABLE {table} DROP COLUMN {name}_p CASCADE"))
            .await;
    }
    let added = "SELECT count(*) FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid \
                 WHERE c.relnamespace = 'agent_storage'::regnamespace AND c.relkind = 'r' \
                 AND a.attgenerated = 's' AND right(a.attname, 2) = '_p'";
    let meta = "SELECT count(*) FROM meta WHERE key <> 'schema_version' OR value = '1'";
    assert_eq!(db.count(added).await, 0);
    // A store that may not migrate says so, and not that a column is missing.
    let refused = PostgresStorage::connect(&db.app_url, db.options())
        .await
        .unwrap_err();
    assert!(refused.message.contains("older release"), "{refused}");
    // A migration that cannot end changes nothing: its last index has a name in the way.
    db.admin_do("CREATE TABLE vectors_listed (x int)").await;
    let failed = PostgresStorage::open(&db.app_url, &db.maint_url, db.options()).await;
    assert!(failed.is_err());
    assert_eq!(db.count(added).await, 0);
    db.admin_do("DROP TABLE vectors_listed").await;

    let store = db.open().await;
    assert_eq!(db.count(added).await, 8);
    assert_eq!(db.count(meta).await, 2, "the model's version is as it was");
    for (list, cursor, rest) in before {
        assert_eq!(
            walked(&store, &who, list, "", 4, cursor).await,
            rest,
            "{list}"
        );
        let all = walked(&store, &who, list, "", 500, None).await;
        assert_eq!(all, expected(list, ""), "{list}");
    }
    // A second migration finds it done.
    drop(store);
    db.open().await;
}

/// Rows of `table` read so far, by any way: through its indexes and by walking it. Asked once
/// the application's connections are gone: what one read is counted before it stops showing.
async fn read_of(db: &Db, table: &str) -> i64 {
    let open = "SELECT count(*) FROM pg_stat_activity WHERE usename = $1";
    for _ in 0..600 {
        let row = db.admin.query_one(open, &[&db.app_role]).await.unwrap();
        if row.get::<_, i64>(0) == 0 {
            let sql = "SELECT (coalesce((SELECT sum(idx_tup_read) FROM pg_stat_user_indexes \
                       WHERE schemaname = 'agent_storage' AND relname = $1), 0) + coalesce((\
                       SELECT seq_tup_read FROM pg_stat_user_tables WHERE schemaname = \
                       'agent_storage' AND relname = $1), 0))::bigint";
            return db.admin.query_one(sql, &[&table]).await.unwrap().get(0);
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("the store's connections stay open");
}

#[tokio::test]
async fn guard_a_page_by_name_reads_no_more_than_its_rows_under_row_level_security() {
    let Some(db) = database(false).await else {
        return;
    };
    drop(db.open().await);
    // Alice among twenty other owners.
    let owners = "(SELECT 'alice' AS o, 6000 AS n UNION ALL \
                   SELECT 'owner' || g, 1000 FROM generate_series(1, 20) g) AS w, \
                  LATERAL generate_series(1, w.n) AS i";
    let name = "'dir' || (i % 10) || '/file-' || lpad(i::text, 6, '0')";
    db.admin_do(&format!(
        "INSERT INTO files (owner_id, ns, path, size, encoding, change_seq, updated_at) \
         SELECT o, 'n', {name}, 0, 'utf8', i, 0 FROM {owners}; \
         INSERT INTO search_chunks (owner_id, doc, n, text, terms, text_hash) \
         SELECT o, {name}, 0, 't', 't', 'h' FROM {owners}; \
         ANALYZE"
    ))
    .await;
    let who = owner("alice");
    for (table, list) in [("files", "files"), ("search_chunks", "chunks")] {
        let store = db.open().await;
        // The cursor of a page far in.
        let mut cursor = None;
        for _ in 0..9 {
            cursor = page_of(&store, &who, list, "", 500, cursor).await.1;
        }
        drop(store);
        for cursor in [None, cursor] {
            let before = read_of(&db, table).await;
            let store = db.open().await;
            let (names, _) = page_of(&store, &who, list, "", 100, cursor).await;
            assert_eq!(names.len(), 100);
            drop(store);
            let read = read_of(&db, table).await - before;
            assert!((100..250).contains(&read), "{list}: {read} rows for 100");
        }
    }
}

#[tokio::test]
async fn listing_files_reads_their_headers_and_not_their_contents() {
    let Some(db) = database(false).await else {
        return;
    };
    let store = db.open().await;
    let who = owner("alice");
    let file = FilePut {
        ns: ns("n"),
        path: key("a.txt"),
        mime: Some("text/plain".into()),
        encoding: FileEncoding::Utf8,
        content: FileContent::Inline(b"hello".to_vec()),
    };
    store.put_file(&who, file).await.unwrap();
    // The application's role may read every column but the contents.
    db.admin_do(&format!(
        "REVOKE SELECT ON files FROM {app}; \
         GRANT SELECT (owner_id, ns, ns_k, path, path_k, path_p, size, mime, encoding, sha256, \
         legacy_key, change_seq, updated_at, deleted_at) ON files TO {app}",
        app = db.app_role
    ))
    .await;
    let listed = store
        .list_files(&who, &ns("n"), "", page(10))
        .await
        .unwrap();
    assert_eq!(listed.items[0].path, "a.txt");
    assert_eq!(listed.items[0].size, 5);
    assert!(store.get_file(&who, &ns("n"), &id("a.txt")).await.is_err());
}

fn put(message_id: &str, text: &str, after: Option<&str>) -> PatchChatMessage {
    PatchChatMessage {
        message: ChatMessage::new(json!({"id": message_id, "role": "user", "text": text})).unwrap(),
        blob_refs: BTreeSet::new(),
        after: after.map(id),
    }
}

fn patch(since: u64, put: Vec<PatchChatMessage>) -> PatchChat {
    PatchChat {
        id: id("c"),
        since,
        title: "t".into(),
        created_at: at(1),
        content_at: at(2),
        usage: Value::Null,
        source: None,
        put,
        remove: Vec::new(),
    }
}

#[tokio::test]
async fn a_patch_reads_the_json_of_the_messages_it_puts_only() {
    let Some(db) = database(false).await else {
        return;
    };
    let store = db.open().await;
    let who = owner("alice");
    store.put_chat(&who, chat("c", "t")).await.unwrap();
    for (ord, name) in ["m1", "m2"].into_iter().enumerate() {
        let message = MessagePut {
            chat_id: id("c"),
            key: key(name),
            ord: ord as f64,
            json: json!({"id": name, "role": "user"}),
            content_at: at(1),
            blob_refs: BTreeSet::new(),
        };
        store.put_message(&who, message).await.unwrap();
    }
    // One message that can no longer be read.
    db.admin_do(
        "UPDATE messages SET json = (repeat('[', 1100) || repeat(']', 1100))::json \
         WHERE msg_id = 'm1'",
    )
    .await;
    let since = store
        .get_chat(&who, &id("c"))
        .await
        .unwrap()
        .unwrap()
        .change_seq;
    let added = patch(since, vec![put("m3", "new", Some("m2"))]);
    let Patched::Saved(header) = store.patch_chat(&who, added).await.unwrap() else {
        panic!("stale");
    };
    assert_eq!(header.message_count, Some(3));
    // What it does put, it reads.
    let over = patch(header.change_seq, vec![put("m1", "again", None)]);
    assert!(store.patch_chat(&who, over).await.is_err());
    // A patch of a chat saved since reads no message at all.
    db.admin_do(&format!("REVOKE SELECT ON messages FROM {}", db.app_role))
        .await;
    let late = patch(since, vec![put("m4", "late", Some("m3"))]);
    let answer = store.patch_chat(&who, late).await.unwrap();
    assert!(matches!(answer, Patched::Stale));
}

#[tokio::test]
async fn a_connection_that_does_not_come_free_is_an_error_in_time() {
    let Some(db) = database(false).await else {
        return;
    };
    let mut options = db.options();
    options.max_connections = 1;
    options.connection_wait = Duration::from_millis(200);
    let store = Arc::new(db.open_with(options).await);
    let who = owner("alice");
    // The one connection waits for a table that is locked.
    let holder = held(&db, "LOCK TABLE agent_storage.kv IN ACCESS EXCLUSIVE MODE").await;
    let first = tokio::spawn({
        let (store, who) = (store.clone(), who.clone());
        async move { store.list_settings(&who, &ns("n"), "", page(1)).await }
    });
    wait_for_waiting(&db, 1).await;
    let second = soon(store.get_chat(&who, &id("c")), "it waits with no end")
        .await
        .unwrap_err();
    assert!(second.message.contains("no connection"), "{second}");
    release(&holder).await;
    first.await.unwrap().unwrap();
    // And the connection is there again.
    assert!(store.get_chat(&who, &id("c")).await.unwrap().is_none());
}

#[tokio::test]
async fn a_request_s3_has_no_time_for_is_sent_again() {
    let objects: Objects = Arc::default();
    let fake = s3(objects.clone());
    let server = serve_with(move |at, seen| match at {
        0 => Reply::json(429, Value::Null),
        _ => fake(at, seen),
    })
    .await;
    let object = ObjectName {
        store: "s1".into(),
        owner: "aa".into(),
        sha256: "b1".into(),
        name: "1-a".into(),
    };
    s3_store(&server.url)
        .write(&object, b"hello")
        .await
        .unwrap();
    assert_eq!(server.seen.lock().unwrap().len(), 2);
    assert_eq!(objects.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn a_blob_of_one_part_is_checked_by_a_head_and_not_a_listing() {
    let Some(db) = database(false).await else {
        return;
    };
    let objects: Objects = Arc::default();
    let server = serve_with(s3(objects.clone())).await;
    let mut options = db.options();
    options.bytes = Arc::new(s3_store(&server.url));
    let store = db.open_with(options).await;
    let who = owner("alice");
    let blob = store.put_blob(&who, b"one part".to_vec()).await.unwrap();
    let asked = || -> Vec<String> {
        std::mem::take(&mut *server.seen.lock().unwrap())
            .into_iter()
            .map(|r| {
                let list = r.path.contains("list-type=2");
                if list { "LIST".into() } else { r.method }
            })
            .collect()
    };
    asked();
    assert!(store.has_blob(&who, &blob.sha256).await.unwrap());
    assert_eq!(asked(), ["HEAD"]);
    let read = store.get_blob(&who, &blob.sha256, 0, None).await.unwrap();
    assert_eq!(read.unwrap().data, b"one part");
    assert_eq!(asked(), ["HEAD", "GET"]);
    // An object that is gone, or not of its size, is not there.
    for data in objects.lock().unwrap().values_mut() {
        data.push(0);
    }
    assert!(!store.has_blob(&who, &blob.sha256).await.unwrap());
    objects.lock().unwrap().clear();
    assert!(!store.has_blob(&who, &blob.sha256).await.unwrap());
}
