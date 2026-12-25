//! What the agent's own MCP side adds beside `connect_mcp_http`: OAuth records kept in a file
//! (`FileOAuthStorage`), a private key held here as the signer of an enterprise client assertion
//! (`EnterprisePrivateKey`), and `mcp_servers` in the agent's config. Every guard here has a
//! mutation check (CLAUDE.md, "MCP").

mod common;
mod mcp_support;

use base64::Engine;
use dudko_agent::mcp::*;
use dudko_agent::{AgentConfig, ProviderModelSpec, create_agent};
use indexmap::IndexMap;
use mcp_support::{LocalMcp, Resp, call_tool, fake};
use ring::signature::{
    ECDSA_P256_SHA256_FIXED, ECDSA_P384_SHA384_FIXED, RSA_PKCS1_2048_8192_SHA256,
    RSA_PSS_2048_8192_SHA384, UnparsedPublicKey,
};
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// A directory of this test's own, in the build's temporary directory.
fn scratch(name: &str) -> PathBuf {
    let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR"))
        .join("mcp_parity")
        .join(format!("{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

// ── OAuth records in a file ──

#[cfg(unix)]
fn mode(path: &std::path::Path) -> u32 {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path).unwrap().permissions().mode() & 0o777
}

#[cfg(unix)]
#[tokio::test]
async fn guard_file_storage_is_owner_only_and_a_wider_file_is_replaced() {
    use std::os::unix::fs::PermissionsExt;
    let dir = scratch("modes");
    let path = dir.join("made").join("deeper").join("oauth.json");
    let store = FileOAuthStorage::new(&path);
    assert_eq!(store.get("k").await.unwrap(), None, "no file yet");
    store.set("k", "v").await.unwrap();
    assert_eq!(mode(&path), 0o600, "the file is its owner's only");
    assert_eq!(mode(path.parent().unwrap()), 0o700);
    assert_eq!(mode(&dir.join("made")), 0o700);
    assert_eq!(store.get("k").await.unwrap().as_deref(), Some("v"));

    // A file somebody left readable by all: the next write replaces it with an owner-only one.
    let wide = dir.join("wide.json");
    std::fs::write(&wide, "{\"old\":\"kept\"}").unwrap();
    std::fs::set_permissions(&wide, std::fs::Permissions::from_mode(0o644)).unwrap();
    let store = FileOAuthStorage::new(&wide);
    store.set("new", "value").await.unwrap();
    assert_eq!(mode(&wide), 0o600);
    assert_eq!(store.get("old").await.unwrap().as_deref(), Some("kept"));
    store.delete("old").await.unwrap();
    assert_eq!(store.get("old").await.unwrap(), None);
    assert_eq!(mode(&wide), 0o600);

    // A file that holds nothing to lose reads as empty and is written over, never fatal.
    for garbage in ["null", "[1]", "  \n", ""] {
        std::fs::write(&wide, garbage).unwrap();
        assert_eq!(store.get("new").await.unwrap(), None);
        store.set("again", "1").await.unwrap();
        assert_eq!(store.get("again").await.unwrap().as_deref(), Some("1"));
    }
    // Nothing of a value in what is printed.
    assert!(!format!("{store:?}").contains("value"));
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_file_storage_writes_through_a_temporary_file_a_reader_never_sees_a_part() {
    let dir = scratch("atomic");
    let path = dir.join("oauth.json");
    let store = Arc::new(FileOAuthStorage::new(&path));
    let big = "t".repeat(2 * 1024 * 1024);
    store.set("token", &big).await.unwrap();
    let done = Arc::new(std::sync::atomic::AtomicBool::new(false));
    // A reader of the FILE, as another process would be: outside the store's own turn-taking.
    let (watched, stop) = (path.clone(), done.clone());
    let reader = std::thread::spawn(move || {
        let (mut reads, mut broken) = (0u32, vec![]);
        while !stop.load(std::sync::atomic::Ordering::SeqCst) {
            let text = std::fs::read_to_string(&watched).unwrap_or_default();
            reads += 1;
            match serde_json::from_str::<Value>(&text) {
                Ok(v)
                    if v["token"]
                        .as_str()
                        .is_some_and(|t| t.len() == 2 * 1024 * 1024) => {}
                _ => broken.push(text.len()),
            }
        }
        (reads, broken)
    });
    for i in 0..40 {
        store.set("other", &format!("{i}-{big}")).await.unwrap();
        store.set("token", &big).await.unwrap();
    }
    done.store(true, std::sync::atomic::Ordering::SeqCst);
    let (reads, broken) = reader.join().unwrap();
    assert!(reads > 10, "the reader read while the writes went on");
    assert!(
        broken.is_empty(),
        "a reader saw a file that was not whole: sizes {broken:?}"
    );
    // And no temporary file is left behind.
    let left: Vec<String> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(left, vec!["oauth.json"]);

    // Two saves at once (tokens and the registration often land together) lose nothing.
    let (a, b) = (store.clone(), store.clone());
    let (x, y) = tokio::join!(
        tokio::spawn(async move { a.set("first", "1").await }),
        tokio::spawn(async move { b.set("second", "2").await }),
    );
    x.unwrap().unwrap();
    y.unwrap().unwrap();
    assert_eq!(store.get("first").await.unwrap().as_deref(), Some("1"));
    assert_eq!(store.get("second").await.unwrap().as_deref(), Some("2"));
}

#[tokio::test]
async fn guard_file_storage_never_replaces_a_file_it_cannot_read() {
    let dir = scratch("unreadable");
    let path = dir.join("oauth.json");
    let store = FileOAuthStorage::new(&path);
    async fn refused(store: &FileOAuthStorage, why: &str) {
        let got = store.get("k").await.unwrap_err();
        let set = store.set("k", "new").await.unwrap_err();
        let deleted = store.delete("k").await.unwrap_err();
        for err in [got, set, deleted] {
            let said = format!("{err} {err:?}");
            assert!(said.contains(why), "{said}");
            assert!(!said.contains("must-not-show"), "{said}");
        }
    }
    // Damaged, or edited by hand: the tokens in it may still be read by a person.
    for damaged in ["{\"k\":\"must-not-show\",}", "{\"k\":\"must-not-show"] {
        std::fs::write(&path, damaged).unwrap();
        refused(&store, "is not JSON").await;
        assert_eq!(std::fs::read_to_string(&path).unwrap(), damaged);
    }
    // A link to itself cannot be read, while a rename over it would go through.
    #[cfg(unix)]
    {
        std::fs::remove_file(&path).unwrap();
        std::os::unix::fs::symlink("oauth.json", &path).unwrap();
        refused(&store, "could not read the file").await;
        assert!(path.symlink_metadata().unwrap().is_symlink());
    }
    // Gone, it is an empty store again.
    std::fs::remove_file(&path).unwrap();
    store.set("k", "v").await.unwrap();
    assert_eq!(store.get("k").await.unwrap().as_deref(), Some("v"));
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_file_storage_writes_through_two_stores_of_one_file_lose_nothing() {
    let dir = scratch("turns");
    std::fs::create_dir_all(dir.join("sub")).unwrap();
    // Each provider makes its own store, and may spell the path its own way.
    let spellings = [
        dir.join("oauth.json"),
        dir.join(".").join("oauth.json"),
        dir.join("sub").join("..").join("oauth.json"),
    ];
    let writes = (0..60).map(|i| {
        let store = FileOAuthStorage::new(&spellings[i % 3]);
        tokio::spawn(async move {
            let key = format!("server-{i}");
            store.set(&key, &key).await.unwrap();
        })
    });
    for write in futures::future::join_all(writes).await {
        write.unwrap();
    }
    let store = FileOAuthStorage::new(&spellings[0]);
    for i in 0..60 {
        let key = format!("server-{i}");
        assert_eq!(store.get(&key).await.unwrap(), Some(key.clone()), "{key}");
    }
    // One name for all, so that renewals of them take turns too.
    for spelling in &spellings {
        assert_eq!(FileOAuthStorage::new(spelling).location(), store.location());
    }
}

#[cfg(unix)]
#[tokio::test]
async fn guard_file_storage_never_says_a_token_or_the_path_in_an_error() {
    let dir = scratch("errors");
    // The store's place is under a FILE: nothing can be made there.
    let blocker = dir.join("not-a-directory");
    std::fs::write(&blocker, "x").unwrap();
    let path = blocker.join("oauth.json");
    let store = FileOAuthStorage::new(&path);
    let token = format!("token-{}-must-not-show", std::process::id());
    let err = store.set("srv:tokens", &token).await.unwrap_err();
    let said = format!("{err} {err:?}");
    assert!(said.contains("MCP OAuth storage"), "{said}");
    assert!(!said.contains(&token), "the token is in the error: {said}");
    assert!(
        !said.contains("srv:tokens"),
        "the key is in the error: {said}"
    );
    assert!(
        !said.contains("not-a-directory"),
        "the path is in the error: {said}"
    );
    // A file it cannot replace (its directory is read-only): the same.
    use std::os::unix::fs::PermissionsExt;
    let locked = dir.join("locked");
    std::fs::create_dir_all(&locked).unwrap();
    let path = locked.join("oauth.json");
    std::fs::write(&path, "{}").unwrap();
    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o500)).unwrap();
    let store = FileOAuthStorage::new(&path);
    let outcome = store.set("srv:tokens", &token).await;
    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o700)).unwrap();
    // (root writes anywhere: then there is no error to look at.)
    if let Err(err) = outcome {
        let said = format!("{err} {err:?}");
        assert!(!said.contains(&token), "{said}");
        assert!(!said.contains("locked"), "{said}");
    }
}

fn query(url: &url::Url, key: &str) -> String {
    url.query_pairs()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.into_owned())
        .unwrap_or_default()
}

fn oauth_server(
    server: &str,
    path: &std::path::Path,
) -> (Arc<McpOAuthProvider>, McpHttpServerConfig) {
    let mut opts = McpOAuthProviderOptions::new(server, "http://127.0.0.1:5555/callback");
    opts.storage = Some(Arc::new(FileOAuthStorage::new(path)));
    let p = Arc::new(McpOAuthProvider::new(opts).unwrap());
    let mut cfg = McpHttpServerConfig::new(server);
    cfg.auth = Some(McpAuth::OAuth(p.clone()));
    (p, cfg)
}

async fn connect(cfg: McpHttpServerConfig) -> ConnectedMcp {
    connect_mcp_http(
        IndexMap::from([("s".to_string(), cfg)]),
        ConnectMcpOptions::default(),
    )
    .await
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_file_storage_keeps_a_token_between_processes_and_under_its_server_only() {
    let mcp = LocalMcp::start(json!({"requireAuth": true}));
    let path = scratch("tokens").join("oauth.json");
    let (p, cfg) = oauth_server(&mcp.url(), &path);
    let first = connect(cfg.clone()).await;
    assert!(first.results()[0].needs_authorization);
    let url = p.authorization_url().unwrap();
    let callback = McpOAuthCallback {
        code: Some("code-1".into()),
        state: Some(query(&url, "state")),
        iss: None,
        error: None,
        error_description: None,
    };
    finish_mcp_oauth(&p, &callback).await.unwrap();
    first.close().await;
    let grants = mcp.state()["tokenRequests"].as_array().unwrap().len();

    // "Another process": a new provider and a new store over the same file. It connects with
    // the token on disk - no new authorization, no new token request.
    let (again, cfg) = oauth_server(&mcp.url(), &path);
    assert!(again.is_authorized().await.unwrap());
    let c = connect(cfg).await;
    assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
    assert_eq!(
        call_tool(&c, "s__echo", json!({"text": "kept"}))
            .await
            .unwrap(),
        json!("echo:kept")
    );
    c.close().await;
    assert_eq!(
        mcp.state()["tokenRequests"].as_array().unwrap().len(),
        grants
    );

    // Every key in the file is this server's: origin + path.
    let ns = mcp_oauth_namespace(&mcp.url()).unwrap();
    let all: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    let keys: Vec<&String> = all.as_object().unwrap().keys().collect();
    assert!(!keys.is_empty());
    assert!(
        keys.iter().all(|k| k.starts_with(&format!("{ns}:"))),
        "{keys:?}"
    );
    // Another server sharing the file - the same origin, another path - holds nothing of it.
    let (other, _) = oauth_server(&format!("{}/other", mcp.text("origin")), &path);
    assert!(!other.is_authorized().await.unwrap());
    assert!(other.tokens().await.unwrap().is_none());
    #[cfg(unix)]
    assert_eq!(mode(&path), 0o600);
}

// ── a private key held here ──

fn b64(text: &str) -> Vec<u8> {
    base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(text)
        .unwrap()
}

/// Keys made for this test run by Node (never a key in a fixture): private JWKs and PKCS#8 PEM.
fn generated_keys() -> Value {
    let script = r#"
      const c = require('node:crypto')
      const ec = (crv) => c.generateKeyPairSync('ec', { namedCurve: crv }).privateKey
      const rsa = c.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
      const p256 = ec('P-256'), p384 = ec('P-384'), p521 = ec('P-521')
      const pem = (k) => k.export({ format: 'pem', type: 'pkcs8' })
      console.log(JSON.stringify({
        p256: p256.export({ format: 'jwk' }), p384: p384.export({ format: 'jwk' }),
        p521: p521.export({ format: 'jwk' }), rsa: rsa.export({ format: 'jwk' }),
        p256Pem: pem(p256), rsaPem: pem(rsa),
        sec1Pem: p256.export({ format: 'pem', type: 'sec1' }),
        p384Sec1Pem: p384.export({ format: 'pem', type: 'sec1' }),
        p521Pem: pem(p521), p521Sec1Pem: p521.export({ format: 'pem', type: 'sec1' }),
        rsaPkcs1Pem: rsa.export({ format: 'pem', type: 'pkcs1' }),
        encryptedPem: p256.export({ format: 'pem', type: 'pkcs8', cipher: 'aes-256-cbc', passphrase: 'x' }),
        publicPem: c.createPublicKey(p256).export({ format: 'pem', type: 'spki' }),
        k256: ec('secp256k1').export({ format: 'jwk' }),
      }))
    "#;
    let out = std::process::Command::new("node")
        .args(["-e", script])
        .output()
        .expect("node makes the test keys");
    serde_json::from_slice(&out.stdout).expect("the test keys")
}

fn ec_point(jwk: &Value) -> Vec<u8> {
    [
        vec![4u8],
        b64(jwk["x"].as_str().unwrap()),
        b64(jwk["y"].as_str().unwrap()),
    ]
    .concat()
}

fn rsa_verifies(
    jwk: &Value,
    how: &'static ring::signature::RsaParameters,
    input: &[u8],
    signature: &[u8],
) -> bool {
    let key = ring::signature::RsaPublicKeyComponents {
        n: b64(jwk["n"].as_str().unwrap()),
        e: b64(jwk["e"].as_str().unwrap()),
    };
    key.verify(how, input, signature).is_ok()
}

#[tokio::test]
async fn guard_enterprise_key_signs_only_under_an_algorithm_it_is_a_key_for() {
    let keys = generated_keys();
    let input = b"header.payload";
    let p256 = EnterprisePrivateKey::from_jwk(&keys["p256"]).unwrap();
    assert_eq!(p256.algorithms(), ["ES256"]);
    let signature = p256.sign("ES256", input).await.unwrap();
    assert_eq!(signature.len(), 64, "the JWS form: r || s");
    UnparsedPublicKey::new(&ECDSA_P256_SHA256_FIXED, ec_point(&keys["p256"]))
        .verify(input, &signature)
        .expect("the public key verifies it");
    let p384 = EnterprisePrivateKey::from_jwk(&keys["p384"]).unwrap();
    let signature = p384.sign("ES384", input).await.unwrap();
    assert_eq!(signature.len(), 96);
    UnparsedPublicKey::new(&ECDSA_P384_SHA384_FIXED, ec_point(&keys["p384"]))
        .verify(input, &signature)
        .unwrap();
    let rsa = EnterprisePrivateKey::from_jwk(&keys["rsa"]).unwrap();
    let pkcs1 = rsa.sign("RS256", input).await.unwrap();
    assert!(rsa_verifies(
        &keys["rsa"],
        &RSA_PKCS1_2048_8192_SHA256,
        input,
        &pkcs1
    ));
    let pss = rsa.sign("PS384", input).await.unwrap();
    assert!(rsa_verifies(
        &keys["rsa"],
        &RSA_PSS_2048_8192_SHA384,
        input,
        &pss
    ));
    assert!(!rsa_verifies(
        &keys["rsa"],
        &RSA_PKCS1_2048_8192_SHA256,
        input,
        &pss
    ));

    // The guard: a key never signs under another key type's name, or another curve's.
    for (key, wrong) in [
        (
            &p256,
            vec!["RS256", "PS256", "ES384", "ES512", "HS256", "none", ""],
        ),
        (&p384, vec!["ES256", "RS384", "ES512"]),
        (&rsa, vec!["ES256", "ES384", "ES512", "HS256", "none"]),
    ] {
        for algorithm in wrong {
            let refused = key.sign(algorithm, input).await;
            assert_eq!(
                refused.unwrap_err(),
                "key does not fit the algorithm",
                "{key:?} under {algorithm}"
            );
        }
    }

    // PKCS#8 PEM: the same keys, the same rule.
    let pem = EnterprisePrivateKey::from_pkcs8_pem(keys["p256Pem"].as_str().unwrap()).unwrap();
    let signature = pem.sign("ES256", input).await.unwrap();
    UnparsedPublicKey::new(&ECDSA_P256_SHA256_FIXED, ec_point(&keys["p256"]))
        .verify(input, &signature)
        .unwrap();
    assert!(pem.sign("RS256", input).await.is_err());
    let pem = EnterprisePrivateKey::from_pkcs8_pem(keys["rsaPem"].as_str().unwrap()).unwrap();
    let signature = pem.sign("RS256", input).await.unwrap();
    assert!(rsa_verifies(
        &keys["rsa"],
        &RSA_PKCS1_2048_8192_SHA256,
        input,
        &signature
    ));
    assert!(pem.sign("ES256", input).await.is_err());

    // ES512: a P-521 key (`ring` has none; RustCrypto's `p521`), the JWS form r || s.
    use p521::ecdsa::signature::Verifier;
    let p521_public = p521::ecdsa::VerifyingKey::from_sec1_bytes(&ec_point(&keys["p521"])).unwrap();
    let p521 = EnterprisePrivateKey::from_jwk(&keys["p521"]).unwrap();
    assert_eq!(p521.algorithms(), ["ES512"]);
    let signature = p521.sign("ES512", input).await.unwrap();
    assert_eq!(signature.len(), 132);
    let parsed = p521::ecdsa::Signature::from_slice(&signature).unwrap();
    p521_public
        .verify(input, &parsed)
        .expect("the public key verifies it");
    for wrong in ["ES256", "ES384", "RS512", "PS512", "none"] {
        assert!(p521.sign(wrong, input).await.is_err(), "{wrong}");
    }
    assert!(p256.sign("ES512", input).await.is_err());

    // PEM as node:crypto reads it: PKCS#8, SEC1, PKCS#1 - the same keys, the same rule.
    for (pem, algorithm, jwk) in [
        ("p256Pem", "ES256", "p256"),
        ("sec1Pem", "ES256", "p256"),
        ("p384Sec1Pem", "ES384", "p384"),
        ("p521Pem", "ES512", "p521"),
        ("p521Sec1Pem", "ES512", "p521"),
        ("rsaPkcs1Pem", "RS256", "rsa"),
    ] {
        let key = EnterprisePrivateKey::from_pem(keys[pem].as_str().unwrap()).unwrap();
        assert_eq!(key.algorithms()[0], algorithm, "{pem}");
        let signature = key.sign(algorithm, input).await.unwrap();
        let verified = match algorithm {
            "ES256" => UnparsedPublicKey::new(&ECDSA_P256_SHA256_FIXED, ec_point(&keys[jwk]))
                .verify(input, &signature)
                .is_ok(),
            "ES384" => UnparsedPublicKey::new(&ECDSA_P384_SHA384_FIXED, ec_point(&keys[jwk]))
                .verify(input, &signature)
                .is_ok(),
            "ES512" => p521_public
                .verify(
                    input,
                    &p521::ecdsa::Signature::from_slice(&signature).unwrap(),
                )
                .is_ok(),
            _ => rsa_verifies(&keys[jwk], &RSA_PKCS1_2048_8192_SHA256, input, &signature),
        };
        assert!(verified, "{pem}");
        let wrong = if algorithm.starts_with("ES") {
            "RS256"
        } else {
            "ES256"
        };
        assert!(key.sign(wrong, input).await.is_err(), "{pem}");
    }
}

#[tokio::test]
async fn guard_enterprise_key_refuses_what_is_not_a_fitting_private_key_and_never_shows_it() {
    let keys = generated_keys();
    let private = |jwk: &Value| -> Vec<String> {
        ["d", "p", "q", "dp", "dq", "qi"]
            .iter()
            .filter_map(|m| jwk[*m].as_str().map(str::to_string))
            .collect()
    };
    let shown = |text: &str, jwk: &Value| private(jwk).iter().any(|s| text.contains(s.as_str()));

    // A public JWK is not a private key.
    let mut public = keys["p256"].clone();
    public.as_object_mut().unwrap().remove("d");
    let err = EnterprisePrivateKey::from_jwk(&public).unwrap_err();
    assert!(err.to_string().contains("not a private key"), "{err}");
    // A private part that does not belong to the public point.
    let mut mixed = keys["p256"].clone();
    mixed["d"] = generated_keys()["p256"]["d"].clone();
    let err = EnterprisePrivateKey::from_jwk(&mixed).unwrap_err();
    assert!(!shown(&err.to_string(), &mixed), "{err}");
    // A curve, a key type and an encoding this crate does not sign with; an RSA key cut short.
    let mut broken = keys["rsa"].clone();
    broken.as_object_mut().unwrap().remove("qi");
    let mut oct = json!({"kty": "oct", "k": "c2VjcmV0LWJ5dGVz", "d": "eA"});
    let mut mixed521 = keys["p521"].clone();
    mixed521["d"] = generated_keys()["p521"]["d"].clone();
    for jwk in [
        &keys["k256"],
        &mixed521,
        &broken,
        &oct.take(),
        &json!("text"),
        &json!({"d": "eA"}),
    ] {
        let err = EnterprisePrivateKey::from_jwk(jwk).unwrap_err();
        assert!(matches!(err, McpError::Config(_)), "{err:?}");
        assert!(!shown(&err.to_string(), jwk), "{err}");
        assert!(!err.to_string().contains("c2VjcmV0"));
    }
    for pem in [
        keys["sec1Pem"].as_str().unwrap(),
        keys["rsaPkcs1Pem"].as_str().unwrap(),
        "-----BEGIN PRIVATE KEY-----\n!!\n-----END PRIVATE KEY-----",
        "x",
    ] {
        let err = EnterprisePrivateKey::from_pkcs8_pem(pem).unwrap_err();
        assert!(matches!(err, McpError::Config(_)), "{err:?}");
        assert!(err.to_string().len() < 200, "nothing of the key's text");
    }
    // Any PEM: an encrypted key, a public key, a label swapped for another kind's, garbage.
    let swapped = keys["rsaPkcs1Pem"]
        .as_str()
        .unwrap()
        .replace("RSA PRIVATE KEY", "EC PRIVATE KEY");
    let relabelled = keys["sec1Pem"]
        .as_str()
        .unwrap()
        .replace("EC PRIVATE KEY", "RSA PRIVATE KEY");
    for pem in [
        keys["encryptedPem"].as_str().unwrap(),
        keys["publicPem"].as_str().unwrap(),
        swapped.as_str(),
        relabelled.as_str(),
        "-----BEGIN EC PRIVATE KEY-----\n!!\n-----END EC PRIVATE KEY-----",
        "x",
    ] {
        let err = EnterprisePrivateKey::from_pem(pem).unwrap_err();
        assert!(matches!(err, McpError::Config(_)), "{err:?}");
        assert!(err.to_string().len() < 200, "nothing of the key's text");
    }

    // A key that was taken: nothing of it in `Debug`, and its private members are what the
    // provider strikes out of errors and logs.
    for (jwk, kind) in [
        (&keys["p256"], "EC P-256"),
        (&keys["p521"], "EC P-521"),
        (&keys["rsa"], "RSA"),
    ] {
        let key = EnterprisePrivateKey::from_jwk(jwk).unwrap();
        let printed = format!("{key:?}");
        assert_eq!(printed, format!("EnterprisePrivateKey({kind})"));
        let mut secrets = key.secrets();
        secrets.sort();
        let mut expected = private(jwk);
        expected.sort();
        assert_eq!(secrets, expected);
        assert!(!secrets.is_empty());
    }
    let pem = keys["p256Pem"].as_str().unwrap();
    let key = EnterprisePrivateKey::from_pkcs8_pem(pem).unwrap();
    let body: String = pem.lines().filter(|l| !l.starts_with("-----")).collect();
    assert!(key.secrets().contains(&body) && key.secrets().contains(&pem.to_string()));
}

/// A server that says a held key's private member back (none can know it; a broken or hostile
/// one might, from a key it was given elsewhere): the provider strikes it out of its errors and
/// its log, on both hops.
#[tokio::test(flavor = "multi_thread")]
async fn guard_enterprise_key_private_members_are_struck_out_of_the_providers_errors_and_log() {
    let keys = generated_keys();
    let (idp_d, as_d) = (
        keys["p256"]["d"].as_str().unwrap().to_string(),
        keys["rsa"]["d"].as_str().unwrap().to_string(),
    );
    let base: Arc<Mutex<String>> = Arc::default();
    let refuse_at: Arc<Mutex<&'static str>> = Arc::new(Mutex::new("idp"));
    let (at, which, (d1, d2)) = (
        base.clone(),
        refuse_at.clone(),
        (idp_d.clone(), as_d.clone()),
    );
    let f = fake(move |req| {
        let base = at.lock().unwrap().clone();
        let refuse = *which.lock().unwrap();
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
        } else if req.path == "/idp" && refuse == "idp" {
            Resp::Json(
                400,
                json!({"error": "invalid_client", "error_description": format!("key {d1} refused")}),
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
            Resp::Json(
                400,
                json!({"error": "invalid_client", "error_description": format!("key {d2} refused")}),
            )
        } else {
            Resp::Status(404, vec![])
        }
    })
    .await;
    *base.lock().unwrap() = f.url.clone();
    let lines: Arc<Mutex<Vec<String>>> = Arc::default();
    let make = |url: &str| {
        let sink = lines.clone();
        let credential = |jwk: &Value, algorithm: &str| EnterpriseClientCredential {
            client_auth_method: Some(EnterpriseClientAuthMethod::PrivateKeyJwt),
            signer: Some(Arc::new(EnterprisePrivateKey::from_jwk(jwk).unwrap())),
            algorithm: Some(algorithm.into()),
            ..Default::default()
        };
        McpEnterpriseOAuthProvider::new(McpEnterpriseOAuthOptions {
            server_url: format!("{url}/mcp"),
            client_id: "c".into(),
            credential: credential(&keys["rsa"], "RS256"),
            idp: EnterpriseIdpOptions {
                token_endpoint: format!("{url}/idp"),
                issuer: Some(url.to_string()),
                client_id: "c".into(),
                credential: credential(&keys["p256"], "ES256"),
            },
            get_id_token: Arc::new(|| Box::pin(async { Ok("the-id-token".to_string()) })),
            expected_issuer: Some(url.to_string()),
            scope: None,
            storage: None,
            expiry_skew_seconds: 30,
            on_log: Some(Arc::new(move |_: &str, m: &str| {
                sink.lock().unwrap().push(m.to_string())
            })),
            now: None,
        })
        .unwrap()
    };
    // Hop 1: the IdP says the IdP key's `d` back.
    let p = make(&f.url);
    let err = p
        .authorize(&mcp_http_client(), None, None, None)
        .await
        .unwrap_err();
    let said = format!("{err} {err:?}");
    assert!(
        said.contains("Enterprise IdP token exchange failed"),
        "{said}"
    );
    assert!(
        !said.contains(&idp_d),
        "the IdP key's d is in the error: {said}"
    );
    // Hop 2: the authorization server says the client key's `d` back.
    *refuse_at.lock().unwrap() = "as";
    let p = make(&f.url);
    let err = p
        .authorize(&mcp_http_client(), None, None, None)
        .await
        .unwrap_err();
    let said = format!("{err} {err:?}");
    assert!(
        !said.contains(&as_d),
        "the client key's d is in the error: {said}"
    );
    let logged = lines.lock().unwrap().join("\n");
    assert!(logged.contains("[redacted]"), "{logged}");
    for d in [&idp_d, &as_d] {
        assert!(
            !logged.contains(d.as_str()),
            "a key's d is in the log: {logged}"
        );
    }
}

/// Both hops of enterprise authorization with keys HELD HERE: the test servers check each
/// assertion's signature against the public key and its claims.
#[tokio::test(flavor = "multi_thread")]
async fn enterprise_both_hops_with_private_jwks_held_by_the_provider() {
    let s = Arc::new(LocalMcp::enterprise(
        json!({"clientAuth": "private_key_jwt", "protocol": "legacy"}),
    ));
    let (idp, auth_server) = (&s.info["idp"], &s.info["as"]);
    let text = |v: &Value, key: &str| v[key].as_str().map(str::to_string);
    let credential = |of: &Value| EnterpriseClientCredential {
        client_auth_method: Some(EnterpriseClientAuthMethod::PrivateKeyJwt),
        signer: Some(Arc::new(
            EnterprisePrivateKey::from_jwk(&of["privateJwk"]).unwrap(),
        )),
        key_id: text(of, "keyId"),
        algorithm: text(of, "algorithm"),
        ..Default::default()
    };
    let source = s.clone();
    let get_id_token: EnterpriseIdTokenSource = Arc::new(move || {
        let token = source.send(json!({"cmd": "idToken"}))["idToken"]
            .as_str()
            .unwrap()
            .to_string();
        Box::pin(async move { Ok(token) })
    });
    let server_url = s.info["mcp"]["url"].as_str().unwrap().to_string();
    let provider = McpEnterpriseOAuthProvider::new(McpEnterpriseOAuthOptions {
        server_url: server_url.clone(),
        client_id: text(auth_server, "clientId").unwrap(),
        credential: credential(auth_server),
        idp: EnterpriseIdpOptions {
            token_endpoint: text(idp, "tokenEndpoint").unwrap(),
            issuer: text(idp, "issuer"),
            client_id: text(idp, "clientId").unwrap(),
            credential: credential(idp),
        },
        get_id_token,
        expected_issuer: text(auth_server, "issuer"),
        scope: None,
        storage: None,
        expiry_skew_seconds: 30,
        on_log: None,
        now: None,
    })
    .unwrap();
    let mut cfg = McpHttpServerConfig::new(server_url);
    cfg.auth = Some(McpAuth::Enterprise(Arc::new(provider)));
    let c = connect_mcp_http(
        IndexMap::from([("corp".to_string(), cfg)]),
        ConnectMcpOptions::default(),
    )
    .await;
    assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
    assert_eq!(
        call_tool(&c, "corp__echo", json!({"text": "jwk"}))
            .await
            .unwrap(),
        json!("echo:jwk")
    );
    let state = s.state();
    assert_eq!(state["exchanges"][0]["authMethod"], "assertion");
    assert_eq!(state["tokenRequests"][0]["authMethod"], "assertion");
    c.close().await;
}

// ── `mcp_servers` in the agent's config ──

fn stdio_server(env: &[(&str, String)]) -> McpServerConfig {
    let script = format!("{}/tests/helpers/stdio_mcp.mjs", env!("CARGO_MANIFEST_DIR"));
    let mut cfg = McpStdioServerConfig::new("node", [script]);
    cfg.env = Some(
        env.iter()
            .map(|(k, v)| (k.to_string(), v.clone()))
            .collect(),
    );
    cfg.into()
}

fn agent_config() -> AgentConfig {
    // No model call is made here: the endpoint is never reached.
    AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "m")
            .base_url("http://127.0.0.1:9/v1")
            .api_key("test"),
    )
}

fn alive(pid: u32) -> bool {
    match std::fs::read_to_string(format!("/proc/{pid}/stat")) {
        Ok(stat) => stat
            .rsplit(')')
            .next()
            .is_some_and(|rest| !rest.trim_start().starts_with('Z')),
        Err(_) => false,
    }
}

async fn gone_within(pid: u32, ms: u64) -> bool {
    let until = Instant::now() + Duration::from_millis(ms);
    while Instant::now() < until && alive(pid) {
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    !alive(pid)
}

fn started(path: &std::path::Path) -> Vec<u32> {
    std::fs::read_to_string(path)
        .unwrap_or_default()
        .lines()
        .filter_map(|l| l.strip_prefix("start ")?.parse().ok())
        .collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn the_agent_connects_its_mcp_servers_mounts_their_tools_and_closes_them() {
    let http = LocalMcp::start(json!({}));
    let starts = scratch("agent").join("starts");
    let mut config = agent_config();
    config.mcp_servers = IndexMap::from([
        (
            "local".to_string(),
            stdio_server(&[("STDIO_STARTS", starts.display().to_string())]),
        ),
        (
            "remote".to_string(),
            McpHttpServerConfig::new(http.url()).into(),
        ),
        (
            "down".to_string(),
            McpStdioServerConfig::new("no-such-mcp-server-binary", Vec::<String>::new()).into(),
        ),
    ]);
    let agent = create_agent(config).await.unwrap();
    let results = agent.mcp_results();
    let outcome: Vec<(&str, bool)> = results
        .iter()
        .map(|r| (r.name.as_str(), r.connected))
        .collect();
    assert_eq!(
        outcome,
        [("local", true), ("remote", true), ("down", false)]
    );
    let names = agent.tool_names();
    assert!(names.contains(&"local__echo".to_string()), "{names:?}");
    assert!(names.contains(&"remote__echo".to_string()), "{names:?}");
    let mcp = agent.mcp().expect("the agent's connection");
    assert_eq!(
        call_tool(&mcp, "local__echo", json!({"text": "hi"}))
            .await
            .unwrap(),
        json!("hi")
    );
    let pid = mcp.stdio_pid("local").unwrap();
    assert_eq!(started(&starts), vec![pid], "one process, the agent's own");
    assert!(alive(pid));
    agent.close().await;
    assert!(!alive(pid), "closed with the agent");
    agent.close().await;

    // An agent without servers has nothing to close and reports none.
    let plain = create_agent(agent_config()).await.unwrap();
    assert!(plain.mcp_results().is_empty() && plain.mcp().is_none());
    plain.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guard_agent_mcp_a_config_that_is_refused_leaves_no_server_process_behind() {
    // A host's own tool under a mounted server's key: refused, and the process it started for
    // the listing is ended.
    let starts = scratch("clash").join("starts");
    let mut config = agent_config();
    config.mcp_servers = IndexMap::from([(
        "local".to_string(),
        stdio_server(&[
            ("STDIO_STARTS", starts.display().to_string()),
            ("STDIO_STUBBORN", "1".to_string()),
        ]),
    )]);
    config.tools.insert(
        "local__echo".to_string(),
        dudko_agent::define_tool("the host's own", json!({"type": "object"}), |_, _| async {
            Ok(json!("host"))
        }),
    );
    let err = create_agent(config).await.unwrap_err();
    assert_eq!(
        err.to_string(),
        "Native tool \"local__echo\" collides with an MCP-registered tool of the same name"
    );
    let pids = started(&starts);
    assert_eq!(pids.len(), 1);
    assert!(
        gone_within(pids[0], 500).await,
        "the refused agent's server is ended"
    );

    // `fail_on_no_tools`: servers were named and none connected.
    let mut config = agent_config();
    config.fail_on_no_tools = true;
    config.mcp_servers = IndexMap::from([(
        "down".to_string(),
        McpStdioServerConfig::new("no-such-mcp-server-binary", Vec::<String>::new()).into(),
    )]);
    let err = create_agent(config).await.unwrap_err().to_string();
    assert!(
        err.starts_with("All 1 configured MCP server(s) failed to connect [down: could not start"),
        "{err}"
    );
    // Without the flag the agent starts with no tools, and says why through `mcp_results`.
    let mut config = agent_config();
    config.mcp_servers = IndexMap::from([(
        "down".to_string(),
        McpStdioServerConfig::new("no-such-mcp-server-binary", Vec::<String>::new()).into(),
    )]);
    let agent = create_agent(config).await.unwrap();
    assert!(!agent.mcp_results()[0].connected);

    // A dropped agent ends its servers too.
    let starts = scratch("dropped").join("starts");
    let mut config = agent_config();
    config.mcp_servers = IndexMap::from([(
        "local".to_string(),
        stdio_server(&[
            ("STDIO_STARTS", starts.display().to_string()),
            ("STDIO_STUBBORN", "1".to_string()),
        ]),
    )]);
    let agent = create_agent(config).await.unwrap();
    let pid = started(&starts)[0];
    assert!(alive(pid));
    drop(agent);
    assert!(
        gone_within(pid, 3000).await,
        "the process outlived its agent"
    );
}
