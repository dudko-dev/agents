//! agent-protocol's storage contract over [`PostgresStorage`]: what the contract's runner starts
//! for each scenario. The database is named by the environment - `AGENT_STORAGE_PG_URL` (the
//! application's role), `AGENT_STORAGE_PG_MAINTENANCE_URL` (the role that owns the schema),
//! `AGENT_STORAGE_PG_BYTES_DIR` (the byte store) and, to keep vectors as bytes,
//! `AGENT_STORAGE_PG_VECTORS=bytes`. Each process works in a new schema, which it leaves behind:
//! the database is one a test throws away.

use dudko_agent::storage::conformance::Harness;
use dudko_agent::storage::postgres::{
    FsByteStore, PostgresOptions, PostgresStorage, VectorStorage,
};
use dudko_agent::storage::{Clock, Millis};
use std::sync::Arc;

fn var(name: &str) -> std::io::Result<String> {
    std::env::var(name).map_err(|_| std::io::Error::other(format!("{name} is not set")))
}

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let dir = var("AGENT_STORAGE_PG_BYTES_DIR")?;
    let mut options = PostgresOptions::new(Arc::new(FsByteStore::new(dir)));
    options.schema = format!("c_{}", uuid::Uuid::new_v4().simple());
    options.clock = Clock::manual(Millis::ZERO);
    let bytes = var("AGENT_STORAGE_PG_VECTORS").is_ok_and(|v| v == "bytes");
    if bytes {
        options.vectors = VectorStorage::Bytes;
    }
    let backend = PostgresStorage::open(
        &var("AGENT_STORAGE_PG_URL")?,
        &var("AGENT_STORAGE_PG_MAINTENANCE_URL")?,
        options,
    )
    .await
    .map_err(std::io::Error::other)?;
    let name = if bytes {
        "dudko-agent-postgres-bytes"
    } else {
        "dudko-agent-postgres"
    };
    Harness::new(backend)
        .serve(name, env!("CARGO_PKG_VERSION"))
        .await
}
