//! Skills, lessons and memory facts, and settings.

use super::super::{
    Id, Keyset, Notice, NoticeKind, NoticeOp, Ns, Owner, Page, PageRequest, Record, RecordKey,
    RecordKind, RecordPort, Setting, SettingsPort, Stamp, StorageResult,
};
use super::conn::{Mode, Tx, column};
use super::text::{enc, json_text, json_value};
use super::{PostgresStorage, bigint, millis, number, optional_text, stamp, transact};
use crate::storage::checks;
use async_trait::async_trait;
use serde_json::Value;
use tokio_postgres::Row;
use tokio_postgres::types::Type;

fn notice_kind(kind: RecordKind) -> NoticeKind {
    match kind {
        RecordKind::Skills => NoticeKind::Skills,
        RecordKind::Lessons => NoticeKind::Lessons,
        RecordKind::Memory => NoticeKind::Memory,
    }
}

fn record(row: &Row) -> StorageResult<Record> {
    Ok(Record {
        id: column(row, 0)?,
        json: json_value(&column::<String>(row, 1)?)?,
        legacy_key: optional_text(row, 2)?,
        change_seq: number(row, 3)?,
        updated_at: millis(row, 4)?,
    })
}

/// The live records of a kind; the table's name is one of three constants.
fn select(kind: RecordKind) -> String {
    format!(
        "SELECT id, json::text, legacy_key, change_seq, updated_at FROM {} \
         WHERE owner_id = $1 AND deleted_at IS NULL",
        kind.table()
    )
}

async fn put_record(
    tx: &mut Tx,
    owner: &str,
    kind: RecordKind,
    key: &RecordKey,
    json: &Value,
) -> StorageResult<Stamp> {
    let id = key.id().as_str();
    let json = json_text(json)?;
    let stamp = stamp(tx, owner).await?;
    let sql = format!(
        "INSERT INTO {} AS r (owner_id, id, json, legacy_key, change_seq, updated_at) \
         VALUES ($1, $2, $3::text::json, $4, $5, $6) \
         ON CONFLICT (owner_id, id_k) DO UPDATE SET json = EXCLUDED.json, \
         legacy_key = COALESCE(EXCLUDED.legacy_key, r.legacy_key), \
         change_seq = EXCLUDED.change_seq, updated_at = EXCLUDED.updated_at, deleted_at = NULL",
        kind.table()
    );
    let n = tx
        .exec(
            "write a record",
            &sql,
            &[
                (&owner, Type::TEXT),
                (&id, Type::TEXT),
                (&json, Type::TEXT),
                (&key.legacy().map(enc).as_deref(), Type::TEXT),
                (&bigint(stamp.change_seq), Type::INT8),
                (&stamp.updated_at.get(), Type::INT8),
            ],
        )
        .await?;
    tx.wrote(n)?;
    tx.notice(notice_kind(kind), NoticeOp::Put, id);
    Ok(stamp)
}

async fn get_record(
    tx: &mut Tx,
    owner: &str,
    kind: RecordKind,
    id: &str,
) -> StorageResult<Option<Record>> {
    let sql = format!("{} AND id_k = name_key($2)", select(kind));
    let row = tx
        .opt(
            "read a record",
            &sql,
            &[(&owner, Type::TEXT), (&id, Type::TEXT)],
        )
        .await?;
    row.as_ref().map(record).transpose()
}

async fn list_records(
    tx: &mut Tx,
    keyset: &Keyset,
    owner: &str,
    kind: RecordKind,
    page: &PageRequest,
) -> StorageResult<Page<Record>> {
    let after = keyset.after::<String>(page)?.unwrap_or_default();
    let sql = format!("{} AND id > $2 ORDER BY id LIMIT $3", select(kind));
    let rows = tx
        .query(
            "list records",
            &sql,
            &[
                (&owner, Type::TEXT),
                (&after, Type::TEXT),
                (&i64::from(page.limit.get() + 1), Type::INT8),
            ],
        )
        .await?;
    let items = rows.iter().map(record).collect::<StorageResult<Vec<_>>>()?;
    Ok(keyset.page(items, page.limit, |r| r.id.clone()))
}

/// Tombstone one live row picked by `key_columns` (digests) and stamp it; `false`: none.
async fn tombstone(
    tx: &mut Tx,
    owner: &str,
    table: &str,
    keys: &[(&str, &str)],
) -> StorageResult<bool> {
    let picked = keys
        .iter()
        .enumerate()
        .map(|(i, (column, _))| format!("{column}_k = name_key(${})", i + 2))
        .collect::<Vec<_>>()
        .join(" AND ");
    let mut params: Vec<(&(dyn tokio_postgres::types::ToSql + Sync), Type)> =
        vec![(&owner, Type::TEXT)];
    params.extend(keys.iter().map(|(_, value)| {
        (
            value as &(dyn tokio_postgres::types::ToSql + Sync),
            Type::TEXT,
        )
    }));
    let sql =
        format!("SELECT 1 FROM {table} WHERE owner_id = $1 AND {picked} AND deleted_at IS NULL");
    if tx.opt("look for a row", &sql, &params).await?.is_none() {
        return Ok(false);
    }
    let stamp = stamp(tx, owner).await?;
    let (seq, at) = (bigint(stamp.change_seq), stamp.updated_at.get());
    let n = keys.len() + 2;
    let sql = format!(
        "UPDATE {table} SET json = 'null', change_seq = ${n}, updated_at = ${m}, \
         deleted_at = ${m} WHERE owner_id = $1 AND {picked}",
        m = n + 1
    );
    params.push((&seq, Type::INT8));
    params.push((&at, Type::INT8));
    let n = tx.exec("delete a row", &sql, &params).await?;
    tx.wrote(n)?;
    Ok(true)
}

#[async_trait]
impl RecordPort for PostgresStorage {
    async fn put_record(
        &self,
        owner: &Owner,
        kind: RecordKind,
        key: RecordKey,
        json: Value,
    ) -> StorageResult<Stamp> {
        checks::json(&json)?;
        let owner = owner.as_str();
        transact!(self, Mode::Write(owner), |tx| put_record(
            &mut tx, owner, kind, &key, &json
        )
        .await)
    }

    async fn get_record(
        &self,
        owner: &Owner,
        kind: RecordKind,
        id: &Id,
    ) -> StorageResult<Option<Record>> {
        let owner = owner.as_str();
        transact!(self, Mode::Read(owner), |tx| get_record(
            &mut tx,
            owner,
            kind,
            id.as_str()
        )
        .await)
    }

    async fn list_records(
        &self,
        owner: &Owner,
        kind: RecordKind,
        page: PageRequest,
    ) -> StorageResult<Page<Record>> {
        let op = match kind {
            RecordKind::Skills => "skills.list",
            RecordKind::Lessons => "lessons.list",
            RecordKind::Memory => "memory.list",
        };
        let keyset = Keyset::new(op, Some(owner), &());
        let owner = owner.as_str();
        transact!(self, Mode::Read(owner), |tx| list_records(
            &mut tx, &keyset, owner, kind, &page
        )
        .await)
    }

    async fn delete_record(&self, owner: &Owner, kind: RecordKind, id: &Id) -> StorageResult<bool> {
        let owner = owner.as_str();
        let id = id.as_str();
        transact!(self, Mode::Write(owner), |tx| async {
            let gone = tombstone(&mut tx, owner, kind.table(), &[("id", id)]).await?;
            if gone {
                tx.notice(notice_kind(kind), NoticeOp::Delete, id);
            }
            Ok(gone)
        }
        .await)
    }
}

// ---- settings

const SETTING: &str = "SELECT key, json::text, legacy_key, change_seq, updated_at FROM kv \
     WHERE owner_id = $1 AND ns_k = name_key($2) AND deleted_at IS NULL";

fn setting(row: &Row) -> StorageResult<Setting> {
    let record = record(row)?;
    Ok(Setting {
        key: record.id,
        json: record.json,
        legacy_key: record.legacy_key,
        change_seq: record.change_seq,
        updated_at: record.updated_at,
    })
}

async fn put_setting(
    tx: &mut Tx,
    owner: &str,
    ns: &str,
    key: &RecordKey,
    json: &Value,
) -> StorageResult<Stamp> {
    let id = key.id().as_str();
    let json = json_text(json)?;
    let stamp = stamp(tx, owner).await?;
    let n = tx
        .exec(
            "write a setting",
            "INSERT INTO kv AS r (owner_id, ns, key, json, legacy_key, change_seq, updated_at) \
             VALUES ($1, $2, $3, $4::text::json, $5, $6, $7) \
             ON CONFLICT (owner_id, ns_k, key_k) DO UPDATE SET json = EXCLUDED.json, \
             legacy_key = COALESCE(EXCLUDED.legacy_key, r.legacy_key), \
             change_seq = EXCLUDED.change_seq, updated_at = EXCLUDED.updated_at, \
             deleted_at = NULL",
            &[
                (&owner, Type::TEXT),
                (&ns, Type::TEXT),
                (&id, Type::TEXT),
                (&json, Type::TEXT),
                (&key.legacy().map(enc).as_deref(), Type::TEXT),
                (&bigint(stamp.change_seq), Type::INT8),
                (&stamp.updated_at.get(), Type::INT8),
            ],
        )
        .await?;
    tx.wrote(n)?;
    tx.notices
        .push(Notice::new(NoticeKind::Kv, NoticeOp::Put, id).in_namespace(ns));
    Ok(stamp)
}

async fn get_setting(
    tx: &mut Tx,
    owner: &str,
    ns: &str,
    key: &str,
) -> StorageResult<Option<Setting>> {
    let sql = format!("{SETTING} AND key_k = name_key($3)");
    let row = tx
        .opt(
            "read a setting",
            &sql,
            &[(&owner, Type::TEXT), (&ns, Type::TEXT), (&key, Type::TEXT)],
        )
        .await?;
    row.as_ref().map(setting).transpose()
}

async fn list_settings(
    tx: &mut Tx,
    keyset: &Keyset,
    owner: &str,
    ns: &str,
    prefix: &str,
    page: &PageRequest,
) -> StorageResult<Page<Setting>> {
    let after = keyset.after::<String>(page)?.unwrap_or_default();
    let sql = format!("{SETTING} AND starts_with(key, $3) AND key > $4 ORDER BY key LIMIT $5");
    let rows = tx
        .query(
            "list settings",
            &sql,
            &[
                (&owner, Type::TEXT),
                (&ns, Type::TEXT),
                (&enc(prefix).as_ref(), Type::TEXT),
                (&after, Type::TEXT),
                (&i64::from(page.limit.get() + 1), Type::INT8),
            ],
        )
        .await?;
    let items = rows
        .iter()
        .map(setting)
        .collect::<StorageResult<Vec<_>>>()?;
    Ok(keyset.page(items, page.limit, |s| s.key.clone()))
}

#[async_trait]
impl SettingsPort for PostgresStorage {
    async fn put_setting(
        &self,
        owner: &Owner,
        ns: &Ns,
        key: RecordKey,
        json: Value,
    ) -> StorageResult<Stamp> {
        checks::json(&json)?;
        let owner = owner.as_str();
        transact!(self, Mode::Write(owner), |tx| put_setting(
            &mut tx,
            owner,
            ns.as_str(),
            &key,
            &json
        )
        .await)
    }

    async fn get_setting(
        &self,
        owner: &Owner,
        ns: &Ns,
        key: &Id,
    ) -> StorageResult<Option<Setting>> {
        let owner = owner.as_str();
        transact!(self, Mode::Read(owner), |tx| get_setting(
            &mut tx,
            owner,
            ns.as_str(),
            key.as_str()
        )
        .await)
    }

    async fn list_settings(
        &self,
        owner: &Owner,
        ns: &Ns,
        prefix: &str,
        page: PageRequest,
    ) -> StorageResult<Page<Setting>> {
        let keyset = Keyset::new("kv.list", Some(owner), &(ns, prefix));
        let owner = owner.as_str();
        transact!(self, Mode::Read(owner), |tx| list_settings(
            &mut tx,
            &keyset,
            owner,
            ns.as_str(),
            prefix,
            &page
        )
        .await)
    }

    async fn delete_setting(&self, owner: &Owner, ns: &Ns, key: &Id) -> StorageResult<bool> {
        let owner = owner.as_str();
        let (ns, key) = (ns.as_str(), key.as_str());
        transact!(self, Mode::Write(owner), |tx| async {
            let gone = tombstone(&mut tx, owner, "kv", &[("ns", ns), ("key", key)]).await?;
            if gone {
                tx.notices
                    .push(Notice::new(NoticeKind::Kv, NoticeOp::Delete, key).in_namespace(ns));
            }
            Ok(gone)
        }
        .await)
    }
}
