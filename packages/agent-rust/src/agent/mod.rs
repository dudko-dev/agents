//! The agent: plan -> execute -> replan -> synthesize (`runner.ts` and the four stages).

pub(crate) mod context;
mod control;
pub(crate) mod journal;
mod lifecycle;
mod persistence;
mod runner;
pub(crate) mod stages;

pub(crate) use control::NodeSteer;
pub use control::{QueuedMessage, RunControl, SubagentInfo, create_run_control};
pub use journal::{
    JOURNAL_ANSWER_CHARS, JOURNAL_ANSWER_DEPTH, JOURNAL_ERROR_CHARS, JOURNAL_NOTE_CHARS,
    JournalAnswerEntry, JournalApproval, JournalEntry, JournalError, JournalModelEntry,
    JournalPart, JournalPendingEntry, JournalResponse, JournalTold, JournalToolEntry,
    MemoryRunJournal, ParkedItem, ParkedRun, RunJournal, compare_journal_positions, defer_result,
    journal_hash, park_answer_problem, request_hash, stable_json, tool_call_hash,
};
pub use lifecycle::{CloseOptions, DEFAULT_CLOSE_TIMEOUT_MS};
pub use persistence::{
    ConversationTurn, MemoryRunStore, RunPersistence, RunSnapshot, RunStatus, UserUpdate,
    assert_safe_run_id, record_resume, resolve_resume, resolve_run_id, resume_attempt_of,
};
pub use runner::{Agent, RunOptions, RunResult, create_agent, direct_plan};
pub use stages::{should_replan, split_blocker};
