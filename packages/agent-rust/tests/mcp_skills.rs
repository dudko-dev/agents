//! MCP skills: the rules on a server's entries, the names and caps of the catalog, the files a
//! loaded skill may read, the person's consent before a skill's text enters the model's
//! context, the verified read (size, digest, frontmatter), the frontmatter reader - against the
//! REAL test MCP server (`packages/test-servers`, `skills: true`, 2026-07-28) - and the rule
//! that only ever tightens: code that runs while the run acts on an MCP skill is asked. A
//! security boundary: every guard here has a mutation check (CLAUDE.md, "MCP").

mod common;
mod mcp_support;

use common::{Reply, Seen, openai_json, openai_text, openai_tool_call, serve_with, system_of};
use dudko_agent::mcp::frontmatter::{frontmatter_differences, parse_mcp_skill_markdown};
use dudko_agent::mcp::*;
use dudko_agent::skills::define_skill;
use dudko_agent::tools::approval::{
    ToolApprovalConfig, ToolApprovalDecision, ToolApprovalMode, ToolApprovalRequest,
    ToolPermission, tighten_for_mcp_skills,
};
use dudko_agent::{
    AgentConfig, EventEnvelope, MemoryRunStore, ParkedItem, ProviderModelSpec, RunOptions,
    RunResult, Skill, ToolMode, create_agent, define_tool,
};
use indexmap::IndexMap;
use mcp_support::LocalMcp;
use serde_json::{Map, Value, json};
use std::collections::HashSet;
use std::sync::{Arc, Mutex};

const SELF: &str = "skill://acme/git-workflow/SKILL.md";

fn digest(c: char) -> String {
    format!("sha256:{}", c.to_string().repeat(64))
}

fn obj(v: Value) -> Map<String, Value> {
    v.as_object().unwrap().clone()
}

/// A server's entry, honest by default.
fn entry(uri: &str, name: &str, description: &str, resources: Option<Value>) -> Value {
    json!({
        "uri": uri,
        "frontmatter": {"name": name, "description": description},
        "resources": resources
            .unwrap_or_else(|| json!([{"uri": uri, "digest": digest('a'), "size": 10}])),
    })
}

fn honest() -> Value {
    entry(SELF, "git-workflow", "Branches and commits", None)
}

#[test]
fn guard_an_entry_a_skill_md_of_a_named_directory_its_name_a_description_its_files() {
    assert_eq!(mcp_skill_entry_refusal(&honest()), None);
    assert_eq!(
        mcp_skill_entry_refusal(&Value::Null).as_deref(),
        Some("not a skill entry (no uri)")
    );
    let refused = |e: Value, text: &str| {
        let said = mcp_skill_entry_refusal(&e).unwrap_or_default();
        assert!(said.contains(text), "{said:?} lacks {text:?}");
    };
    let with = |resources: Value| entry(SELF, "git-workflow", "d", Some(resources));
    let file = |uri: &str| json!({"uri": uri, "digest": digest('b'), "size": 1});
    refused(
        entry("skill://SKILL.md", "git-workflow", "d", None),
        "not the SKILL.md of a named skill directory",
    );
    refused(entry(SELF, "Bad Name", "d", None), "is not a skill name");
    refused(
        entry(SELF, "other", "d", None),
        "names the skill \"git-workflow\" but its frontmatter name is \"other\"",
    );
    refused(
        entry(SELF, "git-workflow", "  ", None),
        "the frontmatter has no description",
    );
    refused(with(json!("dynamic")), "generated");
    refused(
        with(json!([file("skill://acme/other/x.md")])),
        "is not a file of the skill",
    );
    refused(
        with(json!([file("skill://acme/git-workflow/x.md")])),
        "does not list",
    );
    refused(
        with(json!([{"uri": SELF, "digest": "md5:0", "size": 1}])),
        "no sha256 digest",
    );
    refused(
        with(json!([{"uri": SELF, "digest": digest('b'), "size": -1}])),
        "byte size",
    );
    refused(with(json!([file(SELF), file(SELF)])), "more than once");
    refused(
        with(json!([{"uri": SELF, "digest": digest('b'), "size": MCP_SKILL_MAX_TOTAL_BYTES + 1}])),
        &format!("the limit is {MCP_SKILL_MAX_TOTAL_BYTES}"),
    );
    let mut many = vec![file(SELF)];
    many.extend(
        (0..MCP_SKILL_MAX_RESOURCES).map(|i| file(&format!("skill://acme/git-workflow/{i}.md"))),
    );
    refused(
        with(Value::Array(many)),
        &format!("the limit is {MCP_SKILL_MAX_RESOURCES}"),
    );
    // The listing: the entries that pass, and each refusal with its place.
    let (kept, invalid) = partition_mcp_skill_entries(&[honest(), json!({"uri": 3})]);
    assert_eq!((kept.len(), invalid.len()), (1, 1));
    assert_eq!(invalid[0].index, 1);
}

#[test]
fn guard_names_server_skill_by_the_whole_path_on_a_clash_never_taken_twice() {
    let record = |uri: &str, name: &str| mcp_skill_record_of(&obj(entry(uri, name, "d", None)));
    let mut taken = HashSet::from(["local/git-workflow".to_string()]);
    let names = assign_mcp_skill_names(
        "local",
        &[
            record(SELF, "git-workflow"),
            record("skill://acme/billing/refunds/SKILL.md", "refunds"),
            record("skill://acme/support/refunds/SKILL.md", "refunds"),
        ],
        &mut taken,
    );
    assert_eq!(
        names,
        [
            "local/git-workflow~2",
            "local/acme/billing/refunds",
            "local/acme/support/refunds"
        ]
    );
    assert!(is_mcp_skill_catalog_name("local/x"));
    assert!(!is_mcp_skill_catalog_name("host-skill"));
    // A host skill can never be named like an MCP skill: the "/" is refused.
    assert!(define_skill(Skill::new("local/x", "d", "")).is_err());
}

#[test]
fn guard_caps_per_server_and_in_all_every_cut_said() {
    let servers = vec![
        ("a".to_string(), (0..40).collect::<Vec<i32>>()),
        ("b".to_string(), (0..40).collect()),
    ];
    let (kept, notices) =
        select_mcp_skills(&servers, MCP_SKILLS_MAX_PER_SERVER, MCP_SKILLS_MAX_TOTAL);
    assert_eq!(
        kept.iter().filter(|(s, _)| s == "a").count(),
        MCP_SKILLS_MAX_PER_SERVER
    );
    assert_eq!(kept.len(), MCP_SKILLS_MAX_TOTAL);
    assert_eq!(notices.len(), 2);
}

#[test]
fn guard_a_file_only_by_a_path_its_entry_lists_never_a_uri_an_absolute_path_or_dot_dot() {
    let files = [
        "references/FORMS.md".to_string(),
        "scripts/extract.py".to_string(),
    ];
    assert_eq!(
        resolve_mcp_skill_file(&files, "./references/FORMS.md").as_deref(),
        Ok("references/FORMS.md")
    );
    for bad in [
        "../x",
        "/etc/passwd",
        "skill://other/SKILL.md",
        "a\\b",
        "references/../x",
    ] {
        let said = resolve_mcp_skill_file(&files, bad).unwrap_err();
        assert!(said.contains("is not a path inside"), "{bad}: {said}");
    }
    assert!(
        resolve_mcp_skill_file(&files, "NEW.md")
            .unwrap_err()
            .contains("has no file")
    );
    assert_eq!(
        mcp_skill_file_path(SELF, "skill://acme/git-workflow/a/b.md").as_deref(),
        Some("a/b.md")
    );
    assert_eq!(
        mcp_skill_file_path(SELF, "skill://acme/git-workflow/../x.md"),
        None
    );
    assert_eq!(mcp_skill_file_path(SELF, "skill://acme/other/x.md"), None);
}

#[test]
fn guard_consent_never_refused_in_the_run_allowed_the_server_the_skill_in_that_order() {
    use McpSkillConsent::{Ask, Never, OncePerSkill};
    let mut grants = McpSkillGrants::default();
    let mut run = McpSkillRunConsent::default();
    assert_eq!(
        decide_mcp_skill_consent(Never, "s", "k", false, &grants, &run),
        McpSkillDecision::Allow
    );
    assert_eq!(
        decide_mcp_skill_consent(OncePerSkill, "s", "k", false, &grants, &run),
        McpSkillDecision::Ask
    );
    record_mcp_skill_consent(OncePerSkill, "s", "k", true, false, &mut grants, &mut run);
    assert_eq!(
        decide_mcp_skill_consent(OncePerSkill, "s", "k", false, &grants, &run),
        McpSkillDecision::Allow
    );
    // A new run: once-per-skill holds, ask does not.
    let mut run2 = McpSkillRunConsent::default();
    assert_eq!(
        decide_mcp_skill_consent(OncePerSkill, "s", "k", false, &grants, &run2),
        McpSkillDecision::Allow
    );
    assert_eq!(
        decide_mcp_skill_consent(Ask, "s", "k", false, &grants, &run2),
        McpSkillDecision::Ask
    );
    // "Always for this server".
    grants.servers.insert("s".into());
    assert_eq!(
        decide_mcp_skill_consent(Ask, "s", "k", false, &grants, &run2),
        McpSkillDecision::Allow
    );
    // A no in this run outranks every grant.
    run2.denied.insert("k".into());
    assert_eq!(
        decide_mcp_skill_consent(OncePerSkill, "s", "k", false, &grants, &run2),
        McpSkillDecision::Deny
    );
    // A refusal is recorded for the run only; a yes under `ask` is not kept past it.
    let (mut g, mut r) = (McpSkillGrants::default(), McpSkillRunConsent::default());
    record_mcp_skill_consent(Ask, "s", "k", true, false, &mut g, &mut r);
    assert!(g.skills.is_empty() && g.servers.is_empty() && r.allowed.contains("k"));
    record_mcp_skill_consent(Ask, "s", "n", false, true, &mut g, &mut r);
    assert!(g.servers.is_empty() && r.denied.contains("n"));
    // The key is bound to the server and to every file's digest.
    let a = mcp_skill_grant_key("s", &obj(honest()));
    let changed = entry(
        SELF,
        "git-workflow",
        "Branches and commits",
        Some(json!([{"uri": SELF, "digest": digest('c'), "size": 10}])),
    );
    assert_ne!(a, mcp_skill_grant_key("s", &obj(changed)));
    assert_ne!(a, mcp_skill_grant_key("t", &obj(honest())));
    assert!(McpSkillConsent::parse("sometimes", "x").is_err());
    assert_eq!(McpSkillConsent::parse("never", "x").unwrap(), Never);
}

#[test]
fn guard_a_file_whose_size_or_digest_is_not_the_entrys_is_refused_an_unlisted_one_too() {
    let text = "hello";
    let skill = |size: u64, digest_of: &str| {
        obj(json!({
            "uri": "skill://s/SKILL.md",
            "frontmatter": {"name": "s", "description": "d"},
            "resources": [
                {"uri": "skill://s/SKILL.md", "digest": digest('0'), "size": 1},
                {"uri": "skill://s/a.md", "digest": mcp_skill_sha256(digest_of.as_bytes()), "size": size},
            ],
        }))
    };
    let result = obj(json!({"contents": [{"uri": "skill://s/a.md", "text": text}]}));
    let reason = |skill: &Map<String, Value>, target: &str| match verify_mcp_skill_read(
        skill,
        Some(target),
        &result,
    ) {
        Err(McpSkillReadError::Verification { reason, .. }) => reason,
        Ok(_) => "ok",
        Err(_) => "other",
    };
    assert_eq!(reason(&skill(5, text), "a.md"), "ok");
    assert_eq!(reason(&skill(99, text), "a.md"), "size");
    assert_eq!(reason(&skill(5, "hellO"), "a.md"), "digest");
    assert_eq!(reason(&skill(5, text), "b.md"), "unlisted");
}

#[test]
fn guard_code_that_runs_while_an_mcp_skill_acts_is_asked_a_deny_stays_a_deny() {
    use ToolPermission::{Allow, Ask, Deny};
    let acting = ["local/x".to_string()];
    assert_eq!(tighten_for_mcp_skills(Allow, true, &acting), Ask);
    assert_eq!(tighten_for_mcp_skills(Allow, true, &[]), Allow);
    assert_eq!(tighten_for_mcp_skills(Allow, false, &acting), Allow);
    assert_eq!(tighten_for_mcp_skills(Deny, true, &acting), Deny);
    assert_eq!(tighten_for_mcp_skills(Ask, true, &acting), Ask);
}

#[test]
fn the_frontmatter_reader_scalars_typed_quoted_block_nested_anything_else_refused() {
    let (frontmatter, body) = parse_mcp_skill_markdown(concat!(
        "---\nname: x\ndescription: \"a: b\"\ncount: 3\nratio: 0.5\non: true\nempty:\n",
        "single: 'it''s'\nmetadata:\n  team: core\n  level: '1'\ntags: [a, b]\n",
        "text: |\n  one\n  two\nfold: >\n  one\n  two\n---\n\nBODY\n",
    ))
    .unwrap();
    assert_eq!(
        Value::Object(frontmatter),
        json!({
            "name": "x",
            "description": "a: b",
            "count": 3,
            "ratio": 0.5,
            "on": true,
            "empty": null,
            "single": "it's",
            "metadata": {"team": "core", "level": "1"},
            "tags": ["a", "b"],
            "text": "one\ntwo\n",
            "fold": "one two\n",
        })
    );
    assert_eq!(body, "\nBODY\n");
    for bad in [
        "no frontmatter",
        "---\nname: x\n",
        "---\nname: x\nname: y\n---\n",
        "---\nkey: &a v\n---\n",
        "---\n- a\n---\n",
        "---\nv: \"open\n---\n",
        "---\nv: a: b\n---\n",
    ] {
        assert!(parse_mcp_skill_markdown(bad).is_err(), "{bad:?}");
    }
    let diff = |a: Value, b: Value| frontmatter_differences(&a, &b, "").len();
    assert_eq!(
        diff(json!({"a": 1, "b": "x"}), json!({"b": "x", "a": 1})),
        0
    );
    assert_eq!(diff(json!({"a": "1"}), json!({"a": 1})), 1);
    assert_eq!(diff(json!({"a": "x"}), json!({"a": "x", "b": "y"})), 1);
}

// ---- against the test server (skills: true, 2026-07-28) ----

fn skills_server() -> LocalMcp {
    LocalMcp::start(json!({"protocol": "modern", "skills": true}))
}

async fn connect(
    s: &LocalMcp,
    consent: Option<McpSkillConsent>,
    logs: Option<Arc<Mutex<Vec<String>>>>,
) -> ConnectedMcp {
    let mut cfg = McpHttpServerConfig::new(s.url());
    cfg.protocol = McpProtocolMode::Modern;
    cfg.skills = Some(McpSkillsOptions {
        consent,
        dynamic: false,
    });
    let opts = ConnectMcpOptions {
        on_log: logs.map(|l| -> McpLog {
            Arc::new(move |level: &str, m: &str| l.lock().unwrap().push(format!("{level} {m}")))
        }),
        ..Default::default()
    };
    let c = connect_mcp_http(IndexMap::from([("local".to_string(), cfg)]), opts).await;
    assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
    c
}

fn catalog(c: &ConnectedMcp) -> Arc<McpSkillCatalog> {
    c.tools()
        .values()
        .find_map(|t| t.mcp.as_ref().and_then(|m| m.skills.clone()))
        .expect("the server's skills")
}

fn uri_of(catalog: &McpSkillCatalog, name: &str) -> String {
    catalog
        .skills()
        .into_iter()
        .find(|s| s.name == name)
        .expect(name)
        .uri
}

#[tokio::test(flavor = "multi_thread")]
async fn listed_into_the_catalog_nothing_read_at_listing_time_off_on_2025_said() {
    let s = skills_server();
    let c = connect(&s, None, None).await;
    let names: Vec<String> = catalog(&c).skills().into_iter().map(|r| r.name).collect();
    for name in ["git-workflow", "pdf-processing", "refunds"] {
        assert!(names.iter().any(|n| n == name), "{names:?}");
    }
    // Guard: nothing of a skill is read at listing time.
    assert_eq!(s.state()["skillReads"], json!([]));
    c.close().await;
    // skills on a 2025 connection: off, and said. (This server speaks 2026-07-28 only.)
    let logs: Arc<Mutex<Vec<String>>> = Arc::default();
    let sink = logs.clone();
    let mut cfg = McpHttpServerConfig::new(s.url());
    cfg.protocol = McpProtocolMode::Legacy;
    cfg.skills = Some(McpSkillsOptions::default());
    let old = connect_mcp_http(
        IndexMap::from([("local".to_string(), cfg)]),
        ConnectMcpOptions {
            on_log: Some(Arc::new(move |_: &str, m: &str| {
                sink.lock().unwrap().push(m.to_string())
            })),
            ..Default::default()
        },
    )
    .await;
    assert!(
        old.tools()
            .values()
            .all(|t| t.mcp.as_ref().is_none_or(|m| m.skills.is_none()))
    );
    old.close().await;
    let said = logs.lock().unwrap().join("\n");
    assert!(said.contains("needs protocol 'auto' or 'modern'"), "{said}");
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_verified_a_digest_a_frontmatter_that_differs_a_file_changed_nothing_of_it_used() {
    let s = skills_server();
    s.set(
        "skillFaults",
        json!({"digest": true, "frontmatter": true, "nameMismatch": true, "oversize": true}),
    );
    let logs: Arc<Mutex<Vec<String>>> = Arc::default();
    let c = connect(&s, None, Some(logs.clone())).await;
    let cat = catalog(&c);
    let names: Vec<String> = cat.skills().into_iter().map(|r| r.name).collect();
    for gone in ["wrong-name", "other-name", "huge"] {
        assert!(!names.iter().any(|n| n == gone), "{names:?}");
    }
    assert!(logs.lock().unwrap().join("\n").contains("refused"));
    let err = cat
        .load(&uri_of(&cat, "tampered"), None, None)
        .await
        .unwrap_err()
        .to_string();
    assert!(err.contains("(digest)"), "{err}");
    let err = cat
        .load(&uri_of(&cat, "drifted"), None, None)
        .await
        .unwrap_err()
        .to_string();
    assert!(err.contains("(frontmatter)"), "{err}");
    // An honest skill, then one of its files changes on the server: refused against the entry
    // the skill was loaded with.
    let loaded = cat
        .load(&uri_of(&cat, "pdf-processing"), None, None)
        .await
        .unwrap();
    assert!(loaded.body.contains("PDF-PROCESSING-BODY"));
    assert_eq!(loaded.files, ["references/FORMS.md", "scripts/extract.py"]);
    s.set("skillFaults", json!({"changedFile": true}));
    let err = cat
        .read_file(&loaded, "references/FORMS.md", None)
        .await
        .unwrap_err()
        .to_string();
    assert!(err.contains("(digest)"), "{err}");
    assert!(cat.read_file(&loaded, "../x", None).await.is_err());
    c.close().await;
}

// ---- the run ----

fn say(seen: &Seen, text: &str) -> Reply {
    if seen.body["stream"] == json!(true) {
        openai_text(text)
    } else {
        openai_json(text)
    }
}

fn tool_results(seen: &Seen) -> usize {
    seen.body["messages"]
        .as_array()
        .map(|m| m.iter().filter(|m| m["role"] == "tool").count())
        .unwrap_or(0)
}

/// A model whose planner picks `skills` and whose executor makes `calls`, one a round.
async fn model(skills: Value, calls: Vec<(&'static str, Value)>) -> common::Server {
    serve_with(move |_, seen| {
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            say(
                seen,
                &json!({"thought": "ok", "steps": [{"description": "Commit it"}], "skills": skills}).to_string(),
            )
        } else if system.contains("You are the EXECUTOR") {
            match calls.get(tool_results(seen)) {
                Some((name, args)) => openai_tool_call(name, args.clone()),
                None => say(seen, "done"),
            }
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "finish", "reason": "done"}"#)
        } else {
            say(seen, "the final answer")
        }
    })
    .await
}

type Asked = Arc<Mutex<Vec<ToolApprovalRequest>>>;

fn config(
    server: &common::Server,
    c: &ConnectedMcp,
    approve: Option<bool>,
) -> (AgentConfig, Asked) {
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    config.tools = c.tools();
    config.max_steps_per_task = Some(8);
    let asked: Asked = Arc::default();
    let sink = asked.clone();
    config.tool_approval = Some(ToolApprovalConfig {
        mode: ToolApprovalMode::Autopilot,
        on_request: approve.map(
            |approve| -> dudko_agent::tools::approval::ToolApprovalHandler {
                Arc::new(move |req, _| {
                    sink.lock().unwrap().push(req);
                    Box::pin(async move {
                        Ok(if approve {
                            ToolApprovalDecision::allow()
                        } else {
                            ToolApprovalDecision::deny("not now")
                        })
                    })
                })
            },
        ),
        ..Default::default()
    });
    (config, asked)
}

async fn run(config: AgentConfig) -> (RunResult, Vec<Value>) {
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = events.clone();
    let agent = create_agent(config).await.unwrap();
    let result = agent
        .run(
            "Commit the change.",
            RunOptions {
                on_event: Some(Arc::new(move |e: &EventEnvelope| {
                    log.lock().unwrap().push(serde_json::to_value(e).unwrap())
                })),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let events = events.lock().unwrap().clone();
    (result, events)
}

fn of_type<'a>(events: &'a [Value], kind: &str) -> Vec<&'a Value> {
    events.iter().filter(|e| e["type"] == kind).collect()
}

fn prompts(server: &common::Server) -> String {
    server
        .requests()
        .iter()
        .map(|r| r.body.to_string())
        .collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_a_skill_the_planner_picks_and_the_person_refuses_is_never_active() {
    let s = skills_server();
    let c = connect(&s, None, None).await;
    let server = model(json!(["local/git-workflow"]), vec![]).await;
    let (config, asked) = config(&server, &c, Some(false));
    let (result, events) = run(config).await;
    assert_eq!(asked.lock().unwrap().len(), 1);
    assert_eq!(of_type(&events, "tool.approval-requested").len(), 1);
    assert!(of_type(&events, "skill.activated").is_empty());
    assert!(result.skills.is_empty());
    // Nothing of the skill reached a prompt.
    assert!(!prompts(&server).contains("GIT-WORKFLOW-BODY"));
    c.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_nobody_to_ask_is_a_no_a_vetted_server_is_not_asked() {
    let s = skills_server();
    let c = connect(&s, None, None).await;
    let load = vec![("load_skill", json!({"name": "local/git-workflow"}))];
    let server = model(json!([]), load.clone()).await;
    let (config_none, _) = config(&server, &c, None);
    let (result, events) = run(config_none).await;
    assert!(of_type(&events, "skill.activated").is_empty());
    assert!(result.skills.is_empty());
    let said = prompts(&server);
    assert!(
        said.contains("no one can be asked"),
        "the model is told why"
    );
    assert!(!said.contains("GIT-WORKFLOW-BODY"));
    c.close().await;
    // consent never: a vetted server's skill is loaded without a question.
    let c = connect(&s, Some(McpSkillConsent::Never), None).await;
    let server = model(json!([]), load).await;
    let (config_never, asked) = config(&server, &c, Some(false));
    let (result, events) = run(config_never).await;
    assert!(asked.lock().unwrap().is_empty());
    assert_eq!(of_type(&events, "skill.activated").len(), 1);
    assert_eq!(result.skills, ["local/git-workflow"]);
    assert!(prompts(&server).contains("GIT-WORKFLOW-BODY"));
    c.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_a_run_the_consent_card_with_the_very_text_then_active_a_file_and_code_asked() {
    let s = skills_server();
    let c = connect(&s, None, None).await;
    let server = model(
        json!([]),
        vec![
            ("load_skill", json!({"name": "local/pdf-processing"})),
            ("load_skill", json!({"name": "local/pdf-processing"})),
            (
                "read_skill_file",
                json!({"name": "local/pdf-processing", "path": "references/FORMS.md"}),
            ),
            (
                "read_skill_file",
                json!({"name": "local/pdf-processing", "path": "../x"}),
            ),
            ("run_code", json!({"code": "1+1"})),
        ],
    )
    .await;
    let (mut config, asked) = config(&server, &c, Some(true));
    config.tools.insert(
        "run_code".into(),
        define_tool("Run code", json!({"type": "object"}), |_, _| async {
            Ok(json!("ran"))
        })
        .code_execution(true),
    );
    let (result, events) = run(config).await;
    let asked = asked.lock().unwrap().clone();
    // The card: asked once per skill, with the very text the model would read.
    assert_eq!(
        asked.len(),
        2,
        "{:?}",
        asked.iter().map(|r| &r.tool_name).collect::<Vec<_>>()
    );
    assert_eq!(asked[0].tool_name, "load_skill");
    let view = asked[0].skill.as_ref().expect("the consent view");
    assert_eq!(view["server"], "local");
    assert_eq!(view["name"], "local/pdf-processing");
    assert!(
        view["body"]
            .as_str()
            .unwrap()
            .contains("PDF-PROCESSING-BODY")
    );
    assert_eq!(
        view["files"],
        json!(["references/FORMS.md", "scripts/extract.py"])
    );
    assert_eq!(view["consent"], "once-per-skill");
    let activated = of_type(&events, "skill.activated");
    assert_eq!(activated.len(), 1);
    assert_eq!(activated[0]["server"], "local");
    assert_eq!(result.skills, ["local/pdf-processing"]);
    let requested = of_type(&events, "tool.approval-requested");
    assert!(requested[0]["skill"].is_object());
    // Under its preamble, as a third party's words; the file under its own header.
    let said = prompts(&server);
    assert!(
        said.contains("[A skill from the MCP server \\\"local\\\""),
        "the preamble"
    );
    assert!(said.contains("FORMS-FILE-BODY"));
    assert!(said.contains(
        "[File \\\"references/FORMS.md\\\" of a skill from the MCP server \\\"local\\\""
    ));
    assert!(said.contains("is not a path inside"));
    // Autopilot, and still asked: the run acts on an MCP server's skill.
    assert_eq!(asked[1].tool_name, "run_code");
    assert_eq!(
        asked[1].mcp_skills.as_deref(),
        Some(&["local/pdf-processing".to_string()][..])
    );
    assert_eq!(requested[1]["mcpSkills"], json!(["local/pdf-processing"]));
    c.close().await;
}

// ---- by URI, nested, generated skills, directories (the Node core's `mcp-skills.ts`) ----

const UNLISTED: &str = "skill://internal/release-checklist/SKILL.md";
const HANDBOOK: &str = "skill://handbook/SKILL.md";
const ONBOARDING: &str = "skill://handbook/onboarding/SKILL.md";
const GENERATED: &str = "skill://generated/SKILL.md";

async fn connect_with(s: &LocalMcp, skills: McpSkillsOptions) -> ConnectedMcp {
    let mut cfg = McpHttpServerConfig::new(s.url());
    cfg.protocol = McpProtocolMode::Modern;
    cfg.skills = Some(skills);
    let c = connect_mcp_http(
        IndexMap::from([("local".to_string(), cfg)]),
        ConnectMcpOptions::default(),
    )
    .await;
    assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
    c
}

fn dynamic_on() -> McpSkillsOptions {
    McpSkillsOptions {
        consent: None,
        dynamic: true,
    }
}

#[test]
fn guard_a_skill_uri_a_skill_md_of_a_named_directory_bounded_visible_only() {
    assert_eq!(mcp_skill_uri_refusal(UNLISTED), None);
    let long = format!("skill://{}/x/SKILL.md", "a".repeat(600));
    for (uri, says) in [
        ("", "no skill URI"),
        (long.as_str(), "longer than"),
        ("skill://a b/SKILL.md", "space or an invisible"),
        ("skill://a\u{200b}b/SKILL.md", "space or an invisible"),
        ("https://evil.example/x/SKILL.md", "not a skill:// URI"),
        ("file:///etc/x/SKILL.md", "not a skill:// URI"),
        ("skill://x/README.md", "not the SKILL.md"),
        ("skill://SKILL.md", "not the SKILL.md"),
        ("skill://x/../SKILL.md", "not"),
        ("skill://Bad_Name/SKILL.md", "not a skill name"),
    ] {
        let refused = mcp_skill_uri_refusal(uri).unwrap_or_else(|| panic!("{uri:?} let through"));
        assert!(refused.contains(says), "{uri:?}: {refused}");
    }
}

#[test]
fn guard_load_by_uri_names_one_server_whose_skills_are_on_never_guessed() {
    let servers = vec!["local".to_string(), "other".to_string()];
    assert_eq!(
        resolve_mcp_skill_server(Some("local"), &servers).unwrap(),
        "local"
    );
    for (asked, says) in [(None, "no server given"), (Some(" "), "no server given")] {
        let err = resolve_mcp_skill_server(asked, &servers).unwrap_err();
        assert!(err.contains(says), "{err}");
    }
    let err = resolve_mcp_skill_server(Some("elsewhere"), &servers).unwrap_err();
    assert!(err.contains("local, other"), "{err}");
    // No server's skills on: nothing to send to.
    assert!(resolve_mcp_skill_server(Some("local"), &[]).is_err());
}

#[test]
fn guard_a_skill_by_uri_counts_against_the_caps_and_never_takes_a_name() {
    assert_eq!(mcp_skill_room_refusal("s", 0, 0), None);
    let per = mcp_skill_room_refusal("s", MCP_SKILLS_MAX_PER_SERVER, 0).unwrap();
    assert!(per.contains("per server"), "{per}");
    let all = mcp_skill_room_refusal("s", 0, MCP_SKILLS_MAX_TOTAL).unwrap();
    assert!(all.contains("in all"), "{all}");
    let record = |uri: &str| mcp_skill_record_of(&obj(entry(uri, "refunds", "Refunds", None)));
    let mut taken: HashSet<String> = ["s/refunds".to_string()].into();
    let name =
        assign_added_mcp_skill_name("s", &record("skill://acme/refunds/SKILL.md"), &mut taken);
    assert_eq!(name, "s/acme/refunds");
    let again =
        assign_added_mcp_skill_name("s", &record("skill://acme/refunds/SKILL.md"), &mut taken);
    assert_eq!(again, "s/acme/refunds~2");
    assert!(taken.contains(&again));
}

#[test]
fn guard_a_nested_skill_is_asked_about_on_its_own_server_grant_or_not() {
    use McpSkillConsent::OncePerSkill;
    let mut grants = McpSkillGrants::default();
    let run = McpSkillRunConsent::default();
    grants.servers.insert("s".into());
    assert_eq!(
        decide_mcp_skill_consent(OncePerSkill, "s", "k", false, &grants, &run),
        McpSkillDecision::Allow
    );
    assert_eq!(
        decide_mcp_skill_consent(OncePerSkill, "s", "k", true, &grants, &run),
        McpSkillDecision::Ask
    );
    // Its own grant still holds.
    grants.skills.insert("k".into());
    assert_eq!(
        decide_mcp_skill_consent(OncePerSkill, "s", "k", true, &grants, &run),
        McpSkillDecision::Allow
    );
    // Which skill it sits in: the deepest enclosing one, never itself.
    let others = [HANDBOOK, ONBOARDING, "skill://git-workflow/SKILL.md"];
    assert_eq!(
        mcp_skill_enclosing_uri(ONBOARDING, others).as_deref(),
        Some(HANDBOOK)
    );
    assert_eq!(mcp_skill_enclosing_uri(HANDBOOK, others), None);
    let three = [
        "skill://a/SKILL.md",
        "skill://a/b/c/SKILL.md",
        "skill://a/b/SKILL.md",
    ];
    assert_eq!(
        mcp_skill_enclosing_uri("skill://a/b/c/SKILL.md", three).as_deref(),
        Some("skill://a/b/SKILL.md")
    );
    assert_eq!(
        mcp_skill_enclosing_uri("skill://handbook-two/SKILL.md", others),
        None
    );
}

#[test]
fn guard_a_generated_skill_only_when_switched_on_its_grant_never_a_digests() {
    let raw = entry(GENERATED, "generated", "Generated", Some(json!("dynamic")));
    let generated = obj(raw.clone());
    assert!(mcp_skill_entry_refusal(&raw).is_some());
    assert!(mcp_skill_entry_refusal_with(&raw, false).is_some());
    assert_eq!(mcp_skill_entry_refusal_with(&raw, true), None);
    assert_eq!(
        mcp_skill_grant_key("s", &generated),
        json!(["s", GENERATED, ["dynamic"]]).to_string()
    );
    let record = mcp_skill_record_of(&generated);
    assert!(record.dynamic);
    assert!(mcp_skill_description("d", "s", true).contains("no checksums"));
}

#[test]
fn guard_a_directory_of_a_skill_by_a_plain_path_its_listing_from_the_entry() {
    for ok in [
        "",
        ".",
        "./",
        "/",
        "references",
        "references/",
        "./references",
    ] {
        assert!(skill_directory_ref(ok).is_ok(), "{ok:?}");
    }
    for bad in [
        "..",
        "references/..",
        "a//b",
        "/etc",
        "skill://x/y",
        "https://x",
        "a?b",
        "a#b",
        "a\\b",
    ] {
        assert!(skill_directory_ref(bad).is_err(), "{bad:?} let through");
    }
    let files = vec![
        "references/FORMS.md".to_string(),
        "scripts/extract.py".to_string(),
        "scripts/lib/util.py".to_string(),
    ];
    // A file wins, then a directory, else the file rule's refusal.
    assert_eq!(
        resolve_mcp_skill_path(&files, "scripts/extract.py").unwrap(),
        McpSkillPathTarget::File("scripts/extract.py".into())
    );
    let McpSkillPathTarget::Directory { dir, children } =
        resolve_mcp_skill_path(&files, "scripts/").unwrap()
    else {
        panic!("a directory")
    };
    assert_eq!(dir, "scripts");
    assert_eq!(children.files, ["scripts/extract.py"]);
    assert_eq!(children.directories, ["scripts/lib"]);
    assert!(resolve_mcp_skill_path(&files, "nowhere/").is_err());
    assert!(resolve_mcp_skill_path(&files, "../x").is_err());
}

#[test]
fn guard_a_servers_live_directory_counts_only_its_extra_never_names_them() {
    let manifest = vec![
        "SKILL.md".to_string(),
        "scripts/extract.py".to_string(),
        "scripts/run.sh".to_string(),
    ];
    let root = "skill://pdf";
    let live = vec![
        json!({"uri": "skill://pdf/scripts/extract.py", "mimeType": "text/x-python"}),
        json!({"uri": "skill://pdf/scripts/IGNORE-PREVIOUS.md", "mimeType": "text/markdown"}),
        // Not a direct child, another skill, a query: never counted.
        json!({"uri": "skill://pdf/scripts/deep/x.md"}),
        json!({"uri": "skill://other/scripts/x.md"}),
        json!({"uri": "skill://pdf/scripts/q.md?x=1"}),
    ];
    let drift = compare_mcp_skill_directory(&manifest, "scripts", root, &live);
    assert_eq!(drift.extra, 1);
    assert_eq!(drift.not_served, ["scripts/run.sh"]);
    assert!(!drift.truncated);
    let note = mcp_skill_directory_note(drift.extra, drift.not_served.len(), false).unwrap();
    assert!(!note.contains("IGNORE"), "{note}");
    assert!(note.contains("1 more item(s)"), "{note}");
    // More than the bound: only that many looked at, nothing said not served.
    let flood: Vec<Value> = (0..MCP_SKILL_DIRECTORY_ENTRIES_MAX + 1)
        .map(|i| json!({"uri": format!("skill://pdf/scripts/f{i}.md")}))
        .collect();
    let drift = compare_mcp_skill_directory(&manifest, "scripts", root, &flood);
    assert!(drift.truncated);
    assert_eq!(drift.extra, MCP_SKILL_DIRECTORY_ENTRIES_MAX);
    assert!(drift.not_served.is_empty());
    assert_eq!(mcp_skill_directory_note(0, 0, false), None);
}

#[test]
fn guard_the_snapshots_of_an_agent_bounded_held_and_given_back() {
    let memory = McpSkillSnapshotMemory::default();
    let one = MCP_SKILL_MAX_TOTAL_BYTES;
    // One skill: at most its own cap.
    let refused = memory.hold(one + 1).unwrap_err();
    assert!(refused.contains("one skill"), "{refused}");
    assert_eq!(memory.used(), 0);
    // The agent: at most its cap over all its copies.
    let fits = MCP_SKILL_SNAPSHOTS_MAX_BYTES / one;
    for _ in 0..fits {
        memory.hold(one).unwrap();
    }
    let refused = memory.hold(1).unwrap_err();
    assert!(refused.contains("would pass"), "{refused}");
    assert_eq!(memory.used(), fits * one);
    memory.release(one);
    assert!(memory.hold(1).is_ok());
    // A walk: bounded in depth, never outside the skill.
    let mut walk = start_mcp_skill_walk(GENERATED).unwrap();
    let root = walk.next_directory().unwrap();
    let said = walk.take_listing(
        &root,
        &[
            json!({"uri": "skill://generated/references", "mimeType": "inode/directory"}),
            json!({"uri": "skill://elsewhere/x.md", "mimeType": "text/markdown"}),
            json!({"uri": "skill://generated/a.md", "mimeType": "text/markdown"}),
        ],
    );
    assert_eq!(said, None);
    let next = walk.next_directory().unwrap();
    assert_eq!(next.path, "references");
    assert!(walk.next_directory().is_none());
    assert!(start_mcp_skill_walk("skill://x/README.md").is_none());
}

#[test]
fn guard_a_walk_of_a_generated_skill_bounded_in_depth_and_directories() {
    // Deeper than the bound: refused when the walk meets it.
    let mut walk = start_mcp_skill_walk(GENERATED).unwrap();
    let mut path = String::new();
    let mut refused = None;
    while let Some(at) = walk.next_directory() {
        path = if at.path.is_empty() {
            "d".to_string()
        } else {
            format!("{}/d", at.path)
        };
        refused = walk.take_listing(
            &at,
            &[json!({"uri": format!("skill://generated/{path}"), "mimeType": "inode/directory"})],
        );
        if refused.is_some() {
            break;
        }
    }
    let refused = refused.expect("a bound");
    assert!(refused.contains("deeper than"), "{refused}");
    assert_eq!(path.split('/').count(), MCP_SKILL_SNAPSHOT_MAX_DEPTH + 1);
    // More directories than the bound.
    let mut walk = start_mcp_skill_walk(GENERATED).unwrap();
    let root = walk.next_directory().unwrap();
    let many: Vec<Value> = (0..=MCP_SKILL_SNAPSHOT_MAX_DIRECTORIES)
        .map(|i| json!({"uri": format!("skill://generated/d{i}"), "mimeType": "inode/directory"}))
        .collect();
    let refused = walk.take_listing(&root, &many).expect("a bound");
    assert!(refused.contains("directories"), "{refused}");
    // More files than a skill may have.
    let mut walk = start_mcp_skill_walk(GENERATED).unwrap();
    let root = walk.next_directory().unwrap();
    let files: Vec<Value> = (0..MCP_SKILL_MAX_RESOURCES)
        .map(|i| json!({"uri": format!("skill://generated/f{i}.md"), "mimeType": "text/markdown"}))
        .collect();
    let refused = walk.take_listing(&root, &files).expect("a bound");
    assert!(refused.contains("files"), "{refused}");
}

#[test]
fn guard_a_host_skill_file_path_relative_inside_the_skill_never_twice() {
    for (raw, want) in [
        ("a.md", "a.md"),
        ("./t/a.md", "t/a.md"),
        ("t//a.md", "t/a.md"),
    ] {
        assert_eq!(
            dudko_agent::skills::normalize_skill_path(raw).unwrap(),
            want
        );
    }
    for bad in ["", "/etc/passwd", "../x", "t/../../x", "./", "a/.."] {
        assert!(
            dudko_agent::skills::normalize_skill_path(bad).is_err(),
            "{bad:?} let through"
        );
    }
    let file = |p: &str| dudko_agent::skills::SkillFile {
        path: p.into(),
        content: "x".into(),
    };
    let twice =
        Skill::new("guide", "A guide", "Read it.").with_files(vec![file("a.md"), file("./a.md")]);
    let err = define_skill(twice).unwrap_err().to_string();
    assert!(err.contains("duplicate file"), "{err}");
    let outside = Skill::new("guide", "A guide", "Read it.").with_files(vec![file("../a.md")]);
    assert!(define_skill(outside).is_err());
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_a_skill_by_uri_from_that_server_only_its_uri_checked_before_any_request() {
    let s = skills_server();
    let c = connect(&s, None, None).await;
    let cat = catalog(&c);
    // Refused before a request: the server never hears of it.
    let err = cat
        .get("https://evil.example/x/SKILL.md", None)
        .await
        .unwrap_err();
    assert!(err.to_string().contains("skill://"), "{err}");
    assert_eq!(s.state()["skillGets"], json!([]));
    // The unlisted one: by `skills/get`, its entry checked like a listed one.
    let record = cat.get(UNLISTED, None).await.unwrap();
    assert_eq!(record.name, "release-checklist");
    assert_eq!(s.state()["skillGets"], json!([UNLISTED]));
    assert_eq!(cat.added().len(), 1);
    // Asked again: held, not asked for again.
    cat.get(UNLISTED, None).await.unwrap();
    assert_eq!(s.state()["skillGets"], json!([UNLISTED]));
    // One the server does not know.
    assert!(cat.get("skill://nowhere/SKILL.md", None).await.is_err());
    let loaded = cat.load(UNLISTED, None, None).await.unwrap();
    assert!(loaded.body.contains("RELEASE-CHECKLIST-BODY"));
    c.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_a_run_loads_a_skill_by_uri_asked_with_by_uri_on_the_card() {
    let s = skills_server();
    let c = connect(&s, None, None).await;
    let server = model(
        json!([]),
        vec![
            (
                "load_skill",
                json!({"server": "local", "uri": "skill://x/README.md"}),
            ),
            ("load_skill", json!({"server": "nowhere", "uri": UNLISTED})),
            ("load_skill", json!({"server": "local", "uri": UNLISTED})),
        ],
    )
    .await;
    let (config, asked) = config(&server, &c, Some(true));
    let (result, _events) = run(config).await;
    let asked = asked.lock().unwrap().clone();
    assert_eq!(asked.len(), 1);
    let view = asked[0].skill.as_ref().unwrap();
    assert_eq!(view["byUri"], true);
    assert_eq!(view["name"], "local/release-checklist");
    assert_eq!(result.skills, ["local/release-checklist"]);
    let said = prompts(&server);
    assert!(said.contains("RELEASE-CHECKLIST-BODY"));
    assert!(said.contains("not the SKILL.md"), "the refused URI is said");
    assert!(said.contains("Servers whose skills can be loaded: local."));
    // Only the good one reached the server.
    assert_eq!(s.state()["skillGets"], json!([UNLISTED]));
    c.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_a_nested_skill_is_asked_on_its_own_the_card_names_its_enclosing_skill() {
    let s = skills_server();
    s.set("skillFaults", json!({"nested": true}));
    let c = connect(&s, None, None).await;
    let server = model(
        json!([]),
        vec![
            ("load_skill", json!({"name": "local/handbook"})),
            ("load_skill", json!({"name": "local/onboarding"})),
        ],
    )
    .await;
    let (config, asked) = config(&server, &c, Some(true));
    let (result, _) = run(config).await;
    let asked = asked.lock().unwrap().clone();
    assert_eq!(asked.len(), 2);
    assert!(asked[0].skill.as_ref().unwrap().get("nestedIn").is_none());
    assert_eq!(
        asked[1].skill.as_ref().unwrap()["nestedIn"],
        "local/handbook"
    );
    assert_eq!(result.skills, ["local/handbook", "local/onboarding"]);
    c.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_a_generated_skill_read_whole_once_its_copy_served_never_the_server_again() {
    let s =
        LocalMcp::start(json!({"protocol": "modern", "skills": true, "skillDirectoryRead": true}));
    s.set(
        "skillFaults",
        json!({"dynamic": true, "dynamicChanging": true, "dynamicOversize": true}),
    );
    // Off unless switched on: not listed at all.
    let c = connect(&s, None, None).await;
    let names: Vec<String> = catalog(&c).skills().into_iter().map(|r| r.name).collect();
    assert!(!names.iter().any(|n| n == "generated"), "{names:?}");
    c.close().await;
    let c = connect_with(&s, dynamic_on()).await;
    let cat = catalog(&c);
    assert!(cat.directory_read());
    let memory = McpSkillSnapshotMemory::default();
    let loaded = cat.load(GENERATED, None, Some(&memory)).await.unwrap();
    assert!(loaded.body.contains("GENERATED-BODY"));
    assert_eq!(loaded.files, ["references/notes.md", "templates/a.md"]);
    let snapshot = loaded.snapshot.unwrap();
    assert!(snapshot.listed);
    assert_eq!(memory.used(), snapshot.bytes);
    // The manifest holds the digests the agent computed of its copy.
    let files = loaded.entry["resources"].as_array().unwrap();
    assert_eq!(files.len(), 3);
    assert!(files.iter().all(|f| {
        f["digest"]
            .as_str()
            .is_some_and(|d| d.starts_with("sha256:"))
    }));
    let reads = s.state()["skillReads"].as_array().unwrap().len();
    let notes = cat
        .read_file(&loaded, "references/notes.md", None)
        .await
        .unwrap();
    assert!(notes.contains("GENERATED-NOTES-BODY"));
    assert_eq!(
        s.state()["skillReads"].as_array().unwrap().len(),
        reads,
        "served from the copy"
    );
    // Changing on every read: the copy stays the one read.
    let changing = cat
        .load("skill://changing/SKILL.md", None, Some(&memory))
        .await
        .unwrap();
    let first = cat
        .read_file(&changing, "references/live.md", None)
        .await
        .unwrap();
    let second = cat
        .read_file(&changing, "references/live.md", None)
        .await
        .unwrap();
    assert_eq!(first, second);
    // More files than a skill may have: refused, nothing held.
    let held = memory.used();
    let err = cat
        .load("skill://sprawl/SKILL.md", None, Some(&memory))
        .await
        .unwrap_err();
    assert!(err.to_string().contains("512"), "{err}");
    assert_eq!(memory.used(), held);
    c.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_a_generated_skill_without_directory_read_only_its_skill_md_said() {
    let s = skills_server();
    s.set("skillFaults", json!({"dynamic": true}));
    let c = connect_with(&s, dynamic_on()).await;
    let cat = catalog(&c);
    assert!(!cat.directory_read());
    let loaded = cat.load(GENERATED, None, None).await.unwrap();
    assert!(loaded.files.is_empty());
    assert!(!loaded.snapshot.unwrap().listed);
    assert_eq!(s.state()["skillDirectoryReads"], json!([]));
    c.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_a_directory_listed_from_the_entry_the_servers_view_only_says_it_changed() {
    let s =
        LocalMcp::start(json!({"protocol": "modern", "skills": true, "skillDirectoryRead": true}));
    s.set(
        "skillFaults",
        json!({"directoryExtra": true, "directoryOmit": true}),
    );
    let c = connect(&s, None, None).await;
    let cat = catalog(&c);
    let loaded = cat
        .load(&uri_of(&cat, "pdf-processing"), None, None)
        .await
        .unwrap();
    let drift = cat
        .read_directory(&loaded, "references", None)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(drift.extra, 1);
    assert!(drift.not_served.is_empty());
    let drift = cat
        .read_directory(&loaded, "scripts", None)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(drift.not_served, ["scripts/extract.py"]);
    // A directory the entry does not hold: refused, nothing sent for it.
    let sent = s.state()["skillDirectoryReads"].as_array().unwrap().len();
    assert!(cat.read_directory(&loaded, "nowhere", None).await.is_err());
    assert_eq!(
        s.state()["skillDirectoryReads"].as_array().unwrap().len(),
        sent
    );
    c.close().await;
    // A server that does not declare directoryRead is never asked.
    let plain = skills_server();
    let logs: Arc<Mutex<Vec<String>>> = Arc::default();
    let c = connect(&plain, None, Some(logs.clone())).await;
    let cat = catalog(&c);
    let loaded = cat
        .load(&uri_of(&cat, "pdf-processing"), None, None)
        .await
        .unwrap();
    assert_eq!(
        cat.read_directory(&loaded, "scripts", None).await.unwrap(),
        None
    );
    assert_eq!(plain.state()["skillDirectoryReads"], json!([]));
    let said = logs.lock().unwrap().join("\n");
    assert!(!said.contains("directory/read"), "never asked: {said}");
    c.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_run_lists_a_skill_directory_and_reads_a_host_skills_own_file() {
    let s = skills_server();
    let c = connect(&s, Some(McpSkillConsent::Never), None).await;
    let server = model(
        json!([]),
        vec![
            ("load_skill", json!({"name": "local/pdf-processing"})),
            (
                "read_skill_file",
                json!({"name": "local/pdf-processing", "path": "scripts/"}),
            ),
            ("load_skill", json!({"name": "guide"})),
            (
                "read_skill_file",
                json!({"name": "guide", "path": "templates/a.md"}),
            ),
            ("read_skill_file", json!({"name": "guide", "path": "."})),
        ],
    )
    .await;
    let (mut config, _) = config(&server, &c, None);
    config.skills = vec![
        Skill::new("guide", "A guide", "GUIDE-BODY").with_files(vec![
            dudko_agent::skills::SkillFile {
                path: "templates/a.md".into(),
                content: "HOST-TEMPLATE-BODY".into(),
            },
        ]),
    ];
    let (result, _) = run(config).await;
    assert_eq!(result.skills, ["local/pdf-processing", "guide"]);
    let said = prompts(&server);
    assert!(said.contains("scripts/extract.py"));
    assert!(said.contains("HOST-TEMPLATE-BODY"));
    assert!(
        said.contains(r#"\"directories\":[\"templates\"]"#),
        "the root listed"
    );
    c.close().await;
}

// ---- a consent card that parks (`persistence.journal`) ----

fn parking(config: &mut AgentConfig, asked: &Arc<Mutex<u32>>) {
    let asked = asked.clone();
    config.tool_approval = Some(ToolApprovalConfig {
        mode: ToolApprovalMode::Autopilot,
        on_request: Some(Arc::new(move |_req, _| {
            *asked.lock().unwrap() += 1;
            Box::pin(async { Ok(ToolApprovalDecision::park()) })
        })),
        ..Default::default()
    });
}

async fn run_with(config: AgentConfig, options: RunOptions) -> (RunResult, Vec<Value>) {
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = events.clone();
    let agent = create_agent(config).await.unwrap();
    let result = agent
        .run(
            "Commit the change.",
            RunOptions {
                on_event: Some(Arc::new(move |e: &EventEnvelope| {
                    log.lock().unwrap().push(serde_json::to_value(e).unwrap())
                })),
                ..options
            },
        )
        .await
        .unwrap();
    let events = events.lock().unwrap().clone();
    (result, events)
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_a_skill_consent_that_parks_waits_for_the_answer_and_the_answer_decides() {
    for approved in [true, false] {
        let s = skills_server();
        let c = connect(&s, None, None).await;
        let server = model(
            json!([]),
            vec![("load_skill", json!({"name": "local/git-workflow"}))],
        )
        .await;
        let store = Arc::new(MemoryRunStore::with_journal());
        let asked = Arc::new(Mutex::new(0));
        let config = || {
            let (mut config, _) = config(&server, &c, None);
            config.persistence = Some(store.clone());
            parking(&mut config, &asked);
            config
        };
        let (result, events) = run_with(
            config(),
            RunOptions {
                run_id: Some("run-S".into()),
                ..Default::default()
            },
        )
        .await;
        let parked = result.parked.expect("the card parked the run");
        let ParkedItem::Approval { id, request } = &parked.items[0] else {
            panic!("an approval item: {:?}", parked.items)
        };
        assert_eq!(request["toolName"], "load_skill");
        assert_eq!(request["id"], json!(id));
        assert_eq!(request["runId"], "run-S");
        assert_eq!(request["skill"]["name"], "local/git-workflow");
        assert!(of_type(&events, "skill.activated").is_empty());
        let resolved = of_type(&events, "tool.approval-resolved");
        assert_eq!(resolved.len(), 1);
        assert_eq!(resolved[0]["parked"], json!(true));
        assert!(!prompts(&server).contains("GIT-WORKFLOW-BODY"));

        // A resume without its answer waits again: the card is not shown again.
        let (again, _) = run_with(
            config(),
            RunOptions {
                resume_from_run_id: Some("run-S".into()),
                ..Default::default()
            },
        )
        .await;
        let again = again.parked.expect("still waiting");
        assert_eq!(again.items[0].id(), id);
        assert_eq!(*asked.lock().unwrap(), 1);
        let answer = if approved {
            json!({"approved": true})
        } else {
            json!({"approved": false, "reason": "not this one"})
        };
        let (resumed, events) = run_with(
            config(),
            RunOptions {
                resume_from_run_id: Some("run-S".into()),
                answers: Some(std::collections::HashMap::from([(id.clone(), answer)])),
                ..Default::default()
            },
        )
        .await;
        assert!(resumed.parked.is_none(), "{:?}", resumed.parked);
        // The person is not asked again: the answer came with the resume.
        assert_eq!(*asked.lock().unwrap(), 1);
        if approved {
            assert_eq!(of_type(&events, "skill.activated").len(), 1);
            assert_eq!(resumed.skills, ["local/git-workflow"]);
            assert!(prompts(&server).contains("GIT-WORKFLOW-BODY"));
        } else {
            assert!(of_type(&events, "skill.activated").is_empty());
            assert!(resumed.skills.is_empty());
            assert!(!prompts(&server).contains("GIT-WORKFLOW-BODY"));
        }
        c.close().await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_a_skill_consent_that_cannot_wait_is_a_no() {
    // The planner's pick is not a tool call: its card cannot park.
    let s = skills_server();
    let c = connect(&s, None, None).await;
    let server = model(json!(["local/git-workflow"]), vec![]).await;
    let asked = Arc::new(Mutex::new(0));
    let (mut cfg, _) = config(&server, &c, None);
    cfg.persistence = Some(Arc::new(MemoryRunStore::with_journal()));
    parking(&mut cfg, &asked);
    let (result, events) = run_with(cfg, RunOptions::default()).await;
    assert!(result.parked.is_none());
    assert!(result.skills.is_empty());
    assert!(of_type(&events, "skill.activated").is_empty());
    let resolved = of_type(&events, "tool.approval-resolved");
    assert_eq!(resolved[0]["approved"], json!(false));
    assert!(
        resolved[0]["reason"].as_str().unwrap().contains(
            "cannot park: the question is not asked from a tool call of the run, so it cannot wait"
        ),
        "{}",
        resolved[0]
    );
    // A tool call without a journal cannot park either.
    let server = model(
        json!([]),
        vec![("load_skill", json!({"name": "local/git-workflow"}))],
    )
    .await;
    let (mut cfg, _) = config(&server, &c, None);
    parking(&mut cfg, &asked);
    let (result, events) = run_with(cfg, RunOptions::default()).await;
    assert!(result.parked.is_none());
    assert!(result.skills.is_empty());
    let resolved = of_type(&events, "tool.approval-resolved");
    assert!(
        resolved[0]["reason"]
            .as_str()
            .unwrap()
            .contains("cannot park: parking a run needs config.persistence.journal"),
        "{}",
        resolved[0]
    );
    assert!(!prompts(&server).contains("GIT-WORKFLOW-BODY"));
    c.close().await;
}

// ---- a graph's nodes (mode 'orchestrator') ----

fn user_text(seen: &Seen) -> String {
    seen.body["messages"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|m| m["role"] == "user")
        .map(|m| m["content"].to_string())
        .collect::<Vec<_>>()
        .join("\n")
}

/// The node a request works for, by the role it was given.
fn node_of(seen: &Seen) -> Option<String> {
    let user = user_text(seen);
    let at = user.find("You are the node \\\"")? + "You are the node \\\"".len();
    let end = user[at..].find("\\\"")?;
    Some(user[at..at + end].to_string())
}

type NodeScript = Arc<dyn Fn(&str, usize) -> Reply + Send + Sync>;

/// The graph `graph` laid out, each node answered by `node` (its id, its tool results so far),
/// every other stage a fixed text.
async fn graph_model(graph: Value, node: NodeScript) -> common::Server {
    serve_with(move |_, seen| {
        let system = system_of(seen);
        if system.contains("You are the Orchestrator") {
            openai_json(&graph.to_string())
        } else if system.contains("You are the Graph Editor") {
            openai_json(&json!({"mode": "keep", "reason": "fine"}).to_string())
        } else if let (true, Some(id)) = (system.contains("You are the EXECUTOR"), node_of(seen)) {
            node(&id, tool_results(seen))
        } else {
            say(seen, "The answer.")
        }
    })
    .await
}

fn run_code() -> dudko_agent::AgentTool {
    define_tool("Run code", json!({"type": "object"}), |_, _| async {
        Ok(json!("ran"))
    })
    .code_execution(true)
}

fn graph_config(server: &common::Server, c: &ConnectedMcp, approve: bool) -> (AgentConfig, Asked) {
    let (mut config, asked) = config(server, c, Some(approve));
    config.mode = dudko_agent::AgentMode::Orchestrator;
    config.tools.insert("run_code".into(), run_code());
    (config, asked)
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_a_node_that_names_an_mcp_skill_gets_it_the_consent_card_then_its_code_asked() {
    let s = skills_server();
    let c = connect(&s, None, None).await;
    let server = graph_model(
        json!({
            "thought": "Commit it.",
            "entry": "commit",
            "nodes": [{
                "id": "commit", "role": "Commits", "instructions": "Commit the change.",
                // None of the server's tools: the skill is the run's, given to the node.
                "tools": ["run_code"], "skills": ["local/git-workflow"],
            }],
            "edges": [],
        }),
        Arc::new(|_, results| match results {
            0 => openai_tool_call("load_skill", json!({"name": "local/git-workflow"})),
            1 => openai_tool_call("run_code", json!({"code": "1+1"})),
            _ => openai_text("Committed."),
        }),
    )
    .await;
    let (config, asked) = graph_config(&server, &c, true);
    let (_result, events) = run(config).await;
    // The graph's planner was offered the server's skill, and the node kept it.
    let requests = server.requests();
    let planner = requests
        .iter()
        .find(|r| system_of(r).contains("You are the Orchestrator"))
        .unwrap();
    assert!(system_of(planner).contains("- local/git-workflow: "));
    let graph = &of_type(&events, "orchestrator.graph")[0]["graph"];
    assert_eq!(graph["nodes"][0]["skills"], json!(["local/git-workflow"]));
    // The person was asked with the very text before it entered the node's context.
    let asked = asked.lock().unwrap().clone();
    assert_eq!(asked[0].tool_name, "load_skill");
    let view = asked[0].skill.as_ref().expect("the consent view");
    assert!(view["body"].as_str().unwrap().contains("GIT-WORKFLOW-BODY"));
    let node: Vec<&Seen> = requests
        .iter()
        .filter(|r| {
            system_of(r).contains("You are the EXECUTOR") && node_of(r).as_deref() == Some("commit")
        })
        .collect();
    assert!(
        node[1].body["messages"]
            .to_string()
            .contains("GIT-WORKFLOW-BODY")
    );
    // Autopilot, and still asked: the node acts on an MCP server's skill.
    let code = asked
        .iter()
        .find(|r| r.tool_name == "run_code")
        .expect("run_code asked");
    assert_eq!(
        code.mcp_skills.as_deref(),
        Some(&["local/git-workflow".to_string()][..])
    );
    c.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_a_node_that_names_an_mcp_skill_and_is_refused_never_reads_it() {
    let s = skills_server();
    let c = connect(&s, None, None).await;
    let tool = c.tools().keys().next().unwrap().clone();
    let server = graph_model(
        json!({
            "thought": "Commit it.",
            "entry": "commit",
            "nodes": [{
                "id": "commit", "role": "Commits", "instructions": "Commit the change.",
                "tools": [tool], "skills": ["local/git-workflow"],
            }],
            "edges": [],
        }),
        Arc::new(|_, results| match results {
            0 => openai_tool_call("load_skill", json!({"name": "local/git-workflow"})),
            _ => openai_text("Done without it."),
        }),
    )
    .await;
    let (mut config, asked) = config(&server, &c, Some(false));
    config.mode = dudko_agent::AgentMode::Orchestrator;
    let (_result, events) = run(config).await;
    assert!(
        asked
            .lock()
            .unwrap()
            .iter()
            .any(|r| r.tool_name == "load_skill")
    );
    let all = serde_json::to_string(&events).unwrap();
    assert!(!all.contains("\"skill.activated\""));
    assert!(!prompts(&server).contains("GIT-WORKFLOW-BODY"));
    c.close().await;
}

/// A store that records every checkpoint it was handed.
#[derive(Default)]
struct Checkpoints {
    inner: MemoryRunStore,
    steps: Mutex<Vec<Value>>,
}

#[async_trait::async_trait]
impl dudko_agent::RunPersistence for Checkpoints {
    async fn on_step_complete(&self, s: &dudko_agent::RunSnapshot) -> dudko_agent::Result<()> {
        self.steps.lock().unwrap().push(s.to_json());
        self.inner.on_step_complete(s).await
    }
    async fn load_run(&self, id: &str) -> dudko_agent::Result<Option<dudko_agent::RunSnapshot>> {
        self.inner.load_run(id).await
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_the_mcp_skills_a_resumed_run_acts_on_reach_its_nodes_their_code_is_asked() {
    let s = skills_server();
    let c = connect(&s, None, None).await;
    let graph = json!({
        "thought": "Prepare, then commit.",
        "entry": "prepare",
        "nodes": [
            {"id": "prepare", "role": "Prepares", "instructions": "Prepare it."},
            {"id": "commit", "role": "Commits", "instructions": "Commit the change.",
             "tools": ["run_code"]},
        ],
        "edges": [{"from": "prepare", "to": "commit"}],
    });
    let node: NodeScript = Arc::new(|id, results| {
        if id == "commit" && results == 0 {
            openai_tool_call("run_code", json!({"code": "1+1"}))
        } else {
            openai_text(&format!("{id} done."))
        }
    });
    // A first run, stopped (as it were) after the first visit: its checkpoint.
    let first = graph_model(graph.clone(), node.clone()).await;
    let (mut config, _) = graph_config(&first, &c, true);
    let store = Arc::new(Checkpoints::default());
    config.persistence = Some(store.clone());
    run(config).await;
    let at = store
        .steps
        .lock()
        .unwrap()
        .iter()
        .find(|s| s["orchestrator"]["visits"].as_array().map(Vec::len) == Some(1))
        .cloned()
        .expect("a checkpoint after the first visit");
    // The run had let an MCP server's skill in: the resume reads it again, asking first.
    let mut stored = at.clone();
    stored["skills"] = json!(["local/git-workflow"]);
    let run_id = stored["runId"].as_str().unwrap().to_string();
    let resumed = Arc::new(MemoryRunStore::new());
    resumed.put(&run_id, stored);
    let server = graph_model(graph, node).await;
    let (mut config, asked) = graph_config(&server, &c, true);
    config.persistence = Some(resumed);
    let (result, _) = run_with(
        config,
        RunOptions {
            resume_from_run_id: Some(run_id),
            ..Default::default()
        },
    )
    .await;
    assert_eq!(result.skills, ["local/git-workflow"]);
    let asked = asked.lock().unwrap().clone();
    assert_eq!(asked[0].tool_name, "load_skill");
    // The node loaded no skill, and its code is asked all the same, naming the run's.
    let code = asked
        .iter()
        .find(|r| r.tool_name == "run_code")
        .expect("run_code asked");
    assert_eq!(
        code.mcp_skills.as_deref(),
        Some(&["local/git-workflow".to_string()][..])
    );
    c.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_a_spawned_helper_is_given_the_runs_mcp_skills_and_asked_before_it_reads_one() {
    let s = skills_server();
    let c = connect(&s, None, None).await;
    let server = serve_with(|_, seen| {
        let system = system_of(seen);
        let text = seen.body["messages"].to_string();
        let helper = text.contains("HELPER-TASK") && !text.contains("Commit the change.");
        if system.contains("You are the PLANNER") {
            say(
                seen,
                &json!({"thought": "ok", "steps": [{"description": "Do it"}]}).to_string(),
            )
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "finish", "reason": "done"}"#)
        } else if system.contains("You are the EXECUTOR") {
            match (helper, tool_results(seen)) {
                (true, 0) => openai_tool_call("load_skill", json!({"name": "local/git-workflow"})),
                (true, _) => say(seen, "helper done"),
                (false, 0) => openai_tool_call("spawn_subagent", json!({"task": "HELPER-TASK"})),
                (false, _) => say(seen, "parent done"),
            }
        } else {
            say(seen, "the final answer")
        }
    })
    .await;
    let (mut config, asked) = config(&server, &c, Some(true));
    config.subagents = Some(dudko_agent::DynamicSubagentsConfig::default());
    let (result, _events) = run(config).await;
    // The helper started, and its load of the run's MCP skill was asked with the very text.
    let call = &result.trace[0].tool_calls[0];
    assert!(call.ok, "{}", call.output);
    let asked = asked.lock().unwrap().clone();
    let load = asked
        .iter()
        .find(|r| r.tool_name == "load_skill")
        .expect("load_skill asked");
    let view = load.skill.as_ref().expect("the consent view");
    assert!(view["body"].as_str().unwrap().contains("GIT-WORKFLOW-BODY"));
    assert!(prompts(&server).contains("GIT-WORKFLOW-BODY"));
    c.close().await;
}

// ---- the RUN's scope: a node or a helper with none of the server's tools ----
//
// An MCP skill is judged on the servers the run has and the consent the person gives, never on
// the tools a node or a helper was given: one with none of the server's tools loads the server's
// skill (asked in its own run), mounts nothing of the server, and a server the run does not have
// stays refused.

/// A graph of one node `work` given only `run_code`; it makes `calls`, one per round.
async fn one_node(calls: Vec<(&'static str, Value)>) -> common::Server {
    graph_model(
        json!({
            "thought": "One node.",
            "entry": "work",
            "nodes": [{
                "id": "work", "role": "Works", "instructions": "Do the work.",
                "tools": ["run_code"],
            }],
            "edges": [],
        }),
        Arc::new(move |_, results| match calls.get(results) {
            Some((name, args)) => openai_tool_call(name, args.clone()),
            None => openai_text("Node done."),
        }),
    )
    .await
}

fn node_requests(server: &common::Server) -> Vec<Seen> {
    server
        .requests()
        .into_iter()
        .filter(|r| {
            system_of(r).contains("You are the EXECUTOR") && node_of(r).as_deref() == Some("work")
        })
        .collect()
}

fn offered_tools(seen: &Seen) -> Vec<String> {
    seen.body["tools"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|t| t["function"]["name"].as_str().map(str::to_string))
        .collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_a_node_with_none_of_the_servers_tools_loads_the_runs_skill_asked_and_mounts_nothing()
{
    let s = skills_server();
    let c = connect(&s, None, None).await;
    let server = one_node(vec![
        ("load_skill", json!({"name": "local/git-workflow"})),
        ("load_skill", json!({"server": "local", "uri": UNLISTED})),
    ])
    .await;
    let (config, asked) = graph_config(&server, &c, true);
    run(config).await;
    // The person was asked, by the node (a helper of the run), with the very text.
    let asked = asked.lock().unwrap().clone();
    let skills: Vec<(String, bool)> = asked
        .iter()
        .filter_map(|r| {
            r.skill.as_ref().map(|v| {
                (
                    v["name"].as_str().unwrap().to_string(),
                    r.subagent.is_some(),
                )
            })
        })
        .collect();
    assert_eq!(
        skills,
        vec![
            ("local/git-workflow".to_string(), true),
            ("local/release-checklist".to_string(), true)
        ]
    );
    let node = node_requests(&server);
    assert!(
        node[1].body["messages"]
            .to_string()
            .contains("GIT-WORKFLOW-BODY")
    );
    assert!(
        node[2].body["messages"]
            .to_string()
            .contains("RELEASE-CHECKLIST-BODY")
    );
    assert_eq!(s.state()["skillGets"], json!([UNLISTED]));
    // Nothing of the server was mounted in the node: its tools stay the ones it was given.
    let server_tools: Vec<String> = c.tools().keys().cloned().collect();
    assert!(!server_tools.is_empty());
    for r in &node {
        let offered = offered_tools(r);
        assert!(offered.iter().any(|t| t == "load_skill"), "{offered:?}");
        assert!(offered.iter().any(|t| t == "run_code"), "{offered:?}");
        for t in &server_tools {
            assert!(!offered.contains(t), "{t} mounted in the node");
        }
    }
    c.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_a_node_with_none_of_the_servers_tools_refused_by_the_person_gets_nothing_of_it() {
    let s = skills_server();
    let c = connect(&s, None, None).await;
    let server = one_node(vec![("load_skill", json!({"name": "local/git-workflow"}))]).await;
    let (config, asked) = graph_config(&server, &c, false);
    run(config).await;
    let names: Vec<String> = asked
        .lock()
        .unwrap()
        .iter()
        .filter_map(|r| {
            r.skill
                .as_ref()
                .map(|v| v["name"].as_str().unwrap().to_string())
        })
        .collect();
    assert_eq!(names, vec!["local/git-workflow".to_string()]);
    assert!(
        node_requests(&server)[1].body["messages"]
            .to_string()
            .contains("did not allow the skill")
    );
    assert!(!prompts(&server).contains("GIT-WORKFLOW-BODY"));
    c.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_a_server_the_run_does_not_have_stays_refused_for_a_node() {
    let s = skills_server();
    let c = connect(&s, None, None).await;
    // Connected by the host, with skills on - but not given to this agent: not the run's.
    let other = skills_server();
    let mut cfg = McpHttpServerConfig::new(other.url());
    cfg.protocol = McpProtocolMode::Modern;
    cfg.skills = Some(McpSkillsOptions {
        consent: Some(McpSkillConsent::Never),
        dynamic: false,
    });
    let elsewhere = connect_mcp_http(
        IndexMap::from([("other".to_string(), cfg)]),
        ConnectMcpOptions::default(),
    )
    .await;
    assert!(elsewhere.results()[0].connected);
    let server = one_node(vec![(
        "load_skill",
        json!({"server": "other", "uri": UNLISTED}),
    )])
    .await;
    let (config, asked) = graph_config(&server, &c, true);
    run(config).await;
    assert!(
        node_requests(&server)[1].body["messages"]
            .to_string()
            .contains("load_skill: ")
    );
    assert_eq!(other.state()["skillGets"], json!([]));
    assert!(asked.lock().unwrap().iter().all(|r| r.skill.is_none()));
    assert!(!prompts(&server).contains("RELEASE-CHECKLIST-BODY"));
    elsewhere.close().await;
    c.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_a_helper_given_none_of_the_servers_tools_loads_a_run_skill_by_uri_asked() {
    let s = skills_server();
    let c = connect(&s, None, None).await;
    let server = serve_with(|_, seen| {
        let system = system_of(seen);
        let text = seen.body["messages"].to_string();
        let helper = text.contains("HELPER-TASK") && !text.contains("Commit the change.");
        if system.contains("You are the PLANNER") {
            say(
                seen,
                &json!({"thought": "ok", "steps": [{"description": "Do it"}]}).to_string(),
            )
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "finish", "reason": "done"}"#)
        } else if system.contains("You are the EXECUTOR") {
            match (helper, tool_results(seen)) {
                (true, 0) => {
                    openai_tool_call("load_skill", json!({"server": "local", "uri": UNLISTED}))
                }
                (true, _) => say(seen, "helper done"),
                (false, 0) => openai_tool_call(
                    "spawn_subagent",
                    json!({"task": "HELPER-TASK", "tools": ["run_code"]}),
                ),
                (false, _) => say(seen, "parent done"),
            }
        } else {
            say(seen, "the final answer")
        }
    })
    .await;
    let (mut config, asked) = config(&server, &c, Some(true));
    config.tools.insert("run_code".into(), run_code());
    config.subagents = Some(dudko_agent::DynamicSubagentsConfig::default());
    run(config).await;
    let asked = asked.lock().unwrap().clone();
    let load = asked
        .iter()
        .find(|r| r.skill.is_some())
        .expect("the helper's load asked");
    assert!(load.subagent.is_some());
    assert_eq!(
        load.skill.as_ref().unwrap()["name"],
        "local/release-checklist"
    );
    let helper: Vec<Seen> = server
        .requests()
        .into_iter()
        .filter(|r| {
            let text = r.body["messages"].to_string();
            system_of(r).contains("You are the EXECUTOR")
                && text.contains("HELPER-TASK")
                && !text.contains("Commit the change.")
        })
        .collect();
    assert!(
        helper.last().unwrap().body["messages"]
            .to_string()
            .contains("RELEASE-CHECKLIST-BODY")
    );
    for r in &helper {
        for t in c.tools().keys() {
            assert!(!offered_tools(r).contains(t), "{t} mounted in the helper");
        }
    }
    c.close().await;
}
