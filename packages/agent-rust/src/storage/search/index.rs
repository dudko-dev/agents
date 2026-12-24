//! The ranking: BM25F over two fields of each piece - its body and its title (the file's path or
//! the chat's title, and the heading above the piece) - merged with the ranking by meaning when a
//! query brings a vector. In memory; `fixtures/search/search.json` is the contract of the order.

use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap, HashSet};

use super::meaning;
use super::pieces::{Piece, TextFormat, cut_file, cut_message};
use super::words::{expands_as_prefix, query_terms, tokenize};
use crate::storage::DocKind;

const K1: f64 = 1.2;
const BODY_B: f64 = 0.75;
const TITLE_B: f64 = 0.5;
const BODY_WEIGHT: f64 = 1.0;
const TITLE_WEIGHT: f64 = 2.5;
/// Reciprocal rank fusion: each list adds `1 / (FUSION_K + rank)`.
const FUSION_K: f64 = 60.0;
/// A query word also matches at most this many of the words it begins, at this weight.
const MAX_PREFIX_TERMS: usize = 24;
const PREFIX_WEIGHT: f64 = 0.5;
/// Results in all, and of one document.
const MAX_HITS: usize = 20;
const HITS_PER_DOC: usize = 3;
const DEFAULT_HITS: usize = 8;

/// A message of a chat, as the index takes it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Said {
    /// Its place in the chat.
    pub index: u32,
    /// `user` or `assistant`.
    pub role: String,
    pub text: String,
}

/// What a document is made of.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Content {
    File {
        path: String,
        format: TextFormat,
        text: String,
    },
    Chat {
        title: String,
        messages: Vec<Said>,
    },
}

/// What to search for.
#[derive(Clone, Debug, PartialEq)]
pub struct Query {
    /// Files or chats; a result is never of the other kind.
    pub kind: DocKind,
    pub text: String,
    /// At least 1, at most 20.
    pub limit: usize,
    /// Files only: only paths under these folders, or these files.
    pub paths: Vec<String>,
    /// Keys of documents left out (the current chat).
    pub exclude: Vec<String>,
    /// The query's vector: a second ranking beside the words'.
    pub meaning: Option<Meaning>,
}

impl Query {
    pub fn new(kind: DocKind, text: impl Into<String>) -> Self {
        Self {
            kind,
            text: text.into(),
            limit: DEFAULT_HITS,
            paths: Vec::new(),
            exclude: Vec::new(),
            meaning: None,
        }
    }
}

/// A query's vector, of the model that made the pieces' vectors (of another one it is ignored).
#[derive(Clone, Debug, PartialEq)]
pub struct Meaning {
    pub model: String,
    pub vector: Vec<f64>,
}

/// One result: a piece of a document.
#[derive(Clone, Debug, PartialEq)]
pub struct Hit {
    /// The document's key, and the piece's place in it.
    pub doc: String,
    pub n: u32,
    /// The lines of the file (or of the message) the piece covers, 1-based, inclusive.
    pub from: u32,
    pub to: u32,
    pub heading: String,
    pub text: String,
    /// A chat's piece: the message's place and who said it.
    pub message: Option<u32>,
    pub role: Option<String>,
    /// To two places for words alone, four when meaning ranked too.
    pub score: f64,
    /// None of the query's words is in it: found by meaning.
    pub by_meaning_only: bool,
}

/// A piece with what the ranking needs of it, ready to be put in (from a text, or as a store
/// kept it).
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Entry {
    pub piece: Piece,
    pub message: Option<u32>,
    pub role: Option<String>,
    /// The body's words, each once in the order first seen, and how often each occurs.
    pub words: Vec<(String, u32)>,
    pub text_hash: String,
}

impl Entry {
    fn new(piece: Piece, message: Option<u32>, role: Option<String>) -> Self {
        let mut words: Vec<(String, u32)> = Vec::new();
        let mut places: HashMap<String, usize> = HashMap::new();
        for word in tokenize(&piece.text) {
            match places.get(&word) {
                Some(&at) => words[at].1 += 1,
                None => {
                    places.insert(word.clone(), words.len());
                    words.push((word, 1));
                }
            }
        }
        let text_hash = meaning::text_hash(&piece.text);
        Self {
            piece,
            message,
            role,
            words,
            text_hash,
        }
    }
}

/// A document cut and counted.
pub(super) fn prepare(content: &Content) -> (DocKind, String, Vec<Entry>) {
    match content {
        Content::File { path, format, text } => (
            DocKind::File,
            path.clone(),
            cut_file(text, *format)
                .into_iter()
                .map(|piece| Entry::new(piece, None, None))
                .collect(),
        ),
        Content::Chat { title, messages } => (
            DocKind::Chat,
            title.clone(),
            messages
                .iter()
                .flat_map(|said| {
                    cut_message(&said.text)
                        .into_iter()
                        .map(|piece| Entry::new(piece, Some(said.index), Some(said.role.clone())))
                })
                .collect(),
        ),
    }
}

/// The title field's words of a document: a path without its extension, its parts as words.
fn title_words(kind: DocKind, title: &str) -> Vec<String> {
    if kind == DocKind::Chat {
        return tokenize(title);
    }
    let stem = match title.rfind('.') {
        Some(dot) if dot + 1 < title.len() && !title[dot + 1..].contains('/') => &title[..dot],
        _ => title,
    };
    tokenize(stem)
}

/// Text in the order JavaScript compares it, by UTF-16 units: the web app's order of words and
/// of ids, which the fixtures hold.
fn utf16_order(a: &str, b: &str) -> Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct Word(String);

impl Ord for Word {
    fn cmp(&self, other: &Self) -> Ordering {
        utf16_order(&self.0, &other.0)
    }
}

impl PartialOrd for Word {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

/// A piece's score for a query.
#[derive(Clone, Debug)]
pub(super) struct Scored {
    pub id: String,
    pub score: f64,
}

impl Scored {
    /// Higher scores first; equal ones by the piece's id (`…#1`, `…#10`, `…#2`).
    pub fn best_first(a: &Scored, b: &Scored) -> Ordering {
        b.score
            .total_cmp(&a.score)
            .then_with(|| utf16_order(&a.id, &b.id))
    }
}

struct Slot {
    doc: String,
    n: u32,
    entry: Entry,
    /// Words of the body, with repeats.
    length: u32,
    title: HashMap<String, u32>,
    title_length: u32,
}

struct Document {
    kind: DocKind,
    title: String,
    ids: Vec<String>,
}

#[derive(Clone, Copy, Default)]
struct Times {
    body: u32,
    title: u32,
}

/// The pieces of documents and the postings of their words.
#[derive(Default)]
pub struct SearchIndex {
    slots: HashMap<String, Slot>,
    docs: HashMap<String, Document>,
    postings: BTreeMap<Word, HashMap<String, Times>>,
    body_total: u64,
    title_total: u64,
    /// The model the vectors are of, and the vectors by the hash of their text.
    model: Option<String>,
    vectors: HashMap<String, Vec<f32>>,
}

impl SearchIndex {
    pub fn new() -> Self {
        Self::default()
    }

    /// Index a document, in place of what its key had.
    pub fn put(&mut self, key: &str, content: &Content) {
        let (kind, title, entries) = prepare(content);
        self.insert(key, kind, title, entries);
    }

    pub(super) fn insert(&mut self, key: &str, kind: DocKind, title: String, entries: Vec<Entry>) {
        self.remove(key);
        let of_title = title_words(kind, &title);
        let mut ids = Vec::with_capacity(entries.len());
        for (n, entry) in entries.into_iter().enumerate() {
            let id = format!("{key}#{n}");
            let mut words = of_title.clone();
            if !entry.piece.heading.is_empty() {
                words.extend(tokenize(&entry.piece.heading));
            }
            let title_length = words.len() as u32;
            let mut in_title = HashMap::new();
            for word in words {
                *in_title.entry(word).or_insert(0) += 1;
            }
            let length = entry.words.iter().map(|(_, times)| times).sum();
            for (word, times) in &entry.words {
                self.posting(word, &id).body += times;
            }
            for (word, times) in &in_title {
                self.posting(word, &id).title += times;
            }
            self.body_total += u64::from(length);
            self.title_total += u64::from(title_length);
            self.slots.insert(
                id.clone(),
                Slot {
                    doc: key.to_string(),
                    n: n as u32,
                    entry,
                    length,
                    title: in_title,
                    title_length,
                },
            );
            ids.push(id);
        }
        self.docs
            .insert(key.to_string(), Document { kind, title, ids });
    }

    fn posting(&mut self, word: &str, id: &str) -> &mut Times {
        self.postings
            .entry(Word(word.to_string()))
            .or_default()
            .entry(id.to_string())
            .or_default()
    }

    /// Take a document out.
    pub fn remove(&mut self, key: &str) {
        let Some(doc) = self.docs.remove(key) else {
            return;
        };
        for id in doc.ids {
            let Some(slot) = self.slots.remove(&id) else {
                continue;
            };
            self.body_total -= u64::from(slot.length);
            self.title_total -= u64::from(slot.title_length);
            let words = slot.entry.words.iter().map(|(word, _)| word);
            for word in words.chain(slot.title.keys()) {
                let word = Word(word.clone());
                if let Some(list) = self.postings.get_mut(&word) {
                    list.remove(&id);
                    if list.is_empty() {
                        self.postings.remove(&word);
                    }
                }
            }
        }
    }

    /// The documents held.
    pub fn contains(&self, key: &str) -> bool {
        self.docs.contains_key(key)
    }

    /// The pieces held, of all documents.
    pub fn len(&self) -> usize {
        self.slots.len()
    }

    pub fn is_empty(&self) -> bool {
        self.slots.is_empty()
    }

    /// The model the held vectors are of.
    pub fn model(&self) -> Option<&str> {
        self.model.as_deref()
    }

    /// Say which model the vectors are of; another one than before empties them.
    pub fn set_model(&mut self, model: Option<&str>) {
        if self.model.as_deref() != model {
            self.vectors.clear();
            self.model = model.map(str::to_string);
        }
    }

    /// Keep the vector (unit length, see [`meaning::unit_vector`]) of a text of the current
    /// model, by the text's hash.
    pub fn add_vector(&mut self, text_hash: impl Into<String>, vector: Vec<f32>) {
        if self.model.is_some() {
            self.vectors.insert(text_hash.into(), vector);
        }
    }

    /// Texts that have no vector yet, each hash once: at most `max` of `(hash, text)`.
    pub fn without_vector(&self, max: usize) -> Vec<(&str, &str)> {
        let mut ids: Vec<&String> = self.slots.keys().collect();
        ids.sort_by(|a, b| utf16_order(a, b));
        let mut seen = HashSet::new();
        ids.into_iter()
            .map(|id| &self.slots[id].entry)
            .filter(|e| !self.vectors.contains_key(&e.text_hash) && seen.insert(&e.text_hash))
            .map(|e| (e.text_hash.as_str(), e.piece.text.as_str()))
            .take(max)
            .collect()
    }

    /// Forget the vectors of texts no longer held.
    pub(super) fn drop_unheld_vectors(&mut self) {
        let held: HashSet<&str> = self
            .slots
            .values()
            .map(|slot| slot.entry.text_hash.as_str())
            .collect();
        self.vectors.retain(|hash, _| held.contains(hash.as_str()));
    }

    /// The hashes of every text held. A piece another writer left without one has no vector.
    pub(super) fn hashes(&self) -> HashSet<&str> {
        self.slots
            .values()
            .map(|slot| slot.entry.text_hash.as_str())
            .filter(|hash| !hash.is_empty())
            .collect()
    }

    /// The words of the index that begin with `prefix` (not `prefix` itself), in order.
    fn prefixed(&self, prefix: &str) -> impl Iterator<Item = &str> {
        self.postings
            .range(Word(prefix.to_string())..)
            .map(|(word, _)| word.0.as_str())
            .take_while(move |word| word.starts_with(prefix))
            .filter(move |word| *word != prefix)
            .take(MAX_PREFIX_TERMS)
    }

    /// BM25F over the pieces `accept` lets through, best first. How rare a word is and how long a
    /// piece is are judged over everything held, whatever is accepted.
    fn by_words(&self, terms: &[String], accept: impl Fn(&Slot) -> bool) -> Vec<Scored> {
        let count = self.slots.len();
        if count == 0 || terms.is_empty() {
            return Vec::new();
        }
        let n = count as f64;
        let average = |total: u64| {
            let average = total as f64 / n;
            if average > 0.0 { average } else { 1.0 }
        };
        let (average_body, average_title) = (average(self.body_total), average(self.title_total));
        // The words in the order they are added to a score: each query word, then the words it
        // begins. Exact ties depend on that order.
        let mut weighted: Vec<(&str, f64)> = Vec::new();
        let mut places: HashMap<&str, usize> = HashMap::new();
        for term in terms {
            match places.get(term.as_str()) {
                Some(&at) => weighted[at].1 = 1.0,
                None => {
                    places.insert(term, weighted.len());
                    weighted.push((term, 1.0));
                }
            }
            if expands_as_prefix(term) {
                for longer in self.prefixed(term) {
                    if !places.contains_key(longer) {
                        places.insert(longer, weighted.len());
                        weighted.push((longer, PREFIX_WEIGHT));
                    }
                }
            }
        }
        let mut scores: HashMap<&str, f64> = HashMap::new();
        for (word, weight) in weighted {
            let Some(list) = self.postings.get(&Word(word.to_string())) else {
                continue;
            };
            let with = list.len() as f64;
            let rarity = (1.0 + (n - with + 0.5) / (with + 0.5)).ln();
            for (id, times) in list {
                let slot = &self.slots[id];
                if !accept(slot) {
                    continue;
                }
                let body = f64::from(times.body)
                    / (1.0 - BODY_B + (BODY_B * f64::from(slot.length)) / average_body);
                let title = f64::from(times.title)
                    / (1.0 - TITLE_B + (TITLE_B * f64::from(slot.title_length)) / average_title);
                let f = BODY_WEIGHT * body + TITLE_WEIGHT * title;
                *scores.entry(id).or_insert(0.0) += weight * rarity * ((f * (K1 + 1.0)) / (K1 + f));
            }
        }
        let mut ranked: Vec<Scored> = scores
            .into_iter()
            .map(|(id, score)| Scored {
                id: id.to_string(),
                score,
            })
            .collect();
        ranked.sort_by(Scored::best_first);
        ranked
    }

    /// The pieces close enough to the query's vector.
    fn by_meaning(&self, asked: &Meaning, accept: impl Fn(&Slot) -> bool) -> Vec<Scored> {
        let Some(model) = self.model.as_deref().filter(|model| *model == asked.model) else {
            return Vec::new();
        };
        let Some(query) = meaning::unit_vector(&asked.vector) else {
            return Vec::new();
        };
        let scored = self
            .slots
            .iter()
            .filter(|(_, slot)| accept(slot))
            .filter_map(|(id, slot)| {
                let vector = self.vectors.get(&slot.entry.text_hash)?;
                (vector.len() == query.len()).then(|| Scored {
                    id: id.clone(),
                    score: meaning::cosine(&query, vector),
                })
            })
            .collect();
        meaning::cut(scored, meaning::semantic_floor(model))
    }

    /// The best pieces for a query.
    pub fn search(&self, query: &Query) -> Vec<Hit> {
        let terms = query_terms(&query.text);
        let folders: Vec<String> = query
            .paths
            .iter()
            .map(|path| format!("{}/", path.trim_end_matches('/')))
            .collect();
        let accept = |slot: &Slot| {
            let doc = &self.docs[&slot.doc];
            if doc.kind != query.kind || query.exclude.contains(&slot.doc) {
                return false;
            }
            folders.is_empty()
                || folders.iter().any(|folder| {
                    folder == "/"
                        || doc.title.starts_with(folder.as_str())
                        // The file itself.
                        || folder.strip_suffix('/') == Some(doc.title.as_str())
                })
        };
        let words = self.by_words(&terms, accept);
        let meant = query
            .meaning
            .as_ref()
            .map_or_else(Vec::new, |asked| self.by_meaning(asked, accept));
        let with_words: HashSet<String> = words.iter().map(|s| s.id.clone()).collect();
        let by_meaning_too = !meant.is_empty();
        let ranked = fuse(words, meant);
        let limit = query.limit.clamp(1, MAX_HITS);
        let mut of_doc: HashMap<&str, usize> = HashMap::new();
        let mut hits = Vec::new();
        for s in &ranked {
            if hits.len() >= limit {
                break;
            }
            let slot = &self.slots[&s.id];
            let taken = of_doc.entry(&slot.doc).or_insert(0);
            if *taken >= HITS_PER_DOC {
                continue;
            }
            *taken += 1;
            let places = if by_meaning_too { 10_000.0 } else { 100.0 };
            hits.push(Hit {
                doc: slot.doc.clone(),
                n: slot.n,
                from: slot.entry.piece.from,
                to: slot.entry.piece.to,
                heading: slot.entry.piece.heading.clone(),
                text: slot.entry.piece.text.clone(),
                message: slot.entry.message,
                role: slot.entry.role.clone(),
                score: (s.score * places).round() / places,
                by_meaning_only: by_meaning_too && !with_words.contains(&s.id),
            });
        }
        hits
    }
}

/// Two rankings of the same pieces joined by reciprocal rank fusion. With one list empty the
/// other comes back as it is, its scores kept.
fn fuse(words: Vec<Scored>, meant: Vec<Scored>) -> Vec<Scored> {
    if meant.is_empty() {
        return words;
    }
    if words.is_empty() {
        return meant;
    }
    let mut fused: HashMap<String, f64> = HashMap::new();
    for list in [words, meant] {
        for (i, s) in list.into_iter().enumerate() {
            *fused.entry(s.id).or_insert(0.0) += 1.0 / (FUSION_K + i as f64 + 1.0);
        }
    }
    let mut ranked: Vec<Scored> = fused
        .into_iter()
        .map(|(id, score)| Scored { id, score })
        .collect();
    ranked.sort_by(Scored::best_first);
    ranked
}
