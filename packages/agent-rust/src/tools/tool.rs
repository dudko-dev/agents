//! A tool (`tools/define.ts`, `tools/types.ts`): a description, a JSON Schema of its input and an
//! async `execute`. The same shape serves native function calling and the prompted fallback.

use crate::error::{Error, Result};
use crate::llm::model::{OutputKind, ToolResultOutput};
use crate::loop_types::ToolCall;
use crate::parse::RawAction;
use crate::tools::schema::{strip_unknown, validate_json_schema};
use crate::tools::wrap::ToolRun;
use futures::future::BoxFuture;
use indexmap::IndexMap;
use serde_json::{Value, json};
use std::future::Future;
use std::sync::Arc;
use tokio_util::sync::CancellationToken;

/// What a tool's `execute` gets besides its input.
#[derive(Clone)]
pub struct ToolCallContext {
    pub tool_call_id: String,
    /// Cancelled when the run stops or the step's time is up.
    pub cancel: CancellationToken,
    /// The run this call belongs to; `None` when a tool is executed outside a run.
    pub run: Option<Arc<ToolRun>>,
}

impl ToolCallContext {
    pub fn outside_run() -> Self {
        ToolCallContext {
            tool_call_id: "direct".into(),
            cancel: CancellationToken::new(),
            run: None,
        }
    }
}

pub type ToolFuture = BoxFuture<'static, Result<Value>>;
pub type ToolExecute = Arc<dyn Fn(Value, ToolCallContext) -> ToolFuture + Send + Sync>;

/// What a tool's `to_model_output` is asked about: one call's result.
#[derive(Debug, Clone)]
pub struct ModelOutputArgs {
    pub tool_call_id: String,
    pub input: Value,
    pub output: Value,
}

/// What the model is shown of a result (the AI SDK's `toModelOutput`).
pub type ToModelOutput =
    Arc<dyn Fn(ModelOutputArgs) -> BoxFuture<'static, ToolResultOutput> + Send + Sync>;

/// A tool the agent can call.
#[derive(Clone)]
pub struct AgentTool {
    pub description: String,
    /// JSON Schema of the input (an object).
    pub input_schema: Value,
    pub execute: ToolExecute,
    /// A tool that changes nothing: `ask-writes` lets it through and `read-only` allows it.
    pub read_only: bool,
    /// The parameters as the prompted catalogue shows them, instead of the derived hint.
    pub prompt_hint: Option<String>,
    /// Hand the model's arguments to `execute` unchecked and unstripped.
    pub raw_input: bool,
    /// Set on a tool mounted from an MCP server: the server, its instructions and its skills.
    pub mcp: Option<Arc<crate::mcp::shared::McpToolOrigin>>,
    /// The tool runs code (the cores' `codeExecution`): while the run acts on an MCP server's
    /// skill, every call of it is asked, whatever the mode said.
    pub code_execution: bool,
    /// Set by `create_subagent_tool` (the Node core's `tool.subagentWorker`): the profiles by
    /// name and whether the child runs remotely. A graph of the Orchestrator mode may run a node
    /// on such a tool (its `worker`), through the tool's own call, gate included.
    pub subagent_worker: Option<crate::subagent::tool::SubagentWorkerMark>,
    /// A tool that runs a run inside it (Node's `markJournalRerun`): with
    /// `persistence.journal` its result is not recorded - on a replay it runs again, and the
    /// run inside it replays from the journal (its calls are kept under this call's position).
    /// `spawn_subagent` and an in-process subagent are marked.
    pub journal_rerun: bool,
    /// What the MODEL is shown of a result (the AI SDK's `toModelOutput`), in place of the
    /// result as text or JSON: e.g. [`ToolResultOutput::content`] with a picture the tool made,
    /// so a model that reads pictures sees it. The trace and the events keep the result itself;
    /// the run's output cap clips the text parts. With `persistence.journal` what it returned is
    /// recorded, and a replayed call shows the model the recorded parts without asking again.
    pub to_model_output: Option<ToModelOutput>,
    /// Set by the run's wrapper: `to_model_output` already applies the output cap (and the
    /// journal's record), so the tool loop does not clip it again.
    pub(crate) model_output_final: bool,
    /// Set on the sandbox's own `run_js` (`config.sandbox`, feature `sandbox`): while the run's
    /// `run_js` is this tool, the stage prompts carry the sandbox's sentences.
    pub(crate) sandbox: bool,
    /// Set on the sandbox's own `run_js` when its guest is bound to the workspace: the stage
    /// prompts then say the files are reachable.
    pub(crate) sandbox_files: bool,
    /// Set by `create_file_tools`: what the tool does and on which file system.
    pub(crate) file_binding: Option<crate::files::FileToolBinding>,
    /// Set on `web_fetch`: what the gate is told of one call (`CallConsent`).
    pub(crate) call_consent: Option<crate::tools::approval::CallConsentOf>,
    /// Set on `web_fetch` under `egress.ask`: it asks about sites.
    pub(crate) site_consent: Option<crate::tools::site_consent::SiteConsent>,
    /// Input keys `input_schema` does not offer but `execute` must see, so that a call that
    /// sends them is refused rather than made without them.
    pub(crate) keeps: &'static [&'static str],
    /// [`crate::undo::with_undo`]: whether a call of the tool can be undone.
    pub(crate) undo_check: Option<crate::undo::UndoCheck>,
}

impl std::fmt::Debug for AgentTool {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AgentTool")
            .field("description", &self.description)
            .field("read_only", &self.read_only)
            .finish_non_exhaustive()
    }
}

impl AgentTool {
    pub fn read_only(mut self, read_only: bool) -> Self {
        self.read_only = read_only;
        self
    }

    pub fn code_execution(mut self, code_execution: bool) -> Self {
        self.code_execution = code_execution;
        self
    }

    pub fn prompt_hint(mut self, hint: impl Into<String>) -> Self {
        self.prompt_hint = Some(hint.into());
        self
    }

    /// Show the model something other than the result itself (the AI SDK's `toModelOutput`).
    pub fn to_model_output<F, Fut>(mut self, f: F) -> Self
    where
        F: Fn(ModelOutputArgs) -> Fut + Send + Sync + 'static,
        Fut: Future<Output = ToolResultOutput> + Send + 'static,
    {
        self.to_model_output = Some(Arc::new(move |args| Box::pin(f(args))));
        self.model_output_final = false;
        self
    }

    /// The input a call runs with: what the schema offers, and what the tool must still see.
    pub(crate) fn stripped(&self, input: Value) -> Value {
        let kept: Vec<(&str, Value)> = self
            .keeps
            .iter()
            .filter_map(|key| input.get(key).map(|v| (*key, v.clone())))
            .collect();
        let mut out = strip_unknown(&self.input_schema, input);
        if let Some(object) = out.as_object_mut() {
            for (key, value) in kept {
                object.insert(key.to_string(), value);
            }
        }
        out
    }

    /// Whether this call changes nothing: the tool's word on it, else its mark.
    pub(crate) fn reads_only(&self, input: &Value) -> bool {
        self.call_consent
            .as_ref()
            .and_then(|own| own(input).read_only)
            .unwrap_or(self.read_only)
    }

    /// What the model is shown of `args.output`: the tool's `to_model_output`, or the result as
    /// text (a string) or JSON - before the output cap (see [`model_output_of`]).
    pub async fn model_output(&self, args: ModelOutputArgs) -> ToolResultOutput {
        match &self.to_model_output {
            Some(f) => f(args).await,
            None => default_model_output(&args.output),
        }
    }
}

/// What the model reads of one call's result: the tool's own output (its `to_model_output`)
/// under the output cap of `max_chars` (0 = none) - unless the run's wrapper already applied it.
pub async fn model_output_of(
    tool: &AgentTool,
    args: ModelOutputArgs,
    max_chars: usize,
) -> ToolResultOutput {
    let shown = tool.model_output(args).await;
    if tool.model_output_final {
        shown
    } else {
        crate::tools::wrap::truncate_tool_model_output(shown, max_chars)
    }
}

/// The tools of an agent, by name, in the order they were added.
pub type ToolSet = IndexMap<String, AgentTool>;

/// Define a tool. `input_schema` is a JSON Schema object (`json!({"type": "object", …})`);
/// `Value::Null` means "no parameters".
pub fn define_tool<F, Fut>(
    description: impl Into<String>,
    input_schema: Value,
    execute: F,
) -> AgentTool
where
    F: Fn(Value, ToolCallContext) -> Fut + Send + Sync + 'static,
    Fut: Future<Output = Result<Value>> + Send + 'static,
{
    AgentTool {
        description: description.into(),
        input_schema: if input_schema.is_null() {
            json!({"type": "object", "properties": {}})
        } else {
            input_schema
        },
        execute: Arc::new(move |input, ctx| Box::pin(execute(input, ctx))),
        read_only: false,
        prompt_hint: None,
        raw_input: false,
        mcp: None,
        code_execution: false,
        subagent_worker: None,
        journal_rerun: false,
        to_model_output: None,
        model_output_final: false,
        sandbox: false,
        sandbox_files: false,
        file_binding: None,
        call_consent: None,
        site_consent: None,
        keeps: &[],
        undo_check: None,
    }
}

/// A result as the model reads it: a string as text, anything else as JSON.
pub fn default_model_output(output: &Value) -> ToolResultOutput {
    match output {
        Value::String(_) => ToolResultOutput {
            kind: OutputKind::Text,
            value: output.clone(),
        },
        other => ToolResultOutput {
            kind: OutputKind::Json,
            value: other.clone(),
        },
    }
}

fn type_hint(s: Option<&Value>, depth: usize) -> String {
    let Some(s) = s.filter(|v| v.is_object()) else {
        return "any".into();
    };
    if let Some(en) = s.get("enum").and_then(Value::as_array)
        && !en.is_empty()
        && en.len() <= 8
    {
        return en
            .iter()
            .map(Value::to_string)
            .collect::<Vec<_>>()
            .join(" | ");
    }
    let ty = match s.get("type") {
        Some(Value::Array(a)) => a.iter().find_map(|x| x.as_str().filter(|t| *t != "null")),
        Some(Value::String(t)) => Some(t.as_str()),
        _ => None,
    };
    if ty == Some("array") {
        return format!("{}[]", type_hint(s.get("items"), depth));
    }
    if ty == Some("object") || s.get("properties").is_some() {
        if depth > 1 || s.get("properties").is_none() {
            return "object".into();
        }
        return object_hint(s, depth + 1);
    }
    ty.unwrap_or("any").to_string()
}

fn object_hint(s: &Value, depth: usize) -> String {
    let required: Vec<&str> = s
        .get("required")
        .and_then(Value::as_array)
        .map(|r| r.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    let Some(props) = s
        .get("properties")
        .and_then(Value::as_object)
        .filter(|p| !p.is_empty())
    else {
        return "{}".into();
    };
    let shown: Vec<String> = props
        .iter()
        .take(12)
        .map(|(k, v)| {
            let opt = if required.contains(&k.as_str()) {
                ""
            } else {
                "?"
            };
            format!("{k}{opt}: {}", type_hint(Some(v), depth))
        })
        .collect();
    format!(
        "{{ {}{} }}",
        shown.join(", "),
        if props.len() > 12 { ", …" } else { "" }
    )
}

/// The parameters of a tool on one line, for the prompted catalogue.
pub fn schema_hint_of(t: &AgentTool) -> String {
    t.prompt_hint
        .clone()
        .unwrap_or_else(|| object_hint(&t.input_schema, 0))
}

/// The tools as the prompted modes list them: `- name(hint): description`.
pub fn render_catalog<'a>(tools: impl IntoIterator<Item = (&'a String, &'a AgentTool)>) -> String {
    let lines: Vec<String> = tools
        .into_iter()
        .map(|(name, t)| format!("- {name}({}): {}", schema_hint_of(t), t.description))
        .collect();
    if lines.is_empty() {
        "(no tools)".into()
    } else {
        lines.join("\n")
    }
}

/// Run one prompted action: unknown tools and bad arguments are failed calls, never errors.
pub async fn dispatch(
    action: &RawAction,
    tools: &ToolSet,
    cancel: &CancellationToken,
    tool_call_id: Option<String>,
) -> ToolCall {
    let failed = |input: Value, output: String| ToolCall {
        name: action.tool.clone(),
        input,
        output: Value::String(output),
        ok: false,
    };
    let mut input = Value::Object(action.args.clone());
    let Some(t) = tools.get(&action.tool) else {
        return failed(input, format!("unknown tool \"{}\"", action.tool));
    };
    if !t.raw_input {
        if let Some(problem) = validate_json_schema(&t.input_schema, &input, "") {
            return failed(
                input,
                format!("invalid args for \"{}\": {problem}", action.tool),
            );
        }
        input = t.stripped(input);
    }
    let ctx = ToolCallContext {
        tool_call_id: tool_call_id.unwrap_or_else(|| format!("prompted-{}", action.tool)),
        cancel: cancel.clone(),
        run: None,
    };
    match (t.execute)(input.clone(), ctx).await {
        Ok(output) => ToolCall {
            name: action.tool.clone(),
            input,
            output,
            ok: true,
        },
        Err(err) => failed(input, err.to_string()),
    }
}

/// A failure of a tool with this message.
pub fn tool_error(message: impl Into<String>) -> Error {
    Error::msg(message)
}
