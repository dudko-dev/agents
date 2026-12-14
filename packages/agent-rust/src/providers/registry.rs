//! From a spec to a model (`providers/registry.ts`): which provider, which endpoint, and where
//! the key comes from. A key is named by a `credential_ref` and read from the host's
//! [`CredentialStore`] when the agent is built; an inline `api_key` works and is warned about.

use crate::error::{Error, Result};
use crate::llm::model::LanguageModel;
use crate::providers::anthropic::AnthropicModel;
use crate::providers::google::GoogleModel;
use crate::providers::http_util::HttpSettings;
use crate::providers::openai_compatible::OpenAICompatibleModel;
use std::collections::HashMap;
use std::sync::Arc;

/// Where API keys live. The agent never stores a key: it asks for one by its reference.
#[async_trait::async_trait]
pub trait CredentialStore: Send + Sync {
    async fn get_api_key(&self, credential_ref: &str) -> Result<Option<String>>;
}

/// Keys in a map (tests, a server that reads them from its environment).
#[derive(Default)]
pub struct MapCredentialStore(pub HashMap<String, String>);

#[async_trait::async_trait]
impl CredentialStore for MapCredentialStore {
    async fn get_api_key(&self, credential_ref: &str) -> Result<Option<String>> {
        Ok(self.0.get(credential_ref).cloned())
    }
}

/// A model named by its provider.
#[derive(Clone, PartialEq, Eq, Default)]
pub struct ProviderModelSpec {
    /// `openai` | `anthropic` | `google` | `xai` | `deepseek` | `openai-compatible`
    pub provider_type: String,
    pub model: String,
    /// Required for `openai-compatible`.
    pub base_url: Option<String>,
    pub credential_ref: Option<String>,
    pub api_key: Option<String>,
    pub headers: Vec<(String, String)>,
}

impl std::fmt::Debug for ProviderModelSpec {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Never the key, never the headers (they may carry one).
        f.debug_struct("ProviderModelSpec")
            .field("provider_type", &self.provider_type)
            .field("model", &self.model)
            .field("base_url", &self.base_url)
            .field("credential_ref", &self.credential_ref)
            .finish_non_exhaustive()
    }
}

impl ProviderModelSpec {
    pub fn new(provider_type: impl Into<String>, model: impl Into<String>) -> Self {
        ProviderModelSpec {
            provider_type: provider_type.into(),
            model: model.into(),
            ..Default::default()
        }
    }

    pub fn base_url(mut self, url: impl Into<String>) -> Self {
        self.base_url = Some(url.into());
        self
    }

    pub fn credential_ref(mut self, r: impl Into<String>) -> Self {
        self.credential_ref = Some(r.into());
        self
    }

    pub fn api_key(mut self, key: impl Into<String>) -> Self {
        self.api_key = Some(key.into());
        self
    }
}

/// A stage's own settings laid over the agent's base spec.
#[derive(Clone, PartialEq, Eq, Default)]
pub struct StageOverride {
    pub model: Option<String>,
    pub base_url: Option<String>,
    pub credential_ref: Option<String>,
    pub api_key: Option<String>,
    pub headers: Option<Vec<(String, String)>>,
}

/// What a model slot of the config takes.
#[derive(Clone)]
pub enum ModelRef {
    /// A ready model: one of this crate's providers, or the host's own [`LanguageModel`].
    Model(Arc<dyn LanguageModel>),
    Spec(ProviderModelSpec),
}

impl From<ProviderModelSpec> for ModelRef {
    fn from(spec: ProviderModelSpec) -> Self {
        ModelRef::Spec(spec)
    }
}

impl From<Arc<dyn LanguageModel>> for ModelRef {
    fn from(model: Arc<dyn LanguageModel>) -> Self {
        ModelRef::Model(model)
    }
}

/// What a stage's slot takes: a full model, or changes to the base spec.
#[derive(Clone)]
pub enum StageModel {
    Full(ModelRef),
    Override(StageOverride),
}

pub const PROVIDER_TYPES: [&str; 6] = [
    "openai",
    "xai",
    "deepseek",
    "openai-compatible",
    "anthropic",
    "google",
];

fn default_base_url(provider_type: &str) -> Option<&'static str> {
    Some(match provider_type {
        "openai" => "https://api.openai.com/v1",
        "xai" => "https://api.x.ai/v1",
        "deepseek" => "https://api.deepseek.com/v1",
        _ => return None,
    })
}

fn normalize(spec: ProviderModelSpec) -> Result<ProviderModelSpec> {
    if spec.provider_type == "openai-compatible"
        && spec.base_url.as_deref().unwrap_or("").is_empty()
    {
        return Err(Error::Config(format!(
            "provider \"{}\" requires a baseURL (point it at your server)",
            spec.provider_type
        )));
    }
    Ok(spec)
}

/// The model of a stage: its own, or the base with the stage's changes. A stage on ANOTHER
/// provider than the base never inherits the base's key.
pub fn resolve_stage(
    base: &ModelRef,
    stage: Option<&StageModel>,
    stage_name: &str,
) -> Result<ModelRef> {
    match (base, stage) {
        (_, Some(StageModel::Full(ModelRef::Model(m)))) => Ok(ModelRef::Model(m.clone())),
        (_, Some(StageModel::Full(ModelRef::Spec(own)))) => {
            if let ModelRef::Spec(base) = base
                && own.provider_type != base.provider_type
                && own.credential_ref.is_none()
                && own.api_key.is_none()
            {
                return Err(Error::Config(format!(
                    "{stage_name}: provider \"{}\" differs from the base \"{}\"; set {stage_name}.credentialRef or apiKey (cross-provider key inheritance is unsafe)",
                    own.provider_type, base.provider_type
                )));
            }
            Ok(ModelRef::Spec(normalize(own.clone())?))
        }
        (ModelRef::Model(m), None) => Ok(ModelRef::Model(m.clone())),
        (ModelRef::Model(m), Some(StageModel::Override(ov))) => {
            if *ov != StageOverride::default() {
                return Err(Error::Config(format!(
                    "{stage_name}: cannot layer a partial override onto a direct model — pass a full model or ProviderModelSpec for {stage_name}"
                )));
            }
            Ok(ModelRef::Model(m.clone()))
        }
        (ModelRef::Spec(base), ov) => {
            let ov = match ov {
                Some(StageModel::Override(ov)) => ov.clone(),
                _ => StageOverride::default(),
            };
            Ok(ModelRef::Spec(normalize(ProviderModelSpec {
                provider_type: base.provider_type.clone(),
                model: ov.model.unwrap_or_else(|| base.model.clone()),
                base_url: ov.base_url.or_else(|| base.base_url.clone()),
                credential_ref: ov.credential_ref.or_else(|| base.credential_ref.clone()),
                api_key: ov.api_key.or_else(|| base.api_key.clone()),
                headers: ov.headers.unwrap_or_else(|| base.headers.clone()),
            })?))
        }
    }
}

async fn resolve_api_key(
    spec: &ProviderModelSpec,
    credentials: Option<&dyn CredentialStore>,
    warn: &(dyn Fn(&str) + Send + Sync),
) -> Result<Option<String>> {
    if let Some(key) = &spec.api_key {
        warn(&format!(
            "[agent-rust] using an inline apiKey for provider \"{}\"; prefer credentialRef so the key stays in secure storage",
            spec.provider_type
        ));
        return Ok(Some(key.clone()));
    }
    let Some(r) = &spec.credential_ref else {
        return Ok(None);
    };
    let Some(store) = credentials else {
        return Err(Error::Config(format!(
            "credentialRef \"{r}\" is set but no CredentialStore was provided to the agent"
        )));
    };
    match store.get_api_key(r).await?.filter(|k| !k.is_empty()) {
        Some(key) => Ok(Some(key)),
        None => Err(Error::Config(format!(
            "no API key found in the CredentialStore for credentialRef \"{r}\""
        ))),
    }
}

/// Build the model a resolved stage names.
pub async fn build_model(
    resolved: &ModelRef,
    credentials: Option<&dyn CredentialStore>,
    client_name: &str,
    http: &HttpSettings,
    warn: &(dyn Fn(&str) + Send + Sync),
) -> Result<Arc<dyn LanguageModel>> {
    let spec = match resolved {
        ModelRef::Model(m) => return Ok(m.clone()),
        ModelRef::Spec(spec) => spec,
    };
    let ty = spec.provider_type.as_str();
    if !PROVIDER_TYPES.contains(&ty) {
        return Err(Error::Config(format!(
            "unknown provider \"{ty}\" (built in: {}; for another one pass your own LanguageModel)",
            PROVIDER_TYPES.join(", ")
        )));
    }
    let key = resolve_api_key(spec, credentials, warn).await?;
    Ok(match ty {
        "anthropic" => {
            let mut m = AnthropicModel::new(&spec.model)
                .headers(spec.headers.clone())
                .http(http.clone());
            if let Some(url) = &spec.base_url {
                m = m.base_url(url);
            }
            m.api_key = key;
            Arc::new(m)
        }
        "google" => {
            let mut m = GoogleModel::new(&spec.model)
                .headers(spec.headers.clone())
                .http(http.clone());
            if let Some(url) = &spec.base_url {
                m = m.base_url(url);
            }
            m.api_key = key;
            Arc::new(m)
        }
        _ => {
            let base = spec
                .base_url
                .clone()
                .or_else(|| default_base_url(ty).map(str::to_string));
            let name = if ty == "openai-compatible" {
                client_name
            } else {
                ty
            };
            let mut m = OpenAICompatibleModel::named(name, &spec.model, base.unwrap_or_default())
                .headers(spec.headers.clone())
                .http(http.clone());
            m.api_key = key;
            Arc::new(m)
        }
    })
}
