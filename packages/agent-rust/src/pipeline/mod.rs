//! Pipelines (`pipeline/`): a graph of agents with conditions and loops, described in plain JSON.
//!
//! - [`definition`]: the definition (`version: 1`) read as untrusted data - `validate_pipeline`,
//!   `normalize_pipeline`, the edge conditions, and what a node and its router are told.
//! - [`matcher`]: the `matches` condition's matcher, which cannot backtrack.
//! - [`engine`]: `prepare_pipeline` and the wave scheduler `run_pipeline_graph`. Deterministic:
//!   no clock, no randomness, no timers; a run depends only on the definition, the input and the
//!   runner's answers.
//! - [`agents`]: `create_pipeline` - a node run by this crate's agent -, the route call and
//!   `node_resolver`.

pub mod agents;
pub mod definition;
pub mod engine;
pub mod limits;
pub mod matcher;

pub use agents::{
    CheckNode, ConfigureNode, NodeResolverOptions, PIPELINE_NOTE_MAX_CHARS, Pipeline,
    PipelineBeforeNode, PipelineCheckInput, PipelineControl, PipelineOptions, PipelineRouteResult,
    PipelineRunOptions, PipelineVisitStart, ResolveNode, create_pipeline, create_pipeline_control,
    node_resolver, pick_pipeline_route, with_pipeline_note,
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
pub use limits::PipelineLimits;
pub use matcher::{Matcher, PatternError, compile_matcher};
