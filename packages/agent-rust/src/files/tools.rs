//! The file tools over a workspace (`createFileTools`): list, read (with a line range), write
//! (with append, writes to one path one after another) and delete - a port of the Dart port's
//! `files/tools.dart` (the browser core's `files/tools.ts`), the same names, descriptions,
//! schemas and answers. List and read are marked read-only, so `ask-writes` asks before a write or
//! a delete; a write that succeeded emits `file.written`, a delete of a file that was there
//! `file.deleted`.

use super::undo::{can_undo_file, change_file};
use super::vfs::{VirtualFileSystem, is_text_mime, normalize_path};
use crate::error::{Error, Result};
use crate::events::AgentEvent;
use crate::tools::tool::{AgentTool, ToolCallContext, ToolSet, define_tool};
use crate::undo::{FileToolNames, tool_undo_of, with_undo};
use crate::util::{len16, take16};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

/// What one of these tools does, and on which file system (`FileToolBinding`): `op` is `list`,
/// `read`, `write` or `delete`.
#[derive(Debug, Clone)]
pub struct FileToolBinding {
    pub vfs: Arc<VirtualFileSystem>,
    pub op: &'static str,
}

/// The file-system binding of a tool made by [`create_file_tools`] (`None` for any other tool):
/// how the sandbox finds the workspace, and the action record the tools that write or delete a
/// file, whatever their prefix.
pub fn file_tool_binding_of(tool: &AgentTool) -> Option<&FileToolBinding> {
    tool.file_binding.as_ref()
}

/// `create_file_tools` options (`FileToolsOptions`).
#[derive(Debug, Clone)]
pub struct FileToolsOptions {
    /// Tool-name prefix (default `fs_` → fs_list, fs_read, fs_write, fs_delete).
    pub prefix: String,
    /// Mount only the read tools.
    pub read_only: bool,
    /// Cap on the text fs_read returns, in characters (the rest is cut with a marker).
    pub max_read_chars: usize,
}

impl Default for FileToolsOptions {
    fn default() -> Self {
        FileToolsOptions {
            prefix: "fs_".into(),
            read_only: false,
            max_read_chars: 50_000,
        }
    }
}

fn whole(v: &Value) -> Option<u64> {
    match v {
        Value::Number(n) => {
            if let Some(i) = n.as_u64() {
                return (i >= 1).then_some(i);
            }
            n.as_f64()
                .filter(|f| f.is_finite() && f.fract() == 0.0 && *f >= 1.0)
                .map(|f| f as u64)
        }
        _ => None,
    }
}

fn line_range_of(start: Option<&Value>, end: Option<&Value>) -> Result<Option<(u64, Option<u64>)>> {
    let start = start.filter(|v| !v.is_null());
    let end = end.filter(|v| !v.is_null());
    if start.is_none() && end.is_none() {
        return Ok(None);
    }
    let from = match start {
        None => 1,
        Some(v) => whole(v).ok_or_else(|| {
            Error::Other("startLine is a whole number, 1 or more (1 is the first line)".into())
        })?,
    };
    let to = match end {
        None => None,
        Some(v) => Some(
            whole(v).ok_or_else(|| Error::Other("endLine is a whole number, 1 or more".into()))?,
        ),
    };
    if let Some(to) = to
        && to < from
    {
        return Err(Error::Other(format!(
            "endLine ({to}) is before startLine ({from})"
        )));
    }
    Ok(Some((from, to)))
}

fn read_lines(
    path: &str,
    text: &str,
    (from, to): (u64, Option<u64>),
    max: usize,
) -> Result<String> {
    let lines: Vec<&str> = text.split('\n').collect();
    let count = if lines.len() > 1 && lines.last() == Some(&"") {
        lines.len() - 1
    } else {
        lines.len()
    } as u64;
    if from > count {
        return Err(Error::Other(format!(
            "\"{path}\" has {count} line{}; startLine {from} is past its end",
            if count == 1 { "" } else { "s" }
        )));
    }
    let last = to.unwrap_or(count).min(count);
    let mut out: Vec<String> = vec![];
    let mut size = 0usize;
    let mut line = from;
    while line <= last {
        let next = lines[(line - 1) as usize];
        let n = len16(next);
        if size + n + 1 > max && !out.is_empty() {
            break;
        }
        out.push(if n > max {
            format!("{}… [line cut]", take16(next, max))
        } else {
            next.to_string()
        });
        size += n + 1;
        line += 1;
    }
    let shown = line - 1;
    let head = format!("[{path}, lines {from}-{shown} of {count}]");
    let tail = if shown < last {
        format!(
            "\n… [truncated at {max} chars: read on from line {}]",
            shown + 1
        )
    } else {
        String::new()
    };
    Ok(format!("{head}\n{}{tail}", out.join("\n")))
}

fn text_arg(input: &Value, key: &str) -> String {
    match input.get(key) {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(other) => other.to_string(),
    }
}

/// A write or a deletion of a file can be undone when what it takes fits. `made`: what the
/// tools are called as made, where the run does not say what they are mounted under.
fn undoable_file(
    tool: AgentTool,
    vfs: &Arc<VirtualFileSystem>,
    write: bool,
    made: &FileToolNames,
) -> AgentTool {
    let (vfs, made) = (vfs.clone(), made.clone());
    with_undo(tool, move |input, room| {
        let (vfs, names) = (vfs.clone(), named(room.files.clone(), &made));
        async move { can_undo_file(&vfs, &input, &room, write, &names).await }
    })
}

/// The names the rules know the file tools by: as mounted in the run, else as made.
fn named(mounted: Option<FileToolNames>, made: &FileToolNames) -> FileToolNames {
    let mounted = mounted.unwrap_or_default();
    FileToolNames {
        write: mounted.write.or_else(|| made.write.clone()),
        delete: mounted.delete.or_else(|| made.delete.clone()),
    }
}

fn bound(mut tool: AgentTool, vfs: &Arc<VirtualFileSystem>, op: &'static str) -> AgentTool {
    tool.file_binding = Some(FileToolBinding {
        vfs: vfs.clone(),
        op,
    });
    tool
}

/// Tools that give the agent the workspace: `<prefix>list`, `<prefix>read` and - unless
/// `read_only` - `<prefix>write`, `<prefix>delete`. Mount them in `AgentConfig.tools`; with
/// `config.sandbox` the guest of `run_js` is bound to the same workspace.
pub fn create_file_tools(vfs: Arc<VirtualFileSystem>, opts: &FileToolsOptions) -> ToolSet {
    let p = opts.prefix.clone();
    let max_read = opts.max_read_chars;
    let made = FileToolNames {
        write: Some(format!("{p}write")),
        delete: Some(format!("{p}delete")),
    };
    let mut tools = ToolSet::new();
    let fs = vfs.clone();
    tools.insert(
        format!("{p}list"),
        bound(
            define_tool(
                "List the files in the workspace (attachments the user added, files you wrote). Optionally only under a directory prefix.",
                json!({
                    "type": "object",
                    "properties": {
                        "prefix": {"type": "string", "description": "Directory prefix, e.g. \"/docs\""}
                    },
                    "additionalProperties": false
                }),
                move |input: Value, _ctx: ToolCallContext| {
                    let fs = fs.clone();
                    async move {
                        let prefix = match input.get("prefix").and_then(Value::as_str) {
                            Some(s) if !s.is_empty() => s.to_string(),
                            _ => "/".into(),
                        };
                        let files = fs.list(&prefix).await?;
                        Ok(Value::Array(
                            files
                                .into_iter()
                                .map(|f| json!({"path": f.path, "mimeType": f.mime_type, "size": f.size}))
                                .collect(),
                        ))
                    }
                },
            )
            .read_only(true),
            &vfs,
            "list",
        ),
    );
    let fs = vfs.clone();
    tools.insert(
        format!("{p}read"),
        bound(
            define_tool(
                "Read a text file from the workspace by its path. For part of a long file, pass a line range: startLine (1 is the first line) and endLine (inclusive; to the end when left out).",
                json!({
                    "type": "object",
                    "properties": {
                        "path": {"type": "string", "description": "Absolute path, e.g. \"/notes.md\""},
                        "startLine": {
                            "type": "integer",
                            "minimum": 1,
                            "description": "The first line to read (1-based). Leave out for the whole file."
                        },
                        "endLine": {
                            "type": "integer",
                            "minimum": 1,
                            "description": "The last line to read (inclusive). Leave out to read to the end."
                        }
                    },
                    "required": ["path"],
                    "additionalProperties": false
                }),
                move |input: Value, _ctx: ToolCallContext| {
                    let fs = fs.clone();
                    async move {
                        let path = text_arg(&input, "path");
                        let range = line_range_of(input.get("startLine"), input.get("endLine"))?;
                        let Some(f) = fs.read(&path).await? else {
                            let known: Vec<String> =
                                fs.list("/").await?.into_iter().take(30).map(|x| x.path).collect();
                            return Err(Error::Other(format!(
                                "no file \"{path}\"; files: {}",
                                if known.is_empty() { "none".to_string() } else { known.join(", ") }
                            )));
                        };
                        if f.encoding == "base64" && !is_text_mime(&f.mime_type) {
                            return Ok(Value::String(format!(
                                "\"{}\" is a binary file ({}, {} bytes) and cannot be read as text.",
                                f.path, f.mime_type, f.size
                            )));
                        }
                        let text = f.text();
                        if let Some(range) = range {
                            return Ok(Value::String(read_lines(&f.path, &text, range, max_read)?));
                        }
                        let n = len16(&text);
                        Ok(Value::String(if n > max_read {
                            format!("{}… [truncated {} chars]", take16(&text, max_read), n - max_read)
                        } else {
                            text
                        }))
                    }
                },
            )
            .read_only(true),
            &vfs,
            "read",
        ),
    );
    if opts.read_only {
        return tools;
    }
    // Writes to one path run one after another: an append is a read and then a write.
    let queues: Arc<Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>> = Arc::default();
    let (fs, names_made) = (vfs.clone(), made.clone());
    tools.insert(
        format!("{p}write"),
        bound(
            undoable_file(define_tool(
                "Write a text file to the workspace (creates or replaces it). Use it for reports, drafts, data the user should be able to open. A long file goes in parts: the first call writes the beginning, each next one adds a part with append: true.",
                json!({
                    "type": "object",
                    "properties": {
                        "path": {"type": "string", "description": "Absolute path, e.g. \"/reports/summary.md\""},
                        "content": {
                            "type": "string",
                            "description": "The file content (with append: true, the part to add at its end)"
                        },
                        "mimeType": {"type": "string", "description": "Optional MIME type (guessed from the name)"},
                        "append": {
                            "type": "boolean",
                            "description": "true: add the content at the end of the existing text file (or create it). Leave out to replace the file."
                        }
                    },
                    "required": ["path", "content"],
                    "additionalProperties": false
                }),
                move |input: Value, ctx: ToolCallContext| {
                    let (fs, made, queues) = (fs.clone(), names_made.clone(), queues.clone());
                    async move {
                        let path = text_arg(&input, "path");
                        let content = text_arg(&input, "content");
                        let mime_type = input.get("mimeType").and_then(Value::as_str).map(str::to_string);
                        let append = input.get("append") == Some(&Value::Bool(true));
                        // The turn first: a call waiting for it keeps no place in the queue that
                        // a call with its turn waits behind.
                        let undo = tool_undo_of(&ctx);
                        let _turn = fs.turn(&path, undo.is_some()).await;
                        // A path the file system refuses is refused by the write itself.
                        let lock = normalize_path(&path).ok().map(|key| {
                            queues.lock().unwrap().entry(key).or_default().clone()
                        });
                        let _queued = match &lock {
                            Some(l) => Some(l.lock().await),
                            None => None,
                        };
                        let mut body = content;
                        if append && let Some(before) = fs.read(&path).await? {
                            if before.encoding == "base64" {
                                return Err(Error::Other(format!(
                                    "\"{}\" is a binary file: append adds to text files only",
                                    before.path
                                )));
                            }
                            body = before.content + &body;
                        }
                        let mime = mime_type.as_deref();
                        // Only what is kept for an undo needs the text after the write.
                        let info = match &undo {
                            None => fs.write(&path, body, mime, None).await?,
                            Some(undo) => {
                                let mounted = ctx.run.as_ref().and_then(|r| r.file_names(&fs));
                                let write = fs.write(&path, body.as_str(), mime, None);
                                change_file(
                                    &fs,
                                    &path,
                                    Some(&body),
                                    Some(undo),
                                    None,
                                    &named(mounted, &made),
                                    write,
                                )
                                .await?
                            }
                        };
                        if let Some(run) = &ctx.run {
                            run.emit(AgentEvent::FileWritten {
                                path: info.path.clone(),
                                media_type: info.mime_type.clone(),
                                bytes: info.size,
                                step: run.step.clone(),
                            });
                        }
                        Ok(json!({"written": info.path, "size": info.size}))
                    }
                },
            ), &vfs, true, &made),
            &vfs,
            "write",
        ),
    );
    let (fs, names_made_too) = (vfs.clone(), made.clone());
    tools.insert(
        format!("{p}delete"),
        bound(
            undoable_file(
                define_tool(
                    "Delete a file from the workspace.",
                    json!({
                        "type": "object",
                        "properties": {"path": {"type": "string"}},
                        "required": ["path"],
                        "additionalProperties": false
                    }),
                    move |input: Value, ctx: ToolCallContext| {
                        let (fs, made) = (fs.clone(), names_made_too.clone());
                        async move {
                            let path = text_arg(&input, "path");
                            let undo = tool_undo_of(&ctx);
                            let _turn = fs.turn(&path, undo.is_some()).await;
                            let mounted = ctx.run.as_ref().and_then(|r| r.file_names(&fs));
                            let names = named(mounted, &made);
                            let delete = fs.delete(&path);
                            let deleted =
                                change_file(&fs, &path, None, undo.as_ref(), None, &names, delete)
                                    .await?;
                            if deleted
                                && let Some(run) = &ctx.run
                                && let Ok(path) = normalize_path(&path)
                            {
                                run.emit(AgentEvent::FileDeleted {
                                    path,
                                    step: run.step.clone(),
                                });
                            }
                            Ok(json!({"deleted": deleted}))
                        }
                    },
                ),
                &vfs,
                false,
                &made,
            ),
            &vfs,
            "delete",
        ),
    );
    tools
}
