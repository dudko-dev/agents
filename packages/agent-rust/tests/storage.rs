//! The storage layer held to agent-protocol's storage contract (`packages/agent-protocol/storage`):
//! its shared scenarios run by its own runner over the in-memory backend, its merge and legacy-key
//! fixtures, and the dispatcher's arguments against `spec/ports.json`. Node (>= 22.6) and the
//! workspace's `pnpm install` are needed for the runner.

use dudko_agent::storage::conformance::{ConformanceBackend, Harness};
use dudko_agent::storage::rows::Dump;
use dudko_agent::storage::{
    BLOB_GRACE_MS, BlobHash, BlobPort, ChatView, Clock, ErrorCode, MemoryStorage, MergeBase,
    Millis, Owner, PageRequest, Placed, StoredChat, StoredMessage, VectorPort, chat_title,
    legacy_id, merge_chat, place_ords,
};
use serde_json::{Map, Value, json};
use std::collections::BTreeSet;
use std::path::PathBuf;
use std::process::Command;

fn contract() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../agent-protocol/storage")
}

fn read(path: &str) -> Value {
    let path = contract().join(path);
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path:?}: {e}"));
    serde_json::from_str(&text).unwrap()
}

/// Run a script of Node with the harness of the in-memory backend as its last argument; it must
/// succeed and say that what it ran passed.
fn run_node(script: PathBuf, args: &[&str], passed: &str) {
    let out = Command::new("node")
        .args([
            "--experimental-strip-types",
            "--disable-warning=ExperimentalWarning",
        ])
        .arg(script)
        .args(args)
        .arg(env!("CARGO_BIN_EXE_storage_harness"))
        .output()
        .expect("node runs the contract's runner");
    let said = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(out.status.success(), "{said}");
    assert!(said.contains(passed), "{said}");
}

#[test]
fn every_scenario_of_the_contract_passes() {
    run_node(
        contract().join("src/cli.ts"),
        &["--require-all", "--"],
        "scenarios passed",
    );
}

#[test]
fn every_merge_case_saved_through_the_store_is_answered_as_the_fixtures_say() {
    let script =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/helpers/storage_merge_cases.ts");
    run_node(script, &[], "merge cases passed");
}

// ---- the merge fixtures: the rules, without a store

fn text(v: &Value) -> Option<String> {
    v.as_str().map(String::from)
}

fn millis(v: &Value) -> Millis {
    Millis::new(v.as_i64().unwrap()).unwrap()
}

fn list(v: &Value) -> &[Value] {
    v.as_array().map_or(&[], Vec::as_slice)
}

fn view_of(v: &Value) -> ChatView {
    ChatView {
        title: text(&v["title"]).unwrap(),
        created_at: millis(&v["createdAt"]),
        content_at: millis(&v["contentAt"]),
        usage: v["usage"].clone(),
        source: text(&v["source"]),
        messages: list(&v["messages"]).to_vec(),
    }
}

fn stored_of(v: &Value) -> Option<StoredChat> {
    (!v.is_null()).then(|| StoredChat {
        title: text(&v["title"]).unwrap(),
        created_at: millis(&v["createdAt"]),
        content_at: millis(&v["contentAt"]),
        usage: v["usage"].clone(),
        source: text(&v["source"]),
        change_seq: v["changeSeq"].as_u64().unwrap(),
        messages: list(&v["messages"])
            .iter()
            .enumerate()
            .map(|(i, m)| StoredMessage {
                msg_id: text(&m["id"]).unwrap(),
                ord: i as f64 + 1.0,
                json: m.clone(),
                refs: BTreeSet::<BlobHash>::new(),
            })
            .collect(),
    })
}

#[test]
fn every_merge_case_is_answered_as_the_fixtures_say() {
    let file = read("fixtures/merge/cases.json");
    let cases = list(&file["merge"]);
    assert!(cases.len() >= 25);
    for case in cases {
        let name = &case["name"];
        let input = &case["input"];
        let view = view_of(&input["view"]);
        let stored = stored_of(&input["stored"]);
        let base = input["base"].as_object().map(|b| MergeBase {
            content_at: millis(&b["contentAt"]),
            change_seq: b["changeSeq"].as_u64().unwrap(),
            known: list(&b["known"])
                .iter()
                .map(|i| i.as_u64().unwrap() as usize)
                .collect(),
        });
        let voice = text(&input["texts"]["voiceMessage"]);
        let got = merge_chat(&view, stored.as_ref(), base.as_ref(), voice.as_deref());
        for (_, placed) in &got.messages {
            let (index, len) = match *placed {
                Placed::Stored(i) => (i, stored.as_ref().map_or(0, |s| s.messages.len())),
                Placed::View(i) => (i, view.messages.len()),
            };
            assert!(index < len, "{name}: {placed:?}");
        }
        let record = json!({
            "id": input["view"]["id"],
            "title": got.title,
            "createdAt": got.created_at,
            "contentAt": got.content_at,
            "usage": got.usage,
            "source": got.source,
            "messages": got.messages.iter().map(|(m, _)| m).collect::<Vec<_>>(),
        });
        let want = &case["output"];
        assert_eq!(json!(got.merged), want["merged"], "{name}");
        assert!(
            dudko_agent::storage::json_eq(&record, &want["record"]),
            "{name}: {record:#} instead of {:#}",
            want["record"]
        );
    }
}

#[test]
fn every_title_case_is_answered_as_the_fixtures_say() {
    let file = read("fixtures/merge/cases.json");
    let cases = list(&file["titles"]);
    assert!(cases.len() >= 25);
    for case in cases {
        let messages: Vec<&Value> = list(&case["messages"]).iter().collect();
        let voice = text(&case["texts"]["voiceMessage"]);
        let got = chat_title(&messages, voice.as_deref());
        assert_eq!(
            Some(got.as_str()),
            case["title"].as_str(),
            "{}",
            case["name"]
        );
    }
}

#[test]
fn every_position_case_is_answered_as_the_fixtures_say() {
    let file = read("fixtures/merge/ord.json");
    let cases = list(&file["cases"]);
    assert!(cases.len() >= 15);
    for case in cases {
        let have: Vec<Option<f64>> = list(&case["have"]).iter().map(Value::as_f64).collect();
        let ords: Vec<f64> = list(&case["ords"])
            .iter()
            .map(|v| v.as_f64().unwrap())
            .collect();
        let renumbered = case["renumbered"].as_bool().unwrap();
        assert_eq!(place_ords(&have), (ords, renumbered), "{}", case["name"]);
    }
}

#[test]
fn every_legacy_key_has_the_id_the_fixtures_give() {
    let file = read("fixtures/legacy/ids.json");
    let cases = list(&file["cases"]);
    assert!(cases.len() >= 20);
    let whole = |case: &Value, one: &str, parts: &str| -> String {
        case[one].as_str().map(String::from).unwrap_or_else(|| {
            list(&case[parts])
                .iter()
                .map(|p| {
                    p[0].as_str()
                        .unwrap()
                        .repeat(p[1].as_u64().unwrap() as usize)
                })
                .collect()
        })
    };
    for case in cases {
        let key = whole(case, "key", "keyParts");
        let id = whole(case, "id", "idParts");
        assert_eq!(legacy_id(&key), id, "{}", case["note"]);
    }
}

// ---- what no scenario can reach

#[tokio::test]
async fn guard_vectors_of_a_model_that_is_not_current_are_never_answered() {
    let store = MemoryStorage::new();
    let owner = Owner::local();
    // No operation leaves such rows behind; a store that holds them was loaded that way.
    let tables: Dump = serde_json::from_value(json!({
        "owner_state": [{ "ownerId": "local", "changeSeq": 0, "vectorsModel": "model-a" }],
        "vectors": [{
            "ownerId": "local", "model": "model-b", "textHash": "h", "dim": 1, "vec": "AAAAAA==",
        }],
    }))
    .unwrap();
    store.load(tables).await.unwrap();
    let asked = store
        .get_vectors(&owner, "model-b", vec!["h".into()])
        .await
        .unwrap();
    assert!(asked.is_empty());
    let listed = store
        .list_vectors(&owner, PageRequest::default())
        .await
        .unwrap();
    assert!(listed.items.is_empty());
}

// ---- the arguments a backend refuses itself

#[tokio::test]
async fn guard_last_touched_only_moves_forward() {
    let start = Millis::new(1_000_000).unwrap();
    let ahead = Millis::new(1_100_000).unwrap();
    let clock = Clock::manual(start);
    let store = MemoryStorage::with_clock(clock.clone());
    let who = Owner::new("alice").unwrap();
    let (in_parts, at_once) = (b"in parts".to_vec(), b"at once".to_vec());
    // Begun with the clock ahead, completed with it behind: by commit, and by put.
    clock.set(ahead);
    for data in [&in_parts, &at_once] {
        let size = data.len() as u64;
        store
            .begin_blob(&who, &BlobHash::of(data), size)
            .await
            .unwrap();
    }
    let sha = BlobHash::of(&in_parts);
    store
        .put_blob_part(&who, &sha, 0, in_parts.clone())
        .await
        .unwrap();
    clock.set(start);
    store.commit_blob(&who, &sha).await.unwrap();
    store.put_blob(&who, at_once).await.unwrap();
    clock.advance(BLOB_GRACE_MS as u64 + 50_000);
    assert!(store.collect_blobs(&who).await.unwrap().is_empty());
}

#[path = "helpers/storage_limits.rs"]
mod limits;

#[tokio::test]
async fn a_value_as_deep_as_allowed_is_kept_in_memory() {
    limits::keeps_a_value_as_deep_as_allowed(&MemoryStorage::new()).await;
}

#[tokio::test]
async fn guard_the_memory_backend_refuses_what_the_contract_refuses() {
    limits::refuses_what_the_contract_refuses(&MemoryStorage::new()).await;
}

// ---- the dispatcher's arguments, against the contract's description of them

/// A value the schema allows.
fn sample(schema: &Value, ports: &Value, model: &Value) -> Value {
    if let Some(reference) = schema["$ref"].as_str() {
        let (doc, path) = reference.split_once("#/").unwrap();
        let doc = match doc {
            "" if ports.pointer(&format!("/{path}")).is_some() => ports,
            _ => model,
        };
        let name = path.rsplit('/').next().unwrap();
        return match name {
            "Id" | "LegacyKeyArg" => json!("a"),
            "Ns" => json!("n"),
            "Sha256" => json!("0".repeat(64)),
            "Base64" => json!("AAAAAA=="),
            "Json" => json!({}),
            "ChatMessage" => json!({ "id": "m", "role": "user" }),
            "tables" => json!({}),
            _ => sample(doc.pointer(&format!("/{path}")).unwrap(), ports, model),
        };
    }
    if let Some(first) = schema["anyOf"].get(0) {
        return sample(first, ports, model);
    }
    if let Some(first) = schema["enum"].get(0) {
        return first.clone();
    }
    match schema["type"].as_str() {
        Some("string") => json!("s"),
        Some("integer" | "number") => json!(schema["minimum"].as_i64().unwrap_or(1)),
        Some("boolean") => json!(true),
        Some("array") => match schema["minItems"].as_u64() {
            Some(_) => json!([sample(&schema["items"], ports, model)]),
            None => json!([]),
        },
        Some("object") => Value::Object(required_of(schema, ports, model)),
        // `Json`: anything.
        _ => json!({}),
    }
}

fn required_of(schema: &Value, ports: &Value, model: &Value) -> Map<String, Value> {
    list(&schema["required"])
        .iter()
        .map(|name| {
            let name = name.as_str().unwrap();
            let value = sample(&schema["properties"][name], ports, model);
            (name.to_string(), value)
        })
        .collect()
}

/// `null` is allowed where the schema names it, or says anything at all.
fn nullable(schema: &Value) -> bool {
    list(&schema["anyOf"]).iter().any(|s| s["type"] == "null")
        || schema["$ref"]
            .as_str()
            .is_some_and(|r| r.ends_with("/Json"))
}

fn harness() -> Harness<MemoryStorage> {
    Harness::new(MemoryStorage::with_clock(Clock::manual(Millis::ZERO)))
}

/// The arguments are refused as arguments: nothing ran.
async fn refused(op: &str, args: Value, why: &str) {
    let got = harness().call(op, args.clone()).await;
    let code = got.as_ref().err().map(|e| e.code);
    assert_eq!(
        code,
        Some(ErrorCode::InvalidArgument),
        "{op}, {why}: {args} answered {got:?}"
    );
}

#[tokio::test]
async fn the_dispatcher_takes_the_operations_and_arguments_of_the_contract() {
    let ports = read("spec/ports.json");
    let model = read("spec/model.schema.json");
    let ops = ports["ops"].as_object().unwrap();
    assert!(ops.len() >= 70);
    for (op, spec) in ops {
        let params = &spec["params"];
        let mut args = required_of(params, &ports, &model);
        // `files.put` needs exactly one of `inline` and `sha256`, which `required` cannot say.
        if op == "files.put" {
            args.insert("inline".into(), json!("AAAAAA=="));
        }
        let got = harness().call(op, Value::Object(args.clone())).await;
        if let Err(e) = &got {
            assert_ne!(e.code, ErrorCode::InvalidArgument, "{op}: {args:?}: {e}");
            assert_ne!(e.code, ErrorCode::Internal, "{op}: {args:?}: {e}");
        }

        let mut extra = args.clone();
        extra.insert("surprise".into(), json!(1));
        refused(op, Value::Object(extra), "an argument it has not").await;

        for name in list(&params["required"]) {
            let name = name.as_str().unwrap();
            let mut without = args.clone();
            without.remove(name);
            refused(op, Value::Object(without), &format!("without {name}")).await;
        }
        for (name, schema) in params["properties"].as_object().into_iter().flatten() {
            if nullable(schema) {
                continue;
            }
            let mut with_null = args.clone();
            with_null.insert(name.clone(), Value::Null);
            refused(op, Value::Object(with_null), &format!("{name} null")).await;
        }
    }
    refused("chats.drop", json!({}), "no such operation").await;
    refused("skills.move", json!({}), "no such operation").await;
}
