//! What the stages of one run share, and how a stage's model call is put together.

use super::journal::AfterReplay;
use crate::attachments::{AttachmentKind, is_attachment_refusal, unsupported_attachment};
use crate::config::{
    AgentConfig, OutputCap, ResolvedConfig, ToolSelectionStrategy, log_passes, output_cap_notice,
    stage_output_cap,
};
use crate::error::Error;
use crate::events::AgentEvent;
use crate::llm::generate::{GenerateOptions, GenerateResult};
use crate::llm::model::{ContentPart, ModelMessage};
use crate::llm::model::{LanguageModel, model_label};
use crate::loop_types::Usage;
use crate::prompts::{HistoryMessage, with_system};
use crate::thinking::{Stage, resolve_thinking, thinking_for};
use crate::tiers::{ModelTier, ResolvedEscalation};
use crate::tools::tool::ToolSet;
use crate::tools::wrap::{Emit, RunShared};
use crate::util::clip;
use regex::Regex;
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::collections::HashSet;
use std::sync::{Arc, LazyLock, Mutex};
use tokio_util::sync::CancellationToken;

/// One executor tier's model.
#[derive(Clone)]
pub(crate) struct TierModel {
    pub model: Arc<dyn LanguageModel>,
    pub prompted: bool,
    /// The model's id, as events name it.
    pub id: String,
    /// The window its output cap is judged against (`tier_window`).
    pub window_tokens: u64,
}

/// The executor's tiers, when `executor_tiers` is on.
pub(crate) struct ExecutorTiers {
    pub by_tier: BTreeMap<ModelTier, TierModel>,
    /// The tiers that have a model, weakest first.
    pub configured: Vec<ModelTier>,
    pub escalation: ResolvedEscalation,
}

impl ExecutorTiers {
    /// The same models as a config, for a helper or a graph node built from this agent: it runs
    /// on the run's models, its tiers included (`subagent-dynamic.ts`, `orchestrator.ts`).
    pub fn as_config(&self) -> crate::config::ExecutorTiersConfig {
        let model = |tier: ModelTier| {
            self.by_tier.get(&tier).map(|m| {
                crate::providers::registry::StageModel::Full(
                    crate::providers::registry::ModelRef::Model(m.model.clone()),
                )
            })
        };
        crate::config::ExecutorTiersConfig {
            light: model(ModelTier::Light),
            standard: model(ModelTier::Standard),
            strong: model(ModelTier::Strong),
        }
    }
}

#[derive(Clone)]
pub(crate) struct RunCtx {
    pub config: Arc<AgentConfig>,
    pub r: Arc<ResolvedConfig>,
    pub planner_model: Arc<dyn LanguageModel>,
    /// The planner's model as the replanner calls it (its own stage for `shared_limits`).
    pub replanner_model: Arc<dyn LanguageModel>,
    pub executor_model: Arc<dyn LanguageModel>,
    pub synthesizer_model: Arc<dyn LanguageModel>,
    pub planner_prompted: bool,
    pub executor_prompted: bool,
    /// The run's tools, wrapped.
    pub tools: ToolSet,
    /// The catalogue as the planner reads it.
    pub tool_catalog: String,
    pub strategy: ToolSelectionStrategy,
    pub builtins: Vec<String>,
    pub notebook: Vec<String>,
    pub subagents: bool,
    pub ask_user: bool,
    /// `run_js` is mounted and is the sandbox's own tool (`config.sandbox`): the stages carry
    /// its sentences.
    pub sandbox: bool,
    /// That `run_js` is bound to the agent's workspace (the executor's sentence says so).
    pub sandbox_files: bool,
    pub learning_nudge: bool,
    pub book: Option<Arc<crate::skills::SkillBook>>,
    pub active_skills: Arc<dyn Fn() -> Option<String> + Send + Sync>,
    pub emit: Emit,
    pub emit_tagged: crate::events::TaggedEmit,
    pub cancel: CancellationToken,
    pub shared: Arc<RunShared>,
    pub history: Vec<HistoryMessage>,
    /// The stages whose model was seen to reason: they get no default output cap.
    pub reasoning: Arc<Mutex<HashSet<Stage>>>,
    /// What the user said while the run was going (`RunControl::send`), oldest first.
    pub user_updates: Arc<dyn Fn() -> Vec<String> + Send + Sync>,
    /// A node of a graph: its `user_updates` went to the other nodes at work and the editor too.
    pub updates_shared: bool,
    /// Takes the messages queued since the last round of a step's tool loop (delivered `round`).
    pub take_round_updates: Option<Arc<dyn Fn() -> Vec<String> + Send + Sync>>,
    /// This run's attachments, checked and ready for a model's message.
    pub attachments: Arc<Vec<ContentPart>>,
    /// Their kinds, for the error that names what a model refused.
    pub attachment_kinds: Arc<Vec<AttachmentKind>>,
    /// Said to the model when this message carries no file but an earlier one did.
    pub attachments_note: Option<String>,
    pub tiers: Option<Arc<ExecutorTiers>>,
    /// On an attempt on a tier: the window the executor's output cap is judged against.
    pub executor_window: Option<u64>,
    /// The run's page context, cleaned; a message's own context replaces it when delivered.
    pub page_context: Arc<Mutex<Option<crate::page_context::CleanPageContext>>>,
}

impl RunCtx {
    /// The run's page context for a stage's user prompt, or `None` when there is none.
    pub fn page_context_text(&self) -> Option<String> {
        let guard = self.page_context.lock().unwrap_or_else(|e| e.into_inner());
        let text = crate::page_context::render_page_context(guard.as_ref());
        (!text.is_empty()).then_some(text)
    }

    /// The SKILLS index, read live: a lesson written mid-run is listed at once.
    pub fn skills(&self) -> Option<String> {
        self.book.as_ref().and_then(|b| b.index())
    }

    pub fn updates(&self) -> Vec<String> {
        (self.user_updates)()
    }

    pub fn aborted(&self) -> bool {
        self.cancel.is_cancelled()
    }

    pub fn emit(&self, event: AgentEvent) {
        (self.emit)(event)
    }

    pub fn state(&self) -> Option<String> {
        self.config
            .describe_state
            .as_ref()
            .and_then(|f| f())
            .filter(|s| !s.is_empty())
    }

    pub fn warn(&self, message: &str) {
        if let Some(w) = &self.config.on_warning {
            w(message)
        }
        if let Some(sink) = &self.config.logger
            && log_passes(self.config.log_level.as_deref(), "warn")
        {
            sink("warn", message)
        }
    }

    /// A warning the Node core's stages emit as a `log` event (and this crate's browser-core
    /// behaviour does not have): `on_warning`, the logger and the run's `log` event. The
    /// warnings the browser core says to its logger only stay `warn` (agent-protocol's core
    /// scenarios pin that).
    pub fn warn_event(&self, message: &str) {
        if let Some(w) = &self.config.on_warning {
            w(message)
        }
        self.log("warn", message);
    }

    /// A log line (`config.logger`, when `config.log_level` lets it through) and the `log`
    /// event of the run.
    pub fn log(&self, level: &str, message: &str) {
        if let Some(sink) = &self.config.logger
            && log_passes(self.config.log_level.as_deref(), level)
        {
            sink(level, message)
        }
        self.emit(AgentEvent::Log {
            level: level.into(),
            message: message.into(),
        })
    }

    /// A copy for one attempt at a step on a tier's model.
    pub fn for_tier(&self, tier: ModelTier) -> Option<RunCtx> {
        let t = self.tiers.as_ref()?.by_tier.get(&tier)?;
        let mut ctx = self.clone();
        ctx.executor_model = t.model.clone();
        ctx.executor_prompted = t.prompted;
        ctx.executor_window = Some(t.window_tokens);
        Some(ctx)
    }

    /// The first message of a call that sees the run's attachments.
    pub fn seen(&self, prompt: &str) -> Option<Vec<ModelMessage>> {
        if self.attachments.is_empty() {
            return None;
        }
        let mut message = ModelMessage::user(prompt);
        message.content.extend(self.attachments.iter().cloned());
        Some(vec![message])
    }

    /// When the run carries attachments and a model call failed in a way that reads like a
    /// refusal of them: the clear error instead.
    pub fn image_refusal(&self, err: Error, model: &dyn LanguageModel) -> Error {
        if self.attachments.is_empty()
            || matches!(err, Error::AttachmentsNotSupported { .. })
            || !is_attachment_refusal(&err)
        {
            return err;
        }
        let first = self.attachment_kinds.first().copied();
        let kind = match first {
            Some(k) if self.attachment_kinds.iter().all(|x| *x == k) => k,
            _ => AttachmentKind::File,
        };
        let detail = format!("the provider said: {}", clip(&err.to_string(), 160));
        unsupported_attachment(&model_label(model), kind, Some(&detail))
    }

    /// Whether `stage` streams its thoughts.
    pub fn emits_thoughts(&self, stage: Stage) -> bool {
        crate::thinking::stage_emits_thoughts(
            stage,
            self.config.thinking.as_ref(),
            &self.config.stage_thinking,
        )
    }

    pub fn window(&self) -> u64 {
        self.r.compaction.context_window_tokens
    }

    /// The window a stage's cap is judged against: the run's, or the tier's for the executor.
    pub fn cap_window(&self, stage: Stage) -> u64 {
        match (stage, self.executor_window) {
            (Stage::Executor, Some(w)) => w,
            _ => self.window(),
        }
    }

    pub fn cap(&self, stage: Stage) -> OutputCap {
        stage_output_cap(
            &self.config,
            stage,
            self.cap_window(stage),
            &self.reasoning.lock().unwrap(),
        )
    }

    /// What to say when a call of `stage` was cut off at its cap.
    pub fn cap_notice(&self, stage: Stage, finish_reason: Option<&str>) -> Option<String> {
        output_cap_notice(
            self.cap(stage),
            stage,
            self.cap_window(stage),
            finish_reason,
        )
    }

    /// Whether a call cut off with nothing to show is made again. `cut_by_default`
    /// ([`RunCtx::cut_while_reasoning`]) decides a live call. For one replayed from the run's
    /// journal the record does: the stage may have been marked since, and a resume makes the
    /// calls that were made.
    pub(crate) fn makes_again(
        &self,
        stage: Stage,
        finish_reason: Option<&str>,
        cut_by_default: bool,
    ) -> bool {
        match self.shared.journal.as_ref().and_then(|j| j.after_replay()) {
            None => cut_by_default,
            Some(AfterReplay::Again) => true,
            Some(AfterReplay::Other) => false,
            // The attempt ended at that reply: asked again when a call made now would have no
            // default cap.
            Some(AfterReplay::Nothing) => {
                let cap = self.cap(stage);
                cut_by_default
                    || (finish_reason == Some("length") && (cap.thinking || cap.tokens.is_none()))
            }
        }
    }

    /// What a call of `stage` showed. One seen to reason marks the stage, which has no default
    /// cap from now on: reasoning tokens were reported, or `reasoned` - the answer carried
    /// reasoning text or came back empty (a server that returns the reasoning as text often
    /// counts no tokens for it, and the cap is spent on it all the same). `true` when a DEFAULT
    /// cap cut that very call off.
    pub fn cut_while_reasoning(
        &self,
        stage: Stage,
        finish_reason: Option<&str>,
        usage: &Usage,
        reasoned: bool,
    ) -> bool {
        if usage.reasoning_tokens == 0 && !reasoned {
            return false;
        }
        let cap = self.cap(stage);
        self.reasoning.lock().unwrap().insert(stage);
        finish_reason == Some("length") && cap.derived && cap.tokens.is_some()
    }
}

/// The options of one model call of a stage.
pub(crate) struct StageCall {
    pub system: String,
    pub cache_system: bool,
    pub reasoning: Option<String>,
    pub provider_options: Map<String, Value>,
    pub max_output_tokens: Option<u32>,
}

impl StageCall {
    /// A call whose model sees the run's attachments (planner, synthesizer).
    pub fn generate_seen(&self, ctx: &RunCtx, prompt: String) -> GenerateOptions {
        let messages = ctx.seen(&prompt);
        let mut options = self.generate(ctx, prompt);
        options.messages = messages;
        options
    }

    pub fn generate(&self, ctx: &RunCtx, prompt: String) -> GenerateOptions {
        GenerateOptions {
            system: Some(self.system.clone()),
            cache_system: self.cache_system,
            prompt: Some(prompt),
            messages: None,
            max_output_tokens: self.max_output_tokens,
            temperature: ctx.config.temperature,
            reasoning: self.reasoning.clone(),
            provider_options: self.provider_options.clone(),
            cancel: ctx.cancel.clone(),
            timeout_ms: Some(ctx.r.chat_timeout_ms),
        }
    }
}

pub(crate) fn stage_call(ctx: &RunCtx, stage: Stage, base_system: &str) -> StageCall {
    let mut base = base_system.to_string();
    if matches!(stage, Stage::Planner | Stage::Executor)
        && let Some(extra) = ctx
            .config
            .mcp_instructions
            .as_deref()
            .filter(|s| !s.is_empty())
    {
        base.push_str("\n\n");
        base.push_str(extra);
    }
    let thinking = resolve_thinking(thinking_for(
        stage,
        ctx.config.thinking.as_ref(),
        &ctx.config.stage_thinking,
    ));
    let caching = ctx.config.prompt_caching.unwrap_or(true);
    let mut provider_options = thinking.provider_options;
    if caching {
        // OpenAI: a prompt cache key per stage, so the requests of one stage share a shard.
        // Anthropic: the breakpoint's lifetime, when one was asked for.
        let cache = ctx.config.prompt_cache.as_ref();
        let key = cache
            .and_then(|c| c.key.clone())
            .filter(|k| !k.is_empty())
            .unwrap_or_else(|| format!("{}:{}", ctx.r.client_name, stage.as_str()));
        let mut put = |provider: &str, name: &str, value: Value| {
            let entry = provider_options
                .entry(provider.to_string())
                .or_insert_with(|| Value::Object(Map::new()));
            if let Some(o) = entry.as_object_mut() {
                o.entry(name.to_string()).or_insert(value);
            }
        };
        put("openai", "promptCacheKey", Value::String(key));
        if let Some(ttl) = cache
            .and_then(|c| c.ttl.as_deref())
            .filter(|t| matches!(*t, "5m" | "1h"))
        {
            put(
                "anthropic",
                "cacheControl",
                serde_json::json!({"type": "ephemeral", "ttl": ttl}),
            );
        }
    }
    StageCall {
        system: with_system(&base, ctx.config.system_prompt.as_deref()),
        cache_system: caching,
        reasoning: thinking.reasoning,
        provider_options,
        max_output_tokens: ctx.cap(stage).tokens.filter(|t| *t > 0),
    }
}

static OVERFLOW: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)prompt tokens exceed context window|context window size|context_length_exceeded|maximum context length|prompt is too long|input token count.*exceeds|exceeds the maximum number of tokens|exceeds the available context size|context length exceeded|too many tokens in (the )?(prompt|input)").unwrap()
});
static SIZES: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)number of prompt tokens:\s*(\d+);\s*context window size:\s*(\d+)").unwrap()
});

/// A provider's "the prompt does not fit" failure, said in the agent's words.
pub(crate) fn context_overflow_of(err: Error, model: &dyn LanguageModel) -> Error {
    if err.is_abort() {
        return err;
    }
    let text = match &err {
        Error::Api { message, body, .. } => format!("{message} {}", body.as_deref().unwrap_or("")),
        other => other.to_string(),
    };
    if !OVERFLOW.is_match(&text) {
        return err;
    }
    let sizes = SIZES
        .captures(&text)
        .map(|c| format!(" ({} tokens; the window is {})", &c[1], &c[2]))
        .unwrap_or_default();
    Error::ContextWindowExceeded(format!(
        "The conversation no longer fits the context window of \"{}\"{sizes}. Start a new chat or compact this one, connect fewer tools, or switch to a model with a larger window.",
        model_label(model)
    ))
}

/// The tokens a failed call spent, when the failure knows.
pub(crate) fn usage_of_error(err: &Error) -> Usage {
    match err {
        Error::NoObjectGenerated { usage, .. } => **usage,
        _ => Usage::default(),
    }
}

/// A structured-output failure with the cap that cut it off named in its message.
pub(crate) fn with_cap_hint(ctx: &RunCtx, stage: Stage, err: Error) -> Error {
    if let Error::NoObjectGenerated {
        message,
        usage,
        finish_reason,
    } = &err
        && let Some(notice) = ctx.cap_notice(stage, finish_reason.as_deref())
        && !message.contains(&notice)
    {
        return Error::NoObjectGenerated {
            message: format!("{message} - {notice}"),
            usage: usage.clone(),
            finish_reason: finish_reason.clone(),
        };
    }
    err
}

/// A text call's result, and whether it shows the model reasoned: reasoning text came back, or
/// nothing was written ([`generate_structured_seen`](crate::llm::generate) for a JSON call).
pub(crate) fn text_seen(
    result: Result<GenerateResult, Error>,
) -> (Result<GenerateResult, Error>, bool) {
    let reasoned = result
        .as_ref()
        .is_ok_and(|r| !r.reasoning.is_empty() || r.text.trim().is_empty());
    (result, reasoned)
}

/// `run`, and once more without the default cap when it cut the call off while the model
/// reasoned (the tokens of the first try go to `wasted`). `run` answers its result and whether
/// the reply shows the model reasoned ([`RunCtx::cut_while_reasoning`]).
pub(crate) async fn with_reasoning_room<T, F, Fut>(
    ctx: &RunCtx,
    stage: Stage,
    phase: &str,
    run: F,
    meta: impl Fn(&T) -> (Option<&'static str>, Usage),
    wasted: &mut Usage,
) -> Result<T, Error>
where
    F: Fn() -> Fut,
    Fut: Future<Output = (Result<T, Error>, bool)>,
{
    let (result, reasoned) = run().await;
    let (why, spent) = match result {
        Ok(first) => {
            let (finish, usage) = meta(&first);
            // Read before the stage is marked: afterwards there is no default cap to name.
            let notice = ctx.cap_notice(stage, finish);
            let cut = ctx.cut_while_reasoning(stage, finish, &usage, reasoned);
            if !ctx.makes_again(stage, finish, cut) {
                return Ok(first);
            }
            let why = notice
                .unwrap_or_else(|| format!("[{}] the model's output was cut off", stage.as_str()));
            (why, usage)
        }
        Err(err) => {
            if ctx.aborted() {
                return Err(err);
            }
            let err = with_cap_hint(ctx, stage, err);
            let Error::NoObjectGenerated {
                message,
                usage,
                finish_reason,
            } = &err
            else {
                return Err(err);
            };
            let cut = ctx.cut_while_reasoning(stage, finish_reason.as_deref(), usage, reasoned);
            if !ctx.makes_again(stage, finish_reason.as_deref(), cut) {
                return Err(err);
            }
            (message.clone(), **usage)
        }
    };
    wasted.add(&spent);
    let message = format!(
        "{why} - the model spent {} of them reasoning: repeating the call without the default cap (this stage is not capped for this agent from now on)",
        spent.reasoning_tokens
    );
    ctx.warn(&message);
    ctx.emit(AgentEvent::Retry {
        phase: phase.to_string(),
        retry: 1,
        error: message,
    });
    run().await.0
}
