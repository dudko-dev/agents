//! The store itself. `importState.*` and `tombstones.scrub` go over all owners, so they run on
//! the maintenance connection; the purge of one owner's tombstones does not.

use super::super::{
    ImportState, Keyset, Millis, Notice, Owner, PageRequest, SCHEMA_VERSION, Scrubbed,
    StorageResult, StoreInfo, StorePort,
};
use super::conn::{Mode, Tx, column};
use super::text::{dec, enc};
use super::{PostgresStorage, optional_text, transact};
use crate::storage::checks;
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use tokio::sync::broadcast;
use tokio_postgres::types::{ToSql, Type};

/// The synced tables, in the order the scrub walks them: the columns of their keys after
/// `owner_id`, what a blank row is not, and what blanks it.
struct Synced {
    table: &'static str,
    names: &'static [&'static str],
    holds: &'static str,
    blank: &'static str,
}

const JSON_HOLDS: &str = "json::text <> 'null'";

const SYNCED: [Synced; 8] = [
    Synced {
        table: "chats",
        names: &["id"],
        holds: "title <> '' OR created_at <> 0 OR content_at <> 0 OR usage::text <> 'null' \
                OR source IS NOT NULL",
        blank: "title = '', created_at = 0, content_at = 0, usage = 'null', source = NULL",
    },
    Synced {
        table: "messages",
        names: &["chat_id", "msg_id"],
        holds: "ord <> 0 OR json::text <> 'null'",
        blank: "ord = 0, json = 'null'",
    },
    Synced {
        table: "runs",
        names: &["run_id"],
        holds: "session_id IS NOT NULL OR status <> '' OR resumable OR snapshot::text <> 'null'",
        blank: "session_id = NULL, status = '', resumable = false, snapshot = 'null'",
    },
    Synced {
        table: "files",
        names: &["ns", "path"],
        holds: "size <> 0 OR mime IS NOT NULL OR encoding <> 'utf8' OR sha256 IS NOT NULL \
                OR inline IS DISTINCT FROM ''::bytea",
        blank: "size = 0, mime = NULL, encoding = 'utf8', sha256 = NULL, inline = ''::bytea",
    },
    Synced {
        table: "skills",
        names: &["id"],
        holds: JSON_HOLDS,
        blank: "json = 'null'",
    },
    Synced {
        table: "lessons",
        names: &["id"],
        holds: JSON_HOLDS,
        blank: "json = 'null'",
    },
    Synced {
        table: "memory_facts",
        names: &["id"],
        holds: JSON_HOLDS,
        blank: "json = 'null'",
    },
    Synced {
        table: "kv",
        names: &["ns", "key"],
        holds: JSON_HOLDS,
        blank: "json = 'null'",
    },
];

/// The sessions beside deleted chats come after the synced tables.
const SESSIONS: u8 = SYNCED.len() as u8;

/// A place in the walk: the table, the row's names (the owner first) and a session's `seq`.
#[derive(Clone, Serialize, Deserialize)]
struct Place(u8, Vec<String>, u64);

/// A row the walk has looked at that may need work.
struct Found {
    table: u8,
    names: Vec<String>,
    seq: i64,
}

fn columns(table: u8) -> Vec<&'static str> {
    let names = SYNCED
        .get(usize::from(table))
        .map_or(&["session_id"][..], |t| t.names);
    let mut columns = vec!["owner_id"];
    columns.extend(names);
    if table == SESSIONS {
        columns.push("seq");
    }
    columns
}

fn table_name(table: u8) -> &'static str {
    SYNCED
        .get(usize::from(table))
        .map_or("session_messages", |t| t.table)
}

/// Up to `limit` rows of a table after a place in it: the row, and whether it is a tombstone.
async fn rows_after(
    tx: &mut Tx,
    table: u8,
    after: Option<&Place>,
    limit: u32,
) -> StorageResult<Vec<(Found, bool)>> {
    let columns = columns(table);
    let sessions = table == SESSIONS;
    let names = columns.len() - usize::from(sessions);
    let listed = columns.join(", ");
    let dead = if sessions {
        "true"
    } else {
        "deleted_at IS NOT NULL"
    };
    let limit = i64::from(limit);
    let seq = after.map(|p| i64::try_from(p.2).unwrap_or(i64::MAX));
    let mut params: Vec<(&(dyn ToSql + Sync), Type)> = vec![(&limit, Type::INT8)];
    let mut condition = String::from("true");
    if let Some(after) = after {
        // The place may be hand made: its shape decides nothing but where the walk goes on.
        if after.1.len() == names {
            let mut marks = Vec::new();
            for name in &after.1 {
                params.push((name, Type::TEXT));
                marks.push(format!("${}", params.len()));
            }
            if let Some(seq) = seq.as_ref().filter(|_| sessions) {
                params.push((seq, Type::INT8));
                marks.push(format!("${}", params.len()));
            }
            condition = format!("({listed}) > ({})", marks.join(", "));
        }
    }
    let sql = format!(
        "SELECT {listed}, {dead} FROM {} WHERE {condition} ORDER BY {listed} LIMIT $1",
        table_name(table)
    );
    let rows = tx.query("walk a table", &sql, &params).await?;
    rows.iter()
        .map(|row| {
            let found = Found {
                table,
                names: (0..names)
                    .map(|i| column(row, i))
                    .collect::<StorageResult<_>>()?,
                seq: if sessions { column(row, names)? } else { 0 },
            };
            Ok((found, column(row, columns.len())?))
        })
        .collect()
}

/// Blank one tombstone, or remove one session item beside a deleted chat. Whether it changed.
async fn work(tx: &mut Tx, found: &Found) -> StorageResult<bool> {
    let columns = columns(found.table);
    let mut picked = Vec::new();
    let mut params: Vec<(&(dyn ToSql + Sync), Type)> = Vec::new();
    for (column, name) in columns.iter().zip(&found.names) {
        params.push((name, Type::TEXT));
        picked.push(if *column == "owner_id" {
            format!("t.owner_id = ${}", params.len())
        } else {
            format!("t.{column}_k = name_key(${})", params.len())
        });
    }
    let picked = picked.join(" AND ");
    let sql = match SYNCED.get(usize::from(found.table)) {
        Some(synced) => format!(
            "UPDATE {} AS t SET {} WHERE {picked} AND t.deleted_at IS NOT NULL AND ({})",
            synced.table, synced.blank, synced.holds
        ),
        None => {
            params.push((&found.seq, Type::INT8));
            format!(
                "DELETE FROM session_messages AS t WHERE {picked} AND t.seq = ${} \
                 AND EXISTS (SELECT 1 FROM chats c WHERE c.owner_id = t.owner_id \
                 AND c.id_k = t.session_id_k AND c.deleted_at IS NOT NULL)",
                params.len()
            )
        }
    };
    let n = tx.exec("scrub a row", &sql, &params).await?;
    tx.wrote(n)?;
    Ok(n > 0)
}

async fn scrub(tx: &mut Tx, keyset: &Keyset, page: &PageRequest) -> StorageResult<Scrubbed> {
    let from = keyset.after::<Place>(page)?;
    let start = from.as_ref().map_or(0, |p| p.0.min(SESSIONS));
    let mut left = page.limit.get();
    let mut found = Vec::new();
    let mut last = Place(0, Vec::new(), 0);
    let mut done = true;
    for table in start..=SESSIONS {
        let after = from.as_ref().filter(|p| p.0 == table);
        // One more than fits says whether rows are left.
        let mut rows = rows_after(tx, table, after, left + 1).await?;
        let more = rows.len() > left as usize;
        rows.truncate(left as usize);
        left -= rows.len() as u32;
        if let Some((row, _)) = rows.last() {
            let seq = u64::try_from(row.seq).unwrap_or(0);
            last = Place(table, row.names.clone(), seq);
        }
        found.extend(rows.into_iter().filter(|(_, dead)| *dead).map(|(f, _)| f));
        if more {
            done = false;
            break;
        }
    }
    // The owners' own writes wait, so that nothing comes back to life under the walk. In one
    // order, so that two scrubs do not block each other.
    let owners: BTreeSet<&str> = found
        .iter()
        .filter_map(|f| f.names.first().map(String::as_str))
        .collect();
    for owner in owners {
        tx.lock_owner(owner).await?;
    }
    let mut scrubbed = 0;
    for row in &found {
        debug_assert!(row.table <= SESSIONS);
        if work(tx, row).await? {
            scrubbed += 1;
        }
    }
    Ok(Scrubbed {
        scrubbed,
        next: (!done).then(|| keyset.cursor(&last)),
    })
}

async fn purge(tx: &mut Tx, owner: &str, before: i64) -> StorageResult<u64> {
    let mut removed = 0;
    for synced in &SYNCED {
        let sql = format!(
            "DELETE FROM {} WHERE owner_id = $1 AND deleted_at < $2",
            synced.table
        );
        let n = tx
            .exec(
                "purge tombstones",
                &sql,
                &[(&owner, Type::TEXT), (&before, Type::INT8)],
            )
            .await?;
        tx.wrote(n)?;
        removed += n;
    }
    Ok(removed)
}

async fn get_import(tx: &mut Tx, store: &str) -> StorageResult<Option<ImportState>> {
    let row = tx
        .opt(
            "read an import state",
            "SELECT store, last_key, done FROM import_state WHERE store_k = name_key($1)",
            &[(&enc(store).as_ref(), Type::TEXT)],
        )
        .await?;
    row.map(|row| {
        Ok(ImportState {
            store: dec(column(&row, 0)?)?,
            last_key: optional_text(&row, 1)?,
            done: column(&row, 2)?,
        })
    })
    .transpose()
}

async fn set_import(tx: &mut Tx, state: &ImportState) -> StorageResult<()> {
    let n = tx
        .exec(
            "write an import state",
            "INSERT INTO import_state (store, last_key, done) VALUES ($1, $2, $3) \
             ON CONFLICT (store_k) DO UPDATE SET last_key = EXCLUDED.last_key, \
             done = EXCLUDED.done",
            &[
                (&enc(&state.store).as_ref(), Type::TEXT),
                (&state.last_key.as_deref().map(enc).as_deref(), Type::TEXT),
                (&state.done, Type::BOOL),
            ],
        )
        .await?;
    tx.wrote(n)
}

#[async_trait]
impl StorePort for PostgresStorage {
    async fn store_info(&self) -> StorageResult<StoreInfo> {
        transact!(self, Mode::Read(""), |tx| async {
            let row = tx
                .one(
                    "read the schema version",
                    "SELECT value FROM meta WHERE key = 'schema_version'",
                    &[],
                )
                .await?;
            let value: String = column(&row, 0)?;
            Ok(StoreInfo {
                schema_version: value.parse().unwrap_or(SCHEMA_VERSION),
            })
        }
        .await)
    }

    async fn import_state(&self, store: &str) -> StorageResult<Option<ImportState>> {
        checks::store_name(store)?;
        transact!(self, Mode::Maintenance, |tx| get_import(&mut tx, store)
            .await)
    }

    async fn set_import_state(&self, state: ImportState) -> StorageResult<ImportState> {
        checks::store_name(&state.store)?;
        transact!(self, Mode::Maintenance, |tx| set_import(&mut tx, &state)
            .await)?;
        Ok(state)
    }

    async fn purge_tombstones(&self, owner: &Owner, before: Millis) -> StorageResult<u64> {
        let owner = owner.as_str();
        transact!(self, Mode::Write(owner), |tx| purge(
            &mut tx,
            owner,
            before.get()
        )
        .await)
    }

    async fn scrub_tombstones(&self, page: PageRequest) -> StorageResult<Scrubbed> {
        let keyset = Keyset::new("tombstones.scrub", None, &());
        transact!(self, Mode::Maintenance, |tx| scrub(&mut tx, &keyset, &page)
            .await)
    }

    fn notices(&self) -> broadcast::Receiver<Notice> {
        self.notifier.subscribe()
    }

    async fn close(&self) -> StorageResult<()> {
        self.pool.close();
        if let Some(maintenance) = &self.maintenance {
            maintenance.close();
        }
        Ok(())
    }
}
