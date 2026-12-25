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
//! - its stderr, when it is taken into the log ([`McpStdioStderr::Log`]), is drained to its end
//!   (a full pipe would stop the server), each line clipped and control characters taken out, and
//!   at most [`MCP_STDIO_STDERR_MAX_LINES`] lines said per process;
//! - the process is ended when the connection is closed (stdin closed, SIGTERM, then killed) and
//!   killed when its last handle is dropped;
//! - a process that ends fails the calls waiting on it and is not started again - a tool call
//!   may not be safe to repeat.

use crate::mcp::transport::McpError;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::process::{Child, ChildStderr, ChildStdin, ChildStdout, Command};
use tokio::sync::{mpsc, oneshot};
use tokio::task::JoinHandle;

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
/// On close: how long the process has to end by itself once its stdin is closed, and then
/// (Unix) once it was sent SIGTERM, before it is killed (the SDK's 2 s, twice).
pub const MCP_STDIO_CLOSE_GRACE_MS: u64 = 2_000;
/// [`McpStdioStderr::Log`]: the most of one stderr line that is said, in bytes (the rest of the
/// line is read and dropped, never held).
pub const MCP_STDIO_STDERR_LINE_MAX_BYTES: usize = 2_048;
/// [`McpStdioStderr::Log`]: how many stderr lines of one process are said; past it, one note,
/// and the rest is read and dropped.
pub const MCP_STDIO_STDERR_MAX_LINES: usize = 200;

/// Where a stdio server's stderr goes.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum McpStdioStderr {
    /// The host's own stderr (the MCP SDK's default, and the Node core's): nothing is held here.
    #[default]
    Inherit,
    /// Nowhere.
    Discard,
    /// Into the connection's log (`on_log`, level `info`), bounded: see the module's notes. For a
    /// host without a terminal (a service, the gateway).
    Log,
}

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
    /// Where its stderr goes (the version probe's process: discarded).
    pub stderr: McpStdioStderr,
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
            .field("stderr", &self.stderr)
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
        .stderr(match spec.stderr {
            McpStdioStderr::Inherit => Stdio::inherit(),
            McpStdioStderr::Discard => Stdio::null(),
            McpStdioStderr::Log => Stdio::piped(),
        })
        // The last handle dropped without a close: the process does not outlive it.
        .kill_on_drop(true);
    command
}

/// One message on its way to the process's stdin, and where to say how the write went.
struct Line {
    bytes: Vec<u8>,
    written: oneshot::Sender<std::io::Result<()>>,
}

/// The task that owns stdin. It writes each message whole: a caller that gives up midway (a
/// stopped run) leaves no half line for the next message to be glued to.
async fn write_lines(mut pipe: ChildStdin, mut lines: mpsc::UnboundedReceiver<Line>) {
    while let Some(Line { bytes, written }) = lines.recv().await {
        // Given up before its turn came: not sent.
        if written.is_closed() {
            continue;
        }
        let mut result = pipe.write_all(&bytes).await;
        if result.is_ok() {
            result = pipe.flush().await;
        }
        let _ = written.send(result);
    }
}

/// A started stdio server.
pub(crate) struct StdioProcess {
    child: Mutex<Option<Child>>,
    /// To the task that owns stdin; `None` once it is being closed.
    lines: Mutex<Option<mpsc::UnboundedSender<Line>>>,
    writer: Mutex<Option<JoinHandle<()>>>,
    pid: Option<u32>,
    /// Why the process is no longer there, once its stdout ended.
    ended: Mutex<Option<String>>,
}

impl StdioProcess {
    #[allow(clippy::type_complexity)]
    pub(crate) fn spawn(
        spec: &McpStdioCommand,
    ) -> Result<(Arc<Self>, ChildStdout, Option<ChildStderr>), McpError> {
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
        let stderr = child.stderr.take();
        let pid = child.id();
        let (lines, queued) = mpsc::unbounded_channel();
        let writer = tokio::spawn(write_lines(stdin, queued));
        Ok((
            Arc::new(StdioProcess {
                child: Mutex::new(Some(child)),
                lines: Mutex::new(Some(lines)),
                writer: Mutex::new(Some(writer)),
                pid,
                ended: Mutex::new(None),
            }),
            stdout,
            stderr,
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
        let mut bytes = Vec::with_capacity(encoded.len() + 1);
        bytes.extend_from_slice(encoded.as_bytes());
        bytes.push(b'\n');
        let (written, result) = oneshot::channel();
        if let Some(lines) = self.lines.lock().unwrap().as_ref() {
            // It fails only when the writer is gone, and then `result` says so.
            let _ = lines.send(Line { bytes, written });
        }
        match result.await {
            Ok(result) => result.map_err(|e| {
                McpError::Network(format!("could not write to the MCP server's stdin: {e}"))
            }),
            Err(_) => Err(McpError::Closed),
        }
    }

    /// Kill the process now.
    pub(crate) fn kill(&self) {
        if let Some(child) = self.child.lock().unwrap().as_mut() {
            let _ = child.start_kill();
        }
    }

    /// End the process as the MCP SDK's `StdioClientTransport.close` does: its stdin is closed
    /// (a well-behaved server exits on that) and it has `grace_ms` to go; then (Unix) it is sent
    /// SIGTERM and has `grace_ms` again; then it is killed. Returns once it is gone.
    pub(crate) async fn shutdown(&self, grace_ms: u64) {
        // The writer ends, closing the pipe, once it has written what it holds: not waited
        // for past a moment.
        self.lines.lock().unwrap().take();
        let writer = self.writer.lock().unwrap().take();
        if let Some(mut writer) = writer
            && tokio::time::timeout(Duration::from_millis(100), &mut writer)
                .await
                .is_err()
        {
            writer.abort();
        }
        let child = self.child.lock().unwrap().take();
        let Some(mut child) = child else { return };
        let grace = Duration::from_millis(grace_ms);
        if grace_ms > 0 && tokio::time::timeout(grace, child.wait()).await.is_ok() {
            return;
        }
        #[cfg(unix)]
        if grace_ms > 0
            && terminate(&child)
            && tokio::time::timeout(grace, child.wait()).await.is_ok()
        {
            return;
        }
        let _ = child.start_kill();
        let _ = child.wait().await;
    }
}

impl Drop for StdioProcess {
    /// The process is killed with its last handle (`kill_on_drop`): no write outlives it.
    fn drop(&mut self) {
        if let Ok(Some(writer)) = self.writer.get_mut().map(Option::take) {
            writer.abort();
        }
    }
}

/// SIGTERM to a child that is still running (`false`: it is gone, or the signal failed).
#[cfg(unix)]
fn terminate(child: &tokio::process::Child) -> bool {
    use nix::sys::signal::{Signal, kill};
    use nix::unistd::Pid;
    let Some(pid) = child.id().and_then(|id| i32::try_from(id).ok()) else {
        return false;
    };
    kill(Pid::from_raw(pid), Signal::SIGTERM).is_ok()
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

/// [`McpStdioStderr::Log`]: read a server's stderr to its end and say its lines, bounded - each
/// clipped to [`MCP_STDIO_STDERR_LINE_MAX_BYTES`] (the rest dropped as it comes, never held),
/// control characters out, at most [`MCP_STDIO_STDERR_MAX_LINES`] lines. The reading goes on past
/// the cap: a server whose stderr pipe is full stops.
pub(crate) async fn drain_stderr(
    mut stderr: ChildStderr,
    say: Option<Arc<dyn Fn(&str, &str) + Send + Sync>>,
) {
    use tokio::io::AsyncReadExt;
    let mut chunk = vec![0u8; 8 * 1024];
    let mut line: Vec<u8> = Vec::with_capacity(256);
    let mut said = 0usize;
    let emit = |line: &mut Vec<u8>, said: &mut usize| {
        if *said < MCP_STDIO_STDERR_MAX_LINES {
            let text: String = String::from_utf8_lossy(line)
                .chars()
                .map(|c| if c.is_control() { ' ' } else { c })
                .collect();
            if let Some(say) = &say {
                say("info", &format!("stderr: {}", text.trim_end()));
            }
        } else if *said == MCP_STDIO_STDERR_MAX_LINES
            && let Some(say) = &say
        {
            say(
                "info",
                &format!(
                    "stderr: more than {MCP_STDIO_STDERR_MAX_LINES} lines; the rest is not logged"
                ),
            );
        }
        *said = said.saturating_add(1);
        line.clear();
    };
    loop {
        let n = match stderr.read(&mut chunk).await {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        for b in &chunk[..n] {
            if *b == b'\n' {
                emit(&mut line, &mut said);
            } else if line.len() < MCP_STDIO_STDERR_LINE_MAX_BYTES {
                line.push(*b);
            }
        }
    }
    if !line.is_empty() {
        emit(&mut line, &mut said);
    }
}
