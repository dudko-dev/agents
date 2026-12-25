//! Amazon Bedrock's AWS credential sources (`providers::aws_credentials`): a shared profile's
//! keys, IAM Identity Center (SSO) through the AWS CLI's token cache, a container's endpoint,
//! EC2's instance metadata (IMDSv2), the default chain and the cache, and the guards that keep a
//! secret, a session token, an SSO token and a container token out of URLs, errors and logs.
//! Every endpoint is a loopback stand-in; every key is a made-up marker, never a real one.

mod common;

use common::{Reply, Seen, serve_with};
use dudko_agent::llm::model::{CallOptions, LanguageModel, ModelMessage};
use dudko_agent::providers::aws_credentials::{
    AwsCredentialProvider, CachedCredentials, ContainerCredentials, CredentialChain,
    CredentialProcessPolicy, EnvReader, InstanceMetadataCredentials, ProfileCredentials,
    ProvidedCredentials, WebIdentityCredentials, format_time, parse_aws_ini, parse_time,
};
use dudko_agent::providers::aws_process::{split_command_line, wildcard};
use dudko_agent::providers::bedrock::{bedrock_auth_of, sign_v4};
use dudko_agent::providers::registry::call_provider_options;
use dudko_agent::{AwsCredentials, BedrockAuth, BedrockModel, ProviderModelSpec};
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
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
async fn guard_a_profile_with_a_program_is_refused_by_name_when_the_switch_is_off() {
    let h = home("refused");
    let marker = h.join("ran");
    write(
        h.join(".aws/config"),
        &format!(
            "[profile proc]\ncredential_process = /bin/sh -c 'touch {}'\n\n[profile lonely]\nrole_arn = arn:aws:iam::123456789012:role/x\n\n[profile empty]\nregion = us-east-1\n",
            marker.display()
        ),
    );
    let env = env_of(&[("HOME", h.display().to_string())]);
    for (profile, words) in [
        ("proc", "switched off"),
        ("lonely", "role_arn needs source_profile"),
        ("empty", "neither keys"),
    ] {
        let p = ProfileCredentials::new(env.clone(), Some(profile.into()))
            .with_credential_process(CredentialProcessPolicy::disabled());
        let e = err_of(&p).await;
        assert!(e.contains(words), "{profile}: {e}");
    }
    // `enabled: false` wins over an allow list that names the program.
    let p = ProfileCredentials::new(env.clone(), Some("proc".into())).with_credential_process(
        CredentialProcessPolicy {
            enabled: false,
            allow: vec!["sh **".into(), "*".into()],
            ..Default::default()
        },
    );
    assert!(err_of(&p).await.contains("switched off"));
    // Through a spec: `credentialProcess: false`.
    let env = env_of(&[
        ("HOME", h.display().to_string()),
        ("AWS_REGION", "us-east-1".into()),
    ]);
    let options = serde_json::from_value::<Map<String, Value>>(
        json!({"profile": "proc", "credentialProcess": false}),
    )
    .unwrap();
    let (_, auth) = bedrock_auth_of(&options, None, &env).unwrap();
    let BedrockAuth::Provider(p) = auth else {
        panic!("not a provider")
    };
    assert!(err_of(p.as_ref()).await.contains("switched off"));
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

/// Answers once, then every fetch fails.
struct Once {
    calls: AtomicU32,
    lasts: Duration,
}

#[async_trait::async_trait]
impl AwsCredentialProvider for Once {
    async fn provide(&self) -> dudko_agent::Result<ProvidedCredentials> {
        if self.calls.fetch_add(1, Ordering::SeqCst) > 0 {
            return Err(dudko_agent::Error::msg("the endpoint is down"));
        }
        Ok(ProvidedCredentials {
            credentials: AwsCredentials {
                access_key_id: "AKIDONCE".into(),
                secret_access_key: SECRET.into(),
                session_token: None,
            },
            expires_at: Some(SystemTime::now() + self.lasts),
        })
    }
}

#[tokio::test]
async fn the_cache_keeps_what_it_holds_until_it_expires_when_a_refresh_fails() {
    // Inside the window where it asks again, and not yet expired.
    let inner = Arc::new(Once {
        calls: AtomicU32::new(0),
        lasts: Duration::from_millis(1_500),
    });
    let cached = CachedCredentials::new(inner.clone());
    for _ in 0..3 {
        let held = cached.provide().await.unwrap();
        assert_eq!(held.credentials.access_key_id, "AKIDONCE");
    }
    assert_eq!(inner.calls.load(Ordering::SeqCst), 3, "asked each time");
    tokio::time::sleep(Duration::from_millis(1_600)).await;
    let err = cached.provide().await.unwrap_err();
    assert!(err.to_string().contains("the endpoint is down"), "{err}");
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
        "region": "us-east-1", "profile": "p", "credentialProvider": "default",
        "credentialProcess": {"enabled": true, "allow": ["aws-vault **"]}, "bedrock": {"x": 1}
    }))
    .unwrap();
    let call = call_provider_options(&spec);
    assert_eq!(call.keys().collect::<Vec<_>>(), vec!["bedrock"]);
}

// ── STS: a role from a source profile, a credential source, a web identity ──

const WEB_TOKEN: &str = "WEB-IDENTITY-TOKEN-MARKER";

fn sts_answer(akid: &str, expires: SystemTime) -> Reply {
    let mut r = Reply::json(200, json!({}));
    r.content_type = "text/xml".into();
    r.body = format!(
        "<AssumeRoleResponse xmlns=\"https://sts.amazonaws.com/doc/2011-06-15/\"><AssumeRoleResult>\
         <Credentials><AccessKeyId>{akid}</AccessKeyId><SecretAccessKey>{SECRET}</SecretAccessKey>\
         <SessionToken>{SESSION}&amp;x</SessionToken><Expiration>{}</Expiration></Credentials>\
         </AssumeRoleResult></AssumeRoleResponse>",
        iso(expires)
    );
    r
}

fn form_of(seen: &Seen) -> HashMap<String, String> {
    url::form_urlencoded::parse(&seen.raw)
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect()
}

/// The signature STS would compute for what was seen, with the given credentials.
fn signed_by(seen: &Seen, host: &str, region: &str, credentials: &AwsCredentials) -> bool {
    let date = seen.header("x-amz-date").unwrap_or_default().to_string();
    let expected = sign_v4(
        "POST",
        "/",
        "",
        &[
            ("host".into(), host.into()),
            (
                "content-type".into(),
                seen.header("content-type").unwrap_or_default().into(),
            ),
        ],
        &seen.raw,
        region,
        "sts",
        credentials,
        &date,
    );
    let auth = expected
        .iter()
        .find(|(k, _)| k == "authorization")
        .map(|(_, v)| v.as_str());
    auth.is_some() && auth == seen.header("authorization")
}

fn host_of(url: &str) -> String {
    url.trim_start_matches("http://").to_string()
}

#[tokio::test]
async fn guard_assume_role_is_signed_by_its_source_and_its_parameters_go_in_the_body() {
    let later = SystemTime::now() + Duration::from_secs(3600);
    let server = serve_with(move |_, _| sts_answer("AKIDROLE", later)).await;
    let h = home("role");
    write(
        h.join(".aws/credentials"),
        &format!("[base]\naws_access_key_id = AKIDBASE\naws_secret_access_key = {SECRET}\n"),
    );
    write(
        h.join(".aws/config"),
        "[profile role]\nrole_arn = arn:aws:iam::123456789012:role/Reader\nsource_profile = base\nexternal_id = EXT-1\nduration_seconds = 1800\nrole_session_name = my-session\nregion = eu-central-1\n",
    );
    let env = env_of(&[
        ("HOME", h.display().to_string()),
        ("AWS_ENDPOINT_URL_STS", server.url.clone()),
    ]);
    let c = ProfileCredentials::new(env, Some("role".into()))
        .with_region(Some("us-west-2".into()))
        .provide()
        .await
        .unwrap();
    assert_eq!(c.credentials.access_key_id, "AKIDROLE");
    assert_eq!(c.credentials.secret_access_key, SECRET);
    assert_eq!(
        c.credentials.session_token.as_deref(),
        Some(format!("{SESSION}&x").as_str())
    );
    assert!(c.expires_at.is_some_and(|at| at > SystemTime::now()));
    let seen = server.requests();
    assert_eq!(seen.len(), 1);
    assert_eq!(
        (seen[0].method.as_str(), seen[0].path.as_str()),
        ("POST", "/")
    );
    let form = form_of(&seen[0]);
    assert_eq!(form["Action"], "AssumeRole");
    assert_eq!(form["Version"], "2011-06-15");
    assert_eq!(form["RoleArn"], "arn:aws:iam::123456789012:role/Reader");
    assert_eq!(form["RoleSessionName"], "my-session");
    assert_eq!(form["ExternalId"], "EXT-1");
    assert_eq!(form["DurationSeconds"], "1800");
    // Signed with the source's keys, for STS in the profile's region (not the caller's).
    let auth = seen[0].header("authorization").unwrap();
    assert!(
        auth.starts_with("AWS4-HMAC-SHA256 Credential=AKIDBASE/")
            && auth.contains("/eu-central-1/sts/aws4_request"),
        "{auth}"
    );
    let base = AwsCredentials {
        access_key_id: "AKIDBASE".into(),
        secret_access_key: SECRET.into(),
        session_token: None,
    };
    assert!(signed_by(
        &seen[0],
        &host_of(&server.url),
        "eu-central-1",
        &base
    ));
    assert!(
        !everything(&seen).contains(SECRET),
        "the source's secret went out"
    );
}

#[tokio::test]
async fn guard_a_source_profile_chain_is_followed_bounded_and_a_cycle_refused() {
    let later = SystemTime::now() + Duration::from_secs(3600);
    // Each hop is signed with the credentials of the hop before it.
    let server = serve_with(move |_, seen| {
        let auth = seen.header("authorization").unwrap_or_default();
        if auth.contains("Credential=AKIDBASE/") {
            sts_answer("AKIDHOP1", later)
        } else if auth.contains("Credential=AKIDHOP1/") {
            sts_answer("AKIDHOP2", later)
        } else {
            Reply::json(403, json!({}))
        }
    })
    .await;
    let h = home("chain-roles");
    let mut config = format!(
        "[profile base]\naws_access_key_id = AKIDBASE\naws_secret_access_key = {SECRET}\n\n\
         [profile one]\nrole_arn = arn:aws:iam::1:role/one\nsource_profile = base\n\n\
         [profile two]\nrole_arn = arn:aws:iam::1:role/two\nsource_profile = one\n\n\
         [profile self]\nrole_arn = arn:aws:iam::1:role/self\nsource_profile = self\naws_access_key_id = AKIDBASE\naws_secret_access_key = {SECRET}\n\n\
         [profile a]\nrole_arn = arn:aws:iam::1:role/a\nsource_profile = b\n\n\
         [profile b]\nrole_arn = arn:aws:iam::1:role/b\nsource_profile = a\n\n\
         [profile ghost]\nrole_arn = arn:aws:iam::1:role/g\nsource_profile = nowhere\n"
    );
    for i in 0..12 {
        config.push_str(&format!(
            "\n[profile deep{i}]\nrole_arn = arn:aws:iam::1:role/d\nsource_profile = deep{}\n",
            i + 1
        ));
    }
    config.push_str(&format!(
        "\n[profile deep12]\naws_access_key_id = AKIDBASE\naws_secret_access_key = {SECRET}\n"
    ));
    write(h.join(".aws/config"), &config);
    let env = env_of(&[
        ("HOME", h.display().to_string()),
        ("AWS_ENDPOINT_URL_STS", server.url.clone()),
    ]);
    let of = |p: &str| ProfileCredentials::new(env.clone(), Some(p.into()));
    let c = of("two").provide().await.unwrap();
    assert_eq!(c.credentials.access_key_id, "AKIDHOP2");
    assert_eq!(server.requests().len(), 2);
    assert_eq!(
        form_of(&server.requests()[1])["RoleArn"],
        "arn:aws:iam::1:role/two"
    );
    // A profile that is its own source: its keys sign its role.
    let c = of("self").provide().await.unwrap();
    assert_eq!(c.credentials.access_key_id, "AKIDHOP1");
    let before = server.requests().len();
    let e = err_of(&of("a")).await;
    assert!(e.contains("cycle"), "{e}");
    let e = err_of(&of("deep0")).await;
    assert!(e.contains("source_profile hops"), "{e}");
    let e = err_of(&of("ghost")).await;
    assert!(
        e.contains("profile \"nowhere\"") && e.contains("no such profile"),
        "{e}"
    );
    assert_eq!(
        server.requests().len(),
        before,
        "a refused chain sent something"
    );
}

#[tokio::test]
async fn guard_a_roles_source_is_one_the_sdk_names_and_a_person_is_never_asked() {
    let later = SystemTime::now() + Duration::from_secs(3600);
    let server = serve_with(move |_, _| sts_answer("AKIDROLE", later)).await;
    let h = home("credential-source");
    write(
        h.join(".aws/config"),
        "[profile env]\nrole_arn = arn:aws:iam::1:role/r\ncredential_source = Environment\n\n\
         [profile odd]\nrole_arn = arn:aws:iam::1:role/r\ncredential_source = Somewhere\n\n\
         [profile both]\nrole_arn = arn:aws:iam::1:role/r\ncredential_source = Environment\nsource_profile = env\n\n\
         [profile mfa]\nrole_arn = arn:aws:iam::1:role/r\ncredential_source = Environment\nmfa_serial = arn:aws:iam::1:mfa/me\n\n\
         [profile long]\nrole_arn = arn:aws:iam::1:role/r\ncredential_source = Environment\nduration_seconds = 99999\n\n\
         [profile badname]\nrole_arn = arn:aws:iam::1:role/r\ncredential_source = Environment\nrole_session_name = a b\n",
    );
    let env = env_of(&[
        ("HOME", h.display().to_string()),
        ("AWS_ENDPOINT_URL_STS", server.url.clone()),
        ("AWS_ACCESS_KEY_ID", "AKIDENV".into()),
        ("AWS_SECRET_ACCESS_KEY", SECRET.into()),
        ("AWS_REGION", "ap-south-1".into()),
    ]);
    let of = |p: &str| ProfileCredentials::new(env.clone(), Some(p.into()));
    of("env").provide().await.unwrap();
    let seen = server.requests();
    let auth = seen[0].header("authorization").unwrap();
    assert!(
        auth.contains("Credential=AKIDENV/") && auth.contains("/ap-south-1/sts/"),
        "{auth}"
    );
    assert!(form_of(&seen[0])["RoleSessionName"].starts_with("dudko-agent-"));
    for (p, words) in [
        ("odd", "credential_source is Environment"),
        ("both", "both source_profile and credential_source"),
        ("mfa", "mfa_serial"),
        ("long", "duration_seconds"),
        ("badname", "session name"),
    ] {
        let e = err_of(&of(p)).await;
        assert!(e.contains(words), "{p}: {e}");
    }
    assert_eq!(server.requests().len(), 1);
}

#[tokio::test]
async fn guard_a_web_identity_is_unsigned_and_its_token_read_fresh_from_its_file() {
    let later = SystemTime::now() + Duration::from_secs(3600);
    let server = serve_with(move |_, _| sts_answer("AKIDWEB", later)).await;
    let h = home("web");
    let token = h.join("token");
    write(token.clone(), &format!("{WEB_TOKEN}-1\n"));
    let env = env_of(&[
        ("AWS_WEB_IDENTITY_TOKEN_FILE", token.display().to_string()),
        ("AWS_ROLE_ARN", "arn:aws:iam::1:role/web".into()),
        ("AWS_ROLE_SESSION_NAME", "pod-1".into()),
        ("AWS_ENDPOINT_URL_STS", server.url.clone()),
    ]);
    let p = WebIdentityCredentials::new(env.clone()).with_region(Some("eu-west-1".into()));
    assert_eq!(
        p.provide().await.unwrap().credentials.access_key_id,
        "AKIDWEB"
    );
    write(token.clone(), &format!("{WEB_TOKEN}-2"));
    p.provide().await.unwrap();
    let seen = server.requests();
    for (i, s) in seen.iter().enumerate() {
        let form = form_of(s);
        assert_eq!(form["Action"], "AssumeRoleWithWebIdentity");
        assert_eq!(form["RoleSessionName"], "pod-1");
        assert_eq!(form["WebIdentityToken"], format!("{WEB_TOKEN}-{}", i + 1));
        assert_eq!(
            s.header("authorization"),
            None,
            "a web identity call was signed"
        );
        assert!(!s.path.contains(WEB_TOKEN), "the token went into the URL");
    }
    // The chain asks it after the profile and before a container.
    let chain = CredentialChain::new(env.clone(), None);
    assert_eq!(
        chain.provide().await.unwrap().credentials.access_key_id,
        "AKIDWEB"
    );
    // A profile's web_identity_token_file, the same way.
    write(
        h.join(".aws/config"),
        &format!(
            "[profile web]\nrole_arn = arn:aws:iam::1:role/w\nweb_identity_token_file = {}\n",
            token.display()
        ),
    );
    let env = env_of(&[
        ("HOME", h.display().to_string()),
        ("AWS_ENDPOINT_URL_STS", server.url.clone()),
    ]);
    ProfileCredentials::new(env.clone(), Some("web".into()))
        .provide()
        .await
        .unwrap();
    let last = server.requests().pop().unwrap();
    assert_eq!(form_of(&last)["WebIdentityToken"], format!("{WEB_TOKEN}-2"));
    assert_eq!(last.header("authorization"), None);
    // An empty or a too large token file sends nothing.
    let count = server.requests().len();
    write(token.clone(), "  \n");
    let e = err_of(&ProfileCredentials::new(env.clone(), Some("web".into()))).await;
    assert!(e.contains("empty"), "{e}");
    write(token.clone(), &"x".repeat(70 * 1024));
    let e = err_of(&ProfileCredentials::new(env, Some("web".into()))).await;
    assert!(e.contains("larger than"), "{e}");
    assert_eq!(server.requests().len(), count);
}

#[tokio::test]
async fn guard_sts_goes_to_https_or_loopback_only_and_says_its_status_only() {
    let h = home("sts-endpoint");
    write(token_path(&h), WEB_TOKEN);
    for bad in [
        "http://example.com",
        "http://10.0.0.1:8080",
        "ftp://127.0.0.1",
        "https://user:pass@example.com",
        "https://example.com/?x=1",
        "not a url",
    ] {
        let env = web_env(&h, bad);
        let e = err_of(&WebIdentityCredentials::new(env)).await;
        assert!(e.contains("AWS_ENDPOINT_URL_STS"), "{bad}: {e}");
        assert!(!e.contains(WEB_TOKEN), "{e}");
    }
    // A region that is not a name never makes a host.
    let mut pairs = vec![
        (
            "AWS_WEB_IDENTITY_TOKEN_FILE",
            token_path(&h).display().to_string(),
        ),
        ("AWS_ROLE_ARN", "arn:aws:iam::1:role/web".to_string()),
    ];
    pairs.push(("AWS_REGION", "evil.com/x?".into()));
    let e = err_of(&WebIdentityCredentials::new(env_of(&pairs))).await;
    assert!(e.contains("not a region name"), "{e}");
    // An error is its status only; a redirect is not followed.
    let server =
        serve_with(|_, _| Reply::json(400, json!({"message": format!("echo {WEB_TOKEN}")}))).await;
    let e = err_of(&WebIdentityCredentials::new(web_env(&h, &server.url))).await;
    assert!(
        e.contains("400") && !e.contains("echo") && !e.contains(WEB_TOKEN),
        "{e}"
    );
    let server =
        serve_with(|_, _| Reply::json(302, json!({})).header("location", "/elsewhere")).await;
    let e = err_of(&WebIdentityCredentials::new(web_env(&h, &server.url))).await;
    assert!(e.contains("302"), "{e}");
    assert_eq!(server.requests().len(), 1);
    // An answer without credentials, or past the cap, is refused.
    let server = serve_with(|_, _| Reply::json(200, json!({"x": 1}))).await;
    let e = err_of(&WebIdentityCredentials::new(web_env(&h, &server.url))).await;
    assert!(e.contains("no credentials"), "{e}");
    let server = serve_with(|_, _| {
        let mut r = Reply::json(200, json!({}));
        r.body = "x".repeat(70 * 1024);
        r
    })
    .await;
    let e = err_of(&WebIdentityCredentials::new(web_env(&h, &server.url))).await;
    assert!(e.contains("larger than"), "{e}");
}

fn token_path(h: &Path) -> PathBuf {
    h.join("web-token")
}

fn web_env(h: &Path, endpoint: &str) -> EnvReader {
    env_of(&[
        (
            "AWS_WEB_IDENTITY_TOKEN_FILE",
            token_path(h).display().to_string(),
        ),
        ("AWS_ROLE_ARN", "arn:aws:iam::1:role/web".into()),
        ("AWS_ENDPOINT_URL_STS", endpoint.into()),
    ])
}

#[tokio::test]
async fn an_assumed_role_is_cached_until_shortly_before_it_expires() {
    for (expires_in, expected) in [(3600u64, 1usize), (60, 2)] {
        let later = SystemTime::now() + Duration::from_secs(expires_in);
        let server = serve_with(move |_, _| sts_answer("AKIDROLE", later)).await;
        let h = home("role-cache");
        write(token_path(&h), WEB_TOKEN);
        let cached = CachedCredentials::new(Arc::new(WebIdentityCredentials::new(web_env(
            &h,
            &server.url,
        ))));
        cached.provide().await.unwrap();
        cached.provide().await.unwrap();
        assert_eq!(server.requests().len(), expected, "{expires_in}");
    }
}

// ── SSO OIDC: refreshing a token about to expire ─────────────────────────────

const REFRESH_TOKEN: &str = "REFRESH-TOKEN-MARKER";
const CLIENT_SECRET: &str = "CLIENT-SECRET-MARKER";

fn sso_refresh_home(
    tag: &str,
    expires: SystemTime,
    registration: SystemTime,
) -> (PathBuf, PathBuf) {
    let h = sso_home(tag, expires, false);
    let cache = h
        .join(".aws/sso/cache")
        .join(format!("{}.json", sha1_hex("corp")));
    write(
        cache.clone(),
        &json!({"accessToken": SSO_TOKEN, "expiresAt": iso(expires),
                "refreshToken": REFRESH_TOKEN, "clientId": "CLIENT-ID",
                "clientSecret": CLIENT_SECRET, "registrationExpiresAt": iso(registration),
                "region": "eu-west-1", "startUrl": "https://example.awsapps.com/start"})
        .to_string(),
    );
    (h, cache)
}

/// One loopback server for both: `/token` is SSO OIDC, the rest the portal.
async fn sso_and_oidc(oidc_status: u16) -> common::Server {
    let later = SystemTime::now() + Duration::from_secs(3600);
    let ms = later.duration_since(UNIX_EPOCH).unwrap().as_millis() as u64;
    serve_with(move |_, seen| {
        if seen.path == "/token" {
            if oidc_status != 200 {
                return Reply::json(
                    oidc_status,
                    json!({"error": format!("echo {REFRESH_TOKEN} {CLIENT_SECRET}")}),
                );
            }
            Reply::json(
                200,
                json!({"accessToken": "NEW-SSO-TOKEN", "expiresIn": 28800,
                       "refreshToken": "NEW-REFRESH-TOKEN", "tokenType": "Bearer"}),
            )
        } else {
            sso_answer(ms)
        }
    })
    .await
}

fn sso_env(h: &Path, url: &str) -> EnvReader {
    env_of(&[
        ("HOME", h.display().to_string()),
        ("AWS_ENDPOINT_URL_SSO", url.into()),
        ("AWS_ENDPOINT_URL_SSO_OIDC", url.into()),
    ])
}

#[tokio::test]
async fn guard_sso_refresh_sends_its_secrets_in_the_body_to_oidc_and_writes_the_cache_back() {
    let soon = SystemTime::now() + Duration::from_secs(60);
    let (h, cache) = sso_refresh_home(
        "refresh",
        soon,
        SystemTime::now() + Duration::from_secs(86_400),
    );
    let server = sso_and_oidc(200).await;
    let c = ProfileCredentials::new(sso_env(&h, &server.url), Some("sso".into()))
        .provide()
        .await
        .unwrap();
    assert_eq!(c.credentials.access_key_id, "AKIDSSO");
    let seen = server.requests();
    assert_eq!(seen.len(), 2);
    assert_eq!(
        (seen[0].method.as_str(), seen[0].path.as_str()),
        ("POST", "/token")
    );
    assert_eq!(
        seen[0].body,
        json!({"clientId": "CLIENT-ID", "clientSecret": CLIENT_SECRET,
               "grantType": "refresh_token", "refreshToken": REFRESH_TOKEN})
    );
    assert_eq!(seen[0].header("x-amz-sso_bearer_token"), None);
    // The portal is asked with the new token.
    assert_eq!(
        seen[1].header("x-amz-sso_bearer_token"),
        Some("NEW-SSO-TOKEN")
    );
    for s in &seen {
        assert!(
            !s.path.contains(REFRESH_TOKEN)
                && !s.path.contains(CLIENT_SECRET)
                && !s.path.contains("TOKEN"),
            "{}",
            s.path
        );
    }
    // The cache file, replaced whole: the new token and refresh token, the rest kept.
    let v: Value = serde_json::from_slice(&std::fs::read(&cache).unwrap()).unwrap();
    assert_eq!(v["accessToken"], "NEW-SSO-TOKEN");
    assert_eq!(v["refreshToken"], "NEW-REFRESH-TOKEN");
    assert_eq!(v["clientSecret"], CLIENT_SECRET);
    assert_eq!(v["startUrl"], "https://example.awsapps.com/start");
    let at = parse_time(v["expiresAt"].as_str().unwrap()).unwrap();
    assert!(at > SystemTime::now() + Duration::from_secs(28_000));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(&cache).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
    }
    let left: Vec<_> = std::fs::read_dir(cache.parent().unwrap())
        .unwrap()
        .map(|e| e.unwrap().file_name())
        .collect();
    assert_eq!(left.len(), 1, "a temporary file was left: {left:?}");
}

#[tokio::test]
async fn guard_sso_refresh_only_when_the_token_is_about_to_expire() {
    let (h, cache) = sso_refresh_home(
        "no-refresh",
        SystemTime::now() + Duration::from_secs(3600),
        SystemTime::now() + Duration::from_secs(86_400),
    );
    let before = std::fs::read(&cache).unwrap();
    let server = sso_and_oidc(200).await;
    ProfileCredentials::new(sso_env(&h, &server.url), Some("sso".into()))
        .provide()
        .await
        .unwrap();
    let seen = server.requests();
    assert_eq!(seen.len(), 1);
    assert_ne!(seen[0].path, "/token");
    assert_eq!(seen[0].header("x-amz-sso_bearer_token"), Some(SSO_TOKEN));
    assert_eq!(std::fs::read(&cache).unwrap(), before);
    // A legacy profile (sso_start_url, no session) is never refreshed, as in the SDK.
    let h = sso_home(
        "legacy-expired",
        SystemTime::now() - Duration::from_secs(60),
        true,
    );
    write(
        h.join(".aws/sso/cache")
            .join(format!("{}.json", sha1_hex("https://example.awsapps.com/start"))),
        &json!({"accessToken": SSO_TOKEN, "expiresAt": iso(SystemTime::now() - Duration::from_secs(60)),
                "refreshToken": REFRESH_TOKEN, "clientId": "CLIENT-ID", "clientSecret": CLIENT_SECRET})
        .to_string(),
    );
    let server = sso_and_oidc(200).await;
    let e = err_of(&ProfileCredentials::new(
        sso_env(&h, &server.url),
        Some("sso".into()),
    ))
    .await;
    assert!(e.contains("aws sso login"), "{e}");
    assert_eq!(server.requests().len(), 0);
}

#[tokio::test]
async fn guard_a_failed_sso_refresh_says_aws_sso_login_and_never_its_secrets() {
    let past = SystemTime::now() - Duration::from_secs(60);
    let later = SystemTime::now() + Duration::from_secs(86_400);
    // OIDC refuses: the token is expired, so login is asked; nothing secret is said.
    let (h, _) = sso_refresh_home("refresh-failed", past, later);
    let server = sso_and_oidc(400).await;
    let e = err_of(&ProfileCredentials::new(
        sso_env(&h, &server.url),
        Some("sso".into()),
    ))
    .await;
    assert!(e.contains("expired") && e.contains("aws sso login"), "{e}");
    assert!(
        !e.contains(REFRESH_TOKEN) && !e.contains(CLIENT_SECRET) && !e.contains("echo"),
        "{e}"
    );
    assert_eq!(
        server.requests().len(),
        1,
        "the portal was asked with an expired token"
    );
    // The client's registration has expired: no refresh is tried.
    let (h, _) = sso_refresh_home("registration-expired", past, past);
    let server = sso_and_oidc(200).await;
    let e = err_of(&ProfileCredentials::new(
        sso_env(&h, &server.url),
        Some("sso".into()),
    ))
    .await;
    assert!(e.contains("aws sso login"), "{e}");
    assert_eq!(server.requests().len(), 0);
    // A refresh token goes to https or loopback only, to an endpoint without credentials.
    let (h, _) = sso_refresh_home("refresh-endpoint", past, later);
    let server = sso_and_oidc(200).await;
    let with_user = server.url.replace("http://", "http://user:pass@");
    for bad in ["http://example.com", with_user.as_str()] {
        let env = env_of(&[
            ("HOME", h.display().to_string()),
            ("AWS_ENDPOINT_URL_SSO", server.url.clone()),
            ("AWS_ENDPOINT_URL_SSO_OIDC", bad.into()),
        ]);
        let e = err_of(&ProfileCredentials::new(env, Some("sso".into()))).await;
        assert!(e.contains("aws sso login"), "{bad}: {e}");
    }
    assert_eq!(server.requests().len(), 0);
    // About to expire but still good: a failed refresh falls back to the cached token.
    let (h, _) = sso_refresh_home(
        "refresh-fallback",
        SystemTime::now() + Duration::from_secs(60),
        later,
    );
    let server = sso_and_oidc(500).await;
    ProfileCredentials::new(sso_env(&h, &server.url), Some("sso".into()))
        .provide()
        .await
        .unwrap();
    let seen = server.requests();
    assert_eq!(seen.len(), 2);
    assert_eq!(seen[1].header("x-amz-sso_bearer_token"), Some(SSO_TOKEN));
}

// ── credential_process ───────────────────────────────────────────────────────

/// A helper run as `/bin/sh <script> <args>`: the program is the system's shell binary, the
/// script one of its arguments - no file this test wrote is executed directly.
fn helper(dir: &Path, name: &str, body: &str) -> String {
    let path = dir.join(name);
    write(path.clone(), body);
    path.display().to_string()
}

fn process_json(expires: Option<SystemTime>) -> String {
    let mut v = json!({"Version": 1, "AccessKeyId": "AKIDPROC", "SecretAccessKey": SECRET,
                       "SessionToken": SESSION});
    if let Some(at) = expires {
        v["Expiration"] = json!(iso(at));
    }
    v.to_string()
}

fn process_profile(h: &Path, line: &str) -> EnvReader {
    write(
        h.join(".aws/config"),
        &format!("[profile proc]\ncredential_process = {line}\n"),
    );
    env_of(&[
        ("HOME", h.display().to_string()),
        ("PATH", "/usr/bin:/bin".into()),
    ])
}

fn proc_with(env: &EnvReader, policy: CredentialProcessPolicy) -> ProfileCredentials {
    ProfileCredentials::new(env.clone(), Some("proc".into())).with_credential_process(policy)
}

#[cfg(unix)]
#[tokio::test]
async fn guard_credential_process_runs_without_a_shell_and_reads_the_sdks_json() {
    let h = home("process");
    let args = h.join("args");
    let marker = h.join("injected");
    let later = SystemTime::now() + Duration::from_secs(3600);
    let script = helper(
        &h,
        "creds.sh",
        &format!(
            "for a in \"$@\"; do printf '%s\\n' \"$a\"; done > '{}'\ncat <<'J'\n{}\nJ\n",
            args.display(),
            process_json(Some(later))
        ),
    );
    let line = format!(
        "/bin/sh {script} 'a b' \"c;d\" $HOME && touch {} | `id`",
        marker.display()
    );
    let env = process_profile(&h, &line);
    let c = ProfileCredentials::new(env, Some("proc".into()))
        .provide()
        .await
        .unwrap();
    assert_eq!(c.credentials.access_key_id, "AKIDPROC");
    assert_eq!(c.credentials.session_token.as_deref(), Some(SESSION));
    assert!(c.expires_at.is_some());
    // Every word reached the program as it was written: nothing expanded, nothing run.
    let got = std::fs::read_to_string(&args).unwrap();
    assert_eq!(
        got.lines().collect::<Vec<_>>(),
        vec![
            "a b",
            "c;d",
            "$HOME",
            "&&",
            "touch",
            &marker.display().to_string(),
            "|",
            "`id`"
        ]
    );
    assert!(!marker.exists(), "a shell ran the line");
    // No stdin: a program that reads it gets its end at once.
    let script = helper(
        &h,
        "stdin.sh",
        &format!(
            "if read x; then exit 9; fi\ncat <<'J'\n{}\nJ\n",
            process_json(None)
        ),
    );
    let env = process_profile(&h, &format!("sh {script}"));
    let c = ProfileCredentials::new(env, Some("proc".into()))
        .provide()
        .await
        .unwrap();
    assert_eq!(c.expires_at, None);
}

#[cfg(unix)]
#[tokio::test]
async fn guard_credential_process_has_a_time_limit_and_an_output_cap() {
    let h = home("process-limits");
    let pids = h.join("pids");
    let script = helper(
        &h,
        "slow.sh",
        &format!("sleep 30 &\necho $$ $! > '{}'\nwait\n", pids.display()),
    );
    let env = process_profile(&h, &format!("/bin/sh {script}"));
    let started = std::time::Instant::now();
    let e = err_of(&proc_with(
        &env,
        CredentialProcessPolicy {
            timeout_ms: Some(500),
            ..Default::default()
        },
    ))
    .await;
    assert!(e.contains("did not finish within 500 ms"), "{e}");
    assert!(started.elapsed() < Duration::from_secs(5));
    // The program and its own child are gone.
    tokio::time::sleep(Duration::from_millis(200)).await;
    for pid in std::fs::read_to_string(&pids).unwrap().split_whitespace() {
        let status = std::fs::read_to_string(format!("/proc/{pid}/stat")).unwrap_or_default();
        let state = status
            .rsplit(')')
            .next()
            .unwrap_or("")
            .trim_start()
            .chars()
            .next();
        assert!(
            status.is_empty() || state == Some('Z'),
            "process {pid} still runs: {status}"
        );
    }
    let script = helper(&h, "big.sh", "head -c 70000 /dev/zero | tr '\\0' x\n");
    let env = process_profile(&h, &format!("/bin/sh {script}"));
    let e = err_of(&proc_with(&env, CredentialProcessPolicy::default())).await;
    assert!(e.contains("more than 65536 bytes"), "{e}");
}

#[cfg(unix)]
#[tokio::test]
async fn guard_credential_process_errors_never_carry_its_output() {
    let h = home("process-errors");
    for (body, words) in [
        (format!("echo 'not json {SECRET}'"), "not JSON"),
        (
            format!(
                "echo '{{\"Version\":2,\"AccessKeyId\":\"A\",\"SecretAccessKey\":\"{SECRET}\"}}'"
            ),
            "Version is not 1",
        ),
        (
            format!("echo '{{\"Version\":1,\"SecretAccessKey\":\"{SECRET}\"}}'"),
            "no credentials",
        ),
        (
            format!(
                "cat <<'J'\n{}\nJ",
                process_json(Some(SystemTime::now() - Duration::from_secs(5)))
            ),
            "expired",
        ),
        (
            format!(
                "echo '{SECRET}'\necho \"first {}\" >&2\necho second >&2\nexit 3",
                "y".repeat(400)
            ),
            "status 3: first yyy",
        ),
        (
            format!("echo '{SECRET}'\necho \"first\" >&2\necho second >&2\nexit 4"),
            "status 4: first",
        ),
    ] {
        let script = helper(&h, "e.sh", &body);
        let env = process_profile(&h, &format!("/bin/sh {script}"));
        let e = err_of(&proc_with(&env, CredentialProcessPolicy::default())).await;
        assert!(e.contains(words), "{words}: {e}");
        assert!(!e.contains(SECRET) && !e.contains("second"), "{e}");
        assert!(
            !e.contains(&"y".repeat(200)),
            "the stderr was not bounded: {e}"
        );
    }
    let env = process_profile(&h, "no-such-program-here --x");
    let e = err_of(&proc_with(&env, CredentialProcessPolicy::default())).await;
    assert!(e.contains("not found"), "{e}");
    let env = process_profile(&h, "/bin/sh 'unclosed");
    let e = err_of(&proc_with(&env, CredentialProcessPolicy::default())).await;
    assert!(e.contains("not a command"), "{e}");
}

#[test]
fn command_lines_split_as_botocore_splits_them() {
    let split = |s: &str| split_command_line(s).unwrap();
    assert_eq!(split("a  b\tc"), vec!["a", "b", "c"]);
    assert_eq!(split("a 'b c' \"d e\""), vec!["a", "b c", "d e"]);
    assert_eq!(
        split(r#"a "x\"y" 'x\y' x\ y"#),
        vec!["a", "x\"y", "x\\y", "x y"]
    );
    assert_eq!(split(r#"a "\n\$" '' """#), vec!["a", "\\n$", "", ""]);
    assert_eq!(split("a#b # c"), vec!["a#b", "#", "c"]);
    for bad in ["", "   ", "a 'b", "a \"b", "a \\"] {
        assert!(split_command_line(bad).is_err(), "{bad:?}");
    }
    assert!(wildcard("*", "/any/thing"));
    assert!(wildcard("/opt/*/bin/a?", "/opt/x/y/bin/ab"));
    assert!(!wildcard("/opt/*/bin/a?", "/opt/x/bin/abc"));
    assert!(wildcard("a*b*c", "aXbYbZc"));
    assert!(!wildcard("abc", "abcd"));
    assert_eq!(
        format_time(parse_time("2026-02-28T23:59:59Z").unwrap()),
        "2026-02-28T23:59:59Z"
    );
}

fn argv(words: &[&str]) -> Vec<String> {
    words.iter().map(|w| w.to_string()).collect()
}

#[test]
fn guard_credential_process_rules_deny_wins_and_allow_is_exclusive() {
    use dudko_agent::providers::aws_process::CredentialProcessRefusal as R;
    let program = Path::new("/usr/local/bin/aws-vault");
    let a = argv(&["aws-vault", "export", "--format=json", "dev"]);
    let policy = |allow: &[&str], deny: &[&str]| CredentialProcessPolicy {
        allow: allow.iter().map(|s| s.to_string()).collect(),
        deny: deny.iter().map(|s| s.to_string()).collect(),
        ..Default::default()
    };
    // No rules: any program.
    assert_eq!(policy(&[], &[]).check(program, &a), Ok(()));
    // Deny beats allow.
    assert_eq!(
        policy(&["*"], &["aws-vault"]).check(program, &a),
        Err(R::Denied)
    );
    assert_eq!(
        policy(&["aws-vault **"], &["* ** dev"]).check(program, &a),
        Err(R::Denied)
    );
    // Not in a non-empty allow list: refused.
    assert_eq!(
        policy(&["other-helper"], &[]).check(program, &a),
        Err(R::NotAllowed)
    );
    assert_eq!(policy(&["aws-vault"], &[]).check(program, &a), Ok(()));
    // The switch off overrides every list.
    let off = CredentialProcessPolicy {
        enabled: false,
        ..policy(&["*"], &[])
    };
    assert_eq!(off.check(program, &a), Err(R::Disabled));
    // A deny pattern that is not one refuses; an allow pattern that is not one matches nothing.
    assert_eq!(policy(&[], &["'oops"]).check(program, &a), Err(R::Denied));
    assert_eq!(
        policy(&["'oops"], &[]).check(program, &a),
        Err(R::NotAllowed)
    );
}

#[test]
fn guard_credential_process_rules_match_the_exact_argv_and_path_or_name() {
    use dudko_agent::providers::aws_process::CredentialProcessRefusal as R;
    let program = Path::new("/opt/tools/bin/helper");
    let allow = |p: &str| CredentialProcessPolicy {
        allow: vec![p.into()],
        ..Default::default()
    };
    let deny = |p: &str| CredentialProcessPolicy {
        deny: vec![p.into()],
        ..Default::default()
    };
    let run = |line: &str| split_command_line(line).unwrap();
    // Arguments one for one; `**` at the end any more.
    let p = allow("helper --profile dev");
    assert_eq!(p.check(program, &run("helper --profile dev")), Ok(()));
    assert_eq!(p.check(program, &run("helper '--profile' \"dev\"")), Ok(()));
    assert_eq!(
        p.check(program, &run("helper --profile prod")),
        Err(R::NotAllowed)
    );
    assert_eq!(
        p.check(program, &run("helper --profile dev --x")),
        Err(R::NotAllowed)
    );
    assert_eq!(
        p.check(program, &run("helper --profile")),
        Err(R::NotAllowed)
    );
    let p = allow("helper --profile **");
    assert_eq!(p.check(program, &run("helper --profile dev --x")), Ok(()));
    assert_eq!(p.check(program, &run("helper --profile")), Ok(()));
    assert_eq!(p.check(program, &run("helper --other")), Err(R::NotAllowed));
    let p = deny("helper ** prod **");
    assert_eq!(p.check(program, &run("helper a b prod")), Err(R::Denied));
    assert_eq!(p.check(program, &run("helper prod")), Err(R::Denied));
    assert_eq!(p.check(program, &run("helper a b pro")), Ok(()));
    // A quote cannot hide a word from a deny rule: it is matched after the split.
    let p = deny("helper --profile prod");
    assert_eq!(
        p.check(program, &run("helper '--profile' 'prod'")),
        Err(R::Denied)
    );
    assert_eq!(
        p.check(program, &run("helper --pro\"file\" pr\\od")),
        Err(R::Denied)
    );
    assert_eq!(p.check(program, &run("helper '--profile prod'")), Ok(()));
    // A word with `/` matches the resolved path, one without the file name.
    assert_eq!(
        allow("/opt/tools/bin/helper").check(program, &run("helper")),
        Ok(())
    );
    assert_eq!(allow("/opt/tools/*").check(program, &run("helper")), Ok(()));
    assert_eq!(
        allow("/usr/bin/helper").check(program, &run("helper")),
        Err(R::NotAllowed)
    );
    assert_eq!(allow("help?r").check(program, &run("x")), Ok(()));
    assert_eq!(
        allow("tools").check(program, &run("helper")),
        Err(R::NotAllowed)
    );
    assert_eq!(
        deny("/opt/*").check(program, &run("helper")),
        Err(R::Denied)
    );
    assert_eq!(deny("/usr/*").check(program, &run("helper")), Ok(()));
}

#[cfg(unix)]
#[tokio::test]
async fn guard_credential_process_rules_judge_the_resolved_program_before_it_runs() {
    let h = home("process-rules");
    let marker = h.join("ran");
    let script = helper(
        &h,
        "creds.sh",
        &format!(
            "touch '{}'\ncat <<'J'\n{}\nJ\n",
            marker.display(),
            process_json(None)
        ),
    );
    // `sh` found on PATH is judged by its resolved path.
    // Quoted words: the rules see them as the program gets them, unquoted.
    process_profile(&h, &format!("sh {script} '--profile' \"prod\""));
    let spec = |v: Value| {
        let mut o = Map::new();
        o.insert("profile".into(), json!("proc"));
        o.insert("credentialProcess".into(), v);
        o
    };
    let env_r = {
        let h = h.display().to_string();
        env_of(&[
            ("HOME", h),
            ("PATH", "/usr/bin:/bin".into()),
            ("AWS_REGION", "us-east-1".into()),
        ])
    };
    for (rules, words) in [
        (json!({"deny": ["sh ** prod"], "allow": ["*"]}), "deny"),
        (json!({"allow": ["/nowhere/*"]}), "allow"),
        (
            json!({"enabled": false, "allow": ["sh **"]}),
            "switched off",
        ),
    ] {
        let (_, auth) = bedrock_auth_of(&spec(rules.clone()), None, &env_r).unwrap();
        let BedrockAuth::Provider(p) = auth else {
            panic!()
        };
        let e = err_of(p.as_ref()).await;
        assert!(
            e.contains(words) && e.contains("profile \"proc\""),
            "{rules}: {e}"
        );
        assert!(
            !e.contains("prod") && !e.contains(&script),
            "the command was echoed: {e}"
        );
        assert!(!marker.exists(), "{rules}: a refused program ran");
    }
    for rules in [
        json!({"allow": ["sh ** prod"]}),
        json!({"allow": ["/*/sh **"]}),
        json!(true),
    ] {
        let (_, auth) = bedrock_auth_of(&spec(rules.clone()), None, &env_r).unwrap();
        let BedrockAuth::Provider(p) = auth else {
            panic!()
        };
        assert_eq!(
            p.provide().await.unwrap().credentials.access_key_id,
            "AKIDPROC",
            "{rules}"
        );
    }
    assert!(marker.exists());
    // The wire's switch is checked strictly.
    for bad in [
        json!("off"),
        json!({"enabled": "no"}),
        json!({"allow": "sh"}),
        json!({"deny": [1]}),
        json!({"deny": ["'open"]}),
        json!({"timeoutMs": 0}),
        json!({"other": true}),
    ] {
        let e = bedrock_auth_of(&spec(bad.clone()), None, &env_r)
            .unwrap_err()
            .to_string();
        assert!(e.contains("credentialProcess"), "{bad}: {e}");
    }
}
