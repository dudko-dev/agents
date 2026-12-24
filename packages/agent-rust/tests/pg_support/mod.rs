//! A real Postgres for the shared store's tests: `AGENT_RUST_PG_URL` when it is set (a database
//! the tests may create databases in), else a temporary server started from the binaries of a
//! local installation (`AGENT_RUST_PG_BIN`, else the newest `/usr/lib/postgresql/<n>/bin`) on a
//! free loopback port, ended when the test process ends. Each test gets a database of its own.
//! Without either the tests are skipped, saying so - and fail on CI, where one must exist.
#![allow(dead_code)]

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

static SERVER: OnceLock<Option<String>> = OnceLock::new();
static NEXT: AtomicU32 = AtomicU32::new(0);

fn bin_dir() -> Option<PathBuf> {
    if let Ok(dir) = std::env::var("AGENT_RUST_PG_BIN") {
        return Some(PathBuf::from(dir));
    }
    let mut dirs: Vec<(u32, PathBuf)> = std::fs::read_dir("/usr/lib/postgresql")
        .ok()?
        .flatten()
        .filter_map(|e| {
            let n = e.file_name().to_str()?.parse().ok()?;
            let bin = e.path().join("bin");
            bin.join("postgres").exists().then_some((n, bin))
        })
        .collect();
    dirs.sort();
    dirs.pop().map(|(_, bin)| bin)
}

fn is_root() -> bool {
    Command::new("id")
        .arg("-u")
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim() == "0")
        .unwrap_or(false)
}

/// A command run as `postgres` when this process is root (initdb refuses root).
fn as_pg_user(program: &Path) -> Command {
    if is_root() {
        let mut c = Command::new("runuser");
        c.args(["-u", "postgres", "--"]).arg(program);
        c
    } else {
        Command::new(program)
    }
}

fn free_port() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .map(|a| a.port())
        .expect("a free port")
}

fn start() -> Option<String> {
    if let Ok(url) = std::env::var("AGENT_RUST_PG_URL")
        && !url.is_empty()
    {
        return Some(url);
    }
    let bin = bin_dir()?;
    let dir = std::env::temp_dir().join(format!(
        "agent-rust-pg-{}-{}",
        std::process::id(),
        free_port()
    ));
    std::fs::create_dir_all(&dir).ok()?;
    if is_root() {
        Command::new("chown")
            .args(["postgres:postgres"])
            .arg(&dir)
            .status()
            .ok()?;
    }
    let data = dir.join("data");
    let ok = as_pg_user(&bin.join("initdb"))
        .args(["-A", "trust", "-U", "postgres", "--no-sync", "-D"])
        .arg(&data)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .ok()?
        .success();
    if !ok {
        return None;
    }
    let port = free_port();
    // The server is ended when this test process is: a watcher in the same shell waits for this
    // process to go (`/proc`: as another user, `kill -0` could not ask) and stops the server,
    // then removes the directory.
    let script = format!(
        "\"$0\" -D \"$1\" -p {port} -h 127.0.0.1 -k '' -c fsync=off -c max_connections=200 \
         >/dev/null 2>&1 & pg=$!; parent={parent}; \
         while [ -d /proc/$parent ]; do sleep 1; done; kill -INT $pg; wait $pg; \
         rm -rf \"$2\"",
        parent = std::process::id(),
    );
    let mut cmd = if is_root() {
        let mut c = Command::new("runuser");
        c.args(["-u", "postgres", "--", "sh", "-c", &script]);
        c
    } else {
        let mut c = Command::new("sh");
        c.args(["-c", &script]);
        c
    };
    cmd.arg(bin.join("postgres"))
        .arg(&data)
        .arg(&dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let url = format!("postgres://postgres@127.0.0.1:{port}/postgres?sslmode=disable");
    for _ in 0..200 {
        if std::net::TcpStream::connect(("127.0.0.1", port)).is_ok() {
            std::thread::sleep(Duration::from_millis(200));
            return Some(url);
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    None
}

/// A fresh database's connection string, or `None` (the test is skipped; on CI it fails).
pub async fn database() -> Option<String> {
    let server = SERVER.get_or_init(start).clone();
    let Some(server) = server else {
        assert!(
            std::env::var("CI").is_err(),
            "no Postgres for the shared store's tests: set AGENT_RUST_PG_URL or install postgresql"
        );
        eprintln!("SKIPPED: no Postgres (set AGENT_RUST_PG_URL or install postgresql)");
        return None;
    };
    let name = format!(
        "t_{}_{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::SeqCst)
    );
    let (client, connection) = tokio_postgres::connect(&server, tokio_postgres::NoTls)
        .await
        .expect("connect to the test server");
    tokio::spawn(connection);
    client
        .batch_execute(&format!("CREATE DATABASE {name}"))
        .await
        .expect("create a database");
    let (base, query) = server.split_once('?').unwrap_or((&server, ""));
    let base = base.rsplit_once('/').map(|(b, _)| b).unwrap_or(base);
    Some(if query.is_empty() {
        format!("{base}/{name}")
    } else {
        format!("{base}/{name}?{query}")
    })
}

/// `server`'s URL with another user and database.
pub fn url_for(server: &str, user: &str, password: &str, database: &str) -> String {
    let (scheme, rest) = server.split_once("://").expect("a URL");
    let (place, query) = rest.split_once('?').unwrap_or((rest, ""));
    let authority = place.split('/').next().unwrap_or(place);
    let host = authority.rsplit_once('@').map_or(authority, |(_, h)| h);
    let query = if query.is_empty() {
        String::new()
    } else {
        format!("?{query}")
    };
    format!("{scheme}://{user}:{password}@{host}/{database}{query}")
}

/// A database as the Postgres storage needs it: UTF8, owned by a maintenance role, with an
/// application's role that owns nothing. `(the application's URL, the maintenance URL)`, or
/// `None` as [`database`].
pub async fn storage_database() -> Option<(String, String)> {
    let url = database().await?;
    let place = url.split_once('?').map_or(url.as_str(), |(place, _)| place);
    let tag = place.rsplit('/').next().expect("a database").to_string();
    let (client, connection) = tokio_postgres::connect(&url, tokio_postgres::NoTls)
        .await
        .expect("connect to the test database");
    tokio::spawn(connection);
    let password = uuid::Uuid::new_v4().simple().to_string();
    let (name, maint, app) = (format!("s_{tag}"), format!("m_{tag}"), format!("a_{tag}"));
    for statement in [
        format!("CREATE ROLE {maint} LOGIN PASSWORD '{password}' NOSUPERUSER NOBYPASSRLS"),
        format!("CREATE ROLE {app} LOGIN PASSWORD '{password}' NOSUPERUSER NOBYPASSRLS"),
        format!(
            "CREATE DATABASE {name} OWNER {maint} ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' \
             TEMPLATE template0"
        ),
    ] {
        client
            .batch_execute(&statement)
            .await
            .expect("set up the database");
    }
    Some((
        url_for(&url, &app, &password, &name),
        url_for(&url, &maint, &password, &name),
    ))
}
