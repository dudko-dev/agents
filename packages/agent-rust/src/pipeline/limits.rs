//! The engine's bounds (`PIPELINE_LIMITS`): the same numbers as the other cores.

/// The defaults and the ceilings of a pipeline.
pub struct PipelineLimits;

impl PipelineLimits {
    /// Visits of one node in a run, unless `limits.maxNodeVisits` says otherwise.
    pub const MAX_NODE_VISITS: u32 = 3;
    /// Node visits of a run in total, unless `limits.maxRuns` says otherwise.
    pub const MAX_RUNS: u32 = 25;
    pub const MAX_NODE_VISITS_CEILING: u32 = 100;
    pub const MAX_RUNS_CEILING: u32 = 1000;
    pub const MAX_NODES: usize = 200;
    pub const MAX_EDGES: usize = 1000;
    pub const MAX_ROUTES: usize = 20;
    pub const MAX_PATTERN_LENGTH: usize = 500;
    pub const MAX_PATTERN_PROGRAM: usize = 1000;
    /// A condition reads this many characters of a node's answer at most.
    pub const CONDITION_INPUT_CHARS: usize = 50000;
    pub const MAX_ROUTE_REASON_CHARS: usize = 500;
}
