//! Keyset cursors: a page says where the next one starts by the sort key of its last item, and a
//! cursor only works with the operation, the owner and the arguments that gave it.

use super::error::{ErrorCode, StorageError, StorageResult};
use super::types::{Limit, Owner, Page, PageRequest};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::Serialize;
use serde::de::DeserializeOwned;
use sha2::{Digest, Sha256};
use std::fmt::Write;

/// One list operation asked one way.
///
/// A backend reads the key the cursor holds ([`Keyset::after`]), selects the items strictly after
/// it in the list's order - at most `limit + 1` of them - and hands them to [`Keyset::page`].
#[derive(Clone, Debug)]
pub struct Keyset {
    op: &'static str,
    binding: String,
}

impl Keyset {
    /// `op` is the contract's operation; `args` is every argument that selects what is listed
    /// (the chat, the namespace, the prefix...) - not the page's own. `owner` is `None` only for
    /// an operation over all owners.
    pub fn new(op: &'static str, owner: Option<&Owner>, args: &impl Serialize) -> Self {
        let bound =
            serde_json::to_string(&(op, owner.map(Owner::as_str), args)).unwrap_or_default();
        let mut binding = String::new();
        for b in &Sha256::digest(bound.as_bytes())[..8] {
            let _ = write!(binding, "{b:02x}");
        }
        Self { op, binding }
    }

    fn refused() -> StorageError {
        StorageError::new(
            ErrorCode::InvalidCursor,
            "the cursor is not one these arguments gave",
        )
    }

    /// The sort key the page starts after (`None`: the first page).
    pub fn after<K: DeserializeOwned>(&self, page: &PageRequest) -> StorageResult<Option<K>> {
        let Some(cursor) = &page.cursor else {
            return Ok(None);
        };
        let bytes = URL_SAFE_NO_PAD
            .decode(cursor)
            .map_err(|_| Self::refused())?;
        let (op, binding, key): (String, String, K) =
            serde_json::from_slice(&bytes).map_err(|_| Self::refused())?;
        if op != self.op || binding != self.binding {
            return Err(Self::refused());
        }
        Ok(Some(key))
    }

    /// The cursor that starts after the item with this sort key.
    pub fn cursor(&self, key: &impl Serialize) -> String {
        let text = serde_json::to_string(&(self.op, &self.binding, key)).unwrap_or_default();
        URL_SAFE_NO_PAD.encode(text)
    }

    /// The page of `items`: the ones after the cursor, in the list's order, at most `limit + 1`
    /// (more are dropped here). `key` is an item's sort key.
    pub fn page<T, K: Serialize>(
        &self,
        mut items: Vec<T>,
        limit: Limit,
        key: impl Fn(&T) -> K,
    ) -> Page<T> {
        let limit = limit.get() as usize;
        let more = items.len() > limit;
        items.truncate(limit);
        let next = match items.last() {
            Some(last) if more => Some(self.cursor(&key(last))),
            _ => None,
        };
        Page { items, next }
    }
}
