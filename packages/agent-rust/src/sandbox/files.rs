//! The workspace a sandbox is bound to (the cores' `sandbox/files.ts`, the Dart port's
//! `sandbox/files.dart`): the virtual file system the agent's own file tools work on, and - per
//! operation - the NAME of the tool that grants it. The guest gets an operation only when the
//! agent has the tool for it (a read-only mount gives no `writeFile`), and every call passes the
//! consent gate under that tool's name, so a rule that denies `fs_write` denies the guest's writes
//! too.
//!
//! Security boundary: the paths (normalized, never above the root), the size caps of a read, a
//! write and the modules handed over, the count of modules, and the gate before every operation.
//! Each guard has a test in `tests/sandbox_files.rs` and a mutation check.

use super::{SANDBOX_MODULE_EXTENSIONS, clip16, resolve_module_path};
use crate::error::{Error, Result};
use crate::events::AgentEvent;
use crate::files::undo::{can_undo_file, change_file};
use crate::files::vfs::{VirtualFileSystem, is_text_mime, normalize_path};
use crate::files::{FileToolBinding, file_tool_binding_of};
use crate::tools::tool::ToolSet;
use crate::tools::wrap::ToolRun;
use crate::undo::{FileToolNames, UndoCheck};
use crate::util::len16;
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;
use futures::FutureExt;
use regex::Regex;
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashSet, VecDeque};
use std::sync::{Arc, LazyLock};

/// The most workspace modules one run is handed (`SANDBOX_MAX_MODULES`).
pub const SANDBOX_MAX_MODULES: usize = 64;
/// Their text together, in characters (`SANDBOX_MAX_MODULE_CHARS_TOTAL`).
pub const SANDBOX_MAX_MODULE_CHARS_TOTAL: usize = 2_000_000;
/// The largest file `fs.readFile` returns and `fs.writeFile` takes, in characters
/// (`SANDBOX_MAX_FILE_CHARS`).
pub const SANDBOX_MAX_FILE_CHARS: usize = 1_000_000;
/// The `fs` calls one run may make (`SANDBOX_MAX_HOST_CALLS`).
pub const SANDBOX_MAX_HOST_CALLS: usize = 500;

/// The file tools a sandbox is bound to (`SandboxFiles`): the workspace, and the name of the
/// tool that grants each operation.
#[derive(Debug, Clone)]
pub struct SandboxFiles {
    pub vfs: Arc<VirtualFileSystem>,
    pub read: Option<String>,
    pub write: Option<String>,
    pub list: Option<String>,
}

/// Find the file tools among the mounted tools (`sandboxFilesOf`): the first file system that
/// can be read wins; a delete tool binds nothing.
pub fn sandbox_files_of(tools: &ToolSet) -> Option<SandboxFiles> {
    let mut files: Option<SandboxFiles> = None;
    for (name, tool) in tools {
        let Some(FileToolBinding { vfs, op }) = file_tool_binding_of(tool) else {
            continue;
        };
        if *op == "delete" {
            continue;
        }
        let f = files.get_or_insert_with(|| SandboxFiles {
            vfs: vfs.clone(),
            read: None,
            write: None,
            list: None,
        });
        if !Arc::ptr_eq(&f.vfs, vfs) {
            continue;
        }
        let slot = match *op {
            "read" => &mut f.read,
            "write" => &mut f.write,
            "list" => &mut f.list,
            _ => continue,
        };
        if slot.is_none() {
            *slot = Some(name.clone());
        }
    }
    files.filter(|f| f.read.is_some() || f.write.is_some() || f.list.is_some())
}

/// The `fs` functions the guest gets (`sandboxHostOps`).
pub fn sandbox_host_ops(files: &SandboxFiles) -> Vec<String> {
    let mut ops = vec![];
    if files.read.is_some() {
        ops.push("readFile".to_string());
    }
    if files.write.is_some() {
        ops.push("writeFile".to_string());
    }
    if files.list.is_some() {
        ops.push("readdir".to_string());
    }
    ops
}

fn fail(message: impl Into<String>) -> Error {
    Error::Other(message.into())
}

fn path_of(value: Option<&Value>, what: &str) -> Result<String> {
    match value {
        Some(Value::String(s)) if !s.is_empty() => normalize_path(s).map_err(fail),
        _ => Err(fail(format!("{what}: a path (string) is required"))),
    }
}

async fn approve(
    run: Option<&Arc<ToolRun>>,
    tool: &str,
    input: Value,
    read_only: bool,
) -> Result<()> {
    match run {
        Some(run) => run.approve(tool, &input, read_only).await,
        None => Ok(()),
    }
}

/// Read one workspace file as text, under the same rules as `fs_read` plus a size cap
/// (`readWorkspaceText`), after the consent gate of the read tool.
pub async fn read_workspace_text(
    files: &SandboxFiles,
    path: &str,
    run: Option<&Arc<ToolRun>>,
    max_chars: usize,
) -> Result<String> {
    let Some(read) = &files.read else {
        return Err(fail("reading files is not available in this sandbox"));
    };
    approve(run, read, json!({"path": path}), true).await?;
    let Some(f) = files.vfs.read(path).await? else {
        return Err(fail(format!("no file \"{path}\"")));
    };
    if f.encoding == "base64" && !is_text_mime(&f.mime_type) {
        return Err(fail(format!(
            "\"{path}\" is a binary file ({}) and cannot be read as text",
            f.mime_type
        )));
    }
    // `atob`: each byte one character.
    let text = if f.encoding == "base64" {
        B64.decode(f.content.as_bytes())
            .unwrap_or_default()
            .into_iter()
            .map(char::from)
            .collect()
    } else {
        f.content
    };
    let n = len16(&text);
    if n > max_chars {
        return Err(fail(format!(
            "\"{path}\" is {n} characters; the sandbox reads at most {max_chars}"
        )));
    }
    Ok(text)
}

/// Serve one `fs` call of the guest on the agent's side of the boundary (`createFileHost`):
/// `Ok(None)` is `undefined`. A file the guest wrote is the run's `file.written`, after the
/// write succeeded.
pub async fn serve_file_call(
    files: &SandboxFiles,
    run: Option<&Arc<ToolRun>>,
    op: &str,
    args: &[Value],
) -> Result<Option<Value>> {
    match op {
        "readFile" => {
            let path = path_of(args.first(), "fs.readFile")?;
            let text = read_workspace_text(files, &path, run, SANDBOX_MAX_FILE_CHARS).await?;
            Ok(Some(Value::String(text)))
        }
        "writeFile" => {
            let Some(write) = &files.write else {
                return Err(fail("writing files is not available in this sandbox"));
            };
            let path = path_of(args.first(), "fs.writeFile")?;
            let Some(Value::String(content)) = args.get(1) else {
                return Err(fail("fs.writeFile: the content must be a string"));
            };
            let n = len16(content);
            if n > SANDBOX_MAX_FILE_CHARS {
                return Err(fail(format!(
                    "fs.writeFile: {n} characters; the sandbox writes at most {SANDBOX_MAX_FILE_CHARS}"
                )));
            }
            let input = json!({"path": path, "content": content});
            // What the rules know the file tools by: what putting the write back takes.
            let mounted = run
                .and_then(|r| r.file_names(&files.vfs))
                .unwrap_or_default();
            let names = FileToolNames {
                write: Some(write.clone()),
                delete: mounted.delete.or_else(|| Some("fs_delete".into())),
            };
            // A write of the program's is recorded here, so its question may say it can be
            // undone.
            let told = match run {
                Some(run) => {
                    let (vfs, names) = (files.vfs.clone(), names.clone());
                    let check: UndoCheck = Arc::new(move |input, room| {
                        let (vfs, names) = (vfs.clone(), names.clone());
                        async move { can_undo_file(&vfs, &input, &room, true, &names).await }
                            .boxed()
                    });
                    let can_undo = run.can_undo(check, input.clone());
                    run.approve_told(write, &input, false, can_undo).await?
                }
                None => false,
            };
            // An undo of this write needs what the write tool needs, not the program's tool
            // alone.
            let undo = run.and_then(|r| r.undo.as_ref()).map(|u| u.under(write));
            let _turn = files.vfs.turn(&path, undo.is_some()).await;
            // Only what is kept for an undo needs the text after the write.
            let info = match &undo {
                None => files.vfs.write(&path, content.clone(), None, None).await?,
                Some(undo) => {
                    let written = files.vfs.write(&path, content.clone(), None, None);
                    change_file(
                        &files.vfs,
                        &path,
                        Some(content),
                        Some(undo),
                        Some(told),
                        &names,
                        written,
                    )
                    .await?
                }
            };
            if let Some(run) = run {
                run.emit(AgentEvent::FileWritten {
                    path: info.path,
                    media_type: info.mime_type,
                    bytes: info.size,
                    step: run.step.clone(),
                });
            }
            Ok(None)
        }
        "readdir" => {
            let Some(list) = &files.list else {
                return Err(fail("listing files is not available in this sandbox"));
            };
            let prefix = match args.first() {
                None | Some(Value::Null) => "/".to_string(),
                Some(Value::String(s)) if s == "/" => "/".to_string(),
                other => path_of(other, "fs.readdir")?,
            };
            approve(run, list, json!({"prefix": prefix}), true).await?;
            let paths = files
                .vfs
                .list(&prefix)
                .await?
                .into_iter()
                .map(|f| Value::String(f.path))
                .collect();
            Ok(Some(Value::Array(paths)))
        }
        other => Err(fail(format!(
            "fs.{} is not available in this sandbox",
            clip16(other, 40)
        ))),
    }
}

// The literal specifiers a source names (import / export-from / import() / require), as the
// cores' `moduleSpecifiersOf` finds them: a regex, not a parser - a match inside a string or a
// comment only costs one more read of a real workspace file. (Rust's regex has no back
// references: each quote is spelled out.)
static SPECIFIERS: LazyLock<[Regex; 3]> = LazyLock::new(|| {
    let quoted = r#"(?:'([^'\n]+)'|"([^"\n]+)")"#;
    [
        Regex::new(&format!(
            r"\bimport\s*(?:[\w$*{{}}\s,]*?\bfrom\s*)?{quoted}"
        ))
        .unwrap(),
        Regex::new(&format!(r"\bexport\s*[\w$*{{}}\s,]*?\bfrom\s*{quoted}")).unwrap(),
        Regex::new(&format!(r"\b(?:import|require)\s*\(\s*{quoted}\s*\)")).unwrap(),
    ]
});

/// The literal specifiers a source names (`moduleSpecifiersOf`), each once, in the order found.
pub fn module_specifiers_of(source: &str) -> Vec<String> {
    let mut found: Vec<String> = vec![];
    for re in SPECIFIERS.iter() {
        for m in re.captures_iter(source) {
            if let Some(spec) = m.get(1).or_else(|| m.get(2)) {
                let spec = spec.as_str().to_string();
                if !found.contains(&spec) {
                    found.push(spec);
                }
            }
        }
    }
    found
}

/// The workspace modules a program refers to, by literal path, followed through their own
/// imports (`collectModules`): what the guest's loader will be able to load. A file that is
/// missing, too large, of another kind, or outside the root is simply not handed over - the
/// guest's `import` of it then fails with the reason. Bounded in count and total size.
pub async fn collect_modules(
    files: &SandboxFiles,
    code: &str,
    filename: &str,
    run: Option<&Arc<ToolRun>>,
    max_module_chars: usize,
) -> BTreeMap<String, String> {
    let mut modules = BTreeMap::new();
    if files.read.is_none() {
        return modules;
    }
    let mut seen: HashSet<String> = HashSet::new();
    let mut queue: VecDeque<(String, String)> =
        VecDeque::from([(code.to_string(), filename.to_string())]);
    let mut total = 0usize;
    while let Some((source, base)) = queue.pop_front() {
        for spec in module_specifiers_of(&source) {
            let Ok(path) = resolve_module_path(&base, &spec).and_then(|p| normalize_path(&p))
            else {
                continue;
            };
            if !seen.insert(path.clone()) {
                continue;
            }
            let lower = path.to_lowercase();
            if !SANDBOX_MODULE_EXTENSIONS
                .iter()
                .any(|ext| lower.ends_with(ext))
            {
                continue;
            }
            if seen.len() > SANDBOX_MAX_MODULES {
                return modules;
            }
            let Ok(text) = read_workspace_text(files, &path, run, max_module_chars).await else {
                continue;
            };
            let n = len16(&text);
            if total + n > SANDBOX_MAX_MODULE_CHARS_TOTAL {
                continue;
            }
            total += n;
            modules.insert(path.clone(), text.clone());
            if !lower.ends_with(".json") {
                queue.push_back((text, path));
            }
        }
    }
    modules
}
