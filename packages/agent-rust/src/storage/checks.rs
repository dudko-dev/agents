//! The limits of the contract's `spec/ports.json` that the types do not hold. A backend calls the
//! one of an operation before anything else, so that a call is refused the same way everywhere:
//! the [`conformance`](super::conformance) harness leaves these to the backend.
//!
//! A cursor is not here: [`Keyset`](super::Keyset) refuses one it did not give.

use super::error::{StorageError, StorageResult};
use super::types::VectorItem;
use serde_json::Value;

/// The deepest nesting of arrays and objects of a value that is stored.
pub const MAX_DEPTH: usize = 1000;

/// The most hashes of one `vectors.get` or `vectors.delete`.
pub const MAX_HASHES: usize = 500;

fn refuse(why: impl Into<String>) -> StorageResult<()> {
    Err(StorageError::invalid(why))
}

fn filled(what: &str, text: &str) -> StorageResult<()> {
    if text.is_empty() {
        return refuse(format!("{what} is empty"));
    }
    Ok(())
}

/// A value to be stored: nested at most [`MAX_DEPTH`] deep, so that every backend can read it
/// back. Walked without recursion: the value may be far deeper.
pub fn json(value: &Value) -> StorageResult<()> {
    let mut left = vec![(value, 1usize)];
    while let Some((value, depth)) = left.pop() {
        let children: Vec<&Value> = match value {
            Value::Array(items) => items.iter().collect(),
            Value::Object(fields) => fields.values().collect(),
            _ => continue,
        };
        if depth > MAX_DEPTH {
            return refuse(format!(
                "a value nested more than {MAX_DEPTH} deep cannot be stored"
            ));
        }
        left.extend(children.into_iter().map(|child| (child, depth + 1)));
    }
    Ok(())
}

/// `fromSeq` of `session.read` and `fromN` of `runs.journalRead`: places start at 1.
pub fn from_one(what: &str, n: Option<u64>) -> StorageResult<()> {
    if n == Some(0) {
        return refuse(format!("{what} starts at 1"));
    }
    Ok(())
}

/// `session.append`: at least one item.
pub fn appended<T>(items: &[T]) -> StorageResult<()> {
    if items.is_empty() {
        return refuse("items is empty");
    }
    Ok(())
}

/// `vectors.setModel`, and the model `vectors.put` and `vectors.get` name.
pub fn model(model: &str) -> StorageResult<()> {
    filled("model", model)
}

/// `vectors.put`: the model, and at least one vector, each with a hash and a size from 1.
pub fn vectors(name: &str, items: &[VectorItem]) -> StorageResult<()> {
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
pub fn hashes(hashes: &[String]) -> StorageResult<()> {
    hashes.iter().try_for_each(|hash| filled("a hash", hash))
}

/// `vectors.get` and `vectors.delete`: the same, at most [`MAX_HASHES`] of them.
pub fn some_hashes(list: &[String]) -> StorageResult<()> {
    if list.len() > MAX_HASHES {
        return refuse("too many hashes");
    }
    hashes(list)
}

/// `importState.get` and `importState.set`: the name of the older store.
pub fn store_name(store: &str) -> StorageResult<()> {
    filled("a store", store)
}
