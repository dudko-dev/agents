//! The tables, their row level security, the migrations and the vector tables.
//!
//! The model's tables of `spec/model.schema.json`, with `owner_id` first in every primary key of
//! an owner's table, strings in collation `"C"` (code point order), times as `bigint`
//! milliseconds and JSON as `json` (`jsonb` would not give a value back as it was written).
//! Keys hold the SHA-256 of each name (the columns that end in `_k`), not the name itself.
//! `meta` and `import_state` are of no owner. Every table has row level security enabled AND
//! forced, with two policies at most:
//!
//! - `owner_isolation`, for everyone: the rows of the owner the transaction set, and no others;
//! - `maintenance`, for the role that migrates: every row.
//!
//! The application's role is another one, which owns nothing here. `connect` asks for exactly
//! these policies, by name, command and roles.
//!
//! `meta` also holds the store's own random id ([`STORE_ID`]), made at migration.
//!
//! Lists in the order of names are served by indexes over the first characters of a name
//! ([`listed`]). They are how this backend lays version 1 out, not another version of the model:
//! `meta.schema_version` stays, and a binary that does not know them works over them as before.

use super::super::conformance::CrashPoint;
use super::super::{Clock, SCHEMA_VERSION, StorageError, StorageResult};
use super::conn::{Begin, Mode, Pool, SCHEMA_LOCKS, Tx, column, refuse_newer};
use super::{RETRIES, pause};
use sha2::{Digest, Sha256};
use std::fmt::Write;
use std::sync::Arc;
use tokio_postgres::types::Type;

/// The tables whose rows belong to an owner.
pub(super) const OWNER_TABLES: [&str; 17] = [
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

/// The key of `meta` with the store's own id: the first segment of every object's path, so that
/// stores that share a byte store share no object.
pub(super) const STORE_ID: &str = "store_id";

/// The characters of a name that a list's index holds (the columns that end in `_p`). Names are
/// up to 1024 characters and Postgres takes no index entry past about 2.7 kB.
pub(super) const LISTED_CHARS: usize = 256;

/// What the lists in the order of names walk: the table, the name, what comes before it in the
/// index, and whether tombstones are left out. A table is here when its list is in this order.
const LISTED: [(&str, &str, &str, bool); 8] = [
    ("files", "path", "owner_id, ns_k", true),
    ("kv", "key", "owner_id, ns_k", true),
    ("skills", "id", "owner_id", true),
    ("lessons", "id", "owner_id", true),
    ("memory_facts", "id", "owner_id", true),
    ("search_docs", "key", "owner_id", false),
    ("search_chunks", "doc", "owner_id", false),
    ("vectors", "text_hash", "owner_id, model_k", false),
];

/// One of the indexes [`listed`] makes: with it, all of them are there.
const LISTED_INDEX: &str = "files_listed";

/// The first [`LISTED_CHARS`] characters of each listed name, in a column the database computes,
/// and an index on it. Ordering by it and then by the name is ordering by the name, and a page
/// starts at the place the index finds. An index on the expression `left(name, ...)` would give
/// the order only: `left` is not leakproof, so under row level security it is never the
/// condition an index is searched by, and every page would be read from the first row.
fn listed() -> String {
    LISTED
        .iter()
        .map(|(table, name, before, live)| {
            format!(
                "ALTER TABLE {table} ADD COLUMN {name}_p text COLLATE \"C\" NOT NULL \
                 GENERATED ALWAYS AS (left({name}, {LISTED_CHARS})) STORED;\
                 CREATE INDEX {table}_listed ON {table} ({before}, {name}_p){live};",
                live = if *live {
                    " WHERE deleted_at IS NULL"
                } else {
                    ""
                }
            )
        })
        .collect()
}

/// The columns a synced row ends with.
const SYNC: &str = "legacy_key text COLLATE \"C\", change_seq bigint NOT NULL, \
                    updated_at bigint NOT NULL, deleted_at bigint";

/// A name column (or several) with the digest of each beside it. Postgres takes no index entry
/// past about 2.7 kB and a name is up to 1024 characters, so keys and indexes hold the digests.
fn named(columns: &[&str]) -> String {
    columns
        .iter()
        .map(|c| {
            format!(
                "{c} text COLLATE \"C\" NOT NULL, \
                 {c}_k bytea NOT NULL GENERATED ALWAYS AS (name_key({c})) STORED, "
            )
        })
        .collect()
}

fn tables_v1() -> String {
    let t = "text COLLATE \"C\"";
    let owner = format!("owner_id {t} NOT NULL CHECK (owner_id <> '')");
    let record = |name: &str| {
        format!(
            "CREATE TABLE {name} ({owner}, {id}json json NOT NULL, {SYNC}, \
             PRIMARY KEY (owner_id, id_k));",
            id = named(&["id"])
        )
    };
    [
        "CREATE FUNCTION name_key(name text) RETURNS bytea LANGUAGE sql IMMUTABLE STRICT \
         PARALLEL SAFE AS $$ SELECT pg_catalog.sha256(pg_catalog.convert_to(name, 'UTF8')) $$;"
            .into(),
        format!("CREATE TABLE meta (key {t} PRIMARY KEY, value {t} NOT NULL);"),
        format!(
            "CREATE TABLE import_state ({store}last_key {t}, done boolean NOT NULL, \
             PRIMARY KEY (store_k));",
            store = named(&["store"])
        ),
        format!(
            "CREATE TABLE owner_state ({owner} PRIMARY KEY, change_seq bigint NOT NULL, \
             vectors_model {t});"
        ),
        format!(
            "CREATE TABLE chats ({owner}, {id}title {t} NOT NULL, \
             created_at bigint NOT NULL, content_at bigint NOT NULL, usage json NOT NULL, \
             source {t}, {SYNC}, PRIMARY KEY (owner_id, id_k));\
             CREATE INDEX chats_listed ON chats (owner_id, content_at DESC, created_at DESC) \
             WHERE deleted_at IS NULL;",
            id = named(&["id"])
        ),
        format!(
            "CREATE TABLE messages ({owner}, {ids}ord double precision NOT NULL, \
             json json NOT NULL, {SYNC}, PRIMARY KEY (owner_id, chat_id_k, msg_id_k));\
             CREATE INDEX messages_listed ON messages (owner_id, chat_id_k, ord) \
             WHERE deleted_at IS NULL;",
            ids = named(&["chat_id", "msg_id"])
        ),
        format!(
            "CREATE TABLE session_messages ({owner}, {id}seq bigint NOT NULL, \
             json json NOT NULL, PRIMARY KEY (owner_id, session_id_k, seq));",
            id = named(&["session_id"])
        ),
        format!(
            "CREATE TABLE runs ({owner}, {id}session_id {t}, status {t} NOT NULL, \
             resumable boolean NOT NULL, snapshot json NOT NULL, {SYNC}, \
             PRIMARY KEY (owner_id, run_id_k));\
             CREATE INDEX runs_interrupted ON runs (owner_id, updated_at DESC) \
             WHERE deleted_at IS NULL AND resumable;",
            id = named(&["run_id"])
        ),
        format!(
            "CREATE TABLE run_journal ({owner}, {ids}n bigint NOT NULL, json json NOT NULL, \
             PRIMARY KEY (owner_id, run_id_k, entry_id_k), UNIQUE (owner_id, run_id_k, n));",
            ids = named(&["run_id", "entry_id"])
        ),
        format!(
            "CREATE TABLE files ({owner}, {ids}size bigint NOT NULL, mime {t}, \
             encoding {t} NOT NULL CHECK (encoding IN ('utf8', 'base64')), sha256 {t}, \
             inline bytea, {SYNC}, PRIMARY KEY (owner_id, ns_k, path_k));",
            ids = named(&["ns", "path"])
        ),
        format!(
            "CREATE TABLE blobs ({owner}, sha256 {t} NOT NULL, size bigint NOT NULL, \
             complete boolean NOT NULL, created_at bigint NOT NULL, \
             last_touched bigint NOT NULL, PRIMARY KEY (owner_id, sha256));"
        ),
        // The bytes are in the byte store, as the object `object`; an object is never rewritten.
        format!(
            "CREATE TABLE blob_parts ({owner}, sha256 {t} NOT NULL, idx bigint NOT NULL, \
             size bigint NOT NULL, object {t} NOT NULL, PRIMARY KEY (owner_id, sha256, idx));"
        ),
        format!(
            "CREATE TABLE blob_refs ({owner}, sha256 {t} NOT NULL, \
             ref_kind {t} NOT NULL CHECK (ref_kind IN ('file', 'message')), {id}\
             PRIMARY KEY (owner_id, sha256, ref_kind, ref_id_k));\
             CREATE INDEX blob_refs_held ON blob_refs (owner_id, ref_kind, ref_id_k);",
            id = named(&["ref_id"])
        ),
        record("skills"),
        record("lessons"),
        record("memory_facts"),
        format!(
            "CREATE TABLE kv ({owner}, {ids}json json NOT NULL, {SYNC}, \
             PRIMARY KEY (owner_id, ns_k, key_k));",
            ids = named(&["ns", "key"])
        ),
        format!(
            "CREATE TABLE search_docs ({owner}, {id}\
             kind {t} NOT NULL CHECK (kind IN ('file', 'chat')), stamp {t} NOT NULL, \
             PRIMARY KEY (owner_id, key_k));",
            id = named(&["key"])
        ),
        format!(
            "CREATE TABLE search_chunks ({owner}, {id}n bigint NOT NULL, \
             text {t} NOT NULL, terms {t} NOT NULL, text_hash {t} NOT NULL, \
             PRIMARY KEY (owner_id, doc_k, n));",
            id = named(&["doc"])
        ),
        // The vector is here as its bytes, or (`vec` NULL) in the pgvector table of its model
        // and dimension.
        format!(
            "CREATE TABLE vectors ({owner}, {ids}dim bigint NOT NULL, vec bytea, \
             PRIMARY KEY (owner_id, model_k, text_hash_k));",
            ids = named(&["model", "text_hash"])
        ),
    ]
    .concat()
}

/// One entry per schema version, from 1: the statements that bring the schema to it.
fn migrations() -> Vec<String> {
    vec![tables_v1()]
}

/// An identifier in quotes.
pub(super) fn quoted(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

/// The schema's name goes into statements: lower case, digits and `_` only.
pub(super) fn check_name(schema: &str) -> StorageResult<()> {
    let ok = !schema.is_empty()
        && schema.len() <= 63
        && !schema.starts_with(|c: char| c.is_ascii_digit())
        && !schema.starts_with("pg_")
        && schema
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_');
    if ok {
        Ok(())
    } else {
        Err(StorageError::invalid(
            "a schema name is a-z, 0-9 and _, at most 63, not starting with a digit or pg_",
        ))
    }
}

/// Row level security on a table, enabled and forced, with its policies.
fn guarded(table: &str, owned: bool) -> String {
    let mut sql = format!(
        "ALTER TABLE {table} ENABLE ROW LEVEL SECURITY;\
         ALTER TABLE {table} FORCE ROW LEVEL SECURITY;\
         CREATE POLICY maintenance ON {table} TO CURRENT_USER USING (true) WITH CHECK (true);"
    );
    if owned {
        // A custom setting that was set once in a session reads '' afterwards, not NULL.
        let mine = "owner_id = NULLIF(current_setting('agent_storage.owner', true), '')";
        let _ = write!(
            sql,
            "CREATE POLICY owner_isolation ON {table} USING ({mine}) WITH CHECK ({mine});"
        );
    }
    sql
}

async fn begin(pool: &Arc<Pool>, schema: &str) -> StorageResult<Tx> {
    let mut tx = Tx::begin(
        pool,
        Begin {
            mode: Mode::Maintenance,
            schema,
            rows: CrashPoint::default().operation(),
            clock: &Clock::system(),
            lock_timeout: None,
            knows: None,
        },
    )
    .await?;
    // One migration or new table at a time, over all the servers of the database.
    tx.exec(
        "lock",
        "SELECT pg_advisory_xact_lock($1, hashtext($2))",
        &[(&SCHEMA_LOCKS, Type::INT4), (&schema, Type::TEXT)],
    )
    .await?;
    Ok(tx)
}

async fn end<T>(mut tx: Tx, result: StorageResult<T>) -> StorageResult<T> {
    match result {
        Ok(value) => tx.commit().await.map(|()| value),
        Err(e) => {
            tx.rollback().await;
            Err(e)
        }
    }
}

async fn exists(tx: &mut Tx, schema: &str, table: &str) -> StorageResult<bool> {
    let name = format!("{}.{}", quoted(schema), quoted(table));
    let row = tx
        .one(
            "look for a table",
            "SELECT to_regclass($1) IS NOT NULL",
            &[(&name, Type::TEXT)],
        )
        .await?;
    column(&row, 0)
}

/// The vector tables of the schema.
async fn spaces(tx: &mut Tx, schema: &str) -> StorageResult<Vec<String>> {
    let rows = tx
        .query(
            "list the vector tables",
            "SELECT tablename::text FROM pg_tables WHERE schemaname = $1 \
             AND starts_with(tablename::text, 'vec_') ORDER BY 1",
            &[(&schema, Type::TEXT)],
        )
        .await?;
    rows.iter().map(|row| column(row, 0)).collect()
}

async fn grant(tx: &mut Tx, schema: &str, app_role: &str) -> StorageResult<()> {
    let role = quoted(app_role);
    let mut owned: Vec<String> = OWNER_TABLES.iter().map(|t| t.to_string()).collect();
    owned.extend(spaces(tx, schema).await?);
    let sql = format!(
        "GRANT USAGE ON SCHEMA {schema} TO {role};\
         GRANT EXECUTE ON FUNCTION name_key(text) TO {role};\
         GRANT SELECT, INSERT, UPDATE, DELETE ON {owned} TO {role};\
         GRANT SELECT ON meta TO {role};",
        schema = quoted(schema),
        owned = owned.join(", "),
    );
    tx.batch("grant the application's role", &sql).await
}

/// Make the schema, or bring it to the version this code knows, and grant `app_role` what it
/// needs. Two servers doing it at once take turns. `schema_too_new` for a newer schema, which is
/// left as it is.
pub(super) async fn migrate(pool: &Arc<Pool>, schema: &str, app_role: &str) -> StorageResult<()> {
    let mut attempt = 0;
    loop {
        let mut tx = begin(pool, schema).await?;
        let result = migrate_in(&mut tx, schema, app_role).await;
        // Changing a table that servers are writing may end in a deadlock with one of them.
        let again = tx.retry && attempt < RETRIES;
        match end(tx, result).await {
            Err(_) if again => {
                attempt += 1;
                pause(attempt).await;
            }
            done => return done,
        }
    }
}

async fn migrate_in(tx: &mut Tx, schema: &str, app_role: &str) -> StorageResult<()> {
    let encoding = tx
        .one("read the encoding", "SHOW server_encoding", &[])
        .await?;
    if column::<String>(&encoding, 0)? != "UTF8" {
        return Err(StorageError::invalid(
            "the database must be encoded in UTF8",
        ));
    }
    let present = tx
        .one(
            "look for the schema",
            "SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = $1)",
            &[(&schema, Type::TEXT)],
        )
        .await?;
    // `CREATE SCHEMA IF NOT EXISTS` asks for the right to create even when there is nothing to.
    if !column::<bool>(&present, 0)? {
        let sql = format!("CREATE SCHEMA {}", quoted(schema));
        tx.batch("create the schema", &sql).await?;
    }
    let mut version = 0;
    if exists(tx, schema, "meta").await? {
        let row = tx
            .opt(
                "read the schema version",
                "SELECT value FROM meta WHERE key = 'schema_version'",
                &[],
            )
            .await?;
        match row {
            Some(row) => {
                let text: String = column(&row, 0)?;
                refuse_newer(Some(&text), SCHEMA_VERSION)?;
                version = text.parse().unwrap_or(0);
            }
            // Only a load of the conformance hooks leaves the tables without it.
            None => version = SCHEMA_VERSION,
        }
    }
    let steps = migrations();
    for (at, step) in steps.iter().enumerate().skip(version as usize) {
        tx.batch("migrate the schema", step).await?;
        if at == 0 {
            let mut sql = guarded("meta", false);
            sql.push_str("CREATE POLICY readable ON meta FOR SELECT USING (true);");
            sql.push_str(&guarded("import_state", false));
            for table in OWNER_TABLES {
                sql.push_str(&guarded(table, true));
            }
            tx.batch("guard the tables", &sql).await?;
        }
    }
    if !exists(tx, schema, LISTED_INDEX).await? {
        tx.batch("index the lists", &listed()).await?;
    }
    tx.exec(
        "write the schema version",
        "INSERT INTO meta (key, value) VALUES ('schema_version', $1) \
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
        &[(&SCHEMA_VERSION.to_string(), Type::TEXT)],
    )
    .await?;
    tx.exec(
        "write the store's id",
        "INSERT INTO meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING",
        &[
            (&STORE_ID, Type::TEXT),
            (&uuid::Uuid::new_v4().simple().to_string(), Type::TEXT),
        ],
    )
    .await?;
    grant(tx, schema, app_role).await
}

/// Refuse a schema that an older release made and nothing has migrated since: the lists name
/// columns it does not have.
pub(super) async fn check_migrated(tx: &mut Tx, schema: &str) -> StorageResult<()> {
    if exists(tx, schema, LISTED_INDEX).await? {
        Ok(())
    } else {
        Err(StorageError::internal(
            "postgres: the schema is of an older release: migrate it with the maintenance \
             connection first",
        ))
    }
}

/// Refuse to run as a role that row level security does not hold, or over tables it is off on.
pub(super) async fn check_app_role(tx: &mut Tx, schema: &str) -> StorageResult<String> {
    if !exists(tx, schema, "meta").await? {
        return Err(StorageError::internal(
            "postgres: the schema is not there: migrate it with the maintenance connection first",
        ));
    }
    let row = tx
        .one(
            "check the application's role",
            "SELECT current_user::text, \
             EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN (current_user, session_user) \
                     AND (rolsuper OR rolbypassrls)), \
             EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace \
                     WHERE n.nspname = $1 AND pg_has_role(current_user, c.relowner, 'MEMBER')) \
             OR EXISTS (SELECT 1 FROM pg_namespace \
                     WHERE nspname = $1 AND pg_has_role(current_user, nspowner, 'MEMBER')), \
             EXISTS (SELECT 1 FROM pg_policies p CROSS JOIN LATERAL unnest(p.roles) AS named \
                     WHERE p.schemaname = $1 AND named <> 'public' \
                     AND pg_has_role(current_user, named, 'MEMBER')), \
             EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace \
                     WHERE n.nspname = $1 AND c.relkind IN ('r', 'p') \
                     AND NOT (c.relrowsecurity AND c.relforcerowsecurity))",
            &[(&schema, Type::TEXT)],
        )
        .await?;
    let refuse = |why: &str| {
        Err(StorageError::invalid(format!(
            "postgres: the application's role {why}: owners would not be isolated"
        )))
    };
    if column::<bool>(&row, 1)? {
        return refuse("is a superuser or has BYPASSRLS");
    }
    if column::<bool>(&row, 2)? {
        return refuse("owns the schema or a table of it, or is a member of the owner");
    }
    if column::<bool>(&row, 3)? {
        return refuse("is the maintenance role, or a member of it");
    }
    if column::<bool>(&row, 4)? {
        return Err(StorageError::invalid(
            "postgres: row level security is not enabled and forced on every table of the schema",
        ));
    }
    check_policies(tx, schema).await?;
    column(&row, 0)
}

/// Each table of the schema has the policies it was made with and no other: permissive policies
/// are ORed, so one more for `public` would open every owner's rows.
async fn check_policies(tx: &mut Tx, schema: &str) -> StorageResult<()> {
    let rows = tx
        .query(
            "read the policies",
            "SELECT c.relname::text, quote_ident(pg_get_userbyid(c.relowner)), \
             COALESCE(string_agg(p.policyname || ' ' || p.permissive || ' ' || p.cmd || ' ' \
             || (SELECT string_agg(quote_ident(r), ',') FROM unnest(p.roles) AS r), '; ' \
             ORDER BY p.policyname), '') \
             FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace \
             LEFT JOIN pg_policies p ON p.schemaname = n.nspname AND p.tablename = c.relname \
             WHERE n.nspname = $1 AND c.relkind IN ('r', 'p') GROUP BY c.relname, c.relowner",
            &[(&schema, Type::TEXT)],
        )
        .await?;
    for row in &rows {
        let table: String = column(row, 0)?;
        let owner: String = column(row, 1)?;
        let maintenance = format!("maintenance PERMISSIVE ALL {owner}");
        let isolation = "owner_isolation PERMISSIVE ALL public";
        let expected = if table == "meta" {
            format!("{maintenance}; readable PERMISSIVE SELECT public")
        } else if table == "import_state" {
            maintenance
        } else if OWNER_TABLES.contains(&table.as_str()) || table.starts_with("vec_") {
            format!("{maintenance}; {isolation}")
        } else {
            // Not a table of this store.
            continue;
        };
        if column::<String>(row, 2)? != expected {
            return Err(StorageError::invalid(format!(
                "postgres: the policies of {table} are not the ones it was made with"
            )));
        }
    }
    Ok(())
}

/// The pgvector table of one model and dimension. The model's name is free text, so the table is
/// named by its hash.
pub(super) fn space_table(model: &str, dim: u32) -> String {
    let mut name = String::from("vec_");
    for byte in &Sha256::digest(model.as_bytes())[..12] {
        let _ = write!(name, "{byte:02x}");
    }
    let _ = write!(name, "_{dim}");
    name
}

/// Where pgvector's types are, when the extension is installed in the database and this role
/// may name them.
pub(super) async fn vector_extension(tx: &mut Tx) -> StorageResult<Option<String>> {
    let row = tx
        .opt(
            "look for pgvector",
            "SELECT n.nspname::text FROM pg_extension e \
             JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'vector' \
             AND has_schema_privilege(current_user, n.oid, 'USAGE')",
            &[],
        )
        .await?;
    row.map(|row| column(&row, 0)).transpose()
}

/// Grant on `table` what each role has on `vectors`: every application's role that was migrated
/// for reaches a table made while the store runs.
async fn grant_as_vectors(tx: &mut Tx, schema: &str, table: &str) -> StorageResult<()> {
    let vectors = format!("{}.vectors", quoted(schema));
    let rows = tx
        .query(
            "read the grants",
            "SELECT CASE WHEN a.grantee = 0 THEN 'PUBLIC' \
             ELSE quote_ident(pg_get_userbyid(a.grantee)) END, \
             string_agg(a.privilege_type, ', ' ORDER BY a.privilege_type) \
             FROM pg_class c, LATERAL aclexplode(c.relacl) a \
             WHERE c.oid = to_regclass($1) AND a.grantee <> c.relowner GROUP BY a.grantee",
            &[(&vectors, Type::TEXT)],
        )
        .await?;
    for row in &rows {
        let (role, rights): (String, String) = (column(row, 0)?, column(row, 1)?);
        let sql = format!("GRANT {rights} ON {table} TO {role}");
        tx.batch("grant a vector table", &sql).await?;
    }
    Ok(())
}

/// Make the vector table of a model and dimension, unless there are `max` already or pgvector is
/// not installed. Whether it is there now.
pub(super) async fn make_space(
    pool: &Arc<Pool>,
    schema: &str,
    table: &str,
    dim: u32,
    max: usize,
) -> StorageResult<bool> {
    let mut tx = begin(pool, schema).await?;
    let result = async {
        if exists(&mut tx, schema, table).await? {
            return Ok(true);
        }
        let Some(extension) = vector_extension(&mut tx).await? else {
            return Ok(false);
        };
        if spaces(&mut tx, schema).await?.len() >= max {
            return Ok(false);
        }
        let sql = format!(
            "CREATE TABLE {table} (owner_id text COLLATE \"C\" NOT NULL \
             CHECK (owner_id <> ''), {ids}embedding {extension}.vector({dim}) NOT NULL, \
             PRIMARY KEY (owner_id, model_k, text_hash_k), \
             FOREIGN KEY (owner_id, model_k, text_hash_k) \
             REFERENCES vectors (owner_id, model_k, text_hash_k) ON DELETE CASCADE);\
             {guard}",
            ids = named(&["model", "text_hash"]),
            extension = quoted(&extension),
            guard = guarded(table, true),
        );
        tx.batch("create a vector table", &sql).await?;
        grant_as_vectors(&mut tx, schema, table).await?;
        Ok(true)
    }
    .await;
    end(tx, result).await
}
