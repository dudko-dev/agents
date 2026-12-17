//! The gateway of agent-protocol with the conformance profile's agent (`rust:server-conformance`):
//! the model at an OpenAI-compatible base URL (model id `conformance`), a plain tool loop (no
//! planning, no synthesis), `lookup` (read-only), `write_note` (asked every time) and `ask_user`.
//!
//! ```text
//! gateway --model <OpenAI-compatible base URL> [--port <n>] [--host <ip>] [--store <dir>]
//! ```
//!
//! `--store`: the sessions, their streams and the runs in that directory ([`FileGatewayStore`]);
//! a gateway started again on it goes on where it was. Without it everything is in memory.
//!
//! A bearer token is read from the environment (`GATEWAY_TOKEN`), never from the command line.
//! Without one the gateway listens on loopback only.
//!
//! With the feature `gateway-postgres`, `GATEWAY_POSTGRES_URL` (the environment again: it may
//! carry a password) puts the sessions in a Postgres database several gateway processes share
//! ([`PostgresGatewayStore`](dudko_agent::gateway::postgres::PostgresGatewayStore)), and
//! `--lease-ttl-ms <n>` sets how long a session stays with a process that stopped renewing it.

use dudko_agent::gateway::{FileGatewayStore, Gateway, GatewayAuth, GatewayOptions, bind, serve};
use dudko_agent::{
    AgentConfig, AskUserAnswer, AskUserConfig, Planning, ProviderModelSpec, Synthesize,
    ToolApprovalConfig, ToolApprovalMode, ToolPermission, define_tool,
};
use futures::FutureExt;
use serde_json::{Value, json};
use std::sync::Arc;
use tokio_util::sync::CancellationToken;

fn flag(args: &[String], name: &str) -> Option<String> {
    args.iter()
        .position(|a| a == name)
        .and_then(|i| args.get(i + 1))
        .cloned()
}

fn text_schema(field: &str) -> Value {
    json!({
        "type": "object",
        "properties": {field: {"type": "string"}},
        "required": [field],
        "additionalProperties": false,
    })
}

fn profile(model_url: &str) -> AgentConfig {
    let mut config = AgentConfig::new(
        ProviderModelSpec::new("openai-compatible", "conformance")
            .base_url(model_url)
            .api_key("not-a-real-key"),
    );
    config.client_name = Some("agent-protocol-conformance".into());
    config.planning = Planning::Off;
    config.synthesize = Synthesize::Off;
    config.max_iterations = Some(6);
    config.max_steps_per_task = Some(6);
    let mut lookup = define_tool(
        "Look something up. Read-only.",
        text_schema("query"),
        |input, _ctx| async move {
            Ok(json!({"result": format!("found: {}", input["query"].as_str().unwrap_or(""))}))
        },
    );
    lookup.read_only = true;
    config.tools.insert("lookup".into(), lookup);
    config.tools.insert(
        "write_note".into(),
        define_tool(
            "Write a note. Changes something: a person approves every call.",
            text_schema("text"),
            |input, _ctx| async move {
                let chars = input["text"].as_str().unwrap_or("").encode_utf16().count();
                Ok(json!({"saved": true, "chars": chars}))
            },
        ),
    );
    let mut approval = ToolApprovalConfig {
        mode: ToolApprovalMode::Autopilot,
        ..Default::default()
    };
    approval
        .rules
        .insert("write_note".into(), ToolPermission::Ask);
    config.tool_approval = Some(approval);
    // The gateway answers the questions: this handler is replaced per session.
    config.ask_user = Some(AskUserConfig {
        on_question: Arc::new(|_, _| async { Ok(AskUserAnswer::Declined) }.boxed()),
        timeout_ms: None,
        max_per_run: None,
    });
    config
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(model) = flag(&args, "--model") else {
        eprintln!(
            "usage: gateway --model <OpenAI-compatible base URL> [--port <n>] [--host <ip>] [--store <dir>]"
        );
        std::process::exit(2);
    };
    let mut options = GatewayOptions::default();
    if let Some(port) = flag(&args, "--port") {
        options.port = port.parse().unwrap_or_else(|_| {
            eprintln!("--port must be a port number");
            std::process::exit(2);
        });
    }
    if let Some(host) = flag(&args, "--host") {
        options.host = host.parse().unwrap_or_else(|_| {
            eprintln!("--host must be an IP address");
            std::process::exit(2);
        });
    }
    if let Ok(token) = std::env::var("GATEWAY_TOKEN")
        && !token.is_empty()
    {
        options.auth = GatewayAuth::Bearer(vec![token]);
    }
    let listener = match bind(&options).await {
        Ok(listener) => listener,
        Err(err) => {
            eprintln!("{err}");
            std::process::exit(1);
        }
    };
    if let Ok(addr) = listener.local_addr() {
        eprintln!("listening on http://{addr}");
    }
    let mut builder = Gateway::builder(profile(&model), options);
    #[cfg(feature = "gateway-postgres")]
    if let Ok(url) = std::env::var("GATEWAY_POSTGRES_URL")
        && !url.is_empty()
    {
        use dudko_agent::gateway::postgres::{DEFAULT_LEASE_TTL_MS, PostgresGatewayStore};
        let ttl = match flag(&args, "--lease-ttl-ms") {
            Some(n) => n.parse().unwrap_or_else(|_| {
                eprintln!("--lease-ttl-ms must be a number of milliseconds");
                std::process::exit(2);
            }),
            None => DEFAULT_LEASE_TTL_MS,
        };
        match PostgresGatewayStore::connect_with(&url, ttl).await {
            Ok(store) => {
                let store = Arc::new(store);
                builder = builder
                    .rate_limiter(store.rate_limiter())
                    .shared_store(store);
            }
            Err(err) => {
                eprintln!("{err}");
                std::process::exit(1);
            }
        }
    }
    if let Some(dir) = flag(&args, "--store") {
        match FileGatewayStore::new(dir) {
            Ok(store) => builder = builder.store(Arc::new(store)),
            Err(err) => {
                eprintln!("{err}");
                std::process::exit(1);
            }
        }
    }
    let gateway = match builder.open().await {
        Ok(gateway) => gateway,
        Err(err) => {
            eprintln!("{err}");
            std::process::exit(1);
        }
    };
    // Runs until the process is ended.
    let shutdown = CancellationToken::new();
    if let Err(err) = serve(gateway, listener, shutdown).await {
        eprintln!("{err}");
        std::process::exit(1);
    }
}
