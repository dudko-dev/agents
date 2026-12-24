//! Search of files and chats: the words ([`tokenize`], tokenizer id [`TOKENIZER`]), the pieces
//! the index ranks ([`cut_file`], [`cut_message`]), BM25F over them, and the ranking by vectors
//! merged with it ([`SearchIndex`]). The words and the order of results are the storage
//! contract's (`fixtures/search`), so an index made here and a query made by another
//! implementation of it agree.
//!
//! [`SearchIndex`] is the index in memory; [`StoredSearch`] keeps one in a backend's
//! `search.*` and `vectors.*` ports and reads it back.

mod index;
mod meaning;
mod pieces;
mod words;

use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

use serde::{Deserialize, Serialize};

pub use index::{Content, Hit, Meaning, Query, Said, SearchIndex};
pub use meaning::{semantic_floor, text_hash, unit_vector};
pub use pieces::{Piece, TextFormat, cut_file, cut_message};
pub use words::{TOKENIZER, expands_as_prefix, fold, query_terms, tokenize};

use index::{Entry, prepare};

use crate::storage::{
    Chunk, DocKind, Id, Limit, Owner, PageRequest, SearchDocPut, SearchIndexPort, StorageError,
    StorageResult, VectorItem, VectorPort,
};

/// The number of what [`StoredSearch`] keeps: the pieces and the shapes of a document's stamp
/// and a piece's `terms`. A change of either raises it, and every document is made again.
const FORMAT: u32 = 1;

/// A document's `stamp` as kept: what the caller said of its source, and what reading the index
/// back needs without reading the source.
#[derive(Serialize, Deserialize)]
struct Stamp {
    v: u32,
    t: String,
    /// The caller's stamp.
    s: String,
    /// How many pieces the document has.
    n: usize,
    /// The path of a file, the title of a chat.
    title: String,
}

/// A piece's `terms` as kept: everything of it but its text.
#[derive(Serialize, Deserialize)]
struct Terms {
    /// Its first and last line.
    f: u32,
    l: u32,
    h: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    m: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    r: Option<String>,
    /// The body's words, and how often each occurs.
    w: Vec<String>,
    c: Vec<u32>,
}

impl Terms {
    fn of(entry: &Entry) -> Self {
        Self {
            f: entry.piece.from,
            l: entry.piece.to,
            h: entry.piece.heading.clone(),
            m: entry.message,
            r: entry.role.clone(),
            w: entry.words.iter().map(|(word, _)| word.clone()).collect(),
            c: entry.words.iter().map(|(_, times)| *times).collect(),
        }
    }

    /// The piece of a kept row, or none when the row does not add up.
    fn entry(self, text: String, text_hash: String) -> Option<Entry> {
        if self.f < 1 || self.l < self.f || self.w.len() != self.c.len() {
            return None;
        }
        Some(Entry {
            piece: Piece {
                from: self.f,
                to: self.l,
                heading: self.h,
                text,
            },
            message: self.m,
            role: self.r,
            words: self.w.into_iter().zip(self.c).collect(),
            text_hash,
        })
    }
}

/// One owner's search index over a backend: in memory to be searched, and written to the
/// backend's ports as it changes. It is derived data - what is lost or damaged is indexed again
/// from its source.
///
/// One process writes an index at a time: another's writes are seen at the next
/// [`open`](Self::open).
pub struct StoredSearch<B: ?Sized> {
    backend: Arc<B>,
    owner: Owner,
    index: SearchIndex,
    /// Every document kept, with the caller's stamp; none for one that is of another format or
    /// does not add up.
    stamps: BTreeMap<String, Option<String>>,
}

impl<B: SearchIndexPort + VectorPort + ?Sized> StoredSearch<B> {
    /// Read what the backend keeps for `owner`: the documents, their pieces, and the vectors of
    /// the current model.
    pub async fn open(backend: Arc<B>, owner: Owner) -> StorageResult<Self> {
        let mut search = Self {
            backend,
            owner,
            index: SearchIndex::new(),
            stamps: BTreeMap::new(),
        };
        search.read_documents().await?;
        search.read_vectors().await?;
        Ok(search)
    }

    async fn read_documents(&mut self) -> StorageResult<()> {
        let mut docs: HashMap<String, (DocKind, Stamp)> = HashMap::new();
        let mut page = PageRequest::first(Limit::MAX);
        loop {
            let found = self
                .backend
                .list_search_docs(&self.owner, page.clone())
                .await?;
            for doc in found.items {
                let stamp = serde_json::from_str::<Stamp>(&doc.stamp)
                    .ok()
                    .filter(|stamp| stamp.v == FORMAT && stamp.t == TOKENIZER);
                self.stamps.insert(doc.key.clone(), None);
                if let Some(stamp) = stamp {
                    docs.insert(doc.key, (doc.kind, stamp));
                }
            }
            match found.next {
                Some(next) => page.cursor = Some(next),
                None => break,
            }
        }
        // The pieces come by document and place; a row that is not one spoils its document.
        let mut pieces: HashMap<String, Vec<Option<Entry>>> = HashMap::new();
        let mut page = PageRequest::first(Limit::MAX);
        loop {
            let found = self
                .backend
                .list_search_chunks(&self.owner, None, page.clone())
                .await?;
            for row in found.items {
                if !docs.contains_key(&row.doc) {
                    continue;
                }
                let of_doc = pieces.entry(row.doc).or_default();
                let entry = (row.n == of_doc.len() as u64)
                    .then(|| serde_json::from_str::<Terms>(&row.terms).ok())
                    .flatten()
                    .and_then(|terms| terms.entry(row.text, row.text_hash));
                of_doc.push(entry);
            }
            match found.next {
                Some(next) => page.cursor = Some(next),
                None => break,
            }
        }
        for (key, (kind, stamp)) in docs {
            let entries: Option<Vec<Entry>> = pieces
                .remove(&key)
                .unwrap_or_default()
                .into_iter()
                .collect();
            if let Some(entries) = entries.filter(|entries| entries.len() == stamp.n) {
                self.index.insert(&key, kind, stamp.title, entries);
                self.stamps.insert(key, Some(stamp.s));
            }
        }
        Ok(())
    }

    /// Read the current model and its vectors again (after another writer changed them).
    pub async fn read_vectors(&mut self) -> StorageResult<()> {
        self.index.set_model(None);
        let Some(model) = self.backend.vector_model(&self.owner).await? else {
            return Ok(());
        };
        self.index.set_model(Some(&model));
        let mut page = PageRequest::first(Limit::MAX);
        loop {
            let found = self.backend.list_vectors(&self.owner, page.clone()).await?;
            let held = self.index.hashes();
            let kept: Vec<(String, Vec<f32>)> = found
                .items
                .into_iter()
                .filter(|item| held.contains(item.text_hash.as_str()))
                .filter_map(|item| {
                    let vector = from_bytes(&item.vec, item.dim)?;
                    Some((item.text_hash, vector))
                })
                .collect();
            for (hash, vector) in kept {
                self.index.add_vector(hash, vector);
            }
            match found.next {
                Some(next) => page.cursor = Some(next),
                None => return Ok(()),
            }
        }
    }

    /// The index in memory.
    pub fn index(&self) -> &SearchIndex {
        &self.index
    }

    /// Every document kept, by key, with the stamp it was put with. None: kept by another format
    /// or damaged - it is not searched; put it again, or remove it.
    pub fn documents(&self) -> impl Iterator<Item = (&str, Option<&str>)> {
        self.stamps
            .iter()
            .map(|(key, stamp)| (key.as_str(), stamp.as_deref()))
    }

    /// The stamp a document was put with: a source whose stamp is the same needs no new put.
    pub fn stamp(&self, key: &str) -> Option<&str> {
        self.stamps.get(key)?.as_deref()
    }

    /// Index a document, in place of what its key had. `stamp` says what state of its source
    /// this is.
    pub async fn put(&mut self, key: Id, stamp: &str, content: &Content) -> StorageResult<()> {
        let (kind, title, entries) = prepare(content);
        let as_json = |e: serde_json::Error| StorageError::internal(e.to_string());
        let kept = Stamp {
            v: FORMAT,
            t: TOKENIZER.to_string(),
            s: stamp.to_string(),
            n: entries.len(),
            title: title.clone(),
        };
        let chunks = entries
            .iter()
            .map(|entry| {
                Ok(Chunk {
                    text: entry.piece.text.clone(),
                    terms: serde_json::to_string(&Terms::of(entry)).map_err(as_json)?,
                    text_hash: entry.text_hash.clone(),
                })
            })
            .collect::<StorageResult<Vec<_>>>()?;
        let doc = SearchDocPut {
            key: key.clone(),
            kind,
            stamp: serde_json::to_string(&kept).map_err(as_json)?,
            chunks,
        };
        // The backend first: what it refused is not in memory either.
        self.backend.put_search_doc(&self.owner, doc).await?;
        self.index.insert(key.as_str(), kind, title, entries);
        self.stamps
            .insert(key.as_str().to_string(), Some(stamp.to_string()));
        Ok(())
    }

    /// Take a document out; `false` when there was none.
    pub async fn remove(&mut self, key: &Id) -> StorageResult<bool> {
        let was = self.backend.delete_search_doc(&self.owner, key).await?;
        self.index.remove(key.as_str());
        self.stamps.remove(key.as_str());
        Ok(was)
    }

    /// Make `model` the one of the vectors; another one than before empties them.
    pub async fn set_model(&mut self, model: &str) -> StorageResult<()> {
        self.backend.set_vector_model(&self.owner, model).await?;
        if self.index.model() != Some(model) {
            self.read_vectors().await?;
        }
        Ok(())
    }

    /// Keep the vectors of texts (by [`text_hash`]; see [`SearchIndex::without_vector`]), made
    /// by the current model. They are kept at unit length; one that is no vector is left out.
    /// Answers how many were written.
    pub async fn put_vectors(
        &mut self,
        model: &str,
        vectors: Vec<(String, Vec<f64>)>,
    ) -> StorageResult<u64> {
        let units: Vec<(String, Vec<f32>)> = vectors
            .into_iter()
            .filter_map(|(hash, values)| Some((hash, unit_vector(&values)?)))
            .collect();
        if units.is_empty() {
            return Ok(0);
        }
        let items = units
            .iter()
            .map(|(hash, vector)| VectorItem {
                text_hash: hash.clone(),
                dim: vector.len() as u32,
                vec: vector.iter().flat_map(|x| x.to_le_bytes()).collect(),
            })
            .collect();
        let written = self.backend.put_vectors(&self.owner, model, items).await?;
        self.index.set_model(Some(model));
        for (hash, vector) in units {
            self.index.add_vector(hash, vector);
        }
        Ok(written)
    }

    /// Drop the kept vectors of texts the index no longer holds; answers how many.
    pub async fn prune_vectors(&mut self) -> StorageResult<u64> {
        let hashes = self
            .index
            .hashes()
            .into_iter()
            .map(str::to_string)
            .collect();
        self.backend.keep_vectors(&self.owner, hashes).await
    }

    /// The best pieces for a query.
    pub fn search(&self, query: &Query) -> Vec<Hit> {
        self.index.search(query)
    }
}

/// A kept vector's numbers: `dim` little-endian float32.
fn from_bytes(bytes: &[u8], dim: u32) -> Option<Vec<f32>> {
    if dim == 0 || bytes.len() as u64 != u64::from(dim) * 4 {
        return None;
    }
    Some(
        bytes
            .chunks_exact(4)
            .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            .collect(),
    )
}
