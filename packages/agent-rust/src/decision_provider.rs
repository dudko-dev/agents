//! `config.decision_model_spec` (`decision-provider.ts`, the Dart port's `decision_provider.dart`):
//! a decision model the agent builds and calls itself, with the user's key. The request goes
//! through a [`DecisionPost`]: the safe fetch (`tools/safe_fetch.rs`) under
//! [`decision_egress_policy`] - exactly the API's host, scheme and port, POST only, no redirect,
//! the answer's size and time bounded, and no private or loopback address unless
//! `allow_private_network` - whatever the agent's own `egress` is. A security boundary: every
//! guard has a test (`tests/decision_provider.rs`, `guard_*`) and a mutation check.
//!
//! Built in: Google's and OpenAI's Decisions APIs, OpenRouter's, TypeSafe's Jev, and an OpenAI-compatible server
//! of yours that returns token logprobs (`decision_logprobs.rs`). The Node core reaches the first
//! three through the AI SDK's providers; here they are spoken over plain HTTP, the same requests
//! and answers as the Dart port's.

use crate::decision::{DecisionAnswer, DecisionModel, DecisionQuestion, DecisionUsage};
use crate::decision_logprobs::LogprobsDecisionModel;
use crate::error::{Error, Result};
use crate::providers::registry::CredentialStore;
use crate::tools::safe_fetch::{EgressPolicy, EgressProtocol, FetchInit, SafeFetch};
use serde_json::{Map, Value, json};
use std::sync::Arc;
use tokio_util::sync::CancellationToken;
use url::Url;

/// `google` | `openai` | `openrouter` | `typesafe` | `openai-compatible`
pub const DECISION_PROVIDERS: [&str; 5] = [
    "google",
    "openai",
    "openrouter",
    "typesafe",
    "openai-compatible",
];

fn public_base(provider: &str) -> Option<&'static str> {
    match provider {
        "google" => Some("https://generativelanguage.googleapis.com/v1beta"),
        "openai" => Some("https://api.openai.com/v1"),
        "openrouter" => Some("https://openrouter.ai/api/alpha"),
        "typesafe" => Some("https://api.typesafe.ai/v1"),
        _ => None,
    }
}

/// An answer is a few hundred bytes; a megabyte is not an answer.
pub const DECISION_MAX_RESPONSE_BYTES: u64 = 1_000_000;
/// The guard's own ceiling. The decision's real deadline is `decision.timeout_ms`.
pub const DECISION_REQUEST_TIMEOUT_MS: u64 = 15_000;

/// `config.decision_model_spec` (`IDecisionModelSpec`). Its `Debug` prints neither the key nor
/// the headers.
#[derive(Clone, Default)]
pub struct DecisionModelSpec {
    /// One of [`DECISION_PROVIDERS`].
    pub provider_type: String,
    /// e.g. `gemini-decision-1`, `gpt-6-luna`, `typesafe/jev-1.13`, or your server's model.
    pub model: String,
    /// Where the key is kept in the agent's `CredentialStore` (the Dart port's way).
    pub credential_ref: Option<String>,
    /// The key itself (the Node core's way: a server's config from its environment). It reaches
    /// the API's host only.
    pub api_key: Option<String>,
    /// Replaces the public endpoint (a gateway of yours that holds the key: the key is then
    /// optional). Required for `openai-compatible`: the server's `/v1` base.
    pub base_url: Option<String>,
    /// Extra request headers (e.g. a gateway's own).
    pub headers: Vec<(String, String)>,
    /// Let the API itself be on a private / loopback address (a local server). Widens nothing
    /// else.
    pub allow_private_network: bool,
}

impl std::fmt::Debug for DecisionModelSpec {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DecisionModelSpec")
            .field("provider_type", &self.provider_type)
            .field("model", &self.model)
            .field("credential_ref", &self.credential_ref)
            .field("base_url", &self.base_url)
            .field("allow_private_network", &self.allow_private_network)
            .finish_non_exhaustive()
    }
}

impl DecisionModelSpec {
    pub fn new(provider_type: impl Into<String>, model: impl Into<String>) -> Self {
        DecisionModelSpec {
            provider_type: provider_type.into(),
            model: model.into(),
            ..Default::default()
        }
    }
}

fn config_error(message: impl Into<String>) -> Error {
    Error::Config(message.into())
}

/// The API's base: the spec's `base_url`, or the provider's public endpoint. http(s) only.
pub fn decision_base_url(spec: &DecisionModelSpec) -> Result<Url> {
    let raw = spec
        .base_url
        .clone()
        .or_else(|| public_base(&spec.provider_type).map(str::to_string))
        .ok_or_else(|| {
            config_error(format!(
                "decisionModel: provider \"{}\" needs a baseURL (your server's /v1)",
                spec.provider_type
            ))
        })?;
    let url = Url::parse(&raw).map_err(|_| {
        let shown: String = raw.chars().take(80).collect();
        config_error(format!("decisionModel: baseURL \"{shown}\" is not a URL"))
    })?;
    if url.scheme() != "https" && url.scheme() != "http" {
        return Err(config_error("decisionModel: baseURL must be http(s)"));
    }
    if url.host_str().is_none_or(str::is_empty) {
        let shown: String = raw.chars().take(80).collect();
        return Err(config_error(format!(
            "decisionModel: baseURL \"{shown}\" is not a URL"
        )));
    }
    Ok(url)
}

/// The policy a decision call is made under (`decisionEgressPolicy`): exactly `base`'s host,
/// scheme and port, POST only, no redirect, the answer bounded in bytes and time. It is not the
/// agent's `egress` policy and takes nothing from it.
pub fn decision_egress_policy_for(base: &Url, allow_private_network: bool) -> EgressPolicy {
    let https = base.scheme() == "https";
    EgressPolicy {
        allow: vec![base.host_str().unwrap_or_default().to_string()],
        protocols: vec![if https {
            EgressProtocol::Https
        } else {
            EgressProtocol::Http
        }],
        ports: vec![
            base.port_or_known_default()
                .unwrap_or(if https { 443 } else { 80 }),
        ],
        methods: vec!["POST".into()],
        allow_private_network,
        max_redirects: Some(0),
        max_response_bytes: Some(DECISION_MAX_RESPONSE_BYTES),
        timeout_ms: Some(DECISION_REQUEST_TIMEOUT_MS),
        ..Default::default()
    }
}

/// [`decision_egress_policy_for`] the spec's base.
pub fn decision_egress_policy(spec: &DecisionModelSpec) -> Result<EgressPolicy> {
    let base = decision_base_url(spec)?;
    Ok(decision_egress_policy_for(
        &base,
        spec.allow_private_network,
    ))
}

/// The post a decision call is made through: the safe fetch under a decision policy. Every URL
/// it is given is judged by that policy (the host, the scheme, the port, the method).
#[derive(Clone)]
pub struct DecisionPost {
    fetch: Arc<SafeFetch>,
}

impl DecisionPost {
    pub fn new(policy: &EgressPolicy) -> Self {
        DecisionPost {
            fetch: Arc::new(SafeFetch::new(policy)),
        }
    }

    /// POST `body` to `url`; the status and the text of the answer. A refusal, a redirect, an
    /// answer over the size cap or past the time limit is an error; a stop is
    /// [`Error::Aborted`].
    pub async fn post(
        &self,
        url: &str,
        headers: Vec<(String, String)>,
        body: String,
        cancel: CancellationToken,
    ) -> Result<(u16, String)> {
        let response = self
            .fetch
            .fetch(
                url,
                FetchInit {
                    method: Some("POST".into()),
                    headers,
                    body: Some(body.into_bytes()),
                    cancel: Some(cancel),
                    ..Default::default()
                },
            )
            .await?;
        let status = response.status();
        let text = response.text().await?;
        Ok((status, text))
    }
}

/// Set a header, replacing one of the same name (any case).
pub(crate) fn put_header(headers: &mut Vec<(String, String)>, name: &str, value: &str) {
    let name = name.to_lowercase();
    headers.retain(|(k, _)| k.to_lowercase() != name);
    headers.push((name, value.to_string()));
}

/// `: <the API's own error message, cut to 120 characters>`, or nothing.
pub(crate) fn api_error_message(text: &str) -> String {
    let message = match serde_json::from_str::<Value>(text)
        .ok()
        .and_then(|j| j.get("error").cloned())
    {
        Some(Value::String(s)) => s,
        Some(Value::Object(o)) => match o.get("message") {
            Some(Value::String(s)) => s.clone(),
            Some(Value::Null) | None => String::new(),
            Some(other) => other.to_string(),
        },
        _ => String::new(),
    };
    if message.is_empty() {
        return String::new();
    }
    if message.chars().count() > 120 {
        format!(": {}…", message.chars().take(120).collect::<String>())
    } else {
        format!(": {message}")
    }
}

/// The question key sent to an API: the agent's own ids could break a vendor's key rules.
const QUESTION_KEY: &str = "decision";

fn criterion(o: &crate::decision::DecisionOption) -> String {
    match o.description.as_deref() {
        Some(d) if !d.trim().is_empty() => d.to_string(),
        _ => o.id.clone(),
    }
}

// The API refuses an empty state (Google's answers 400 "Missing text in content"), and a question
// asked without a context is its own subject.
fn state_of(q: &DecisionQuestion) -> String {
    match q.context.as_deref() {
        Some(c) if !c.trim().is_empty() => c.to_string(),
        _ => q.prompt.clone(),
    }
}

fn tokens(u: Option<&Value>, key: &str) -> Option<u64> {
    u.and_then(|u| u.get(key))
        .and_then(Value::as_f64)
        .map(|n| n as u64)
}

/// One of the Decisions APIs over HTTP (`google`, `openai`, `openrouter`): the same request and
/// answer as the AI SDK's provider. No `Debug`: it holds a key.
pub struct HttpDecisionModel {
    provider_type: String,
    model: String,
    url: String,
    post: DecisionPost,
    api_key: Option<String>,
    headers: Vec<(String, String)>,
    name: String,
}

impl HttpDecisionModel {
    pub fn new(
        provider_type: &str,
        model: &str,
        base: &Url,
        post: DecisionPost,
        api_key: Option<String>,
        headers: Vec<(String, String)>,
        name: Option<String>,
    ) -> Self {
        let base = base.as_str().trim_end_matches('/');
        HttpDecisionModel {
            provider_type: provider_type.to_string(),
            model: model.to_string(),
            // TypeSafe's Jev answers at `/systemone`; the others at `/decisions`.
            url: if provider_type == "typesafe" {
                format!("{base}/systemone")
            } else {
                format!("{base}/decisions")
            },
            post,
            api_key: api_key.filter(|k| !k.is_empty()),
            headers,
            name: name.unwrap_or_else(|| format!("{provider_type}:{model}")),
        }
    }

    fn body(&self, question: &DecisionQuestion) -> Value {
        let criteria: Map<String, Value> = question
            .options
            .iter()
            .map(|o| (o.id.clone(), json!(criterion(o))))
            .collect();
        let state = state_of(question);
        match self.provider_type.as_str() {
            "google" => json!({
                "model": self.model,
                "input": [{"type": "text", "text": state}],
                "questions": {QUESTION_KEY: {
                    "type": "choice",
                    "instructions": question.prompt,
                    "criteria": criteria,
                }},
            }),
            "openai" => json!({
                "model": self.model,
                "input": [{"role": "user", "content": [{"type": "input_text", "text": state}]}],
                "questions": [{
                    "type": "choice",
                    "name": QUESTION_KEY,
                    "instructions": question.prompt,
                    "choices": question.options.iter().map(|o| json!({
                        "value": o.id,
                        "description": criterion(o),
                    })).collect::<Vec<_>>(),
                }],
            }),
            // TypeSafe takes the state as one string.
            "typesafe" => json!({
                "model": self.model,
                "state": state,
                "questions": {QUESTION_KEY: {
                    "type": "choice",
                    "instructions": question.prompt,
                    "criteria": criteria,
                }},
            }),
            _ => json!({
                "model": self.model,
                "state": [{"type": "text", "text": state}],
                "questions": {QUESTION_KEY: {
                    "type": "choice",
                    "instructions": question.prompt,
                    "criteria": criteria,
                }},
            }),
        }
    }
}

#[async_trait::async_trait]
impl DecisionModel for HttpDecisionModel {
    fn name(&self) -> Option<String> {
        Some(self.name.clone())
    }

    async fn decide(
        &self,
        question: &DecisionQuestion,
        cancel: CancellationToken,
    ) -> Result<DecisionAnswer> {
        let mut headers = vec![("content-type".to_string(), "application/json".to_string())];
        for (k, v) in &self.headers {
            put_header(&mut headers, k, v);
        }
        if let Some(key) = &self.api_key {
            if self.provider_type == "google" {
                put_header(&mut headers, "x-goog-api-key", key);
            } else {
                put_header(&mut headers, "authorization", &format!("Bearer {key}"));
            }
        }
        let (status, text) = self
            .post
            .post(&self.url, headers, self.body(question).to_string(), cancel)
            .await?;
        let provider = &self.provider_type;
        if !(200..300).contains(&status) {
            return Err(Error::msg(format!(
                "decisionModel: {provider} answered {status}{}",
                api_error_message(&text)
            )));
        }
        let j: Value = serde_json::from_str(&text)
            .ok()
            .filter(Value::is_object)
            .ok_or_else(|| Error::msg(format!("decisionModel: {provider} did not answer JSON")))?;
        let u = j.get("usage").filter(|u| u.is_object());
        let mut choice = Value::Null;
        let mut probabilities: Vec<(String, Value)> = vec![];
        let usage;
        if provider == "openai" {
            let answer = j.get("answers").and_then(Value::as_array).and_then(|a| {
                a.iter()
                    .find(|a| a.get("name") == Some(&json!(QUESTION_KEY)))
            });
            if let Some(answer) = answer.filter(|a| a.get("type") == Some(&json!("choice"))) {
                choice = answer.get("choice").cloned().unwrap_or(Value::Null);
                if let Some(list) = answer.get("probabilities").and_then(Value::as_array) {
                    for p in list.iter().filter(|p| p.is_object()) {
                        let value = match p.get("value") {
                            Some(Value::String(s)) => s.clone(),
                            Some(other) => other.to_string(),
                            None => "null".into(),
                        };
                        probabilities
                            .push((value, p.get("probability").cloned().unwrap_or(Value::Null)));
                    }
                }
            }
            usage = u.map(|u| DecisionUsage {
                input_tokens: tokens(Some(u), "input_tokens"),
                output_tokens: tokens(Some(u), "output_tokens"),
            });
        } else {
            let answer = j
                .get("answers")
                .and_then(Value::as_object)
                .and_then(|a| a.get(QUESTION_KEY))
                .filter(|a| a.get("type") == Some(&json!("choice")));
            if let Some(answer) = answer {
                choice = answer.get("choice").cloned().unwrap_or(Value::Null);
                if let Some(p) = answer.get("probabilities").and_then(Value::as_object) {
                    probabilities = p.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
                }
            }
            usage = u.map(|u| {
                if provider == "google" {
                    DecisionUsage {
                        input_tokens: tokens(Some(u), "total_input_tokens"),
                        output_tokens: tokens(Some(u), "total_output_tokens"),
                    }
                } else {
                    DecisionUsage {
                        input_tokens: tokens(Some(u), "input_tokens"),
                        output_tokens: tokens(Some(u), "output_tokens"),
                    }
                }
            });
        }
        let choice = choice.as_str().unwrap_or_default().to_string();
        let probability = probabilities
            .iter()
            .find(|(k, _)| *k == choice)
            .and_then(|(_, v)| v.as_f64());
        Ok(DecisionAnswer {
            choice: json!(choice),
            // A model that returns no distribution gets confidence 0, so its answers are never
            // used: a threshold needs a probability, not a guess at one.
            confidence: json!(probability.unwrap_or(0.0)),
            usage,
        })
    }
}

/// The spec's checks (`validate`): a configuration error for a spec that cannot work.
fn validate(spec: &DecisionModelSpec) -> Result<Url> {
    if !DECISION_PROVIDERS.contains(&spec.provider_type.as_str()) {
        return Err(config_error(format!(
            "decisionModel: unknown provider \"{}\" (known: {}); pass a DecisionModel for anything else",
            spec.provider_type,
            DECISION_PROVIDERS.join(", ")
        )));
    }
    if spec.model.is_empty() {
        return Err(config_error("decisionModel: `model` is required"));
    }
    // `openai-compatible` has no public endpoint: without a base URL this is its error.
    let base = decision_base_url(spec)?;
    let keyed = spec.api_key.as_deref().is_some_and(|k| !k.is_empty())
        || spec
            .credential_ref
            .as_deref()
            .is_some_and(|r| !r.is_empty());
    if spec.provider_type != "openai-compatible" && !keyed && spec.base_url.is_none() {
        return Err(config_error(format!(
            "decisionModel: provider \"{}\" needs an apiKey or a credentialRef",
            spec.provider_type
        )));
    }
    Ok(base)
}

/// A spec -> the model the agent asks (`resolveDecisionModel`). Checked here: a spec that cannot
/// work is [`Error::Config`] (`create_agent` calls this, so it fails there, not mid-run).
pub async fn resolve_decision_model(
    spec: &DecisionModelSpec,
    credentials: Option<&dyn CredentialStore>,
) -> Result<Arc<dyn DecisionModel>> {
    let base = validate(spec)?;
    let api_key = match spec.credential_ref.as_deref().filter(|r| !r.is_empty()) {
        Some(r) => {
            let store = credentials.ok_or_else(|| {
                config_error(format!(
                    "decisionModel: credentialRef \"{r}\" is set but no CredentialStore was provided to the agent"
                ))
            })?;
            Some(
                store
                    .get_api_key(r)
                    .await?
                    .filter(|k| !k.is_empty())
                    .ok_or_else(|| {
                        config_error(format!(
                            "decisionModel: no API key found in the CredentialStore for credentialRef \"{r}\""
                        ))
                    })?,
            )
        }
        None => spec.api_key.clone().filter(|k| !k.is_empty()),
    };
    let post = DecisionPost::new(&decision_egress_policy_for(
        &base,
        spec.allow_private_network,
    ));
    let name = format!("{}:{}", spec.provider_type, spec.model);
    if spec.provider_type == "openai-compatible" {
        return Ok(Arc::new(LogprobsDecisionModel::new(
            base.as_str(),
            &spec.model,
            post,
            api_key,
            spec.headers.clone(),
            Some(name),
            None,
        )));
    }
    Ok(Arc::new(HttpDecisionModel::new(
        &spec.provider_type,
        &spec.model,
        &base,
        post,
        api_key,
        spec.headers.clone(),
        Some(name),
    )))
}

/// A decision model named in one line, as an environment carries it
/// (`parseDecisionModelSpec`): `<provider>:<model>`, and for your own server
/// `openai-compatible:<base URL>#<model>`. The key is NOT in the line: the host adds it.
pub fn parse_decision_model_spec(value: &str) -> Result<DecisionModelSpec> {
    let text = value.trim();
    let shown: String = text.chars().take(80).collect();
    let (provider, rest) = match text.find(':') {
        Some(at) if at > 0 => (text[..at].trim(), text[at + 1..].trim()),
        _ => ("", ""),
    };
    let forms = format!(
        "{} or openai-compatible:<base URL>#<model>",
        DECISION_PROVIDERS
            .iter()
            .filter(|p| **p != "openai-compatible")
            .map(|p| format!("{p}:<model>"))
            .collect::<Vec<_>>()
            .join(", ")
    );
    if !DECISION_PROVIDERS.contains(&provider) || rest.is_empty() {
        return Err(config_error(format!(
            "a decision model is {forms}; got \"{shown}\""
        )));
    }
    if provider == "openai-compatible" {
        let (base_url, model) = match rest.rfind('#') {
            Some(hash) if hash > 0 => (rest[..hash].trim(), rest[hash + 1..].trim()),
            _ => ("", ""),
        };
        if base_url.is_empty() || model.is_empty() {
            return Err(config_error(format!(
                "a decision model on your own server is openai-compatible:<base URL>#<model>; got \"{shown}\""
            )));
        }
        let spec = DecisionModelSpec {
            base_url: Some(base_url.to_string()),
            ..DecisionModelSpec::new(provider, model)
        };
        decision_base_url(&spec)?;
        return Ok(spec);
    }
    Ok(DecisionModelSpec::new(provider, rest))
}
