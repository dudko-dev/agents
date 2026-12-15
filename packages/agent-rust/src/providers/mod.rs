//! The providers, straight over HTTP: OpenAI-compatible Chat Completions, Anthropic Messages and
//! Google Gemini. `registry` turns a [`registry::ProviderModelSpec`] into a model.

pub mod anthropic;
pub mod google;
pub mod http_util;
pub mod openai_compatible;
pub mod reasoning;
pub mod registry;
pub mod tables;

use crate::llm::model::{ToolContentPart, ToolFileData};

/// `type/subtype`, a subtype that is not `*` (the AI SDK's `isFullMediaType`). A tool result's
/// file part must carry one here: nothing is detected from its bytes, and a part without one is
/// left out of the request.
pub(crate) fn is_full_media_type(media_type: &str) -> bool {
    match media_type.split_once('/') {
        Some((top, sub)) => !top.is_empty() && !sub.is_empty() && sub != "*",
        None => false,
    }
}

/// The top-level type of a media type (`image` of `image/png`).
pub(crate) fn top_level_media_type(media_type: &str) -> &str {
    media_type.split('/').next().unwrap_or(media_type)
}

/// A tool result's `content` parts as Anthropic's `tool_result` blocks (`@ai-sdk/anthropic`):
/// text, a picture (base64 or a URL), a PDF as a document; a part it cannot carry is left out.
pub(crate) fn anthropic_tool_content(parts: &[ToolContentPart]) -> Vec<serde_json::Value> {
    use serde_json::json;
    parts
        .iter()
        .filter_map(|part| match part {
            ToolContentPart::Text(text) => Some(json!({"type": "text", "text": text})),
            ToolContentPart::File {
                media_type, data, ..
            } => {
                let image = top_level_media_type(media_type) == "image";
                match data {
                    ToolFileData::Url(url) => Some(json!({
                        "type": if image { "image" } else { "document" },
                        "source": {"type": "url", "url": url},
                    })),
                    ToolFileData::Base64(_) if !is_full_media_type(media_type) => None,
                    ToolFileData::Base64(b64) if image => Some(json!({
                        "type": "image",
                        "source": {"type": "base64", "media_type": media_type, "data": b64},
                    })),
                    ToolFileData::Base64(b64) if media_type == "application/pdf" => Some(json!({
                        "type": "document",
                        "source": {"type": "base64", "media_type": "application/pdf", "data": b64},
                    })),
                    ToolFileData::Base64(_) => None,
                }
            }
        })
        .collect()
}
