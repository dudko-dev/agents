//! The bytes in an S3 bucket (or another service that speaks its API): objects
//! `<prefix><owner>/<sha256>/<name>`, requests signed with the SigV4 the Bedrock provider has and
//! with its credential sources. No redirect is followed; an error says the method and the status.

use super::bytes::{ByteStore, ByteStoreError, ObjectName, segment};
use crate::providers::aws_credentials::AwsCredentialProvider;
use crate::providers::bedrock::{amz_date, sign_v4, uri_encode};
use async_trait::async_trait;
use reqwest::{Method, StatusCode, Url};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fmt::{self, Write};
use std::sync::Arc;
use std::time::{Duration, SystemTime};

/// Tries of one request, when the service says to try again or does not answer.
const ATTEMPTS: u32 = 3;
/// A page of a listing at most.
const LIST_MAX_BYTES: usize = 4 * 1024 * 1024;

/// Where an [`S3ByteStore`] is.
#[derive(Clone)]
pub struct S3Options {
    /// The service: `https://s3.<region>.amazonaws.com`, or another one. `http` on loopback only.
    pub endpoint: String,
    pub region: String,
    pub bucket: String,
    /// What every key starts with: empty, or a path that ends with `/`.
    pub prefix: String,
    /// Where the keys to sign with come from ([`default_credential_chain`] for AWS's own places).
    ///
    /// [`default_credential_chain`]: crate::providers::aws_credentials::default_credential_chain
    pub credentials: Arc<dyn AwsCredentialProvider>,
    /// The bucket in the path (`endpoint/bucket/key`), else in the host name
    /// (`bucket.endpoint/key`).
    pub path_style: bool,
    /// The time one request may take.
    pub timeout: Duration,
}

impl S3Options {
    pub fn new(
        endpoint: impl Into<String>,
        region: impl Into<String>,
        bucket: impl Into<String>,
        credentials: Arc<dyn AwsCredentialProvider>,
    ) -> Self {
        Self {
            endpoint: endpoint.into(),
            region: region.into(),
            bucket: bucket.into(),
            prefix: String::new(),
            credentials,
            path_style: true,
            timeout: Duration::from_secs(60),
        }
    }
}

/// The bytes of blobs in an S3 bucket.
pub struct S3ByteStore {
    options: S3Options,
    /// Scheme, host and port, with the bucket for virtual host style.
    origin: Url,
    /// The path every request starts with: the endpoint's, and the bucket in path style.
    base: String,
    client: reqwest::Client,
}

impl fmt::Debug for S3ByteStore {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "S3ByteStore({})", self.options.bucket)
    }
}

fn invalid(what: &str) -> ByteStoreError {
    ByteStoreError(format!("byte store: s3: {what}"))
}

/// Characters that are themselves in a path, a key and a signature.
fn plain(text: &str) -> bool {
    text.bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'/'))
}

fn sha256_hex(data: &[u8]) -> String {
    let mut hex = String::with_capacity(64);
    for byte in Sha256::digest(data) {
        let _ = write!(hex, "{byte:02x}");
    }
    hex
}

/// The contents of every `<name>...</name>` of a listing.
fn elements<'a>(xml: &'a str, name: &str) -> Vec<&'a str> {
    let (open, close) = (format!("<{name}>"), format!("</{name}>"));
    xml.split(&open)
        .skip(1)
        .filter_map(|rest| rest.split_once(&close).map(|(inside, _)| inside))
        .collect()
}

fn unescape(text: &str) -> String {
    text.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
}

impl S3ByteStore {
    pub fn new(options: S3Options) -> Result<Self, ByteStoreError> {
        let mut origin =
            Url::parse(&options.endpoint).map_err(|_| invalid("the endpoint is not a URL"))?;
        let loopback = match origin.host() {
            Some(url::Host::Ipv4(a)) => a.is_loopback(),
            Some(url::Host::Ipv6(a)) => a.is_loopback(),
            _ => false,
        };
        if !(origin.scheme() == "https" || (origin.scheme() == "http" && loopback)) {
            return Err(invalid(
                "the endpoint must be https (http on loopback only)",
            ));
        }
        if !origin.username().is_empty()
            || origin.password().is_some()
            || origin.query().is_some()
            || origin.fragment().is_some()
            || !plain(origin.path())
        {
            return Err(invalid(
                "the endpoint holds more than a scheme, a host and a plain path",
            ));
        }
        let bucket = &options.bucket;
        if bucket.is_empty() || !plain(bucket) || bucket.contains('/') {
            return Err(invalid("the bucket's name"));
        }
        let prefix = &options.prefix;
        if !prefix.is_empty()
            && (!plain(prefix)
                || !prefix.ends_with('/')
                || prefix.starts_with('/')
                || prefix.split('/').any(|part| part == "." || part == ".."))
        {
            return Err(invalid("the prefix: empty, or a plain path ending in /"));
        }
        let mut base = origin.path().trim_end_matches('/').to_string();
        if options.path_style {
            base = format!("{base}/{bucket}");
        } else {
            let host = format!("{bucket}.{}", origin.host_str().unwrap_or_default());
            origin
                .set_host(Some(&host))
                .map_err(|_| invalid("the bucket's name as a host"))?;
        }
        origin.set_path("");
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(10))
            .timeout(options.timeout)
            .build()
            .map_err(|_| invalid("no HTTP client"))?;
        Ok(Self {
            options,
            origin,
            base,
            client,
        })
    }

    fn key(&self, owner: &str, sha256: &str, name: Option<&str>) -> Result<String, ByteStoreError> {
        let part = |text| {
            segment(text)
                .map(str::to_string)
                .map_err(|_| invalid("an object's name"))
        };
        let mut key = format!("{}{}/{}/", self.options.prefix, part(owner)?, part(sha256)?);
        if let Some(name) = name {
            key.push_str(&part(name)?);
        }
        Ok(key)
    }

    /// Send, signed; try again when the service is busy or silent.
    async fn send(
        &self,
        method: Method,
        path: &str,
        query: &[(&str, &str)],
        body: &[u8],
        range: Option<String>,
    ) -> Result<reqwest::Response, ByteStoreError> {
        // Each query part as the signature encodes it.
        let wire = query
            .iter()
            .map(|(k, v)| format!("{}={}", uri_encode(k, false), uri_encode(v, false)))
            .collect::<Vec<_>>()
            .join("&");
        let raw = query
            .iter()
            .map(|(k, v)| format!("{k}={v}"))
            .collect::<Vec<_>>()
            .join("&");
        let mut url = self.origin.clone();
        url.set_path(path);
        url.set_query((!wire.is_empty()).then_some(wire.as_str()));
        let host = match (url.host_str(), url.port()) {
            (Some(host), Some(port)) => format!("{host}:{port}"),
            (Some(host), None) => host.to_string(),
            (None, _) => return Err(invalid("the endpoint has no host")),
        };
        let what = method.as_str().to_string();
        let mut attempt = 0;
        loop {
            attempt += 1;
            let provided = self
                .options
                .credentials
                .provide()
                .await
                .map_err(|e| invalid(&e.to_string()))?;
            let headers = vec![
                ("host".to_string(), host.clone()),
                ("x-amz-content-sha256".to_string(), sha256_hex(body)),
            ];
            let signed = sign_v4(
                &what,
                path,
                &raw,
                &headers,
                body,
                &self.options.region,
                "s3",
                &provided.credentials,
                &amz_date(SystemTime::now()),
            );
            let mut request = self
                .client
                .request(method.clone(), url.clone())
                .header("x-amz-content-sha256", &headers[1].1);
            for (name, value) in signed {
                request = request.header(name, value);
            }
            if let Some(range) = &range {
                request = request.header("range", range);
            }
            if method == Method::PUT {
                request = request.body(body.to_vec());
            }
            let answer = request.send().await;
            let again = match &answer {
                Ok(response) => response.status().is_server_error(),
                Err(_) => true,
            };
            if again && attempt < ATTEMPTS {
                tokio::time::sleep(Duration::from_millis(100 << attempt)).await;
                continue;
            }
            return answer.map_err(|e| {
                let why = if e.is_timeout() {
                    "timed out"
                } else {
                    "got no answer"
                };
                invalid(&format!("{what} {why}"))
            });
        }
    }

    fn refused(method: &str, status: StatusCode) -> ByteStoreError {
        invalid(&format!("{method} answered {}", status.as_u16()))
    }

    /// The body, `max` bytes of it at most.
    async fn body(mut response: reqwest::Response, max: usize) -> Result<Vec<u8>, ByteStoreError> {
        let mut data = Vec::new();
        while data.len() < max {
            let chunk = response
                .chunk()
                .await
                .map_err(|_| invalid("an answer was cut off"))?;
            let Some(chunk) = chunk else {
                break;
            };
            data.extend_from_slice(&chunk[..chunk.len().min(max - data.len())]);
        }
        Ok(data)
    }

    /// Every object under a key prefix, with its size. The next page starts after the last key
    /// of this one (`start-after`): a service's continuation token may hold what the signer
    /// cannot put into a query.
    async fn keys(&self, prefix: &str) -> Result<Vec<(String, u64)>, ByteStoreError> {
        let mut found: Vec<(String, u64)> = Vec::new();
        let mut last: Option<String> = None;
        loop {
            let mut query = vec![("list-type", "2"), ("prefix", prefix)];
            if let Some(last) = &last {
                query.push(("start-after", last.as_str()));
            }
            let path = if self.base.is_empty() {
                "/"
            } else {
                &self.base
            };
            let response = self.send(Method::GET, path, &query, b"", None).await?;
            if response.status() != StatusCode::OK {
                return Err(Self::refused("LIST", response.status()));
            }
            let xml = Self::body(response, LIST_MAX_BYTES).await?;
            let xml = String::from_utf8_lossy(&xml);
            let before = last.clone();
            for object in elements(&xml, "Contents") {
                let key = elements(object, "Key").first().map(|k| unescape(k));
                let size = elements(object, "Size")
                    .first()
                    .and_then(|s| s.parse().ok());
                let (Some(key), Some(size)) = (key, size) else {
                    return Err(invalid("a listing without a key or a size"));
                };
                if last.as_ref().is_some_and(|last| *last >= key) {
                    return Err(invalid("a listing that is out of order"));
                }
                last = Some(key.clone());
                found.push((key, size));
            }
            if elements(&xml, "IsTruncated").first() != Some(&"true") {
                return Ok(found);
            }
            // The signer splits a query at `&`.
            if last == before || last.as_ref().is_some_and(|k| k.contains('&')) {
                return Err(invalid("a listing that cannot go on"));
            }
        }
    }

    fn object_path(&self, object: &ObjectName) -> Result<String, ByteStoreError> {
        let key = self.key(&object.owner, &object.sha256, Some(&object.name))?;
        Ok(format!("{}/{key}", self.base))
    }
}

#[async_trait]
impl ByteStore for S3ByteStore {
    async fn write(&self, object: &ObjectName, data: &[u8]) -> Result<(), ByteStoreError> {
        let path = self.object_path(object)?;
        let response = self.send(Method::PUT, &path, &[], data, None).await?;
        match response.status() {
            status if status.is_success() => Ok(()),
            status => Err(Self::refused("PUT", status)),
        }
    }

    async fn read(
        &self,
        object: &ObjectName,
        offset: u64,
        length: u64,
    ) -> Result<Option<Vec<u8>>, ByteStoreError> {
        let path = self.object_path(object)?;
        let last = offset.saturating_add(length).saturating_sub(1);
        let range = (length > 0).then(|| format!("bytes={offset}-{last}"));
        let response = self.send(Method::GET, &path, &[], b"", range).await?;
        let max = usize::try_from(length).unwrap_or(usize::MAX);
        match response.status() {
            StatusCode::NOT_FOUND => Ok(None),
            // The object ends before the offset.
            StatusCode::RANGE_NOT_SATISFIABLE => Ok(Some(Vec::new())),
            StatusCode::PARTIAL_CONTENT => Self::body(response, max).await.map(Some),
            // The whole object: a service that takes no ranges.
            StatusCode::OK => {
                let skip = usize::try_from(offset).unwrap_or(usize::MAX);
                let mut data = Self::body(response, skip.saturating_add(max)).await?;
                data.drain(..skip.min(data.len()));
                Ok(Some(data))
            }
            status => Err(Self::refused("GET", status)),
        }
    }

    async fn sizes(
        &self,
        owner: &str,
        sha256: &str,
    ) -> Result<HashMap<String, u64>, ByteStoreError> {
        let prefix = self.key(owner, sha256, None)?;
        Ok(self
            .keys(&prefix)
            .await?
            .into_iter()
            .filter_map(|(key, size)| {
                key.strip_prefix(&prefix)
                    .map(|name| (name.to_string(), size))
            })
            .collect())
    }

    async fn remove(&self, object: &ObjectName) -> Result<(), ByteStoreError> {
        let path = self.object_path(object)?;
        let response = self.send(Method::DELETE, &path, &[], b"", None).await?;
        match response.status() {
            status if status.is_success() || status == StatusCode::NOT_FOUND => Ok(()),
            status => Err(Self::refused("DELETE", status)),
        }
    }

    async fn list(&self, owner: &str) -> Result<Vec<ObjectName>, ByteStoreError> {
        let owner = segment(owner).map_err(|_| invalid("an object's name"))?;
        let prefix = format!("{}{owner}/", self.options.prefix);
        Ok(self
            .keys(&prefix)
            .await?
            .into_iter()
            .filter_map(|(key, _)| {
                let (sha256, name) = key.strip_prefix(&prefix)?.split_once('/')?;
                // Only what this store names: an object someone else put there is not its to
                // remove.
                (segment(sha256).is_ok() && segment(name).is_ok()).then(|| ObjectName {
                    owner: owner.to_string(),
                    sha256: sha256.to_string(),
                    name: name.to_string(),
                })
            })
            .collect())
    }
}
