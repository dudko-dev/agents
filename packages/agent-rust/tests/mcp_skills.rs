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
    AgentConfig, EventEnvelope, ProviderModelSpec, RunOptions, RunResult, Skill, ToolMode,
    create_agent, define_tool,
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
