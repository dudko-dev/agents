//! The pipeline DOCUMENT format (`pipeline::format`), held to the ui package's
//! `pipeline-format` itself: `tests/helpers/pipeline_format.mjs` runs the TypeScript SOURCE with
//! Node and answers the same questions, and every answer must be the same - the issues (path,
//! code, message, order), the converters' JSON (key order too), the references, the secret
//! detection, the names, the JSON Schema. The vectors are the ui package's own
//! (`tests/fixtures/pipeline-documents.ts`), read at test time. Needs Node 22.6+ on PATH.

use std::io::Write;
use std::process::{Command, Stdio};
use std::time::Instant;

use dudko_agent::pipeline::format::*;
use dudko_agent::pipeline::{prepare_pipeline, validate_pipeline};
use serde_json::{Value, json};

/// Ask the TypeScript: one answer per question, in order.
fn ts(questions: &[Value]) -> Vec<Value> {
    let path = format!(
        "{}/tests/helpers/pipeline_format.mjs",
        env!("CARGO_MANIFEST_DIR")
    );
    let mut child = Command::new("node")
        .args([
            "--experimental-strip-types",
            "--disable-warning=ExperimentalWarning",
            &path,
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("node runs the ui package's pipeline-format");
    child
        .stdin
        .take()
        .unwrap()
        .write_all(serde_json::to_string(questions).unwrap().as_bytes())
        .unwrap();
    let out = child.wait_with_output().unwrap();
    assert!(out.status.success(), "the TypeScript oracle failed");
    serde_json::from_slice(&out.stdout).expect("the oracle answers JSON")
}

fn q(op: &str, args: Value) -> Value {
    json!({"op": op, "args": args})
}

fn one(op: &str, args: Value) -> Value {
    ts(&[q(op, args)]).remove(0)
}

fn fixtures() -> Value {
    one("fixtures", Value::Null)
}

/// What the Rust validator says, in the TypeScript's shape.
fn rust_validation(doc: &Value) -> Value {
    match validate_pipeline_document(doc) {
        Ok(_) => json!({"ok": true, "errors": []}),
        Err(errors) => json!({"ok": false, "errors": errors}),
    }
}

fn valid(doc: &Value) -> PipelineDocument {
    validate_pipeline_document(doc)
        .unwrap_or_else(|e| panic!("not valid:\n{}", format_pipeline_issues(&e)))
}

/// Two JSON values with the same keys IN THE SAME ORDER (`==` on maps ignores the order).
fn same_text(rust: &Value, ts: &Value, what: &str) {
    assert_eq!(
        serde_json::to_string(rust).unwrap(),
        serde_json::to_string(ts).unwrap(),
        "{what}"
    );
}

/// The validator against the TypeScript's on every document: the same issues, in order.
fn assert_same_validation(docs: &[Value]) {
    let questions: Vec<Value> = docs.iter().map(|d| q("validate", d.clone())).collect();
    for (doc, answer) in docs.iter().zip(ts(&questions)) {
        assert_eq!(
            rust_validation(doc),
            answer,
            "document: {}",
            serde_json::to_string(doc).unwrap()
        );
    }
}

#[test]
fn the_ui_packages_vectors_valid_and_invalid_give_the_same_issues() {
    let fx = fixtures();
    assert!(validate_pipeline_document(&fx["full"]).is_ok());
    assert!(validate_pipeline_document(&fx["minimal"]).is_ok());
    assert!(validate_pipeline_document(&empty_pipeline_document("pipeline")).is_ok());
    let invalid = fx["invalid"].as_array().unwrap();
    assert!(invalid.len() >= 30);
    for case in invalid {
        let (what, doc, path, code) = (&case[0], &case[1], &case[2], &case[3]);
        let errors = validate_pipeline_document(doc).expect_err(what.as_str().unwrap());
        assert!(
            errors
                .iter()
                .any(|e| e.path == path.as_str().unwrap() && e.code.as_str() == code),
            "{what}: expected {path} {code}, got:\n{}",
            format_pipeline_issues(&errors)
        );
    }
    let docs: Vec<Value> = invalid.iter().map(|c| c[1].clone()).collect();
    assert_same_validation(&docs);
}

/// Every place of the full document set to each kind of wrong value: the same issues as the
/// TypeScript, issue for issue.
#[test]
fn mutated_documents_give_the_same_issues_as_the_typescript() {
    let full = fixtures()["full"].clone();
    let odd = [
        Value::Null,
        json!(0),
        json!(1.5),
        json!(-3),
        json!(""),
        json!("x"),
        json!("Bad Name!"),
        json!("x".repeat(70)),
        json!("y".repeat(2100)),
        json!(true),
        json!([]),
        json!(["a", "a"]),
        json!([1]),
        json!({}),
        json!({"kind": "route", "label": "approve"}),
        json!({"$secret": "NAME"}),
    ];
    let mut paths: Vec<Vec<Value>> = vec![];
    fn walk(v: &Value, at: Vec<Value>, out: &mut Vec<Vec<Value>>) {
        out.push(at.clone());
        match v {
            Value::Object(o) => {
                for (k, x) in o {
                    let mut p = at.clone();
                    p.push(json!(k));
                    walk(x, p, out);
                }
            }
            Value::Array(list) => {
                for (i, x) in list.iter().enumerate() {
                    let mut p = at.clone();
                    p.push(json!(i));
                    walk(x, p, out);
                }
            }
            _ => {}
        }
    }
    walk(&full, vec![], &mut paths);
    let mut docs = vec![];
    for path in paths.iter().filter(|p| !p.is_empty()) {
        for value in &odd {
            let mut doc = full.clone();
            let mut at = &mut doc;
            for key in &path[..path.len() - 1] {
                at = match key {
                    Value::String(k) => at.get_mut(k.as_str()).unwrap(),
                    _ => at.get_mut(key.as_u64().unwrap() as usize).unwrap(),
                };
            }
            match &path[path.len() - 1] {
                Value::String(k) => at[k.as_str()] = value.clone(),
                i => at[i.as_u64().unwrap() as usize] = value.clone(),
            }
            docs.push(doc);
        }
        // And the place removed.
        let mut doc = full.clone();
        let mut at = &mut doc;
        for key in &path[..path.len() - 1] {
            at = match key {
                Value::String(k) => at.get_mut(k.as_str()).unwrap(),
                _ => at.get_mut(key.as_u64().unwrap() as usize).unwrap(),
            };
        }
        match &path[path.len() - 1] {
            Value::String(k) => {
                at.as_object_mut().unwrap().shift_remove(k.as_str());
            }
            i => {
                at.as_array_mut()
                    .unwrap()
                    .remove(i.as_u64().unwrap() as usize);
            }
        }
        docs.push(doc);
    }
    // Whole documents of the wrong kind, a newer version, an unknown key with it.
    docs.extend([
        json!([]),
        json!("doc"),
        json!(null),
        json!({}),
        json!({"format": "agent-pipeline", "schemaVersion": 2, "nonsense": 1}),
        json!({"format": "agent-pipeline", "schemaVersion": 1.0, "name": "a", "entry": "a", "nodes": [{"id": "a"}], "edges": []}),
        json!({"format": "agent-pipeline", "schemaVersion": "1"}),
    ]);
    assert!(docs.len() > 1000, "{}", docs.len());
    assert_same_validation(&docs);
}

#[test]
fn settings_and_agent_settings_give_the_same_issues() {
    let full = fixtures()["full"].clone();
    let settings = [
        json!({"agent": {"maxOutputTokens": -1}}),
        json!({"agent": {"maxOutputTokens": 1.5}}),
        json!({"agent": {"maxOutputTokens": 1_000_001}}),
        json!({"agent": {"maxOutputTokens": 0, "maxSteps": 64, "thinking": "max", "temperature": 2, "planning": true, "synthesize": false}}),
        json!({"agent": {"maxSteps": 0}}),
        json!({"agent": {"maxSteps": "8"}}),
        json!({"agent": {"thinking": "extreme"}}),
        json!({"agent": {"temperature": 3}}),
        json!({"agent": {"planning": "off", "synthesize": 0, "budget": 5}}),
        json!({"agent": "fast"}),
        json!({"agent": null}),
        json!({"apiKey": {"$secret": "OPENAI_KEY"}, "token": ""}),
        json!({"apiKey": {"$secret": "lower"}}),
        json!({"auth": {"$secret": "X", "more": 1}}),
        json!({"db": {"password": "correct horse"}}),
        json!({"list": [{"token": "hunter2-hunter2"}, "plain", 1, null, true]}),
        json!({"a": {"b": {"c": {"d": {"e": {"f": {"g": {"h": {"i": 1}}}}}}}}}),
        json!({"a": {"b": {"c": {"d": {"e": {"f": {"g": {"h": 1}}}}}}}}),
        json!({"a": [[[[[[[[["deep"]]]]]]]]]}),
        json!({"big": "z".repeat(20_001)}),
        json!({"ghp_ffffffffffffffffffffffffffffffffffff": 1}),
        json!({"authorization": "Bearer ffffffffffffffffffffffff"}),
        json!({"githubToken": "x"}),
        json!({"tokenizer": "cl100k", "maxTokens": 400}),
        json!([1, 2]),
        json!("s"),
    ];
    let docs: Vec<Value> = settings
        .iter()
        .map(|s| {
            let mut d = full.clone();
            d["nodes"][1]["settings"] = s.clone();
            d
        })
        .collect();
    assert_same_validation(&docs);
}

#[test]
fn guard_a_secret_value_is_never_echoed_in_an_issue() {
    let fx = fixtures();
    let key = fx["fake"]["openai"].as_str().unwrap().to_string();
    let mut doc = fx["full"].clone();
    doc["nodes"][0]["instructions"] = json!(format!("key: {key}"));
    doc["description"] = json!(key);
    doc["nodes"][1]["settings"] = json!({"apiKey": key, "nested": [{"x": key}]});
    let errors = validate_pipeline_document(&doc).unwrap_err();
    assert_eq!(errors.len(), 4, "{}", format_pipeline_issues(&errors));
    let text = serde_json::to_string(&errors).unwrap();
    assert!(
        !text.contains(&key[3..15]),
        "the value must not be in the issues"
    );
    assert!(
        errors
            .iter()
            .all(|e| e.code == PipelineFormatIssueCode::SecretValue)
    );
}

#[test]
fn guard_secrets_are_found_wherever_a_string_is() {
    let fx = fixtures();
    let github = fx["fake"]["github"].as_str().unwrap();
    let places: [(&str, Value); 6] = [
        ("/title", json!(github)),
        ("/nodes/0/name", json!(github)),
        ("/nodes/1/routes/0/label", json!(github)),
        ("/edges/3/when/text", json!(github)),
        ("/nodes/1/settings/tags/1", json!(github)),
        ("/$schema", json!(github)),
    ];
    for (at, value) in places {
        let mut doc = fx["full"].clone();
        *doc.pointer_mut(at).unwrap() = value;
        let errors = validate_pipeline_document(&doc).unwrap_err();
        assert!(
            errors
                .iter()
                .any(|e| e.path == at && e.code == PipelineFormatIssueCode::SecretValue),
            "{at}: {}",
            format_pipeline_issues(&errors)
        );
    }
}

#[test]
fn secret_detection_is_the_typescripts() {
    let fx = fixtures();
    let mut texts: Vec<String> = fx["fake"]
        .as_object()
        .unwrap()
        .values()
        .map(|v| v.as_str().unwrap().to_string())
        .collect();
    for fake in texts.clone() {
        assert!(looks_like_secret(&fake), "{fake}");
    }
    texts.extend(
        [
            "Summarize the request in three bullet points.",
            "Use maxTokens 400 and a temperature of 0.2.",
            "chapter_12_section_3_paragraph_4_line_5_word_6",
            "https://example.com/docs/getting-started/installation-guide",
            "The token budget is small; keep answers short.",
            "pipeline-v2-stage1-review-loop-with-many-words-in-it",
            "token: abcdefgh",
            "TOKEN = 'abc'",
            "secret_key=\"abcdefghij\"",
            "x-sk-aaaaaaaaaaaaaaaaaaaa",
            "ask-aaaaaaaaaaaaaaaaaaaa",
            "AKIAFFFFFFFFFFFFFFFFF",
            "ASIAFFFFFFFFFFFFFFFF",
            "basic\tQWxhZGRpbjpvcGVuIHNlc2FtZQ==",
            "BEARER abc",
            "xoxb-1234567890",
            "glpat-aaaaaaaaaaaaaaaaaaaa",
            "sk_live_aaaaaaaaaaaaaaaa",
            "github_pat_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            "hf_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            "a1b2c3d4e5f6a7b8c9d0",
            "Q1w2E3r4T5y6U7i8O9p0A1s2D3f4G5h6J7k8",
            "été-sk-aaaaaaaaaaaaaaaaaaaaa",
            "ésk-aaaaaaaaaaaaaaaaaaaaa",
            "",
        ]
        .map(str::to_string),
    );
    let questions: Vec<Value> = texts.iter().map(|t| q("secretKind", json!(t))).collect();
    for (text, kind) in texts.iter().zip(ts(&questions)) {
        assert_eq!(
            secret_kind_of(text).map(SecretKind::as_str),
            kind.as_str(),
            "{text}"
        );
    }
    let keys = [
        "apiKey",
        "github_token",
        "Authorization",
        "maxTokens",
        "temperature",
        "tokenizer",
        "PRIVATE_KEY",
        "credentials",
        "auth",
        "oauth",
        "client-secret",
        "passwd",
        "mySecret",
        "secretive",
        "",
    ];
    let questions: Vec<Value> = keys.iter().map(|k| q("isSecretKey", json!(k))).collect();
    for (key, is) in keys.iter().zip(ts(&questions)) {
        assert_eq!(json!(is_secret_key(key)), is, "{key}");
    }
}

#[test]
fn guard_the_secret_scan_is_linear() {
    let t0 = Instant::now();
    for s in [
        "a1".repeat(50_000),
        "password".repeat(10_000),
        "sk-".repeat(30_000),
        "=".repeat(100_000),
        "bearer ".repeat(20_000),
        "a".repeat(1_000_000),
    ] {
        secret_kind_of(&s);
    }
    assert!(t0.elapsed().as_secs() < 5);
}

#[test]
fn guard_at_most_500_issues_and_the_bounds_of_a_document() {
    // 200 nodes: each with five bad fields - the issues stop at 500.
    let nodes: Vec<Value> = (0..200)
        .map(|_| json!({"id": "a b", "name": 1, "tools": "x", "join": "x", "position": 1}))
        .collect();
    let doc = json!({"format": "agent-pipeline", "schemaVersion": 1, "name": "x", "entry": "a", "nodes": nodes, "edges": []});
    assert_eq!(
        validate_pipeline_document(&doc).unwrap_err().len(),
        PIPELINE_FORMAT_MAX_ISSUES
    );
    // More nodes, edges, routes, names than the format takes.
    let many = |n: usize, f: &dyn Fn(usize) -> Value| -> Value { (0..n).map(f).collect() };
    let base = fixtures()["minimal"].clone();
    let cases: Vec<(Value, &str)> = vec![
        (
            {
                let mut d = base.clone();
                d["nodes"] = many(201, &|i| json!({"id": format!("n{i}")}));
                d
            },
            "/nodes",
        ),
        (
            {
                let mut d = base.clone();
                d["edges"] = many(
                    1001,
                    &|i| json!({"id": format!("e{i}"), "from": "a", "to": "a"}),
                );
                d
            },
            "/edges",
        ),
        (
            {
                let mut d = base.clone();
                d["nodes"][0]["routes"] = many(21, &|i| json!({"label": format!("r{i}")}));
                d
            },
            "/nodes/0/routes",
        ),
        (
            {
                let mut d = base.clone();
                d["nodes"][0]["tools"] = many(101, &|i| json!(format!("t{i}")));
                d
            },
            "/nodes/0/tools",
        ),
        (
            {
                let mut d = base.clone();
                d["nodes"][0]["secrets"] = many(51, &|i| json!(format!("S{i}")));
                d
            },
            "/nodes/0/secrets",
        ),
        (
            {
                let mut d = base.clone();
                d["nodes"][0]["settings"] =
                    json!({"a": {"b": {"c": {"d": {"e": {"f": {"g": {"h": {"i": 1}}}}}}}}});
                d
            },
            "/nodes/0/settings/a/b/c/d/e/f/g/h/i",
        ),
    ];
    for (doc, at) in &cases {
        let errors = validate_pipeline_document(doc).unwrap_err();
        assert!(
            errors
                .iter()
                .any(|e| e.path == *at && e.code == PipelineFormatIssueCode::TooMany),
            "{at}: {}",
            format_pipeline_issues(&errors)
        );
    }
    let docs: Vec<Value> = cases.into_iter().map(|(d, _)| d).collect();
    assert_same_validation(&docs);
}

/// Documents as people and tools write them (the ui package's `samples`).
fn samples(fx: &Value) -> Vec<Value> {
    vec![
        fx["full"].clone(),
        fx["minimal"].clone(),
        json!({
            "format": "agent-pipeline", "schemaVersion": 1, "name": "research-brief",
            "title": "Research brief", "description": "Plan, research two angles, write and review.",
            "entry": "plan",
            "nodes": [
                {"id": "plan", "name": "Plan", "instructions": "NODE=plan", "position": {"x": 0, "y": 120}},
                {"id": "writer", "name": "Writer", "instructions": "NODE=writer", "position": {"x": 600, "y": 120}, "join": "all"},
                {"position": {"y": 120, "x": 900}, "routes": [{"description": "good", "label": "approve"}, {"label": "revise"}], "instructions": "NODE=reviewer", "id": "reviewer"},
            ],
            "edges": [
                {"from": "plan", "to": "writer", "id": "e1"},
                {"id": "e2", "from": "writer", "to": "reviewer"},
                {"when": {"label": "revise", "kind": "route"}, "to": "writer", "from": "reviewer", "id": "e3"},
            ],
        }),
        json!({
            "schemaVersion": 1, "format": "agent-pipeline", "name": "review", "title": "review",
            "entry": "a", "limits": {"maxRuns": 9, "maxNodeVisits": 2, "onLimit": "stop"},
            "nodes": [{"instructions": "NODE=a", "id": "a", "tools": ["word_count"]}, {"id": "b"}],
            "edges": [{"id": "ab", "from": "a", "to": "b", "when": {"caseSensitive": true, "text": "ok", "kind": "contains"}}],
        }),
    ]
}

#[test]
fn the_converters_give_the_typescripts_json_key_for_key() {
    let fx = fixtures();
    let docs = samples(&fx);
    let defs = ts(&docs
        .iter()
        .map(|d| q("toDefinition", d.clone()))
        .collect::<Vec<_>>());
    let mut questions = vec![];
    for (d, def) in docs.iter().zip(&defs) {
        questions.push(q("toDefinition", d.clone()));
        questions.push(q("canonical", d.clone()));
        questions.push(q("toDocument", json!([def, {"base": d}])));
        questions.push(q("toDocument", json!([def, {}])));
        questions.push(q(
            "toDocument",
            json!([def, {"name": "other-name", "description": "D"}]),
        ));
    }
    let answers = ts(&questions);
    for (i, d) in docs.iter().enumerate() {
        let doc = valid(d);
        let def = document_to_definition(&doc);
        let a = &answers[i * 5..i * 5 + 5];
        same_text(&def, &a[0], "toDefinition");
        same_text(&canonical_pipeline_document(&doc), &a[1], "canonical");
        let with = |name: Option<&str>, description: Option<&str>, base: bool| {
            definition_to_document(
                &def,
                DefinitionToDocumentOptions {
                    name: name.map(str::to_string),
                    description: description.map(str::to_string),
                    base: base.then_some(&doc),
                },
            )
        };
        same_text(&with(None, None, true), &a[2], "toDocument with base");
        same_text(&with(None, None, false), &a[3], "toDocument");
        same_text(
            &with(Some("other-name"), Some("D"), false),
            &a[4],
            "toDocument named",
        );
        // Round trip: document -> engine -> document is the same pipeline (a title equal to the
        // name is no title: `docs[3]`).
        assert!(pipeline_documents_equal(
            &valid(&with(None, None, true)),
            &doc
        ));
        if i < 3 {
            assert_eq!(&with(None, None, true), d, "round trip");
        }
        // The engine accepts what the converter makes.
        assert!(validate_pipeline(&def).ok(), "{def}");
        assert!(prepare_pipeline(&def).is_ok());
        // Canonical is a fixed point, byte for byte.
        let c = canonical_pipeline_document(&doc);
        same_text(
            &canonical_pipeline_document(&valid(&c)),
            &c,
            "canonical fixed point",
        );
    }
    // An editor's definition (no edge ids, a title): the TypeScript's document.
    let editor = json!({
        "version": 1, "name": "Triage Bot", "entry": "in",
        "nodes": [
            {"id": "in", "name": "Intake", "routes": [{"label": "bug"}, {"label": "other"}], "position": {"x": 1, "y": 2}, "evil": 1},
            {"id": "bug", "instructions": "File it."},
            {"id": "other", "tools": ["word_count"]},
        ],
        "edges": [
            {"from": "in", "to": "bug", "when": {"kind": "route", "label": "bug"}},
            {"from": "in", "to": "other", "when": {"kind": "otherwise"}},
        ],
        "extra": true,
    });
    let doc = definition_to_document(&editor, DefinitionToDocumentOptions::default());
    same_text(
        &doc,
        &one("toDocument", json!([editor, {}])),
        "editor's definition",
    );
    assert_eq!(doc["name"], "triage-bot");
    assert_eq!(doc["title"], "Triage Bot");
    assert!(doc.get("extra").is_none() && doc["nodes"][0].get("evil").is_none());
    valid(&doc);
}

#[test]
fn the_converters_never_carry_what_the_engine_must_not_see() {
    let fx = fixtures();
    let def = document_to_definition(&valid(&fx["full"]));
    let text = def.to_string();
    for leak in [
        "\"secrets\"",
        "\"format\"",
        "\"schemaVersion\"",
        "\"description\":\"A writer",
    ] {
        assert!(!text.contains(leak), "{leak}");
    }
    assert_eq!(def["name"], "Review loop");
    // Settings and their secret references go through untouched (the runner resolves them).
    assert_eq!(
        def["nodes"][1]["settings"]["auth"],
        json!({"$secret": "GITHUB_TOKEN"})
    );
    // An editor save keeps the secrets of the nodes that still exist, and drops the rest.
    let base = valid(&fx["full"]);
    let mut edited = document_to_definition(&base);
    edited["nodes"]
        .as_array_mut()
        .unwrap()
        .retain(|n| n["id"] != "publish");
    edited["edges"]
        .as_array_mut()
        .unwrap()
        .retain(|e| e["from"] != "publish" && e["to"] != "publish");
    let next = definition_to_document(
        &edited,
        DefinitionToDocumentOptions {
            base: Some(&base),
            ..Default::default()
        },
    );
    assert_eq!(next["nodes"][1]["secrets"], json!(["GITHUB_TOKEN"]));
    assert_eq!(next["description"], fx["full"]["description"]);
    valid(&next);
}

#[test]
fn documents_equal_as_the_typescript_says() {
    let fx = fixtures();
    let docs = samples(&fx);
    let base = docs[2].clone();
    let edit = |f: &dyn Fn(&mut Value)| {
        let mut d = base.clone();
        f(&mut d);
        d
    };
    let changed = vec![
        edit(&|d| d["nodes"][0]["position"]["x"] = json!(20)),
        edit(&|d| d["nodes"][0]["instructions"] = json!("NODE=plan!")),
        edit(&|d| d["nodes"][2]["routes"][0]["label"] = json!("accept")),
        edit(&|d| d["description"] = json!("other")),
        edit(&|d| d["title"] = json!("Another")),
        edit(&|d| d["nodes"].as_array_mut().unwrap().reverse()),
        edit(&|d| {
            d["edges"].as_array_mut().unwrap().pop();
        }),
        // A change: the title made the name (the base has a title of its own).
        edit(&|d| d["title"] = json!("research-brief")),
        // Not a change: the key order.
        edit(&|d| {
            let o = d.as_object_mut().unwrap();
            let title = o.shift_remove("title").unwrap();
            o.insert("title".into(), title);
        }),
    ];
    let mut questions = vec![];
    for c in &changed {
        questions.push(q("equal", json!([c, base])));
    }
    for d in &docs {
        let back = one(
            "toDocument",
            json!([one("toDefinition", d.clone()), {"base": d}]),
        );
        questions.push(q("equal", json!([back, d])));
    }
    let answers = ts(&questions);
    for (c, answer) in changed.iter().zip(&answers) {
        let rust = pipeline_documents_equal(&valid(c), &valid(&base));
        assert_eq!(json!(rust), *answer, "{c}");
    }
    assert_eq!(answers[..8], vec![json!(false); 8]);
    assert_eq!(answers[8], json!(true));
    // A title equal to the name is no title (`docs[3]`: "review").
    let mut untitled = docs[3].clone();
    untitled.as_object_mut().unwrap().shift_remove("title");
    assert_eq!(one("equal", json!([untitled, docs[3]])), json!(true));
    assert!(pipeline_documents_equal(
        &valid(&untitled),
        &valid(&docs[3])
    ));
    for d in &docs {
        let doc = valid(d);
        let back = definition_to_document(
            &document_to_definition(&doc),
            DefinitionToDocumentOptions {
                name: doc.name().map(str::to_string),
                base: Some(&doc),
                ..Default::default()
            },
        );
        assert!(pipeline_documents_equal(&valid(&back), &doc));
    }
}

#[test]
fn references_and_unresolved_ones_are_the_typescripts() {
    let fx = fixtures();
    let doc = valid(&fx["full"]);
    let refs: Vec<String> = pipeline_references(&doc)
        .iter()
        .map(|r| format!("{}:{}@{}", r.kind.as_str(), r.name, r.path))
        .collect();
    assert_eq!(
        refs,
        [
            "model:gpt-5-mini@/nodes/0/model",
            "tool:word_count@/nodes/0/tools/0",
            "secret:GITHUB_TOKEN@/nodes/1/secrets/0",
            "secret:GITHUB_TOKEN@/nodes/1/settings/auth",
            "mcpServer:docs@/nodes/2/mcpServers/0",
        ]
    );
    let all = |secrets: bool| PipelineResolvers {
        tools: Some(PipelineResolvable::names(["word_count"])),
        models: Some(PipelineResolvable::Predicate(Box::new(|_| true))),
        mcp_servers: Some(PipelineResolvable::names(["docs"])),
        secrets: secrets.then(|| PipelineResolvable::names(["GITHUB_TOKEN"])),
        skills: None,
    };
    assert!(unresolved_references(&doc, &all(true)).is_empty());
    let answers = ts(&[
        q("references", fx["full"].clone()),
        q(
            "unresolved",
            json!([fx["full"], {"tools": ["word_count"], "models": ["gpt-5-mini"], "mcpServers": ["docs"]}]),
        ),
        q("unresolved", json!([fx["full"], {}])),
    ]);
    assert_eq!(
        serde_json::to_value(pipeline_references(&doc)).unwrap(),
        answers[0]
    );
    assert_eq!(
        serde_json::to_value(unresolved_references(&doc, &all(false))).unwrap(),
        answers[1]
    );
    // A missing kind resolves nothing (mutation: treating absent as "anything" fails here).
    let none = unresolved_references(&doc, &PipelineResolvers::default());
    assert_eq!(none.len(), 5);
    assert_eq!(serde_json::to_value(none).unwrap(), answers[2]);
}

#[test]
fn names_of_titles_are_the_typescripts() {
    let texts = [
        "Research & Review!",
        "123 go",
        "***",
        &"x".repeat(200),
        "Café Été",
        "Ｆｕｌｌ ｗｉｄｔｈ",
        "ﬁle ligature",
        "--a--b--",
        "_under_score_",
        &format!("a{}", "-b".repeat(40)),
        "Straße",
        "İstanbul",
        "",
    ];
    let questions: Vec<Value> = texts.iter().map(|t| q("nameOf", json!(t))).collect();
    for (text, name) in texts.iter().zip(ts(&questions)) {
        assert_eq!(pipeline_name_of(text), name.as_str().unwrap(), "{text}");
    }
}

#[test]
fn agent_settings_are_the_typescripts() {
    let values = [
        json!(null),
        json!({"agent": {"maxSteps": 0, "thinking": "high"}}),
        json!({"agent": {"thinking": "xhigh"}}),
        json!({"agent": {"planning": "no", "synthesize": false}}),
        json!({"agent": {"maxOutputTokens": 0, "temperature": 0.2, "maxSteps": 8}}),
        json!({"agent": "x"}),
        json!({"agent": {"maxOutputTokens": 16000.0}}),
    ];
    let mut questions = vec![];
    for v in &values {
        questions.push(q("agentSettingsOf", v.clone()));
        questions.push(q("agentSettingsProblems", v["agent"].clone()));
    }
    let answers = ts(&questions);
    for (i, v) in values.iter().enumerate() {
        let a = node_agent_settings_of(Some(v));
        let mut rust = serde_json::Map::new();
        if let Some(n) = a.max_output_tokens {
            rust.insert("maxOutputTokens".into(), json!(n));
        }
        if let Some(n) = a.max_steps {
            rust.insert("maxSteps".into(), json!(n));
        }
        if let Some(t) = &a.thinking {
            rust.insert("thinking".into(), json!(t));
        }
        if let Some(t) = a.temperature {
            rust.insert("temperature".into(), json!(t));
        }
        if let Some(b) = a.planning {
            rust.insert("planning".into(), json!(b));
        }
        if let Some(b) = a.synthesize {
            rust.insert("synthesize".into(), json!(b));
        }
        assert_eq!(Value::Object(rust), answers[i * 2], "{v}");
        let agent = v.get("agent").filter(|a| !a.is_null());
        let problems: Vec<Value> = node_agent_settings_problems(agent)
            .into_iter()
            .map(|(k, m)| json!([k, m]))
            .collect();
        assert_eq!(Value::Array(problems), answers[i * 2 + 1], "{v}");
    }
    // `with_node_agent_settings`: replaces `agent` only.
    let cases = [
        (
            json!(null),
            PipelineNodeAgentSettings {
                planning: Some(false),
                ..Default::default()
            },
            json!({"planning": false}),
        ),
        (
            json!({"imageFolder": "/m", "agent": {"maxSteps": 2}}),
            PipelineNodeAgentSettings::default(),
            json!({}),
        ),
        (
            json!({"agent": {"maxSteps": 2}}),
            PipelineNodeAgentSettings::default(),
            json!({}),
        ),
        (
            json!({"a": 1}),
            PipelineNodeAgentSettings {
                max_steps: Some(3),
                thinking: Some("low".into()),
                ..Default::default()
            },
            json!({"maxSteps": 3, "thinking": "low"}),
        ),
    ];
    for (settings, agent, agent_json) in cases {
        let rust = with_node_agent_settings(Some(&settings).filter(|s| !s.is_null()), &agent)
            .unwrap_or(Value::Null);
        let answer = one("withAgentSettings", json!([settings, agent_json]));
        same_text(&rust, &answer, "withNodeAgentSettings");
    }
}

#[test]
fn applying_agent_settings_to_a_nodes_config() {
    use dudko_agent::config::{AgentConfig, Planning, Synthesize};
    let mut base = AgentConfig::new(
        dudko_agent::providers::registry::ProviderModelSpec::new("openai-compatible", "m")
            .base_url("http://x"),
    );
    base.stage_thinking.insert(
        dudko_agent::thinking::Stage::Executor,
        Some(dudko_agent::thinking::ThinkingConfig::level("high")),
    );
    let settings = json!({"agent": {"maxOutputTokens": 0, "maxSteps": 8, "thinking": "off", "temperature": 0.5, "planning": false, "synthesize": true}});
    let c = apply_node_agent_settings(base.clone(), Some(&settings));
    let per_call = c.limits.unwrap().per_call.unwrap();
    assert_eq!(
        (per_call.executor, per_call.synthesizer),
        (Some(0), Some(0))
    );
    assert_eq!(per_call.planner, None);
    assert_eq!(c.max_steps_per_task, Some(8));
    assert_eq!(c.thinking.unwrap().level.as_deref(), Some("none"));
    assert!(c.stage_thinking.is_empty());
    assert_eq!(c.temperature, Some(0.5));
    assert_eq!(c.planning, Planning::Off);
    assert_eq!(c.synthesize, Synthesize::On);
    // Invalid values are not read; absent ones leave the config as it is.
    let bad = json!({"agent": {"maxSteps": 0, "thinking": "extreme"}});
    let c = apply_node_agent_settings(base.clone(), Some(&bad));
    assert_eq!(c.max_steps_per_task, None);
    assert!(c.thinking.is_none() && !c.stage_thinking.is_empty());
    assert!(c.limits.is_none());
}

#[test]
fn the_json_schema_is_the_typescripts() {
    let schema = pipeline_document_json_schema();
    assert_eq!(schema, one("schema", Value::Null));
    assert_eq!(schema["$id"], PIPELINE_DOCUMENT_SCHEMA_ID);
    // Its patterns compile, and are the validator's.
    let text = schema.to_string();
    for p in [
        PIPELINE_NAME_PATTERN,
        PIPELINE_NODE_ID_PATTERN,
        PIPELINE_EDGE_ID_PATTERN,
        PIPELINE_TOOL_NAME_PATTERN,
        PIPELINE_SERVER_NAME_PATTERN,
        PIPELINE_MODEL_PATTERN,
        SECRET_NAME_PATTERN,
    ] {
        assert!(text.contains(&serde_json::to_string(p).unwrap()), "{p}");
        regex::Regex::new(p).unwrap();
    }
    same_text(
        &empty_pipeline_document("pipeline"),
        &one("emptyDocument", json!("pipeline")),
        "empty document",
    );
}

#[test]
fn guard_a_secret_named_key_takes_no_value_only_a_reference() {
    let mut doc = fixtures()["full"].clone();
    doc["nodes"][1]["settings"] = json!({
        "db": {"password": "correct horse"},
        "list": [{"token": "plain words"}],
        "apiKey": {"$secret": "OPENAI_KEY"},
        "maxTokens": 400,
    });
    let errors = validate_pipeline_document(&doc).unwrap_err();
    let at: Vec<(&str, &str)> = errors
        .iter()
        .map(|e| (e.path.as_str(), e.code.as_str()))
        .collect();
    assert_eq!(
        at,
        [
            ("/nodes/1/settings/db/password", "secret_value"),
            ("/nodes/1/settings/list/0/token", "secret_value"),
        ]
    );
    assert!(errors[0].message.contains("\"password\" names a secret"));
    assert!(
        !serde_json::to_string(&errors)
            .unwrap()
            .contains("correct horse")
    );
}
