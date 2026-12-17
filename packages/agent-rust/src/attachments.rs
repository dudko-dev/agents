//! Attachments of a run (`images.ts`, `providers/capabilities.ts`): pictures, PDFs and text
//! files the provider reads, given as bytes, base64, a data URL or an http(s) URL.
//!
//! What a host hands over is not trusted: the count and the sizes are capped, a media type must
//! be one of the allowed ones, base64 is decoded strictly, and a URL is only ever PASSED to the
//! provider - this crate fetches nothing.

use crate::error::{Error, Result};
use crate::llm::model::{ContentPart, LanguageModel};
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use regex::Regex;
use std::sync::LazyLock;

/// Attachments of one run at most.
pub const MAX_RUN_ATTACHMENTS: usize = 20;
/// One attachment's bytes at most (decoded).
pub const MAX_ATTACHMENT_BYTES: usize = 20 * 1024 * 1024;
/// The bytes of one run's attachments together at most (decoded).
pub const MAX_ATTACHMENTS_TOTAL_BYTES: usize = 32 * 1024 * 1024;
/// An attachment's URL at most, in bytes.
pub const MAX_ATTACHMENT_URL_BYTES: usize = 2048;

/// What an attachment is given as.
#[derive(Clone, PartialEq, Eq)]
pub enum RunFileData {
    /// The file itself.
    Bytes(Vec<u8>),
    /// Base64 (no prefix), a data URL (`data:image/png;base64,...`) or an http(s) URL.
    Text(String),
}

/// One attachment of a run (`RunOptions::images`, `RunOptions::files`).
#[derive(Clone, PartialEq, Eq)]
pub struct RunFile {
    pub data: RunFileData,
    /// e.g. `image/png`, `application/pdf` - read from a data URL, or from the name's or the
    /// URL's extension, when omitted.
    pub media_type: Option<String>,
    /// Shown in the conversation's memory and in errors.
    pub name: Option<String>,
}

impl std::fmt::Debug for RunFile {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Never the content: a log line is not where a person's file goes.
        f.debug_struct("RunFile")
            .field("media_type", &self.media_type)
            .field("name", &self.name)
            .finish_non_exhaustive()
    }
}

impl RunFile {
    pub fn bytes(data: impl Into<Vec<u8>>, media_type: impl Into<String>) -> Self {
        RunFile {
            data: RunFileData::Bytes(data.into()),
            media_type: Some(media_type.into()),
            name: None,
        }
    }

    /// Base64, a data URL or an http(s) URL.
    pub fn text(data: impl Into<String>) -> Self {
        RunFile {
            data: RunFileData::Text(data.into()),
            media_type: None,
            name: None,
        }
    }

    pub fn media_type(mut self, media_type: impl Into<String>) -> Self {
        self.media_type = Some(media_type.into());
        self
    }

    pub fn name(mut self, name: impl Into<String>) -> Self {
        self.name = Some(name.into());
        self
    }
}

/// The kinds of attachment the agent reasons about separately.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum AttachmentKind {
    Image,
    Pdf,
    File,
}

impl AttachmentKind {
    pub fn as_str(self) -> &'static str {
        match self {
            AttachmentKind::Image => "image",
            AttachmentKind::Pdf => "pdf",
            AttachmentKind::File => "file",
        }
    }

    fn label(self) -> &'static str {
        match self {
            AttachmentKind::Image => "images",
            AttachmentKind::Pdf => "PDF files",
            AttachmentKind::File => "file attachments",
        }
    }

    fn hint(self) -> &'static str {
        match self {
            AttachmentKind::Image => {
                "Remove the image, or switch to a vision-capable model such as Gemini, Claude or GPT-4o/GPT-5."
            }
            AttachmentKind::Pdf => {
                "Convert the PDF to text first (e.g. PDF → Markdown), or switch to a model that reads PDFs such as Gemini, Claude or GPT-4o/GPT-5."
            }
            AttachmentKind::File => {
                "Paste its text instead, or switch to a model that accepts this file type."
            }
        }
    }
}

static DATA_URL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?s)^data:([^;,]+)?;base64,(.*)$").unwrap());
static HTTP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^(https?|s3)://").unwrap());
static S3: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^s3://").unwrap());

/// Whether an attachment is an S3 location (`s3://bucket/key`): passed to Amazon Bedrock as it
/// is, never fetched, and refused for a run whose models are not all Bedrock's.
pub fn is_s3_attachment(f: &RunFile) -> bool {
    matches!(&f.data, RunFileData::Text(t) if S3.is_match(t))
}

/// Whether a model reads an `s3://` location (Amazon Bedrock's Converse API).
pub fn reads_s3(model: &dyn LanguageModel) -> bool {
    model.provider() == "amazon-bedrock"
}
/// A media type as it may go into a request: `type/subtype` of RFC 6838's restricted names.
static MEDIA_TYPE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^[a-z0-9][a-z0-9!#$&^_.+-]{0,62}/[a-z0-9][a-z0-9!#$&^_.+-]{0,62}$").unwrap()
});

const IMAGE_TYPES: [&str; 4] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

/// Whether an attachment of this media type may be sent at all: the pictures every provider
/// here reads, PDF, and text (`text/*`, JSON). Anything else is refused before a request is made.
pub fn is_allowed_media_type(media_type: &str) -> bool {
    MEDIA_TYPE.is_match(media_type)
        && (IMAGE_TYPES.contains(&media_type)
            || media_type == "application/pdf"
            || media_type == "application/json"
            || media_type.starts_with("text/"))
}

fn text_of(f: &RunFile) -> Option<&str> {
    match &f.data {
        RunFileData::Text(s) => Some(s),
        RunFileData::Bytes(_) => None,
    }
}

/// The media type of an attachment: declared, from a data URL, or from the extension of its
/// name or URL. Lower-cased, parameters (`; charset=...`) dropped.
pub fn media_type_of(f: &RunFile) -> Option<String> {
    let clean = |s: &str| {
        s.split(';')
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase()
    };
    if let Some(mt) = f.media_type.as_deref().filter(|m| !m.is_empty()) {
        return Some(clean(mt));
    }
    let text = text_of(f).unwrap_or("");
    if let Some(m) = DATA_URL.captures(text)
        && let Some(mt) = m.get(1)
    {
        return Some(clean(mt.as_str()));
    }
    let from_url = HTTP.is_match(text);
    if from_url || f.name.is_some() {
        let path = match &f.name {
            Some(name) => name.clone(),
            None => url::Url::parse(text)
                .map(|u| u.path().to_string())
                .unwrap_or_default(),
        };
        let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
        return match ext.as_str() {
            "pdf" => Some("application/pdf".into()),
            "jpg" | "jpeg" => Some("image/jpeg".into()),
            "png" | "gif" | "webp" => Some(format!("image/{ext}")),
            _ => None,
        };
    }
    None
}

pub fn attachment_kind(f: &RunFile) -> AttachmentKind {
    match media_type_of(f).as_deref() {
        Some(mt) if mt.starts_with("image/") => AttachmentKind::Image,
        Some("application/pdf") => AttachmentKind::Pdf,
        _ => AttachmentKind::File,
    }
}

/// The error of attachments sent to a model that cannot take them (`ImagesNotSupportedError`
/// for pictures, `AttachmentsNotSupportedError` otherwise).
pub fn unsupported_attachment(model: &str, kind: AttachmentKind, detail: Option<&str>) -> Error {
    let detail = detail.map(|d| format!(" ({d})")).unwrap_or_default();
    Error::AttachmentsNotSupported {
        image: kind == AttachmentKind::Image,
        message: format!(
            "The model \"{model}\" can't take {}{detail}. {}",
            kind.label(),
            kind.hint()
        ),
    }
}

fn label_of(f: &RunFile, index: usize) -> String {
    match f.name.as_deref().filter(|n| !n.is_empty()) {
        Some(name) => format!("\"{}\"", crate::util::clip(name, 80)),
        None => format!("attachment {}", index + 1),
    }
}

fn refused(what: &str, why: impl std::fmt::Display) -> Error {
    Error::InvalidAttachment(format!("{what}: {why}"))
}

/// An http(s) URL as it is handed to the provider: well-formed, with a host, without
/// credentials. Never fetched here.
fn checked_url(what: &str, text: &str) -> Result<String> {
    if text.len() > MAX_ATTACHMENT_URL_BYTES {
        return Err(refused(
            what,
            format!("its URL is longer than {MAX_ATTACHMENT_URL_BYTES} bytes"),
        ));
    }
    let url = url::Url::parse(text).map_err(|_| refused(what, "its URL does not parse"))?;
    if !matches!(url.scheme(), "http" | "https" | "s3") || url.host_str().is_none_or(str::is_empty)
    {
        return Err(refused(
            what,
            "only an http(s) URL or an s3:// location with a host is passed on",
        ));
    }
    // An S3 location names an object: a bucket and a key, nothing else.
    if url.scheme() == "s3"
        && (url.path().len() <= 1
            || url.query().is_some()
            || url.fragment().is_some()
            || url.port().is_some())
    {
        return Err(refused(
            what,
            "an s3:// location is s3://bucket/key, without a port, a query or a fragment",
        ));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(refused(
            what,
            "a URL with credentials in it is not passed on",
        ));
    }
    Ok(url.to_string())
}

/// One attachment as a model's file part. Base64 is decoded strictly (the standard alphabet,
/// canonical padding, no whitespace); a URL is checked and passed on, not fetched. Returns the
/// part and the decoded size (0 for a URL).
fn to_file_part(f: &RunFile, index: usize) -> Result<(ContentPart, usize)> {
    let what = label_of(f, index);
    let kind = attachment_kind(f);
    let media_type = media_type_of(f).ok_or_else(|| {
        refused(
            &what,
            "its media type is not known: set media_type (e.g. \"image/png\")",
        )
    })?;
    if !is_allowed_media_type(&media_type) {
        return Err(refused(
            &what,
            format!(
                "the media type \"{}\" is not one this agent sends (image/png, image/jpeg, image/gif, image/webp, application/pdf, application/json, text/*)",
                crate::util::clip(&media_type, 80)
            ),
        ));
    }
    debug_assert!(kind != AttachmentKind::Image || media_type.starts_with("image/"));
    let too_large = |bytes: usize| {
        refused(
            &what,
            format!("it is {bytes} bytes; an attachment is at most {MAX_ATTACHMENT_BYTES} bytes"),
        )
    };
    let part = |data: Option<String>, url: Option<String>| ContentPart::File {
        data,
        url,
        media_type: media_type.clone(),
        name: f.name.clone(),
    };
    let encoded = match &f.data {
        RunFileData::Bytes(bytes) => {
            if bytes.len() > MAX_ATTACHMENT_BYTES {
                return Err(too_large(bytes.len()));
            }
            if bytes.is_empty() {
                return Err(refused(&what, "it is empty"));
            }
            return Ok((part(Some(STANDARD.encode(bytes)), None), bytes.len()));
        }
        RunFileData::Text(text) => match DATA_URL.captures(text) {
            Some(m) => m.get(2).map_or("", |g| g.as_str()),
            None if HTTP.is_match(text) => {
                return Ok((part(None, Some(checked_url(&what, text)?)), 0));
            }
            None => text.as_str(),
        },
    };
    // Judged before it is decoded: 4 characters carry 3 bytes.
    if encoded.len() / 4 * 3 > MAX_ATTACHMENT_BYTES + 2 {
        return Err(too_large(encoded.len() / 4 * 3));
    }
    let bytes = STANDARD
        .decode(encoded)
        .map_err(|_| refused(&what, "its data is not valid base64"))?;
    if bytes.len() > MAX_ATTACHMENT_BYTES {
        return Err(too_large(bytes.len()));
    }
    if bytes.is_empty() {
        return Err(refused(&what, "it is empty"));
    }
    Ok((part(Some(encoded.to_string()), None), bytes.len()))
}

/// A run's attachments as file parts, in order, or the first reason one cannot be sent.
pub fn attachment_parts(files: &[RunFile]) -> Result<Vec<ContentPart>> {
    if files.len() > MAX_RUN_ATTACHMENTS {
        return Err(Error::InvalidAttachment(format!(
            "{} attachments; a run takes at most {MAX_RUN_ATTACHMENTS}",
            files.len()
        )));
    }
    let mut total = 0usize;
    let mut parts = Vec::with_capacity(files.len());
    for (i, f) in files.iter().enumerate() {
        let (part, bytes) = to_file_part(f, i)?;
        total += bytes;
        if total > MAX_ATTACHMENTS_TOTAL_BYTES {
            return Err(Error::InvalidAttachment(format!(
                "the attachments come to more than {MAX_ATTACHMENTS_TOTAL_BYTES} bytes together"
            )));
        }
        parts.push(part);
    }
    Ok(parts)
}

/// What a run's attachments are remembered as: memory is text, a file is its name.
pub fn attached_mark(files: &[RunFile]) -> String {
    // Nothing attached: no mark (an empty one would tell a later turn a file was there).
    if files.is_empty() {
        return String::new();
    }
    let names: Vec<String> = files
        .iter()
        .enumerate()
        .map(|(i, f)| {
            let name = f.name.clone().filter(|n| !n.is_empty());
            // A name is a host's text inside the mark's brackets: nothing that could end it.
            name.map(|n| n.replace(['[', ']', '\n', '\r'], " "))
                .unwrap_or_else(|| format!("{} {}", attachment_kind(f).as_str(), i + 1))
        })
        .collect();
    format!("\n[attached: {}]", names.join(", "))
}

static ATTACHED_MARK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\n\[attached: [^\]\n]*\]$").unwrap());

/// Whether a stored user message carries the runner's `[attached: ...]` mark.
pub fn has_attached_mark(content: &str) -> bool {
    ATTACHED_MARK.is_match(content)
}

static REFUSAL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)image|vision|multimodal|multi-modal|media type|mediatype|pdf|document|unsupported (file|content|part|mime)|does not support (file|content)|invalid content type|image_url|inline_?data|file_?data").unwrap()
});

/// Does a provider's error read like a refusal of attachment input?
pub fn is_attachment_refusal(err: &Error) -> bool {
    let text = match err {
        Error::Api { message, body, .. } => {
            format!("{message} {}", body.as_deref().unwrap_or(""))
        }
        other => other.to_string(),
    };
    REFUSAL.is_match(&text)
}

// ── what is known about a model's inputs (`providers/capabilities.ts`) ────────────────────────

static LOCAL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)web-?llm|mlc|browser-ai|transformers|built-?in").unwrap());
static LOCAL_VISION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)vision|[-_]vl\b|[-_]vl[-_]|llava|smolvlm|moondream|gemma-?3n").unwrap()
});
static TEXT_ONLY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)gpt-3\.5|o1-mini|o3-mini|deepseek|text-(davinci|embedding)|embedding|babbage|davinci|codestral").unwrap()
});
static VISION_PROVIDER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(google|anthropic|openai|azure|xai|vertex|bedrock|gemini|moonshot|mistral)")
        .unwrap()
});
static PDF_PROVIDER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(google|anthropic|openai|azure|vertex|bedrock|gemini)").unwrap()
});

fn contains_ci(haystack: &str, needle: &str) -> bool {
    haystack.to_ascii_lowercase().contains(needle)
}

/// Whether a model accepts pictures: `Some(true)` (expected to), `Some(false)` (known not to),
/// `None` (unknown: the agent tries and turns a provider's refusal into a clear error).
pub fn supports_images(model: &dyn LanguageModel) -> Option<bool> {
    let (provider, id) = (model.provider(), model.model_id());
    if LOCAL.is_match(provider) {
        return Some(LOCAL_VISION.is_match(id));
    }
    // DeepSeek's Flash line reads images; the rest of DeepSeek is text-only.
    if contains_ci(provider, "deepseek") {
        return Some(contains_ci(id, "flash"));
    }
    if TEXT_ONLY.is_match(id) {
        return Some(false);
    }
    VISION_PROVIDER.is_match(provider).then_some(true)
}

/// Whether a model reads PDF files natively.
pub fn supports_pdf(model: &dyn LanguageModel) -> Option<bool> {
    if supports_images(model) == Some(false) {
        return Some(false);
    }
    let provider = model.provider();
    // A local vision model reads images, not PDFs; Kimi's API takes no PDF parts.
    if LOCAL.is_match(provider) || contains_ci(provider, "moonshot") {
        return Some(false);
    }
    PDF_PROVIDER.is_match(provider).then_some(true)
}

/// What a model takes besides text (`AgentConfig::inputs`): a `Some(false)` refuses that kind of
/// attachment before a token is spent; `None` = what is known about the model, unknown = tried.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct AgentInputs {
    pub images: Option<bool>,
    pub pdf: Option<bool>,
    pub files: Option<bool>,
}

/// Whether the executor model takes attachments of `kind` (`None`: not known, tried).
pub fn accepts(
    kind: AttachmentKind,
    inputs: Option<&AgentInputs>,
    vision: Option<bool>,
    model: &dyn LanguageModel,
    text_only: bool,
) -> Option<bool> {
    match kind {
        AttachmentKind::Image => inputs.and_then(|i| i.images).or(vision).or_else(|| {
            let known = supports_images(model);
            if text_only {
                Some(known == Some(true))
            } else {
                known
            }
        }),
        AttachmentKind::Pdf => inputs.and_then(|i| i.pdf).or_else(|| {
            if text_only {
                Some(false)
            } else {
                supports_pdf(model)
            }
        }),
        AttachmentKind::File => inputs.and_then(|i| i.files).or(text_only.then_some(false)),
    }
}
