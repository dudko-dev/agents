//! The limits of the contract's `spec/ports.json` that no type holds, checked before anything
//! else so that a call is refused the same way here as everywhere.

use crate::storage::{StorageError, StorageResult, VectorItem};

/// The most hashes of one `vectors.get` or `vectors.delete`.
const MAX_HASHES: usize = 500;

fn refuse(why: impl Into<String>) -> StorageResult<()> {
    Err(StorageError::invalid(why))
}

fn filled(what: &str, text: &str) -> StorageResult<()> {
    if text.is_empty() {
        return refuse(format!("{what} is empty"));
    }
    Ok(())
}

/// `fromSeq` of `session.read` and `fromN` of `runs.journalRead`: places start at 1.
pub(super) fn from_one(what: &str, n: Option<u64>) -> StorageResult<()> {
    if n == Some(0) {
        return refuse(format!("{what} starts at 1"));
    }
    Ok(())
}

/// `session.append`: at least one item.
pub(super) fn appended<T>(items: &[T]) -> StorageResult<()> {
    if items.is_empty() {
        return refuse("items is empty");
    }
    Ok(())
}

/// The model of `vectors.setModel`, `vectors.put` and `vectors.get`.
pub(super) fn model(model: &str) -> StorageResult<()> {
    filled("model", model)
}

/// `vectors.put`: the model, and at least one vector, each with a hash and a size from 1.
pub(super) fn vectors(name: &str, items: &[VectorItem]) -> StorageResult<()> {
    model(name)?;
    appended(items)?;
    for item in items {
        filled("textHash", &item.text_hash)?;
        if item.dim == 0 {
            return refuse("dim starts at 1");
        }
    }
    Ok(())
}

/// `vectors.keep`: hashes that name something.
pub(super) fn hashes(list: &[String]) -> StorageResult<()> {
    list.iter().try_for_each(|hash| filled("a hash", hash))
}

/// `vectors.get` and `vectors.delete`: the same, at most [`MAX_HASHES`] of them.
pub(super) fn some_hashes(list: &[String]) -> StorageResult<()> {
    if list.len() > MAX_HASHES {
        return refuse("too many hashes");
    }
    hashes(list)
}

/// `importState.get` and `importState.set`: the name of the older store.
pub(super) fn store_name(store: &str) -> StorageResult<()> {
    filled("a store", store)
}
