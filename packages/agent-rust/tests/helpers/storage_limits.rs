// What `spec/ports.json` refuses and no type holds, and a value nested too deep: every backend
// refuses it itself (`storage::checks`), so each backend's tests ask the same.

use dudko_agent::storage::conformance::ConformanceBackend;
use dudko_agent::storage::*;
use serde_json::{Value, json};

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

fn nested(depth: usize) -> Value {
    // Built by hand: `json!` would go down the whole value once a level.
    (0..depth).fold(json!(1), |value, _| Value::Array(vec![value]))
}

fn chat(id: &str, usage: Value, message: Value) -> StorageResult<SaveChat> {
    Ok(SaveChat {
        id: Id::new(id).unwrap(),
        title: "t".into(),
        created_at: Millis::ZERO,
        content_at: Millis::ZERO,
        usage,
        source: None,
        messages: vec![SaveChatMessage {
            message: ChatMessage::new(Value::Object(
                [
                    ("id", json!("m")),
                    ("role", json!("user")),
                    ("text", message),
                ]
                .into_iter()
                .map(|(key, value)| (key.to_string(), value))
                .collect(),
            ))?,
            blob_refs: Default::default(),
        }],
        base: None,
        voice_message: None,
    })
}

/// Each operation that stores a value, with one nested `depth` deep.
async fn write_each(
    store: &impl ConformanceBackend,
    depth: usize,
) -> Vec<(&'static str, StorageResult<()>)> {
    let owner = Owner::local();
    let o = &owner;
    let id = |text: &str| Id::new(text).unwrap();
    let key = |text: &str| RecordKey::new(id(text));
    let value = || nested(depth);
    let put = ChatPut {
        key: key("c"),
        title: "t".into(),
        created_at: Millis::ZERO,
        content_at: Millis::ZERO,
        usage: value(),
        source: None,
    };
    let message = MessagePut {
        chat_id: id("c"),
        key: key("m0"),
        ord: 1.0,
        json: value(),
        content_at: Millis::ZERO,
        blob_refs: Default::default(),
    };
    let run = RunSave {
        run: key("r"),
        session_id: None,
        status: "s".into(),
        resumable: false,
        snapshot: value(),
    };
    let patch = PatchChat {
        id: id("c"),
        since: 0,
        title: "t".into(),
        created_at: Millis::ZERO,
        content_at: Millis::ZERO,
        usage: value(),
        source: None,
        put: Vec::new(),
        remove: Vec::new(),
    };
    // A chat for the messages to be in.
    let holder = ChatPut {
        usage: Value::Null,
        ..put.clone()
    };
    store.put_chat(o, holder).await.unwrap();
    // The message holds the value one level down.
    let save = match chat("d", Value::Null, nested(depth - 1)) {
        Ok(chat) => store.save_chat(o, chat).await.map(drop),
        Err(e) => Err(e),
    };
    let usage = chat("e", value(), Value::Null).unwrap();
    vec![
        ("chats.put", store.put_chat(o, put).await.map(drop)),
        (
            "messages.put",
            store.put_message(o, message).await.map(drop),
        ),
        ("messages.saveChat", save),
        ("saveChat usage", store.save_chat(o, usage).await.map(drop)),
        (
            "messages.patchChat",
            store.patch_chat(o, patch).await.map(drop),
        ),
        (
            "session.append",
            store
                .append_session(o, &id("s"), vec![value()])
                .await
                .map(drop),
        ),
        (
            "session.replace",
            store
                .replace_session(o, &id("t"), vec![value()])
                .await
                .map(drop),
        ),
        ("runs.save", store.save_run(o, run).await.map(drop)),
        (
            "runs.journalAppend",
            store
                .append_journal(o, &id("r"), &id("e"), value())
                .await
                .map(drop),
        ),
        (
            "memory.put",
            store
                .put_record(o, RecordKind::Memory, key("x"), value())
                .await
                .map(drop),
        ),
        (
            "kv.put",
            store
                .put_setting(o, &Ns::new("n").unwrap(), key("k"), value())
                .await
                .map(drop),
        ),
    ]
}

/// A value as deep as may be stored is kept, and read back.
pub async fn keeps_a_value_as_deep_as_allowed(store: &impl ConformanceBackend) {
    for (what, got) in write_each(store, checks::MAX_DEPTH).await {
        // Nothing to patch from 0 is no refusal of the value.
        assert!(got.is_ok(), "{what} answered {got:?}");
    }
    let (owner, ns) = (Owner::local(), Ns::new("n").unwrap());
    let key = Id::new("k").unwrap();
    let read = store.get_setting(&owner, &ns, &key).await.unwrap().unwrap();
    assert_eq!(read.json, nested(checks::MAX_DEPTH));
    store.dump(None, None).await.unwrap();
}

pub async fn refuses_what_the_contract_refuses(store: &impl ConformanceBackend) {
    for (what, got) in write_each(store, checks::MAX_DEPTH + 1).await {
        refused(got, what);
    }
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
