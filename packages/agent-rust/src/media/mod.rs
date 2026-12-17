//! `config.media` (the Node core's `media.ts`): three optional modalities as tools -
//! `generate_image`, `generate_speech`, `transcribe_audio` - and the transcription of audio a
//! run is given. Each exists only when its model is set; with none, nothing is created and no
//! prompt changes.
//!
//! A generated file is written under the run's own directory (`<sandbox_root>/<run_id>/media/`,
//! or `media.dir`) and the model gets its path. The one exception is `media.view_generated`: a
//! picture `generate_image` made is shown ONCE to an executor model that reads pictures, in the
//! request after the call (`llm/tool_loop.rs`), never in the tool's output. What the bytes ARE is
//! read from the bytes (`shared.rs`), file names are made here, a file is read only when it is
//! inside the run's directory (resolved through symlinks on both sides), and every call is
//! counted against a per-run cap.

pub mod models;
pub mod shared;

use std::path::{Path, PathBuf};
use std::sync::Arc;

use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use serde_json::{Map, Value, json};
use tokio_util::sync::CancellationToken;

use crate::attachments::{RunFile, RunFileData};
use crate::error::{Error, Result};
use crate::events::AgentEvent;
use crate::loop_types::Usage;
use crate::providers::registry::{CredentialStore, ModelRef, ProviderModelSpec, StageOverride};
use crate::tools::tool::{AgentTool, ToolCallContext, ToolSet, define_tool};
use crate::tools::wrap::ToolRun;

pub use models::{
    BuiltMediaModel, GoogleImageModel, GoogleSpeechModel, GoogleTranscriptionModel, ImageModel,
    ImageRequest, MediaKeyReader, MediaModelKind, OpenAIImageModel, OpenAISpeechModel,
    OpenAITranscriptionModel, SpeechModel, SpeechRequest, Transcription, TranscriptionModel,
    XaiSpeechModel, XaiTranscriptionModel, build_media_model, pcm_to_wav,
};
pub use shared::*;

/// A media model of the config: a ready model object, a full spec, or a stage override naming
/// the model and inheriting `config.model`'s provider, key and endpoint (like `planner`).
pub enum MediaModelRef<M: ?Sized> {
    Model(Arc<M>),
    Spec(ProviderModelSpec),
    Override(StageOverride),
}

impl<M: ?Sized> Clone for MediaModelRef<M> {
    fn clone(&self) -> Self {
        match self {
            MediaModelRef::Model(m) => MediaModelRef::Model(m.clone()),
            MediaModelRef::Spec(s) => MediaModelRef::Spec(s.clone()),
            MediaModelRef::Override(o) => MediaModelRef::Override(o.clone()),
        }
    }
}

/// `config.media`.
#[derive(Clone, Default)]
pub struct MediaConfig {
    /// Mounts `generate_image` (a prompt becomes an image file).
    pub image_model: Option<MediaModelRef<dyn ImageModel>>,
    /// Whether the image model takes reference pictures (`generate_image`'s `images`). Default:
    /// what the model declares (`supports_file_inputs`; unknown counts as no).
    pub image_inputs: Option<bool>,
    /// Make a reference picture over the bounds (4096 px, 8 MiB, or 12 MiB together) small
    /// enough to send, instead of refusing it - and a generated picture over the viewing bounds
    /// small enough to show. Called only for a PNG / JPEG / WebP within the source bounds (50 MiB,
    /// 200 MP, read from its header); its answer is checked again. The file is never changed.
    /// This crate ships no image codec: the host brings one. Default: none.
    pub fit_reference: Option<MediaFitReference>,
    /// One call of `fit_reference`, in ms. Default 30 000.
    pub fit_timeout_ms: Option<u64>,
    /// Show the executor's model the picture `generate_image` made, ONCE, in the request right
    /// after the call. Default (`None`): on where the step's model reads pictures and its adapter
    /// carries a picture in a tool result (Gemini, Claude); `Some(true)`: on for any model whose
    /// adapter carries it; `Some(false)`: off. Never for an OpenAI-compatible endpoint (it would
    /// send the picture as text). The bytes reach the model call only: never an event, the
    /// trace, a snapshot, the journal or the result.
    pub view_generated: Option<bool>,
    /// Mounts `generate_speech` (text becomes an audio file).
    pub speech_model: Option<MediaModelRef<dyn SpeechModel>>,
    /// Mounts `transcribe_audio` (an audio file of the run's directory becomes text), and lets a
    /// run take audio attachments: each is transcribed once and the model reads the text.
    pub transcription_model: Option<MediaModelRef<dyn TranscriptionModel>>,
    /// Media calls one run may make, attachments included. Default 8; 0 = no cap.
    pub max_calls: Option<u32>,
    /// One call to a media model, in ms. Default 120 000.
    pub timeout_ms: Option<u64>,
    /// Where generated files are written. Default: the run's directory's `media/` folder,
    /// removed with it unless `keep_sandbox` - set `dir` to keep them (the host cleans it up).
    pub dir: Option<PathBuf>,
    /// The voice of `generate_speech` when the model names none (provider-specific id).
    pub voice: Option<String>,
    /// The audio format asked of the speech model (`mp3`, `wav`, ...). Default: the provider's.
    pub speech_format: Option<String>,
}

struct Models {
    image: Option<Arc<dyn ImageModel>>,
    speech: Option<Arc<dyn SpeechModel>>,
    transcription: Option<Arc<dyn TranscriptionModel>>,
}

struct Inner {
    models: Models,
    max_calls: u32,
    timeout_ms: u64,
    host_dir: Option<PathBuf>,
    takes_images: bool,
    fitter: Option<MediaFitReference>,
    fit_reference: Option<MediaFitReference>,
    fit_timeout_ms: u64,
    views: bool,
    voice: Option<String>,
    speech_format: Option<String>,
    /// The budget of calls made outside a run (a tool executed directly).
    loose: Arc<MediaRunState>,
}

/// What `config.media` switched on.
pub struct Media {
    /// The tools the configured models switch on (maybe none: a transcription model alone
    /// still mounts `transcribe_audio`).
    pub tools: ToolSet,
    /// Set when `generate_image`'s pictures may be shown to the executor's model: the host's
    /// `view_generated` (`None` = by the model).
    pub pictures: Option<Option<bool>>,
    inner: Arc<Inner>,
}

fn model_id_of(id: &str) -> String {
    if id.is_empty() {
        "unknown".into()
    } else {
        id.to_string()
    }
}

fn spec_of(
    base: &ModelRef,
    reference: Option<(&ProviderModelSpec, &StageOverride)>,
    spec: Option<&ProviderModelSpec>,
    field: &str,
    kind: MediaModelKind,
) -> Result<ProviderModelSpec> {
    if let Some(spec) = spec {
        return Ok(spec.clone());
    }
    let (_, ov) = reference.expect("an override");
    let Some(model) = ov.model.clone() else {
        return Err(Error::Config(format!(
            "{field}: pass a {} model object or a block with a \"model\" id",
            kind.as_str()
        )));
    };
    let ModelRef::Spec(base) = base else {
        return Err(Error::Config(format!(
            "{field}: a partial spec needs config.model to be a spec to inherit from"
        )));
    };
    Ok(ProviderModelSpec {
        provider_type: base.provider_type.clone(),
        model,
        base_url: ov.base_url.clone().or_else(|| base.base_url.clone()),
        credential_ref: ov
            .credential_ref
            .clone()
            .or_else(|| base.credential_ref.clone()),
        api_key: ov.api_key.clone().or_else(|| base.api_key.clone()),
        headers: ov.headers.clone().unwrap_or_else(|| base.headers.clone()),
        provider_options: Map::new(),
    })
}

/// The key of a spec, read at each call: an inline `api_key`, or `credential_ref` from the
/// store (checked when the agent is made).
fn key_reader(
    spec: &ProviderModelSpec,
    credentials: Option<Arc<dyn CredentialStore>>,
) -> Result<MediaKeyReader> {
    if let Some(key) = spec.api_key.clone() {
        return Ok(Arc::new(move || {
            let key = key.clone();
            Box::pin(async move { Ok(Some(key)) })
        }));
    }
    let Some(r) = spec.credential_ref.clone() else {
        return Ok(Arc::new(|| Box::pin(async { Ok(None) })));
    };
    let Some(store) = credentials else {
        return Err(Error::Config(format!(
            "credentialRef \"{r}\" is set but no CredentialStore was provided to the agent"
        )));
    };
    Ok(Arc::new(move || {
        let (store, r) = (store.clone(), r.clone());
        Box::pin(async move {
            match store.get_api_key(&r).await?.filter(|k| !k.is_empty()) {
                Some(key) => Ok(Some(key)),
                None => Err(Error::Config(format!(
                    "no API key found in the CredentialStore for credentialRef \"{r}\""
                ))),
            }
        })
    }))
}

fn resolve<M: ?Sized>(
    base: &ModelRef,
    input: Option<&MediaModelRef<M>>,
    kind: MediaModelKind,
    credentials: Option<Arc<dyn CredentialStore>>,
    pick: impl Fn(BuiltMediaModel) -> Option<Arc<M>>,
) -> Result<Option<Arc<M>>> {
    let field = format!("media.{}Model", kind.as_str());
    let spec = match input {
        None => return Ok(None),
        Some(MediaModelRef::Model(m)) => return Ok(Some(m.clone())),
        Some(MediaModelRef::Spec(s)) => spec_of(base, None, Some(s), &field, kind)?,
        Some(MediaModelRef::Override(o)) => {
            let dummy = ProviderModelSpec::new("", "");
            spec_of(base, Some((&dummy, o)), None, &field, kind)?
        }
    };
    let built = build_media_model(&spec, kind, key_reader(&spec, credentials)?)
        .map_err(|e| Error::Config(format!("{field}: {e}")))?;
    Ok(pick(built))
}

/// Build what `config.media` switches on (`createMedia`); `None` when it names no model.
pub fn create_media(
    media: Option<&MediaConfig>,
    base: &ModelRef,
    credentials: Option<Arc<dyn CredentialStore>>,
) -> Result<Option<Media>> {
    let Some(media) = media else { return Ok(None) };
    let image = resolve(
        base,
        media.image_model.as_ref(),
        MediaModelKind::Image,
        credentials.clone(),
        |b| match b {
            BuiltMediaModel::Image(m) => Some(m),
            _ => None,
        },
    )?;
    let speech = resolve(
        base,
        media.speech_model.as_ref(),
        MediaModelKind::Speech,
        credentials.clone(),
        |b| match b {
            BuiltMediaModel::Speech(m) => Some(m),
            _ => None,
        },
    )?;
    let transcription = resolve(
        base,
        media.transcription_model.as_ref(),
        MediaModelKind::Transcription,
        credentials,
        |b| match b {
            BuiltMediaModel::Transcription(m) => Some(m),
            _ => None,
        },
    )?;
    if image.is_none() && speech.is_none() && transcription.is_none() {
        return Ok(None);
    }
    let max_calls = resolve_media_max_calls(media.max_calls);
    let timeout_ms = resolve_media_timeout(media.timeout_ms)?;
    let host_dir =
        match &media.dir {
            Some(d) if !d.as_os_str().is_empty() => Some(std::path::absolute(d).map_err(|e| {
                Error::Config(format!("media.dir cannot be resolved: {}", e.kind()))
            })?),
            _ => None,
        };
    // Reference pictures go only to a model that takes them: the host's word, else the model's.
    let takes_images = image.as_ref().is_some_and(|m| {
        media
            .image_inputs
            .unwrap_or(m.supports_file_inputs() == Some(true))
    });
    let fit_timeout_ms = resolve_media_fit_timeout(media.fit_timeout_ms)?;
    let fitter = takes_images.then(|| media.fit_reference.clone()).flatten();
    let views = image.is_some() && media.view_generated != Some(false);
    let voice = match &media.voice {
        None => None,
        Some(v) => Some(
            media_token(v)
                .ok_or_else(|| Error::Config("media.voice must be a plain voice id".into()))?
                .to_string(),
        ),
    };
    let speech_format = match &media.speech_format {
        None => None,
        Some(v) => Some(
            media_token(v)
                .ok_or_else(|| {
                    Error::Config(
                        "media.speechFormat must be a plain format name, e.g. \"mp3\"".into(),
                    )
                })?
                .to_string(),
        ),
    };
    let inner = Arc::new(Inner {
        models: Models {
            image,
            speech,
            transcription,
        },
        max_calls,
        timeout_ms,
        host_dir,
        takes_images,
        fitter,
        fit_reference: media.fit_reference.clone(),
        fit_timeout_ms,
        views,
        voice,
        speech_format,
        loose: Arc::default(),
    });
    let mut tools = ToolSet::new();
    if inner.models.image.is_some() {
        tools.insert(GENERATE_IMAGE_TOOL.to_string(), image_tool(inner.clone()));
    }
    if inner.models.speech.is_some() {
        tools.insert(GENERATE_SPEECH_TOOL.to_string(), speech_tool(inner.clone()));
    }
    if inner.models.transcription.is_some() {
        tools.insert(
            TRANSCRIBE_AUDIO_TOOL.to_string(),
            transcribe_tool(inner.clone()),
        );
    }
    Ok(Some(Media {
        tools,
        pictures: views.then_some(media.view_generated),
        inner,
    }))
}

/// The media units one call spent.
#[derive(Default, Clone, Copy)]
struct Units {
    images: u64,
    speech: u64,
    seconds: f64,
}

/// One call to a media model: the run's budget, the stop, the time limit, the usage (counted
/// whether it worked or not: the call was made).
async fn call<T, F>(
    inner: &Inner,
    name: &str,
    run: Option<&ToolRun>,
    cancel: &CancellationToken,
    work: impl FnOnce(CancellationToken) -> F,
    units: impl FnOnce(&T) -> Units,
) -> Result<T>
where
    F: std::future::Future<Output = Result<T>>,
{
    if cancel.is_cancelled() {
        return Err(Error::aborted());
    }
    let (state, spent) = match run {
        Some(run) => (
            run.shared.media.clone(),
            run.usage().media_calls.unwrap_or(0),
        ),
        None => (inner.loose.clone(), 0),
    };
    let reservation = state.budget.reserve(inner.max_calls, spent)?;
    let token = cancel.child_token();
    let outcome = tokio::select! {
        r = tokio::time::timeout(std::time::Duration::from_millis(inner.timeout_ms), work(token.clone())) => match r {
            Ok(r) => r,
            Err(_) => Err(media_error(format!("{name} timed out after {} ms", inner.timeout_ms))),
        },
        // Raced against the stop: a model that ignores it still ends the call here.
        _ = cancel.cancelled() => Err(Error::aborted()),
    };
    token.cancel();
    let spent = outcome.as_ref().map(units).unwrap_or_default();
    if let Some(run) = run {
        let usage = Usage {
            media_calls: Some(1),
            images_generated: Some(spent.images),
            speech_characters: Some(spent.speech),
            transcription_seconds: Some(spent.seconds),
            ..Default::default()
        };
        run.add_usage_as(&usage, "media");
    }
    // Counted before the reservation is released, so the cap never sees fewer calls than made.
    drop(reservation);
    outcome
}

fn io_error(e: std::io::Error) -> Error {
    Error::Other(format!("media: {}", e.kind()))
}

impl Inner {
    /// Where a generated file goes: the host's directory, else the run's own.
    fn out_dir(&self, run: Option<&ToolRun>) -> Result<PathBuf> {
        if let Some(dir) = &self.host_dir {
            return Ok(dir.clone());
        }
        match run.and_then(|r| r.sandbox_dir()) {
            Some(sandbox) => Ok(sandbox.join(MEDIA_FOLDER)),
            None => Err(media_error(
                "media: no run directory to write to (set media.dir)",
            )),
        }
    }

    async fn save(
        &self,
        kind: GeneratedKind,
        bytes: &[u8],
        model: &str,
        references: Option<&Value>,
        run: Option<&ToolRun>,
    ) -> Result<Value> {
        let accepted = match kind {
            GeneratedKind::Image => accept_media(
                MediaFamily::Image,
                bytes,
                MEDIA_MAX_IMAGE_BYTES,
                "the generated image",
            )?,
            GeneratedKind::Speech => accept_media(
                MediaFamily::Audio,
                bytes,
                MEDIA_MAX_SPEECH_BYTES,
                "the generated audio",
            )?,
        };
        let dir = self.out_dir(run)?;
        let file = dir.join(media_file_name(kind, accepted.ext, &random_media_id())?);
        // Belt and braces: the name is ours, and it still must land in the folder itself.
        if file.parent() != Some(dir.as_path()) {
            return Err(media_error(
                "media: refused to write outside the media folder",
            ));
        }
        tokio::fs::create_dir_all(&dir).await.map_err(io_error)?;
        // `create_new`: a file that exists is never replaced.
        {
            use tokio::io::AsyncWriteExt;
            let mut f = tokio::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&file)
                .await
                .map_err(io_error)?;
            f.write_all(bytes).await.map_err(io_error)?;
            f.flush().await.map_err(io_error)?;
        }
        let path = file.to_string_lossy().to_string();
        if let Some(run) = run {
            run.emit(AgentEvent::MediaGenerated {
                kind: kind.as_str().to_string(),
                path: path.clone(),
                media_type: accepted.media_type.to_string(),
                bytes: bytes.len() as u64,
                model: model_id_of(model),
                // Paths and a count: never the pictures.
                references: references.map(reference_use),
                step: run.shared.step.lock().unwrap().clone(),
            });
        }
        let mut out = json!({
            "path": path,
            "mediaType": accepted.media_type,
            "bytes": bytes.len(),
        });
        if let Some(r) = references {
            out["references"] = r.clone();
        }
        Ok(out)
    }

    /// A file of this run's directory (or `media.dir`) by the path a tool gave, resolved
    /// THROUGH symlinks on both sides, then compared: a link inside the run's directory that
    /// points out of it is outside. `None` when it is not such a file.
    fn run_file(&self, run: Option<&ToolRun>, asked: &str) -> Option<PathBuf> {
        if asked.is_empty() || asked.contains('\0') {
            return None;
        }
        let roots: Vec<&Path> = run
            .and_then(|r| r.sandbox_dir())
            .into_iter()
            .chain(self.host_dir.as_deref())
            .collect();
        for root in roots {
            let (Ok(real_root), Ok(real)) = (
                std::fs::canonicalize(root),
                std::fs::canonicalize(root.join(asked)),
            ) else {
                continue;
            };
            if real != real_root && real.starts_with(&real_root) {
                return Some(real);
            }
        }
        None
    }

    async fn transcribe_bytes(
        &self,
        bytes: Vec<u8>,
        what: &str,
        run: Option<&ToolRun>,
        cancel: &CancellationToken,
    ) -> Result<Transcription> {
        accept_media(
            MediaFamily::Audio,
            &bytes,
            MEDIA_MAX_AUDIO_INPUT_BYTES,
            what,
        )?;
        let model = self.models.transcription.clone().expect("a model");
        call(
            self,
            TRANSCRIBE_AUDIO_TOOL,
            run,
            cancel,
            |token| async move { model.transcribe(bytes, token).await },
            |r: &Transcription| Units {
                seconds: r
                    .duration_in_seconds
                    .filter(|d| d.is_finite() && *d > 0.0)
                    .unwrap_or(0.0),
                ..Default::default()
            },
        )
        .await
    }
}

fn str_arg<'a>(input: &'a Value, key: &str) -> Option<&'a str> {
    input.get(key).and_then(Value::as_str)
}

fn image_tool(inner: Arc<Inner>) -> AgentTool {
    let description = generate_image_description(
        "in the run's media folder",
        "of this run's directory (by the path a tool returned)",
        inner.takes_images,
        inner.fitter.is_some(),
        inner.views,
    );
    let images_text = if inner.takes_images {
        format!(
            "Optional: up to {MEDIA_MAX_REFERENCE_IMAGES} paths of reference pictures in this run's directory"
        )
    } else {
        "Not sent with this image model (it takes no reference pictures)".to_string()
    };
    let schema = json!({
        "type": "object",
        "properties": {
            "prompt": {"type": "string", "minLength": 1, "maxLength": MEDIA_MAX_PROMPT_CHARS, "description": "What the image shows"},
            "size": {"type": "string", "description": "Optional size, \"WIDTHxHEIGHT\", e.g. \"1024x1024\""},
            "aspectRatio": {"type": "string", "description": "Optional aspect ratio, e.g. \"16:9\""},
            // No maxItems: Anthropic's structured output refuses it; the count is checked below.
            "images": {"type": "array", "items": {"type": "string"}, "description": images_text},
        },
        "required": ["prompt"],
        "additionalProperties": false,
    });
    define_tool(
        description,
        schema,
        move |input: Value, ctx: ToolCallContext| {
            let inner = inner.clone();
            async move { generate_image(&inner, input, ctx).await }
        },
    )
}

async fn generate_image(inner: &Inner, input: Value, ctx: ToolCallContext) -> Result<Value> {
    let run = ctx.run.as_deref();
    let text = clean_media_text(str_arg(&input, "prompt").unwrap_or(""));
    if text.is_empty() {
        return Err(media_error(format!(
            "{GENERATE_IMAGE_TOOL}: a prompt is required"
        )));
    }
    let length = crate::util::len16(&text);
    if length > MEDIA_MAX_PROMPT_CHARS {
        return Err(media_error(format!(
            "{GENERATE_IMAGE_TOOL}: the prompt is {length} characters; the limit is {MEDIA_MAX_PROMPT_CHARS}"
        )));
    }
    let size = str_arg(&input, "size");
    if size.is_some_and(|s| media_size(s).is_none())
        || input.get("size").is_some_and(|v| !v.is_string())
    {
        return Err(media_error(format!(
            "{GENERATE_IMAGE_TOOL}: size must look like \"1024x1024\""
        )));
    }
    let ratio = str_arg(&input, "aspectRatio");
    if ratio.is_some_and(|s| media_aspect_ratio(s).is_none())
        || input.get("aspectRatio").is_some_and(|v| !v.is_string())
    {
        return Err(media_error(format!(
            "{GENERATE_IMAGE_TOOL}: aspectRatio must look like \"16:9\""
        )));
    }
    let asked = reference_paths(input.get("images"))?;
    // Read and checked (and made to fit) before the call is paid for; not read at all for a
    // model that takes none (the result says they were not sent).
    let refs = if inner.takes_images && !asked.is_empty() {
        Some(read_references(inner, run, &asked, &ctx.cancel).await?)
    } else {
        None
    };
    let references = (!asked.is_empty()).then(|| match &refs {
        Some(r) => reference_result(&r.paths, true, &r.fitted),
        None => reference_result(&asked, false, &[]),
    });
    let model = inner.models.image.clone().expect("a model");
    let request = ImageRequest {
        prompt: text,
        images: refs.map(|r| r.bytes).unwrap_or_default(),
        size: size.map(str::to_string),
        aspect_ratio: ratio.map(str::to_string),
    };
    let generated = {
        let model = model.clone();
        call(
            inner,
            GENERATE_IMAGE_TOOL,
            run,
            &ctx.cancel,
            |token| async move { model.generate(request, token).await },
            |_| Units {
                images: 1,
                ..Default::default()
            },
        )
        .await?
    };
    let mut saved = inner
        .save(
            GeneratedKind::Image,
            &generated,
            model.model_id(),
            references.as_ref(),
            run,
        )
        .await?;
    // The picture for the step's model, when it sees pictures: held for the next request (the
    // tool's output stays the path), or a sentence why not.
    let Some(run) = run.filter(|_| inner.views) else {
        return Ok(saved);
    };
    let state = run.shared.media.clone();
    {
        let desk = state.pictures.lock().unwrap();
        if !desk.open || ctx.tool_call_id.is_empty() {
            return Ok(saved);
        }
        if desk.waiting.len() >= MEDIA_VIEW_MAX_WAITING {
            saved["pictureNote"] = json!(picture_not_shown(MEDIA_VIEW_FULL));
            return Ok(saved);
        }
    }
    let fit = inner.fit_reference.clone().map(|fit| ReferenceFit {
        fit,
        timeout_ms: inner.fit_timeout_ms,
        cancel: Some(ctx.cancel.clone()),
    });
    let path = saved["path"].as_str().unwrap_or("").to_string();
    match picture_for_view(&generated, &path, fit.as_ref()).await? {
        Err(note) => {
            saved["pictureNote"] = json!(note);
        }
        Ok(picture) => {
            let mut desk = state.pictures.lock().unwrap();
            // Calls of one round run at once: the cap is held again once the picture is ready.
            if desk.waiting.len() >= MEDIA_VIEW_MAX_WAITING {
                saved["pictureNote"] = json!(picture_not_shown(MEDIA_VIEW_FULL));
            } else if desk.open {
                // Still open: the step may have ended while the picture was made smaller.
                desk.waiting.insert(ctx.tool_call_id.clone(), picture);
            }
        }
    }
    Ok(saved)
}

/// The reference pictures of one call, read from the run's directory and checked before the
/// call is paid for: first every file by its size (each, and all of them together) before a byte
/// of any is read, then each by its bytes - made to fit with `fit_reference`.
async fn read_references(
    inner: &Inner,
    run: Option<&ToolRun>,
    paths: &[String],
    cancel: &CancellationToken,
) -> Result<PreparedReferences> {
    let mut files: Vec<PathBuf> = vec![];
    let mut declared: u64 = 0;
    for asked in paths {
        let Some(file) = inner.run_file(run, asked) else {
            return Err(media_error(format!(
                "{GENERATE_IMAGE_TOOL}: \"{}\" is not a file of this run's directory",
                media_label(Some(asked), "the path")
            )));
        };
        // Two spellings of one file are one picture.
        if files.contains(&file) {
            continue;
        }
        let what = format!(
            "{GENERATE_IMAGE_TOOL}: the picture \"{}\"",
            base_name(&file)
        );
        let info = tokio::fs::metadata(&file).await.map_err(io_error)?;
        if !info.is_file() {
            return Err(media_error(format!("{what} is not a file")));
        }
        check_reference_file_size(info.len(), &what, inner.fitter.is_some())?;
        declared += info.len();
        if inner.fitter.is_none() {
            check_reference_total(declared as usize)?;
        }
        files.push(file);
    }
    let fit = inner.fitter.clone().map(|fit| ReferenceFit {
        fit,
        timeout_ms: inner.fit_timeout_ms,
        cancel: Some(cancel.clone()),
    });
    let sources = files
        .into_iter()
        .map(|file| {
            let what = format!(
                "{GENERATE_IMAGE_TOOL}: the picture \"{}\"",
                base_name(&file)
            );
            let path = file.to_string_lossy().to_string();
            ReferenceSource {
                path,
                what,
                read: Box::new(move || {
                    Box::pin(async move { tokio::fs::read(&file).await.map_err(io_error) })
                }),
            }
        })
        .collect();
    prepare_references(sources, fit.as_ref()).await
}

fn base_name(p: &Path) -> String {
    p.file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default()
}

fn speech_tool(inner: Arc<Inner>) -> AgentTool {
    let schema = json!({
        "type": "object",
        "properties": {
            "text": {"type": "string", "minLength": 1, "maxLength": MEDIA_MAX_SPEECH_CHARS, "description": "The text to speak"},
            "voice": {"type": "string", "description": "A voice id of the speech service - only when the user named one"},
            "language": {"type": "string", "description": "Optional language code, e.g. \"en\""},
        },
        "required": ["text"],
        "additionalProperties": false,
    });
    define_tool(
        generate_speech_description("in the run's media folder"),
        schema,
        move |input: Value, ctx: ToolCallContext| {
            let inner = inner.clone();
            async move { generate_speech(&inner, input, ctx).await }
        },
    )
}

async fn generate_speech(inner: &Inner, input: Value, ctx: ToolCallContext) -> Result<Value> {
    let run = ctx.run.as_deref();
    let spoken = clean_media_text(str_arg(&input, "text").unwrap_or(""));
    if spoken.is_empty() {
        return Err(media_error(format!(
            "{GENERATE_SPEECH_TOOL}: the text is empty"
        )));
    }
    let length = crate::util::len16(&spoken);
    if length > MEDIA_MAX_SPEECH_CHARS {
        return Err(media_error(format!(
            "{GENERATE_SPEECH_TOOL}: the text is {length} characters; the limit is {MEDIA_MAX_SPEECH_CHARS}"
        )));
    }
    let asked = input.get("voice");
    if asked.is_some_and(|v| v.as_str().and_then(media_token).is_none()) {
        return Err(media_error(format!(
            "{GENERATE_SPEECH_TOOL}: voice must be a plain voice id"
        )));
    }
    let language = input.get("language");
    if language.is_some_and(|v| v.as_str().and_then(media_token).is_none()) {
        return Err(media_error(format!(
            "{GENERATE_SPEECH_TOOL}: language must be a code like \"en\""
        )));
    }
    let voice = asked
        .and_then(Value::as_str)
        .map(str::to_string)
        .or_else(|| inner.voice.clone());
    let request = SpeechRequest {
        text: spoken.clone(),
        voice,
        output_format: inner.speech_format.clone(),
        language: language.and_then(Value::as_str).map(str::to_string),
    };
    let model = inner.models.speech.clone().expect("a model");
    let audio = {
        let model = model.clone();
        call(
            inner,
            GENERATE_SPEECH_TOOL,
            run,
            &ctx.cancel,
            |token| async move { model.generate(request, token).await },
            |_| Units {
                speech: length as u64,
                ..Default::default()
            },
        )
        .await?
    };
    inner
        .save(GeneratedKind::Speech, &audio, model.model_id(), None, run)
        .await
}

fn transcribe_tool(inner: Arc<Inner>) -> AgentTool {
    let schema = json!({
        "type": "object",
        "properties": {
            "path": {"type": "string", "minLength": 1, "maxLength": 1024, "description": "The path of the audio file, as a tool returned it"},
        },
        "required": ["path"],
        "additionalProperties": false,
    });
    define_tool(
        transcribe_audio_description(
            "of this run's directory (a file a tool saved there, by the path it returned)",
        ),
        schema,
        move |input: Value, ctx: ToolCallContext| {
            let inner = inner.clone();
            async move { transcribe_audio(&inner, input, ctx).await }
        },
    )
}

async fn transcribe_audio(inner: &Inner, input: Value, ctx: ToolCallContext) -> Result<Value> {
    let run = ctx.run.as_deref();
    let asked = str_arg(&input, "path").unwrap_or("");
    let has_root = run.and_then(|r| r.sandbox_dir()).is_some() || inner.host_dir.is_some();
    if asked.is_empty() || asked.contains('\0') || !has_root {
        return Err(media_error(format!(
            "{TRANSCRIBE_AUDIO_TOOL}: no such file in this run's directory"
        )));
    }
    let Some(file) = inner.run_file(run, asked) else {
        return Err(media_error(format!(
            "{TRANSCRIBE_AUDIO_TOOL}: \"{}\" is not a file of this run's directory",
            media_label(Some(asked), "the path")
        )));
    };
    let info = tokio::fs::metadata(&file).await.map_err(io_error)?;
    if !info.is_file() {
        return Err(media_error(format!("{TRANSCRIBE_AUDIO_TOOL}: not a file")));
    }
    // By size before a byte is read.
    if info.len() > MEDIA_MAX_AUDIO_INPUT_BYTES as u64 {
        return Err(media_error(format!(
            "{TRANSCRIBE_AUDIO_TOOL}: the file is {} bytes; the limit is {MEDIA_MAX_AUDIO_INPUT_BYTES}",
            info.len()
        )));
    }
    let bytes = tokio::fs::read(&file).await.map_err(io_error)?;
    let result = inner
        .transcribe_bytes(bytes, "the file", run, &ctx.cancel)
        .await?;
    let (text, truncated) = clean_transcript(&result.text, MEDIA_MAX_TRANSCRIPT_CHARS);
    let language = result.language.clone().filter(|l| !l.is_empty());
    let duration = result.duration_in_seconds.filter(|d| *d != 0.0);
    let model = inner
        .models
        .transcription
        .as_ref()
        .map(|m| model_id_of(m.model_id()))
        .unwrap_or_default();
    if let Some(run) = run {
        run.emit(AgentEvent::MediaTranscribed {
            source: "tool".into(),
            name: base_name(&file),
            text: text.clone(),
            language: language.clone(),
            duration_in_seconds: duration,
            model,
        });
    }
    let mut out = json!({"path": file.to_string_lossy(), "text": text});
    if let Some(l) = language {
        out["language"] = json!(l);
    }
    if let Some(d) = duration {
        out["durationInSeconds"] = json!(d);
    }
    if truncated {
        out["truncated"] = json!(true);
    }
    out["untrusted"] = json!(true);
    Ok(out)
}

static DATA_URL: std::sync::LazyLock<regex::Regex> =
    std::sync::LazyLock::new(|| regex::Regex::new(r"(?s)^data:([^;,]*);base64,(.*)$").unwrap());
static HTTP_URL: std::sync::LazyLock<regex::Regex> =
    std::sync::LazyLock::new(|| regex::Regex::new(r"(?i)^https?://").unwrap());
const AUDIO_EXT: [&str; 11] = [
    "mp3", "wav", "ogg", "flac", "aac", "m4a", "webm", "mpga", "mpeg", "oga", "opus",
];

/// Base64 decoded, refused by size BEFORE it is decoded.
fn from_base64(b64: &str, what: &str) -> Result<Vec<u8>> {
    let max = MEDIA_MAX_AUDIO_INPUT_BYTES;
    if b64.len() > (max * 4).div_ceil(3) + 4 {
        return Err(media_error(format!(
            "{what} is larger than the limit ({max} bytes)"
        )));
    }
    let clean: String = b64.chars().filter(|c| !c.is_whitespace()).collect();
    B64.decode(clean)
        .map_err(|_| media_error(format!("{what} is not valid base64")))
}

/// The inline bytes of an attachment (a URL has none: nothing is downloaded here).
fn inline_bytes(file: &RunFile, what: &str) -> Result<Option<Vec<u8>>> {
    match &file.data {
        RunFileData::Bytes(b) => Ok(Some(b.clone())),
        RunFileData::Text(t) if HTTP_URL.is_match(t) => Ok(None),
        RunFileData::Text(t) => {
            let b64 = DATA_URL
                .captures(t)
                .and_then(|c| c.get(2))
                .map_or(t.as_str(), |m| m.as_str());
            from_base64(b64, what).map(Some)
        }
    }
}

/// Is this attachment audio the agent should transcribe? Said by its declared type, its name or
/// its bytes; whether it really IS audio is decided by the bytes alone (`accept_media`).
pub fn looks_like_audio(file: &RunFile) -> bool {
    let text = match &file.data {
        RunFileData::Text(t) if HTTP_URL.is_match(t) => return false,
        RunFileData::Text(t) => Some(t.as_str()),
        RunFileData::Bytes(_) => None,
    };
    let declared = file
        .media_type
        .clone()
        .or_else(|| {
            text.and_then(|t| DATA_URL.captures(t))
                .and_then(|c| c.get(1).map(|m| m.as_str().to_string()))
        })
        .unwrap_or_default();
    if declared.to_ascii_lowercase().starts_with("audio/") {
        return true;
    }
    if let Some(name) = &file.name
        && name.contains('.')
        && AUDIO_EXT.contains(
            &name
                .rsplit('.')
                .next()
                .unwrap_or("")
                .to_ascii_lowercase()
                .as_str(),
        )
    {
        return true;
    }
    if !declared.is_empty() {
        return false;
    }
    match &file.data {
        RunFileData::Bytes(b) => sniff_media_type(b).is_some_and(|t| t.starts_with("audio/")),
        RunFileData::Text(t) => {
            let head: String = t.chars().take(24).collect();
            let head = &head[..head.len() - head.len() % 4];
            B64.decode(head)
                .ok()
                .and_then(|b| sniff_media_type(&b))
                .is_some_and(|t| t.starts_with("audio/"))
        }
    }
}

impl Media {
    /// Whether audio attachments are transcribed.
    pub fn transcribes(&self) -> bool {
        self.inner.models.transcription.is_some()
    }

    /// Transcribe the audio among a run's attachments: the goal with the transcripts under it.
    /// Everything is checked before the first call is paid for.
    pub(crate) async fn attach(
        &self,
        goal: &str,
        audio: &[RunFile],
        run: Option<&ToolRun>,
        cancel: &CancellationToken,
    ) -> Result<String> {
        if audio.is_empty() {
            return Ok(goal.to_string());
        }
        let prepared = check_attached_audio(audio)?;
        let mut blocks = vec![];
        let model = self
            .inner
            .models
            .transcription
            .as_ref()
            .map(|m| model_id_of(m.model_id()))
            .unwrap_or_default();
        for (name, what, bytes) in prepared {
            let result = self
                .inner
                .transcribe_bytes(bytes, &what, run, cancel)
                .await?;
            let language = result.language.clone().filter(|l| !l.is_empty());
            let duration = result.duration_in_seconds.filter(|d| *d != 0.0);
            if let Some(run) = run {
                run.emit(AgentEvent::MediaTranscribed {
                    source: "attachment".into(),
                    name: name.clone(),
                    text: clean_transcript(&result.text, MEDIA_MAX_TRANSCRIPT_CHARS).0,
                    language: language.clone(),
                    duration_in_seconds: duration,
                    model: model.clone(),
                });
            }
            blocks.push(TranscriptBlock {
                name,
                text: result.text,
                language,
                duration_in_seconds: duration,
            });
        }
        Ok(with_transcripts(goal, &blocks))
    }
}

/// The audio attachments of a run, checked (count, bytes, what they are) before anything is
/// spent: (label, what, bytes).
pub(crate) fn check_attached_audio(audio: &[RunFile]) -> Result<Vec<(String, String, Vec<u8>)>> {
    if audio.len() > MEDIA_MAX_ATTACHED_AUDIO {
        return Err(media_error(format!(
            "{} audio files attached; a run takes at most {MEDIA_MAX_ATTACHED_AUDIO}",
            audio.len()
        )));
    }
    let mut out = vec![];
    for (i, file) in audio.iter().enumerate() {
        let name = media_label(file.name.as_deref(), &format!("audio {}", i + 1));
        let what = format!("the attached file \"{name}\"");
        let bytes = inline_bytes(file, &what)?.unwrap_or_default();
        accept_media(
            MediaFamily::Audio,
            &bytes,
            MEDIA_MAX_AUDIO_INPUT_BYTES,
            &what,
        )?;
        out.push((name, what, bytes));
    }
    Ok(out)
}

/// The refusal of a run given audio without `media.transcription_model`: silently dropping the
/// user's file would be worse.
pub fn no_transcription_error() -> Error {
    media_error(
        "this agent cannot take attachments: audio needs media.transcriptionModel (it is transcribed to text)",
    )
}
