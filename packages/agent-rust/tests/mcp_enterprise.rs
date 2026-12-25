//! Enterprise-managed authorization (ID-JAG) against the REAL test IdP, authorization server
//! and MCP server of `packages/test-servers` (started through
//! `tests/helpers/enterprise_servers.ts`): the two hops with a secret and with a signed
//! assertion, and the guards - the grant target from checked discovery only, nothing to the
//! authorization server after a bad IdP answer, no redirect followed, the redaction in errors
//! and logs, nothing but the access token stored, the options' rules, the assertion's claims
//! and signature. Every guard here has a mutation check (CLAUDE.md, "MCP").

mod mcp_support;

use async_trait::async_trait;
use base64::Engine;
use dudko_agent::mcp::*;
use indexmap::IndexMap;
use mcp_support::{LocalMcp, Resp, call_tool, fake};
use ring::signature::{ECDSA_P256_SHA256_FIXED, ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair};
use serde_json::{Map, Value, json};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

fn b64(text: &str) -> Vec<u8> {
    base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(text)
        .unwrap()
}

/// A key the provider can only ask for a signature: the test's stand-in for a keystore.
struct JwkSigner {
    pair: EcdsaKeyPair,
    public: Vec<u8>,
    calls: AtomicUsize,
}

impl JwkSigner {
    fn of(jwk: &Value) -> Arc<Self> {
        let part = |k: &str| b64(jwk[k].as_str().unwrap());
        let public = [vec![4u8], part("x"), part("y")].concat();
        let pair = EcdsaKeyPair::from_private_key_and_public_key(
            &ECDSA_P256_SHA256_FIXED_SIGNING,
            &part("d"),
            &public,
            &ring::rand::SystemRandom::new(),
        )
        .unwrap();
        Arc::new(JwkSigner {
            pair,
            public,
            calls: AtomicUsize::new(0),
        })
    }

    fn generated() -> Arc<Self> {
        let rng = ring::rand::SystemRandom::new();
        let doc = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng).unwrap();
        let pair =
            EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, doc.as_ref(), &rng).unwrap();
        let public = ring::signature::KeyPair::public_key(&pair)
            .as_ref()
            .to_vec();
        Arc::new(JwkSigner {
            pair,
            public,
            calls: AtomicUsize::new(0),
        })
    }
}

#[async_trait]
impl EnterpriseAssertionSigner for JwkSigner {
    async fn sign(&self, algorithm: &str, input: &[u8]) -> Result<Vec<u8>, String> {
        if algorithm != "ES256" {
            return Err(format!("no key for {algorithm}"));
        }
        self.calls.fetch_add(1, Ordering::SeqCst);
        let rng = ring::rand::SystemRandom::new();
        Ok(self
            .pair
            .sign(&rng, input)
            .map_err(|e| e.to_string())?
            .as_ref()
            .to_vec())
    }
}

struct FailingSigner;

#[async_trait]
impl EnterpriseAssertionSigner for FailingSigner {
    async fn sign(&self, _: &str, _: &[u8]) -> Result<Vec<u8>, String> {
        Err(format!("the keystore said {}-{}", "hsm-pin", 1234))
    }
}

fn text(v: &Value, key: &str) -> Option<String> {
    v[key].as_str().map(str::to_string)
}

fn credential(of: &Value) -> (EnterpriseClientCredential, Option<Arc<JwkSigner>>) {
    if of["clientAuthMethod"] == "private_key_jwt" {
        let signer = JwkSigner::of(&of["privateJwk"]);
        let credential = EnterpriseClientCredential {
            client_auth_method: Some(EnterpriseClientAuthMethod::PrivateKeyJwt),
            signer: Some(signer.clone()),
            key_id: text(of, "keyId"),
            algorithm: text(of, "algorithm"),
            ..Default::default()
        };
        return (credential, Some(signer));
    }
    let credential = EnterpriseClientCredential {
        client_secret: text(of, "clientSecret"),
        ..Default::default()
    };
    (credential, None)
}

struct Made {
    options: McpEnterpriseOAuthOptions,
    signers: Vec<Arc<JwkSigner>>,
}

/// The options the servers' generated credentials describe.
fn options_for(s: &Arc<LocalMcp>) -> Made {
    let (idp, auth_server) = (&s.info["idp"], &s.info["as"]);
    let (idp_credential, a) = credential(idp);
    let (as_credential, b) = credential(auth_server);
    let source = s.clone();
    let get_id_token: EnterpriseIdTokenSource = Arc::new(move || {
        let token = source.send(json!({"cmd": "idToken"}))["idToken"]
            .as_str()
            .unwrap()
            .to_string();
        Box::pin(async move { Ok(token) })
    });
    Made {
        options: McpEnterpriseOAuthOptions {
            server_url: mcp_url(s),
            client_id: text(auth_server, "clientId").unwrap(),
            credential: as_credential,
            idp: EnterpriseIdpOptions {
                token_endpoint: text(idp, "tokenEndpoint").unwrap(),
                issuer: text(idp, "issuer"),
                client_id: text(idp, "clientId").unwrap(),
                credential: idp_credential,
            },
            get_id_token,
            expected_issuer: text(auth_server, "issuer"),
            scope: None,
            storage: None,
            expiry_skew_seconds: 30,
            on_log: None,
            now: None,
        },
        signers: a.into_iter().chain(b).collect(),
    }
}

fn provider_for(s: &Arc<LocalMcp>) -> McpEnterpriseOAuthProvider {
    McpEnterpriseOAuthProvider::new(options_for(s).options).unwrap()
}

fn mcp_url(s: &LocalMcp) -> String {
    s.info["mcp"]["url"].as_str().unwrap().to_string()
}

fn fixed_token(token: &str) -> EnterpriseIdTokenSource {
    let token = token.to_string();
    Arc::new(move || {
        let token = token.clone();
        Box::pin(async move { Ok(token) })
    })
}

fn enterprise(err: McpError) -> EnterpriseOAuthError {
    match err {
        McpError::Enterprise(e) => e,
        other => panic!("not an enterprise error: {other:?}"),
    }
}

async fn authorize(p: &McpEnterpriseOAuthProvider) -> Result<(), McpError> {
    p.authorize(&mcp_http_client(), None, None, None).await
}

fn count(state: &Value, key: &str) -> usize {
    state[key].as_array().map(Vec::len).unwrap_or(0)
}

async fn both_hops(auth: &str, protocol: &str) {
    let s = Arc::new(LocalMcp::enterprise(
        json!({"clientAuth": auth, "protocol": protocol}),
    ));
    let storage = Arc::new(MemoryOAuthStorage::new());
    let id_token = s.send(json!({"cmd": "idToken"}))["idToken"]
        .as_str()
        .unwrap()
        .to_string();
    let mut made = options_for(&s);
    made.options.storage = Some(storage.clone());
    made.options.get_id_token = fixed_token(&id_token);
    let provider = Arc::new(McpEnterpriseOAuthProvider::new(made.options).unwrap());
    let mut cfg = McpHttpServerConfig::new(mcp_url(&s));
    cfg.auth = Some(McpAuth::Enterprise(provider));
    if protocol == "modern" {
        cfg.protocol = McpProtocolMode::Modern;
    }
    let c = connect_mcp_http(
        IndexMap::from([("corp".to_string(), cfg)]),
        ConnectMcpOptions::default(),
    )
    .await;
    assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
    assert_eq!(
        call_tool(&c, "corp__echo", json!({"text": "jag"}))
            .await
            .unwrap(),
        json!("echo:jag")
    );
    let state = s.state();
    assert_eq!(count(&state, "exchanges"), 1);
    let ex = &state["exchanges"][0];
    // Hop 1: the audience and the resource are what discovery found for THIS server.
    assert_eq!(ex["audience"], s.info["as"]["issuer"]);
    assert_eq!(ex["resource"], json!(mcp_url(&s)));
    let method = if auth == "secret" {
        "basic"
    } else {
        "assertion"
    };
    assert_eq!(ex["authMethod"], method);
    let params = ex["params"].to_string();
    assert!(params.contains("subject_token") && params.contains("requested_token_type"));
    assert_eq!(count(&state, "tokenRequests"), 1);
    assert_eq!(
        state["tokenRequests"][0]["grant"],
        "urn:ietf:params:oauth:grant-type:jwt-bearer"
    );
    assert_eq!(state["tokenRequests"][0]["authMethod"], method);
    if protocol == "legacy" {
        let caps = state["initializeCapabilities"]
            .as_array()
            .unwrap()
            .last()
            .unwrap();
        assert!(
            caps["extensions"]
                .get(ENTERPRISE_MANAGED_AUTHORIZATION_EXTENSION)
                .is_some()
        );
    }
    // Guard: only the access token is kept - never the ID token, the ID-JAG or a credential.
    let keys = storage.keys();
    assert!(
        keys.iter().all(|k| k.starts_with("mcp-enterprise-oauth:")),
        "{keys:?}"
    );
    let stored: String = keys.iter().filter_map(|k| storage.peek(k)).collect();
    assert!(stored.contains("access_token"));
    assert!(!stored.contains(&id_token));
    assert!(!stored.contains("assertion") && !stored.contains("refresh_token"));
    if let Some(secret) = s.info["as"]["clientSecret"].as_str() {
        assert!(!stored.contains(secret));
    }
    // Both hops signed through the signer, where there is one.
    for signer in &made.signers {
        assert_eq!(signer.calls.load(Ordering::SeqCst), 1);
    }
    // The server stops taking the token: the next call gets a fresh grant, not a person.
    s.send(json!({"cmd": "revokeTokens"}));
    assert_eq!(
        call_tool(&c, "corp__echo", json!({"text": "again"}))
            .await
            .unwrap(),
        json!("echo:again")
    );
    assert_eq!(count(&s.state(), "exchanges"), 2);
    c.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_secret_on_both_hops_a_legacy_server() {
    both_hops("secret", "legacy").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_signed_assertion_on_both_hops_a_modern_server() {
    both_hops("private_key_jwt", "modern").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_an_idp_answer_that_is_not_an_id_jag_nothing_reaches_the_authorization_server() {
    let s = Arc::new(LocalMcp::enterprise(json!({})));
    for fault in [
        json!({"issuedTokenType": "urn:ietf:params:oauth:token-type:access_token"}),
        json!({"omitToken": true}),
        json!({"redirectTo": "http://127.0.0.1:9/elsewhere"}),
    ] {
        s.send(json!({"cmd": "misbehave", "value": fault}));
        let p = provider_for(&s);
        let err = enterprise(authorize(&p).await.unwrap_err());
        assert_eq!(err.hop, "idp", "{fault}");
        if fault.get("redirectTo").is_some() {
            // Guard: not followed - the body holds the ID token and the client's credential.
            assert!(
                err.message.contains("a redirect was refused"),
                "{}",
                err.message
            );
        }
        assert!(p.tokens().await.unwrap().is_none());
    }
    assert_eq!(count(&s.state(), "tokenRequests"), 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_connect_reports_who_refused() {
    let s = Arc::new(LocalMcp::enterprise(json!({})));
    s.send(json!({"cmd": "misbehave", "value": {"deny": "not for you"}}));
    let mut cfg = McpHttpServerConfig::new(mcp_url(&s));
    cfg.auth = Some(McpAuth::Enterprise(Arc::new(provider_for(&s))));
    let c = connect_mcp_http(
        IndexMap::from([("corp".to_string(), cfg)]),
        ConnectMcpOptions::default(),
    )
    .await;
    let r = &c.results()[0];
    assert!(!r.connected);
    let error = r.error.as_deref().unwrap();
    assert!(
        error.contains("Enterprise IdP token exchange failed"),
        "{error}"
    );
    assert!(error.contains("access_denied"), "{error}");

    // An authorization server that refuses the grant: a short typed error.
    s.send(json!({"cmd": "misbehave", "value": {}}));
    s.send(json!({"cmd": "faults", "value": {"refuseGrant": {"error": "invalid_grant", "description": "nope"}}}));
    let err = enterprise(authorize(&provider_for(&s)).await.unwrap_err());
    assert_eq!(err.code.as_deref(), Some("invalid_grant"));
    assert_eq!(
        err.message,
        "MCP authorization server refused the ID-JAG grant: invalid_grant (HTTP 400)"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_secrets_never_in_an_error_nor_in_a_log_line() {
    let s = Arc::new(LocalMcp::enterprise(json!({})));
    let id_token = s.send(json!({"cmd": "idToken"}))["idToken"]
        .as_str()
        .unwrap()
        .to_string();
    let idp_secret = s.info["idp"]["clientSecret"].as_str().unwrap().to_string();
    let as_secret = s.info["as"]["clientSecret"].as_str().unwrap().to_string();
    let lines: Arc<Mutex<Vec<String>>> = Arc::default();
    let make = || {
        let mut made = options_for(&s);
        let sink = lines.clone();
        made.options.get_id_token = fixed_token(&id_token);
        made.options.on_log = Some(Arc::new(move |_: &str, m: &str| {
            sink.lock().unwrap().push(m.to_string())
        }));
        McpEnterpriseOAuthProvider::new(made.options).unwrap()
    };
    // A careless IdP echoes the request.
    s.send(json!({"cmd": "misbehave", "value": {"echoRequest": true}}));
    let err = enterprise(authorize(&make()).await.unwrap_err());
    assert!(err.message.contains("[redacted]"), "{}", err.message);
    let encoded: String = url::form_urlencoded::byte_serialize(id_token.as_bytes()).collect();
    for secret in [&id_token, &idp_secret, &encoded] {
        assert!(!err.message.contains(secret.as_str()));
    }
    // A careless authorization server echoes it too.
    s.send(json!({"cmd": "misbehave", "value": {}}));
    s.send(json!({"cmd": "faults", "value": {"echoRequest": true}}));
    let err = enterprise(authorize(&make()).await.unwrap_err());
    assert_eq!(err.hop, "authorization-server");
    assert_eq!(
        err.message,
        "MCP authorization server refused the ID-JAG grant: invalid_request (HTTP 400)"
    );
    let said = lines.lock().unwrap().join("\n");
    assert!(!said.is_empty());
    assert!(said.contains("[redacted]"), "{said}");
    for secret in [&as_secret, &idp_secret] {
        assert!(!said.contains(secret.as_str()));
    }
    // The ID-JAG itself (a JWT the IdP signed) is never in the log either.
    assert!(
        !regex::Regex::new(r"eyJ[A-Za-z0-9_-]+\.eyJ")
            .unwrap()
            .is_match(&said),
        "{said}"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_another_authorization_server_than_expected_the_idp_is_never_asked() {
    let s = Arc::new(LocalMcp::enterprise(json!({})));
    let other = || {
        let mut made = options_for(&s);
        made.options.expected_issuer = Some("https://as.other.example".into());
        McpEnterpriseOAuthProvider::new(made.options).unwrap()
    };
    let p = other();
    let err = enterprise(authorize(&p).await.unwrap_err());
    assert_eq!(err.hop, "discovery");
    assert!(
        err.message
            .contains("expected \"https://as.other.example\""),
        "{}",
        err.message
    );
    assert_eq!(count(&s.state(), "exchanges"), 0);
    assert!(p.discovery_state().await.is_none());
    // Through the connector: the server needs an authorization nobody here can give.
    let mut cfg = McpHttpServerConfig::new(mcp_url(&s));
    cfg.auth = Some(McpAuth::Enterprise(Arc::new(other())));
    let c = connect_mcp_http(
        IndexMap::from([("corp".to_string(), cfg)]),
        ConnectMcpOptions::default(),
    )
    .await;
    assert!(!c.results()[0].connected);
    assert_eq!(count(&s.state(), "exchanges"), 0);
    assert_eq!(count(&s.state(), "tokenRequests"), 0);

    // A discovery that fails: nothing kept of the last one, the hop said.
    let p = provider_for(&s);
    authorize(&p).await.unwrap();
    assert!(p.discovery_state().await.is_some());
    let err = p
        .authorize(
            &mcp_http_client(),
            None,
            Some("http://127.0.0.1:9/.well-known/x"),
            None,
        )
        .await
        .unwrap_err();
    let err = enterprise(err);
    assert_eq!(err.hop, "discovery");
    assert!(
        err.message
            .starts_with("Enterprise MCP authorization: discovery failed"),
        "{}",
        err.message
    );
    assert!(p.discovery_state().await.is_none());

    // getIdToken that fails: its words are not repeated.
    let mut made = options_for(&s);
    made.options.get_id_token =
        Arc::new(|| Box::pin(async { Err(format!("{}-123-secret", "tok")) }));
    let err = enterprise(
        authorize(&McpEnterpriseOAuthProvider::new(made.options).unwrap())
            .await
            .unwrap_err(),
    );
    assert_eq!(err.hop, "idp");
    assert!(!err.message.contains("tok-123"), "{}", err.message);
}

#[test]
fn guard_enterprise_grant_target_from_checked_discovery_only() {
    let server = "https://mcp.example/mcp";
    let state =
        |as_url: &str, issuer: Option<&str>, token: &str, resource: &str| -> Map<String, Value> {
            let mut meta = json!({"token_endpoint": token});
            if let Some(issuer) = issuer {
                meta["issuer"] = json!(issuer);
            }
            json!({
                "authorizationServerUrl": as_url,
                "authorizationServerMetadata": meta,
                "resourceMetadata": {"resource": resource},
            })
            .as_object()
            .unwrap()
            .clone()
        };
    let good = |resource: &str| {
        state(
            "https://as.example",
            Some("https://as.example"),
            "https://as.example/token",
            resource,
        )
    };
    let t =
        enterprise_grant_target(server, Some(&good(server)), Some("https://as.example/")).unwrap();
    assert_eq!(t.audience, "https://as.example");
    assert_eq!(t.resource, server);
    assert_eq!(
        t.token_endpoint.as_deref(),
        Some("https://as.example/token")
    );
    let refused = |state: Option<&Map<String, Value>>, expected: Option<&str>, text: &str| {
        let err = enterprise(enterprise_grant_target(server, state, expected).unwrap_err());
        assert_eq!(err.hop, "discovery");
        assert!(err.message.contains(text), "{} lacks {text}", err.message);
    };
    refused(None, None, "nothing is known");
    refused(
        Some(&state(
            "https://as.example",
            None,
            "https://as.example/token",
            server,
        )),
        None,
        "no metadata",
    );
    refused(
        Some(&state(
            "https://as.example",
            Some("https://honest.example"),
            "https://as.example/token",
            server,
        )),
        None,
        "names another issuer",
    );
    refused(
        Some(&good(server)),
        Some("https://as.other.example"),
        "expected",
    );
    refused(
        Some(&state(
            "http://as.example",
            Some("http://as.example"),
            "https://as.example/token",
            server,
        )),
        None,
        "requires https",
    );
    refused(
        Some(&state(
            "https://as.example",
            Some("https://as.example"),
            "http://as.example/token",
            server,
        )),
        None,
        "requires https",
    );
    refused(
        Some(&good("https://mcp.example/other")),
        None,
        "does not cover",
    );
    refused(
        Some(&good("https://evil.example/mcp")),
        None,
        "does not cover",
    );
    // A parent path on the same origin covers it.
    let parent =
        enterprise_grant_target(server, Some(&good("https://mcp.example/")), None).unwrap();
    assert_eq!(parent.resource, "https://mcp.example/");
}

#[test]
fn guard_options_a_credential_never_goes_where_nobody_chose() {
    let signer = JwkSigner::generated();
    let keyed = || EnterpriseClientCredential {
        client_auth_method: Some(EnterpriseClientAuthMethod::PrivateKeyJwt),
        signer: Some(signer.clone()),
        algorithm: Some("ES256".into()),
        ..Default::default()
    };
    let secret = || EnterpriseClientCredential {
        client_secret: Some(format!("{}-{}", "s", 1)),
        ..Default::default()
    };
    let base = || McpEnterpriseOAuthOptions {
        server_url: "https://mcp.example/mcp".into(),
        client_id: "c".into(),
        credential: Default::default(),
        idp: EnterpriseIdpOptions {
            token_endpoint: "https://idp.example/token".into(),
            issuer: Some("https://idp.example".into()),
            client_id: "c".into(),
            credential: Default::default(),
        },
        get_id_token: fixed_token("t"),
        expected_issuer: None,
        scope: None,
        storage: None,
        expiry_skew_seconds: 30,
        on_log: None,
        now: None,
    };
    let says = |edit: &dyn Fn(&mut McpEnterpriseOAuthOptions), text: &str| {
        let mut o = base();
        edit(&mut o);
        let err = McpEnterpriseOAuthProvider::new(o).unwrap_err().to_string();
        assert!(err.contains(text), "{err} lacks {text}");
    };
    assert!(McpEnterpriseOAuthProvider::new(base()).is_ok());
    says(
        &|o| o.credential = secret(),
        "clientSecret needs expectedIssuer",
    );
    says(&|o| o.credential = keyed(), "needs expectedIssuer");
    says(
        &|o| o.credential.client_auth_method = Some(EnterpriseClientAuthMethod::PrivateKeyJwt),
        "needs privateKey",
    );
    says(
        &|o| o.credential.signer = Some(signer.clone()),
        "privateKey is only used",
    );
    says(
        &|o| {
            o.client_id = "https://app.example/client.json".into();
            o.credential = secret();
            o.expected_issuer = Some("https://as.example".into());
        },
        "cannot be used with clientSecret",
    );
    says(
        &|o| o.client_id = "https://app.example/".into(),
        "non-root path",
    );
    says(
        &|o| o.credential.client_auth_method = Some(EnterpriseClientAuthMethod::ClientSecretPost),
        "needs clientSecret",
    );
    says(
        &|o| o.credential.assertion_type = Some(EnterpriseAssertionType::Jwt),
        "only used with",
    );
    says(
        &|o| {
            o.idp.credential = keyed();
            o.idp.issuer = None;
        },
        "needs idp.issuer",
    );
    let mut endpoint = base();
    endpoint.idp.credential = keyed();
    endpoint.idp.credential.assertion_audience = Some(EnterpriseAssertionAudience::TokenEndpoint);
    endpoint.idp.issuer = None;
    assert!(McpEnterpriseOAuthProvider::new(endpoint).is_ok());
    says(
        &|o| o.idp.credential.signer = Some(signer.clone()),
        "idp.privateKey is only used",
    );
    // Guard: https, a loopback host aside - the server, and the IdP's token endpoint.
    let mut plain = base();
    plain.server_url = "http://mcp.example/mcp".into();
    assert!(McpEnterpriseOAuthProvider::new(plain).is_err());
    let mut idp = base();
    idp.idp.token_endpoint = "http://idp.example/token".into();
    assert!(McpEnterpriseOAuthProvider::new(idp).is_err());
}

#[tokio::test]
async fn guard_the_client_assertion_its_claims_its_typ_a_signature_the_public_key_verifies() {
    let signer = JwkSigner::generated();
    let jwt = sign_client_assertion(
        "client-1",
        "https://as.example",
        &*signer,
        "ES256",
        Some("k1"),
        None,
        1_700_000_000_000,
    )
    .await
    .unwrap();
    let parts: Vec<&str> = jwt.split('.').collect();
    assert_eq!(parts.len(), 3);
    let claims = |i: usize| -> Value { serde_json::from_slice(&b64(parts[i])).unwrap() };
    assert_eq!(
        claims(0),
        json!({"alg": "ES256", "typ": "client-authentication+jwt", "kid": "k1"})
    );
    let payload = claims(1);
    assert_eq!(payload["iss"], "client-1");
    assert_eq!(payload["sub"], "client-1");
    assert_eq!(payload["aud"], "https://as.example");
    assert_eq!(payload["iat"], 1_700_000_000u64);
    assert_eq!(
        payload["exp"].as_u64().unwrap() - payload["iat"].as_u64().unwrap(),
        60
    );
    assert!(
        regex::Regex::new("^[0-9a-f-]{36}$")
            .unwrap()
            .is_match(payload["jti"].as_str().unwrap())
    );
    let signature = b64(parts[2]);
    assert_eq!(signature.len(), 64);
    let input = format!("{}.{}", parts[0], parts[1]);
    ring::signature::UnparsedPublicKey::new(&ECDSA_P256_SHA256_FIXED, &signer.public)
        .verify(input.as_bytes(), &signature)
        .expect("the public key verifies the assertion");
    // Each assertion is its own: a jti is never used twice.
    let again = sign_client_assertion(
        "client-1",
        "https://as.example",
        &*signer,
        "ES256",
        None,
        None,
        0,
    )
    .await
    .unwrap();
    let other: Value = serde_json::from_slice(&b64(again.split('.').nth(1).unwrap())).unwrap();
    assert_ne!(other["jti"], payload["jti"]);
    // typ JWT on request.
    let typed = sign_client_assertion(
        "c",
        "a",
        &*signer,
        "ES256",
        None,
        Some(EnterpriseAssertionType::Jwt),
        0,
    )
    .await
    .unwrap();
    let header: Value = serde_json::from_slice(&b64(typed.split('.').next().unwrap())).unwrap();
    assert_eq!(header["typ"], "JWT");
    // A signer that fails: a short error, nothing of it repeated.
    let err = sign_client_assertion("c", "a", &FailingSigner, "ES256", None, None, 0)
        .await
        .unwrap_err();
    assert!(err.contains("could not sign the client assertion"), "{err}");
    assert!(!err.contains("hsm-pin"), "{err}");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_signer_that_fails_the_same_short_error_through_the_provider() {
    let s = Arc::new(LocalMcp::enterprise(
        json!({"clientAuth": "private_key_jwt", "protocol": "modern"}),
    ));
    let mut made = options_for(&s);
    made.options.idp.credential.signer = Some(Arc::new(FailingSigner));
    let p = McpEnterpriseOAuthProvider::new(made.options).unwrap();
    let err = enterprise(authorize(&p).await.unwrap_err());
    assert!(
        err.message.contains("could not sign the client assertion"),
        "{}",
        err.message
    );
    assert!(!err.message.contains("hsm-pin"), "{}", err.message);
    assert_eq!(count(&s.state(), "tokenRequests"), 0);
}

#[tokio::test]
async fn guard_only_the_access_token_is_stored_whatever_the_authorization_server_sends() {
    let base: Arc<Mutex<String>> = Arc::default();
    let at = base.clone();
    let refresh = format!("refresh-{}", 7);
    let extra = refresh.clone();
    let f = fake(move |req| {
        let base = at.lock().unwrap().clone();
        if req
            .path
            .starts_with("/.well-known/oauth-protected-resource")
        {
            Resp::Json(
                200,
                json!({"resource": format!("{base}/mcp"), "authorization_servers": [base]}),
            )
        } else if req.path.starts_with("/.well-known/") {
            Resp::Json(
                200,
                json!({"issuer": base, "token_endpoint": format!("{base}/token")}),
            )
        } else if req.path == "/idp" {
            Resp::Json(
                200,
                json!({
                    "issued_token_type": "urn:ietf:params:oauth:token-type:id-jag",
                    "access_token": "the-id-jag",
                    "token_type": "N_A",
                }),
            )
        } else if req.path == "/token" {
            // A server that sends more than the grant allows.
            Resp::Json(
                200,
                json!({
                    "access_token": "access-1",
                    "token_type": "Bearer",
                    "expires_in": 3600,
                    "refresh_token": extra,
                    "id_token": "an-id-token",
                    "anything": "else",
                }),
            )
        } else {
            Resp::Status(404, vec![])
        }
    })
    .await;
    *base.lock().unwrap() = f.url.clone();
    let storage = Arc::new(MemoryOAuthStorage::new());
    let p = McpEnterpriseOAuthProvider::new(McpEnterpriseOAuthOptions {
        server_url: format!("{}/mcp", f.url),
        client_id: "c".into(),
        credential: Default::default(),
        idp: EnterpriseIdpOptions {
            token_endpoint: format!("{}/idp", f.url),
            issuer: None,
            client_id: "c".into(),
            credential: Default::default(),
        },
        get_id_token: fixed_token("the-id-token"),
        expected_issuer: None,
        scope: None,
        storage: Some(storage.clone()),
        expiry_skew_seconds: 30,
        on_log: None,
        now: None,
    })
    .unwrap();
    authorize(&p).await.unwrap();
    let stored: String = storage
        .keys()
        .iter()
        .filter_map(|k| storage.peek(k))
        .collect();
    assert!(stored.contains("access-1"), "{stored}");
    for never in [
        refresh.as_str(),
        "refresh_token",
        "an-id-token",
        "the-id-jag",
        "the-id-token",
        "anything",
    ] {
        assert!(!stored.contains(never), "{never} is stored: {stored}");
    }
}

/// A hand-made IdP, authorization server and their metadata on one origin. Every exchange
/// answers a grant of its own and every grant a new access token; with `echo_first_ms`, the
/// first grant is refused that late, with what was sent quoted back.
async fn counting_enterprise(
    grants: Arc<AtomicUsize>,
    echo_first_ms: Option<u64>,
) -> mcp_support::Fake {
    let base: Arc<Mutex<String>> = Arc::default();
    let at = base.clone();
    let exchanges = AtomicUsize::new(0);
    let f = fake(move |req| {
        let base = at.lock().unwrap().clone();
        if req
            .path
            .starts_with("/.well-known/oauth-protected-resource")
        {
            Resp::Json(
                200,
                json!({"resource": format!("{base}/mcp"), "authorization_servers": [base]}),
            )
        } else if req.path.starts_with("/.well-known/") {
            Resp::Json(
                200,
                json!({"issuer": base, "token_endpoint": format!("{base}/token")}),
            )
        } else if req.path == "/idp" {
            let n = exchanges.fetch_add(1, Ordering::SeqCst) + 1;
            Resp::Json(
                200,
                json!({
                    "issued_token_type": "urn:ietf:params:oauth:token-type:id-jag",
                    "access_token": format!("grant-jag-{n}"),
                    "token_type": "N_A",
                }),
            )
        } else if req.path == "/token" {
            let n = grants.fetch_add(1, Ordering::SeqCst) + 1;
            match echo_first_ms {
                Some(ms) if n == 1 => Resp::Later(
                    ms,
                    400,
                    json!({"error": "invalid_grant", "error_description": req.body}),
                ),
                _ => Resp::Json(
                    200,
                    json!({"access_token": format!("access-{n}"), "token_type": "Bearer"}),
                ),
            }
        } else {
            Resp::Status(404, vec![])
        }
    })
    .await;
    *base.lock().unwrap() = f.url.clone();
    f
}

fn counted_provider(base: &str, on_log: Option<McpLog>) -> Arc<McpEnterpriseOAuthProvider> {
    Arc::new(
        McpEnterpriseOAuthProvider::new(McpEnterpriseOAuthOptions {
            server_url: format!("{base}/mcp"),
            client_id: "c".into(),
            credential: Default::default(),
            idp: EnterpriseIdpOptions {
                token_endpoint: format!("{base}/idp"),
                issuer: None,
                client_id: "c".into(),
                credential: Default::default(),
            },
            get_id_token: fixed_token("the-id-token"),
            expected_issuer: None,
            scope: None,
            storage: None,
            expiry_skew_seconds: 30,
            on_log,
            now: None,
        })
        .unwrap(),
    )
}

#[tokio::test]
async fn guard_parallel_refusals_of_one_token_ask_for_one_grant() {
    let grants: Arc<AtomicUsize> = Arc::default();
    let f = counting_enterprise(grants.clone(), None).await;
    let provider = counted_provider(&f.url, None);
    authorize(&provider).await.unwrap();
    let auth = McpEnterpriseTransportAuth {
        provider,
        client: mcp_http_client(),
        on_log: None,
    };
    let (a, b, c) = tokio::join!(
        auth.unauthorized_after(Some("access-1"), None),
        auth.unauthorized_after(Some("access-1"), None),
        auth.unauthorized_after(Some("access-1"), None),
    );
    assert!(a.unwrap() && b.unwrap() && c.unwrap());
    assert_eq!(grants.load(Ordering::SeqCst), 2);
    let held = auth.access_token().await.unwrap();
    assert_eq!(held.as_deref(), Some("access-2"));
    // The token held now, refused in its turn, is renewed.
    assert!(
        auth.unauthorized_after(Some("access-2"), None)
            .await
            .unwrap()
    );
    assert_eq!(grants.load(Ordering::SeqCst), 3);
}

#[tokio::test]
async fn guard_a_grant_is_redacted_while_another_authorization_runs() {
    let f = counting_enterprise(Arc::default(), Some(600)).await;
    let lines: Arc<Mutex<Vec<String>>> = Arc::default();
    let sink = lines.clone();
    let log: McpLog = Arc::new(move |_: &str, line: &str| sink.lock().unwrap().push(line.into()));
    let provider = counted_provider(&f.url, Some(log));
    let later = async {
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        authorize(&provider).await
    };
    let (first, second) = tokio::join!(authorize(&provider), later);
    assert!(first.is_err());
    second.unwrap();
    let said = lines.lock().unwrap().join("\n");
    assert!(said.contains("[redacted]"), "{said}");
    assert!(!said.contains("grant-jag-1"), "{said}");
}
