//! The media models of `config.media` (the AI SDK's `ImageModel` / `SpeechModel` /
//! `TranscriptionModel`): the seam, and the providers built in over plain HTTP, as the Dart
//! port's `providers/media_models.dart` has them - OpenAI (image, speech, transcription), xAI and
//! any OpenAI-compatible server (image), Google (image, speech, transcription). The request
//! bodies are the AI SDK providers' own.
//!
//! The key is read at EACH call and put in a header only (never the URL, an event, an error or a
//! result). No redirect is followed. An answer is read up to a cap, and a failed answer is
//! reported by its status only: the provider's text is never passed on.

use std::sync::Arc;

use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use futures::future::BoxFuture;
use serde_json::{Value, json};
use tokio_util::sync::CancellationToken;

use super::shared::{MEDIA_AUDIO_TYPES, MEDIA_IMAGE_TYPES, sniff_media_type};
use crate::error::{Error, Result};
use crate::providers::registry::ProviderModelSpec;

/// One `generate_image` call as the model receives it.
#[derive(Debug, Clone, Default)]
pub struct ImageRequest {
    pub prompt: String,
    /// Reference pictures (checked bytes), sent only to a model that takes them.
    pub images: Vec<Vec<u8>>,
    pub size: Option<String>,
    pub aspect_ratio: Option<String>,
}

/// An image model (`ImageModel`): one picture per call.
#[async_trait::async_trait]
pub trait ImageModel: Send + Sync {
    fn provider(&self) -> &str;
    fn model_id(&self) -> &str;
    /// Whether it takes reference pictures (`supportsFileInputs`); `None` = unknown (no).
    fn supports_file_inputs(&self) -> Option<bool> {
        None
    }
    async fn generate(&self, request: ImageRequest, cancel: CancellationToken) -> Result<Vec<u8>>;
}

#[derive(Debug, Clone, Default)]
pub struct SpeechRequest {
    pub text: String,
    pub voice: Option<String>,
    pub output_format: Option<String>,
    pub language: Option<String>,
}

/// A speech model (`SpeechModel`): text in, audio bytes out.
#[async_trait::async_trait]
pub trait SpeechModel: Send + Sync {
    fn provider(&self) -> &str;
    fn model_id(&self) -> &str;
    async fn generate(&self, request: SpeechRequest, cancel: CancellationToken) -> Result<Vec<u8>>;
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Transcription {
    pub text: String,
    pub language: Option<String>,
    pub duration_in_seconds: Option<f64>,
}

/// A transcription model (`TranscriptionModel`): audio bytes in, text out.
#[async_trait::async_trait]
pub trait TranscriptionModel: Send + Sync {
    fn provider(&self) -> &str;
    fn model_id(&self) -> &str;
    async fn transcribe(&self, audio: Vec<u8>, cancel: CancellationToken) -> Result<Transcription>;
}

/// The most a media answer may be (a picture in base64 inside JSON, an audio file).
pub const MEDIA_MAX_RESPONSE_BYTES: usize = 48 * 1024 * 1024;

/// Reads the key at each call: `None` = the endpoint takes none.
pub type MediaKeyReader = Arc<dyn Fn() -> BoxFuture<'static, Result<Option<String>>> + Send + Sync>;

#[derive(Clone)]
struct MediaHttp {
    provider: String,
    base_url: String,
    read_key: MediaKeyReader,
    /// `authorization` (Bearer) or `x-goog-api-key`.
    key_header: &'static str,
    headers: Vec<(String, String)>,
    client: reqwest::Client,
}

fn no_redirect_client() -> reqwest::Client {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .unwrap_or_default()
}

fn failed(provider: &str, what: String) -> Error {
    Error::Api {
        message: format!("{provider}: {what}"),
        status: None,
        url: String::new(),
        body: None,
    }
}

impl MediaHttp {
    fn url(&self, path: &str) -> String {
        format!("{}{path}", self.base_url.trim_end_matches('/'))
    }

    async fn send(
        &self,
        request: reqwest::RequestBuilder,
        cancel: &CancellationToken,
    ) -> Result<Vec<u8>> {
        if cancel.is_cancelled() {
            return Err(Error::aborted());
        }
        let mut request = request;
        for (k, v) in &self.headers {
            request = request.header(k, v);
        }
        if let Some(key) = (self.read_key)().await?.filter(|k| !k.is_empty()) {
            request = if self.key_header == "authorization" {
                request.header("authorization", format!("Bearer {key}"))
            } else {
                request.header(self.key_header, key)
            };
        }
        let work = async {
            let mut res = request.send().await.map_err(|e| {
                failed(
                    &self.provider,
                    format!("the request failed ({})", kind_of(&e)),
                )
            })?;
            let status = res.status().as_u16();
            let mut bytes: Vec<u8> = vec![];
            while let Some(chunk) = res.chunk().await.map_err(|e| {
                failed(
                    &self.provider,
                    format!("the answer broke off ({})", kind_of(&e)),
                )
            })? {
                if bytes.len() + chunk.len() > MEDIA_MAX_RESPONSE_BYTES {
                    return Err(failed(
                        &self.provider,
                        format!("the answer is larger than {MEDIA_MAX_RESPONSE_BYTES} bytes"),
                    ));
                }
                bytes.extend_from_slice(&chunk);
            }
            if !(200..300).contains(&status) {
                // The status only: a provider's error text can echo what was sent.
                return Err(Error::Api {
                    message: format!("{} answered {status}", self.provider),
                    status: Some(status),
                    url: String::new(),
                    body: None,
                });
            }
            Ok(bytes)
        };
        tokio::select! {
            r = work => r,
            _ = cancel.cancelled() => Err(Error::aborted()),
        }
    }

    async fn post_json_bytes(
        &self,
        path: &str,
        body: &Value,
        cancel: &CancellationToken,
    ) -> Result<Vec<u8>> {
        let req = self
            .client
            .post(self.url(path))
            .header("content-type", "application/json")
            .body(body.to_string());
        self.send(req, cancel).await
    }

    async fn post_json(
        &self,
        path: &str,
        body: &Value,
        cancel: &CancellationToken,
    ) -> Result<Value> {
        let bytes = self.post_json_bytes(path, body, cancel).await?;
        serde_json::from_slice(&bytes)
            .map_err(|_| failed(&self.provider, "the answer is not JSON".into()))
    }

    async fn post_multipart(
        &self,
        path: &str,
        fields: &[(&str, String)],
        files: &[(String, String, &[u8])],
        cancel: &CancellationToken,
    ) -> Result<Value> {
        let boundary = format!("----dudko-agent-{}", uuid::Uuid::new_v4().simple());
        let body = multipart_body(&boundary, fields, files);
        let req = self
            .client
            .post(self.url(path))
            .header(
                "content-type",
                format!("multipart/form-data; boundary={boundary}"),
            )
            .body(body);
        let bytes = self.send(req, cancel).await?;
        serde_json::from_slice(&bytes)
            .map_err(|_| failed(&self.provider, "the answer is not JSON".into()))
    }
}

fn kind_of(e: &reqwest::Error) -> &'static str {
    if e.is_timeout() {
        "timeout"
    } else if e.is_connect() {
        "connect"
    } else if e.is_redirect() {
        "redirect"
    } else {
        "network"
    }
}

/// A `multipart/form-data` body: the fields, then the files (name, file name, bytes).
pub(crate) fn multipart_body(
    boundary: &str,
    fields: &[(&str, String)],
    files: &[(String, String, &[u8])],
) -> Vec<u8> {
    let mut out: Vec<u8> = vec![];
    for (name, value) in fields {
        out.extend_from_slice(
            format!(
                "--{boundary}\r\ncontent-disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n"
            )
            .as_bytes(),
        );
    }
    for (name, file_name, bytes) in files {
        let media_type = sniff_media_type(bytes).unwrap_or("application/octet-stream");
        out.extend_from_slice(
            format!(
                "--{boundary}\r\ncontent-disposition: form-data; name=\"{name}\"; filename=\"{file_name}\"\r\ncontent-type: {media_type}\r\n\r\n"
            )
            .as_bytes(),
        );
        out.extend_from_slice(bytes);
        out.extend_from_slice(b"\r\n");
    }
    out.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    out
}

fn ext_of(bytes: &[u8], fallback: &str) -> String {
    sniff_media_type(bytes)
        .and_then(|t| {
            MEDIA_IMAGE_TYPES
                .iter()
                .chain(MEDIA_AUDIO_TYPES.iter())
                .find(|(x, _)| *x == t)
                .map(|(_, e)| e.to_string())
        })
        .unwrap_or_else(|| fallback.to_string())
}

// ── OpenAI and OpenAI-compatible ─────────────────────────────────────────────

const OPENAI_FILE_INPUTS: [(&str, bool); 11] = [
    ("gpt-image-2.6-flare", true),
    ("gpt-image-2.6-sunburst", true),
    ("gpt-image-2.5-flare", true),
    ("gpt-image-2.5-sunburst", true),
    ("gpt-image-2", true),
    ("gpt-image-1.5", true),
    ("gpt-image-1-mini", true),
    ("gpt-image-1", true),
    ("dall-e-2", true),
    ("chatgpt-image-latest", true),
    ("dall-e-3", false),
];

/// `/images/generations` (and `/images/edits` with reference pictures) - OpenAI's, xAI's and
/// an OpenAI-compatible server's.
pub struct OpenAIImageModel {
    model_id: String,
    provider: String,
    http: MediaHttp,
    file_inputs: Option<bool>,
}

impl OpenAIImageModel {
    pub fn new(
        model_id: impl Into<String>,
        base_url: impl Into<String>,
        read_key: MediaKeyReader,
        headers: Vec<(String, String)>,
    ) -> Self {
        Self::named("openai.image", model_id, base_url, read_key, headers, None)
    }

    fn named(
        provider: &str,
        model_id: impl Into<String>,
        base_url: impl Into<String>,
        read_key: MediaKeyReader,
        headers: Vec<(String, String)>,
        file_inputs: Option<bool>,
    ) -> Self {
        OpenAIImageModel {
            model_id: model_id.into(),
            provider: provider.to_string(),
            http: MediaHttp {
                provider: provider.to_string(),
                base_url: base_url.into(),
                read_key,
                key_header: "authorization",
                headers,
                client: no_redirect_client(),
            },
            file_inputs,
        }
    }

    fn b64_by_default(&self) -> bool {
        self.model_id.starts_with("gpt-image-") || self.model_id.starts_with("chatgpt-image-")
    }
}

#[async_trait::async_trait]
impl ImageModel for OpenAIImageModel {
    fn provider(&self) -> &str {
        &self.provider
    }
    fn model_id(&self) -> &str {
        &self.model_id
    }
    fn supports_file_inputs(&self) -> Option<bool> {
        self.file_inputs.or_else(|| {
            OPENAI_FILE_INPUTS
                .iter()
                .find(|(id, _)| *id == self.model_id)
                .map(|(_, v)| *v)
        })
    }
    async fn generate(&self, request: ImageRequest, cancel: CancellationToken) -> Result<Vec<u8>> {
        let answer = if !request.images.is_empty() {
            let many = request.images.len() > 1;
            let mut fields = vec![
                ("model", self.model_id.clone()),
                ("prompt", request.prompt.clone()),
                ("n", "1".to_string()),
            ];
            if let Some(size) = &request.size {
                fields.push(("size", size.clone()));
            }
            let files: Vec<(String, String, &[u8])> = request
                .images
                .iter()
                .enumerate()
                .map(|(i, b)| {
                    (
                        if many { "image[]" } else { "image" }.to_string(),
                        format!("image-{}.{}", i + 1, ext_of(b, "png")),
                        b.as_slice(),
                    )
                })
                .collect();
            self.http
                .post_multipart("/images/edits", &fields, &files, &cancel)
                .await?
        } else {
            let mut body = json!({"model": self.model_id, "prompt": request.prompt, "n": 1});
            if let Some(size) = &request.size {
                body["size"] = json!(size);
            }
            if !self.b64_by_default() {
                body["response_format"] = json!("b64_json");
            }
            self.http
                .post_json("/images/generations", &body, &cancel)
                .await?
        };
        let b64 = answer["data"][0]["b64_json"].as_str().unwrap_or("");
        if b64.is_empty() {
            return Err(failed(&self.provider, "the answer has no image".into()));
        }
        B64.decode(b64)
            .map_err(|_| failed(&self.provider, "the answer's image is not base64".into()))
    }
}

const SPEECH_FORMATS: [&str; 6] = ["mp3", "opus", "aac", "flac", "wav", "pcm"];

/// `/audio/speech` - OpenAI's, and an OpenAI-compatible server's (Speaches, LocalAI, vLLM ...).
pub struct OpenAISpeechModel {
    model_id: String,
    http: MediaHttp,
}

impl OpenAISpeechModel {
    pub fn new(
        model_id: impl Into<String>,
        base_url: impl Into<String>,
        read_key: MediaKeyReader,
        headers: Vec<(String, String)>,
    ) -> Self {
        Self::named("openai.speech", model_id, base_url, read_key, headers)
    }

    /// The same model under another provider name (`openai-compatible.speech`).
    pub fn named(
        provider: &str,
        model_id: impl Into<String>,
        base_url: impl Into<String>,
        read_key: MediaKeyReader,
        headers: Vec<(String, String)>,
    ) -> Self {
        OpenAISpeechModel {
            model_id: model_id.into(),
            http: MediaHttp {
                provider: provider.into(),
                base_url: base_url.into(),
                read_key,
                key_header: "authorization",
                headers,
                client: no_redirect_client(),
            },
        }
    }
}

#[async_trait::async_trait]
impl SpeechModel for OpenAISpeechModel {
    fn provider(&self) -> &str {
        &self.http.provider
    }
    fn model_id(&self) -> &str {
        &self.model_id
    }
    async fn generate(&self, request: SpeechRequest, cancel: CancellationToken) -> Result<Vec<u8>> {
        let format = request
            .output_format
            .as_deref()
            .filter(|f| SPEECH_FORMATS.contains(f))
            .unwrap_or("mp3");
        let body = json!({
            "model": self.model_id,
            "input": request.text,
            "voice": request.voice.as_deref().unwrap_or("alloy"),
            "response_format": format,
        });
        self.http
            .post_json_bytes("/audio/speech", &body, &cancel)
            .await
    }
}

/// `/audio/transcriptions` - OpenAI's, and an OpenAI-compatible server's.
pub struct OpenAITranscriptionModel {
    model_id: String,
    http: MediaHttp,
}

impl OpenAITranscriptionModel {
    pub fn new(
        model_id: impl Into<String>,
        base_url: impl Into<String>,
        read_key: MediaKeyReader,
        headers: Vec<(String, String)>,
    ) -> Self {
        Self::named(
            "openai.transcription",
            model_id,
            base_url,
            read_key,
            headers,
        )
    }

    /// The same model under another provider name (`openai-compatible.transcription`).
    pub fn named(
        provider: &str,
        model_id: impl Into<String>,
        base_url: impl Into<String>,
        read_key: MediaKeyReader,
        headers: Vec<(String, String)>,
    ) -> Self {
        OpenAITranscriptionModel {
            model_id: model_id.into(),
            http: MediaHttp {
                provider: provider.into(),
                base_url: base_url.into(),
                read_key,
                key_header: "authorization",
                headers,
                client: no_redirect_client(),
            },
        }
    }
}

#[async_trait::async_trait]
impl TranscriptionModel for OpenAITranscriptionModel {
    fn provider(&self) -> &str {
        &self.http.provider
    }
    fn model_id(&self) -> &str {
        &self.model_id
    }
    async fn transcribe(&self, audio: Vec<u8>, cancel: CancellationToken) -> Result<Transcription> {
        let format = if self.model_id == "whisper-1" {
            "verbose_json"
        } else {
            "json"
        };
        let answer = self
            .http
            .post_multipart(
                "/audio/transcriptions",
                &[
                    ("model", self.model_id.clone()),
                    ("response_format", format.to_string()),
                ],
                &[(
                    "file".to_string(),
                    format!("audio.{}", ext_of(&audio, "mp3")),
                    audio.as_slice(),
                )],
                &cancel,
            )
            .await?;
        transcription_of(&self.http.provider, &answer)
    }
}

/// `{ text, language?, duration? }` - the answer of OpenAI's, xAI's and a compatible server's
/// transcription.
fn transcription_of(provider: &str, answer: &Value) -> Result<Transcription> {
    let Some(text) = answer["text"].as_str() else {
        return Err(failed(provider, "the answer has no text".into()));
    };
    Ok(Transcription {
        text: text.to_string(),
        language: answer["language"]
            .as_str()
            .filter(|l| !l.is_empty())
            .map(str::to_string),
        duration_in_seconds: answer["duration"].as_f64(),
    })
}

// ── xAI ──────────────────────────────────────────────────────────────────────

/// The codecs xAI's `/tts` takes (the AI SDK's `@ai-sdk/xai`).
const XAI_SPEECH_FORMATS: [&str; 5] = ["mp3", "wav", "pcm", "mulaw", "alaw"];

fn xai_http(
    provider: &str,
    base_url: String,
    read_key: MediaKeyReader,
    headers: Vec<(String, String)>,
) -> MediaHttp {
    MediaHttp {
        provider: provider.to_string(),
        base_url,
        read_key,
        key_header: "authorization",
        headers,
        client: no_redirect_client(),
    }
}

/// xAI's `/tts` (the AI SDK's `XaiSpeechModel`): `{ text, voice_id, language, output_format:
/// { codec } }`, the audio's bytes back. The voice defaults to `eve`, the language to `auto`, the
/// codec to mp3.
pub struct XaiSpeechModel {
    model_id: String,
    http: MediaHttp,
}

impl XaiSpeechModel {
    pub fn new(
        model_id: impl Into<String>,
        base_url: impl Into<String>,
        read_key: MediaKeyReader,
        headers: Vec<(String, String)>,
    ) -> Self {
        XaiSpeechModel {
            model_id: model_id.into(),
            http: xai_http("xai.speech", base_url.into(), read_key, headers),
        }
    }
}

#[async_trait::async_trait]
impl SpeechModel for XaiSpeechModel {
    fn provider(&self) -> &str {
        "xai.speech"
    }
    fn model_id(&self) -> &str {
        &self.model_id
    }
    async fn generate(&self, request: SpeechRequest, cancel: CancellationToken) -> Result<Vec<u8>> {
        let codec = request
            .output_format
            .as_deref()
            .filter(|f| XAI_SPEECH_FORMATS.contains(f))
            .unwrap_or("mp3");
        let body = json!({
            "text": request.text,
            "voice_id": request.voice.as_deref().unwrap_or("eve"),
            "language": request.language.as_deref().unwrap_or("auto"),
            "output_format": {"codec": codec},
        });
        self.http.post_json_bytes("/tts", &body, &cancel).await
    }
}

/// xAI's `/stt` (the AI SDK's `XaiTranscriptionModel`): the audio as a form's `file`, the model
/// id as `model` when there is one; `{ text, language?, duration? }` back.
pub struct XaiTranscriptionModel {
    model_id: String,
    http: MediaHttp,
}

impl XaiTranscriptionModel {
    pub fn new(
        model_id: impl Into<String>,
        base_url: impl Into<String>,
        read_key: MediaKeyReader,
        headers: Vec<(String, String)>,
    ) -> Self {
        XaiTranscriptionModel {
            model_id: model_id.into(),
            http: xai_http("xai.transcription", base_url.into(), read_key, headers),
        }
    }
}

#[async_trait::async_trait]
impl TranscriptionModel for XaiTranscriptionModel {
    fn provider(&self) -> &str {
        "xai.transcription"
    }
    fn model_id(&self) -> &str {
        &self.model_id
    }
    async fn transcribe(&self, audio: Vec<u8>, cancel: CancellationToken) -> Result<Transcription> {
        let mut fields: Vec<(&str, String)> = vec![];
        if !self.model_id.is_empty() {
            fields.push(("model", self.model_id.clone()));
        }
        let answer = self
            .http
            .post_multipart(
                "/stt",
                &fields,
                &[(
                    "file".to_string(),
                    format!("audio.{}", ext_of(&audio, "mp3")),
                    audio.as_slice(),
                )],
                &cancel,
            )
            .await?;
        transcription_of("xai.transcription", &answer)
    }
}

// ── Google ───────────────────────────────────────────────────────────────────

const GOOGLE_BASE: &str = "https://generativelanguage.googleapis.com/v1beta";

const GOOGLE_FILE_INPUTS: [&str; 5] = [
    "gemini-2.5-flash-image",
    "gemini-3-pro-image-preview",
    "gemini-3.1-flash-image-preview",
    "gemini-nano-banana-2.1",
    "gemini-nano-banana-3",
];

fn google_http(
    provider: &str,
    base_url: Option<String>,
    read_key: MediaKeyReader,
    headers: Vec<(String, String)>,
) -> MediaHttp {
    MediaHttp {
        provider: provider.to_string(),
        base_url: base_url.unwrap_or_else(|| GOOGLE_BASE.to_string()),
        read_key,
        key_header: "x-goog-api-key",
        headers,
        client: no_redirect_client(),
    }
}

fn inline_data(answer: &Value) -> Option<(Vec<u8>, Option<String>)> {
    for c in answer["candidates"].as_array()? {
        for p in c["content"]["parts"].as_array().into_iter().flatten() {
            if let Some(data) = p["inlineData"]["data"].as_str() {
                return Some((
                    B64.decode(data).ok()?,
                    p["inlineData"]["mimeType"].as_str().map(str::to_string),
                ));
            }
        }
    }
    None
}

/// Gemini's image models (`generateContent` with an IMAGE modality). Only `gemini-*` ids.
pub struct GoogleImageModel {
    model_id: String,
    http: MediaHttp,
}

impl GoogleImageModel {
    pub fn new(
        model_id: impl Into<String>,
        base_url: Option<String>,
        read_key: MediaKeyReader,
        headers: Vec<(String, String)>,
    ) -> Result<Self> {
        let model_id = model_id.into();
        if !model_id.starts_with("gemini-") {
            return Err(Error::Config(format!(
                "media.imageModel: \"{model_id}\" - only Gemini image models (gemini-*) are built in for Google"
            )));
        }
        Ok(GoogleImageModel {
            model_id,
            http: google_http("google.image", base_url, read_key, headers),
        })
    }
}

#[async_trait::async_trait]
impl ImageModel for GoogleImageModel {
    fn provider(&self) -> &str {
        "google.image"
    }
    fn model_id(&self) -> &str {
        &self.model_id
    }
    fn supports_file_inputs(&self) -> Option<bool> {
        GOOGLE_FILE_INPUTS
            .contains(&self.model_id.as_str())
            .then_some(true)
    }
    async fn generate(&self, request: ImageRequest, cancel: CancellationToken) -> Result<Vec<u8>> {
        let mut parts = vec![json!({"text": request.prompt})];
        for image in &request.images {
            parts.push(json!({"inlineData": {
                "mimeType": sniff_media_type(image).unwrap_or("image/png"),
                "data": B64.encode(image),
            }}));
        }
        let mut generation = json!({"responseModalities": ["IMAGE"]});
        if let Some(ratio) = &request.aspect_ratio {
            generation["imageConfig"] = json!({"aspectRatio": ratio});
        }
        let body = json!({
            "contents": [{"role": "user", "parts": parts}],
            "generationConfig": generation,
        });
        let answer = self
            .http
            .post_json(
                &format!("/models/{}:generateContent", self.model_id),
                &body,
                &cancel,
            )
            .await?;
        inline_data(&answer)
            .map(|(b, _)| b)
            .ok_or_else(|| failed("google.image", "the answer has no image".into()))
    }
}

/// 16-bit PCM wrapped in a WAV header (Gemini's speech is raw `audio/L16`).
pub fn pcm_to_wav(pcm: &[u8], sample_rate: u32, channels: u16) -> Vec<u8> {
    let mut h: Vec<u8> = Vec::with_capacity(44 + pcm.len());
    h.extend_from_slice(b"RIFF");
    h.extend_from_slice(&(36 + pcm.len() as u32).to_le_bytes());
    h.extend_from_slice(b"WAVE");
    h.extend_from_slice(b"fmt ");
    h.extend_from_slice(&16u32.to_le_bytes());
    h.extend_from_slice(&1u16.to_le_bytes());
    h.extend_from_slice(&channels.to_le_bytes());
    h.extend_from_slice(&sample_rate.to_le_bytes());
    h.extend_from_slice(&(sample_rate * channels as u32 * 2).to_le_bytes());
    h.extend_from_slice(&(channels * 2).to_le_bytes());
    h.extend_from_slice(&16u16.to_le_bytes());
    h.extend_from_slice(b"data");
    h.extend_from_slice(&(pcm.len() as u32).to_le_bytes());
    h.extend_from_slice(pcm);
    h
}

/// Gemini's speech models (`generateContent` with an AUDIO modality).
pub struct GoogleSpeechModel {
    model_id: String,
    http: MediaHttp,
}

impl GoogleSpeechModel {
    pub fn new(
        model_id: impl Into<String>,
        base_url: Option<String>,
        read_key: MediaKeyReader,
        headers: Vec<(String, String)>,
    ) -> Self {
        GoogleSpeechModel {
            model_id: model_id.into(),
            http: google_http("google.speech", base_url, read_key, headers),
        }
    }
}

#[async_trait::async_trait]
impl SpeechModel for GoogleSpeechModel {
    fn provider(&self) -> &str {
        "google.speech"
    }
    fn model_id(&self) -> &str {
        &self.model_id
    }
    async fn generate(&self, request: SpeechRequest, cancel: CancellationToken) -> Result<Vec<u8>> {
        let mut speech = json!({"voiceConfig": {"prebuiltVoiceConfig": {
            "voiceName": request.voice.as_deref().unwrap_or("Kore"),
        }}});
        if let Some(language) = &request.language {
            speech["languageCode"] = json!(language);
        }
        let body = json!({
            "contents": [{"role": "user", "parts": [{"text": request.text}]}],
            "generationConfig": {"responseModalities": ["AUDIO"], "speechConfig": speech},
        });
        let answer = self
            .http
            .post_json(
                &format!("/models/{}:generateContent", self.model_id),
                &body,
                &cancel,
            )
            .await?;
        let (bytes, mime) = inline_data(&answer)
            .ok_or_else(|| failed("google.speech", "the answer has no audio".into()))?;
        let mime = mime.unwrap_or_default().to_ascii_lowercase();
        if sniff_media_type(&bytes).is_some() {
            return Ok(bytes);
        }
        if mime.is_empty() || mime.starts_with("audio/l16") || mime.starts_with("audio/pcm") {
            let rate = regex::Regex::new(r"rate=(\d+)")
                .ok()
                .and_then(|r| r.captures(&mime))
                .and_then(|c| c[1].parse().ok())
                .unwrap_or(24000);
            return Ok(pcm_to_wav(&bytes, rate, 1));
        }
        Ok(bytes)
    }
}

/// Gemini's transcription (the Interactions API with an audio input).
pub struct GoogleTranscriptionModel {
    model_id: String,
    http: MediaHttp,
}

impl GoogleTranscriptionModel {
    pub fn new(
        model_id: impl Into<String>,
        base_url: Option<String>,
        read_key: MediaKeyReader,
        headers: Vec<(String, String)>,
    ) -> Self {
        GoogleTranscriptionModel {
            model_id: model_id.into(),
            http: google_http("google.transcription", base_url, read_key, headers),
        }
    }
}

#[async_trait::async_trait]
impl TranscriptionModel for GoogleTranscriptionModel {
    fn provider(&self) -> &str {
        "google.transcription"
    }
    fn model_id(&self) -> &str {
        &self.model_id
    }
    async fn transcribe(&self, audio: Vec<u8>, cancel: CancellationToken) -> Result<Transcription> {
        let body = json!({
            "model": self.model_id,
            "input": [{
                "type": "audio",
                "data": B64.encode(&audio),
                "mime_type": sniff_media_type(&audio).unwrap_or("audio/mpeg"),
            }],
        });
        let answer = self.http.post_json("/interactions", &body, &cancel).await?;
        let mut text = String::new();
        for s in answer["steps"].as_array().into_iter().flatten() {
            for c in s["content"].as_array().into_iter().flatten() {
                if let Some(t) = c["text"].as_str() {
                    text.push_str(t);
                }
            }
        }
        Ok(Transcription {
            text,
            ..Default::default()
        })
    }
}

// ── the registry ─────────────────────────────────────────────────────────────

/// The kind of a media model.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaModelKind {
    Image,
    Speech,
    Transcription,
}

impl MediaModelKind {
    pub fn as_str(self) -> &'static str {
        match self {
            MediaModelKind::Image => "image",
            MediaModelKind::Speech => "speech",
            MediaModelKind::Transcription => "transcription",
        }
    }
}

/// A built media model of one of the three kinds.
pub enum BuiltMediaModel {
    Image(Arc<dyn ImageModel>),
    Speech(Arc<dyn SpeechModel>),
    Transcription(Arc<dyn TranscriptionModel>),
}

fn openai_base(ty: &str) -> Option<&'static str> {
    match ty {
        "openai" => Some("https://api.openai.com/v1"),
        "xai" => Some("https://api.x.ai/v1"),
        _ => None,
    }
}

/// The media model of a resolved spec (the cores' `buildMediaModelFromStage`). `read_key` reads
/// the spec's key at each call.
pub fn build_media_model(
    spec: &ProviderModelSpec,
    kind: MediaModelKind,
    read_key: MediaKeyReader,
) -> Result<BuiltMediaModel> {
    let ty = spec.provider_type.as_str();
    let none = || Error::Config(format!("provider \"{ty}\" has no {} models", kind.as_str()));
    let headers = spec.headers.clone();
    match ty {
        "openai" => {
            let base = spec
                .base_url
                .clone()
                .unwrap_or_else(|| openai_base("openai").unwrap().to_string());
            Ok(match kind {
                MediaModelKind::Image => BuiltMediaModel::Image(Arc::new(OpenAIImageModel::new(
                    &spec.model,
                    base,
                    read_key,
                    headers,
                ))),
                MediaModelKind::Speech => BuiltMediaModel::Speech(Arc::new(
                    OpenAISpeechModel::new(&spec.model, base, read_key, headers),
                )),
                MediaModelKind::Transcription => BuiltMediaModel::Transcription(Arc::new(
                    OpenAITranscriptionModel::new(&spec.model, base, read_key, headers),
                )),
            })
        }
        "xai" | "openai-compatible" => {
            let base = spec
                .base_url
                .clone()
                .or_else(|| openai_base(ty).map(str::to_string))
                .filter(|b| !b.is_empty())
                .ok_or_else(|| {
                    Error::Config(format!(
                        "provider \"{ty}\" requires a baseURL (point it at your server)"
                    ))
                })?;
            Ok(match (ty, kind) {
                (_, MediaModelKind::Image) => {
                    BuiltMediaModel::Image(Arc::new(OpenAIImageModel::named(
                        &format!("{ty}.image"),
                        &spec.model,
                        base,
                        read_key,
                        headers,
                        (ty == "xai").then_some(false),
                    )))
                }
                ("xai", MediaModelKind::Speech) => BuiltMediaModel::Speech(Arc::new(
                    XaiSpeechModel::new(&spec.model, base, read_key, headers),
                )),
                ("xai", MediaModelKind::Transcription) => BuiltMediaModel::Transcription(Arc::new(
                    XaiTranscriptionModel::new(&spec.model, base, read_key, headers),
                )),
                // An OpenAI-compatible server's speech and transcription are OpenAI's routes.
                (_, MediaModelKind::Speech) => {
                    BuiltMediaModel::Speech(Arc::new(OpenAISpeechModel::named(
                        "openai-compatible.speech",
                        &spec.model,
                        base,
                        read_key,
                        headers,
                    )))
                }
                (_, MediaModelKind::Transcription) => {
                    BuiltMediaModel::Transcription(Arc::new(OpenAITranscriptionModel::named(
                        "openai-compatible.transcription",
                        &spec.model,
                        base,
                        read_key,
                        headers,
                    )))
                }
            })
        }
        "google" => {
            Ok(match kind {
                MediaModelKind::Image => BuiltMediaModel::Image(Arc::new(GoogleImageModel::new(
                    &spec.model,
                    spec.base_url.clone(),
                    read_key,
                    headers,
                )?)),
                MediaModelKind::Speech => BuiltMediaModel::Speech(Arc::new(
                    GoogleSpeechModel::new(&spec.model, spec.base_url.clone(), read_key, headers),
                )),
                MediaModelKind::Transcription => {
                    BuiltMediaModel::Transcription(Arc::new(GoogleTranscriptionModel::new(
                        &spec.model,
                        spec.base_url.clone(),
                        read_key,
                        headers,
                    )))
                }
            })
        }
        _ => Err(none()),
    }
}
