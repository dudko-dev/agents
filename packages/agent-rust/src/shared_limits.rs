//! `config.shared_limits` (the Node core's `shared-limits.ts`): a hook before and after every
//! LANGUAGE-MODEL call, so that limits shared by many workers - a provider's rate limit, a
//! tenant's budget - can be kept by the host's own store. A scale-out HOOK, not a limiter: the
//! host decides; this file only makes sure every call asks. `before_model_call` may wait (a rate
//! limit: the call starts later) or fail (a refusal: the call fails with
//! [`Error::ModelCallRefused`], which nothing in this crate retries or escalates);
//! `after_model_call` is told what the call used, and its errors are only logged.
//!
//! The seam is one wrapper (`LimitedModel`) around a stage's model, applied where the run
//! builds its stages: the planner, the replanner, the executor (and its tiers), the synthesizer,
//! the compaction summaries and a graph's route call. Without the hook the model is passed on
//! untouched - not even wrapped. The journal's wrapper goes OUTSIDE it: a replayed call never
//! reaches the hook.
//!
//! Not here, as in the Node core: decision models and the search grounding call. They are not
//! language-model calls of a stage; their spend is reported as `usage` events of their own.

use std::sync::Arc;

use async_trait::async_trait;
use futures::StreamExt;
use serde_json::Value;
use tokio_util::sync::CancellationToken;

use crate::error::{Error, Result};
use crate::llm::model::{
    CallOptions, ContentPart, LanguageModel, ModelResponse, PartStream, StreamPart, StreamRetry,
};
use crate::loop_types::Usage;
use crate::memory::compress::estimate_tokens;

/// What a call is for, as `before_model_call` and `after_model_call` see it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModelCall {
    /// The run the call is made for: the run the HOST started - a helper's, a graph node's or
    /// an in-process subagent's calls carry their root run's id. `None` for a call made outside
    /// any run (a pipeline's route call).
    pub run_id: Option<String>,
    /// `planner` | `replanner` | `executor` | `synthesizer` | `compaction` | `route`.
    pub stage: String,
    /// The provider's name (e.g. `openai.chat`), when the model names one.
    pub provider: Option<String>,
    pub model_id: String,
    /// The prompt and the tool definitions, estimated (errs high, like the compaction estimate).
    pub estimated_input_tokens: Option<u64>,
    /// The call's output cap, when it has one.
    pub max_output_tokens: Option<u32>,
}

/// The host's hooks (the Node core's `ISharedLimits`).
#[async_trait]
pub trait SharedLimits: Send + Sync {
    /// Before the call is sent. `Ok` lets it go (wait first for a rate limit); an error refuses
    /// it. `cancel` is cancelled when the call itself is given up (a stop): the time spent here
    /// counts as the call's own.
    async fn before_model_call(&self, call: &ModelCall, cancel: &CancellationToken) -> Result<()>;

    /// Once per call `before_model_call` let through, when it ends: `usage` is what the
    /// provider reported (zeros when it reported nothing - a call that failed, or one given up
    /// while `before_model_call` was still deciding), `ok` whether it finished. Not awaited by
    /// the call; an error is only logged.
    async fn after_model_call(&self, _call: &ModelCall, _usage: &Usage, _ok: bool) -> Result<()> {
        Ok(())
    }
}

/// The run a model call is made in: the root run's id and the hooks in force there. Handed to a
/// helper, a graph node and an in-process subagent, so that their calls are spent for the run
/// the host started - under its hooks when their own agent has none.
#[derive(Clone)]
pub(crate) struct OuterRun {
    pub root_run_id: String,
    pub shared_limits: Option<Arc<dyn SharedLimits>>,
    /// The tool call of a journaled run this run is started from (a helper, an in-process
    /// subagent): its calls go into that run's journal, under that call.
    pub journal: Option<crate::agent::journal::JournalCall>,
    /// The answers about sites (`egress.ask`): one for the run the host started and the runs it
    /// starts.
    pub sites: Arc<crate::tools::site_consent::SiteRun>,
}

type Warn = Arc<dyn Fn(String) + Send + Sync>;

/// A stage's model behind the hooks.
pub(crate) struct LimitedModel {
    pub inner: Arc<dyn LanguageModel>,
    pub stage: &'static str,
    pub hooks: Arc<dyn SharedLimits>,
    pub run_id: Option<String>,
    pub warn: Warn,
}

/// `model` behind `hooks` for `stage`, or `model` itself without hooks.
pub(crate) fn limited(
    model: &Arc<dyn LanguageModel>,
    stage: &'static str,
    hooks: Option<&Arc<dyn SharedLimits>>,
    run_id: Option<&str>,
    warn: Warn,
) -> Arc<dyn LanguageModel> {
    match hooks {
        None => model.clone(),
        Some(hooks) => Arc::new(LimitedModel {
            inner: model.clone(),
            stage,
            hooks: hooks.clone(),
            run_id: run_id.map(str::to_string),
            warn,
        }),
    }
}

fn text_of(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

/// The prompt and the tools as text, for the estimate. Files and pictures are not counted:
/// their cost depends on the provider, and an estimate that pretends to know is worse than none.
fn prompt_text(o: &CallOptions) -> String {
    let mut out: Vec<String> = vec![];
    if let Some(system) = &o.system {
        out.push(system.clone());
    }
    for m in &o.messages {
        for part in &m.content {
            match part {
                ContentPart::Text(t) => out.push(t.clone()),
                ContentPart::Reasoning { text, .. } => out.push(text.clone()),
                ContentPart::ToolCall { input, .. } => out.push(text_of(input)),
                ContentPart::ToolResult { output, .. } => out.push(output.text()),
                ContentPart::File { .. } => {}
            }
        }
    }
    for tool in &o.tools {
        out.push(
            serde_json::json!({
                "name": tool.name,
                "description": tool.description,
                "inputSchema": tool.input_schema,
            })
            .to_string(),
        );
    }
    out.join("\n")
}

impl LimitedModel {
    fn call_of(&self, o: &CallOptions) -> ModelCall {
        ModelCall {
            run_id: self.run_id.clone(),
            stage: self.stage.to_string(),
            provider: (!self.inner.provider().is_empty()).then(|| self.inner.provider().into()),
            model_id: self.inner.model_id().to_string(),
            estimated_input_tokens: Some(estimate_tokens(&prompt_text(o))),
            max_output_tokens: o.max_output_tokens,
        }
    }

    /// Ask `before_model_call`, bounded by the call's own token. An error is a refusal; the
    /// call's stop is a stop. A hook that lets the call through only after it was given up is
    /// told the call ended (`ok: false`), so a host counting slots gets every one back.
    async fn before(&self, call: &ModelCall, cancel: &CancellationToken) -> Result<()> {
        if cancel.is_cancelled() {
            return Err(Error::aborted());
        }
        let hooks = self.hooks.clone();
        let mut asked = {
            let (call, cancel) = (call.clone(), cancel.clone());
            tokio::spawn(async move { hooks.before_model_call(&call, &cancel).await })
        };
        let answer = tokio::select! {
            joined = &mut asked => Some(joined),
            _ = cancel.cancelled() => None,
        };
        match answer {
            Some(joined) => match joined.unwrap_or_else(|e| Err(Error::msg(e.to_string()))) {
                Ok(()) => Ok(()),
                Err(_) if cancel.is_cancelled() => Err(Error::aborted()),
                Err(err) => Err(refused(call, err)),
            },
            None => {
                // Given up while the hook was deciding: if it lets the call through later, the
                // slot it gave is handed back.
                let (hooks, call, warn) = (self.hooks.clone(), call.clone(), self.warn.clone());
                tokio::spawn(async move {
                    if let Ok(Ok(())) = asked.await {
                        after(hooks, call, Usage::default(), false, warn);
                    }
                });
                Err(Error::aborted())
            }
        }
    }
}

fn refused(call: &ModelCall, err: Error) -> Error {
    match err {
        Error::ModelCallRefused(_) => err,
        other => Error::ModelCallRefused(format!(
            "the {} call to {} was refused by sharedLimits.beforeModelCall: {other}",
            call.stage, call.model_id
        )),
    }
}

/// Tell `after_model_call`, without waiting for it; its error goes to the run's log.
fn after(hooks: Arc<dyn SharedLimits>, call: ModelCall, usage: Usage, ok: bool, warn: Warn) {
    let Ok(runtime) = tokio::runtime::Handle::try_current() else {
        return;
    };
    runtime.spawn(async move {
        if let Err(err) = hooks.after_model_call(&call, &usage, ok).await {
            warn(format!(
                "[sharedLimits] afterModelCall threw ({}): {err}",
                call.stage
            ));
        }
    });
}

#[async_trait]
impl LanguageModel for LimitedModel {
    fn provider(&self) -> &str {
        self.inner.provider()
    }

    fn model_id(&self) -> &str {
        self.inner.model_id()
    }

    fn context_window_tokens(&self) -> Option<u64> {
        self.inner.context_window_tokens()
    }

    fn stream_retry(&self) -> Option<StreamRetry> {
        self.inner.stream_retry()
    }

    async fn do_stream(&self, options: CallOptions) -> Result<PartStream> {
        let call = self.call_of(&options);
        self.before(&call, &options.cancel).await?;
        let mut inner = match self.inner.do_stream(options).await {
            Ok(stream) => stream,
            Err(err) => {
                after(
                    self.hooks.clone(),
                    call,
                    Usage::default(),
                    false,
                    self.warn.clone(),
                );
                return Err(err);
            }
        };
        // Passed through part by part; the call ends when the stream does - finished, failed or
        // dropped - and `after_model_call` hears of it once.
        let mut end = Ending {
            hooks: self.hooks.clone(),
            call: Some(call),
            warn: self.warn.clone(),
            usage: Usage::default(),
            ok: false,
        };
        let stream = async_stream::stream! {
            let mut finished = false;
            while let Some(part) = inner.next().await {
                match part {
                    Err(err) => {
                        end.finish(false);
                        yield Err(err);
                        return;
                    }
                    Ok(part) => {
                        if let StreamPart::Finish { usage, .. } = &part {
                            finished = true;
                            end.usage = *usage;
                        }
                        yield Ok(part);
                    }
                }
            }
            end.finish(finished);
        };
        Ok(stream.boxed())
    }

    async fn do_generate(&self, options: CallOptions) -> Result<ModelResponse> {
        let call = self.call_of(&options);
        self.before(&call, &options.cancel).await?;
        match self.inner.do_generate(options).await {
            Ok(response) => {
                after(
                    self.hooks.clone(),
                    call,
                    response.usage,
                    true,
                    self.warn.clone(),
                );
                Ok(response)
            }
            Err(err) => {
                let usage = match &err {
                    Error::NoObjectGenerated { usage, .. } => **usage,
                    _ => Usage::default(),
                };
                after(self.hooks.clone(), call, usage, false, self.warn.clone());
                Err(err)
            }
        }
    }
}

/// The end of a streamed call, told once: when the stream ends, or - a reader that let go of it
/// early - when it is dropped.
struct Ending {
    hooks: Arc<dyn SharedLimits>,
    call: Option<ModelCall>,
    warn: Warn,
    usage: Usage,
    ok: bool,
}

impl Ending {
    fn finish(&mut self, ok: bool) {
        self.ok = ok;
        if let Some(call) = self.call.take() {
            after(self.hooks.clone(), call, self.usage, ok, self.warn.clone());
        }
    }
}

impl Drop for Ending {
    fn drop(&mut self) {
        if self.call.is_some() {
            self.finish(false);
        }
    }
}
