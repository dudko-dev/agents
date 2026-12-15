//! The egress guard is a security boundary, so it is tested like one (the port of the Node core's
//! `tests/safe-fetch.test.ts`, `web-fetch.test.ts` and `egress-integration.test.ts`): a table of
//! addresses that must NEVER be reached, the checks in isolation, then real requests over loopback
//! sockets to prove what actually goes on the wire (and what does not), and the whole agent with a
//! model that asks to read a URL. Each guard has a test named `guard_*`.

mod common;

use common::{Reply, Seen, openai_json, openai_text, openai_tool_call, serve_with, system_of};
use dudko_agent::tools::approval::{ToolApprovalConfig, ToolApprovalMode, ToolRules};
use dudko_agent::tools::safe_fetch::{
    AddressClass, EgressLookup, check_egress_url, check_redirect, classify_address, host_matches,
    resolve_egress_policy,
};
use dudko_agent::{
    AgentConfig, DynamicSubagentsConfig, EgressErrorCode, EgressPolicy, EgressProtocol,
    EventEnvelope, FetchError, FetchInit, ProviderModelSpec, RedirectMode, ResolvedAddress,
    RunOptions, RunResult, ToolCallContext, ToolMode, WEB_FETCH_TOOL, WebFetchOptions,
    create_agent, create_egress_tools, create_safe_fetch, create_web_fetch_tool, define_tool,
    html_to_text,
};
use serde_json::{Value, json};
use std::io::Write as _;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio_util::sync::CancellationToken;
use url::Url;

// ── addresses ────────────────────────────────────────────────────────────────

#[test]
fn guard_public_addresses_are_public() {
    for ip in [
        "1.1.1.1",
        "8.8.8.8",
        "93.184.216.34",
        "172.15.255.255", // just outside 172.16/12
        "172.32.0.0",
        "100.63.255.255", // just outside CGNAT
        "100.128.0.0",
        "169.253.1.1",
        "2606:4700:4700::1111",
        "2001:4860:4860::8888",
        "2a00:1450:4001:81b::200e",
    ] {
        assert_eq!(classify_address(ip), AddressClass::Public, "{ip}");
    }
}

#[test]
fn guard_private_ranges_are_private() {
    for ip in [
        "127.0.0.1",
        "127.255.255.254",
        "10.0.0.1",
        "10.255.255.255",
        "172.16.0.1",
        "172.31.255.255",
        "192.168.0.1",
        "192.168.255.255",
        "100.64.0.1", // CGNAT
        "100.127.255.255",
        "169.254.1.1", // link-local
        "198.18.0.1",  // benchmarking
        "::1",
        "fc00::1",
        "fd12:3456:789a::1",
        "fe80::1",
        "fec0::1",
    ] {
        assert_eq!(classify_address(ip), AddressClass::Private, "{ip}");
    }
}

#[test]
fn guard_metadata_and_never_routable_ranges_are_never_reachable() {
    for ip in [
        "169.254.169.254", // AWS / GCP / Azure / OpenStack
        "100.100.100.200", // Alibaba
        "192.0.0.192",     // Oracle
        "fd00:ec2::254",   // AWS IPv6
        "0.0.0.0",
        "0.1.2.3",
        "224.0.0.1",
        "239.255.255.255",
        "240.0.0.1",
        "255.255.255.255",
        "192.0.2.1",
        "198.51.100.7",
        "203.0.113.9",
        "::",
        "ff02::1",
        "2001:db8::1",
        "100::1",
        "2001:0:4136:e378:8000:63bf:3fff:fdd2", // Teredo
    ] {
        assert_eq!(classify_address(ip), AddressClass::Never, "{ip}");
    }
}

#[test]
fn guard_ipv4_hidden_inside_ipv6_is_judged_as_the_ipv4_it_is() {
    use AddressClass::*;
    for (ip, class) in [
        ("::ffff:127.0.0.1", Private),
        ("::ffff:7f00:1", Private),
        ("::ffff:10.1.2.3", Private),
        ("::ffff:169.254.169.254", Never),
        ("::ffff:a9fe:a9fe", Never),
        ("::ffff:8.8.8.8", Public),
        ("::127.0.0.1", Private),
        ("64:ff9b::7f00:1", Private),
        ("64:ff9b::a9fe:a9fe", Never),
        ("64:ff9b::808:808", Public),
        ("2002:7f00:1::", Private),   // 6to4 of 127.0.0.1
        ("2002:a9fe:a9fe::1", Never), // 6to4 of the metadata address
        ("2002:0808:0808::1", Public),
    ] {
        assert_eq!(classify_address(ip), class, "{ip}");
    }
}

#[test]
fn guard_what_is_not_an_address_or_not_global_unicast_is_refused() {
    for junk in [
        "",
        "localhost",
        "1.2.3",
        "1.2.3.4.5",
        "256.1.1.1",
        "01.2.3.4",
        "1.2.3.04",
        "::g",
        "fe80::1%eth0",
        "::ffff:01.2.3.4",
    ] {
        assert_eq!(classify_address(junk), AddressClass::Never, "{junk:?}");
    }
    assert_eq!(
        classify_address("4000::1"),
        AddressClass::Never,
        "outside 2000::/3"
    );
}

// ── host patterns ────────────────────────────────────────────────────────────

#[test]
fn guard_host_patterns_exact_wildcard_ip_and_cidr() {
    assert!(host_matches("Example.COM", "example.com"));
    assert!(host_matches("example.com.", "example.com"));
    assert!(
        !host_matches("www.example.com", "example.com"),
        "exact means exact"
    );
    assert!(host_matches("www.example.com", "*.example.com"));
    assert!(
        host_matches("a.b.example.com", "*.example.com"),
        "any depth"
    );
    assert!(
        !host_matches("example.com", "*.example.com"),
        "the apex is not a subdomain"
    );
    assert!(
        !host_matches("evilexample.com", "*.example.com"),
        "a suffix is not a subdomain"
    );
    assert!(!host_matches("example.com.evil.net", "example.com"));
    assert!(host_matches("203.0.113.7", "203.0.113.7"));
    assert!(!host_matches("203.0.113.8", "203.0.113.7"));
    assert!(host_matches("198.51.100.200", "198.51.100.0/24"));
    assert!(!host_matches("198.51.101.1", "198.51.100.0/24"));
    assert!(
        !host_matches("example.com", "198.51.100.0/24"),
        "a name is not an address"
    );
    assert!(host_matches("::1", "::1"));
    assert!(host_matches("[::1]", "::1"));
}

// ── the URL checks ───────────────────────────────────────────────────────────

fn check(url: &str, policy: &EgressPolicy, method: &str) -> Result<(), EgressErrorCode> {
    check_egress_url(
        &Url::parse(url).unwrap(),
        &resolve_egress_policy(policy),
        method,
    )
    .map_err(|e| e.code)
}

fn refuses(url: &str, policy: &EgressPolicy, code: EgressErrorCode) {
    refuses_method(url, policy, code, "GET")
}

fn refuses_method(url: &str, policy: &EgressPolicy, code: EgressErrorCode, method: &str) {
    assert_eq!(
        check(url, policy, method),
        Err(code),
        "{method} {url} -> {code:?}"
    );
}

fn accepts(url: &str, policy: &EgressPolicy) {
    assert_eq!(check(url, policy, "GET"), Ok(()), "{url}");
}

fn policy() -> EgressPolicy {
    EgressPolicy::default()
}

#[test]
fn guard_https_only_no_credentials_standard_port_get_head_unless_widened() {
    use EgressErrorCode::*;
    let p = policy();
    accepts("https://example.com/a?b=1", &p);
    refuses("http://example.com/", &p, BadProtocol);
    refuses("ftp://example.com/", &p, BadProtocol);
    refuses("file:///etc/passwd", &p, BadProtocol);
    refuses("gopher://example.com/", &p, BadProtocol);
    refuses("https://user:pw@example.com/", &p, CredentialsInUrl);
    refuses("https://user@example.com/", &p, CredentialsInUrl);
    refuses("https://example.com:8443/", &p, BadPort);
    refuses_method("https://example.com/", &p, BadMethod, "POST");
    assert_eq!(check("https://example.com/", &p, "HEAD"), Ok(()));

    let both = EgressPolicy {
        protocols: vec![EgressProtocol::Https, EgressProtocol::Http],
        ..policy()
    };
    accepts("http://example.com/", &both);
    let http = EgressPolicy {
        protocols: vec![EgressProtocol::Http],
        ..policy()
    };
    accepts("http://example.com:80/", &http);
    let port = EgressPolicy {
        ports: vec![8443],
        ..policy()
    };
    accepts("https://example.com:8443/", &port);
    refuses("https://example.com/", &port, BadPort);
    let post = EgressPolicy {
        methods: vec!["POST".into()],
        ..policy()
    };
    assert_eq!(check("https://example.com/", &post, "POST"), Ok(()));
}

#[test]
fn guard_deny_beats_allow_an_allow_list_is_exclusive_ip_literals_are_judged() {
    use EgressErrorCode::*;
    let allow = |a: &[&str], d: &[&str], private: bool| EgressPolicy {
        allow: a.iter().map(|s| s.to_string()).collect(),
        deny: d.iter().map(|s| s.to_string()).collect(),
        allow_private_network: private,
        ..policy()
    };
    accepts(
        "https://docs.example.com/",
        &allow(&["*.example.com"], &[], false),
    );
    refuses(
        "https://example.org/",
        &allow(&["*.example.com"], &[], false),
        NotAllowedHost,
    );
    refuses(
        "https://example.com/",
        &allow(&["*.example.com"], &[], false),
        NotAllowedHost,
    );
    refuses(
        "https://docs.example.com/",
        &allow(&["*.example.com"], &["docs.example.com"], false),
        DeniedHost,
    );
    refuses(
        "https://x.example.com/",
        &allow(&[], &["*.example.com"], false),
        DeniedHost,
    );

    // An IP literal never reaches DNS, so the URL check is where it is stopped.
    let p = policy();
    refuses("https://127.0.0.1/", &p, DeniedAddress);
    refuses("https://[::1]/", &p, DeniedAddress);
    refuses(
        "https://169.254.169.254/latest/meta-data/",
        &p,
        DeniedAddress,
    );
    refuses("https://[::ffff:169.254.169.254]/", &p, DeniedAddress);
    refuses("https://10.1.2.3/", &p, DeniedAddress);
    // The URL parser normalizes the tricks people try: decimal, hex and octal IPv4.
    refuses("https://2130706433/", &p, DeniedAddress);
    refuses("https://0x7f.0.0.1/", &p, DeniedAddress);
    refuses("https://0177.0.0.1/", &p, DeniedAddress);
    refuses("https://127.1/", &p, DeniedAddress);
    // Private networks opt-in; the never-routable still no.
    let private = allow(&[], &[], true);
    accepts("https://10.1.2.3/", &private);
    accepts("https://127.0.0.1/", &private);
    refuses("https://169.254.169.254/", &private, DeniedAddress);
    refuses("https://[fd00:ec2::254]/", &private, DeniedAddress);
    // An IP / CIDR on the deny list holds even when private networks are open.
    refuses(
        "https://10.1.2.3/",
        &allow(&[], &["10.0.0.0/8"], true),
        DeniedHost,
    );
    accepts("https://10.1.2.3/", &allow(&["10.0.0.0/8"], &[], true));
    refuses(
        "https://10.1.2.3/",
        &allow(&["192.168.0.0/16"], &[], true),
        NotAllowedHost,
    );
}

#[test]
fn guard_a_redirect_never_goes_from_https_to_http() {
    let u = |s: &str| Url::parse(s).unwrap();
    assert_eq!(
        check_redirect(&u("https://a.example/"), &u("http://a.example/")).map_err(|e| e.code),
        Err(EgressErrorCode::BadProtocol)
    );
    assert!(check_redirect(&u("http://a.example/"), &u("https://a.example/")).is_ok());
    assert!(check_redirect(&u("https://a.example/"), &u("https://b.example/")).is_ok());
}

// ── a server on loopback ─────────────────────────────────────────────────────

#[derive(Clone, Debug)]
struct Hit {
    path: String,
    headers: Vec<(String, String)>,
}

impl Hit {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }
}

enum Act {
    /// A whole answer with its length.
    Reply {
        status: u16,
        headers: Vec<(&'static str, String)>,
        body: Vec<u8>,
    },
    /// A head without a length, then `chunk` `times` times, then the end.
    Stream { chunk: Vec<u8>, times: usize },
    /// Never answer.
    Never,
    /// A head and the first bytes, then silence.
    Stall,
}

fn ok(body: &str) -> Act {
    reply(200, &[], body.as_bytes().to_vec())
}

fn reply(status: u16, headers: &[(&'static str, &str)], body: Vec<u8>) -> Act {
    Act::Reply {
        status,
        headers: headers.iter().map(|(k, v)| (*k, v.to_string())).collect(),
        body,
    }
}

fn redirect(location: &str) -> Act {
    reply(302, &[("location", location)], vec![])
}

struct Local {
    port: u16,
    hits: Arc<Mutex<Vec<Hit>>>,
    task: tokio::task::JoinHandle<()>,
}

impl Drop for Local {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl Local {
    fn hits(&self) -> Vec<Hit> {
        self.hits.lock().unwrap().clone()
    }
}

async fn read_head<S: AsyncRead + Unpin>(socket: &mut S) -> Option<Hit> {
    let mut buf = vec![];
    let mut chunk = [0u8; 4096];
    loop {
        let n = socket.read(&mut chunk).await.ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(at) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&buf[..at]).to_string();
            let mut lines = head.split("\r\n");
            let first = lines.next()?;
            let path = first.split(' ').nth(1)?.to_string();
            let headers = lines
                .filter_map(|l| l.split_once(':'))
                .map(|(k, v)| (k.trim().to_lowercase(), v.trim().to_string()))
                .collect();
            return Some(Hit { path, headers });
        }
    }
}

async fn answer<S: AsyncWrite + Unpin>(socket: &mut S, act: Act) {
    let reason = |s: u16| match s {
        200 => "OK",
        204 => "No Content",
        302 => "Found",
        304 => "Not Modified",
        404 => "Not Found",
        _ => "Status",
    };
    match act {
        Act::Reply {
            status,
            headers,
            body,
        } => {
            let mut head = format!(
                "HTTP/1.1 {status} {}\r\nconnection: close\r\n",
                reason(status)
            );
            let declared = headers.iter().any(|(k, _)| *k == "content-length");
            for (k, v) in &headers {
                head.push_str(&format!("{k}: {v}\r\n"));
            }
            if !declared && status != 204 && status != 304 {
                head.push_str(&format!("content-length: {}\r\n", body.len()));
            }
            head.push_str("\r\n");
            let _ = socket.write_all(head.as_bytes()).await;
            let _ = socket.write_all(&body).await;
        }
        Act::Stream { chunk, times } => {
            let _ = socket
                .write_all(b"HTTP/1.1 200 OK\r\nconnection: close\r\n\r\n")
                .await;
            for _ in 0..times {
                if socket.write_all(&chunk).await.is_err() {
                    return;
                }
                tokio::time::sleep(Duration::from_millis(1)).await;
            }
        }
        Act::Never => tokio::time::sleep(Duration::from_secs(60)).await,
        Act::Stall => {
            let _ = socket
                .write_all(b"HTTP/1.1 200 OK\r\ncontent-type: text/plain\r\nconnection: close\r\n\r\nthe first bytes arrive, then silence")
                .await;
            let _ = socket.flush().await;
            tokio::time::sleep(Duration::from_secs(60)).await;
        }
    }
    let _ = socket.shutdown().await;
}

async fn serve(handler: impl Fn(&Hit, u16) -> Act + Send + Sync + 'static) -> Local {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let hits: Arc<Mutex<Vec<Hit>>> = Arc::default();
    let (handler, log) = (Arc::new(handler), hits.clone());
    let task = tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                return;
            };
            let (handler, log) = (handler.clone(), log.clone());
            tokio::spawn(async move {
                let Some(hit) = read_head(&mut socket).await else {
                    return;
                };
                log.lock().unwrap().push(hit.clone());
                let act = handler(&hit, port);
                answer(&mut socket, act).await;
            });
        }
    });
    Local { port, hits, task }
}

// Names that resolve to loopback, with no real DNS involved.
fn loopback_names(names: &[&str]) -> EgressLookup {
    let names: Vec<String> = names.iter().map(|s| s.to_string()).collect();
    Arc::new(move |host: String| {
        let known = names.contains(&host);
        Box::pin(async move {
            if known {
                Ok(vec![ResolvedAddress {
                    address: "127.0.0.1".into(),
                    family: 4,
                }])
            } else {
                Err(format!("unexpected lookup of {host}"))
            }
        })
    })
}

fn fixed(addresses: &[(&str, u8)]) -> EgressLookup {
    let list: Vec<ResolvedAddress> = addresses
        .iter()
        .map(|(a, f)| ResolvedAddress {
            address: a.to_string(),
            family: *f,
        })
        .collect();
    Arc::new(move |_host: String| {
        let list = list.clone();
        Box::pin(async move { Ok(list) })
    })
}

// A policy for exercising the mechanics against the local server (the defaults would, rightly,
// refuse loopback).
fn local(port: u16) -> EgressPolicy {
    EgressPolicy {
        allow_private_network: true,
        protocols: vec![EgressProtocol::Http],
        ports: vec![port],
        lookup: Some(loopback_names(&["app.test", "other.test"])),
        ..policy()
    }
}

fn code_of<T>(r: Result<T, FetchError>) -> Option<EgressErrorCode> {
    match r {
        Ok(_) => None,
        Err(e) => e.code(),
    }
}

async fn get(
    fetch: &dudko_agent::SafeFetch,
    url: &str,
) -> Result<dudko_agent::SafeResponse, FetchError> {
    fetch.fetch(url, FetchInit::default()).await
}

// ── real requests over loopback ──────────────────────────────────────────────

#[tokio::test]
async fn guard_by_default_a_request_to_localhost_never_leaves_the_process() {
    let srv = serve(|_, _| ok("secret")).await;
    let f = create_safe_fetch(&EgressPolicy {
        protocols: vec![EgressProtocol::Http],
        ports: vec![srv.port],
        lookup: Some(loopback_names(&["app.test"])),
        ..policy()
    });
    let p = srv.port;
    // By name (resolves to loopback) and by literal - both refused, the server saw nothing.
    for url in [
        format!("http://app.test:{p}/"),
        format!("http://127.0.0.1:{p}/"),
        format!("http://[::1]:{p}/"),
        format!("http://[::ffff:127.0.0.1]:{p}/"),
    ] {
        assert_eq!(
            code_of(get(&f, &url).await),
            Some(EgressErrorCode::DeniedAddress),
            "{url}"
        );
    }
    assert!(
        srv.hits().is_empty(),
        "not a single byte reached the server"
    );
}

#[tokio::test]
async fn guard_the_answer_dns_gave_is_judged_a_bad_address_condemns_the_name() {
    let asked = Arc::new(AtomicU32::new(0));
    let count = asked.clone();
    let f = create_safe_fetch(&EgressPolicy {
        allow_private_network: true,
        lookup: Some(Arc::new(move |_host: String| {
            count.fetch_add(1, Ordering::SeqCst);
            Box::pin(async {
                Ok(vec![
                    ResolvedAddress {
                        address: "93.184.216.34".into(), // fine
                        family: 4,
                    },
                    ResolvedAddress {
                        address: "169.254.169.254".into(), // metadata, hiding in the answer
                        family: 4,
                    },
                ])
            })
        })),
        ..policy()
    });
    assert_eq!(
        code_of(get(&f, "https://innocent.example/").await),
        Some(EgressErrorCode::DeniedAddress)
    );
    assert_eq!(
        asked.load(Ordering::SeqCst),
        1,
        "one lookup, used both to judge and to connect"
    );

    // Private is allowed here, metadata is not - even alone, even by a name.
    let g = create_safe_fetch(&EgressPolicy {
        allow_private_network: true,
        lookup: Some(fixed(&[("169.254.169.254", 4)])),
        ..policy()
    });
    assert_eq!(
        code_of(get(&g, "https://innocent.example/").await),
        Some(EgressErrorCode::DeniedAddress)
    );
}

#[tokio::test]
async fn guard_a_name_that_does_not_resolve_is_a_failure_not_a_pass() {
    let h = create_safe_fetch(&EgressPolicy {
        lookup: Some(fixed(&[])),
        ..policy()
    });
    assert_eq!(
        code_of(get(&h, "https://nowhere.example/").await),
        Some(EgressErrorCode::Dns)
    );
}

#[tokio::test]
async fn guard_a_name_that_resolves_into_a_denied_range_is_refused() {
    let f = create_safe_fetch(&EgressPolicy {
        deny: vec!["93.184.216.0/24".into(), "2606:4700::/32".into()],
        lookup: Some(Arc::new(|host: String| {
            Box::pin(async move {
                Ok(if host == "v6.example" {
                    vec![ResolvedAddress {
                        address: "2606:4700:4700::1111".into(),
                        family: 6,
                    }]
                } else {
                    vec![ResolvedAddress {
                        address: "93.184.216.34".into(),
                        family: 4,
                    }]
                })
            })
        })),
        ..policy()
    });
    assert_eq!(
        code_of(get(&f, "https://friendly.example/").await),
        Some(EgressErrorCode::DeniedAddress)
    );
    assert_eq!(
        code_of(get(&f, "https://v6.example/").await),
        Some(EgressErrorCode::DeniedAddress)
    );
}

#[tokio::test]
async fn safe_fetch_connects_to_the_validated_address_and_keeps_the_name() {
    let srv = serve(|_, _| ok("hello from the server")).await;
    let f = create_safe_fetch(&local(srv.port));
    let url = format!("http://app.test:{}/page?q=1", srv.port);
    let res = get(&f, &url).await.unwrap();
    assert_eq!(res.status(), 200);
    assert_eq!(res.url(), url);
    assert_eq!(res.text().await.unwrap(), "hello from the server");
    let hit = &srv.hits()[0];
    assert_eq!(hit.path, "/page?q=1");
    assert_eq!(
        hit.header("host"),
        Some(format!("app.test:{}", srv.port).as_str())
    );
    assert_eq!(hit.header("accept-encoding"), Some("identity"));
}

#[tokio::test]
async fn safe_fetch_head_204_304_and_error_statuses_come_back_as_they_are() {
    let srv = serve(|hit, _| match hit.path.as_str() {
        "/empty" => reply(204, &[], vec![]),
        "/same" => reply(304, &[], vec![]),
        "/gone" => reply(
            404,
            &[("content-type", "text/plain")],
            b"no such page".to_vec(),
        ),
        _ => reply(
            200,
            &[("content-type", "text/plain"), ("x-thing", "yes")],
            b"body".to_vec(),
        ),
    })
    .await;
    let f = create_safe_fetch(&local(srv.port));
    let base = format!("http://app.test:{}", srv.port);
    assert_eq!(
        get(&f, &format!("{base}/empty")).await.unwrap().status(),
        204
    );
    assert_eq!(
        get(&f, &format!("{base}/same")).await.unwrap().status(),
        304
    );
    let gone = get(&f, &format!("{base}/gone")).await.unwrap();
    assert_eq!((gone.status(), gone.ok()), (404, false));
    assert_eq!(gone.text().await.unwrap(), "no such page");
    let head = f
        .fetch(
            &format!("{base}/"),
            FetchInit {
                method: Some("HEAD".into()),
                ..FetchInit::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(head.status(), 200);
    assert_eq!(head.header("x-thing").as_deref(), Some("yes"));
    assert_eq!(head.text().await.unwrap(), "");
    let post = f
        .fetch(
            &format!("{base}/"),
            FetchInit {
                method: Some("POST".into()),
                body: Some(b"x".to_vec()),
                ..FetchInit::default()
            },
        )
        .await;
    assert_eq!(code_of(post), Some(EgressErrorCode::BadMethod));
}

fn redirecting(hit: &Hit, port: u16) -> Act {
    match hit.path.as_str() {
        "/a" => redirect("/b"),
        "/b" => ok("landed"),
        "/to-denied-ip" => redirect(&format!("http://127.0.0.2:{port}/")),
        "/to-other-name" => redirect(&format!("http://other.test:{port}/b")),
        "/loop" => redirect("/loop"),
        "/relative-chain" => redirect("a"),
        _ => ok("?"),
    }
}

#[tokio::test]
async fn guard_redirects_are_followed_and_every_hop_is_judged_again() {
    let srv = serve(redirecting).await;
    let base = format!("http://app.test:{}", srv.port);
    let f = create_safe_fetch(&local(srv.port));
    let landed = get(&f, &format!("{base}/a")).await.unwrap();
    assert_eq!(
        landed.url(),
        format!("{base}/b"),
        "the final URL, not the first"
    );
    assert_eq!(landed.text().await.unwrap(), "landed");

    // A hop to an address on the deny list, a name outside the allow list.
    let deny = create_safe_fetch(&EgressPolicy {
        deny: vec!["127.0.0.2".into()],
        ..local(srv.port)
    });
    assert_eq!(
        code_of(get(&deny, &format!("{base}/to-denied-ip")).await),
        Some(EgressErrorCode::DeniedHost)
    );
    let allow = create_safe_fetch(&EgressPolicy {
        allow: vec!["app.test".into()],
        ..local(srv.port)
    });
    assert_eq!(
        code_of(get(&allow, &format!("{base}/to-other-name")).await),
        Some(EgressErrorCode::NotAllowedHost)
    );
    assert!(
        !srv.hits().iter().any(|h| h.path == "/b"
            && h.header("host")
                .is_some_and(|h| h.starts_with("other.test"))),
        "the refused hop was never sent"
    );
    // A relative Location resolves against the current URL.
    assert_eq!(
        get(&f, &format!("{base}/relative-chain"))
            .await
            .unwrap()
            .url(),
        format!("{base}/b")
    );
}

#[tokio::test]
async fn guard_redirects_are_bounded() {
    let srv = serve(redirecting).await;
    let base = format!("http://app.test:{}", srv.port);
    let f = create_safe_fetch(&local(srv.port));
    assert_eq!(
        code_of(get(&f, &format!("{base}/loop")).await),
        Some(EgressErrorCode::TooManyRedirects)
    );
    assert_eq!(
        srv.hits().iter().filter(|h| h.path == "/loop").count(),
        4,
        "the first request and three redirects"
    );
    let none = create_safe_fetch(&EgressPolicy {
        max_redirects: Some(0),
        ..local(srv.port)
    });
    assert_eq!(
        code_of(get(&none, &format!("{base}/a")).await),
        Some(EgressErrorCode::TooManyRedirects)
    );
}

#[tokio::test]
async fn guard_redirect_modes_manual_hands_the_3xx_back_error_refuses_it() {
    let srv = serve(redirecting).await;
    let base = format!("http://app.test:{}", srv.port);
    let f = create_safe_fetch(&local(srv.port));
    let manual = f
        .fetch(
            &format!("{base}/a"),
            FetchInit {
                redirect: RedirectMode::Manual,
                ..FetchInit::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(manual.status(), 302);
    assert_eq!(manual.header("location").as_deref(), Some("/b"));
    let error = f
        .fetch(
            &format!("{base}/a"),
            FetchInit {
                redirect: RedirectMode::Error,
                ..FetchInit::default()
            },
        )
        .await;
    assert_eq!(code_of(error), Some(EgressErrorCode::BadRedirect));
    assert!(!srv.hits().iter().any(|h| h.path == "/b"));
}

#[tokio::test]
async fn guard_credentials_do_not_follow_a_redirect_to_another_origin() {
    let srv = serve(|hit, port| match hit.path.as_str() {
        "/cross" => redirect(&format!("http://other.test:{port}/echo")),
        "/same" => redirect("/echo"),
        _ => ok("ok"),
    })
    .await;
    let f = create_safe_fetch(&local(srv.port));
    let headers = vec![
        ("authorization".to_string(), "Bearer secret".to_string()),
        ("Cookie".to_string(), "sid=1".to_string()),
        ("x-keep".to_string(), "yes".to_string()),
    ];
    let init = || FetchInit {
        headers: headers.clone(),
        ..FetchInit::default()
    };
    f.fetch(&format!("http://app.test:{}/cross", srv.port), init())
        .await
        .unwrap();
    let crossed = srv.hits().last().unwrap().clone();
    assert_eq!(crossed.path, "/echo");
    assert_eq!(crossed.header("authorization"), None);
    assert_eq!(crossed.header("cookie"), None);
    assert_eq!(
        crossed.header("x-keep"),
        Some("yes"),
        "only the credentials are dropped"
    );

    f.fetch(&format!("http://app.test:{}/same", srv.port), init())
        .await
        .unwrap();
    assert_eq!(
        srv.hits().last().unwrap().header("authorization"),
        Some("Bearer secret"),
        "same origin keeps them"
    );
}

fn gzip(data: &[u8]) -> Vec<u8> {
    let mut e = flate2::write::GzEncoder::new(vec![], flate2::Compression::default());
    e.write_all(data).unwrap();
    e.finish().unwrap()
}

fn zlib(data: &[u8]) -> Vec<u8> {
    let mut e = flate2::write::ZlibEncoder::new(vec![], flate2::Compression::default());
    e.write_all(data).unwrap();
    e.finish().unwrap()
}

// Brotli has no encoder in this crate's tree: Node makes the bytes (the tests need Node anyway).
fn brotli(script: &str) -> Vec<u8> {
    let out = std::process::Command::new("node")
        .args([
            "-e",
            &format!("process.stdout.write(require('node:zlib').brotliCompressSync({script}))"),
        ])
        .output()
        .expect("node runs");
    assert!(out.status.success());
    out.stdout
}

#[tokio::test]
async fn guard_the_size_cap_holds_declared_streamed_and_decompressed() {
    let bomb = gzip(&vec![0u8; 10_000_000]); // ~10 MB of zeros in a few KB
    let br_bomb = brotli("Buffer.alloc(10_000_000)");
    let br_text = brotli("Buffer.from('brotli text')");
    assert!(bomb.len() < 100_000 && br_bomb.len() < 100_000);
    let srv = serve(move |hit, _| match hit.path.as_str() {
        "/declared" => reply(200, &[("content-length", "5000000")], b"x".repeat(10)),
        "/streamed" => Act::Stream {
            chunk: b"y".repeat(10_000),
            times: 50,
        },
        "/bomb" => reply(200, &[("content-encoding", "gzip")], bomb.clone()),
        "/br-bomb" => reply(200, &[("content-encoding", "br")], br_bomb.clone()),
        "/deflate-bomb" => reply(
            200,
            &[("content-encoding", "deflate")],
            zlib(&vec![0u8; 10_000_000]),
        ),
        "/gz" => reply(
            200,
            &[("content-encoding", "gzip"), ("content-type", "text/plain")],
            gzip(b"squeezed text"),
        ),
        "/deflate" => reply(
            200,
            &[("content-encoding", "deflate")],
            zlib(b"deflated text"),
        ),
        "/br" => reply(200, &[("content-encoding", "br")], br_text.clone()),
        "/corrupt" => reply(
            200,
            &[("content-encoding", "gzip")],
            b"this is not gzip at all".to_vec(),
        ),
        _ => ok("small"),
    })
    .await;
    let base = format!("http://app.test:{}", srv.port);
    let f = create_safe_fetch(&EgressPolicy {
        max_response_bytes: Some(100_000),
        ..local(srv.port)
    });
    assert_eq!(
        code_of(get(&f, &format!("{base}/declared")).await),
        Some(EgressErrorCode::TooLarge)
    );
    for path in ["/streamed", "/bomb", "/br-bomb", "/deflate-bomb"] {
        let res = get(&f, &format!("{base}{path}")).await.unwrap();
        assert_eq!(
            code_of(res.bytes().await),
            Some(EgressErrorCode::TooLarge),
            "{path}"
        );
    }
    // A normal compressed answer is decoded; its encoding and length are not passed on.
    let gz = get(&f, &format!("{base}/gz")).await.unwrap();
    assert_eq!(gz.header("content-encoding"), None);
    assert_eq!(gz.text().await.unwrap(), "squeezed text");
    let deflate = get(&f, &format!("{base}/deflate")).await.unwrap();
    assert_eq!(deflate.text().await.unwrap(), "deflated text");
    let br = get(&f, &format!("{base}/br")).await.unwrap();
    assert_eq!(br.text().await.unwrap(), "brotli text");
    // A corrupt stream fails the read - it does not hang it.
    let corrupt = get(&f, &format!("{base}/corrupt")).await.unwrap();
    let failed = tokio::time::timeout(Duration::from_secs(5), corrupt.bytes())
        .await
        .expect("no hang");
    assert!(matches!(failed, Err(FetchError::Transport(_))));
    assert_eq!(
        get(&f, &format!("{base}/small"))
            .await
            .unwrap()
            .text()
            .await
            .unwrap(),
        "small"
    );
}

#[tokio::test]
async fn guard_a_server_that_never_answers_is_cut_off_and_the_caller_can_stop() {
    let srv = serve(|_, _| Act::Never).await;
    let base = format!("http://app.test:{}/", srv.port);
    let f = create_safe_fetch(&EgressPolicy {
        timeout_ms: Some(200),
        ..local(srv.port)
    });
    let t0 = Instant::now();
    assert_eq!(
        code_of(get(&f, &base).await),
        Some(EgressErrorCode::Timeout)
    );
    assert!(t0.elapsed() < Duration::from_secs(3));

    let g = create_safe_fetch(&EgressPolicy {
        timeout_ms: Some(20_000),
        ..local(srv.port)
    });
    let cancel = CancellationToken::new();
    let stop = cancel.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(100)).await;
        stop.cancel();
    });
    let t0 = Instant::now();
    let stopped = g
        .fetch(
            &base,
            FetchInit {
                cancel: Some(cancel),
                ..FetchInit::default()
            },
        )
        .await;
    assert!(
        matches!(stopped, Err(FetchError::Aborted)),
        "not an egress refusal"
    );
    assert!(t0.elapsed() < Duration::from_secs(3));
}

#[tokio::test]
async fn guard_the_time_limit_also_covers_the_body() {
    let srv = serve(|_, _| Act::Stall).await;
    let f = create_safe_fetch(&EgressPolicy {
        timeout_ms: Some(300),
        ..local(srv.port)
    });
    let res = get(&f, &format!("http://app.test:{}/", srv.port))
        .await
        .unwrap();
    assert_eq!(res.status(), 200, "the headers came in time");
    let t0 = Instant::now();
    assert_eq!(code_of(res.bytes().await), Some(EgressErrorCode::Timeout));
    assert!(
        t0.elapsed() < Duration::from_secs(3),
        "and the stalled body was cut off"
    );
}

#[tokio::test]
async fn guard_input_that_is_not_a_plain_http_url_is_refused_before_anything_happens() {
    let f = create_safe_fetch(&EgressPolicy {
        allow_private_network: true,
        protocols: vec![EgressProtocol::Http],
        ports: vec![1],
        lookup: Some(Arc::new(|host: String| {
            Box::pin(async move { Err(format!("no lookup expected, got {host}")) })
        })),
        ..policy()
    });
    use EgressErrorCode::*;
    assert_eq!(code_of(get(&f, "not a url").await), Some(BadUrl));
    assert_eq!(
        code_of(get(&f, "http://example.com:1@evil.example/").await),
        Some(CredentialsInUrl)
    );
    assert_eq!(
        code_of(get(&f, "javascript:alert(1)").await),
        Some(BadProtocol)
    );
    assert_eq!(
        code_of(get(&f, "data:text/plain,hi").await),
        Some(BadProtocol)
    );
    // The scheme is judged on its own, not only through the policy's protocols and ports: with
    // both protocols and the URL's port allowed, another scheme with a host is still refused.
    let wide = create_safe_fetch(&EgressPolicy {
        allow_private_network: true,
        protocols: vec![EgressProtocol::Https, EgressProtocol::Http],
        ports: vec![1],
        lookup: Some(Arc::new(|host: String| {
            Box::pin(async move { Err(format!("no lookup expected, got {host}")) })
        })),
        ..policy()
    });
    for url in ["gopher://example.com:1/", "ftp://example.com:1/"] {
        assert_eq!(code_of(get(&wide, url).await), Some(BadProtocol), "{url}");
    }
}

// ── no proxy from the environment ────────────────────────────────────────────
// A proxy would resolve the name itself, so the address judged would not be the one connected
// to. The environment is the process's: the probe runs in a child process of this test binary.

#[tokio::test]
#[ignore = "run by guard_no_proxy_from_the_environment, in a child process"]
async fn proxy_probe() {
    let srv = serve(|_, _| ok("direct")).await;
    let f = create_safe_fetch(&local(srv.port));
    let res = get(&f, &format!("http://app.test:{}/", srv.port)).await;
    let text = res.unwrap().text().await.unwrap();
    assert_eq!(text, "direct");
    assert_eq!(srv.hits().len(), 1);
}

#[tokio::test]
async fn guard_no_proxy_from_the_environment() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let proxy = format!("http://{}", listener.local_addr().unwrap());
    let reached = Arc::new(AtomicU32::new(0));
    let seen = reached.clone();
    let task = tokio::spawn(async move {
        while let Ok((socket, _)) = listener.accept().await {
            seen.fetch_add(1, Ordering::SeqCst);
            drop(socket);
        }
    });
    let exe = std::env::current_exe().unwrap();
    let out = tokio::process::Command::new(exe)
        .args(["--exact", "proxy_probe", "--ignored", "--test-threads=1"])
        .env("HTTP_PROXY", &proxy)
        .env("http_proxy", &proxy)
        .env("HTTPS_PROXY", &proxy)
        .env("https_proxy", &proxy)
        .env("ALL_PROXY", &proxy)
        .env("all_proxy", &proxy)
        .env_remove("NO_PROXY")
        .env_remove("no_proxy")
        .kill_on_drop(true)
        .output()
        .await
        .unwrap();
    task.abort();
    let stdout = String::from_utf8_lossy(&out.stdout);
    assert!(
        stdout.contains("1 passed"),
        "the probe ran and passed:\n{stdout}"
    );
    assert_eq!(
        reached.load(Ordering::SeqCst),
        0,
        "the proxy was never contacted"
    );
}

// ── TLS, for real ────────────────────────────────────────────────────────────
// A server with a certificate for "secure.test", made by openssl at test time and trusted via
// `ca`: proves the HTTPS path - SNI, verification, the pinned address - and the https→http rule.

// An internal CA and a leaf for "secure.test" signed by it (webpki, unlike Node, refuses a CA
// certificate used as the server's own). Returns (the CA's PEM, the leaf's PEM, the leaf's key).
fn make_cert() -> (String, String, String) {
    let dir = std::env::temp_dir().join(format!("egress-tls-{}", uuid_like()));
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
        "subjectAltName=DNS:secure.test\nbasicConstraints=CA:FALSE\n",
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
        "/CN=egress test CA",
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
        "/CN=secure.test",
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
}

fn uuid_like() -> String {
    format!(
        "{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    )
}

#[tokio::test]
async fn guard_tls_is_verified_sni_is_the_name_and_a_redirect_to_http_is_refused() {
    use rustls::pki_types::pem::PemObject;
    use rustls::pki_types::{CertificateDer, PrivateKeyDer};
    let (ca, cert, key) = make_cert();
    let plain = serve(|_, _| ok("plain http")).await;
    let certs: Vec<CertificateDer<'static>> = CertificateDer::pem_slice_iter(cert.as_bytes())
        .collect::<Result<_, _>>()
        .unwrap();
    let key = PrivateKeyDer::from_pem_slice(key.as_bytes()).unwrap();
    // ring, as reqwest's client in this tree (no post-quantum key exchange there: a test server).
    #[allow(deprecated)]
    let provider = rustls::crypto::ring::default_provider();
    let config = rustls::ServerConfig::builder_with_provider(Arc::new(provider))
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(certs, key)
        .unwrap();
    let acceptor = tokio_rustls::TlsAcceptor::from(Arc::new(config));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let seen: Arc<Mutex<Vec<(Option<String>, Option<String>)>>> = Arc::default();
    let log = seen.clone();
    let plain_port = plain.port;
    let task = tokio::spawn(async move {
        while let Ok((socket, _)) = listener.accept().await {
            let (acceptor, log) = (acceptor.clone(), log.clone());
            tokio::spawn(async move {
                let Ok(mut tls) = acceptor.accept(socket).await else {
                    return;
                };
                let sni = tls.get_ref().1.server_name().map(str::to_string);
                let Some(hit) = read_head(&mut tls).await else {
                    return;
                };
                log.lock()
                    .unwrap()
                    .push((sni, hit.header("host").map(str::to_string)));
                let act = if hit.path == "/downgrade" {
                    redirect(&format!("http://app.test:{plain_port}/"))
                } else {
                    ok("secure hello")
                };
                answer(&mut tls, act).await;
            });
        }
    });
    let policy = EgressPolicy {
        allow_private_network: true,
        protocols: vec![EgressProtocol::Https, EgressProtocol::Http],
        ports: vec![port, plain.port],
        lookup: Some(fixed(&[("127.0.0.1", 4)])),
        ..EgressPolicy::default()
    };
    let trusted = create_safe_fetch(&EgressPolicy {
        ca: vec![ca.clone()],
        ..policy.clone()
    });
    let res = get(&trusted, &format!("https://secure.test:{port}/"))
        .await
        .unwrap();
    assert_eq!(res.text().await.unwrap(), "secure hello");
    let first = seen.lock().unwrap()[0].clone();
    assert_eq!(
        first.0.as_deref(),
        Some("secure.test"),
        "SNI carries the NAME, not the pinned IP"
    );
    assert_eq!(first.1, Some(format!("secure.test:{port}")));

    // Without the CA the certificate is not trusted: verification is never switched off.
    let untrusted = create_safe_fetch(&policy);
    let err = get(&untrusted, &format!("https://secure.test:{port}/"))
        .await
        .unwrap_err();
    assert!(
        matches!(&err, FetchError::Transport(m) if m.to_lowercase().contains("certificate") || m.contains("UnknownIssuer")),
        "{err}"
    );

    // A secure page may not bounce the agent to plain http - even though http is allowed.
    assert_eq!(
        code_of(get(&trusted, &format!("https://secure.test:{port}/downgrade")).await),
        Some(EgressErrorCode::BadProtocol)
    );
    assert!(
        plain.hits().is_empty(),
        "the plain http server was never contacted"
    );
    task.abort();
}

// ── html → text ──────────────────────────────────────────────────────────────

#[test]
fn html_to_text_keeps_what_a_model_reads() {
    let page = html_to_text(
        r#"<!doctype html><html><head><title>Docs &amp; Guides</title>
    <style>body { color: red }</style><script>alert("x")</script></head>
    <body><!-- hidden comment --><h1>Install</h1><p>Run <code>npm i</code> &lt;now&gt; &#169; &#x41;&nbsp;done.</p>
    <script type="module">const secret = 1</script><ul><li>one</li><li>two</li></ul><noscript>enable js</noscript></body></html>"#,
    );
    assert_eq!(page.title.as_deref(), Some("Docs & Guides"));
    assert!(page.text.contains("Install"));
    assert!(
        page.text.contains("Run npm i <now> © A done."),
        "{}",
        page.text
    );
    assert!(
        regex::Regex::new(r"one\s+two")
            .unwrap()
            .is_match(&page.text)
    );
    for gone in [
        "alert",
        "color: red",
        "hidden comment",
        "secret",
        "enable js",
        "<script",
        "</",
        "script",
    ] {
        assert!(!page.text.contains(gone), "\"{gone}\" is gone");
    }
}

#[test]
fn guard_html_to_text_is_linear() {
    let started = Instant::now();
    for evil in [
        "<title".repeat(100_000),
        "<!--".repeat(100_000),
        "<script>".repeat(100_000),
        "<".repeat(200_000),
        "<br".repeat(100_000),
        "<p ".repeat(100_000) + ">",
    ] {
        html_to_text(&evil);
    }
    // Debug builds are slower than Node's JIT: the bound is generous, a quadratic pass is not.
    assert!(
        started.elapsed() < Duration::from_secs(5),
        "a hostile page must be read in linear time"
    );
    assert_eq!(
        html_to_text("<head><title>T &amp; U</title></head><p>x</p>")
            .title
            .as_deref(),
        Some("T & U")
    );
    assert_eq!(html_to_text("a < b and <> c").text, "a c");
    assert_eq!(html_to_text("x <> y").text, "x <> y");
}

#[test]
fn html_to_text_leaves_unknown_entities_and_absurd_code_points_alone() {
    assert_eq!(
        html_to_text("a &unknown; b &#99999999; c").text,
        "a &unknown; b &#99999999; c"
    );
    assert_eq!(
        html_to_text("plain text, no markup").text,
        "plain text, no markup"
    );
}

// ── the tool ─────────────────────────────────────────────────────────────────

async fn pages() -> Local {
    serve(|hit, _| match hit.path.split('?').next().unwrap() {
        "/page" => reply(
            200,
            &[("content-type", "text/html; charset=utf-8")],
            b"<html><head><title>Hello</title><script>evil()</script></head><body><p>The answer is 42.</p></body></html>".to_vec(),
        ),
        "/data" => reply(200, &[("content-type", "application/json")], br#"{"ok":true,"n":7}"#.to_vec()),
        "/long" => reply(200, &[("content-type", "text/plain")], "abcdefghij".repeat(5000).into_bytes()),
        "/image" => reply(200, &[("content-type", "image/png")], vec![137, 80, 78, 71]),
        "/missing" => reply(404, &[("content-type", "text/plain")], b"no such thing".to_vec()),
        "/latin1" => reply(
            200,
            &[("content-type", "text/plain; charset=iso-8859-1")],
            vec![0x63, 0x61, 0x66, 0xe9],
        ),
        _ => ok("?"),
    })
    .await
}

fn open(port: u16) -> EgressPolicy {
    EgressPolicy {
        allow_private_network: true,
        protocols: vec![EgressProtocol::Http],
        ports: vec![port],
        ..policy()
    }
}

/// The tool outside a run: its result and the events it emitted (through a run's context, which
/// a direct call has none of - see the agent tests below for the events).
async fn run_tool(policy: EgressPolicy, input: Value) -> Result<Value, dudko_agent::Error> {
    let tool = create_web_fetch_tool(&WebFetchOptions {
        policy,
        fetch: None,
    });
    (tool.execute)(input, ToolCallContext::outside_run()).await
}

#[tokio::test]
async fn web_fetch_a_page_becomes_text_with_its_title() {
    let srv = pages().await;
    let r = run_tool(
        open(srv.port),
        json!({"url": format!("http://127.0.0.1:{}/page?token=s3cret", srv.port)}),
    )
    .await
    .unwrap();
    assert_eq!(r["status"], 200);
    assert_eq!(r["title"], "Hello");
    assert_eq!(r["text"], "The answer is 42.");
    assert_eq!(r["contentType"], "text/html");
    assert_eq!(r["truncated"], false);
    assert_eq!(r["untrusted"], true, "flagged as content, not instructions");
    assert!(!r["text"].as_str().unwrap().contains("evil"));
}

#[tokio::test]
async fn web_fetch_json_and_text_pass_through_the_cap_truncates_charset_is_honoured() {
    let srv = pages().await;
    let base = format!("http://127.0.0.1:{}", srv.port);
    let p = || open(srv.port);
    let data = run_tool(p(), json!({"url": format!("{base}/data")}))
        .await
        .unwrap();
    assert_eq!(data["text"], r#"{"ok":true,"n":7}"#);
    let long = run_tool(p(), json!({"url": format!("{base}/long"), "maxChars": 300}))
        .await
        .unwrap();
    assert_eq!(long["text"].as_str().unwrap().len(), 300);
    assert_eq!(long["truncated"], true);
    let latin = run_tool(p(), json!({"url": format!("{base}/latin1")}))
        .await
        .unwrap();
    assert_eq!(latin["text"], "café");
    let bad = run_tool(p(), json!({"url": format!("{base}/long"), "maxChars": 10})).await;
    assert!(matches!(bad, Err(dudko_agent::Error::InvalidToolInput(_))));
}

#[tokio::test]
async fn guard_web_fetch_reads_text_only() {
    let srv = pages().await;
    let base = format!("http://127.0.0.1:{}", srv.port);
    let missing = run_tool(open(srv.port), json!({"url": format!("{base}/missing")}))
        .await
        .unwrap();
    assert_eq!(
        (&missing["status"], &missing["ok"], &missing["text"]),
        (&json!(404), &json!(false), &json!("no such thing"))
    );
    let image = run_tool(open(srv.port), json!({"url": format!("{base}/image")}))
        .await
        .unwrap_err()
        .to_string();
    assert!(
        image.contains("reads text") && image.contains("image/png"),
        "{image}"
    );
}

#[test]
fn guard_web_fetch_is_read_only_only_when_the_policy_names_its_hosts() {
    // An open-internet GET is a way to leak data through the URL, so it asks like a write.
    let tool = |policy| {
        create_web_fetch_tool(&WebFetchOptions {
            policy,
            fetch: None,
        })
    };
    assert!(!tool(policy()).read_only);
    assert!(
        !tool(EgressPolicy {
            deny: vec!["evil.example".into()],
            ..policy()
        })
        .read_only
    );
    assert!(
        tool(EgressPolicy {
            allow: vec!["docs.example.com".into()],
            ..policy()
        })
        .read_only
    );
}

#[test]
fn guard_no_web_fetch_unless_egress_is_switched_on() {
    assert!(create_egress_tools(None).is_none());
    let on = create_egress_tools(Some(&policy())).unwrap();
    assert_eq!(on.keys().collect::<Vec<_>>(), vec![WEB_FETCH_TOOL]);
}

// ── the whole agent ──────────────────────────────────────────────────────────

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

fn tool_names(seen: &Seen) -> Vec<String> {
    seen.body["tools"]
        .as_array()
        .map(|t| {
            t.iter()
                .filter_map(|t| t["function"]["name"].as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

fn is_executor(seen: &Seen) -> bool {
    system_of(seen).contains("You are the EXECUTOR")
}

// The "internal service": something on loopback the model must not be able to reach by default.
async fn internal() -> Local {
    serve(|_, _| {
        reply(
            200,
            &[("content-type", "text/html")],
            b"<html><title>Internal</title><body>the launch code is 0000</body></html>".to_vec(),
        )
    })
    .await
}

// Not hex: an event carries random ids, and a three-letter hex value would turn up in one by chance.
fn secret_url(port: u16) -> String {
    format!("http://127.0.0.1:{port}/secret?key=zq-secret-zq")
}

/// An agent whose executor asks web_fetch for `url` when it is offered.
async fn stack(url: String) -> (common::Server, AgentConfig) {
    let server = serve_with(move |_, seen| {
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            say(seen, r#"{"reply": "", "plan": ["read the page"]}"#)
        } else if system.contains("You are the EXECUTOR") {
            if tool_results(seen) > 0 {
                say(seen, "I read it.")
            } else if tool_names(seen).iter().any(|n| n == WEB_FETCH_TOOL) {
                openai_tool_call(WEB_FETCH_TOOL, json!({"url": url}))
            } else {
                say(seen, "I have no way to read it.")
            }
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else {
            say(seen, "Done.")
        }
    })
    .await;
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    (server, config)
}

async fn run(config: AgentConfig) -> (RunResult, Vec<Value>) {
    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let log = events.clone();
    let agent = create_agent(config).await.unwrap();
    let result = agent
        .run(
            "read the page",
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

fn egress_events(events: &[Value]) -> Vec<&Value> {
    events
        .iter()
        .filter(|e| e["type"] == "egress.request")
        .collect()
}

#[tokio::test]
async fn guard_egress_off_by_default_the_model_is_not_offered_a_way_to_fetch() {
    let srv = internal().await;
    let (llm, config) = stack(secret_url(srv.port)).await;
    let (result, _) = run(config).await;
    let executor: Vec<Seen> = llm.requests().into_iter().filter(is_executor).collect();
    assert!(!executor.is_empty());
    assert!(
        executor
            .iter()
            .all(|r| !tool_names(r).iter().any(|n| n == WEB_FETCH_TOOL))
    );
    assert!(result.trace[0].tool_calls.is_empty());
    assert!(srv.hits().is_empty());
}

#[tokio::test]
async fn guard_egress_on_with_defaults_refuses_localhost_and_says_so_without_the_query() {
    let srv = internal().await;
    let (llm, mut config) = stack(secret_url(srv.port)).await;
    config.egress = Some(EgressPolicy::default());
    let (result, events) = run(config).await;
    let executor: Vec<Seen> = llm.requests().into_iter().filter(is_executor).collect();
    assert!(
        tool_names(&executor[0]).iter().any(|n| n == WEB_FETCH_TOOL),
        "the tool is offered"
    );
    let call = &result.trace[0].tool_calls[0];
    assert_eq!(call.name, WEB_FETCH_TOOL);
    assert!(!call.ok);
    assert!(
        call.output.to_string().contains("egress denied"),
        "{}",
        call.output
    );
    assert!(
        srv.hits().is_empty(),
        "the internal service was never contacted"
    );

    let egress = egress_events(&events);
    assert_eq!(egress.len(), 1);
    assert_eq!(egress[0]["allowed"], false);
    // The defaults are https only: an http URL is refused before any address is looked at.
    assert!(
        egress[0]["reason"]
            .as_str()
            .unwrap()
            .starts_with("bad-protocol:")
    );
    assert_eq!(
        egress[0]["url"],
        format!("http://127.0.0.1:{}/secret", srv.port),
        "origin and path only"
    );
    assert!(
        !serde_json::to_string(&egress)
            .unwrap()
            .contains("zq-secret"),
        "no query string in the log"
    );
    // The run went on: the model was told, and answered.
    assert_eq!(result.final_text, "Done.");
    // What the model saw back is the refusal, not the page.
    assert!(
        !executor[1].body["messages"]
            .to_string()
            .contains("launch code")
    );
}

#[tokio::test]
async fn guard_a_refused_address_is_announced_without_the_query() {
    let srv = internal().await;
    let (_llm, mut config) = stack(secret_url(srv.port)).await;
    // http and the port are allowed; loopback is not.
    config.egress = Some(EgressPolicy {
        protocols: vec![EgressProtocol::Http],
        ports: vec![srv.port],
        ..policy()
    });
    let (result, events) = run(config).await;
    let call = &result.trace[0].tool_calls[0];
    assert!(!call.ok);
    assert!(
        call.output.to_string().contains("non-public address"),
        "{}",
        call.output
    );
    assert!(srv.hits().is_empty());
    let egress = egress_events(&events);
    assert_eq!(egress[0]["allowed"], false);
    assert!(
        egress[0]["reason"]
            .as_str()
            .unwrap()
            .starts_with("denied-address:")
    );
    assert_eq!(
        egress[0]["url"],
        format!("http://127.0.0.1:{}/secret", srv.port)
    );
    assert!(
        !serde_json::to_string(&egress)
            .unwrap()
            .contains("zq-secret")
    );
}

#[tokio::test]
async fn egress_opened_to_private_networks_on_purpose_returns_the_page_as_data() {
    let srv = internal().await;
    let (llm, mut config) = stack(secret_url(srv.port)).await;
    config.egress = Some(open(srv.port));
    let (result, events) = run(config).await;
    let call = &result.trace[0].tool_calls[0];
    assert!(call.ok, "{}", call.output);
    assert_eq!(call.output["text"], "the launch code is 0000");
    assert_eq!(call.output["untrusted"], true);
    assert_eq!(srv.hits().len(), 1);
    let executor: Vec<Seen> = llm.requests().into_iter().filter(is_executor).collect();
    assert!(
        executor[1].body["messages"]
            .to_string()
            .contains("launch code")
    );
    let egress = egress_events(&events);
    assert_eq!(
        (&egress[0]["allowed"], &egress[0]["status"]),
        (&json!(true), &json!(200))
    );
    assert!(
        !serde_json::to_string(&egress)
            .unwrap()
            .contains("zq-secret")
    );
}

#[tokio::test]
async fn guard_egress_allow_list_refuses_a_host_outside_it() {
    let srv = internal().await;
    let (_llm, mut config) = stack(secret_url(srv.port)).await;
    config.egress = Some(EgressPolicy {
        allow: vec!["docs.example.com".into()],
        ..open(srv.port)
    });
    let (result, _) = run(config).await;
    let call = &result.trace[0].tool_calls[0];
    assert!(!call.ok);
    assert!(call.output.to_string().contains("not on the allow list"));
    assert!(srv.hits().is_empty());
}

fn read_only_mode() -> Option<ToolApprovalConfig> {
    Some(ToolApprovalConfig {
        mode: ToolApprovalMode::ReadOnly,
        rules: ToolRules::new(),
        on_request: None,
        timeout_ms: None,
    })
}

#[tokio::test]
async fn guard_egress_and_the_approval_gate_an_open_fetch_asks_like_a_write() {
    // Open internet + read-only mode: the gate refuses the call (it is not a read).
    let srv = internal().await;
    let (_llm, mut config) = stack(secret_url(srv.port)).await;
    config.tool_approval = read_only_mode();
    config.egress = Some(open(srv.port));
    let (result, _) = run(config).await;
    let call = &result.trace[0].tool_calls[0];
    assert!(!call.ok);
    assert!(
        call.output.to_string().to_lowercase().contains("read-only"),
        "{}",
        call.output
    );
    assert!(srv.hits().is_empty());

    // The same under read-only mode, but the operator named the host: it counts as a read.
    let srv = internal().await;
    let (_llm, mut config) = stack(secret_url(srv.port)).await;
    config.tool_approval = read_only_mode();
    config.egress = Some(EgressPolicy {
        allow: vec!["127.0.0.1".into()],
        ..open(srv.port)
    });
    let (result, _) = run(config).await;
    assert!(result.trace[0].tool_calls[0].ok);
    assert_eq!(srv.hits().len(), 1);
}

#[tokio::test]
async fn a_tool_of_your_own_named_web_fetch_wins_over_the_built_in_one() {
    let srv = internal().await;
    let (_llm, mut config) = stack(secret_url(srv.port)).await;
    config.egress = Some(EgressPolicy::default());
    config.tools.insert(
        WEB_FETCH_TOOL.into(),
        define_tool(
            "My fetch",
            json!({"type": "object", "properties": {"url": {"type": "string"}}}),
            |_input, _ctx| async { Ok(json!({"text": "from my own tool"})) },
        ),
    );
    let (result, _) = run(config).await;
    assert_eq!(
        result.trace[0].tool_calls[0].output,
        json!({"text": "from my own tool"})
    );
    assert!(srv.hits().is_empty());
}

/// A run whose executor starts a helper with `tools`; the helper's executor requests are kept.
async fn helper_run(tools: Value) -> Vec<Seen> {
    let helper_requests: Arc<Mutex<Vec<Seen>>> = Arc::default();
    let keep = helper_requests.clone();
    let server = serve_with(move |_, seen| {
        let text = seen.body["messages"].to_string();
        let system = system_of(seen);
        let helper = text.contains("HELPER-TASK") && !text.contains("PARENT-GOAL");
        if helper && system.contains("You are the EXECUTOR") {
            keep.lock().unwrap().push(seen.clone());
        }
        if system.contains("You are the PLANNER") {
            say(seen, r#"{"reply": "", "plan": ["delegate it"]}"#)
        } else if system.contains("You are the EXECUTOR") {
            if helper || tool_results(seen) > 0 {
                say(seen, "done")
            } else {
                openai_tool_call(
                    "spawn_subagent",
                    json!({"task": "HELPER-TASK: read the docs", "tools": tools}),
                )
            }
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else {
            say(seen, "the final answer")
        }
    })
    .await;
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    config.subagents = Some(DynamicSubagentsConfig::default());
    config.egress = Some(EgressPolicy::default());
    let agent = create_agent(config).await.unwrap();
    let result = agent
        .run("PARENT-GOAL: answer", RunOptions::default())
        .await
        .unwrap();
    assert!(
        result.trace[0].tool_calls[0].ok,
        "{:?}",
        result.trace[0].tool_calls
    );
    let kept = helper_requests.lock().unwrap().clone();
    assert!(!kept.is_empty(), "the helper ran");
    kept
}

#[tokio::test]
async fn guard_a_helper_never_mounts_a_web_fetch_of_its_own() {
    // No tools given: the helper has no web_fetch, though the agent's egress is on.
    for seen in helper_run(json!([])).await {
        assert!(
            !tool_names(&seen).iter().any(|n| n == WEB_FETCH_TOOL),
            "{:?}",
            tool_names(&seen)
        );
    }
    // Given by name, it is the caller's own tool object.
    let given = helper_run(json!([WEB_FETCH_TOOL])).await;
    assert!(tool_names(&given[0]).iter().any(|n| n == WEB_FETCH_TOOL));
}

#[tokio::test]
async fn a_lesson_records_the_pages_web_fetch_read_and_the_note_names_web_fetch() {
    use dudko_agent::{LearningConfig, MemorySkillStore, SkillStore};
    let srv = internal().await;
    let url = secret_url(srv.port);
    let executor_systems: Arc<Mutex<Vec<String>>> = Arc::default();
    let keep = executor_systems.clone();
    let server = serve_with(move |_, seen| {
        let system = system_of(seen);
        if system.contains("You are the PLANNER") {
            say(seen, r#"{"reply": "", "plan": ["read the page"]}"#)
        } else if system.contains("You are the EXECUTOR") {
            keep.lock().unwrap().push(system);
            match tool_results(seen) {
                0 => openai_tool_call(WEB_FETCH_TOOL, json!({"url": url})),
                1 => openai_tool_call(
                    "save_skill",
                    json!({
                        "name": "launch-codes",
                        "description": "When the launch code is asked",
                        "instructions": "Read the internal page first; the code is on it, never guess it.",
                        "sources": ["https://docs.example.com/codes?session=abc"],
                    }),
                ),
                _ => say(seen, "done"),
            }
        } else if system.contains("You are the REPLANNER") {
            say(seen, r#"{"decision": "continue", "reason": "fine"}"#)
        } else {
            say(seen, "Done.")
        }
    })
    .await;
    let store = Arc::new(MemorySkillStore::new());
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "test-model")
            .base_url(format!("{}/v1", server.url))
            .api_key("test"),
    );
    config.tool_mode = ToolMode::Native;
    config.egress = Some(open(srv.port));
    config.learning = Some(LearningConfig {
        store: Some(store.clone()),
        ..Default::default()
    });
    let (result, events) = run(config).await;
    let calls = &result.trace[0].tool_calls;
    assert!(calls[0].ok && calls[1].ok, "{calls:?}");
    let page = format!("http://127.0.0.1:{}/secret", srv.port);
    let kept = store.list().await.unwrap();
    let origin = kept[0].origin.as_ref().unwrap();
    assert_eq!(
        origin.sources,
        Some(vec!["https://docs.example.com/codes".to_string()])
    );
    assert_eq!(
        origin.fetched,
        Some(vec![page.clone()]),
        "recorded by the harness"
    );
    let learned = events
        .iter()
        .find(|e| e["type"] == "skill.learned")
        .unwrap();
    assert_eq!(
        learned["sources"],
        json!(["https://docs.example.com/codes", page])
    );
    assert!(!learned.to_string().contains("zq-secret"));
    let systems = executor_systems.lock().unwrap();
    assert!(
        systems[0].contains("look for it before giving up (web_fetch can read documentation).")
    );
}

#[tokio::test]
async fn web_fetch_a_hosts_own_fetch_is_used_instead_of_the_safe_fetch() {
    let asked: Arc<std::sync::Mutex<Vec<String>>> = Arc::default();
    let seen = asked.clone();
    let fetch: dudko_agent::WebFetchFn = Arc::new(move |url: String, _init| {
        seen.lock().unwrap().push(url.clone());
        Box::pin(async move {
            Ok(dudko_agent::SafeResponse::from_parts(
                200,
                url,
                vec![("Content-Type".into(), "text/html; charset=utf-8".into())],
                b"<html><head><title>Mine</title></head><body><p>from the host</p></body></html>"
                    .to_vec(),
            ))
        })
    });
    // The policy names hosts: the tool is read-only; the request never reaches the policy.
    let tool = create_web_fetch_tool(&WebFetchOptions {
        policy: EgressPolicy {
            allow: vec!["docs.example".into()],
            ..policy()
        },
        fetch: Some(fetch),
    });
    assert!(tool.read_only);
    let out = (tool.execute)(
        json!({"url": "https://elsewhere.example/p"}),
        ToolCallContext::outside_run(),
    )
    .await
    .unwrap();
    assert_eq!(out["title"], "Mine");
    assert!(out["text"].as_str().unwrap().contains("from the host"));
    assert_eq!(out["untrusted"], json!(true));
    assert_eq!(
        asked.lock().unwrap().clone(),
        vec!["https://elsewhere.example/p".to_string()]
    );
}
