//! agent-protocol's storage contract over [`MemoryStorage`]: what the contract's runner starts
//! for each scenario (`packages/agent-protocol/storage`).

use dudko_agent::storage::conformance::Harness;
use dudko_agent::storage::{Clock, MemoryStorage, Millis};

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let backend = MemoryStorage::with_clock(Clock::manual(Millis::ZERO));
    Harness::new(backend)
        .serve("dudko-agent-memory", env!("CARGO_PKG_VERSION"))
        .await
}
