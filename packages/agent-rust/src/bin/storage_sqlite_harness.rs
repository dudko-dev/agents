//! agent-protocol's storage contract over [`SqliteStorage`]: what the contract's runner starts
//! for each scenario. The database is the file named by the first argument, else one in a
//! temporary directory that goes when the program ends.

use dudko_agent::storage::conformance::Harness;
use dudko_agent::storage::sqlite::{SqliteOptions, SqliteStorage};
use dudko_agent::storage::{Clock, Millis};
use std::path::PathBuf;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let (path, temporary) = match std::env::args_os().nth(1) {
        Some(path) => (PathBuf::from(path), None),
        None => {
            let dir = std::env::temp_dir().join(format!("dudko-storage-{}", uuid::Uuid::new_v4()));
            (dir.join("store.db"), Some(dir))
        }
    };
    let options = SqliteOptions {
        clock: Clock::manual(Millis::ZERO),
        // The scenarios say when the store is scrubbed.
        scrub_after_open: None,
        ..SqliteOptions::default()
    };
    let store = SqliteStorage::open_with(&path, options).await?;
    Harness::new(store)
        .serve("dudko-agent-sqlite", env!("CARGO_PKG_VERSION"))
        .await?;
    if let Some(dir) = temporary {
        std::fs::remove_dir_all(dir)?;
    }
    Ok(())
}
