//! The stdio transport of an MCP server: the server is a child process this client starts, and
//! the JSON-RPC messages are lines on its stdin and stdout. The Node core uses the MCP SDK's
//! `StdioClientTransport` for this; here the same process, environment and framing are written
//! out.
//!
//! A child process runs with this process's rights, so what starts it is a security boundary:
//! - the command and its arguments are an argv array handed to the system as they are - never a
//!   line for a shell to read;
//! - the child's environment is NOT this process's: only the short list the SDK inherits
//!   ([`MCP_STDIO_INHERITED_ENV`]) plus what the server's config names
//!   ([`mcp_stdio_environment`]) - a key in this process's environment does not reach a server;
//! - a line of its stdout is read up to the bound and refused past it;
//! - the process is killed when the connection is closed and when its last handle is dropped;
//! - a process that ends fails the calls waiting on it and is not started again - a tool call
//!   may not be safe to repeat.

use crate::mcp::transport::McpError;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::process::{Child, ChildStdin, ChildStdout, Command};

/// The environment variables a stdio server inherits (the SDK's `DEFAULT_INHERITED_ENV_VARS`).
#[cfg(not(windows))]
pub const MCP_STDIO_INHERITED_ENV: &[&str] = &["HOME", "LOGNAME", "PATH", "SHELL", "TERM", "USER"];
/// The environment variables a stdio server inherits (the SDK's `DEFAULT_INHERITED_ENV_VARS`).
#[cfg(windows)]
pub const MCP_STDIO_INHERITED_ENV: &[&str] = &[
    "APPDATA",
    "COMSPEC",
    "HOMEDRIVE",
    "HOMEPATH",
    "LOCALAPPDATA",
    "PATH",
    "PATHEXT",
    "PROCESSOR_ARCHITECTURE",
    "PROGRAMDATA",
    "PROGRAMFILES",
    "PROGRAMFILES(X86)",
    "PROGRAMW6432",
    "SYSTEMDRIVE",
    "SYSTEMROOT",
    "TEMP",
    "USERNAME",
    "USERPROFILE",
    "WINDIR",
];

/// The most one line of a stdio server's stdout may take, in bytes (the SDK's read buffer).
pub const MCP_STDIO_MAX_MESSAGE_BYTES: usize = 10 * 1024 * 1024;
/// `Auto` / `Modern` over stdio: how long the `server/discover` probe waits. A 2025 server may
/// never answer a request it does not know before `initialize`: that silence is "legacy".
pub const MCP_STDIO_PROBE_TIMEOUT_MS: u64 = 5_000;
/// On close: how long the process has to end by itself once its stdin is closed, before it is
/// killed.
pub const MCP_STDIO_CLOSE_GRACE_MS: u64 = 2_000;

/// The environment of a stdio server's process: the inherited list read through `inherited`
/// (a value that starts with `()` is a shell function and is left out), then `extra` over it.
/// Nothing else of this process's environment.
pub fn mcp_stdio_environment(
    inherited: &dyn Fn(&str) -> Option<String>,
    extra: &[(String, String)],
) -> Vec<(String, String)> {
    let mut env: Vec<(String, String)> = vec![];
    for key in MCP_STDIO_INHERITED_ENV {
        match inherited(key) {
            Some(value) if !value.starts_with("()") => env.push((key.to_string(), value)),
            _ => {}
        }
    }
    for (key, value) in extra {
        env.retain(|(k, _)| k != key);
        env.push((key.clone(), value.clone()));
    }
    env
}

/// The process of a stdio server.
#[derive(Clone, Default)]
pub struct McpStdioCommand {
    /// The executable: a name looked up on `PATH`, or a path. Never a shell line.
    pub command: String,
    /// Its arguments, each handed over as it is.
    pub args: Vec<String>,
    /// Added over the inherited list ([`MCP_STDIO_INHERITED_ENV`]).
    pub env: Vec<(String, String)>,
    pub cwd: Option<PathBuf>,
    /// The process's stderr is discarded instead of inherited (the version probe's process).
    pub discard_stderr: bool,
}

// The values of `env` may be credentials: only its names are printed.
impl std::fmt::Debug for McpStdioCommand {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("McpStdioCommand")
            .field("command", &self.command)
            .field("args", &self.args.len())
            .field(
                "env",
                &self.env.iter().map(|(k, _)| k.as_str()).collect::<Vec<_>>(),
            )
            .field("cwd", &self.cwd)
            .finish()
    }
}

/// How a process is started: exactly the argv, exactly the environment.
fn command_of(spec: &McpStdioCommand) -> Command {
    let mut command = Command::new(&spec.command);
    command.args(&spec.args);
    command.env_clear();
    command.envs(mcp_stdio_environment(
        &|key| std::env::var(key).ok(),
        &spec.env,
    ));
    if let Some(cwd) = &spec.cwd {
        command.current_dir(cwd);
    }
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(if spec.discard_stderr {
            Stdio::null()
        } else {
            Stdio::inherit()
        })
        // The last handle dropped without a close: the process does not outlive it.
        .kill_on_drop(true);
    command
}

/// A started stdio server.
pub(crate) struct StdioProcess {
    child: Mutex<Option<Child>>,
    stdin: tokio::sync::Mutex<Option<ChildStdin>>,
    pid: Option<u32>,
    /// Why the process is no longer there, once its stdout ended.
    ended: Mutex<Option<String>>,
}

impl StdioProcess {
    pub(crate) fn spawn(spec: &McpStdioCommand) -> Result<(Arc<Self>, ChildStdout), McpError> {
        if spec.command.is_empty() {
            return Err(McpError::Config(
                "an MCP stdio server needs a command".into(),
            ));
        }
        let mut child = command_of(spec).spawn().map_err(|e| {
            McpError::Network(format!(
                "could not start the MCP server \"{}\": {e}",
                spec.command
            ))
        })?;
        let (Some(stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
            let _ = child.start_kill();
            return Err(McpError::Network(
                "the MCP server's process has no stdin or stdout".into(),
            ));
        };
        let pid = child.id();
        Ok((
            Arc::new(StdioProcess {
                child: Mutex::new(Some(child)),
                stdin: tokio::sync::Mutex::new(Some(stdin)),
                pid,
                ended: Mutex::new(None),
            }),
            stdout,
        ))
    }

    pub(crate) fn pid(&self) -> Option<u32> {
        self.pid
    }

    pub(crate) fn ended(&self) -> Option<String> {
        self.ended.lock().unwrap().clone()
    }

    /// The process's stdout ended: say how the process went (its status, when it is known
    /// within a moment), and remember it for the calls that come later.
    pub(crate) async fn mark_ended(&self, killed: bool) -> String {
        let child = self.child.lock().unwrap().take();
        let mut why = "the MCP server process ended".to_string();
        if let Some(mut child) = child {
            let status = tokio::time::timeout(Duration::from_millis(500), child.wait()).await;
            match status {
                Ok(Ok(status)) if !killed => why = format!("{why} ({status})"),
                Ok(_) => {}
                // Still there with its stdout closed: it is of no use, and must not stay.
                Err(_) => {
                    let _ = child.start_kill();
                    let _ = child.wait().await;
                }
            }
        }
        let mut ended = self.ended.lock().unwrap();
        ended.get_or_insert(why).clone()
    }

    pub(crate) async fn write_line(&self, encoded: &str) -> Result<(), McpError> {
        let mut stdin = self.stdin.lock().await;
        let Some(pipe) = stdin.as_mut() else {
            return Err(McpError::Closed);
        };
        let failed = |e: std::io::Error| {
            McpError::Network(format!("could not write to the MCP server's stdin: {e}"))
        };
        let mut line = Vec::with_capacity(encoded.len() + 1);
        line.extend_from_slice(encoded.as_bytes());
        line.push(b'\n');
        pipe.write_all(&line).await.map_err(failed)?;
        pipe.flush().await.map_err(failed)
    }

    /// Kill the process now.
    pub(crate) fn kill(&self) {
        if let Some(child) = self.child.lock().unwrap().as_mut() {
            let _ = child.start_kill();
        }
    }

    /// End the process: its stdin is closed (a well-behaved server exits on that), it has
    /// `grace_ms` to go, and then it is killed. Returns once it is gone.
    pub(crate) async fn shutdown(&self, grace_ms: u64) {
        // A write in flight holds the pipe: not waited for past a moment, the kill closes it.
        if let Ok(mut stdin) =
            tokio::time::timeout(Duration::from_millis(100), self.stdin.lock()).await
        {
            stdin.take();
        }
        let child = self.child.lock().unwrap().take();
        let Some(mut child) = child else { return };
        if grace_ms > 0
            && tokio::time::timeout(Duration::from_millis(grace_ms), child.wait())
                .await
                .is_ok()
        {
            return;
        }
        let _ = child.start_kill();
        let _ = child.wait().await;
    }
}

/// The lines of a byte stream, none longer than `max` bytes.
pub(crate) struct LineReader {
    pending: Vec<u8>,
    max: usize,
}

impl LineReader {
    pub(crate) fn new(max: usize) -> Self {
        LineReader {
            pending: vec![],
            max,
        }
    }

    /// The complete lines `chunk` ends (without their `\n` and `\r`). A line past the bound is
    /// an error, whether its end has come or not: it is never held in memory whole.
    pub(crate) fn push(&mut self, chunk: &[u8]) -> Result<Vec<String>, McpError> {
        let mut lines = vec![];
        let mut rest = chunk;
        while let Some(at) = rest.iter().position(|b| *b == b'\n') {
            if self.pending.len() + at > self.max {
                self.pending.clear();
                return Err(McpError::MessageTooLarge(self.max));
            }
            self.pending.extend_from_slice(&rest[..at]);
            if self.pending.last() == Some(&b'\r') {
                self.pending.pop();
            }
            lines.push(String::from_utf8_lossy(&self.pending).into_owned());
            self.pending.clear();
            rest = &rest[at + 1..];
        }
        if self.pending.len() + rest.len() > self.max {
            self.pending.clear();
            return Err(McpError::MessageTooLarge(self.max));
        }
        self.pending.extend_from_slice(rest);
        Ok(lines)
    }
}
