//! MCP over stdio: a server started here as a child process (`tests/helpers/stdio_mcp.mjs`, run
//! with Node), JSON-RPC a line at a time over its stdin and stdout. What starts a process is a
//! security boundary: every guard here has a mutation check (CLAUDE.md, "MCP").

mod common;
mod mcp_support;

use dudko_agent::mcp::*;
use indexmap::IndexMap;
use mcp_support::call_tool;
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

fn script() -> String {
    format!("{}/tests/helpers/stdio_mcp.mjs", env!("CARGO_MANIFEST_DIR"))
}

/// A file of this test's own, in the build's temporary directory.
fn scratch(name: &str) -> PathBuf {
    let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("mcp_stdio");
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join(format!("{name}-{}", std::process::id()));
    let _ = std::fs::remove_file(&path);
    path
}

fn server(env: &[(&str, &str)]) -> McpStdioServerConfig {
    let mut cfg = McpStdioServerConfig::new("node", [script()]);
    cfg.env = Some(
        env.iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect(),
    );
    cfg
}

async fn connect_with(cfg: McpStdioServerConfig, opts: ConnectMcpOptions) -> ConnectedMcp {
    connect_mcp_servers(
        IndexMap::from([("local".to_string(), McpServerConfig::Stdio(cfg))]),
        opts,
    )
    .await
}

async fn connect(cfg: McpStdioServerConfig) -> ConnectedMcp {
    connect_with(cfg, ConnectMcpOptions::default()).await
}

fn lines(path: &PathBuf) -> Vec<String> {
    std::fs::read_to_string(path)
        .unwrap_or_default()
        .lines()
        .map(str::to_string)
        .collect()
}

/// Whether a process is still running (a zombie is not): Linux's `/proc`.
fn alive(pid: u32) -> bool {
    match std::fs::read_to_string(format!("/proc/{pid}/stat")) {
        Ok(stat) => stat
            .rsplit(')')
            .next()
            .is_some_and(|rest| !rest.trim_start().starts_with('Z')),
        Err(_) => false,
    }
}

async fn gone_within(pid: u32, ms: u64) -> bool {
    let until = Instant::now() + Duration::from_millis(ms);
    while Instant::now() < until {
        if !alive(pid) {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    !alive(pid)
}

#[tokio::test]
async fn a_stdio_server_is_started_listed_and_called_past_its_banner_lines() {
    let changed = Arc::new(AtomicUsize::new(0));
    let seen = changed.clone();
    let opts = ConnectMcpOptions {
        on_tools_changed: Some(Arc::new(move |_: &str| {
            seen.fetch_add(1, Ordering::SeqCst);
        })),
        ..Default::default()
    };
    let c = connect_with(server(&[]), opts).await;
    let results = c.results();
    assert!(results[0].connected, "{:?}", results[0].error);
    assert!(c.tools().contains_key("local__echo"));
    assert_eq!(c.protocols()[0].era, "legacy");
    assert_eq!(c.instructions()[0].instructions, "stdio instructions");
    let said = call_tool(&c, "local__echo", json!({"text": "hello"}))
        .await
        .unwrap();
    assert_eq!(said, json!("hello"));
    // A notice comes down the same pipe.
    call_tool(&c, "local__notify", json!({})).await.unwrap();
    assert_eq!(changed.load(Ordering::SeqCst), 1);
    c.refresh_server("local").await.unwrap();
    let pid = c.stdio_pid("local").expect("a process");
    assert!(alive(pid));
    c.close().await;
    assert!(
        gone_within(pid, 1000).await,
        "a closed server's process ends"
    );
}

#[tokio::test]
async fn a_2026_stdio_server_s_tool_list_changes_are_followed_over_subscriptions_listen() {
    let dir = std::env::temp_dir().join(format!("stdio-listen-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let calls = dir.join("calls");
    let _ = std::fs::remove_file(&calls);
    let path = calls.display().to_string();
    let changed = Arc::new(AtomicUsize::new(0));
    let seen = changed.clone();
    let opts = ConnectMcpOptions {
        on_tools_changed: Some(Arc::new(move |_: &str| {
            seen.fetch_add(1, Ordering::SeqCst);
        })),
        ..Default::default()
    };
    let mut cfg = server(&[
        ("STDIO_DISCOVER", "modern"),
        ("STDIO_LISTEN", "1"),
        ("STDIO_CALLS", &path),
    ]);
    cfg.protocol = McpProtocolMode::Auto;
    let c = connect_with(cfg, opts.clone()).await;
    assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
    assert_eq!(c.protocols()[0].era, "modern");
    let listens = || {
        lines(&calls)
            .into_iter()
            .filter(|l| l.starts_with("listen "))
            .count()
    };
    assert_eq!(listens(), 1, "{:?}", lines(&calls));
    // A notice on the subscription reaches the handler.
    call_tool(&c, "local__notify", json!({})).await.unwrap();
    let until = Instant::now() + Duration::from_secs(3);
    while changed.load(Ordering::SeqCst) == 0 && Instant::now() < until {
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(changed.load(Ordering::SeqCst), 1);
    // The server ends the subscription: this side listens again, and the list is read again
    // (a change in between would be missed otherwise).
    call_tool(&c, "local__unlisten", json!({})).await.unwrap();
    let until = Instant::now() + Duration::from_secs(10);
    while (listens() < 2 || changed.load(Ordering::SeqCst) < 2) && Instant::now() < until {
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(listens(), 2, "{:?}", lines(&calls));
    assert_eq!(changed.load(Ordering::SeqCst), 2);
    c.close().await;

    // A 2026 server that announces no changes is not asked, and says nothing.
    let _ = std::fs::remove_file(&calls);
    let changed_before = changed.load(Ordering::SeqCst);
    let mut cfg = server(&[("STDIO_DISCOVER", "modern"), ("STDIO_CALLS", &path)]);
    cfg.protocol = McpProtocolMode::Auto;
    let c = connect_with(cfg, opts).await;
    call_tool(&c, "local__notify", json!({})).await.unwrap();
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(listens(), 0, "{:?}", lines(&calls));
    assert_eq!(changed.load(Ordering::SeqCst), changed_before);
    c.close().await;
}

#[tokio::test]
async fn a_command_that_does_not_start_fails_its_server_only() {
    let c = connect_mcp_servers(
        IndexMap::from([
            (
                "missing".to_string(),
                McpServerConfig::Stdio(McpStdioServerConfig::new(
                    "no-such-mcp-server-binary",
                    Vec::<String>::new(),
                )),
            ),
            ("empty".to_string(), McpStdioServerConfig::default().into()),
            ("local".to_string(), server(&[]).into()),
        ]),
        ConnectMcpOptions::default(),
    )
    .await;
    let results = c.results();
    assert!(!results[0].connected);
    assert!(
        results[0]
            .error
            .as_deref()
            .unwrap()
            .contains("could not start the MCP server"),
        "{:?}",
        results[0].error
    );
    assert!(
        results[1]
            .error
            .as_deref()
            .unwrap()
            .contains("a url (HTTP) or a command (stdio)")
    );
    assert!(results[2].connected);
    c.close().await;
}

#[tokio::test]
async fn guard_stdio_the_command_and_its_arguments_are_an_argv_never_a_shell_line() {
    let marker = scratch("shell-marker");
    let hostile = [
        format!("; touch {}", marker.display()),
        format!("$(touch {})", marker.display()),
        format!("`touch {}`", marker.display()),
        "a b  c".to_string(),
        "*".to_string(),
        "\"quoted\" 'single' \\ back".to_string(),
    ];
    let mut cfg = server(&[]);
    cfg.args.extend(hostile.iter().cloned());
    let c = connect(cfg).await;
    assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
    let argv = call_tool(&c, "local__argv", json!({})).await.unwrap();
    let argv: Vec<String> = serde_json::from_str(argv.as_str().unwrap()).unwrap();
    assert_eq!(argv, hostile, "each argument reaches the process as it is");
    assert!(!marker.exists(), "nothing ran through a shell");
    c.close().await;

    // The command is an executable's name, not a line: one with a shell's syntax in it names
    // no program.
    let line = format!("node {} ; touch {}", script(), marker.display());
    let c = connect(McpStdioServerConfig::new(line, Vec::<String>::new())).await;
    assert!(!c.results()[0].connected);
    assert!(!marker.exists());
    c.close().await;
}

#[tokio::test]
async fn guard_stdio_the_child_gets_the_inherited_list_and_the_config_not_this_environment() {
    // The pure rule: the list, a shell function left out, the config over it, nothing else.
    let host = |key: &str| match key {
        "PATH" => Some("/bin".to_string()),
        "HOME" => Some("() { :; }".to_string()),
        "USER" => Some("someone".to_string()),
        _ => Some("leaked".to_string()),
    };
    let extra = vec![
        ("EXTRA".to_string(), "1".to_string()),
        ("USER".to_string(), "configured".to_string()),
    ];
    let env = mcp_stdio_environment(&host, &extra);
    let names: Vec<&str> = env.iter().map(|(k, _)| k.as_str()).collect();
    for (key, value) in &env {
        assert!(
            MCP_STDIO_INHERITED_ENV.contains(&key.as_str()) || key == "EXTRA",
            "{key} is not inherited"
        );
        assert!(!value.starts_with("()"), "{key} is a shell function");
    }
    assert!(!names.contains(&"HOME"));
    assert!(env.contains(&("USER".to_string(), "configured".to_string())));
    assert!(env.contains(&("PATH".to_string(), "/bin".to_string())));
    assert_eq!(names.iter().filter(|n| **n == "USER").count(), 1);

    // The real process: cargo sets CARGO_MANIFEST_DIR and CARGO_PKG_NAME for this test's own
    // process - a stand-in for a key in a host's environment. Neither reaches the server.
    assert!(std::env::var("CARGO_MANIFEST_DIR").is_ok());
    let c = connect(server(&[("STDIO_EXTRA", "from-config")])).await;
    assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
    let asked = [
        "CARGO_MANIFEST_DIR",
        "CARGO_PKG_NAME",
        "PATH",
        "STDIO_EXTRA",
    ];
    let got = call_tool(&c, "local__env", json!({"names": asked}))
        .await
        .unwrap();
    let got: Value = serde_json::from_str(got.as_str().unwrap()).unwrap();
    assert_eq!(got["CARGO_MANIFEST_DIR"], Value::Null);
    assert_eq!(got["CARGO_PKG_NAME"], Value::Null);
    assert_eq!(got["STDIO_EXTRA"], json!("from-config"));
    assert_eq!(got["PATH"], json!(std::env::var("PATH").unwrap()));
    c.close().await;

    // A command's `Debug` names its variables and prints no value.
    let printed = format!(
        "{:?}",
        McpStdioCommand {
            command: "node".into(),
            env: vec![("TOKEN".into(), "value-not-shown".into())],
            ..Default::default()
        }
    );
    assert!(printed.contains("TOKEN") && !printed.contains("value-not-shown"));
}

fn transport(env: &[(&str, &str)], change: impl FnOnce(&mut McpTransportConfig)) -> McpTransport {
    let mut cfg = McpTransportConfig::stdio(McpStdioCommand {
        command: "node".into(),
        args: vec![script()],
        env: env
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect(),
        ..Default::default()
    });
    change(&mut cfg);
    McpTransport::new(cfg)
}

fn call(name: &str, arguments: Value) -> Option<Value> {
    Some(json!({"name": name, "arguments": arguments}))
}

#[tokio::test]
async fn guard_stdio_a_line_past_the_bound_is_refused_and_the_process_ended() {
    assert_eq!(MCP_STDIO_MAX_MESSAGE_BYTES, 10 * 1024 * 1024);
    let t = transport(&[], |cfg| cfg.max_message_bytes = 64 * 1024);
    t.connect(McpProtocolMode::Legacy, None).await.unwrap();
    let pid = t.stdio_pid().unwrap();
    // Under the bound: answered.
    t.request(
        "tools/call",
        call("big", json!({"bytes": 1000})),
        Default::default(),
    )
    .await
    .unwrap();
    let err = t
        .request(
            "tools/call",
            call("big", json!({"bytes": 300_000})),
            Default::default(),
        )
        .await
        .unwrap_err();
    assert!(matches!(err, McpError::MessageTooLarge(65536)), "{err:?}");
    // The stream cannot be followed past it: the process is gone and later calls fail.
    assert!(gone_within(pid, 2000).await);
    let after = t
        .request("tools/list", None, Default::default())
        .await
        .unwrap_err();
    assert!(after.to_string().contains("Not connected"), "{after}");
    t.close().await;
}

#[tokio::test]
async fn guard_stdio_a_request_never_answered_fails_at_its_deadline_a_connect_at_its_own() {
    let t = transport(&[], |cfg| cfg.request_timeout_ms = 300);
    t.connect(McpProtocolMode::Legacy, None).await.unwrap();
    let began = Instant::now();
    let err = t
        .request("tools/call", call("hang", json!({})), Default::default())
        .await
        .unwrap_err();
    assert!(matches!(err, McpError::Timeout(_)), "{err:?}");
    assert!(began.elapsed() < Duration::from_secs(5));
    // The connection is still good for the next call.
    t.request("tools/list", None, Default::default())
        .await
        .unwrap();
    t.close().await;

    // A process that never speaks MCP: the connect gives up at its deadline, and the process
    // is not left behind.
    let starts = scratch("deadline-starts");
    let mut cfg = McpStdioServerConfig::new(
        "node",
        [
            "-e".to_string(),
            "require('fs').appendFileSync(process.env.PIDFILE, String(process.pid)); setInterval(() => {}, 1000)"
                .to_string(),
        ],
    );
    cfg.env = Some(vec![("PIDFILE".into(), starts.display().to_string())]);
    cfg.connect_timeout_ms = Some(600);
    let began = Instant::now();
    let c = connect(cfg).await;
    assert!(began.elapsed() < Duration::from_secs(5));
    let result = &c.results()[0];
    assert!(!result.connected);
    assert_eq!(
        result.error.as_deref(),
        Some("connect timed out after 600 ms")
    );
    let pid: u32 = std::fs::read_to_string(&starts).unwrap().parse().unwrap();
    assert!(gone_within(pid, 3000).await, "the silent process is ended");
    c.close().await;
}

#[tokio::test]
async fn guard_stdio_a_call_given_up_midway_leaves_no_half_line_in_the_pipe() {
    let t = transport(&[], |cfg| cfg.request_timeout_ms = 5_000);
    t.connect(McpProtocolMode::Legacy, None).await.unwrap();
    t.request(
        "tools/call",
        call("pause", json!({"ms": 600})),
        Default::default(),
    )
    .await
    .unwrap();
    // More than a pipe holds while the server reads nothing: the write is still going when
    // the call is dropped.
    let large = t.request(
        "tools/call",
        call("echo", json!({"text": "x".repeat(1024 * 1024)})),
        Default::default(),
    );
    assert!(
        tokio::time::timeout(Duration::from_millis(100), large)
            .await
            .is_err()
    );
    let next = t
        .request(
            "tools/call",
            call("echo", json!({"text": "next"})),
            Default::default(),
        )
        .await
        .unwrap();
    assert_eq!(next["content"][0]["text"], "next");
    t.close().await;
}

#[tokio::test]
async fn guard_stdio_close_ends_a_process_that_ignores_its_stdin_closing() {
    let c = connect(server(&[("STDIO_STUBBORN", "1")])).await;
    assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
    let pid = c.stdio_pid("local").unwrap();
    let began = Instant::now();
    c.close().await;
    // The grace, SIGTERM (ignored), the grace again, then the kill: close returns with the
    // process gone.
    assert!(!alive(pid), "close returned with the process still running");
    assert!(began.elapsed() >= Duration::from_millis(2 * MCP_STDIO_CLOSE_GRACE_MS - 100));
    assert!(began.elapsed() < Duration::from_millis(2 * MCP_STDIO_CLOSE_GRACE_MS + 3000));
    // And a tool given out before fails from here on.
    assert!(c.tools().is_empty());
}

#[cfg(unix)]
#[tokio::test]
async fn guard_stdio_close_sends_sigterm_after_the_grace_before_any_kill() {
    let dir = std::env::temp_dir().join(format!("stdio-term-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let term = dir.join("term");
    let _ = std::fs::remove_file(&term);
    let path = term.display().to_string();
    let c = connect(server(&[("STDIO_LINGER", "1"), ("STDIO_TERM", &path)])).await;
    assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
    let pid = c.stdio_pid("local").unwrap();
    let began = Instant::now();
    c.close().await;
    let took = began.elapsed();
    assert!(!alive(pid));
    // It ended on SIGTERM: told so, after the first grace and well before the second ran out.
    assert_eq!(lines(&term), [format!("term {pid}")]);
    assert!(
        took >= Duration::from_millis(MCP_STDIO_CLOSE_GRACE_MS - 100),
        "{took:?}"
    );
    assert!(
        took < Duration::from_millis(2 * MCP_STDIO_CLOSE_GRACE_MS - 200),
        "{took:?}"
    );
    // A server that ends when its stdin closes is never signalled.
    let _ = std::fs::remove_file(&term);
    let c = connect(server(&[("STDIO_TERM", &path)])).await;
    c.close().await;
    assert!(lines(&term).is_empty(), "{:?}", lines(&term));
}

#[tokio::test]
async fn guard_stdio_stderr_into_the_log_is_drained_clipped_cleaned_and_capped() {
    let said = Arc::new(Mutex::new(Vec::<String>::new()));
    let seen = said.clone();
    let opts = ConnectMcpOptions {
        on_log: Some(Arc::new(move |_: &str, message: &str| {
            seen.lock().unwrap().push(message.to_string());
        })),
        ..Default::default()
    };
    let mut cfg = server(&[("STDIO_STDERR", "flood")]);
    cfg.stderr = McpStdioStderr::Log;
    cfg.connect_timeout_ms = Some(10_000);
    let c = connect_with(cfg, opts).await;
    // The server wrote far more than a pipe holds before it served: it connected, so the pipe
    // was drained.
    assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
    let echoed = tokio::time::timeout(
        Duration::from_secs(10),
        call_tool(&c, "local__echo", json!({"text": "still here"})),
    )
    .await
    .expect("the server answers")
    .unwrap();
    assert_eq!(echoed, json!("still here"));
    let stderr_lines = |all: &[String]| -> Vec<String> {
        all.iter()
            .filter(|m| m.contains("stderr: "))
            .cloned()
            .collect()
    };
    let until = Instant::now() + Duration::from_secs(10);
    while Instant::now() < until
        && !stderr_lines(&said.lock().unwrap())
            .iter()
            .any(|m| m.contains("the rest is not logged"))
    {
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    let pid = c.stdio_pid("local").expect("a process");
    c.close().await;
    assert!(gone_within(pid, 3000).await);
    let lines = stderr_lines(&said.lock().unwrap());
    // Clipped: the 1 MiB line is said in at most the bound (and the prefixes).
    assert!(lines.iter().any(|m| m.contains("EEEE")), "{}", lines.len());
    for line in &lines {
        assert!(
            line.len() <= MCP_STDIO_STDERR_LINE_MAX_BYTES + 64,
            "a stderr line of {} bytes was logged",
            line.len()
        );
        assert!(
            !line.chars().any(char::is_control),
            "a control character reached the log"
        );
    }
    // Capped: at most the bound of lines, then one note.
    let notes = lines
        .iter()
        .filter(|m| m.contains("the rest is not logged"))
        .count();
    assert_eq!(notes, 1);
    assert_eq!(lines.len(), MCP_STDIO_STDERR_MAX_LINES + 1);
}

#[tokio::test]
async fn guard_stdio_a_dropped_connection_leaves_no_process_behind() {
    // The connector's handle dropped without a close, its tools still held by a host.
    let c = connect(server(&[("STDIO_STUBBORN", "1")])).await;
    let pid = c.stdio_pid("local").unwrap();
    let tools = c.tools();
    assert!(alive(pid));
    drop(c);
    assert!(
        gone_within(pid, 3000).await,
        "the process outlived its connection"
    );
    drop(tools);

    // The transport's own last handle dropped.
    let t = transport(&[("STDIO_STUBBORN", "1")], |_| {});
    t.connect(McpProtocolMode::Legacy, None).await.unwrap();
    let pid = t.stdio_pid().unwrap();
    assert!(alive(pid));
    drop(t);
    assert!(
        gone_within(pid, 3000).await,
        "the process outlived its transport"
    );
}

#[tokio::test]
async fn guard_stdio_a_process_that_exits_mid_call_fails_the_call_and_nothing_is_sent_again() {
    let (starts, calls) = (scratch("die-starts"), scratch("die-calls"));
    let warned: Arc<Mutex<Vec<String>>> = Arc::default();
    let sink = warned.clone();
    let opts = ConnectMcpOptions {
        on_log: Some(Arc::new(move |_: &str, m: &str| {
            sink.lock().unwrap().push(m.to_string())
        })),
        ..Default::default()
    };
    let c = connect_with(
        server(&[
            ("STDIO_STARTS", &starts.display().to_string()),
            ("STDIO_CALLS", &calls.display().to_string()),
        ]),
        opts,
    )
    .await;
    assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
    let pid = c.stdio_pid("local").unwrap();
    let began = Instant::now();
    let err = call_tool(&c, "local__die", json!({})).await.unwrap_err();
    assert!(
        began.elapsed() < Duration::from_secs(10),
        "the call failed with the process, not at its deadline"
    );
    let text = err.to_string();
    assert!(text.contains("the MCP server process ended"), "{text}");
    assert!(text.contains("not sent again"), "{text}");
    assert!(gone_within(pid, 1000).await);
    // A later call fails at once: the process is not started again for it.
    let later = call_tool(&c, "local__echo", json!({"text": "x"}))
        .await
        .unwrap_err();
    assert!(later.to_string().contains("Not connected"), "{later}");
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(lines(&starts).len(), 1, "one process, never a second");
    assert_eq!(lines(&calls), vec!["die"], "the call reached a server once");
    assert!(
        warned
            .lock()
            .unwrap()
            .iter()
            .any(|m| m.contains("transport closed"))
    );
    c.close().await;
}

async fn negotiated(
    discover: Option<&str>,
    protocol: McpProtocolMode,
) -> (ConnectedMcp, usize, Duration) {
    let starts = scratch(&format!(
        "probe-{}-{}",
        discover.unwrap_or("none"),
        protocol.as_str()
    ));
    let path = starts.display().to_string();
    let mut env = vec![("STDIO_STARTS", path.as_str())];
    if let Some(d) = discover {
        env.push(("STDIO_DISCOVER", d));
    }
    let mut cfg = server(&env);
    cfg.protocol = protocol;
    cfg.connect_timeout_ms = Some(4000);
    let began = Instant::now();
    let c = connect(cfg).await;
    let took = began.elapsed();
    (c, lines(&starts).len(), took)
}

#[tokio::test]
async fn stdio_the_version_probe_runs_on_a_second_process() {
    // Without `protocol`: one process, the 2025 handshake.
    let (c, starts, _) = negotiated(None, McpProtocolMode::Legacy).await;
    assert!(c.results()[0].connected);
    assert_eq!((starts, c.protocols()[0].era.as_str()), (1, "legacy"));
    c.close().await;

    // 'auto' against a 2025 server: asked on a second process, then the handshake.
    let (c, starts, _) = negotiated(None, McpProtocolMode::Auto).await;
    assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
    assert_eq!((starts, c.protocols()[0].era.as_str()), (2, "legacy"));
    call_tool(&c, "local__echo", json!({"text": "x"}))
        .await
        .unwrap();
    c.close().await;

    // A server that never answers the probe is a 2025 one, after half the connect's budget.
    let (c, starts, took) = negotiated(Some("silent"), McpProtocolMode::Auto).await;
    assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
    assert_eq!((starts, c.protocols()[0].era.as_str()), (2, "legacy"));
    assert!(took >= Duration::from_millis(1900) && took < Duration::from_millis(3900));
    c.close().await;

    // A 2026-07-28 server: the session's process gets no handshake at all.
    let (c, starts, _) = negotiated(Some("modern"), McpProtocolMode::Auto).await;
    assert!(c.results()[0].connected, "{:?}", c.results()[0].error);
    assert_eq!((starts, c.protocols()[0].era.as_str()), (2, "modern"));
    assert_eq!(c.protocols()[0].version, "2026-07-28");
    assert_eq!(c.instructions()[0].instructions, "stdio, the modern way");
    let said = call_tool(&c, "local__echo", json!({"text": "modern"}))
        .await
        .unwrap();
    assert_eq!(said, json!("modern"));
    c.close().await;

    // 'modern' against a 2025 server fails the connect, and leaves no process.
    let (c, starts, _) = negotiated(None, McpProtocolMode::Modern).await;
    let result = &c.results()[0];
    assert!(!result.connected);
    assert!(
        result
            .error
            .as_deref()
            .unwrap()
            .contains("did not offer protocol 2026-07-28"),
        "{:?}",
        result.error
    );
    assert_eq!(starts, 1, "only the probe's process ever ran");
    c.close().await;
}
