//! The phase prompts (`prompts.ts`), word for word (the texts are in `texts.rs`, generated from
//! the Dart port): the same role phrases ("You are the PLANNER / EXECUTOR / REPLANNER /
//! SYNTHESIZER"), a run-stable SYSTEM part and a per-call USER part, so a provider's prefix cache
//! reuses the system part and a scripted model routes every core's calls the same way.

use crate::texts::*;
use crate::util::{clip, len16};
use regex::Regex;
use std::sync::{Arc, LazyLock};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PromptParts {
    pub system: String,
    pub prompt: String,
}

/// One message of the conversation a prompt shows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HistoryMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, Default)]
pub struct PlannerPromptContext {
    pub goal: String,
    pub state: Option<String>,
    pub tool_catalog: String,
    pub prompted: bool,
    pub history: Vec<HistoryMessage>,
    pub skills: Option<String>,
    pub search_mode: bool,
    pub subagents: Option<String>,
    pub ask_user: Option<String>,
    /// While `run_js` is the sandbox's own tool: when to plan a step that runs code.
    pub sandbox: Option<String>,
    /// A note about this message's attachments (none now, some earlier).
    pub attachments: Option<String>,
    /// The run's page context, rendered (`render_page_context`): data for the user prompt.
    pub page_context: Option<String>,
    /// Executor tiers are on: every step is marked with a complexity.
    pub tiers: bool,
}

#[derive(Debug, Clone, Default)]
pub struct ExecutorPromptContext {
    pub goal: String,
    pub state: Option<String>,
    pub step: String,
    pub direct: bool,
    pub history: Vec<HistoryMessage>,
    pub index: usize,
    pub total: usize,
    pub tool_catalog: String,
    pub done: Vec<String>,
    pub prompted: bool,
    pub skills: Option<String>,
    pub active_skills: Option<String>,
    pub search_mode: bool,
    pub updates: Vec<String>,
    /// `updates` went to every node at work and to the graph editor too: this is one of the nodes.
    pub updates_shared: bool,
    /// The executor keeps a notebook of lessons (`save_skill`).
    pub learning: bool,
    /// With `learning`: `web_fetch` is mounted (the note says it can read documentation).
    pub learning_fetch: bool,
    pub subagents: Option<String>,
    pub ask_user: Option<String>,
    /// While `run_js` is the sandbox's own tool: what it is, and never to report code as run
    /// without it.
    pub sandbox: Option<String>,
    pub attachments: Option<String>,
    /// The run's page context, rendered (`render_page_context`): data for the user prompt.
    pub page_context: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct ReplannerPromptContext {
    pub goal: String,
    pub state: Option<String>,
    pub done: Vec<String>,
    pub remaining: Vec<String>,
    pub prompted: bool,
    pub active_skills: Option<String>,
    pub updates: Vec<String>,
    /// `updates` went to every node at work and to the graph editor too: this is one of the nodes.
    pub updates_shared: bool,
    pub new_updates: usize,
    pub answered: bool,
    pub tiers: bool,
    /// The run's page context, rendered (`render_page_context`): data for the user prompt.
    pub page_context: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct SynthesizerPromptContext {
    pub goal: String,
    pub state: Option<String>,
    pub done: Vec<String>,
    pub findings: Vec<String>,
    pub active_skills: Option<String>,
    pub updates: Vec<String>,
    /// `updates` went to every node at work and to the graph editor too: this is one of the nodes.
    pub updates_shared: bool,
    pub direct: bool,
    pub history: Vec<HistoryMessage>,
    pub effects: Option<String>,
    /// While `run_js` is the sandbox's own tool: the output of code is reported only when
    /// `run_js` returned it.
    pub sandbox: Option<String>,
    pub attachments: Option<String>,
    /// The run's page context, rendered (`render_page_context`): data for the user prompt.
    pub page_context: Option<String>,
}

type Builder<C> = Arc<dyn Fn(&C) -> PromptParts + Send + Sync>;

/// The four phase prompt builders. Give any of them to replace the default.
#[derive(Clone, Default)]
pub struct Prompts {
    pub planner: Option<Builder<PlannerPromptContext>>,
    pub executor: Option<Builder<ExecutorPromptContext>>,
    pub replanner: Option<Builder<ReplannerPromptContext>>,
    pub synthesizer: Option<Builder<SynthesizerPromptContext>>,
}

impl Prompts {
    pub fn planner(&self, ctx: &PlannerPromptContext) -> PromptParts {
        self.planner
            .as_ref()
            .map_or_else(|| default_planner(ctx), |f| f(ctx))
    }
    pub fn executor(&self, ctx: &ExecutorPromptContext) -> PromptParts {
        self.executor
            .as_ref()
            .map_or_else(|| default_executor(ctx), |f| f(ctx))
    }
    pub fn replanner(&self, ctx: &ReplannerPromptContext) -> PromptParts {
        self.replanner
            .as_ref()
            .map_or_else(|| default_replanner(ctx), |f| f(ctx))
    }
    pub fn synthesizer(&self, ctx: &SynthesizerPromptContext) -> PromptParts {
        self.synthesizer
            .as_ref()
            .map_or_else(|| default_synthesizer(ctx), |f| f(ctx))
    }
}

fn numbered(items: &[String], empty: &str) -> String {
    if items.is_empty() {
        return empty.to_string();
    }
    items
        .iter()
        .enumerate()
        .map(|(i, s)| format!("{}. {s}", i + 1))
        .collect::<Vec<_>>()
        .join("\n")
}

fn state_block(state: &Option<String>) -> String {
    match state.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(s) => format!("\n\nSTATE:\n{s}"),
        None => String::new(),
    }
}

static ANY_RECORD: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?:^|\n)\[done: [^\]\n]*\]").unwrap());

/// Whether a stored message carries the runner's "[done: ...]" record.
pub fn has_action_record(content: &str) -> bool {
    ANY_RECORD.is_match(content)
}

fn history_block(history: &[HistoryMessage], per_message: usize) -> String {
    if history.is_empty() {
        return String::new();
    }
    let shown = &history[history.len().saturating_sub(8)..];
    let lines: Vec<String> = shown
        .iter()
        .map(|m| format!("{}: {}", m.role, clip(&m.content, per_message)))
        .collect();
    let note = if shown.iter().any(|m| has_action_record(&m.content)) {
        format!("\n{PROMPTS__ACTION_RECORD_NOTE}")
    } else {
        String::new()
    };
    format!("\n\nCONVERSATION SO FAR:{note}\n{}", lines.join("\n"))
}

fn section(title: &str, body: &Option<String>) -> String {
    match body.as_deref().map(str::trim).filter(|b| !b.is_empty()) {
        Some(b) => format!("\n\n{title}:\n{b}"),
        None => String::new(),
    }
}

fn quoted(text: &str) -> String {
    text.trim().replace('\n', "\n  ")
}

/// `shared`: the messages went to every node at work and to the graph editor too, and this is one of
/// the nodes (`SHARED_UPDATES_RULE`).
fn updates_block(updates: &[String], fresh: usize, advice: &str, shared: bool) -> String {
    if updates.is_empty() {
        return String::new();
    }
    let first_new = if fresh > 0 {
        updates.len().saturating_sub(fresh)
    } else {
        updates.len()
    };
    let lines: Vec<String> = updates
        .iter()
        .enumerate()
        .map(|(i, u)| {
            let mark = if i >= first_new {
                "   [NEW — not yet reflected in the plan]"
            } else {
                ""
            };
            format!("{}. {}{mark}", i + 1, quoted(u))
        })
        .collect();
    if shared {
        return format!(
            "THE USER WROTE TO THE PLANNER while the agent was working (oldest first):\n{}\n{PROMPTS__SHARED_UPDATES_RULE}",
            lines.join("\n")
        );
    }
    let head = format!(
        "MESSAGES FROM THE USER, sent while the agent was working (oldest first; they speak for the user and win over the original goal where they conflict):\n{}",
        lines.join("\n")
    );
    if advice.is_empty() {
        head
    } else {
        format!("{head}\n{advice}")
    }
}

/// The message a model gets in the MIDDLE of a step, after a round of tool calls.
/// `shared`: the model is a node of a graph, one of several that read it
/// (`orchestrator.steer_nodes`).
pub fn render_user_messages(texts: &[String], shared: bool) -> String {
    let lines: Vec<String> = texts.iter().map(|t| format!("- {}", quoted(t))).collect();
    if shared {
        return format!(
            "THE USER WROTE TO THE PLANNER while you were working:\n{}\n{PROMPTS__SHARED_UPDATES_RULE} Now carry on with your own task - or finish it if the message makes the rest of it pointless.",
            lines.join("\n")
        );
    }
    format!(
        "NEW MESSAGE FROM THE USER, sent while you were working:\n{}\nIt speaks for the user and wins over the goal and the plan where they conflict. Take it into account from here on, then carry on with this step — or finish the step now if the message makes the rest of it pointless.",
        lines.join("\n")
    )
}

fn executor_learning(fetch: bool) -> String {
    format!(
        "\n- You keep a notebook of lessons that outlive this task. When you hit a problem and find the way around it - a tool error you resolved, a wrong assumption you corrected, a procedure you had to look up - call save_skill once - before you give your answer - with a short name, when it applies, and what to do next time starting from the approach that works, so the problem does not happen at all (never secrets). If a skill in the SKILLS list covers what you are about to do, load it first. When you are stuck and do not know the fix, look for it before giving up{}.",
        if fetch {
            " (web_fetch can read documentation)"
        } else {
            ""
        }
    )
}

const DIRECT_HISTORY_CHARS: usize = 2000;

fn join(parts: Vec<String>) -> String {
    parts
        .into_iter()
        .filter(|p| !p.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n")
}

/// The executor's sentence about `run_js` (the cores' `sandboxPromptNote`), word for word;
/// `files`: the guest is bound to a workspace (never in this crate, which has none).
pub fn sandbox_prompt_note(files: bool) -> String {
    format!(
        "{t} runs JavaScript you wrote in an isolated sandbox and returns what it printed (console.log) and the value of its last expression. It is plain JavaScript on QuickJS (ES2023, top-level await), not Node and not a browser: no network, no npm packages, no process{f}. Never say that code was run, tested or printed something unless {t} was called and returned it: quote its real output, and if it was not run, say so.",
        t = ENGINE__RUN_JS_TOOL,
        f = if files {
            "; workspace files are reachable by relative path (import / require of .js, .mjs, .json) and through the async fs.readFile / fs.writeFile / fs.readdir"
        } else {
            ", no files"
        }
    )
}

fn note_line(note: &Option<String>) -> String {
    match note.as_deref().map(str::trim) {
        Some(n) if !n.is_empty() => format!("\n{n}"),
        _ => String::new(),
    }
}

fn has(text: &Option<String>) -> bool {
    text.as_deref().is_some_and(|s| !s.is_empty())
}

pub fn default_planner(ctx: &PlannerPromptContext) -> PromptParts {
    let mut system = String::from(if ctx.prompted {
        PROMPTS__PLANNER_PROMPTED
    } else {
        PROMPTS__PLANNER_NATIVE
    });
    if has(&ctx.skills) {
        system.push_str(PROMPTS__PLANNER_SKILLS);
    }
    if ctx.tiers {
        system.push_str(if ctx.prompted {
            PROMPTS__PLANNER_TIERS_PROMPTED
        } else {
            PROMPTS__PLANNER_TIERS_NATIVE
        });
    }
    if ctx.search_mode {
        system.push_str(PROMPTS__PLANNER_SEARCH);
    }
    if let Some(note) = ctx.sandbox.as_deref().filter(|n| !n.is_empty()) {
        system.push_str(&format!("\n{note}"));
    }
    system.push_str(&section("HELPERS", &ctx.subagents));
    system.push_str(&section("ASKING THE USER", &ctx.ask_user));
    system.push_str(&section("SKILLS", &ctx.skills));
    system.push_str(&format!("\n\nTOOLS:\n{}", ctx.tool_catalog));
    PromptParts {
        system,
        prompt: format!(
            "GOAL: {}{}{}{}{}",
            ctx.goal,
            note_line(&ctx.attachments),
            page_block(&ctx.page_context),
            history_block(&ctx.history, 400),
            state_block(&ctx.state)
        ),
    }
}

/// The page context after the planner's GOAL line (Dart's `_pageBlock`).
fn page_block(text: &Option<String>) -> String {
    match text {
        Some(t) if !t.is_empty() => format!("\n\n{t}"),
        _ => String::new(),
    }
}

pub fn default_executor(ctx: &ExecutorPromptContext) -> PromptParts {
    let mut system = String::from(if ctx.prompted {
        PROMPTS__EXECUTOR_PROMPTED
    } else {
        PROMPTS__EXECUTOR_NATIVE
    });
    if ctx.search_mode {
        system.push_str(PROMPTS__EXECUTOR_SEARCH);
    }
    if has(&ctx.skills) {
        system.push_str(PROMPTS__EXECUTOR_SKILLS);
    }
    if ctx.learning {
        system.push_str(&executor_learning(ctx.learning_fetch));
    }
    if let Some(note) = ctx.sandbox.as_deref().filter(|n| !n.is_empty()) {
        system.push_str(&format!("\n- {note}"));
    }
    system.push_str(&section("HELPERS", &ctx.subagents));
    system.push_str(&section("ASKING THE USER", &ctx.ask_user));
    system.push_str(&section("SKILLS", &ctx.skills));
    system.push_str(&section("ACTIVE SKILL INSTRUCTIONS", &ctx.active_skills));
    let prompt = join(vec![
        format!("GOAL: {}{}", ctx.goal, note_line(&ctx.attachments)),
        ctx.page_context.clone().unwrap_or_default(),
        if ctx.direct {
            history_block(&ctx.history, DIRECT_HISTORY_CHARS)
                .trim_start()
                .to_string()
        } else {
            String::new()
        },
        state_block(&ctx.state).trim_start().to_string(),
        if ctx.prompted {
            format!("TOOLS:\n{}", ctx.tool_catalog)
        } else {
            String::new()
        },
        updates_block(&ctx.updates, 0, "", ctx.updates_shared),
        if ctx.done.is_empty() {
            String::new()
        } else {
            format!("Already done:\n{}", numbered(&ctx.done, ""))
        },
        if ctx.direct {
            PROMPTS__EXECUTOR_DIRECT_STEP.to_string()
        } else {
            format!("STEP {}/{}: {}", ctx.index, ctx.total, ctx.step)
        },
    ]);
    PromptParts { system, prompt }
}

pub fn default_replanner(ctx: &ReplannerPromptContext) -> PromptParts {
    let mut system = String::from(if ctx.prompted {
        PROMPTS__REPLANNER_PROMPTED
    } else {
        PROMPTS__REPLANNER_NATIVE
    });
    if ctx.tiers {
        system.push_str(PROMPTS__REPLANNER_TIERS);
    }
    system.push_str(&section("ACTIVE SKILL INSTRUCTIONS", &ctx.active_skills));
    let prompt = join(vec![
        format!("GOAL: {}", ctx.goal),
        ctx.page_context.clone().unwrap_or_default(),
        state_block(&ctx.state).trim_start().to_string(),
        updates_block(
            &ctx.updates,
            ctx.new_updates,
            PROMPTS__REPLANNER_UPDATES_ADVICE,
            ctx.updates_shared,
        ),
        if ctx.answered {
            PROMPTS__REPLANNER_ANSWER_ADVICE.to_string()
        } else {
            String::new()
        },
        format!("Already done:\n{}", numbered(&ctx.done, "(nothing yet)")),
        format!("Remaining plan:\n{}", numbered(&ctx.remaining, "(none)")),
        "Decide: continue, revise, or finish.".to_string(),
    ]);
    PromptParts { system, prompt }
}

pub fn default_synthesizer(ctx: &SynthesizerPromptContext) -> PromptParts {
    let mut system = String::from(if ctx.direct {
        PROMPTS__SYNTHESIZER_DIRECT
    } else {
        PROMPTS__SYNTHESIZER_SYSTEM
    });
    if let Some(note) = ctx.sandbox.as_deref().filter(|n| !n.is_empty()) {
        system.push_str(&format!("\n- {note}"));
    }
    system.push_str(&section("ACTIVE SKILL INSTRUCTIONS", &ctx.active_skills));
    let updates = updates_block(
        &ctx.updates,
        0,
        PROMPTS__SYNTHESIZER_UPDATES_ADVICE,
        ctx.updates_shared,
    );
    let effects = ctx.effects.clone().unwrap_or_default();
    let prompt = if ctx.direct {
        join(vec![
            format!("GOAL: {}{}", ctx.goal, note_line(&ctx.attachments)),
            ctx.page_context.clone().unwrap_or_default(),
            history_block(&ctx.history, DIRECT_HISTORY_CHARS)
                .trim_start()
                .to_string(),
            state_block(&ctx.state).trim_start().to_string(),
            updates,
            effects,
            "Write the answer for the user.".to_string(),
        ])
    } else {
        join(vec![
            format!("GOAL: {}{}", ctx.goal, note_line(&ctx.attachments)),
            ctx.page_context.clone().unwrap_or_default(),
            state_block(&ctx.state).trim_start().to_string(),
            updates,
            format!("What was done:\n{}", numbered(&ctx.done, "(no changes)")),
            if ctx.findings.is_empty() {
                String::new()
            } else {
                format!("FINDINGS (tool results):\n{}", ctx.findings.join("\n"))
            },
            effects,
            "Write the final answer for the user.".to_string(),
        ])
    };
    PromptParts { system, prompt }
}

/// A host's `system_prompt` put before a phase's own system prompt.
pub fn with_system(base: &str, extra: Option<&str>) -> String {
    match extra.map(str::trim).filter(|e| !e.is_empty()) {
        Some(e) => format!("{e}\n\n{base}"),
        None => base.to_string(),
    }
}

/// Used by tests: the length helper the history clip counts with.
pub fn history_len(s: &str) -> usize {
    len16(s)
}
