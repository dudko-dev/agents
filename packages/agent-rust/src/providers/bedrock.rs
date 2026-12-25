//! Amazon Bedrock's Converse API (`/model/{id}/converse`, `/converse-stream`), the AI SDK's
//! `@ai-sdk/amazon-bedrock` over plain HTTP. Two ways in, as there: a Bedrock API key (sent as
//! `Authorization: Bearer`), or AWS credentials, with every request signed by Signature
//! Version 4 here ([`sign_v4`]: HMAC-SHA256 from `ring`, no AWS SDK). Structured output is a
//! forced call of a tool named `json`, as the AI SDK does it; the stream is AWS's binary event
//! stream ([`EventStreamDecoder`]), its checksums verified.
//!
//! No cache points are written: the Node core's caching marks Anthropic's breakpoints only, which
//! the Bedrock provider does not read, so neither core sends one to Bedrock.

use crate::error::{Error, Result};
use crate::llm::model::{
    CallOptions, ContentPart, FinishReason, LanguageModel, ModelResponse, ModelToolCall,
    PartStream, Role, StreamPart, StreamRetry, ToolChoice, ToolContentPart, ToolFileData,
};
use crate::loop_types::Usage;
use crate::providers::aws_credentials::{
    AwsCredentialProvider, CachedCredentials, CredentialChain, CredentialProcessPolicy, EnvReader,
    ProfileCredentials,
};
use crate::providers::http_util::{HttpSettings, compact, post_json, read_json, u64_of};
use futures::StreamExt;
use ring::{digest, hmac};
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::sync::Arc;

const JSON_TOOL: &str = "json";
const SERVICE: &str = "bedrock";

/// AWS credentials for Signature Version 4.
#[derive(Clone)]
pub struct AwsCredentials {
    pub access_key_id: String,
    pub secret_access_key: String,
    pub session_token: Option<String>,
}

impl std::fmt::Debug for AwsCredentials {
    // Never the secret, never the session token: a credential printed by `{:?}` is a credential
    // in a log.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AwsCredentials")
            .field("access_key_id", &self.access_key_id)
            .field("secret_access_key", &"[redacted]")
            .field(
                "session_token",
                &self.session_token.as_ref().map(|_| "[redacted]"),
            )
            .finish()
    }
}

/// How a request is authorized.
#[derive(Clone)]
pub enum BedrockAuth {
    /// A Bedrock API key: `Authorization: Bearer <key>`.
    ApiKey(String),
    /// AWS credentials: each request signed with SigV4.
    SigV4(AwsCredentials),
    /// AWS credentials asked of a provider before each request (the AI SDK's
    /// `credentialProvider`): a profile, SSO, a container's or an instance's role
    /// ([`crate::providers::aws_credentials`]), or a host's own.
    Provider(Arc<dyn AwsCredentialProvider>),
}

impl std::fmt::Debug for BedrockAuth {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            BedrockAuth::ApiKey(_) => f.write_str("ApiKey([redacted])"),
            BedrockAuth::SigV4(c) => write!(f, "SigV4({c:?})"),
            BedrockAuth::Provider(_) => f.write_str("Provider"),
        }
    }
}

fn sha256_hex(data: &[u8]) -> String {
    hex(digest::digest(&digest::SHA256, data).as_ref())
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn hmac_sha256(key: &[u8], data: &str) -> Vec<u8> {
    hmac::sign(&hmac::Key::new(hmac::HMAC_SHA256, key), data.as_bytes())
        .as_ref()
        .to_vec()
}

/// RFC 3986 encoding as SigV4 wants it: unreserved characters kept, everything else `%XX`;
/// `/` kept when `keep_slash`.
pub(crate) fn uri_encode(s: &str, keep_slash: bool) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            b'/' if keep_slash => out.push('/'),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// The `x-amz-date` of a moment: `YYYYMMDD'T'HHMMSS'Z'`.
pub fn amz_date(at: std::time::SystemTime) -> String {
    let secs = at
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0) as i64;
    let (days, rem) = (secs.div_euclid(86400), secs.rem_euclid(86400));
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}{month:02}{day:02}T{:02}{:02}{:02}Z",
        rem / 3600,
        (rem / 60) % 60,
        rem % 60
    )
}

/// Sign a request with AWS Signature Version 4. `path` is the request's path as it goes on the
/// wire (already percent-encoded), `query` its raw query (without `?`), `headers` the headers to
/// sign (`host` among them). Returns the headers to add: `x-amz-date`, `x-amz-security-token`
/// when there is a session token, and `authorization`. Every header given is signed; the secret
/// goes into the signing key only, never into a header.
#[allow(clippy::too_many_arguments)]
pub fn sign_v4(
    method: &str,
    path: &str,
    query: &str,
    headers: &[(String, String)],
    body: &[u8],
    region: &str,
    service: &str,
    credentials: &AwsCredentials,
    amz_date: &str,
) -> Vec<(String, String)> {
    let date = &amz_date[..8];
    let mut signed: Vec<(String, String)> = headers
        .iter()
        .map(|(k, v)| {
            (
                k.to_ascii_lowercase(),
                v.split_whitespace().collect::<Vec<_>>().join(" "),
            )
        })
        .collect();
    signed.push(("x-amz-date".into(), amz_date.into()));
    if let Some(token) = &credentials.session_token {
        signed.push(("x-amz-security-token".into(), token.clone()));
    }
    signed.sort();
    let canonical_headers: String = signed.iter().map(|(k, v)| format!("{k}:{v}\n")).collect();
    let signed_headers = signed
        .iter()
        .map(|(k, _)| k.as_str())
        .collect::<Vec<_>>()
        .join(";");
    // A service other than S3 encodes the path once more, segment by segment.
    let canonical_path = if path.is_empty() {
        "/".to_string()
    } else {
        uri_encode(path, true)
    };
    let mut pairs: Vec<(String, String)> = query
        .split('&')
        .filter(|p| !p.is_empty())
        .map(|p| {
            let (k, v) = p.split_once('=').unwrap_or((p, ""));
            (uri_encode(k, false), uri_encode(v, false))
        })
        .collect();
    pairs.sort();
    let canonical_query = pairs
        .iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("&");
    let canonical_request = format!(
        "{method}\n{canonical_path}\n{canonical_query}\n{canonical_headers}\n{signed_headers}\n{}",
        sha256_hex(body)
    );
    let scope = format!("{date}/{region}/{service}/aws4_request");
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}",
        sha256_hex(canonical_request.as_bytes())
    );
    let k_date = hmac_sha256(
        format!("AWS4{}", credentials.secret_access_key).as_bytes(),
        date,
    );
    let k_region = hmac_sha256(&k_date, region);
    let k_service = hmac_sha256(&k_region, service);
    let k_signing = hmac_sha256(&k_service, "aws4_request");
    let signature = hex(&hmac_sha256(&k_signing, &string_to_sign));
    let mut out = vec![("x-amz-date".to_string(), amz_date.to_string())];
    if let Some(token) = &credentials.session_token {
        out.push(("x-amz-security-token".into(), token.clone()));
    }
    out.push((
        "authorization".into(),
        format!(
            "AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={signed_headers}, Signature={signature}",
            credentials.access_key_id
        ),
    ));
    out
}

/// CRC-32 (IEEE), as the event stream's prelude and message checksums use it.
fn crc32(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &b in data {
        crc ^= u32::from(b);
        for _ in 0..8 {
            crc = if crc & 1 == 1 {
                (crc >> 1) ^ 0xEDB8_8320
            } else {
                crc >> 1
            };
        }
    }
    !crc
}

/// One message of AWS's event stream: its string headers and its payload.
#[derive(Debug, Clone, PartialEq)]
pub struct EventMessage {
    pub headers: HashMap<String, String>,
    pub payload: Vec<u8>,
}

/// One frame of AWS's event stream, written the way the service writes it (for tests and
/// fakes): string headers only.
pub fn encode_event_message(headers: &[(&str, &str)], payload: &[u8]) -> Vec<u8> {
    let mut h = vec![];
    for (k, v) in headers {
        h.push(k.len() as u8);
        h.extend_from_slice(k.as_bytes());
        h.push(7);
        h.extend_from_slice(&(v.len() as u16).to_be_bytes());
        h.extend_from_slice(v.as_bytes());
    }
    let total = 12 + h.len() + payload.len() + 4;
    let mut out = vec![];
    out.extend_from_slice(&(total as u32).to_be_bytes());
    out.extend_from_slice(&(h.len() as u32).to_be_bytes());
    let prelude_crc = crc32(&out);
    out.extend_from_slice(&prelude_crc.to_be_bytes());
    out.extend_from_slice(&h);
    out.extend_from_slice(payload);
    let crc = crc32(&out);
    out.extend_from_slice(&crc.to_be_bytes());
    out
}

/// The most a frame may say it is: a larger length is a broken stream, not a buffer to grow.
const MAX_FRAME: usize = 16 * 1024 * 1024;

/// Splits AWS's binary event stream into messages, whatever the chunks it arrives in.
#[derive(Default)]
pub struct EventStreamDecoder {
    buf: Vec<u8>,
}

fn stream_error(message: impl Into<String>) -> Error {
    Error::Api {
        message: message.into(),
        status: None,
        body: None,
        url: String::new(),
    }
}

impl EventStreamDecoder {
    pub fn new() -> Self {
        Self::default()
    }

    /// Add a chunk; returns the messages it completes. A wrong checksum or length is an error.
    pub fn push(&mut self, chunk: &[u8]) -> Result<Vec<EventMessage>> {
        self.buf.extend_from_slice(chunk);
        let mut out = vec![];
        loop {
            if self.buf.len() < 12 {
                return Ok(out);
            }
            let total = u32::from_be_bytes(self.buf[0..4].try_into().unwrap()) as usize;
            let headers_len = u32::from_be_bytes(self.buf[4..8].try_into().unwrap()) as usize;
            let prelude_crc = u32::from_be_bytes(self.buf[8..12].try_into().unwrap());
            if crc32(&self.buf[0..8]) != prelude_crc {
                return Err(stream_error("event stream: prelude checksum mismatch"));
            }
            if !(16..=MAX_FRAME).contains(&total) || headers_len > total - 16 {
                return Err(stream_error("event stream: invalid frame length"));
            }
            if self.buf.len() < total {
                return Ok(out);
            }
            let frame: Vec<u8> = self.buf.drain(..total).collect();
            let crc = u32::from_be_bytes(frame[total - 4..].try_into().unwrap());
            if crc32(&frame[..total - 4]) != crc {
                return Err(stream_error("event stream: message checksum mismatch"));
            }
            let headers = parse_headers(&frame[12..12 + headers_len])?;
            out.push(EventMessage {
                headers,
                payload: frame[12 + headers_len..total - 4].to_vec(),
            });
        }
    }
}

fn parse_headers(mut b: &[u8]) -> Result<HashMap<String, String>> {
    let bad = || stream_error("event stream: invalid header");
    let mut out = HashMap::new();
    let take = |b: &mut &[u8], n: usize| -> Result<Vec<u8>> {
        if b.len() < n {
            return Err(bad());
        }
        let (head, rest) = b.split_at(n);
        *b = rest;
        Ok(head.to_vec())
    };
    while !b.is_empty() {
        let n = take(&mut b, 1)?[0] as usize;
        let name = String::from_utf8_lossy(&take(&mut b, n)?).to_string();
        let kind = take(&mut b, 1)?[0];
        let value = match kind {
            0 => Some("true".to_string()),
            1 => Some("false".to_string()),
            2 => take(&mut b, 1).map(|_| None)?,
            3 => take(&mut b, 2).map(|_| None)?,
            4 => take(&mut b, 4).map(|_| None)?,
            5 | 8 => take(&mut b, 8).map(|_| None)?,
            9 => take(&mut b, 16).map(|_| None)?,
            6 | 7 => {
                let len = take(&mut b, 2)?;
                let len = u16::from_be_bytes([len[0], len[1]]) as usize;
                let v = take(&mut b, len)?;
                (kind == 7).then(|| String::from_utf8_lossy(&v).to_string())
            }
            _ => return Err(bad()),
        };
        if let Some(v) = value {
            out.insert(name, v);
        }
    }
    Ok(out)
}

pub struct BedrockModel {
    pub model_id: String,
    pub region: String,
    pub base_url: String,
    pub auth: BedrockAuth,
    pub headers: Vec<(String, String)>,
    pub http: HttpSettings,
}

impl std::fmt::Debug for BedrockModel {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BedrockModel")
            .field("model_id", &self.model_id)
            .field("region", &self.region)
            .field("base_url", &self.base_url)
            .field("auth", &self.auth)
            .finish()
    }
}

impl BedrockModel {
    /// A model in `region`, at Bedrock's own endpoint for it.
    pub fn new(model_id: impl Into<String>, region: impl Into<String>, auth: BedrockAuth) -> Self {
        let region = region.into();
        BedrockModel {
            model_id: model_id.into(),
            base_url: format!("https://bedrock-runtime.{region}.amazonaws.com"),
            region,
            auth,
            headers: vec![],
            http: HttpSettings::default(),
        }
    }

    pub fn base_url(mut self, url: impl Into<String>) -> Self {
        self.base_url = url.into().trim_end_matches('/').to_string();
        self
    }

    pub fn headers(mut self, headers: Vec<(String, String)>) -> Self {
        self.headers = headers;
        self
    }

    pub fn http(mut self, http: HttpSettings) -> Self {
        self.http = http;
        self
    }

    fn url(&self, stream: bool) -> String {
        format!(
            "{}/model/{}/{}",
            self.base_url,
            uri_encode(&self.model_id, false),
            if stream {
                "converse-stream"
            } else {
                "converse"
            }
        )
    }

    /// The headers of one request: the caller's, then the authorization (a signature over the
    /// exact body sent). A provider's credentials are asked for here, once per request.
    pub async fn request_headers(
        &self,
        url: &str,
        body: &Value,
        o: &CallOptions,
    ) -> Result<Vec<(String, String)>> {
        let provided;
        let creds = match &self.auth {
            BedrockAuth::ApiKey(_) => None,
            BedrockAuth::SigV4(c) => Some(c),
            BedrockAuth::Provider(p) => {
                provided = p.provide().await?.credentials;
                Some(&provided)
            }
        };
        let mut out: Vec<(String, String)> = self.headers.clone();
        out.extend(o.headers.iter().cloned());
        match (&self.auth, creds) {
            (BedrockAuth::ApiKey(key), _) => {
                out.push(("authorization".into(), format!("Bearer {key}")));
            }
            (_, None) => {}
            (_, Some(creds)) => {
                let parsed = reqwest::Url::parse(url).ok();
                let host = parsed.as_ref().map_or(String::new(), |u| match u.port() {
                    Some(p) => format!("{}:{p}", u.host_str().unwrap_or_default()),
                    None => u.host_str().unwrap_or_default().to_string(),
                });
                let path = parsed
                    .as_ref()
                    .map_or("/".to_string(), |u| u.path().to_string());
                let query = parsed
                    .as_ref()
                    .and_then(|u| u.query().map(str::to_string))
                    .unwrap_or_default();
                let encoded = serde_json::to_vec(body).unwrap_or_default();
                out.extend(sign_v4(
                    "POST",
                    &path,
                    &query,
                    &[
                        ("host".into(), host),
                        ("content-type".into(), "application/json".into()),
                    ],
                    &encoded,
                    &self.region,
                    SERVICE,
                    creds,
                    &amz_date(std::time::SystemTime::now()),
                ));
            }
        }
        Ok(out)
    }

    fn thinking_budget(&self, o: &CallOptions) -> Option<u32> {
        let enabled = |v: Option<&Value>| {
            v.filter(|t| t.get("type").and_then(Value::as_str) == Some("enabled"))
                .and_then(|t| t.get("budgetTokens").or_else(|| t.get("budget_tokens")))
                .and_then(Value::as_u64)
                .map(|b| b as u32)
        };
        let bedrock = o.provider_options.get("bedrock");
        if let Some(b) = enabled(bedrock.and_then(|b| b.get("reasoningConfig"))) {
            return Some(b);
        }
        // A thinking level reaches Anthropic's models on Bedrock as Anthropic's own budget.
        if !self.model_id.contains("anthropic.") {
            return None;
        }
        if let Some(b) = enabled(
            o.provider_options
                .get("anthropic")
                .and_then(|a| a.get("thinking")),
        ) {
            return Some(b);
        }
        crate::providers::anthropic::anthropic_level_budget(o.reasoning.as_deref()?)
    }

    /// The request body of one call (the same for Converse and ConverseStream).
    pub fn request_body(&self, o: &CallOptions) -> Value {
        let budget = self.thinking_budget(o);
        let mut tools: Vec<Value> = if matches!(o.tool_choice, Some(ToolChoice::None)) {
            vec![]
        } else {
            o.tools
                .iter()
                .map(|t| {
                    json!({"toolSpec": {
                        "name": t.name,
                        "description": t.description,
                        "inputSchema": {"json": t.input_schema},
                    }})
                })
                .collect()
        };
        if let Some(f) = &o.response_format {
            tools.push(json!({"toolSpec": {
                "name": JSON_TOOL,
                "description": "Respond with a JSON object.",
                "inputSchema": {"json": f.schema},
            }}));
        }
        let tool_choice = if o.response_format.is_some() {
            json!({"tool": {"name": JSON_TOOL}})
        } else {
            match &o.tool_choice {
                Some(ToolChoice::Required) => json!({"any": {}}),
                Some(ToolChoice::Tool(name)) => json!({"tool": {"name": name}}),
                _ => json!({"auto": {}}),
            }
        };
        let mut additional = Map::new();
        if let Some(b) = budget {
            additional.insert(
                "thinking".into(),
                json!({"type": "enabled", "budget_tokens": b}),
            );
        }
        let bedrock = o.provider_options.get("bedrock").and_then(Value::as_object);
        if let Some(extra) = bedrock
            .and_then(|b| b.get("additionalModelRequestFields"))
            .and_then(Value::as_object)
        {
            for (k, v) in extra {
                additional.insert(k.clone(), v.clone());
            }
        }
        let max_tokens = o
            .max_output_tokens
            .map(|m| m + budget.unwrap_or(0))
            .or(budget.map(|b| b + 4096));
        let inference = compact(json!({
            "maxTokens": max_tokens,
            "temperature": if budget.is_some() { None } else { o.temperature },
        }));
        let mut body = Map::new();
        if let Some(s) = o.system.as_deref().filter(|s| !s.is_empty()) {
            body.insert("system".into(), json!([{"text": s}]));
        }
        body.insert("messages".into(), Value::Array(messages(o)));
        if inference.as_object().is_some_and(|m| !m.is_empty()) {
            body.insert("inferenceConfig".into(), inference);
        }
        if !tools.is_empty() {
            body.insert(
                "toolConfig".into(),
                json!({"tools": tools, "toolChoice": tool_choice}),
            );
        }
        if !additional.is_empty() {
            body.insert(
                "additionalModelRequestFields".into(),
                Value::Object(additional),
            );
        }
        for key in ["guardrailConfig", "performanceConfig"] {
            if let Some(v) = bedrock.and_then(|b| b.get(key)) {
                body.insert(key.into(), v.clone());
            }
        }
        Value::Object(body)
    }
}

/// `image/png` -> `png`; Bedrock names image formats without the type.
fn image_format(media_type: &str) -> Option<&'static str> {
    Some(match media_type {
        "image/png" => "png",
        "image/jpeg" | "image/jpg" => "jpeg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        _ => return None,
    })
}

fn document_format(media_type: &str) -> Option<&'static str> {
    Some(match media_type {
        "application/pdf" => "pdf",
        "text/csv" => "csv",
        "text/html" => "html",
        "text/plain" => "txt",
        "text/markdown" => "md",
        "application/msword" => "doc",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document" => "docx",
        "application/vnd.ms-excel" => "xls",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" => "xlsx",
        _ => return None,
    })
}

fn file_block(media_type: &str, source: Value, documents: &mut usize) -> Option<Value> {
    if let Some(format) = image_format(media_type) {
        return Some(json!({"image": {"format": format, "source": source}}));
    }
    let format = document_format(media_type)?;
    *documents += 1;
    Some(json!({"document": {
        "format": format,
        "name": format!("document-{documents}"),
        "source": source,
    }}))
}

/// An `s3://bucket/key` location as Converse's source (`s3Location`); anything else is not one
/// Bedrock reads (it takes no web address).
fn s3_source(url: &str) -> Option<Value> {
    url.get(..5)
        .filter(|p| p.eq_ignore_ascii_case("s3://"))
        .map(|_| json!({"s3Location": {"uri": url}}))
}

fn messages(o: &CallOptions) -> Vec<Value> {
    let mut documents = 0usize;
    let mut out: Vec<(Role, Vec<Value>)> = vec![];
    for m in &o.messages {
        let mut blocks: Vec<Value> = vec![];
        for p in &m.content {
            let block = match (m.role, p) {
                (Role::System | Role::User, ContentPart::Text(t)) => Some(json!({"text": t})),
                // Bedrock takes bytes or an S3 location, not a web address.
                (
                    Role::User,
                    ContentPart::File {
                        data: Some(data),
                        media_type,
                        ..
                    },
                ) => file_block(media_type, json!({"bytes": data}), &mut documents),
                (
                    Role::User,
                    ContentPart::File {
                        data: None,
                        url: Some(url),
                        media_type,
                        ..
                    },
                ) => {
                    s3_source(url).and_then(|source| file_block(media_type, source, &mut documents))
                }
                (
                    Role::Assistant,
                    ContentPart::Reasoning {
                        text,
                        signature: Some(sig),
                    },
                ) => Some(
                    json!({"reasoningContent": {"reasoningText": {"text": text, "signature": sig}}}),
                ),
                (Role::Assistant, ContentPart::Text(t)) if !t.is_empty() => {
                    Some(json!({"text": t}))
                }
                (
                    Role::Assistant,
                    ContentPart::ToolCall {
                        tool_call_id,
                        tool_name,
                        input,
                        ..
                    },
                ) => {
                    let input = if input.is_null() {
                        json!({})
                    } else {
                        input.clone()
                    };
                    Some(
                        json!({"toolUse": {"toolUseId": tool_call_id, "name": tool_name, "input": input}}),
                    )
                }
                (
                    Role::Tool,
                    ContentPart::ToolResult {
                        tool_call_id,
                        output,
                        ..
                    },
                ) => {
                    let content: Vec<Value> = match output.content_parts() {
                        Some(parts) => parts
                            .iter()
                            .filter_map(|part| {
                                match part {
                                ToolContentPart::Text(t) => Some(json!({"text": t})),
                                ToolContentPart::File {
                                    media_type,
                                    data: ToolFileData::Base64(b64),
                                    ..
                                } => image_format(media_type).map(|format| {
                                    json!({"image": {"format": format, "source": {"bytes": b64}}})
                                }),
                                ToolContentPart::File {
                                    media_type,
                                    data: ToolFileData::Url(url),
                                    ..
                                } => image_format(media_type).zip(s3_source(url)).map(
                                    |(format, source)| {
                                        json!({"image": {"format": format, "source": source}})
                                    },
                                ),
                            }
                            })
                            .collect(),
                        None => vec![json!({"text": output.text()})],
                    };
                    Some(json!({"toolResult": compact(json!({
                        "toolUseId": tool_call_id,
                        "content": content,
                        "status": if output.is_error() { Some("error") } else { None },
                    }))}))
                }
                _ => None,
            };
            blocks.extend(block);
        }
        if blocks.is_empty() {
            continue;
        }
        let role = if m.role == Role::Assistant {
            Role::Assistant
        } else {
            Role::User
        };
        match out.last_mut() {
            Some((last, content)) if *last == role => content.extend(blocks),
            _ => out.push((role, blocks)),
        }
    }
    out.into_iter()
        .map(|(role, content)| json!({"role": role.as_str(), "content": content}))
        .collect()
}

fn map_finish(r: Option<&str>, json: bool) -> FinishReason {
    match r {
        Some("end_turn" | "stop_sequence") => FinishReason::Stop,
        Some("max_tokens" | "model_context_window_exceeded") => FinishReason::Length,
        Some("tool_use") if json => FinishReason::Stop,
        Some("tool_use") => FinishReason::ToolCalls,
        Some("content_filtered" | "guardrail_intervened") => FinishReason::ContentFilter,
        None => FinishReason::Unknown,
        Some(_) => FinishReason::Other,
    }
}

fn usage_of(u: Option<&Value>) -> Usage {
    let Some(u) = u.filter(|u| u.is_object()) else {
        return Usage::default();
    };
    let write = u64_of(u.get("cacheWriteInputTokens"));
    let read = u64_of(u.get("cacheReadInputTokens"));
    let input = u64_of(u.get("inputTokens")) + write + read;
    let output = u64_of(u.get("outputTokens"));
    Usage {
        input_tokens: input,
        output_tokens: output,
        total_tokens: input + output,
        cached_input_tokens: read,
        cache_write_tokens: write,
        ..Default::default()
    }
}

fn s(v: Option<&Value>) -> String {
    v.and_then(Value::as_str).unwrap_or_default().to_string()
}

/// The HTTP status an exception inside a stream stands for, so that it is treated as the same
/// answer before the stream would be. `None` (asked again): `modelStreamErrorException`, which
/// says to retry, and a name that is not known here.
fn stream_error_status(name: &str) -> Option<u16> {
    Some(match name.to_ascii_lowercase().as_str() {
        "validationexception" | "servicequotaexceededexception" => 400,
        "accessdeniedexception" | "unrecognizedclientexception" | "expiredtokenexception" => 403,
        "resourcenotfoundexception" => 404,
        "modeltimeoutexception" => 408,
        "modelerrorexception" => 424,
        "throttlingexception" | "modelnotreadyexception" => 429,
        "internalserverexception" => 500,
        "serviceunavailableexception" => 503,
        _ => return None,
    })
}

#[async_trait::async_trait]
impl LanguageModel for BedrockModel {
    fn provider(&self) -> &str {
        "amazon-bedrock"
    }

    fn model_id(&self) -> &str {
        &self.model_id
    }

    fn stream_retry(&self) -> Option<StreamRetry> {
        Some(StreamRetry::of(&self.http))
    }

    async fn do_generate(&self, o: CallOptions) -> Result<ModelResponse> {
        let json = o.response_format.is_some();
        let body = self.request_body(&o);
        let url = self.url(false);
        let headers = self.request_headers(&url, &body, &o).await?;
        let res = post_json(&self.http, &url, &headers, &body, &o.cancel).await?;
        let j = read_json(res).await?;
        let mut out = ModelResponse::default();
        for block in j
            .pointer("/output/message/content")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            if let Some(t) = block.get("text").and_then(Value::as_str) {
                out.text.push_str(t);
            } else if let Some(r) = block.pointer("/reasoningContent/reasoningText") {
                out.reasoning.push_str(&s(r.get("text")));
                out.reasoning_signature = r
                    .get("signature")
                    .and_then(Value::as_str)
                    .map(str::to_string);
            } else if let Some(t) = block.get("toolUse") {
                let input = t.get("input").cloned().unwrap_or(json!({})).to_string();
                if json && t.get("name").and_then(Value::as_str) == Some(JSON_TOOL) {
                    out.text.push_str(&input);
                } else {
                    out.tool_calls.push(ModelToolCall {
                        tool_call_id: s(t.get("toolUseId")),
                        tool_name: s(t.get("name")),
                        input_text: input,
                        signature: None,
                    });
                }
            }
        }
        out.finish_reason = map_finish(j.get("stopReason").and_then(Value::as_str), json);
        out.usage = usage_of(j.get("usage"));
        Ok(out)
    }

    async fn do_stream(&self, o: CallOptions) -> Result<PartStream> {
        let json = o.response_format.is_some();
        let body = self.request_body(&o);
        let url = self.url(true);
        let headers = self.request_headers(&url, &body, &o).await?;
        let res = post_json(&self.http, &url, &headers, &body, &o.cancel).await?;
        let stream = async_stream::try_stream! {
            // index -> (id, name, input)
            let mut tools: HashMap<u64, (String, String, String)> = HashMap::new();
            let mut finish = FinishReason::Unknown;
            let mut usage = Usage::default();
            let mut decoder = EventStreamDecoder::new();
            let mut bytes = res.bytes_stream();
            while let Some(chunk) = bytes.next().await {
                let chunk = chunk.map_err(|e| Error::Api {
                    message: format!("The response stream failed: {}", e.without_url()),
                    status: None,
                    body: None,
                    url: url.clone(),
                })?;
                for msg in decoder.push(&chunk)? {
                    let payload: Value = serde_json::from_slice(&msg.payload).unwrap_or(Value::Null);
                    let kind = msg.headers.get(":message-type").map(String::as_str);
                    if kind != Some("event") {
                        let name = msg
                            .headers
                            .get(":exception-type")
                            .or_else(|| msg.headers.get(":error-code"))
                            .cloned()
                            .unwrap_or_else(|| "error".into());
                        let text = payload
                            .get("message")
                            .or_else(|| payload.get("Message"))
                            .and_then(Value::as_str)
                            .map(str::to_string)
                            .or_else(|| msg.headers.get(":error-message").cloned())
                            .unwrap_or_default();
                        Err(Error::Api {
                            message: format!("{name}: {text}"),
                            status: stream_error_status(&name),
                            body: Some(String::from_utf8_lossy(&msg.payload).to_string()),
                            url: url.clone(),
                        })?;
                    }
                    let index = payload.get("contentBlockIndex").and_then(Value::as_u64).unwrap_or(0);
                    match msg.headers.get(":event-type").map(String::as_str) {
                        Some("contentBlockStart") => {
                            if let Some(t) = payload.pointer("/start/toolUse") {
                                tools.insert(index, (s(t.get("toolUseId")), s(t.get("name")), String::new()));
                            }
                        }
                        Some("contentBlockDelta") => {
                            let delta = payload.get("delta").cloned().unwrap_or(Value::Null);
                            if let Some(t) = delta.get("text").and_then(Value::as_str) {
                                yield StreamPart::TextDelta(t.to_string());
                            } else if let Some(part) = delta.pointer("/toolUse/input").and_then(Value::as_str) {
                                let is_json = json && tools.get(&index).is_some_and(|t| t.1 == JSON_TOOL);
                                if is_json {
                                    if !part.is_empty() {
                                        yield StreamPart::TextDelta(part.to_string());
                                    }
                                } else if let Some(t) = tools.get_mut(&index) {
                                    t.2.push_str(part);
                                }
                            } else if let Some(r) = delta.get("reasoningContent") {
                                if let Some(t) = r.get("text").and_then(Value::as_str) {
                                    yield StreamPart::ReasoningDelta(t.to_string());
                                }
                                if let Some(sig) = r.get("signature").and_then(Value::as_str) {
                                    yield StreamPart::ReasoningSignature(sig.to_string());
                                }
                            }
                        }
                        Some("contentBlockStop") => {
                            if let Some((id, name, input)) = tools.remove(&index)
                                && !(json && name == JSON_TOOL)
                            {
                                yield StreamPart::ToolCall(ModelToolCall {
                                    tool_call_id: if id.is_empty() { format!("tooluse_{index}") } else { id },
                                    tool_name: name,
                                    input_text: if input.is_empty() { "{}".into() } else { input },
                                    signature: None,
                                });
                            }
                        }
                        Some("messageStop") => {
                            finish = map_finish(payload.get("stopReason").and_then(Value::as_str), json);
                        }
                        Some("metadata") => {
                            usage = usage_of(payload.get("usage"));
                        }
                        _ => {}
                    }
                }
            }
            yield StreamPart::Finish { finish_reason: finish, usage };
        };
        Ok(stream.boxed())
    }
}

/// The credentials and region of a spec: `provider_options` (`region`, `accessKeyId`,
/// `secretAccessKey`, `sessionToken`) first, then the standard `AWS_*` environment variables.
/// A Bedrock API key (the spec's key, or `AWS_BEARER_TOKEN_BEDROCK`) wins over AWS credentials,
/// as in the AI SDK. Without keys: a shared profile (`provider_options.profile`, else
/// `AWS_PROFILE`: its keys, a role through STS, its SSO login or its `credential_process`), or -
/// with `credentialProvider: "default"` - the AWS SDK's default chain (the environment, the
/// profile, a web identity, a container's or an instance's role). `credentialProcess` (`true` /
/// `false` / `{ enabled, allow, deny, timeoutMs }`, [`CredentialProcessPolicy`]) says whether a
/// profile's program may run; default on, as in the AWS SDK.
pub fn bedrock_auth_of(
    provider_options: &Map<String, Value>,
    api_key: Option<String>,
    env: &EnvReader,
) -> Result<(String, BedrockAuth)> {
    let opt = |key: &str, var: &str| {
        provider_options
            .get(key)
            .and_then(Value::as_str)
            .map(str::to_string)
            .filter(|v| !v.is_empty())
            .or_else(|| env(var).filter(|v| !v.is_empty()))
    };
    let region = opt("region", "AWS_REGION").ok_or_else(|| {
        Error::Config("amazon-bedrock: no region - set providerOptions.region or AWS_REGION".into())
    })?;
    if let Some(key) = api_key
        .filter(|k| !k.is_empty())
        .or_else(|| env("AWS_BEARER_TOKEN_BEDROCK").filter(|k| !k.is_empty()))
    {
        return Ok((region, BedrockAuth::ApiKey(key)));
    }
    if let (Some(access_key_id), Some(secret_access_key)) = (
        opt("accessKeyId", "AWS_ACCESS_KEY_ID"),
        opt("secretAccessKey", "AWS_SECRET_ACCESS_KEY"),
    ) {
        return Ok((
            region,
            BedrockAuth::SigV4(AwsCredentials {
                access_key_id,
                secret_access_key,
                session_token: opt("sessionToken", "AWS_SESSION_TOKEN"),
            }),
        ));
    }
    let profile = provider_options
        .get("profile")
        .and_then(Value::as_str)
        .filter(|p| !p.is_empty())
        .map(str::to_string);
    let credential_process = match provider_options.get("credentialProcess") {
        None | Some(Value::Null) => CredentialProcessPolicy::default(),
        Some(v) => CredentialProcessPolicy::from_value(v)
            .map_err(|why| Error::Config(format!("amazon-bedrock: {why}")))?,
    };
    match provider_options.get("credentialProvider") {
        None => {}
        Some(Value::String(s)) if s == "default" => {
            let chain = CredentialChain::new(env.clone(), profile)
                .with_credential_process(credential_process)
                .with_region(Some(region.clone()));
            return Ok((
                region,
                BedrockAuth::Provider(Arc::new(CachedCredentials::new(Arc::new(chain)))),
            ));
        }
        Some(_) => {
            return Err(Error::Config(
                "amazon-bedrock: providerOptions.credentialProvider takes \"default\" (the AWS SDK's chain); a provider of your own goes in BedrockAuth::Provider".into(),
            ));
        }
    }
    if profile.is_some() || env("AWS_PROFILE").is_some_and(|p| !p.is_empty()) {
        let source = ProfileCredentials::new(env.clone(), profile)
            .with_credential_process(credential_process)
            .with_region(Some(region.clone()));
        return Ok((
            region,
            BedrockAuth::Provider(Arc::new(CachedCredentials::new(Arc::new(source)))),
        ));
    }
    Err(Error::Config(
        "amazon-bedrock: no credentials - set apiKey (a Bedrock API key), accessKeyId and secretAccessKey through providerOptions or AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY, a profile (providerOptions.profile or AWS_PROFILE), or credentialProvider: \"default\"".into(),
    ))
}
