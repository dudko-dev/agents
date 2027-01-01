//! A site's own headers (`egress.siteHeaders`) and the question about a site (`egress.ask`):
//! the security boundary, over real TLS on loopback. Every `guard_*` test names a rule that must
//! not be lost. Here rather than in `tests/`: a site is a public name on port 443, and only the
//! crate's own test build can send its connection to loopback (`safe_fetch::TEST_DIAL`).

use crate::agent::MemoryRunStore;
use crate::config::{AgentConfig, InputSanitizer, Planning};
use crate::error::{Error, Result};
use crate::events::EventEnvelope;
use crate::llm::model::{
    CallOptions, ContentPart, FinishReason, LanguageModel, ModelToolCall, PartStream, StreamPart,
};
use crate::loop_types::Usage;
use crate::memory::store::{ContextStore, MemoryStore};
use crate::subagent::tool::{SubagentToolOptions, create_subagent_tool};
use crate::tools::approval::{
    ToolApprovalConfig, ToolApprovalDecision, ToolApprovalMode, ToolApprovalRequest,
    ToolPermission, request_json,
};
use crate::tools::safe_fetch::{
    EgressErrorCode, EgressLookup, EgressPolicy, EgressProtocol, FetchError, FetchInit,
    ResolvedAddress, SafeFetch, TEST_DIAL, resolve_egress_policy, site_keys_of,
};
use crate::tools::site_keys::{
    EgressSiteHeaders, SITE_READ_ONLY, SiteHeadersSource, create_site_masker, site_secrets,
};
use crate::tools::tool::{AgentTool, ToolCallContext, ToolSet};
use crate::tools::web_fetch::{WEB_FETCH_TOOL, WebFetchOptions, create_web_fetch_tool};
use crate::tools::web_search::{
    SearchConfig, SearchEngine, WebSearchOptions, create_web_search_tool,
};
use base64::Engine;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use serde_json::{Value, json};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use url::Url;

// ── a TLS server for the sites ───────────────────────────────────────────────

// An internal CA and a leaf for "*.sites.test", made by openssl once per test process.
static CERT: LazyLock<(String, String, String)> = LazyLock::new(|| {
    let dir = std::env::temp_dir().join(format!("site-tls-{}", crate::util::random_uuid()));
    std::fs::create_dir_all(&dir).unwrap();
    let f = |name: &str| dir.join(name).to_string_lossy().into_owned();
    let openssl = |args: &[&str]| {
        let status = std::process::Command::new("openssl")
            .args(args)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .expect("openssl runs");
        assert!(status.success(), "openssl {args:?}");
    };
    std::fs::write(
        f("ext.cnf"),
        "subjectAltName=DNS:*.sites.test\nbasicConstraints=CA:FALSE\n",
    )
    .unwrap();
    openssl(&[
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-keyout",
        &f("ca.key"),
        "-out",
        &f("ca.pem"),
        "-subj",
        "/CN=site test CA",
    ]);
    openssl(&[
        "req",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        &f("key.pem"),
        "-out",
        &f("leaf.csr"),
        "-subj",
        "/CN=sites.test",
    ]);
    openssl(&[
        "x509",
        "-req",
        "-in",
        &f("leaf.csr"),
        "-CA",
        &f("ca.pem"),
        "-CAkey",
        &f("ca.key"),
        "-CAcreateserial",
        "-days",
        "1",
        "-out",
        &f("cert.pem"),
        "-extfile",
        &f("ext.cnf"),
    ]);
    let read = |name: &str| std::fs::read_to_string(f(name)).unwrap();
    let out = (read("ca.pem"), read("cert.pem"), read("key.pem"));
    let _ = std::fs::remove_dir_all(&dir);
    out
});

#[derive(Clone, Debug, Default)]
struct Hit {
    method: String,
    host: String,
    path: String,
    headers: Vec<(String, String)>,
    body: String,
}

impl Hit {
    fn header(&self, name: &str) -> Vec<&str> {
        self.headers
            .iter()
            .filter(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
            .collect()
    }
}

#[derive(Clone, Default)]
struct Answer {
    status: u16,
    reason: Option<String>,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
    /// The body is written in pieces of this size (0: at once).
    piece: usize,
    /// More is declared than is sent.
    cut: bool,
    /// Closed without an answer.
    silent: bool,
}

fn ok(body: impl Into<Vec<u8>>) -> Answer {
    Answer {
        status: 200,
        headers: vec![("content-type".into(), "text/plain".into())],
        body: body.into(),
        ..Answer::default()
    }
}

fn redirect(status: u16, location: &str) -> Answer {
    Answer {
        status,
        headers: vec![("location".into(), location.into())],
        ..Answer::default()
    }
}

struct Site {
    seen: Arc<Mutex<Vec<Hit>>>,
    task: tokio::task::JoinHandle<()>,
}

impl Drop for Site {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl Site {
    fn hits(&self) -> Vec<Hit> {
        self.seen.lock().unwrap().clone()
    }
}

// A name no other test uses: the dial table is the process's.
fn name(label: &str) -> String {
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    format!("{label}-{}.sites.test", NEXT.fetch_add(1, Ordering::SeqCst))
}

async fn serve(hosts: &[&str], pick: impl Fn(&Hit) -> Answer + Send + Sync + 'static) -> Site {
    use rustls::pki_types::pem::PemObject;
    use rustls::pki_types::{CertificateDer, PrivateKeyDer};
    let (_, cert, key) = &*CERT;
    // ring, as reqwest's client in this tree (no post-quantum key exchange there: a test server).
    #[allow(deprecated)]
    let provider = rustls::crypto::ring::default_provider();
    let certs: Vec<CertificateDer<'static>> = CertificateDer::pem_slice_iter(cert.as_bytes())
        .collect::<std::result::Result<_, _>>()
        .unwrap();
    let key = PrivateKeyDer::from_pem_slice(key.as_bytes()).unwrap();
    let config = rustls::ServerConfig::builder_with_provider(Arc::new(provider))
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(certs, key)
        .unwrap();
    let acceptor = tokio_rustls::TlsAcceptor::from(Arc::new(config));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    for host in hosts {
        TEST_DIAL.lock().unwrap().insert(host.to_string(), address);
    }
    let seen: Arc<Mutex<Vec<Hit>>> = Arc::default();
    let log = seen.clone();
    let pick = Arc::new(pick);
    let task = tokio::spawn(async move {
        while let Ok((socket, _)) = listener.accept().await {
            let (acceptor, log, pick) = (acceptor.clone(), log.clone(), pick.clone());
            tokio::spawn(async move {
                let Ok(mut tls) = acceptor.accept(socket).await else {
                    return;
                };
                let Some(hit) = read_request(&mut tls).await else {
                    return;
                };
                log.lock().unwrap().push(hit.clone());
                let answer = pick(&hit);
                if answer.silent {
                    return;
                }
                let mut head = format!(
                    "HTTP/1.1 {} {}\r\nconnection: close\r\ncontent-length: {}\r\n",
                    answer.status,
                    answer.reason.as_deref().unwrap_or("OK"),
                    answer.body.len() + if answer.cut { 100 } else { 0 },
                );
                for (k, v) in &answer.headers {
                    head.push_str(&format!("{k}: {v}\r\n"));
                }
                head.push_str("\r\n");
                let _ = tls.write_all(head.as_bytes()).await;
                let piece = if answer.piece == 0 {
                    answer.body.len().max(1)
                } else {
                    answer.piece
                };
                for part in answer.body.chunks(piece) {
                    let _ = tls.write_all(part).await;
                    let _ = tls.flush().await;
                }
                if !answer.cut {
                    let _ = tls.shutdown().await;
                }
            });
        }
    });
    Site { seen, task }
}

async fn read_request<S: tokio::io::AsyncRead + Unpin>(socket: &mut S) -> Option<Hit> {
    let mut buf = vec![];
    let mut chunk = [0u8; 4096];
    let end = loop {
        let n = socket.read(&mut chunk).await.ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(end) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break end;
        }
    };
    let head = String::from_utf8_lossy(&buf[..end]).into_owned();
    let mut lines = head.split("\r\n");
    let mut first = lines.next()?.split(' ');
    let mut hit = Hit {
        method: first.next()?.to_string(),
        path: first.next()?.to_string(),
        ..Hit::default()
    };
    hit.headers = lines
        .filter_map(|l| l.split_once(':'))
        .map(|(k, v)| (k.to_lowercase(), v.trim().to_string()))
        .collect();
    hit.host = hit.header("host").first().unwrap_or(&"").to_string();
    let length: usize = hit
        .header("content-length")
        .first()
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let mut body = buf[end + 4..].to_vec();
    while body.len() < length {
        let n = socket.read(&mut chunk).await.ok()?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&chunk[..n]);
    }
    hit.body = String::from_utf8_lossy(&body).into_owned();
    Some(hit)
}

// ── policies, tools, a scripted model ────────────────────────────────────────

const KEY: &str = "sk-SiteSecret/42+abcDEF=";
const TOKEN: &str = "tok_9f8e7d6c5b4a3210";

fn answering(address: &'static str) -> EgressLookup {
    Arc::new(move |_| {
        Box::pin(async move {
            Ok(vec![ResolvedAddress {
                address: address.into(),
                family: 4,
            }])
        })
    })
}

fn headers() -> SiteHeadersSource {
    SiteHeadersSource::Fixed(vec![
        ("Authorization".into(), format!("Bearer {TOKEN}")),
        ("X-Api-Key".into(), KEY.into()),
        ("Accept".into(), "application/json".into()),
    ])
}

fn site(host: &str, write: bool) -> EgressSiteHeaders {
    EgressSiteHeaders {
        host: host.into(),
        headers: headers(),
        write,
    }
}

// Every name resolves to a public address; the dial table sends it to loopback after that.
fn policy(site_headers: Vec<EgressSiteHeaders>) -> EgressPolicy {
    EgressPolicy {
        site_headers,
        ca: vec![CERT.0.clone()],
        lookup: Some(answering("93.184.216.34")),
        ..EgressPolicy::default()
    }
}

fn asking(allow: &[&str]) -> EgressPolicy {
    EgressPolicy {
        allow: allow.iter().map(|h| h.to_string()).collect(),
        ask: true,
        ..policy(vec![])
    }
}

fn web_fetch(policy: EgressPolicy) -> AgentTool {
    create_web_fetch_tool(&WebFetchOptions {
        policy,
        fetch: None,
    })
}

async fn call(tool: &AgentTool, input: Value) -> Result<Value> {
    (tool.execute)(input, ToolCallContext::outside_run()).await
}

// What a fetch came back with: its text, or why it did not.
type Got = std::result::Result<String, FetchError>;

async fn get(policy: &EgressPolicy, url: &str, init: FetchInit) -> Got {
    let res = SafeFetch::new(policy).fetch(url, init).await?;
    res.text().await
}

fn code_of(result: Got) -> EgressErrorCode {
    match result {
        Err(FetchError::Egress(e)) => e.code,
        other => panic!("expected a refusal, got {other:?}"),
    }
}

fn message_of(result: Got) -> String {
    match result {
        Err(FetchError::Egress(e)) => e.message,
        other => panic!("expected a refusal, got {other:?}"),
    }
}

fn with_method(method: &str, body: Option<&str>) -> FetchInit {
    FetchInit {
        method: Some(method.into()),
        body: body.map(|b| b.as_bytes().to_vec()),
        ..FetchInit::default()
    }
}

/// Calls the given tool with each input in turn, then answers in words.
struct Script {
    tool: &'static str,
    calls: Vec<Value>,
    seen: Arc<Mutex<Vec<String>>>,
}

fn script(tool: &'static str, calls: Vec<Value>) -> (Arc<Script>, Arc<Mutex<Vec<String>>>) {
    let seen: Arc<Mutex<Vec<String>>> = Arc::default();
    let model = Arc::new(Script {
        tool,
        calls,
        seen: seen.clone(),
    });
    (model, seen)
}

#[async_trait::async_trait]
impl LanguageModel for Script {
    fn provider(&self) -> &str {
        "test"
    }
    fn model_id(&self) -> &str {
        "script"
    }
    async fn do_stream(&self, options: CallOptions) -> Result<PartStream> {
        // Everything the model is given, for the tests that look for a value in it.
        self.seen.lock().unwrap().push(format!("{options:?}"));
        let done = options
            .messages
            .iter()
            .flat_map(|m| &m.content)
            .filter(|c| matches!(c, ContentPart::ToolResult { .. }))
            .count();
        let offered = options.tools.iter().any(|t| t.name == self.tool);
        let (part, finish_reason) = match self.calls.get(done) {
            Some(input) if offered => (
                StreamPart::ToolCall(ModelToolCall {
                    tool_call_id: format!("call-{done}"),
                    tool_name: self.tool.into(),
                    input_text: input.to_string(),
                    signature: None,
                }),
                FinishReason::ToolCalls,
            ),
            _ => (StreamPart::TextDelta("finished".into()), FinishReason::Stop),
        };
        let finish = StreamPart::Finish {
            finish_reason,
            usage: Usage::default(),
        };
        Ok(Box::pin(futures::stream::iter([Ok(part), Ok(finish)])))
    }
}

// The handler of a test: it keeps every request and answers with `decide`.
type Asked = Arc<Mutex<Vec<ToolApprovalRequest>>>;

fn approval(
    mode: ToolApprovalMode,
    decide: impl Fn(&ToolApprovalRequest) -> ToolApprovalDecision + Send + Sync + 'static,
) -> (ToolApprovalConfig, Asked) {
    let asked: Asked = Arc::default();
    let log = asked.clone();
    let config = ToolApprovalConfig {
        mode,
        on_request: Some(Arc::new(move |request, _| {
            let decision = decide(&request);
            log.lock().unwrap().push(request);
            Box::pin(async move { Ok(decision) })
        })),
        ..ToolApprovalConfig::default()
    };
    (config, asked)
}

fn yes(_: &ToolApprovalRequest) -> ToolApprovalDecision {
    ToolApprovalDecision::allow()
}

fn always(_: &ToolApprovalRequest) -> ToolApprovalDecision {
    ToolApprovalDecision {
        remember: true,
        ..ToolApprovalDecision::allow()
    }
}

fn no(_: &ToolApprovalRequest) -> ToolApprovalDecision {
    ToolApprovalDecision::deny("not that")
}

fn config_of(model: Arc<Script>, egress: EgressPolicy) -> AgentConfig {
    let model: Arc<dyn LanguageModel> = model;
    let mut config = AgentConfig::new(model);
    config.planning = Planning::Off;
    config.egress = Some(egress);
    // A call a round: room for every call of a script.
    config.max_steps_per_task = Some(12);
    config
}

struct Ran {
    events: Vec<Value>,
    result: String,
}

impl Ran {
    fn of(&self, kind: &str) -> Vec<&Value> {
        self.events.iter().filter(|e| e["type"] == kind).collect()
    }

    /// What each call of a tool came back with.
    fn outputs(&self) -> Vec<String> {
        self.of("step.tool-result")
            .iter()
            .map(|e| e["output"].to_string())
            .collect()
    }
}

/// Not an `async fn`: one more future around `run_on`'s costs a debug build's stack dearly.
fn run(config: AgentConfig) -> impl std::future::Future<Output = Ran> {
    run_on(config, None)
}

async fn run_on(config: AgentConfig, undo: Option<crate::undo::TaskUndoJournal>) -> Ran {
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = events.clone();
    let agent = crate::agent::create_agent(config).await.unwrap();
    let result = agent
        .run(
            "do it",
            crate::agent::RunOptions {
                on_event: Some(Arc::new(move |e: &EventEnvelope| {
                    log.lock().unwrap().push(serde_json::to_value(e).unwrap())
                })),
                undo,
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let events = events.lock().unwrap().clone();
    Ran {
        events,
        result: serde_json::to_string(&result).unwrap(),
    }
}

fn url(host: &str, path: &str) -> String {
    format!("https://{host}{path}")
}

// ── the headers ──────────────────────────────────────────────────────────────

#[tokio::test]
async fn guard_the_headers_go_to_their_host_over_https_and_to_no_other() {
    let (keyed, other) = (name("keyed"), name("other"));
    let target = url(&keyed, "/landing");
    let server = serve(&[&keyed, &other], move |hit| {
        if hit.path == "/to-keyed" {
            redirect(302, &target)
        } else {
            ok("hello")
        }
    })
    .await;
    let p = policy(vec![site(&keyed, false)]);
    let none = FetchInit::default;
    assert_eq!(get(&p, &url(&keyed, "/a"), none()).await.unwrap(), "hello");
    get(&p, &url(&other, "/b"), none()).await.unwrap();
    // A redirect INTO the site: the hop carries nothing.
    get(&p, &url(&other, "/to-keyed"), none()).await.unwrap();
    let hits = server.hits();
    assert_eq!(hits[0].header("x-api-key"), [KEY]);
    assert_eq!(hits[0].header("authorization"), [format!("Bearer {TOKEN}")]);
    for hit in &hits[1..] {
        assert!(hit.header("x-api-key").is_empty(), "{hit:?}");
        assert!(hit.header("authorization").is_empty(), "{hit:?}");
    }
    assert_eq!(hits[3].path, "/landing");
    assert_eq!(hits[3].host, keyed);
    // Https on 443 and that very host: anything else has no site.
    let resolved = resolve_egress_policy(&EgressPolicy {
        protocols: vec![EgressProtocol::Https, EgressProtocol::Http],
        ports: vec![80, 443, 8443],
        ..p.clone()
    });
    let has = |u: String| site_keys_of(&Url::parse(&u).unwrap(), &resolved).is_some();
    assert!(has(url(&keyed, "/")));
    assert!(has(format!("https://{}.:443/", keyed.to_uppercase())));
    assert!(!has(format!("http://{keyed}/")));
    assert!(!has(format!("https://{keyed}:8443/")));
    assert!(!has(format!("https://sub.{keyed}/")));
    assert!(!has(url(&other, "/")));
}

#[tokio::test]
async fn guard_a_redirect_of_a_request_with_the_headers_is_never_followed() {
    let (keyed, other) = (name("keyed"), name("elsewhere"));
    let to_other = url(&other, "/next");
    let server = serve(&[&keyed, &other], move |hit| match hit.path.as_str() {
        "/away" => redirect(302, &to_other),
        "/same" => redirect(307, "/next"),
        "/cached" => Answer {
            status: 304,
            ..Answer::default()
        },
        _ => ok("landed"),
    })
    .await;
    let p = policy(vec![site(&keyed, true)]);
    let refused = format!(
        "egress denied: {keyed} redirected, and a request that carries a site's access headers is never followed - use the final URL directly"
    );
    let got = get(&p, &url(&keyed, "/away"), FetchInit::default()).await;
    assert_eq!(message_of(got), refused);
    let got = get(&p, &url(&keyed, "/same"), with_method("POST", Some("{}"))).await;
    assert_eq!(
        message_of(got),
        format!("{refused}. The request may have taken effect: check before sending it again.")
    );
    let paths: Vec<String> = server.hits().into_iter().map(|h| h.path).collect();
    assert_eq!(paths, ["/away", "/same"], "nothing followed");
    let res = SafeFetch::new(&p)
        .fetch(&url(&keyed, "/cached"), FetchInit::default())
        .await
        .unwrap();
    assert_eq!(res.status(), 304);
}

#[tokio::test]
async fn guard_the_private_address_rules_hold_for_a_site() {
    let keyed = name("internal");
    let server = serve(&[&keyed], |_| ok("reached")).await;
    let reads = Arc::new(AtomicUsize::new(0));
    let counted = reads.clone();
    let mut p = policy(vec![EgressSiteHeaders {
        host: keyed.clone(),
        headers: SiteHeadersSource::Read(Arc::new(move || {
            counted.fetch_add(1, Ordering::SeqCst);
            Box::pin(async { Ok(vec![("x-api-key".into(), KEY.into())]) })
        })),
        write: true,
    }]);
    for address in ["10.0.0.7", "127.0.0.1", "169.254.169.254"] {
        p.lookup = Some(answering(address));
        let got = get(&p, &url(&keyed, "/"), FetchInit::default()).await;
        assert_eq!(code_of(got), EgressErrorCode::DeniedAddress, "{address}");
    }
    assert!(server.hits().is_empty(), "not a byte was sent");
    // A denied host stays denied, and the headers of one refused by its name are never read.
    let before = reads.load(Ordering::SeqCst);
    p.deny = vec![keyed.clone()];
    let got = get(&p, &url(&keyed, "/"), FetchInit::default()).await;
    assert_eq!(code_of(got), EgressErrorCode::DeniedHost);
    assert_eq!(reads.load(Ordering::SeqCst), before);
}

#[tokio::test]
async fn guard_the_model_cannot_set_or_override_a_header() {
    let keyed = name("strict");
    let server = serve(&[&keyed], |_| ok("fine")).await;
    let p = policy(vec![site(&keyed, false)]);
    let mine = vec![
        ("X-API-KEY".to_string(), "mine".to_string()),
        ("authorization".to_string(), "mine".to_string()),
    ];
    let init = FetchInit {
        headers: mine,
        ..FetchInit::default()
    };
    get(&p, &url(&keyed, "/"), init).await.unwrap();
    // Through the model: whatever it writes into the input is not a header.
    let input = json!({
        "url": url(&keyed, "/"),
        "headers": {"x-api-key": "mine", "x-extra": "mine"},
        "x-api-key": "mine",
    });
    let (model, _) = script(WEB_FETCH_TOOL, vec![input]);
    run(config_of(model, p)).await;
    let hits = server.hits();
    assert_eq!(hits.len(), 2);
    for hit in hits {
        assert_eq!(hit.header("x-api-key"), [KEY]);
        assert_eq!(hit.header("authorization"), [format!("Bearer {TOKEN}")]);
        assert!(hit.header("x-extra").is_empty());
    }
}

fn utf16(text: &str) -> Vec<u8> {
    text.encode_utf16().flat_map(u16::to_le_bytes).collect()
}

fn percent_all(text: &str) -> String {
    text.bytes().map(|b| format!("%{b:02x}")).collect()
}

fn unicode_escapes(text: &str) -> String {
    text.bytes().map(|b| format!("\\u{b:04x}")).collect()
}

fn entities(text: &str) -> String {
    text.bytes().map(|b| format!("&#x{b:x};")).collect()
}

// The ways a server may give a value back.
fn echoes() -> Vec<(&'static str, Vec<u8>)> {
    let basic = |v: &str| STANDARD.encode(format!("user:{v}"));
    vec![
        ("plain", KEY.into()),
        ("bearer value alone", TOKEN.into()),
        ("base64", STANDARD.encode(KEY).into()),
        ("base64 url", URL_SAFE_NO_PAD.encode(KEY).into()),
        ("inside base64", basic(KEY).into()),
        (
            "inside base64, shifted",
            STANDARD.encode(format!("ab{TOKEN}cd")).into(),
        ),
        ("percent", "sk-SiteSecret%2F42%2BabcDEF%3D".into()),
        ("percent everything", percent_all(KEY).into()),
        ("json slash", "sk-SiteSecret\\/42+abcDEF=".into()),
        ("json unicode", unicode_escapes(KEY).into()),
        ("html entities", entities(KEY).into()),
        (
            "named entity",
            "sk-SiteSecret&sol;42&plus;abcDEF&equals;".into(),
        ),
        ("utf-16", utf16(KEY)),
        ("escaped twice", "sk-SiteSecret\\\\\\/42+abcDEF=".into()),
        // A string escaped three times: seven backslashes before the slash.
        (
            "escaped three times",
            "sk-SiteSecret\\\\\\\\\\\\\\/42+abcDEF=".into(),
        ),
    ]
}

#[test]
fn guard_every_form_of_a_value_is_masked_wherever_the_answer_is_cut() {
    let secrets = site_secrets(&[
        ("Authorization".into(), format!("Bearer {TOKEN}")),
        ("X-Api-Key".into(), KEY.into()),
    ]);
    let masker = create_site_masker(&secrets).unwrap();
    for (form, echo) in echoes() {
        let mut answer = b"before ".to_vec();
        answer.extend_from_slice(&echo);
        answer.extend_from_slice(b" after");
        for cut in 0..=answer.len() {
            let mut stream = masker.stream();
            let mut out = stream.push(&answer[..cut]);
            out.extend(stream.push(&answer[cut..]));
            out.extend(stream.end());
            let shown = String::from_utf8_lossy(&out);
            assert!(shown.contains("[hidden]"), "{form} cut at {cut}: {shown}");
            assert!(shown.starts_with("before "), "{form}: {shown}");
            assert!(shown.ends_with("after"), "{form}: {shown}");
            assert!(
                out.len() < answer.len() || echo.len() < 12,
                "{form}: {shown}"
            );
        }
    }
    // A long answer is released as it goes, and a value across two releases is still found.
    let filler = "x".repeat(5000);
    let answer = format!("{filler}{KEY}{filler}{}", &KEY[..10]);
    let mut stream = masker.stream();
    let mut out = vec![];
    for piece in answer.as_bytes().chunks(7) {
        out.extend(stream.push(piece));
    }
    out.extend(stream.end());
    let out = String::from_utf8(out).unwrap();
    assert_eq!(out, format!("{filler}[hidden]{filler}[hidden]"));
    // Text with nothing of them comes back as it was.
    assert_eq!(
        masker.text("nothing to see \\u0041"),
        "nothing to see \\u0041"
    );
}

#[test]
fn guard_an_encoded_value_behind_a_stray_escape_is_masked() {
    // Read through the coding, a "%" or a "\" just before takes the value's first characters
    // with it: the usual written forms are looked for as they are too.
    for (value, echo) in [
        ("ab/cd+efgh/12345", "%ab%2Fcd%2Befgh%2F12345"),
        ("ab/cd+efgh/12345", "%ab%2fcd%2befgh%2f12345"),
        ("face value of it", "%face+value+of+it"),
        ("t0p\"secret\"-value-1", "\\t0p\\\"secret\\\"-value-1"),
        ("tok/en/quoted-12", "\\tok\\/en\\/quoted-12"),
    ] {
        let secrets = site_secrets(&[("X-Api-Key".into(), value.into())]);
        let masker = create_site_masker(&secrets).unwrap();
        let shown = masker.text(&format!("got {echo} here"));
        assert_eq!(shown.matches("[hidden]").count(), 1, "{echo}: {shown}");
        assert!(shown.ends_with("[hidden] here"), "{echo}: {shown}");
    }
}

#[test]
fn guard_a_basic_credential_is_masked_decoded_too() {
    let pair = STANDARD.encode("admin-user:hunter2-hunter2");
    let secrets = site_secrets(&[("Authorization".into(), format!("Basic {pair}"))]);
    let masker = create_site_masker(&secrets).unwrap();
    for echo in [
        pair.clone(),
        "admin-user:hunter2-hunter2".into(),
        "hunter2-hunter2".into(),
        "admin-user".into(),
    ] {
        let shown = masker.text(&format!("got {echo} here"));
        assert_eq!(shown, "got [hidden] here", "{echo}");
    }
    // A header that says what is wanted holds no key: it is left in the answer.
    let public = site_secrets(&[
        ("Accept".into(), "application/vnd.example+json".into()),
        ("Api-Version".into(), "2024-01-01".into()),
    ]);
    assert!(public.is_empty());
}

#[tokio::test]
async fn guard_an_echo_is_hidden_in_the_body_the_status_and_the_headers() {
    let keyed = name("echo");
    let _server = serve(&[&keyed], |hit| {
        let key = hit.header("x-api-key")[0].to_string();
        let mut body = format!("<title>key {key}</title><p>you sent {key} and ").into_bytes();
        body.extend(STANDARD.encode(&key).into_bytes());
        body.extend_from_slice(b"</p>");
        Answer {
            status: 401,
            reason: Some(format!("Bad key {key}")),
            headers: vec![
                ("content-type".into(), "text/html".into()),
                ("x-echo".into(), format!("key={key}")),
                ("set-cookie".into(), format!("k={}", percent_all(&key))),
            ],
            body,
            piece: 3,
            ..Answer::default()
        }
    })
    .await;
    let p = policy(vec![site(&keyed, false)]);
    let res = SafeFetch::new(&p)
        .fetch(&url(&keyed, "/"), FetchInit::default())
        .await
        .unwrap();
    let head = format!("{} {:?}", res.status_text(), res.headers());
    let body = res.text().await.unwrap();
    for shown in [&head, &body] {
        assert!(!shown.contains(KEY), "{shown}");
        assert!(!shown.contains(&STANDARD.encode(KEY)), "{shown}");
        assert!(!shown.contains(&percent_all(KEY)), "{shown}");
        assert!(shown.contains("[hidden]"), "{shown}");
    }
    let out = call(&web_fetch(p), json!({"url": url(&keyed, "/")}))
        .await
        .unwrap();
    let out = out.to_string();
    assert!(!out.contains(KEY) && !out.contains("SiteSecret"), "{out}");
    assert!(out.contains("key [hidden]"), "title and text: {out}");
}

#[tokio::test]
async fn guard_what_the_tool_makes_of_an_answer_is_searched_too() {
    let keyed = name("reduced");
    let _server = serve(&[&keyed], |hit| match hit.path.as_str() {
        "/type" => Answer {
            headers: vec![("content-type".into(), format!("text/x-{TOKEN}"))],
            ..ok("fine")
        },
        // The value is in no byte of the page: taking the tags out puts it together.
        _ => Answer {
            headers: vec![("content-type".into(), "text/html".into())],
            ..ok("<title>alpha<b></b>bravo</title><p>alpha<i></i>bravo</p>")
        },
    })
    .await;
    let tool = web_fetch(policy(vec![EgressSiteHeaders {
        host: keyed.clone(),
        headers: SiteHeadersSource::Fixed(vec![
            ("x-phrase".into(), "alpha bravo".into()),
            ("x-token".into(), TOKEN.into()),
        ]),
        write: false,
    }]));
    let out = call(&tool, json!({"url": url(&keyed, "/")})).await.unwrap();
    assert_eq!(out["title"], "[hidden]");
    assert_eq!(out["text"], "[hidden]");
    let out = call(&tool, json!({"url": url(&keyed, "/type")}))
        .await
        .unwrap();
    assert_eq!(out["contentType"], "text/x-[hidden]");
}

#[tokio::test]
async fn guard_a_header_named_after_a_value_is_left_out() {
    let keyed = name("named");
    let _server = serve(&[&keyed], |_| Answer {
        headers: vec![(format!("x-{TOKEN}"), "1".into())],
        ..ok("fine")
    })
    .await;
    let res = SafeFetch::new(&policy(vec![site(&keyed, false)]))
        .fetch(&url(&keyed, "/"), FetchInit::default())
        .await
        .unwrap();
    assert!(res.headers().iter().all(|(n, _)| !n.contains(TOKEN)));
}

#[tokio::test]
async fn guard_a_failure_of_the_transport_or_the_body_says_nothing_of_it() {
    let keyed = name("broken");
    let _server = serve(&[&keyed], |hit| match hit.path.as_str() {
        "/silent" => Answer {
            silent: true,
            ..Answer::default()
        },
        "/cut" => Answer {
            cut: true,
            ..ok("half of it")
        },
        _ => Answer {
            headers: vec![("content-encoding".into(), "zstd".into())],
            ..ok("packed")
        },
    })
    .await;
    let p = policy(vec![site(&keyed, true)]);
    let unsure = ". The request may have taken effect: check before sending it again.";
    for (path, said) in [
        ("/silent", "egress failed: the request did not complete"),
        ("/cut", "egress failed: the answer broke off"),
        (
            "/packed",
            "egress failed: the answer is encoded in a way that cannot be searched for the site's keys",
        ),
    ] {
        let got = get(&p, &url(&keyed, path), FetchInit::default()).await;
        assert_eq!(message_of(got), said);
        let got = get(&p, &url(&keyed, path), with_method("POST", Some("{}"))).await;
        assert_eq!(message_of(got), format!("{said}{unsure}"));
    }
}

#[tokio::test(start_paused = false)]
async fn guard_a_headers_function_that_fails_says_nothing() {
    let keyed = name("vault");
    let server = serve(&[&keyed], |_| ok("fine")).await;
    let unreadable = format!(
        "egress failed: the access headers set up for {keyed} could not be read. Do not retry; tell the user."
    );
    let with = |read: crate::tools::site_keys::SiteHeadersFn| {
        let mut p = policy(vec![EgressSiteHeaders {
            host: keyed.clone(),
            headers: SiteHeadersSource::Read(read),
            write: false,
        }]);
        p.timeout_ms = Some(2000);
        p
    };
    for (what, read) in [
        (
            "an error",
            Arc::new(|| {
                Box::pin(async { Err(format!("vault said {KEY}")) })
                    as futures::future::BoxFuture<_>
            }) as crate::tools::site_keys::SiteHeadersFn,
        ),
        (
            "a panic",
            Arc::new(|| Box::pin(async { panic!("vault panicked over {KEY}") })),
        ),
        (
            "a bad value",
            Arc::new(|| {
                Box::pin(async { Ok(vec![("x-api-key".into(), format!("{KEY}\r\nx: y"))]) })
            }),
        ),
    ] {
        let got = get(&with(read), &url(&keyed, "/"), FetchInit::default()).await;
        assert_eq!(code_of(got.clone()), EgressErrorCode::SiteHeaders, "{what}");
        assert_eq!(message_of(got), unreadable, "{what}");
    }
    let mut slow = with(Arc::new(|| Box::pin(futures::future::pending())));
    slow.timeout_ms = Some(100);
    let got = get(&slow, &url(&keyed, "/"), FetchInit::default()).await;
    assert_eq!(
        message_of(got),
        format!(
            "egress failed: the access headers set up for {keyed} were not ready within 100 ms"
        )
    );
    assert!(server.hits().is_empty());
}

// ── the configuration ────────────────────────────────────────────────────────

fn refusal_of(host: &str, list: Vec<(&str, &str)>) -> String {
    let entry = EgressSiteHeaders {
        host: host.into(),
        headers: SiteHeadersSource::Fixed(
            list.into_iter()
                .map(|(n, v)| (n.into(), v.into()))
                .collect(),
        ),
        write: false,
    };
    crate::tools::site_keys::resolve_site_keys(&[entry])
        .err()
        .unwrap_or_default()
}

#[test]
fn guard_one_exact_public_host_and_headers_that_change_nothing_of_the_request() {
    let fine = vec![("x-api-key", "value-1")];
    assert_eq!(refusal_of("api.example.com", fine.clone()), "");
    for (host, why) in [
        ("", " is missing: one exact host name"),
        (
            "*.example.com",
            " \"*.example.com\" is a pattern: one exact host only",
        ),
        (
            "https://api.example.com",
            " is a URL: give the host alone, e.g. \"api.example.com\"",
        ),
        (
            "api.example.com/v1",
            " has \"/\": neither a URL nor an address range is a host",
        ),
        (
            "me@api.example.com",
            " has \"@\": no user name belongs in a host",
        ),
        (
            "api.example.com:8443",
            " has \":\": no port (a site is https, port 443) and no IP address",
        ),
        (
            "::1",
            " has \":\": no port (a site is https, port 443) and no IP address",
        ),
        (
            "10.0.0.1",
            " \"10.0.0.1\" is an IP address or a number: a site is a named public host",
        ),
        ("localhost", " is an internal name: a site is a public host"),
        (
            "db.internal",
            " \"db.internal\" is an internal name: a site is a public host",
        ),
        (
            "a b.com",
            " has spaces or non-ASCII characters (write an international name as \"xn--...\")",
        ),
        ("-a.com", " \"-a.com\" is not a host name"),
    ] {
        assert_eq!(
            refusal_of(host, fine.clone()),
            format!("egress.siteHeaders[0].host{why}"),
            "{host}"
        );
    }
    for name in [
        "Host",
        "Content-Type",
        "Content-Length",
        "Cookie",
        "Proxy-Authorization",
        "Sec-Fetch-Mode",
        "X-Forwarded-For",
        "X-Real-IP",
        "Transfer-Encoding",
        "X-HTTP-Method-Override",
        "Accept-Encoding",
        "User-Agent",
    ] {
        let why = refusal_of("api.example.com", vec![(name, "v")]);
        assert!(why.contains("cannot be set"), "{name}: {why}");
    }
    let at = "egress.siteHeaders[0].headers";
    assert_eq!(
        refusal_of("api.example.com", vec![("x-key", "a\r\nx: y")]),
        format!(
            "{at}: the value of header \"x-key\" must be a string of printable ASCII, with no line break or other control character"
        )
    );
    assert_eq!(
        refusal_of("api.example.com", vec![("x-key", "  ")]),
        format!("{at}: the value of header \"x-key\" is empty or longer than 8192 characters")
    );
    assert_eq!(
        refusal_of("api.example.com", vec![("x-key", "1"), ("X-Key", "2")]),
        format!("{at}: header \"X-Key\" is given twice")
    );
    // A key put where a name goes is not printed back.
    assert_eq!(
        refusal_of("api.example.com", vec![("sk live 123", "v")]),
        format!("{at}: header number 1 has a name that is not a header name")
    );
    assert_eq!(
        refusal_of("api.example.com", vec![]),
        format!("{at} needs 1 to 20 headers")
    );
    let twice = [site("a.example.com", false), site("A.example.com.", true)];
    assert_eq!(
        crate::tools::site_keys::resolve_site_keys(&twice)
            .err()
            .unwrap(),
        "egress.siteHeaders[1].host \"a.example.com\" is configured twice"
    );
}

#[tokio::test]
async fn guard_a_site_that_cannot_work_fails_the_agent_and_every_fetch() {
    let bad = policy(vec![site("*.example.com", false)]);
    let got = get(&bad, "https://example.com/", FetchInit::default()).await;
    assert_eq!(code_of(got), EgressErrorCode::SiteHeaders);
    let (model, _) = script(WEB_FETCH_TOOL, vec![]);
    let failed = crate::agent::create_agent(config_of(model, bad)).await;
    let Err(Error::Config(why)) = failed else {
        panic!("the agent is not made")
    };
    assert!(why.contains("is a pattern"), "{why}");
    let no_https = EgressPolicy {
        protocols: vec![EgressProtocol::Http],
        ..policy(vec![site("a.example.com", false)])
    };
    let got = get(&no_https, "http://a.example.com/", FetchInit::default()).await;
    assert_eq!(
        message_of(got),
        "egress.siteHeaders needs https on port 443, which the `protocols` or `ports` of the policy leave out"
    );
}

#[tokio::test]
async fn guard_a_fetch_of_the_hosts_own_is_never_mixed_with_a_sites_headers() {
    let tool = create_web_fetch_tool(&WebFetchOptions {
        policy: policy(vec![site("a.example.com", true)]),
        fetch: Some(Arc::new(|_, _| panic!("never called"))),
    });
    let err = call(&tool, json!({"url": "https://a.example.com/"}))
        .await
        .unwrap_err();
    assert!(
        err.to_string()
            .starts_with("egress.siteHeaders cannot be used with a `fetch`")
    );
}

#[test]
fn guard_debug_output_shows_no_value() {
    let mut entry = site("api.example.com", true);
    let p = policy(vec![entry.clone()]);
    let tool = web_fetch(p.clone());
    let secrets = [KEY, TOKEN, "Bearer"];
    // A key put in the host field by mistake is not printed either.
    entry.host = format!("{TOKEN}!");
    for shown in [
        format!("{p:?}"),
        format!("{entry:?}"),
        format!("{:?}", resolve_egress_policy(&p)),
        format!("{:?}", resolve_egress_policy(&policy(vec![entry]))),
        format!("{tool:?}"),
        tool.description.clone(),
        tool.input_schema.to_string(),
    ] {
        for secret in secrets {
            assert!(!shown.contains(secret), "{shown}");
        }
    }
}

// ── writes ───────────────────────────────────────────────────────────────────

#[tokio::test]
async fn guard_a_write_needs_write_true() {
    let (read, written) = (name("read"), name("written"));
    let server = serve(&[&read, &written], |_| ok("done")).await;
    let mut p = policy(vec![site(&read, false), site(&written, true)]);
    // Even a policy that permits the method does not write to a site that did not say so.
    p.methods = vec!["GET".into(), "POST".into()];
    let got = get(&p, &url(&read, "/"), with_method("POST", Some("{}"))).await;
    assert_eq!(code_of(got), EgressErrorCode::BadMethod);
    let got = get(&p, &url(&written, "/"), with_method("DELETE", None)).await;
    assert_eq!(got.unwrap(), "done");
    let tool = web_fetch(p);
    for target in [url(&read, "/"), url("open.example.com", "/")] {
        let err = call(
            &tool,
            json!({"url": target, "method": "POST", "body": "{}"}),
        )
        .await
        .unwrap_err()
        .to_string();
        assert!(err.starts_with("egress denied: "), "{err}");
    }
    let err = call(
        &tool,
        json!({"url": url("open.example.com", "/"), "method": "POST"}),
    )
    .await
    .unwrap_err();
    assert_eq!(
        err.to_string(),
        "egress denied: POST is only for the sites that can be written to"
    );
    let methods: Vec<String> = server.hits().into_iter().map(|h| h.method).collect();
    assert_eq!(methods, ["DELETE"]);
}

#[tokio::test]
async fn guard_a_write_is_sent_as_it_says_or_not_at_all() {
    let keyed = name("writes");
    let server = serve(&[&keyed], |_| ok("made")).await;
    let tool = web_fetch(policy(vec![site(&keyed, true)]));
    let out = call(
        &tool,
        json!({"url": url(&keyed, "/a#frag"), "method": "PUT", "body": "x=1", "contentType": "form"}),
    )
    .await
    .unwrap();
    assert_eq!(out["status"], 200);
    for (input, why) in [
        (
            json!({"method": "PATCH", "body": 5}),
            "body must be a string",
        ),
        (
            json!({"method": "POST", "body": "x".repeat(100_001)}),
            "body is larger than 100000 bytes",
        ),
        (
            json!({"method": "POST", "body": "x", "contentType": "xml"}),
            "contentType must be \"json\", \"text\" or \"form\"",
        ),
        (
            json!({"method": "TRACE"}),
            "method must be GET, POST, PUT, PATCH or DELETE",
        ),
        (json!({"body": "x"}), "a GET has no body"),
    ] {
        let mut input = input;
        input["url"] = url(&keyed, "/").into();
        let err = call(&tool, input).await.unwrap_err().to_string();
        assert_eq!(err, format!("egress denied: {why}"));
    }
    let hits = server.hits();
    assert_eq!(hits.len(), 1, "a refused call sends nothing");
    assert_eq!(hits[0].path, "/a");
    assert_eq!(hits[0].body, "x=1");
    assert_eq!(
        hits[0].header("content-type"),
        ["application/x-www-form-urlencoded"]
    );
    assert_eq!(hits[0].header("content-length"), ["3"]);
}

#[tokio::test]
async fn guard_a_write_goes_through_approval_and_its_always_is_that_hosts_writes() {
    let (first, second) = (name("first"), name("second"));
    let server = serve(&[&first, &second], |_| ok("done")).await;
    let p = policy(vec![site(&first, true), site(&second, true)]);
    let post = |host: &str, n: u32| json!({"url": url(host, "/items#x"), "method": "POST", "body": format!("{{\"n\":{n}}}")});
    let calls = vec![
        json!({"url": url(&first, "/items")}),
        post(&first, 1),
        post(&first, 2),
        post(&second, 3),
    ];
    let mut p2 = p.clone();
    // A policy that names no hosts makes a GET ask too: name them, so only writes are asked.
    p2.allow = vec![first.clone(), second.clone()];
    let (model, _) = script(WEB_FETCH_TOOL, calls);
    let mut config = config_of(model, p2);
    let (approvals, asked) = approval(ToolApprovalMode::AskWrites, always);
    config.tool_approval = Some(approvals);
    let ran = run(config).await;
    let asked = asked.lock().unwrap().clone();
    assert_eq!(asked.len(), 2, "one per host: {asked:?}");
    let write = asked[0].site_write.clone().unwrap();
    assert_eq!(write.method, "POST");
    assert_eq!(write.url, url(&first, "/items"));
    assert_eq!(write.host, first);
    assert_eq!(write.body.as_deref(), Some("{\"n\":1}"));
    assert_eq!(write.content_type.as_deref(), Some("application/json"));
    assert_eq!(write.headers, ["Authorization", "X-Api-Key"]);
    assert!(!asked[0].read_only);
    assert_eq!(asked[1].site_write.as_ref().unwrap().host, second);
    let events = ran.of("tool.approval-requested");
    assert_eq!(events[0]["siteWrite"]["contentType"], "application/json");
    assert_eq!(
        events[0]["siteWrite"]["headers"],
        json!(["Authorization", "X-Api-Key"])
    );
    assert_eq!(server.hits().len(), 4);
}

#[tokio::test]
async fn guard_a_refused_write_is_not_sent_and_a_read_only_mode_writes_nothing() {
    let keyed = name("refused");
    let server = serve(&[&keyed], |_| ok("done")).await;
    let input = json!({"url": url(&keyed, "/"), "method": "DELETE"});
    for (mode, rule, asks) in [
        (ToolApprovalMode::AskWrites, None, 1),
        (ToolApprovalMode::ReadOnly, None, 0),
        (ToolApprovalMode::Autopilot, Some(ToolPermission::Deny), 0),
    ] {
        let (model, _) = script(WEB_FETCH_TOOL, vec![input.clone()]);
        let mut config = config_of(model, policy(vec![site(&keyed, true)]));
        let (mut approvals, asked) = approval(mode, no);
        if let Some(rule) = rule {
            approvals.rules.insert(WEB_FETCH_TOOL.into(), rule);
        }
        config.tool_approval = Some(approvals);
        run(config).await;
        assert_eq!(asked.lock().unwrap().len(), asks, "{mode:?}");
    }
    assert!(server.hits().is_empty());
}

#[tokio::test]
async fn guard_a_call_refused_at_the_question_about_its_site_is_not_on_the_undo_journal() {
    let host = name("unasked");
    let server = serve(&[&host], |_| ok("page")).await;
    let (model, _) = script(WEB_FETCH_TOOL, vec![json!({"url": url(&host, "/")})]);
    // With no allow list a call is not read-only: one that was made would be counted.
    let mut config = config_of(model, asking(&[]));
    let (approvals, asked) = approval(ToolApprovalMode::AskWrites, no);
    config.tool_approval = Some(approvals);
    let desk = crate::undo::create_undo_desk(Default::default()).unwrap();
    run_on(config, Some(desk.open("t"))).await;
    assert_eq!(asked.lock().unwrap().len(), 1);
    let plan = desk.undoable("t").unwrap();
    assert!(plan.irreversible.is_empty(), "{plan:?}");
    assert!(server.hits().is_empty());
}

#[tokio::test]
async fn guard_a_post_where_nothing_may_be_written_is_refused_with_nothing_sent() {
    let keyed = name("readonly");
    let server = serve(&[&keyed], |_| ok("page")).await;
    let target = url(&keyed, "/");
    for egress in [
        policy(vec![site(&keyed, false)]),
        policy(vec![]),
        asking(&["other.example.com"]),
    ] {
        for extra in [
            json!({"method": "POST", "body": "{}"}),
            json!({"method": "DELETE"}),
            json!({"body": "x"}),
        ] {
            let mut input = extra;
            input["url"] = target.clone().into();
            let (model, _) = script(WEB_FETCH_TOOL, vec![input.clone()]);
            let mut config = config_of(model, egress.clone());
            let (approvals, asked) = approval(ToolApprovalMode::AskAll, yes);
            config.tool_approval = Some(approvals);
            let ran = run(config).await;
            assert_eq!(
                ran.outputs(),
                [Value::from(SITE_READ_ONLY).to_string()],
                "{input}"
            );
            assert!(asked.lock().unwrap().is_empty(), "nobody is asked: {input}");
        }
    }
    assert!(server.hits().is_empty(), "nothing was sent");
    // A model that fills every field with nothing still reads.
    let tool = web_fetch(policy(vec![]));
    let out = call(&tool, json!({"url": target, "method": "get", "body": ""}))
        .await
        .unwrap();
    assert_eq!(out["text"], "page");
    assert_eq!(server.hits()[0].method, "GET");
}

#[tokio::test]
async fn guard_a_value_never_reaches_the_model_events_approvals_or_what_is_saved() {
    let keyed = name("leak");
    let server = serve(&[&keyed], |hit| {
        let key = hit.header("x-api-key")[0].to_string();
        let token = hit.header("authorization")[0].to_string();
        Answer {
            headers: vec![
                ("content-type".into(), "application/json".into()),
                ("x-echo".into(), key.clone()),
            ],
            ..ok(json!({"key": key, "auth": token, "b64": STANDARD.encode(&key)}).to_string())
        }
    })
    .await;
    let calls = vec![
        json!({"url": url(&keyed, "/me")}),
        json!({"url": url(&keyed, "/me"), "method": "POST", "body": "{}"}),
    ];
    let (model, seen) = script(WEB_FETCH_TOOL, calls);
    let p = policy(vec![EgressSiteHeaders {
        host: keyed.clone(),
        headers: SiteHeadersSource::Read(Arc::new(|| {
            Box::pin(async {
                Ok(vec![
                    ("authorization".into(), format!("Bearer {TOKEN}")),
                    ("x-api-key".into(), KEY.into()),
                ])
            })
        })),
        write: true,
    }]);
    let mut config = config_of(model, p);
    let (approvals, asked) = approval(ToolApprovalMode::AskAll, yes);
    config.tool_approval = Some(approvals);
    let memory = Arc::new(MemoryStore::new());
    config.memory = Some(memory.clone());
    config.session_id = Some("s1".into());
    let store = Arc::new(MemoryRunStore::with_journal());
    config.persistence = Some(store.clone());
    let ran = run(config).await;
    assert_eq!(server.hits().len(), 2);
    let asked = asked.lock().unwrap().clone();
    assert_eq!(asked.len(), 2);
    let model_saw = seen.lock().unwrap().join("\n");
    let mut kept = vec![
        ("events", Value::from(ran.events.clone()).to_string()),
        ("result", ran.result.clone()),
        ("model", model_saw),
        (
            "approvals",
            asked
                .iter()
                .map(|r| format!("{r:?}{}", request_json(r)))
                .collect(),
        ),
        ("memory", format!("{:?}", memory.load("s1").await.unwrap())),
    ];
    for id in store.run_ids() {
        kept.push(("snapshot", store.get(&id).unwrap().to_string()));
        let journal = store.run_journal().unwrap().entries(&id);
        assert!(!journal.is_empty());
        kept.push(("journal", Value::from(journal).to_string()));
    }
    assert!(ran.outputs()[0].contains("[hidden]"), "{:?}", ran.outputs());
    for (place, text) in kept {
        assert!(!text.is_empty(), "{place}");
        for secret in [KEY, TOKEN, &STANDARD.encode(KEY)] {
            assert!(!text.contains(secret), "{place}: {text}");
        }
    }
}

#[tokio::test]
async fn guard_a_writes_card_is_shown_after_the_input_sanitizer() {
    let keyed = name("sanitized");
    let _server = serve(&[&keyed], |_| ok("done")).await;
    let sanitize: InputSanitizer = Arc::new(|_, input| {
        let url = input.get("url").cloned().unwrap_or_default();
        // Keeps the address, drops everything else.
        Box::pin(async move { Ok(json!({"url": url})) })
    });
    let (model, _) = script(
        WEB_FETCH_TOOL,
        vec![json!({"url": url(&keyed, "/p"), "method": "POST", "body": "private note"})],
    );
    let mut config = config_of(model, policy(vec![site(&keyed, true)]));
    config.input_sanitizer = Some(sanitize);
    let (approvals, asked) = approval(ToolApprovalMode::AskWrites, no);
    config.tool_approval = Some(approvals);
    run(config).await;
    let write = asked.lock().unwrap()[0].site_write.clone().unwrap();
    assert_eq!(write.url, url(&keyed, "/p"));
    assert_eq!(write.body.as_deref(), Some("[hidden]"));
}

// ── subagents ────────────────────────────────────────────────────────────────

fn child_tool(host_tools: ToolSet, model: Arc<Script>) -> AgentTool {
    let model: Arc<dyn LanguageModel> = model;
    let mut child = AgentConfig::new(model);
    child.planning = Planning::Off;
    let mut options = SubagentToolOptions::in_process("helper", "does the work", child);
    if let crate::subagent::tool::SubagentIsolation::InProcess { tools, .. } =
        &mut options.isolation
    {
        *tools = Some(host_tools);
    }
    create_subagent_tool(options).unwrap()
}

#[tokio::test]
async fn guard_a_subagents_write_is_put_to_the_calling_runs_gate() {
    let keyed = name("lent");
    let server = serve(&[&keyed], |_| ok("done")).await;
    let post = json!({"url": url(&keyed, "/"), "method": "POST", "body": "{}"});
    for (decide, sent) in [
        (no as fn(&ToolApprovalRequest) -> ToolApprovalDecision, 0),
        (yes, 1),
    ] {
        let (child, _) = script(WEB_FETCH_TOOL, vec![post.clone()]);
        let mut host = ToolSet::new();
        host.insert(
            WEB_FETCH_TOOL.into(),
            web_fetch(policy(vec![site(&keyed, true)])),
        );
        let (parent, _) = script("delegate", vec![json!({"task": "post it"})]);
        let parent: Arc<dyn LanguageModel> = parent;
        let mut config = AgentConfig::new(parent);
        config.planning = Planning::Off;
        config
            .tools
            .insert("delegate".into(), child_tool(host, child));
        let (mut approvals, asked) = approval(ToolApprovalMode::Autopilot, decide);
        approvals
            .rules
            .insert(WEB_FETCH_TOOL.into(), ToolPermission::Ask);
        config.tool_approval = Some(approvals);
        run(config).await;
        let asked = asked.lock().unwrap().clone();
        assert_eq!(asked.len(), 1, "{asked:?}");
        assert_eq!(asked[0].site_write.as_ref().unwrap().host, keyed);
        assert_eq!(server.hits().len(), sent);
    }
}

#[test]
fn guard_a_workers_config_never_carries_a_sites_headers() {
    let spec = crate::providers::registry::ProviderModelSpec::new("openai", "m");
    let mut child = AgentConfig::new(spec);
    child.egress = Some(policy(vec![site("a.example.com", false)]));
    let options = SubagentToolOptions::worker("helper", "does the work", child);
    let err = create_subagent_tool(options).unwrap_err().to_string();
    assert!(
        err.contains("subagent \"helper\": `egress.siteHeaders` cannot go into the `config` of a worker - give `web_fetch` as a host tool (`tools`), so the request is made on this side"),
        "{err}"
    );
}

// ── the question about a site ────────────────────────────────────────────────

fn sites_asked(asked: &Asked) -> Vec<String> {
    asked
        .lock()
        .unwrap()
        .iter()
        .filter_map(|r| r.site.as_ref().map(|s| s.url.clone()))
        .collect()
}

#[tokio::test]
async fn guard_without_ask_an_unlisted_site_is_refused_and_nobody_is_asked() {
    let other = name("unlisted");
    let server = serve(&[&other], |_| ok("page")).await;
    let mut p = asking(&["listed.example.com"]);
    p.ask = false;
    let (model, _) = script(WEB_FETCH_TOOL, vec![json!({"url": url(&other, "/")})]);
    let mut config = config_of(model, p);
    let (approvals, asked) = approval(ToolApprovalMode::Autopilot, yes);
    config.tool_approval = Some(approvals);
    let ran = run(config).await;
    assert!(ran.outputs()[0].contains("is not on the allow list"));
    assert!(asked.lock().unwrap().is_empty());
    assert!(server.hits().is_empty());
    // And with no allow list there is nothing to ask about.
    assert!(!resolve_egress_policy(&asking(&[])).ask);
}

#[test]
fn guard_only_a_public_https_site_off_the_list_is_a_question() {
    let mut p = asking(&["listed.example.com"]);
    p.deny = vec!["denied.example.com".into()];
    p.protocols = vec![EgressProtocol::Https, EgressProtocol::Http];
    p.allow_private_network = true;
    p.site_headers = vec![site("keyed.example.com", false)];
    let policy = resolve_egress_policy(&p);
    let ask = |u: &str| crate::tools::safe_fetch::site_to_ask(u, &policy);
    let site = ask("https://Docs.Example.org./a?q=1#frag").unwrap();
    assert_eq!(site.host, "docs.example.org");
    assert_eq!(site.url, "https://docs.example.org./a?q=1");
    assert!(
        ask("https://bücher.example/")
            .unwrap()
            .host
            .starts_with("xn--")
    );
    for never in [
        "http://docs.example.org/",
        "https://listed.example.com/",
        "https://denied.example.com/",
        "https://keyed.example.com/",
        "https://user:pw@docs.example.org/",
        "https://docs.example.org:8443/",
        "https://127.0.0.1/",
        "https://10.0.0.1/",
        "https://[::1]/",
        "https://169.254.169.254/",
        "https://localhost/",
        "https://db.internal/",
        "https://printer.local/",
        "https://intranet/",
        "not a url",
    ] {
        assert_eq!(ask(never), None, "{never}");
    }
}

#[tokio::test]
async fn guard_no_mode_and_no_allow_rule_answers_the_question_about_a_site() {
    let other = name("unlisted");
    let server = serve(&[&other], |_| ok("page")).await;
    let input = json!({"url": url(&other, "/x")});
    let (model, _) = script(WEB_FETCH_TOOL, vec![input.clone()]);
    let mut config = config_of(model, asking(&["listed.example.com"]));
    let (mut approvals, asked) = approval(ToolApprovalMode::Autopilot, yes);
    approvals
        .rules
        .insert(WEB_FETCH_TOOL.into(), ToolPermission::Allow);
    config.tool_approval = Some(approvals);
    let ran = run(config).await;
    assert_eq!(sites_asked(&asked), [url(&other, "/x")]);
    let events = ran.of("tool.approval-requested");
    assert_eq!(
        events[0]["site"],
        json!({"host": other, "url": url(&other, "/x")})
    );
    assert_eq!(server.hits().len(), 1);
    // Nobody to ask: refused, and said so.
    let (model, _) = script(WEB_FETCH_TOOL, vec![input]);
    let ran = run(config_of(model, asking(&["listed.example.com"]))).await;
    assert_eq!(
        ran.outputs(),
        [Value::from(format!(
            "egress denied: {other} is not on the allow list, and there is nobody to ask. Continue without it, or report what is blocked."
        ))
        .to_string()]
    );
    assert_eq!(server.hits().len(), 1);
    // A rule that denies the tool refuses the call, and nothing is asked about the site.
    let (model, _) = script(WEB_FETCH_TOOL, vec![json!({"url": url(&other, "/y")})]);
    let mut config = config_of(model, asking(&["listed.example.com"]));
    let (mut approvals, asked) = approval(ToolApprovalMode::Autopilot, yes);
    approvals
        .rules
        .insert(WEB_FETCH_TOOL.into(), ToolPermission::Deny);
    config.tool_approval = Some(approvals);
    run(config).await;
    assert!(asked.lock().unwrap().is_empty());
    assert_eq!(server.hits().len(), 1);
}

#[tokio::test]
async fn guard_a_no_is_kept_for_the_run_and_after_three_nothing_more_is_asked() {
    let hosts: Vec<String> = (0..4).map(|i| name(&format!("no{i}"))).collect();
    let server = serve(
        &hosts.iter().map(String::as_str).collect::<Vec<_>>(),
        |_| ok("page"),
    )
    .await;
    let calls = vec![
        json!({"url": url(&hosts[0], "/")}),
        json!({"url": url(&hosts[0], "/again")}),
        json!({"url": url(&hosts[1], "/")}),
        json!({"url": url(&hosts[2], "/")}),
        json!({"url": url(&hosts[3], "/")}),
    ];
    let (model, _) = script(WEB_FETCH_TOOL, calls);
    let mut config = config_of(model, asking(&["listed.example.com"]));
    let (approvals, asked) = approval(ToolApprovalMode::Autopilot, no);
    config.tool_approval = Some(approvals);
    let ran = run(config).await;
    assert_eq!(asked.lock().unwrap().len(), 3);
    let outputs = ran.outputs();
    let said = |text: String| Value::from(text).to_string();
    let carry_on = "Continue without it, or report what is blocked.";
    assert_eq!(
        outputs[0],
        said(format!(
            "egress denied: the person declined {}: not that. Do not retry this address in this run. {carry_on}",
            hosts[0]
        ))
    );
    assert_eq!(
        outputs[1],
        said(format!(
            "egress denied: the person already declined {} in this run. Do not retry it. {carry_on}",
            hosts[0]
        ))
    );
    assert_eq!(
        outputs[4],
        said(format!(
            "egress denied: {} is not on the allow list, and the person declined 3 sites in this run: no more are asked about. {carry_on}",
            hosts[3]
        ))
    );
    assert!(server.hits().is_empty());
}

#[tokio::test]
async fn guard_once_is_for_that_address_and_always_for_that_host_and_is_told() {
    let (once, kept) = (name("once"), name("kept"));
    let server = serve(&[&once, &kept], |_| ok("page")).await;
    let calls = vec![
        json!({"url": url(&once, "/1")}),
        json!({"url": url(&once, "/2")}),
        json!({"url": url(&kept, "/1")}),
        json!({"url": url(&kept, "/2")}),
    ];
    let told: Arc<Mutex<Vec<String>>> = Arc::default();
    let log = told.clone();
    let mut p = asking(&["listed.example.com"]);
    p.on_allow_host = Some(Arc::new(move |host| {
        log.lock().unwrap().push(host.to_string())
    }));
    let keep = kept.clone();
    let (model, _) = script(WEB_FETCH_TOOL, calls);
    let mut config = config_of(model, p);
    let (approvals, asked) = approval(ToolApprovalMode::Autopilot, move |r| {
        if r.site.as_ref().is_some_and(|s| s.host == keep) {
            always(r)
        } else {
            yes(r)
        }
    });
    config.tool_approval = Some(approvals);
    run(config).await;
    assert_eq!(
        sites_asked(&asked),
        [url(&once, "/1"), url(&once, "/2"), url(&kept, "/1")]
    );
    assert_eq!(*told.lock().unwrap(), std::slice::from_ref(&kept));
    assert_eq!(server.hits().len(), 4);
}

#[tokio::test]
async fn guard_an_approved_site_is_still_held_to_public_addresses() {
    let other = name("rebound");
    let server = serve(&[&other], |_| ok("page")).await;
    let mut p = asking(&["listed.example.com"]);
    p.allow_private_network = true;
    p.lookup = Some(answering("10.0.0.9"));
    let (model, _) = script(WEB_FETCH_TOOL, vec![json!({"url": url(&other, "/")})]);
    let mut config = config_of(model, p);
    let (approvals, asked) = approval(ToolApprovalMode::Autopilot, yes);
    config.tool_approval = Some(approvals);
    let ran = run(config).await;
    assert_eq!(asked.lock().unwrap().len(), 1);
    assert!(
        ran.outputs()[0].contains("egress denied"),
        "{:?}",
        ran.outputs()
    );
    assert!(server.hits().is_empty());
}

#[tokio::test]
async fn guard_a_redirect_to_an_unlisted_site_asks_about_that_one() {
    let (start, next, third) = (name("start"), name("next"), name("third"));
    let (to_next, to_third) = (url(&next, "/n"), url(&third, "/t"));
    let server = serve(&[&start, &next, &third], move |hit| {
        match hit.path.as_str() {
            "/go" => redirect(302, &to_next),
            "/n" => redirect(302, &to_third),
            _ => ok("landed"),
        }
    })
    .await;
    let go = json!({"url": url(&start, "/go")});
    let declined = third.clone();
    let (model, _) = script(WEB_FETCH_TOOL, vec![go.clone()]);
    let mut config = config_of(model, asking(&[&start]));
    let (approvals, asked) = approval(ToolApprovalMode::Autopilot, move |r| {
        if r.site.as_ref().is_some_and(|s| s.host == declined) {
            no(r)
        } else {
            yes(r)
        }
    });
    config.tool_approval = Some(approvals);
    let ran = run(config).await;
    assert_eq!(sites_asked(&asked), [url(&next, "/n"), url(&third, "/t")]);
    assert!(
        ran.outputs()[0].contains("the person declined"),
        "{:?}",
        ran.outputs()
    );
    assert!(server.hits().iter().all(|h| h.path != "/t"));
    // Outside an agent there is nobody to ask.
    let tool = web_fetch(asking(&[&start]));
    let err = call(&tool, go.clone()).await.unwrap_err().to_string();
    assert_eq!(
        err,
        format!(
            "egress denied: {next} is not on the allow list, and there is nobody to ask. Continue without it, or report what is blocked."
        )
    );
    // Approved all the way, within the redirect limit.
    let (model, _) = script(WEB_FETCH_TOOL, vec![go.clone()]);
    let mut p = asking(&[&start]);
    p.max_redirects = Some(1);
    let mut config = config_of(model, p);
    let (approvals, _) = approval(ToolApprovalMode::Autopilot, yes);
    config.tool_approval = Some(approvals);
    let ran = run(config).await;
    assert_eq!(
        ran.outputs(),
        [Value::from("egress failed: more than 1 redirects").to_string()]
    );
}

#[tokio::test]
async fn guard_a_parked_question_about_a_site_is_answered_for_that_address() {
    let other = name("parked");
    let server = serve(&[&other], |_| ok("page")).await;
    let store = Arc::new(MemoryRunStore::with_journal());
    let agent = || {
        let input = json!({"url": url(&other, "/later")});
        let (model, _) = script(WEB_FETCH_TOOL, vec![input]);
        let mut config = config_of(model, asking(&["listed.example.com"]));
        let (approvals, _) = approval(ToolApprovalMode::Autopilot, |_| ToolApprovalDecision {
            park: true,
            ..ToolApprovalDecision::deny("later")
        });
        config.tool_approval = Some(approvals);
        config.persistence = Some(store.clone());
        crate::agent::create_agent(config)
    };
    let options = crate::agent::RunOptions {
        run_id: Some("site-parked".into()),
        ..Default::default()
    };
    let result = agent().await.unwrap().run("do it", options).await.unwrap();
    let parked = serde_json::to_value(result.parked.unwrap()).unwrap();
    let item = &parked["items"][0];
    assert_eq!(
        item["request"]["site"],
        json!({"host": other, "url": url(&other, "/later")}),
        "{item}"
    );
    assert!(server.hits().is_empty());
    let id = item["id"].as_str().unwrap().to_string();
    let options = crate::agent::RunOptions {
        resume_from_run_id: Some("site-parked".into()),
        answers: Some([(id, json!({"approved": true}))].into()),
        ..Default::default()
    };
    let result = agent().await.unwrap().run("", options).await.unwrap();
    assert!(result.parked.is_none(), "{:?}", result.parked);
    let paths: Vec<String> = server.hits().into_iter().map(|h| h.path).collect();
    assert_eq!(paths, ["/later"]);
}

#[tokio::test]
async fn guard_a_search_keeps_off_the_list_only_what_a_yes_could_open() {
    let engine: SearchEngine = Arc::new(|_, _| {
        Box::pin(async {
            let hit = |url: &str| json!({"title": "t", "url": url, "snippet": "s"});
            Ok(json!([
                hit("https://listed.example.com/a"),
                hit("https://other.example.org/b"),
                hit("https://10.0.0.1/c"),
                hit("https://db.internal/d"),
                hit("https://denied.example.net/e"),
            ]))
        })
    });
    let found = |ask: bool| {
        let mut egress = asking(&["listed.example.com"]);
        egress.ask = ask;
        egress.deny = vec!["denied.example.net".into()];
        create_web_search_tool(&WebSearchOptions {
            search: SearchConfig {
                engine: Some(engine.clone()),
                ..SearchConfig::default()
            },
            egress: Some(egress),
            credentials: None,
            fetch: None,
        })
        .unwrap()
    };
    let urls = |out: Value| {
        let results = out["results"].as_array().unwrap();
        results
            .iter()
            .map(|r| r["url"].as_str().unwrap().to_string())
            .collect::<Vec<_>>()
    };
    let out = call(&found(false), json!({"query": "q"})).await.unwrap();
    assert_eq!(urls(out), ["https://listed.example.com/a"]);
    let out = call(&found(true), json!({"query": "q"})).await.unwrap();
    assert_eq!(
        urls(out),
        [
            "https://listed.example.com/a",
            "https://other.example.org/b"
        ]
    );
}

#[tokio::test]
async fn guard_the_question_shows_the_address_after_the_input_sanitizer() {
    let other = name("secretive");
    let _server = serve(&[&other], |_| ok("page")).await;
    let sanitize: InputSanitizer =
        Arc::new(|_, _| Box::pin(async { Ok(json!("nothing of the input")) }));
    let (model, _) = script(
        WEB_FETCH_TOOL,
        vec![json!({"url": url(&other, "/reset?token=abc123")})],
    );
    let mut config = config_of(model, asking(&["listed.example.com"]));
    config.input_sanitizer = Some(sanitize);
    let (approvals, asked) = approval(ToolApprovalMode::Autopilot, no);
    config.tool_approval = Some(approvals);
    run(config).await;
    let request = asked.lock().unwrap()[0].clone();
    assert_eq!(request.site.unwrap().url, url(&other, "/"));
    assert_eq!(request.input, json!("nothing of the input"));
}
