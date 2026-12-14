//! The providers, straight over HTTP: OpenAI-compatible Chat Completions, Anthropic Messages and
//! Google Gemini. `registry` turns a [`registry::ProviderModelSpec`] into a model.

pub mod anthropic;
pub mod google;
pub mod http_util;
pub mod openai_compatible;
pub mod reasoning;
pub mod registry;
pub mod tables;
