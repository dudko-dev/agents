//! Search against the storage contract's fixtures (`agent-protocol/storage/fixtures/search`):
//! the words of a text, the pieces of a file, and the order of results - searched in memory,
//! and again after the index is read back from a store.

#[cfg(feature = "storage-postgres")]
mod pg_support;

use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;

use dudko_agent::storage::conformance::ConformanceBackend as _;
use dudko_agent::storage::search::{
    Content, Hit, Meaning, Query, Said, SearchIndex, StoredSearch, TextFormat, cut_file,
    cut_message, expands_as_prefix, fold, query_terms, text_hash, tokenize, unit_vector,
};
use dudko_agent::storage::{
    Chunk, DocKind, Id, Limit, MemoryStorage, Owner, PageRequest, SearchDocPut, SearchIndexPort,
    VectorPort,
};
use serde_json::{Value, json};

fn fixture(name: &str) -> Value {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../agent-protocol/storage/fixtures/search")
        .join(name);
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn list<'a>(value: &'a Value, key: &str) -> &'a Vec<Value> {
    value[key]
        .as_array()
        .unwrap_or_else(|| panic!("no {key} in {value}"))
}

fn text(value: &Value) -> &str {
    value
        .as_str()
        .unwrap_or_else(|| panic!("not text: {value}"))
}

fn strings(value: &Value) -> Vec<String> {
    value
        .as_array()
        .map(|items| items.iter().map(|v| text(v).to_string()).collect())
        .unwrap_or_default()
}

fn format(name: &str) -> TextFormat {
    match name {
        "markdown" => TextFormat::Markdown,
        "csv" => TextFormat::Csv,
        "html" => TextFormat::Html,
        "json" => TextFormat::Json,
        "text" => TextFormat::Text,
        other => panic!("a format this test does not know: {other}"),
    }
}

#[test]
fn words_of_the_contract() {
    let fixture = fixture("words.json");
    for case in list(&fixture, "words") {
        let input = text(&case["text"]);
        assert_eq!(fold(input), text(&case["folded"]), "fold of {input:?}");
        assert_eq!(
            tokenize(input),
            strings(&case["tokens"]),
            "words of {input:?}"
        );
    }
    for case in list(&fixture, "queries") {
        let query = text(&case["query"]);
        assert_eq!(
            query_terms(query),
            strings(&case["terms"]),
            "query {query:?}"
        );
    }
    for case in list(&fixture, "prefix") {
        let term = text(&case["term"]);
        assert_eq!(
            expands_as_prefix(term),
            case["expands"].as_bool().unwrap(),
            "prefix of {term:?}"
        );
    }
}

#[test]
fn pieces_of_the_contract() {
    let fixture = fixture("chunks.json");
    for case in list(&fixture, "cases") {
        let got: Vec<Value> = match case.get("messages") {
            Some(messages) => messages
                .as_array()
                .unwrap()
                .iter()
                .flat_map(|m| {
                    cut_message(text(&m["text"])).into_iter().map(|p| {
                        json!({"from": p.from, "to": p.to, "heading": p.heading, "text": p.text,
                            "message": m["index"], "role": m["role"]})
                    })
                })
                .collect(),
            None => cut_file(text(&case["text"]), format(text(&case["format"])))
                .into_iter()
                .map(|p| json!({"from": p.from, "to": p.to, "heading": p.heading, "text": p.text}))
                .collect(),
        };
        assert_eq!(&got, list(case, "chunks"), "{}", case["name"]);
    }
}

fn content(doc: &Value) -> Content {
    match text(&doc["kind"]) {
        "file" => Content::File {
            path: text(&doc["path"]).to_string(),
            format: format(text(&doc["format"])),
            text: text(&doc["text"]).to_string(),
        },
        _ => Content::Chat {
            title: text(&doc["title"]).to_string(),
            messages: list(doc, "messages")
                .iter()
                .map(|m| Said {
                    index: m["index"].as_u64().unwrap() as u32,
                    role: text(&m["role"]).to_string(),
                    text: text(&m["text"]).to_string(),
                })
                .collect(),
        },
    }
}

/// Every piece's id (`<key>#<n>`) and the hash its vector is kept by.
fn hashes(docs: &[Value]) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for doc in docs {
        let pieces = match content(doc) {
            Content::File { format, text, .. } => cut_file(&text, format),
            Content::Chat { messages, .. } => {
                messages.iter().flat_map(|m| cut_message(&m.text)).collect()
            }
        };
        for (n, piece) in pieces.iter().enumerate() {
            out.insert(format!("{}#{n}", text(&doc["key"])), text_hash(&piece.text));
        }
    }
    out
}

fn numbers(value: &Value) -> Vec<f64> {
    value
        .as_array()
        .unwrap()
        .iter()
        .map(|x| x.as_f64().unwrap())
        .collect()
}

fn query(request: &Value) -> Query {
    let kind = match text(&request["kind"]) {
        "file" => DocKind::File,
        _ => DocKind::Chat,
    };
    let mut query = Query::new(kind, text(&request["query"]));
    query.limit = request["limit"].as_u64().unwrap() as usize;
    query.paths = strings(&request["paths"]);
    query.exclude = strings(&request["exclude"]);
    query.meaning = request.get("semantic").map(|s| Meaning {
        model: text(&s["model"]).to_string(),
        vector: numbers(&s["vector"]),
    });
    query
}

/// The order exactly, the scores to within one unit of their last place.
fn check(got: &[Hit], want: &[Value], what: &str) {
    let ids: Vec<String> = got.iter().map(|h| format!("{}#{}", h.doc, h.n)).collect();
    let wanted: Vec<&str> = want.iter().map(|h| text(&h["chunk"])).collect();
    assert_eq!(ids, wanted, "order of {what}");
    for (hit, want) in got.iter().zip(want) {
        let score = want["score"].as_f64().unwrap();
        let places = want["score"]
            .to_string()
            .split('.')
            .nth(1)
            .map_or(0, str::len);
        let unit = if places > 2 { 1e-4 } else { 1e-2 };
        assert!(
            (hit.score - score).abs() <= unit + 1e-9,
            "score of {} in {what}: {} for {score}",
            want["chunk"],
            hit.score
        );
        assert_eq!(
            u64::from(hit.from),
            want["from"].as_u64().unwrap(),
            "{what}"
        );
        assert_eq!(u64::from(hit.to), want["to"].as_u64().unwrap(), "{what}");
        assert_eq!(hit.by_meaning_only, want["match"] == "meaning", "{what}");
        assert_eq!(
            hit.message.map(u64::from),
            want["message"].as_u64(),
            "{what}"
        );
        assert_eq!(hit.role.as_deref(), want["role"].as_str(), "{what}");
    }
}

fn id(text: &str) -> Id {
    Id::new(text).unwrap()
}

/// Every case of `search.json` over a backend: searched as it was put, then as it was read back.
async fn order_of_results<B: SearchIndexPort + VectorPort>(make: impl AsyncFn() -> Arc<B>) {
    let fixture = fixture("search.json");
    let mut searches = 0;
    for case in list(&fixture, "cases") {
        let backend = make().await;
        let docs = list(case, "docs");
        let mut search = StoredSearch::open(backend.clone(), Owner::local())
            .await
            .unwrap();
        for doc in docs {
            search
                .put(id(text(&doc["key"])), "1", &content(doc))
                .await
                .unwrap();
        }
        if let Some(model) = case["model"].as_str() {
            let hashes = hashes(docs);
            let vectors = case["vectors"]
                .as_object()
                .unwrap()
                .iter()
                .map(|(chunk, v)| (hashes[chunk].clone(), numbers(v)))
                .collect();
            search.set_model(model).await.unwrap();
            search.put_vectors(model, vectors).await.unwrap();
        }
        let again = StoredSearch::open(backend.clone(), Owner::local())
            .await
            .unwrap();
        for asked in list(case, "searches") {
            let what = format!("{} / {}", text(&case["name"]), text(&asked["name"]));
            let request = query(&asked["request"]);
            check(&search.search(&request), list(asked, "hits"), &what);
            check(
                &again.search(&request),
                list(asked, "hits"),
                &format!("{what}, read back"),
            );
            searches += 1;
        }
    }
    assert!(searches > 50, "only {searches} searches");
}

#[tokio::test]
async fn order_of_results_of_the_contract() {
    order_of_results(async || Arc::new(MemoryStorage::new())).await;
}

#[cfg(feature = "storage-sqlite")]
#[tokio::test]
async fn order_of_results_of_the_contract_over_sqlite() {
    use dudko_agent::storage::sqlite::SqliteStorage;
    let dir = std::env::temp_dir().join(format!("agent-rust-search-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let count = std::sync::atomic::AtomicU32::new(0);
    order_of_results(async || {
        let n = count.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        Arc::new(
            SqliteStorage::open(dir.join(format!("{n}.db")))
                .await
                .unwrap(),
        )
    })
    .await;
    std::fs::remove_dir_all(&dir).unwrap();
}

#[cfg(feature = "storage-postgres")]
#[tokio::test]
async fn order_of_results_of_the_contract_over_postgres() {
    use dudko_agent::storage::postgres::{FsByteStore, PostgresOptions, PostgresStorage};
    let Some((app, maintenance)) = pg_support::storage_database().await else {
        return;
    };
    let bytes = std::env::temp_dir().join(format!("agent-rust-search-{}", uuid::Uuid::new_v4()));
    let count = std::sync::atomic::AtomicU32::new(0);
    order_of_results(async || {
        // a schema of its own for each case: every case starts from nothing
        let n = count.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let mut options = PostgresOptions::new(Arc::new(FsByteStore::new(&bytes)));
        options.schema = format!("search_{n}");
        Arc::new(
            PostgresStorage::open(&app, &maintenance, options)
                .await
                .unwrap(),
        )
    })
    .await;
    let _ = std::fs::remove_dir_all(&bytes);
}

// ---- the kept index

fn note(body: &str) -> Content {
    Content::File {
        path: "/notes/a.md".to_string(),
        format: TextFormat::Markdown,
        text: body.to_string(),
    }
}

fn found(search: &StoredSearch<MemoryStorage>, words: &str) -> Vec<String> {
    let hits = search.search(&Query::new(DocKind::File, words));
    hits.into_iter().map(|h| h.doc).collect()
}

async fn open(store: &Arc<MemoryStorage>) -> StoredSearch<MemoryStorage> {
    StoredSearch::open(store.clone(), Owner::local())
        .await
        .unwrap()
}

/// The kept document, as the store lists it.
async fn kept(store: &MemoryStorage) -> (String, Vec<Chunk>) {
    let owner = Owner::local();
    let page = PageRequest::first(Limit::MAX);
    let docs = store.list_search_docs(&owner, page.clone()).await.unwrap();
    let rows = store.list_search_chunks(&owner, None, page).await.unwrap();
    let chunks = rows
        .items
        .into_iter()
        .map(|c| Chunk {
            text: c.text,
            terms: c.terms,
            text_hash: c.text_hash,
        })
        .collect();
    (docs.items[0].stamp.clone(), chunks)
}

async fn keep(store: &MemoryStorage, stamp: &str, chunks: Vec<Chunk>) {
    let doc = SearchDocPut {
        key: id("file:/notes/a.md"),
        kind: DocKind::File,
        stamp: stamp.to_string(),
        chunks,
    };
    store.put_search_doc(&Owner::local(), doc).await.unwrap();
}

#[tokio::test]
async fn a_kept_document_that_is_not_one_of_these_is_not_searched() {
    let store = Arc::new(MemoryStorage::new());
    let mut search = open(&store).await;
    let key = id("file:/notes/a.md");
    let body = "# One\nalpha\n\n# Two\nalpha beta\n";
    search.put(key.clone(), "s1", &note(body)).await.unwrap();
    let (stamp, chunks) = kept(&store).await;
    assert_eq!(chunks.len(), 2);
    let mut other_format: Value = serde_json::from_str(&stamp).unwrap();
    other_format["v"] = json!(2);
    let mut other_words: Value = serde_json::from_str(&stamp).unwrap();
    other_words["t"] = json!("t1-seg");
    let mut bad_terms = chunks.clone();
    bad_terms[1].terms = "[]".to_string();
    let mut short_counts = chunks.clone();
    let mut terms: Value = serde_json::from_str(&short_counts[0].terms).unwrap();
    terms["c"].as_array_mut().unwrap().pop();
    short_counts[0].terms = terms.to_string();
    let mut no_line = chunks.clone();
    let mut terms: Value = serde_json::from_str(&no_line[0].terms).unwrap();
    terms["f"] = json!(0);
    no_line[0].terms = terms.to_string();
    let mut backwards = chunks.clone();
    let mut terms: Value = serde_json::from_str(&backwards[1].terms).unwrap();
    terms["f"] = json!(9);
    backwards[1].terms = terms.to_string();
    for (what, stamp, chunks) in [
        ("another format", other_format.to_string(), chunks.clone()),
        ("other words", other_words.to_string(), chunks.clone()),
        ("another writer's", "mine".to_string(), chunks.clone()),
        ("terms that are not ours", stamp.clone(), bad_terms),
        ("a word without a count", stamp.clone(), short_counts),
        ("a line that is none", stamp.clone(), no_line),
        ("lines that end before they start", stamp.clone(), backwards),
        ("a piece missing", stamp.clone(), chunks[..1].to_vec()),
    ] {
        keep(&store, &stamp, chunks).await;
        let again = open(&store).await;
        assert_eq!(found(&again, "alpha"), Vec::<String>::new(), "{what}");
        assert_eq!(again.stamp(key.as_str()), None, "{what}");
        let listed: Vec<_> = again.documents().collect();
        assert_eq!(listed, [(key.as_str(), None)], "{what}");
    }
    // As it was kept, it is searched again, with its stamp.
    keep(&store, &stamp, chunks).await;
    let again = open(&store).await;
    assert_eq!(again.stamp(key.as_str()), Some("s1"));
    assert_eq!(found(&again, "beta"), ["file:/notes/a.md"]);
}

#[tokio::test]
async fn a_put_the_store_refuses_and_a_removal() {
    let store = Arc::new(MemoryStorage::new());
    let mut search = open(&store).await;
    let key = id("file:/notes/a.md");
    search.put(key.clone(), "s1", &note("alpha")).await.unwrap();
    store.crash_after(0).await.unwrap();
    search
        .put(key.clone(), "s2", &note("beta"))
        .await
        .unwrap_err();
    assert_eq!(search.stamp(key.as_str()), Some("s1"));
    assert_eq!(found(&search, "alpha").len(), 1);
    assert_eq!(found(&search, "beta").len(), 0);
    // Put again, the old words are gone.
    search.put(key.clone(), "s2", &note("beta")).await.unwrap();
    assert_eq!(found(&search, "alpha").len(), 0);
    assert_eq!(search.index().len(), 1);
    // Another owner has an index of their own.
    let other = StoredSearch::open(store.clone(), Owner::new("u2").unwrap())
        .await
        .unwrap();
    assert_eq!(other.documents().count(), 0);
    assert!(search.remove(&key).await.unwrap());
    assert!(!search.remove(&key).await.unwrap());
    assert!(search.index().is_empty());
    assert_eq!(found(&search, "beta").len(), 0);
    assert_eq!(open(&store).await.documents().count(), 0);
}

#[tokio::test]
async fn vectors_are_kept_at_unit_length_for_the_texts_held() {
    let store = Arc::new(MemoryStorage::new());
    let owner = Owner::local();
    let mut search = open(&store).await;
    let same = "# One\nalpha\n";
    search.put(id("file:a"), "1", &note(same)).await.unwrap();
    search.put(id("file:b"), "1", &note(same)).await.unwrap();
    search.put(id("file:c"), "1", &note("gamma")).await.unwrap();
    let missing: Vec<(String, String)> = search
        .index()
        .without_vector(10)
        .into_iter()
        .map(|(hash, text)| (hash.to_string(), text.to_string()))
        .collect();
    let texts: Vec<&str> = missing.iter().map(|(_, text)| text.as_str()).collect();
    assert_eq!(texts, ["# One\nalpha", "gamma"], "each text once");
    assert_eq!(search.index().without_vector(1).len(), 1);
    search.set_model("m|one|2").await.unwrap();
    let vectors = vec![
        (missing[0].0.clone(), vec![3.0, 4.0]),
        (missing[1].0.clone(), vec![0.0, 0.0]),
        ("of no text held".to_string(), vec![1.0, 0.0]),
    ];
    assert_eq!(search.put_vectors("m|one|2", vectors).await.unwrap(), 2);
    let page = PageRequest::first(Limit::MAX);
    let stored = store
        .list_vectors(&owner, page.clone())
        .await
        .unwrap()
        .items;
    let first = stored.iter().find(|v| v.text_hash == missing[0].0).unwrap();
    let unit: Vec<u8> = [0.6f32, 0.8].iter().flat_map(|x| x.to_le_bytes()).collect();
    assert_eq!((first.dim, &first.vec), (2, &unit));
    assert_eq!(search.index().without_vector(10).len(), 1);
    assert_eq!(open(&store).await.index().without_vector(10).len(), 1);
    // Only the vectors of texts held stay.
    assert_eq!(search.prune_vectors().await.unwrap(), 1);
    assert_eq!(
        store.list_vectors(&owner, page).await.unwrap().items.len(),
        1
    );
    // Another model: none of them is its vector.
    search.set_model("m|two|2").await.unwrap();
    assert_eq!(search.index().model(), Some("m|two|2"));
    assert_eq!(search.index().without_vector(10).len(), 2);
    let mut asked = Query::new(DocKind::File, "nothing");
    asked.meaning = Some(Meaning {
        model: "m|one|2".to_string(),
        vector: vec![3.0, 4.0],
    });
    assert_eq!(search.search(&asked), []);
}

fn asked(model: &str, vector: &[f64]) -> Query {
    let mut query = Query::new(DocKind::File, "nothing");
    query.meaning = Some(Meaning {
        model: model.to_string(),
        vector: vector.to_vec(),
    });
    query
}

#[tokio::test]
async fn a_text_that_comes_back_is_not_embedded_again_until_it_is_pruned() {
    let store = Arc::new(MemoryStorage::new());
    let mut search = open(&store).await;
    let key = id("file:a");
    search.put(key.clone(), "1", &note("alpha")).await.unwrap();
    search.set_model("m").await.unwrap();
    let vectors = vec![(text_hash("alpha"), vec![1.0, 0.0])];
    search.put_vectors("m", vectors).await.unwrap();
    search.remove(&key).await.unwrap();
    let again = open(&store).await;
    for mut search in [search, again] {
        search.put(key.clone(), "2", &note("alpha")).await.unwrap();
        assert_eq!(search.index().without_vector(9).len(), 0);
        assert_eq!(search.search(&asked("m", &[1.0, 0.0])).len(), 1);
        // A query's vector of another size is compared with none.
        assert_eq!(search.search(&asked("m", &[1.0, 0.0, 0.0])), []);
    }
    let mut search = open(&store).await;
    search.remove(&key).await.unwrap();
    assert_eq!(search.prune_vectors().await.unwrap(), 1);
    search.put(key, "3", &note("alpha")).await.unwrap();
    assert_eq!(search.index().without_vector(9).len(), 1);
}

/// A piece the contract takes may name no hash; `vectors.keep` takes no empty one.
#[tokio::test]
async fn pieces_without_a_hash_do_not_stop_a_prune() {
    let store = Arc::new(MemoryStorage::new());
    let owner = Owner::local();
    open(&store)
        .await
        .put(id("k"), "1", &note("alpha"))
        .await
        .unwrap();
    let page = PageRequest::default;
    let chunks = store
        .list_search_chunks(&owner, None, page())
        .await
        .unwrap();
    let doc = &store.list_search_docs(&owner, page()).await.unwrap().items[0];
    let put = SearchDocPut {
        key: id("k"),
        kind: doc.kind,
        stamp: doc.stamp.clone(),
        chunks: vec![Chunk {
            text: chunks.items[0].text.clone(),
            terms: chunks.items[0].terms.clone(),
            text_hash: String::new(),
        }],
    };
    store.put_search_doc(&owner, put).await.unwrap();
    let mut search = open(&store).await;
    assert_eq!(found(&search, "alpha").len(), 1);
    assert_eq!(search.prune_vectors().await.unwrap(), 0);
}

/// The contract's case of this has paragraphs so long that the hard limit cuts them in the same
/// places; these are short enough to fit in one piece.
#[test]
fn a_piece_is_closed_at_a_blank_line_once_it_has_its_target() {
    let text = ["a".repeat(700), "b".repeat(600), "c".repeat(100)];
    let [a, b, c] = text;
    let pieces = cut_file(&format!("{a}\n\n{b}\n\n{c}"), TextFormat::Text);
    let ranges: Vec<_> = pieces.iter().map(|p| (p.from, p.to)).collect();
    assert_eq!(ranges, [(1, 3), (5, 5)]);
}

/// A comment may hold a `>`, which would end a tag.
#[test]
fn a_comment_of_html_is_gone_whole() {
    let pieces = cut_file("<!-- a > hidden -->\nshown", TextFormat::Html);
    let text: String = pieces.iter().map(|p| p.text.as_str()).collect();
    assert!(
        text.contains("shown") && !text.contains("hidden"),
        "{text:?}"
    );
}

#[test]
fn what_is_no_vector() {
    assert_eq!(unit_vector(&[]), None);
    assert_eq!(unit_vector(&[0.0, 0.0]), None);
    assert_eq!(unit_vector(&[1.0, f64::NAN]), None);
    assert_eq!(unit_vector(&[f64::INFINITY]), None);
    assert_eq!(unit_vector(&vec![1.0; 4096]).map(|v| v.len()), Some(4096));
    assert_eq!(unit_vector(&vec![1.0; 4097]), None);
}

// The web app's and the Flutter app's own hash, run over these texts: an index they share with
// this crate keeps one vector for one text.
#[test]
fn a_text_has_the_apps_hash() {
    for (text, hash) in [
        (String::new(), "ztntfp.9zloz.0"),
        ("alpha".to_string(), "pye36z.1gfnqdj.5"),
        ("# One\nalpha".to_string(), "zoyqlc.n6pgsx.b"),
        ("Привет 😀".to_string(), "91qbzw.11p7z5u.9"),
        ("x".repeat(2000), "9gihvp.1atf8yu.1jk"),
    ] {
        assert_eq!(text_hash(&text), hash);
    }
}

fn keys(index: &SearchIndex, query: &Query) -> Vec<String> {
    index.search(query).into_iter().map(|h| h.doc).collect()
}

fn file(path: &str, body: &str) -> Content {
    Content::File {
        path: path.to_string(),
        format: TextFormat::Text,
        text: body.to_string(),
    }
}

#[test]
fn equal_scores_are_ordered_as_the_web_app_orders_ids() {
    let mut index = SearchIndex::new();
    // By UTF-16 units a pair of surrogates comes before U+FF01; by characters it comes after.
    for key in ["\u{ff01}", "😀"] {
        index.put(key, &file("same", "alpha"));
    }
    assert_eq!(
        keys(&index, &Query::new(DocKind::File, "alpha")),
        ["😀", "\u{ff01}"]
    );
}

#[test]
fn folders_and_limits_of_a_query() {
    let mut index = SearchIndex::new();
    index.put("abs", &file("/a/one.txt", "alpha"));
    index.put("rel", &file("notes/two.txt", "alpha"));
    let found = |paths: &[&str]| {
        let mut query = Query::new(DocKind::File, "alpha");
        query.paths = paths.iter().map(|p| p.to_string()).collect();
        let mut found = keys(&index, &query);
        found.sort();
        found
    };
    assert_eq!(
        found(&["/"]),
        ["abs", "rel"],
        "everything is under the root"
    );
    assert_eq!(found(&["notes//"]), ["rel"]);
    assert_eq!(found(&["/a/one.txt"]), ["abs"], "a file by itself");
    assert_eq!(found(&["/a/one"]), Vec::<String>::new());
    let mut none = Query::new(DocKind::File, "alpha");
    none.limit = 0;
    assert_eq!(keys(&index, &none).len(), 1, "at least one");
    for n in 0..30 {
        index.put(&format!("k{n}"), &file("b", "alpha"));
    }
    let mut all = Query::new(DocKind::File, "alpha");
    all.limit = 1000;
    assert_eq!(keys(&index, &all).len(), 20);
}

#[test]
fn a_document_put_again_scores_as_if_put_once() {
    let body = "alpha beta gamma";
    let mut once = SearchIndex::new();
    once.put("a", &file("a", body));
    once.put("b", &file("b", "alpha"));
    let mut again = SearchIndex::new();
    again.put("a", &file("a", "other words altogether, many more of them"));
    again.put("b", &file("b", "alpha"));
    again.put("a", &file("a", body));
    let query = Query::new(DocKind::File, "alpha");
    assert_eq!(again.search(&query), once.search(&query));
    // Two places for words alone.
    for hit in once.search(&query) {
        assert_eq!(hit.score, (hit.score * 100.0).round() / 100.0);
    }
}
