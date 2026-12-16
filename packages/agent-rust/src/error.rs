//! The crate's one error type. `name()` is the name the TypeScript cores give the same failure.

use crate::loop_types::Usage;

/// Everything a call into this crate can fail with.
#[derive(Debug, Clone, thiserror::Error)]
pub enum Error {
    /// A provider answered with an HTTP error, or could not be reached.
    #[error("{message}")]
    Api {
        message: String,
        status: Option<u16>,
        body: Option<String>,
        url: String,
    },
    /// The run, or the call, was stopped.
    #[error("{0}")]
    Aborted(String),
    /// A deadline passed.
    #[error("{0}")]
    Timeout(String),
    /// Structured output: the model returned nothing usable.
    #[error("{message}")]
    NoObjectGenerated {
        message: String,
        usage: Box<Usage>,
        finish_reason: Option<String>,
    },
    /// The model called a tool that is not offered.
    #[error("{0}")]
    NoSuchTool(String),
    /// A tool call's arguments are not what its schema asks for.
    #[error("{0}")]
    InvalidToolInput(String),
    /// A person, a rule or the mode refused the call.
    #[error("{0}")]
    ToolDenied(String),
    /// `max_tool_calls` is spent.
    #[error("{0}")]
    ToolBudget(String),
    /// The provider refused the request because it does not fit the model's context window.
    #[error("{0}")]
    ContextWindowExceeded(String),
    /// The request asks for something the model cannot do.
    #[error("'{0}' functionality not supported.")]
    UnsupportedFunctionality(String),
    /// A config value is wrong.
    #[error("{0}")]
    Config(String),
    /// The model cannot take what was attached to the run (`image`: pictures).
    #[error("{message}")]
    AttachmentsNotSupported { image: bool, message: String },
    /// An attachment of a run cannot be sent: too many, too large, a media type that is not
    /// allowed, data that is not base64, a URL that is not a plain http(s) one.
    #[error("{0}")]
    InvalidAttachment(String),
    /// An append to (or a read of) the call journal failed: the run cannot go on with an exact
    /// record.
    #[error("{0}")]
    Journal(String),
    /// `config.run_lease`: the run's lease could not be taken (`lost: false` - nothing ran,
    /// nothing was persisted) or was lost while it went (`lost: true` - the run was stopped and
    /// nothing more was persisted). `reason`: `refused` | `error` | `expired`.
    #[error("{message}")]
    RunLease {
        message: String,
        run_id: String,
        owner: String,
        lost: bool,
        reason: String,
    },
    /// A failure that says what it spent before it failed (the Node core's "an error with
    /// `usage`"): a remote subagent's `dispatch` returns it to be charged that. Its message and
    /// name are the failure's own.
    #[error("{error}")]
    Spent {
        error: Box<Error>,
        usage: Box<Usage>,
    },
    /// `config.shared_limits`: `before_model_call` refused the call. Never retried, never
    /// escalated to a stronger tier.
    #[error("{0}")]
    ModelCallRefused(String),
    /// What a tool returns (as its `Err`) when its result comes later, from outside the run:
    /// made by `defer_result` (the Node core's `deferResult()`). The run parks at the end of the
    /// tool round with the call pending; without `persistence.journal` the call fails with
    /// [`Error::DeferRefused`].
    #[error("the result of this call comes later, from outside the run")]
    Deferred { note: Option<String> },
    /// The run (or a run inside a tool call) parked: it waits for answers from outside. Never
    /// reaches the host: `Agent::run` returns with `RunResult::parked`.
    #[error("the run parked: it waits for answers from outside")]
    RunParked,
    /// A tool returned `defer_result` where its result cannot come later (no journal, or not a
    /// call of the run's model): the call failed instead.
    #[error("{0}")]
    DeferRefused(String),
    /// The failure a deferred call was answered with (`{ error }` in `answers`).
    #[error("{0}")]
    ToolResult(String),
    /// A tool failed, or anything else: the message is the whole story.
    #[error("{0}")]
    Other(String),
    /// A refusal of a media tool (`MediaError`; `budget`: `MediaBudgetError`, the run's media
    /// calls are spent): the message is what the model reads.
    #[error("{message}")]
    Media { budget: bool, message: String },
}

impl Error {
    /// A plain failure with this message (what a tool returns).
    pub fn msg(message: impl Into<String>) -> Self {
        Error::Other(message.into())
    }

    /// `error`, saying it spent `usage` before it failed (a remote subagent's `dispatch`
    /// returns this to have the calling run charged that).
    pub fn with_usage(error: Error, usage: Usage) -> Self {
        Error::Spent {
            error: Box::new(error),
            usage: Box::new(usage),
        }
    }

    /// Refused credentials (`isAuthError`): a provider answered 401 or 403.
    pub fn is_auth_error(&self) -> bool {
        match self {
            Error::Api { status, .. } => matches!(status, Some(401 | 403)),
            Error::Spent { error, .. } => error.is_auth_error(),
            _ => false,
        }
    }

    /// A failure that another attempt of the same work cannot fix: `shared_limits` refused a
    /// call, or the credentials were refused (the swarm's `TURN_REFUSED`: never retried).
    pub fn is_final(&self) -> bool {
        match self {
            Error::ModelCallRefused(_) => true,
            Error::Spent { error, .. } => error.is_final(),
            other => other.is_auth_error(),
        }
    }

    /// What a failure says it spent, when it says anything but zeros (`usageOfError`).
    pub fn usage(&self) -> Option<Usage> {
        match self {
            Error::Spent { usage, .. }
                if usage.input_tokens > 0 || usage.output_tokens > 0 || usage.total_tokens > 0 =>
            {
                Some(**usage)
            }
            _ => None,
        }
    }

    /// A tool returned `defer_result` where its result cannot come later.
    pub(crate) fn defer_refused(tool: &str) -> Self {
        Error::DeferRefused(format!(
            "{tool} returned deferResult(), but its result cannot come later here: that needs config.persistence.journal and a tool call the run's model asked for. The call failed instead."
        ))
    }

    /// The stop of a run.
    pub fn aborted() -> Self {
        Error::Aborted("This operation was aborted".into())
    }

    /// The TypeScript name of this failure.
    pub fn name(&self) -> &'static str {
        match self {
            Error::Api { .. } => "AI_APICallError",
            Error::Aborted(_) => "AbortError",
            Error::Timeout(_) => "TimeoutError",
            Error::NoObjectGenerated { .. } => "AI_NoObjectGeneratedError",
            Error::NoSuchTool(_) => "AI_NoSuchToolError",
            Error::InvalidToolInput(_) => "AI_InvalidToolInputError",
            Error::ToolDenied(_) => "ToolDeniedError",
            Error::ToolBudget(_) => "ToolBudgetError",
            Error::ContextWindowExceeded(_) => "ContextWindowExceededError",
            Error::UnsupportedFunctionality(_) => "AI_UnsupportedFunctionalityError",
            Error::Config(_) => "ConfigError",
            Error::AttachmentsNotSupported { image: true, .. } => "ImagesNotSupportedError",
            Error::AttachmentsNotSupported { .. } => "AttachmentsNotSupportedError",
            Error::InvalidAttachment(_) => "InvalidAttachmentError",
            Error::Journal(_) => "JournalError",
            Error::RunLease { .. } => "RunLeaseError",
            Error::Spent { error, .. } => error.name(),
            Error::ModelCallRefused(_) => "ModelCallRefusedError",
            Error::Deferred { .. } => "DeferredResult",
            Error::RunParked => "RunParkedSignal",
            Error::DeferRefused(_) => "DeferRefusedError",
            Error::ToolResult(_) => "ToolResultError",
            Error::Other(_) => "Error",
            Error::Media { budget: true, .. } => "MediaBudgetError",
            Error::Media { .. } => "MediaError",
        }
    }

    /// Whether the same request may succeed when sent again: 408, 409, 429, 5xx and a network
    /// failure (an API error with no status).
    pub fn is_retryable(&self) -> bool {
        match self {
            Error::Api { status, .. } => match status {
                Some(s) => matches!(s, 408 | 409 | 429) || *s >= 500,
                None => true,
            },
            Error::Spent { error, .. } => error.is_retryable(),
            _ => false,
        }
    }

    pub fn is_abort(&self) -> bool {
        match self {
            Error::Spent { error, .. } => error.is_abort(),
            other => matches!(other, Error::Aborted(_)),
        }
    }
}

pub type Result<T> = std::result::Result<T, Error>;
