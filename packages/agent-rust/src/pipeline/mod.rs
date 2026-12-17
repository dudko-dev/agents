//! Pipelines (`pipeline/`): a graph of agents with conditions and loops, described in plain JSON.
//!
//! - [`definition`]: the definition (`version: 1`) read as untrusted data - `validate_pipeline`,
//!   `normalize_pipeline`, the edge conditions, and what a node and its router are told.
//! - [`matcher`]: the `matches` condition's matcher, which cannot backtrack.
//! - [`engine`]: `prepare_pipeline` and the wave scheduler `run_pipeline_graph`. Deterministic:
//!   no clock, no randomness, no timers; a run depends only on the definition, the input and the
//!   runner's answers.
//! - [`agents`]: `create_pipeline` - a node run by this crate's agent -, the route call and
//!   `node_resolver`; a run's `PipelineControl` (messages to the nodes at work, the answers to
//!   its human steps).
//! - [`format`](mod@format): the pipeline DOCUMENT format (`format: "agent-pipeline"`, `schemaVersion: 1`).
//! - [`human`]: the human step (`settings.human`): its spec, the answer's check, its outcome.

pub mod agents;
pub mod definition;
pub mod engine;
pub mod format;
pub mod human;
pub mod limits;
pub mod matcher;

pub use agents::{
    CheckNode, ConfigureNode, HumanAnswerError, HumanStepRecord, HumanStepView,
    NodeResolverOptions, PIPELINE_NOTE_MAX_CHARS, Pipeline, PipelineBeforeNode, PipelineCheckInput,
    PipelineControl, PipelineOptions, PipelineRouteResult, PipelineRunOptions, PipelineVisitStart,
    ResolveNode, create_pipeline, create_pipeline_control, node_resolver, pick_pipeline_route,
    with_pipeline_note,
};
pub use definition::{
    ClosedRoute, NodeSource, PipelineIssue, PipelineNodeInput, PipelineValidation,
    match_pipeline_route, normalize_pipeline, pipeline_route_reason, render_pipeline_node_input,
    render_pipeline_route_prompt, render_pipeline_visit_limits, test_pipeline_condition,
    validate_pipeline,
};
pub use engine::{
    FailedVisit, OnAbort, PendingNode, PipelineError, PipelineNodeContext, PipelineNodeOutput,
    PipelineNodeRunner, PipelinePlan, PipelineResult, PipelineReviser, PipelineRevision,
    PipelineRevisionView, PipelineRunSettings, PipelineStart, prepare_pipeline, run_pipeline_graph,
};
pub use format::{
    PipelineDocument, PipelineFormatIssue, PipelineFormatIssueCode, canonical_pipeline_document,
    definition_to_document, document_to_definition, validate_pipeline_document,
};
pub use human::{
    HUMAN_LIMITS, HumanAnswer, HumanField, HumanOutcome, HumanSpec, check_human_answer,
    human_outcome_of, human_spec_of, is_human_node,
};
pub use limits::PipelineLimits;
pub use matcher::{Matcher, PatternError, compile_matcher};
