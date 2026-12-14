//! What the stages of one run share, and how a stage's model call is put together.

use crate::config::{
    AgentConfig, OutputCap, ResolvedConfig, ToolSelectionStrategy, output_cap_notice,
    stage_output_cap,
};
use crate::error::Error;
use crate::events::AgentEvent;
use crate::llm::generate::GenerateOptions;
use crate::llm::model::{LanguageModel, model_label};
use crate::loop_types::Usage;
use crate::prompts::{HistoryMessage, with_system};
use crate::thinking::{Stage, resolve_thinking, thinking_for};
use crate::tools::tool::ToolSet;
use crate::tools::wrap::{Emit, RunShared};
use regex::Regex;
use serde_json::{Map, Value};
use std::collections::HashSet;
use std::sync::{Arc, LazyLock, Mutex};
use tokio_util::sync::CancellationToken;

#[derive(Clone)]
pub(crate) struct RunCtx {
    pub config: Arc<AgentConfig>,
    pub r: Arc<ResolvedConfig>,
    pub planner_model: Arc<dyn LanguageModel>,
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
    /// Takes the messages queued since the last round of a step's tool loop (delivered `round`).
    pub take_round_updates: Option<Arc<dyn Fn() -> Vec<String> + Send + Sync>>,
}

impl RunCtx {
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
    }

    pub fn window(&self) -> u64 {
        self.r.compaction.context_window_tokens
    }

    pub fn cap(&self, stage: Stage) -> OutputCap {
        stage_output_cap(
            &self.config,
            stage,
            self.window(),
            &self.reasoning.lock().unwrap(),
        )
    }

    /// What to say when a call of `stage` was cut off at its cap.
    pub fn cap_notice(&self, stage: Stage, finish_reason: Option<&str>) -> Option<String> {
        output_cap_notice(self.cap(stage), stage, self.window(), finish_reason)
    }

    /// A call a DEFAULT cap cut off while the model reasoned: the stage is not capped from now
    /// on. `true` when that is what happened.
    pub fn cut_while_reasoning(
        &self,
        stage: Stage,
        finish_reason: Option<&str>,
        usage: &Usage,
    ) -> bool {
        let cap = self.cap(stage);
        if finish_reason != Some("length") || !cap.derived || usage.reasoning_tokens == 0 {
            return false;
        }
        self.reasoning.lock().unwrap().insert(stage);
        true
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
    StageCall {
        system: with_system(&base, ctx.config.system_prompt.as_deref()),
        cache_system: ctx.config.prompt_caching.unwrap_or(true),
        reasoning: thinking.reasoning,
        provider_options: thinking.provider_options,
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
        Error::NoObjectGenerated { usage, .. } => *usage,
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
            usage: *usage,
            finish_reason: finish_reason.clone(),
        };
    }
    err
}

/// `run`, and once more without the default cap when it cut the call off while the model
/// reasoned (the tokens of the first try go to `wasted`).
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
    Fut: Future<Output = Result<T, Error>>,
{
    let (why, spent) = match run().await {
        Ok(first) => {
            let (finish, usage) = meta(&first);
            let notice = ctx.cap_notice(stage, finish);
            if !ctx.cut_while_reasoning(stage, finish, &usage) {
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
            if !ctx.cut_while_reasoning(stage, finish_reason.as_deref(), usage) {
                return Err(err);
            }
            (message.clone(), *usage)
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
    run().await
}
