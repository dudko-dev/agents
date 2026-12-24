// What `spec/ports.json` refuses and no type holds: every backend refuses it itself
// (`storage::checks`), so each backend's tests ask the same.

use dudko_agent::storage::conformance::ConformanceBackend;
use dudko_agent::storage::*;
use serde_json::Value;

fn refused<T: std::fmt::Debug>(got: StorageResult<T>, what: &str) {
    assert_eq!(
        got.as_ref().err().map(|e| e.code),
        Some(ErrorCode::InvalidArgument),
        "{what} answered {got:?}"
    );
}

fn item(text_hash: &str, dim: u32) -> VectorItem {
    VectorItem {
        text_hash: text_hash.into(),
        dim,
        vec: vec![0; dim as usize * 4],
    }
}

pub async fn refuses_what_the_contract_refuses(store: &impl ConformanceBackend) {
    let owner = Owner::local();
    let o = &owner;
    let session = Id::new("s").unwrap();
    store.set_vector_model(o, "m").await.unwrap();
    store.put_vectors(o, "m", vec![item("h", 1)]).await.unwrap();
    let before = serde_json::to_value(store.dump(None, None).await.unwrap()).unwrap();

    let none: Vec<Value> = Vec::new();
    refused(store.append_session(o, &session, none).await, "no items");
    let page = PageRequest::default;
    refused(
        store.read_session(o, &session, Some(0), page()).await,
        "fromSeq 0",
    );
    refused(
        store.read_journal(o, &session, Some(0), page()).await,
        "fromN 0",
    );

    let empty = || vec![String::new()];
    let many = || vec!["h".to_string(); 501];
    refused(store.set_vector_model(o, "").await, "a model of no name");
    refused(store.put_vectors(o, "", vec![item("h", 1)]).await, "model");
    refused(store.put_vectors(o, "m", Vec::new()).await, "no vectors");
    refused(
        store.put_vectors(o, "m", vec![item("", 1)]).await,
        "no hash",
    );
    refused(store.put_vectors(o, "m", vec![item("h", 0)]).await, "dim 0");
    refused(store.keep_vectors(o, empty()).await, "keep: an empty hash");
    refused(
        store.get_vectors(o, "", vec!["h".into()]).await,
        "get: model",
    );
    refused(
        store.get_vectors(o, "m", empty()).await,
        "get: an empty hash",
    );
    refused(store.get_vectors(o, "m", many()).await, "get: 501 hashes");
    refused(
        store.delete_vectors(o, empty()).await,
        "delete: an empty hash",
    );
    refused(store.delete_vectors(o, many()).await, "delete: 501 hashes");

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
    let after = serde_json::to_value(store.dump(None, None).await.unwrap()).unwrap();
    assert_eq!(after, before);
}
