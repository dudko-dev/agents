//! Amazon Bedrock's AWS credential sources (`providers::aws_credentials`): a shared profile's
//! keys, IAM Identity Center (SSO) through the AWS CLI's token cache, a container's endpoint,
//! EC2's instance metadata (IMDSv2), the default chain and the cache, and the guards that keep a
//! secret, a session token, an SSO token and a container token out of URLs, errors and logs.
//! Every endpoint is a loopback stand-in; every key is a made-up marker, never a real one.

mod common;

use common::{Reply, Seen, serve_with};
use dudko_agent::llm::model::{CallOptions, LanguageModel, ModelMessage};
use dudko_agent::providers::aws_credentials::{
    AwsCredentialProvider, CachedCredentials, ContainerCredentials, CredentialChain, EnvReader,
    InstanceMetadataCredentials, ProfileCredentials, ProvidedCredentials, parse_aws_ini,
    parse_time,
};
use dudko_agent::providers::bedrock::bedrock_auth_of;
use dudko_agent::providers::registry::call_provider_options;
use dudko_agent::{AwsCredentials, BedrockAuth, BedrockModel, ProviderModelSpec};
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const SECRET: &str = "SECRET-MARKER-never-printed";
const SESSION: &str = "SESSION-MARKER-token";
const SSO_TOKEN: &str = "SSO-TOKEN-MARKER";
const CONTAINER_TOKEN: &str = "CONTAINER-TOKEN-MARKER";

fn env_of(pairs: &[(&str, String)]) -> EnvReader {
    let map: HashMap<String, String> = pairs
        .iter()
        .map(|(k, v)| (k.to_string(), v.clone()))
        .collect();
    Arc::new(move |k| map.get(k).cloned())
}

fn home(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("aws-creds-{tag}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(dir.join(".aws/sso/cache")).unwrap();
    dir
}

fn write(path: PathBuf, text: &str) {
    std::fs::write(path, text).unwrap();
}

fn sha1_hex(s: &str) -> String {
    ring::digest::digest(&ring::digest::SHA1_FOR_LEGACY_USE_ONLY, s.as_bytes())
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn iso(at: SystemTime) -> String {
    // Whole seconds since the epoch, back to a civil date (the inverse of `parse_time`).
    let secs = at.duration_since(UNIX_EPOCH).unwrap().as_secs() as i64;
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60
    )
}

fn everything(seen: &[Seen]) -> String {
    seen.iter()
        .map(|s| {
            format!(
                "{} {:?} {}",
                s.path,
                s.headers,
                String::from_utf8_lossy(&s.raw)
            )
        })
        .collect()
}

async fn err_of(p: &dyn AwsCredentialProvider) -> String {
    let e = p.provide().await.unwrap_err();
    format!("{e} {e:?}")
}

#[test]
fn moments_and_ini_files_are_read() {
    let at = parse_time("2026-12-17T21:30:05Z").unwrap();
    assert_eq!(iso(at), "2026-12-17T21:30:05Z");
    for t in [
        "2026-12-17T21:30:05.123Z",
        "2026-12-17T21:30:05UTC",
        "2026-12-17T21:30:05+00:00",
    ] {
        assert_eq!(parse_time(t), Some(at), "{t}");
    }
    for bad in [
        "2026-13-01T00:00:00Z",
        "2026-12-17 21:30:05Z",
        "2026-12-17T21:30:05+02:00",
        "",
    ] {
        assert_eq!(parse_time(bad), None, "{bad}");
    }
    let ini = parse_aws_ini(
        "# comment\n[default]\naws_access_key_id = AKID ; note\n\n[profile  dev]\nRegion=eu-west-1\n",
    );
    assert_eq!(ini["default"]["aws_access_key_id"], "AKID");
    assert_eq!(ini["profile dev"]["region"], "eu-west-1");
}

#[tokio::test]
async fn a_profile_gives_its_keys_from_either_file() {
    let h = home("keys");
    write(
        h.join(".aws/credentials"),
        &format!(
            "[default]\naws_access_key_id = AKIDDEFAULT\naws_secret_access_key = {SECRET}\n\n[work]\naws_access_key_id = AKIDWORK\naws_secret_access_key = {SECRET}\naws_session_token = {SESSION}\n"
        ),
    );
    write(
        h.join(".aws/config"),
        &format!("[profile cfg]\naws_access_key_id = AKIDCFG\naws_secret_access_key = {SECRET}\n"),
    );
    let env = env_of(&[("HOME", h.display().to_string())]);
    let of = |p: Option<&str>| ProfileCredentials::new(env.clone(), p.map(str::to_string));
    assert_eq!(
        of(None).provide().await.unwrap().credentials.access_key_id,
        "AKIDDEFAULT"
    );
    let work = of(Some("work")).provide().await.unwrap();
    assert_eq!(work.credentials.access_key_id, "AKIDWORK");
    assert_eq!(work.credentials.session_token.as_deref(), Some(SESSION));
    assert!(work.expires_at.is_none());
    assert_eq!(
        of(Some("cfg"))
            .provide()
            .await
            .unwrap()
            .credentials
            .access_key_id,
        "AKIDCFG"
    );
    // AWS_PROFILE names the profile when the option does not.
    let by_env = env_of(&[
        ("HOME", h.display().to_string()),
        ("AWS_PROFILE", "work".into()),
    ]);
    assert_eq!(
        ProfileCredentials::new(by_env, None)
            .provide()
            .await
            .unwrap()
            .credentials
            .access_key_id,
        "AKIDWORK"
    );
    let missing = err_of(&of(Some("nope"))).await;
    assert!(missing.contains("no such profile"), "{missing}");
    // The files can be elsewhere.
    let other = home("elsewhere");
    write(
        other.join("creds.ini"),
        &format!("[default]\naws_access_key_id = AKIDFILE\naws_secret_access_key = {SECRET}\n"),
    );
    let moved = env_of(&[(
        "AWS_SHARED_CREDENTIALS_FILE",
        other.join("creds.ini").display().to_string(),
    )]);
    assert_eq!(
        ProfileCredentials::new(moved, None)
            .provide()
            .await
            .unwrap()
            .credentials
            .access_key_id,
        "AKIDFILE"
    );
}

#[tokio::test]
async fn guard_a_profile_that_would_run_a_program_or_need_sts_is_refused_by_name() {
    let h = home("refused");
    let marker = h.join("ran");
    write(
        h.join(".aws/config"),
        &format!(
            "[profile proc]\ncredential_process = touch {}\n\n[profile role]\nrole_arn = arn:aws:iam::123456789012:role/x\nsource_profile = default\n\n[profile web]\nweb_identity_token_file = /tmp/t\nrole_arn = arn:aws:iam::123456789012:role/x\n\n[profile empty]\nregion = us-east-1\n",
            marker.display()
        ),
    );
    let env = env_of(&[("HOME", h.display().to_string())]);
    for (profile, words) in [
        ("proc", "credential_process is not run"),
        ("role", "role_arn"),
        ("web", "STS"),
        ("empty", "neither keys"),
    ] {
        let e = err_of(&ProfileCredentials::new(env.clone(), Some(profile.into()))).await;
        assert!(e.contains(words), "{profile}: {e}");
    }
    assert!(!marker.exists(), "a credential_process was run");
}

fn sso_home(tag: &str, expires: SystemTime, legacy: bool) -> PathBuf {
    let h = home(tag);
    if legacy {
        write(
            h.join(".aws/config"),
            "[profile sso]\nsso_start_url = https://example.awsapps.com/start\nsso_region = eu-west-1\nsso_account_id = 123456789012\nsso_role_name = Reader\n",
        );
    } else {
        write(
            h.join(".aws/config"),
            "[profile sso]\nsso_session = corp\nsso_account_id = 123456789012\nsso_role_name = Reader\n\n[sso-session corp]\nsso_start_url = https://example.awsapps.com/start\nsso_region = eu-west-1\n",
        );
    }
    let key = if legacy {
        "https://example.awsapps.com/start"
    } else {
        "corp"
    };
    write(
        h.join(".aws/sso/cache")
            .join(format!("{}.json", sha1_hex(key))),
        &json!({"accessToken": SSO_TOKEN, "expiresAt": iso(expires)}).to_string(),
    );
    h
}

fn sso_answer(expiration_ms: u64) -> Reply {
    Reply::json(
        200,
        json!({"roleCredentials": {"accessKeyId": "AKIDSSO", "secretAccessKey": SECRET,
                                   "sessionToken": SESSION, "expiration": expiration_ms}}),
    )
}

#[tokio::test]
async fn guard_sso_sends_its_token_in_a_header_only_and_gives_the_roles_credentials() {
    let later = SystemTime::now() + Duration::from_secs(3600);
    let ms = later.duration_since(UNIX_EPOCH).unwrap().as_millis() as u64;
    for legacy in [false, true] {
        let server = serve_with(move |_, _| sso_answer(ms)).await;
        let h = sso_home("sso", later, legacy);
        let env = env_of(&[
            ("HOME", h.display().to_string()),
            ("AWS_ENDPOINT_URL_SSO", server.url.clone()),
        ]);
        let c = ProfileCredentials::new(env, Some("sso".into()))
            .provide()
            .await
            .unwrap();
        assert_eq!(c.credentials.access_key_id, "AKIDSSO");
        assert_eq!(c.credentials.session_token.as_deref(), Some(SESSION));
        assert!(c.expires_at.is_some_and(|at| at > SystemTime::now()));
        let seen = server.requests();
        assert_eq!(seen.len(), 1);
        assert_eq!(seen[0].method, "GET");
        assert!(
            seen[0].path.starts_with("/federation/credentials?")
                && seen[0].path.contains("role_name=Reader")
                && seen[0].path.contains("account_id=123456789012"),
            "{}",
            seen[0].path
        );
        assert!(
            !seen[0].path.contains(SSO_TOKEN),
            "the token went into the URL"
        );
        assert_eq!(seen[0].header("x-amz-sso_bearer_token"), Some(SSO_TOKEN));
    }
}

#[tokio::test]
async fn guard_an_expired_or_missing_sso_token_sends_nothing() {
    let server = serve_with(|_, _| sso_answer(0)).await;
    let h = sso_home(
        "expired",
        SystemTime::now() - Duration::from_secs(60),
        false,
    );
    let env = env_of(&[
        ("HOME", h.display().to_string()),
        ("AWS_ENDPOINT_URL_SSO", server.url.clone()),
    ]);
    let e = err_of(&ProfileCredentials::new(env, Some("sso".into()))).await;
    assert!(e.contains("expired") && e.contains("aws sso login"), "{e}");
    let h = sso_home(
        "missing",
        SystemTime::now() + Duration::from_secs(600),
        false,
    );
    std::fs::remove_dir_all(h.join(".aws/sso/cache")).unwrap();
    let env = env_of(&[
        ("HOME", h.display().to_string()),
        ("AWS_ENDPOINT_URL_SSO", server.url.clone()),
    ]);
    let e = err_of(&ProfileCredentials::new(env, Some("sso".into()))).await;
    assert!(e.contains("no cached SSO token"), "{e}");
    assert_eq!(server.requests().len(), 0);
}

#[tokio::test]
async fn guard_an_sso_token_goes_to_https_or_loopback_only() {
    let h = sso_home(
        "endpoint",
        SystemTime::now() + Duration::from_secs(600),
        false,
    );
    for bad in [
        "http://example.com",
        "http://10.0.0.1:8080",
        "ftp://127.0.0.1",
        "https://user:pass@example.com",
        "not a url",
    ] {
        let env = env_of(&[
            ("HOME", h.display().to_string()),
            ("AWS_ENDPOINT_URL_SSO", bad.into()),
        ]);
        let e = err_of(&ProfileCredentials::new(env, Some("sso".into()))).await;
        assert!(e.contains("AWS_ENDPOINT_URL_SSO"), "{bad}: {e}");
        assert!(!e.contains(SSO_TOKEN), "{e}");
    }
    // A region that is not a name never makes a host.
    write(
        h.join(".aws/config"),
        "[profile sso]\nsso_session = corp\nsso_account_id = 1\nsso_role_name = R\n\n[sso-session corp]\nsso_start_url = https://example.awsapps.com/start\nsso_region = evil.com/x?\n",
    );
    let env = env_of(&[("HOME", h.display().to_string())]);
    let e = err_of(&ProfileCredentials::new(env, Some("sso".into()))).await;
    assert!(e.contains("not a region name"), "{e}");
}

fn container_answer() -> Reply {
    Reply::json(
        200,
        json!({"AccessKeyId": "AKIDCONTAINER", "SecretAccessKey": SECRET, "Token": SESSION,
               "Expiration": iso(SystemTime::now() + Duration::from_secs(3600))}),
    )
}

#[tokio::test]
async fn guard_a_container_token_goes_in_the_authorization_header() {
    let server = serve_with(|_, _| container_answer()).await;
    let h = home("container");
    write(h.join("token"), &format!("{CONTAINER_TOKEN}\n"));
    let env = env_of(&[
        (
            "AWS_CONTAINER_CREDENTIALS_FULL_URI",
            format!("{}/v2/credentials/x", server.url),
        ),
        (
            "AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE",
            h.join("token").display().to_string(),
        ),
    ]);
    let c = ContainerCredentials::new(env).provide().await.unwrap();
    assert_eq!(c.credentials.access_key_id, "AKIDCONTAINER");
    assert!(c.expires_at.is_some());
    let seen = server.requests();
    assert_eq!(seen[0].path, "/v2/credentials/x");
    assert_eq!(seen[0].header("authorization"), Some(CONTAINER_TOKEN));
    // The token in the variable, when there is no file.
    let env = env_of(&[
        (
            "AWS_CONTAINER_CREDENTIALS_FULL_URI",
            format!("{}/c", server.url),
        ),
        ("AWS_CONTAINER_AUTHORIZATION_TOKEN", CONTAINER_TOKEN.into()),
    ]);
    ContainerCredentials::new(env).provide().await.unwrap();
    assert_eq!(
        server.requests()[1].header("authorization"),
        Some(CONTAINER_TOKEN)
    );
}

#[tokio::test]
async fn guard_a_container_endpoint_is_one_the_sdk_allows() {
    for bad in [
        "http://example.com/creds",
        "http://10.0.0.1/creds",
        "http://169.254.169.254/latest",
        "ftp://127.0.0.1/creds",
        "http://user:pass@127.0.0.1/creds",
    ] {
        let env = env_of(&[
            ("AWS_CONTAINER_CREDENTIALS_FULL_URI", bad.into()),
            ("AWS_CONTAINER_AUTHORIZATION_TOKEN", CONTAINER_TOKEN.into()),
        ]);
        let e = err_of(&ContainerCredentials::new(env)).await;
        assert!(e.contains("full URI"), "{bad}: {e}");
        assert!(!e.contains(CONTAINER_TOKEN), "{e}");
    }
    let server = serve_with(|_, _| container_answer()).await;
    let env = env_of(&[
        (
            "AWS_CONTAINER_CREDENTIALS_FULL_URI",
            format!("{}/c", server.url),
        ),
        (
            "AWS_CONTAINER_AUTHORIZATION_TOKEN",
            format!("{CONTAINER_TOKEN}\r\nx-evil: 1"),
        ),
    ]);
    let e = err_of(&ContainerCredentials::new(env)).await;
    assert!(e.contains("line break"), "{e}");
    assert_eq!(server.requests().len(), 0);
    let env = env_of(&[("AWS_CONTAINER_CREDENTIALS_RELATIVE_URI", "creds".into())]);
    assert!(
        err_of(&ContainerCredentials::new(env))
            .await
            .contains("must start with /")
    );
}

#[tokio::test]
async fn guard_a_credentials_endpoint_is_followed_nowhere_and_bounded() {
    // A redirect is an error, not a second request.
    let server = serve_with(|_, _| {
        let mut r = Reply::json(302, json!({}));
        r.headers.push(("location".into(), "/elsewhere".into()));
        r
    })
    .await;
    let env = env_of(&[(
        "AWS_CONTAINER_CREDENTIALS_FULL_URI",
        format!("{}/c", server.url),
    )]);
    let e = err_of(&ContainerCredentials::new(env)).await;
    assert!(e.contains("302"), "{e}");
    assert_eq!(server.requests().len(), 1);
    // An error's text is the endpoint's: the status only.
    let server =
        serve_with(|_, _| Reply::json(500, json!({"message": format!("echo {CONTAINER_TOKEN}")})))
            .await;
    let env = env_of(&[
        (
            "AWS_CONTAINER_CREDENTIALS_FULL_URI",
            format!("{}/c", server.url),
        ),
        ("AWS_CONTAINER_AUTHORIZATION_TOKEN", CONTAINER_TOKEN.into()),
    ]);
    let e = err_of(&ContainerCredentials::new(env)).await;
    assert!(
        e.contains("500") && !e.contains("echo") && !e.contains(CONTAINER_TOKEN),
        "{e}"
    );
    // An answer past the cap is refused while it is read.
    let server = serve_with(|_, _| {
        let mut r = Reply::json(200, json!({}));
        r.body = "x".repeat(70 * 1024);
        r
    })
    .await;
    let env = env_of(&[(
        "AWS_CONTAINER_CREDENTIALS_FULL_URI",
        format!("{}/c", server.url),
    )]);
    assert!(
        err_of(&ContainerCredentials::new(env))
            .await
            .contains("larger than")
    );
    // An endpoint that never answers is given up on.
    let server = serve_with(|_, _| Reply::hang()).await;
    let env = env_of(&[(
        "AWS_CONTAINER_CREDENTIALS_FULL_URI",
        format!("{}/c", server.url),
    )]);
    let started = std::time::Instant::now();
    assert!(
        err_of(&ContainerCredentials::new(env))
            .await
            .contains("timeout")
    );
    assert!(started.elapsed() < Duration::from_secs(10));
}

fn imds(seen: &Seen, put_status: u16) -> Reply {
    match (seen.method.as_str(), seen.path.as_str()) {
        ("PUT", "/latest/api/token") if put_status == 200 => {
            let mut r = Reply::json(200, json!({}));
            r.content_type = "text/plain".into();
            r.body = "IMDS-SESSION".into();
            r
        }
        ("PUT", _) => Reply::json(put_status, json!({})),
        ("GET", "/latest/meta-data/iam/security-credentials/") => {
            let mut r = Reply::json(200, json!({}));
            r.content_type = "text/plain".into();
            r.body = "my-role\n".into();
            r
        }
        ("GET", "/latest/meta-data/iam/security-credentials/my-role") => Reply::json(
            200,
            json!({"Code": "Success", "AccessKeyId": "AKIDIMDS", "SecretAccessKey": SECRET,
                   "Token": SESSION, "Expiration": iso(SystemTime::now() + Duration::from_secs(3600))}),
        ),
        _ => Reply::json(404, json!({})),
    }
}

#[tokio::test]
async fn guard_instance_metadata_is_imdsv2_only() {
    let server = serve_with(|_, seen| imds(seen, 200)).await;
    let env = env_of(&[("AWS_EC2_METADATA_SERVICE_ENDPOINT", server.url.clone())]);
    let c = InstanceMetadataCredentials::new(env)
        .provide()
        .await
        .unwrap();
    assert_eq!(c.credentials.access_key_id, "AKIDIMDS");
    let seen = server.requests();
    assert_eq!(seen.len(), 3);
    assert_eq!(
        seen[0].header("x-aws-ec2-metadata-token-ttl-seconds"),
        Some("21600")
    );
    for s in &seen[1..] {
        assert_eq!(s.header("x-aws-ec2-metadata-token"), Some("IMDS-SESSION"));
    }
    // No session token: no v1 read follows.
    let server = serve_with(|_, seen| imds(seen, 403)).await;
    let env = env_of(&[("AWS_EC2_METADATA_SERVICE_ENDPOINT", server.url.clone())]);
    assert!(
        err_of(&InstanceMetadataCredentials::new(env))
            .await
            .contains("403")
    );
    assert_eq!(server.requests().len(), 1);
    // Switched off: nothing is asked.
    let env = env_of(&[
        ("AWS_EC2_METADATA_SERVICE_ENDPOINT", server.url.clone()),
        ("AWS_EC2_METADATA_DISABLED", "true".into()),
    ]);
    assert!(
        err_of(&InstanceMetadataCredentials::new(env))
            .await
            .contains("DISABLED")
    );
    assert_eq!(server.requests().len(), 1);
}

struct Counting {
    calls: AtomicU32,
    lasts: Duration,
}

#[async_trait::async_trait]
impl AwsCredentialProvider for Counting {
    async fn provide(&self) -> dudko_agent::Result<ProvidedCredentials> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        Ok(ProvidedCredentials {
            credentials: AwsCredentials {
                access_key_id: "AKIDCOUNT".into(),
                secret_access_key: SECRET.into(),
                session_token: None,
            },
            expires_at: Some(SystemTime::now() + self.lasts),
        })
    }
}

#[tokio::test]
async fn the_cache_asks_again_only_near_the_expiry() {
    for (lasts, expected) in [
        (Duration::from_secs(3600), 1),
        (Duration::from_secs(120), 3),
    ] {
        let inner = Arc::new(Counting {
            calls: AtomicU32::new(0),
            lasts,
        });
        let cached = CachedCredentials::new(inner.clone());
        for _ in 0..3 {
            cached.provide().await.unwrap();
        }
        assert_eq!(inner.calls.load(Ordering::SeqCst), expected, "{lasts:?}");
    }
}

#[tokio::test]
async fn the_chain_asks_in_the_sdks_order_and_says_why_it_found_nothing() {
    let h = home("chain");
    write(
        h.join(".aws/credentials"),
        &format!("[default]\naws_access_key_id = AKIDPROFILE\naws_secret_access_key = {SECRET}\n"),
    );
    let env = env_of(&[
        ("HOME", h.display().to_string()),
        ("AWS_ACCESS_KEY_ID", "AKIDENV".into()),
        ("AWS_SECRET_ACCESS_KEY", SECRET.into()),
    ]);
    let id = |e: EnvReader| async move {
        CredentialChain::new(e, None)
            .provide()
            .await
            .map(|c| c.credentials.access_key_id)
    };
    assert_eq!(id(env).await.unwrap(), "AKIDENV");
    let env = env_of(&[("HOME", h.display().to_string())]);
    assert_eq!(id(env).await.unwrap(), "AKIDPROFILE");
    let server = serve_with(|_, _| container_answer()).await;
    let env = env_of(&[
        ("HOME", home("empty").display().to_string()),
        (
            "AWS_CONTAINER_CREDENTIALS_FULL_URI",
            format!("{}/c", server.url),
        ),
    ]);
    assert_eq!(id(env).await.unwrap(), "AKIDCONTAINER");
    let server = serve_with(|_, seen| imds(seen, 200)).await;
    let env = env_of(&[
        ("HOME", home("empty").display().to_string()),
        ("AWS_EC2_METADATA_SERVICE_ENDPOINT", server.url.clone()),
    ]);
    assert_eq!(id(env).await.unwrap(), "AKIDIMDS");
    let env = env_of(&[
        ("HOME", home("empty").display().to_string()),
        ("AWS_EC2_METADATA_DISABLED", "true".into()),
    ]);
    let e = id(env).await.unwrap_err().to_string();
    assert!(e.contains("no credentials"), "{e}");
}

#[tokio::test]
async fn guard_a_provided_secret_is_never_printed_or_sent() {
    let h = home("model");
    write(
        h.join(".aws/credentials"),
        &format!(
            "[bedrock]\naws_access_key_id = AKIDPROFILE\naws_secret_access_key = {SECRET}\naws_session_token = {SESSION}\n"
        ),
    );
    let env = env_of(&[
        ("HOME", h.display().to_string()),
        ("AWS_REGION", "us-east-1".into()),
    ]);
    let mut options = Map::new();
    options.insert("profile".into(), json!("bedrock"));
    let (region, auth) = bedrock_auth_of(&options, None, &env).unwrap();
    assert_eq!(region, "us-east-1");
    assert!(matches!(auth, BedrockAuth::Provider(_)));
    assert_eq!(format!("{auth:?}"), "Provider");
    let server = serve_with(|_, _| {
        Reply::json(
            200,
            json!({"output": {"message": {"role": "assistant", "content": [{"text": "hi"}]}},
                   "stopReason": "end_turn", "usage": {"inputTokens": 1, "outputTokens": 1}}),
        )
    })
    .await;
    let model = BedrockModel::new("m", region, auth).base_url(&server.url);
    assert!(!format!("{model:?}").contains(SECRET));
    model
        .do_generate(CallOptions {
            messages: vec![ModelMessage::user("hi")],
            ..Default::default()
        })
        .await
        .unwrap();
    let seen = server.requests();
    assert!(
        seen[0]
            .header("authorization")
            .unwrap()
            .starts_with("AWS4-HMAC-SHA256 Credential=AKIDPROFILE/")
    );
    assert_eq!(seen[0].header("x-amz-security-token"), Some(SESSION));
    assert!(!everything(&seen).contains(SECRET), "the secret went out");
    let provided = ProfileCredentials::new(env, Some("bedrock".into()))
        .provide()
        .await
        .unwrap();
    let printed = format!("{provided:?}");
    assert!(
        !printed.contains(SECRET) && !printed.contains(SESSION),
        "{printed}"
    );
}

#[test]
fn a_spec_names_its_credential_source_and_it_never_travels_with_a_call() {
    let env = env_of(&[("AWS_REGION", "us-east-1".into())]);
    let mut options = Map::new();
    options.insert("credentialProvider".into(), json!("default"));
    let (_, auth) = bedrock_auth_of(&options, None, &env).unwrap();
    assert!(matches!(auth, BedrockAuth::Provider(_)));
    options.insert("credentialProvider".into(), json!("fromIni"));
    let e = bedrock_auth_of(&options, None, &env)
        .unwrap_err()
        .to_string();
    assert!(e.contains("takes \"default\""), "{e}");
    // AWS_PROFILE alone is a profile.
    let by_env = env_of(&[
        ("AWS_REGION", "us-east-1".into()),
        ("AWS_PROFILE", "x".into()),
    ]);
    let (_, auth) = bedrock_auth_of(&Map::new(), None, &by_env).unwrap();
    assert!(matches!(auth, BedrockAuth::Provider(_)));
    // Keys win over a profile; nothing at all is said.
    let keys = env_of(&[
        ("AWS_REGION", "us-east-1".into()),
        ("AWS_PROFILE", "x".into()),
        ("AWS_ACCESS_KEY_ID", "AKID".into()),
        ("AWS_SECRET_ACCESS_KEY", SECRET.into()),
    ]);
    assert!(matches!(
        bedrock_auth_of(&Map::new(), None, &keys).unwrap().1,
        BedrockAuth::SigV4(_)
    ));
    let e = bedrock_auth_of(&Map::new(), None, &env)
        .unwrap_err()
        .to_string();
    assert!(
        e.contains("credentialProvider: \"default\"") && e.contains("AWS_PROFILE"),
        "{e}"
    );
    let mut spec = ProviderModelSpec::new("amazon-bedrock", "m");
    spec.provider_options = serde_json::from_value::<Map<String, Value>>(json!({
        "region": "us-east-1", "profile": "p", "credentialProvider": "default", "bedrock": {"x": 1}
    }))
    .unwrap();
    let call = call_provider_options(&spec);
    assert_eq!(call.keys().collect::<Vec<_>>(), vec!["bedrock"]);
}
