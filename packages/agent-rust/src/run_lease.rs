//! `config.run_lease` (the Node core's `run-lease.ts`): one worker at a time owns a run. A
//! scale-out HOOK, not a broker: the host brings the lease (Redis, a database row, etcd -
//! anything with an atomic "take it if nobody holds it"), this file only drives it - acquire
//! before the run does anything, renew while it goes, release at the end - and enforces the
//! STRICT reading of a lost lease: once a renew says no (or fails, or does not answer before the
//! lease would have run out), the run is stopped at once and writes nothing more to
//! `persistence`. Another worker may own the run by then, and a late snapshot from this one would
//! overwrite its state.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use serde_json::Value;
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;

use crate::agent::{JournalEntry, RunJournal, RunPersistence, RunSnapshot};
use crate::error::{Error, Result};
use crate::events::AgentEvent;

pub const RUN_LEASE_DEFAULT_TTL_MS: u64 = 30_000;
pub const RUN_LEASE_MIN_TTL_MS: u64 = 1_000;
pub const RUN_LEASE_MAX_TTL_MS: u64 = 2_147_483_647;
const OWNER_MAX_CHARS: usize = 256;

/// What `acquire` and `renew` are asked with.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunLeaseOptions {
    pub owner: String,
    pub ttl_ms: u64,
}

/// The host's lease (the Node core's `IRunLease`). `acquire` / `renew` answer `true` when this
/// owner holds the run's lease for another `ttl_ms` (a renew by an owner who does not hold it
/// must answer `false`); `release` gives it up. `ttl_ms` and `owner` are read once, by
/// `create_agent`.
#[async_trait]
pub trait RunLease: Send + Sync {
    async fn acquire(&self, run_id: &str, options: &RunLeaseOptions) -> Result<bool>;
    async fn renew(&self, run_id: &str, options: &RunLeaseOptions) -> Result<bool>;
    async fn release(&self, run_id: &str, owner: &str) -> Result<()>;
    /// How long one acquire / renew holds the lease. Default 30 000; renewed every
    /// `ttl_ms / 3`. From 1 000 to 2 147 483 647 - anything else, `create_agent` refuses.
    fn ttl_ms(&self) -> Option<u64> {
        None
    }
    /// Who holds it. Default: a random id per agent (`Agent::lease_owner`). 1-256 characters.
    fn owner(&self) -> Option<String> {
        None
    }
}

/// Why a lease that was held is not any more.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RunLeaseLostReason {
    /// A renew answered `false` (or the acquire did).
    Refused,
    /// A renew (or the acquire) failed.
    Error,
    /// No renew answered before the lease ran out.
    Expired,
}

impl RunLeaseLostReason {
    pub fn as_str(self) -> &'static str {
        match self {
            RunLeaseLostReason::Refused => "refused",
            RunLeaseLostReason::Error => "error",
            RunLeaseLostReason::Expired => "expired",
        }
    }

    fn text(self) -> &'static str {
        match self {
            RunLeaseLostReason::Refused => "the lease answered false",
            RunLeaseLostReason::Error => "the lease threw",
            RunLeaseLostReason::Expired => "no renew answered before the lease ran out",
        }
    }
}

/// The error of a lease: not taken (`lost: false` - the run never started) or lost (`lost:
/// true` - the run was stopped, and nothing more was persisted).
pub(crate) fn lease_error(
    run_id: &str,
    owner: &str,
    lost: bool,
    reason: RunLeaseLostReason,
    detail: Option<&str>,
) -> Error {
    let why = match detail {
        Some(d) => format!("{}: {d}", reason.text()),
        None => reason.text().to_string(),
    };
    let message = if lost {
        format!(
            "run \"{run_id}\": the lease was lost ({why}) - another worker may own the run now; it was aborted and nothing more was persisted"
        )
    } else {
        format!(
            "run \"{run_id}\": the lease could not be acquired ({why}) - another worker may own the run; nothing ran and nothing was persisted"
        )
    };
    Error::RunLease {
        message,
        run_id: run_id.to_string(),
        owner: owner.to_string(),
        lost,
        reason: reason.as_str().to_string(),
    }
}

/// What `create_agent` keeps: the host's lease with its settings checked and filled in.
#[derive(Clone)]
pub(crate) struct ResolvedRunLease {
    pub lease: Arc<dyn RunLease>,
    pub ttl_ms: u64,
    pub owner: String,
}

/// Checked at `create_agent`: a lease that cannot work is a configuration error, not something
/// to find out at the first renew.
pub(crate) fn resolve_run_lease(
    lease: Option<&Arc<dyn RunLease>>,
) -> Result<Option<ResolvedRunLease>> {
    let Some(lease) = lease else {
        return Ok(None);
    };
    let ttl_ms = lease.ttl_ms().unwrap_or(RUN_LEASE_DEFAULT_TTL_MS);
    if !(RUN_LEASE_MIN_TTL_MS..=RUN_LEASE_MAX_TTL_MS).contains(&ttl_ms) {
        return Err(Error::Config(format!(
            "runLease.ttlMs must be a number of milliseconds from {RUN_LEASE_MIN_TTL_MS} to {RUN_LEASE_MAX_TTL_MS}, got {ttl_ms}"
        )));
    }
    let owner = lease
        .owner()
        .unwrap_or_else(|| format!("agent-{}", uuid::Uuid::new_v4()));
    if owner.trim().is_empty() || owner.encode_utf16().count() > OWNER_MAX_CHARS {
        return Err(Error::Config(format!(
            "runLease.owner must be a non-empty string of at most {OWNER_MAX_CHARS} chars"
        )));
    }
    Ok(Some(ResolvedRunLease {
        lease: lease.clone(),
        ttl_ms,
        owner,
    }))
}

type Listener = Box<dyn FnOnce(&AgentEvent) + Send>;

struct HeldState {
    lost: Option<Error>,
    /// The `lease.lost` event, kept for a listener that comes after it.
    event: Option<AgentEvent>,
    listeners: Vec<Listener>,
    stopped: bool,
}

/// A lease this run holds: renewed until `release` (or until it is dropped), cancelling `cancel`
/// the moment it is lost.
pub(crate) struct HeldRunLease {
    pub owner: String,
    run_id: String,
    lease: Arc<dyn RunLease>,
    /// Cancelled when the lease is lost.
    cancel: CancellationToken,
    /// Stops the renewing.
    stop: CancellationToken,
    state: Arc<Mutex<HeldState>>,
}

impl HeldRunLease {
    /// Set once the lease is lost: from then on nothing may be persisted.
    pub fn lost(&self) -> Option<Error> {
        self.state.lock().unwrap().lost.clone()
    }

    /// Told once, when the lease is lost (at once, if it already was).
    pub fn on_lost(&self, f: Listener) {
        let mut state = self.state.lock().unwrap();
        match state.event.clone() {
            Some(event) => {
                drop(state);
                f(&event);
            }
            None => state.listeners.push(f),
        }
    }

    /// Stop renewing. `true` the first time, while the lease is still ours to release: a lease
    /// that is lost is not, another worker may hold it now.
    fn stop_renewing(&self) -> bool {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if state.stopped {
            return false;
        }
        state.stopped = true;
        state.listeners.clear();
        self.stop.cancel();
        state.lost.is_none()
    }

    /// Stop renewing and give the lease up. Never fails: a failed release goes to `log`.
    pub async fn release(&self, log: &(dyn Fn(String) + Send + Sync)) {
        if !self.stop_renewing() {
            return;
        }
        if let Err(err) = self.lease.release(&self.run_id, &self.owner).await {
            log(format!(
                "[lease] release of run {} threw: {err}",
                self.run_id
            ));
        }
    }
}

/// A run given up on (its future dropped) never gets to `release`: the renewing stops here and
/// the lease is given up, best-effort - failing that, it runs out by itself.
impl Drop for HeldRunLease {
    fn drop(&mut self) {
        if !self.stop_renewing() {
            return;
        }
        if let Ok(runtime) = tokio::runtime::Handle::try_current() {
            let (lease, run_id, owner) =
                (self.lease.clone(), self.run_id.clone(), self.owner.clone());
            runtime.spawn(async move {
                let _ = lease.release(&run_id, &owner).await;
            });
        }
    }
}

fn lose(
    state: &Mutex<HeldState>,
    cancel: &CancellationToken,
    run_id: &str,
    owner: &str,
    reason: RunLeaseLostReason,
    detail: Option<String>,
) {
    let listener = {
        let mut s = state.lock().unwrap();
        if s.stopped || s.lost.is_some() {
            return;
        }
        s.lost = Some(lease_error(run_id, owner, true, reason, detail.as_deref()));
        s.event = Some(AgentEvent::LeaseLost {
            owner: owner.to_string(),
            reason: reason.as_str().to_string(),
            error: detail,
        });
        (std::mem::take(&mut s.listeners), s.event.clone().unwrap())
    };
    let (listeners, event) = listener;
    for f in listeners {
        f(&event);
    }
    cancel.cancel();
}

/// Take the run's lease, or fail with a lease error (`lost: false`) - before anything of the run
/// happens. Then renew it every `ttl_ms / 3` until `release` or the drop.
pub(crate) async fn hold_run_lease(
    resolved: &ResolvedRunLease,
    run_id: &str,
) -> Result<Arc<HeldRunLease>> {
    let ResolvedRunLease {
        lease,
        ttl_ms,
        owner,
    } = resolved.clone();
    let options = RunLeaseOptions {
        owner: owner.clone(),
        ttl_ms,
    };
    match lease.acquire(run_id, &options).await {
        Err(err) => {
            return Err(lease_error(
                run_id,
                &owner,
                false,
                RunLeaseLostReason::Error,
                Some(&err.to_string()),
            ));
        }
        Ok(false) => {
            return Err(lease_error(
                run_id,
                &owner,
                false,
                RunLeaseLostReason::Refused,
                None,
            ));
        }
        Ok(true) => {}
    }
    let held = Arc::new(HeldRunLease {
        owner: owner.clone(),
        run_id: run_id.to_string(),
        lease: lease.clone(),
        cancel: CancellationToken::new(),
        stop: CancellationToken::new(),
        state: Arc::new(Mutex::new(HeldState {
            lost: None,
            event: None,
            listeners: vec![],
            stopped: false,
        })),
    });
    let (state, cancel, stop, run_id) = (
        held.state.clone(),
        held.cancel.clone(),
        held.stop.clone(),
        run_id.to_string(),
    );
    let ttl = Duration::from_millis(ttl_ms);
    let every = Duration::from_millis((ttl_ms / 3).max(1));
    tokio::spawn(async move {
        // The lease runs out `ttl` after the last answer that kept it; a renew that has not
        // answered by then cannot be counted on.
        let mut expiry = Instant::now() + ttl;
        loop {
            tokio::select! {
                _ = stop.cancelled() => return,
                _ = tokio::time::sleep(every) => {}
            }
            let answer = tokio::select! {
                _ = stop.cancelled() => return,
                _ = tokio::time::sleep_until(expiry) => {
                    lose(&state, &cancel, &run_id, &owner, RunLeaseLostReason::Expired, None);
                    return;
                }
                answer = lease.renew(&run_id, &options) => answer,
            };
            if stop.is_cancelled() {
                return;
            }
            match answer {
                Err(err) => {
                    lose(
                        &state,
                        &cancel,
                        &run_id,
                        &owner,
                        RunLeaseLostReason::Error,
                        Some(err.to_string()),
                    );
                    return;
                }
                Ok(false) => {
                    lose(
                        &state,
                        &cancel,
                        &run_id,
                        &owner,
                        RunLeaseLostReason::Refused,
                        None,
                    );
                    return;
                }
                Ok(true) => expiry = Instant::now() + ttl,
            }
        }
    });
    Ok(held)
}

/// The run's persistence under its lease: once the lease is lost nothing more is written - a
/// checkpoint is dropped, a resume's record and a journal entry fail with the lease's error -
/// and every snapshot written names the owner (`leaseOwner`: a store can refuse a write of
/// anyone else - fencing).
pub(crate) struct FencedPersistence {
    pub inner: Arc<dyn RunPersistence>,
    pub held: Arc<HeldRunLease>,
}

impl FencedPersistence {
    fn stamped(&self, snapshot: &RunSnapshot) -> RunSnapshot {
        let mut s = snapshot.clone();
        s.lease_owner = Some(self.held.owner.clone());
        s
    }
}

#[async_trait]
impl RunPersistence for FencedPersistence {
    async fn on_run_start(&self, snapshot: &RunSnapshot) -> Result<()> {
        if self.held.lost().is_some() {
            return Ok(());
        }
        self.inner.on_run_start(&self.stamped(snapshot)).await
    }

    async fn on_step_complete(&self, snapshot: &RunSnapshot) -> Result<()> {
        if self.held.lost().is_some() {
            return Ok(());
        }
        self.inner.on_step_complete(&self.stamped(snapshot)).await
    }

    async fn on_run_complete(&self, snapshot: &RunSnapshot) -> Result<()> {
        if self.held.lost().is_some() {
            return Ok(());
        }
        self.inner.on_run_complete(&self.stamped(snapshot)).await
    }

    async fn on_run_park(&self, snapshot: &RunSnapshot) -> Result<()> {
        // A park not on record could not be resumed: a lost lease fails it.
        if let Some(lost) = self.held.lost() {
            return Err(lost);
        }
        self.inner.on_run_park(&self.stamped(snapshot)).await
    }

    async fn on_run_resume(&self, snapshot: &RunSnapshot) -> Result<()> {
        if let Some(lost) = self.held.lost() {
            return Err(lost);
        }
        self.inner.on_run_resume(&self.stamped(snapshot)).await
    }

    async fn load_run(&self, run_id: &str) -> Result<Option<RunSnapshot>> {
        self.inner.load_run(run_id).await
    }

    fn journal(&self) -> Option<Arc<dyn RunJournal>> {
        self.inner.journal().map(|inner| {
            Arc::new(FencedJournal {
                inner,
                held: self.held.clone(),
            }) as Arc<dyn RunJournal>
        })
    }
}

/// The journal under the run's lease: a lost lease writes nothing more.
struct FencedJournal {
    inner: Arc<dyn RunJournal>,
    held: Arc<HeldRunLease>,
}

#[async_trait]
impl RunJournal for FencedJournal {
    async fn append(&self, run_id: &str, entry: &JournalEntry) -> Result<()> {
        if let Some(lost) = self.held.lost() {
            return Err(lost);
        }
        self.inner.append(run_id, entry).await
    }

    async fn load(&self, run_id: &str) -> Result<Vec<Value>> {
        self.inner.load(run_id).await
    }
}

/// The host's lease with its settings filled in once, at `create_agent`: a core rebuilt later (a
/// refresh, a reconnect) keeps the same owner.
pub(crate) struct OwnedLease(pub ResolvedRunLease);

#[async_trait]
impl RunLease for OwnedLease {
    async fn acquire(&self, run_id: &str, options: &RunLeaseOptions) -> Result<bool> {
        self.0.lease.acquire(run_id, options).await
    }

    async fn renew(&self, run_id: &str, options: &RunLeaseOptions) -> Result<bool> {
        self.0.lease.renew(run_id, options).await
    }

    async fn release(&self, run_id: &str, owner: &str) -> Result<()> {
        self.0.lease.release(run_id, owner).await
    }

    fn ttl_ms(&self) -> Option<u64> {
        Some(self.0.ttl_ms)
    }

    fn owner(&self) -> Option<String> {
        Some(self.0.owner.clone())
    }
}

/// The fence by itself: a whole run cannot show a write after the loss (its tool calls and
/// model calls are stopped with it), so the store under the fence is driven directly.
#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::{JournalToolEntry, MemoryRunStore, RunStatus};
    use std::sync::atomic::{AtomicUsize, Ordering};

    /// Whether renews keep it, and how often it was released.
    struct Lease(bool, Arc<AtomicUsize>);

    #[async_trait]
    impl RunLease for Lease {
        async fn acquire(&self, _: &str, _: &RunLeaseOptions) -> Result<bool> {
            Ok(true)
        }
        async fn renew(&self, _: &str, _: &RunLeaseOptions) -> Result<bool> {
            Ok(self.0)
        }
        async fn release(&self, _: &str, _: &str) -> Result<()> {
            self.1.fetch_add(1, Ordering::SeqCst);
            Ok(())
        }
    }

    async fn held(keeps: bool) -> Arc<HeldRunLease> {
        held_counting(keeps, Arc::default()).await
    }

    async fn held_counting(keeps: bool, released: Arc<AtomicUsize>) -> Arc<HeldRunLease> {
        let resolved = ResolvedRunLease {
            lease: Arc::new(Lease(keeps, released)),
            ttl_ms: 1_000,
            owner: "worker-1".into(),
        };
        let held = hold_run_lease(&resolved, "run-F").await.unwrap();
        if !keeps {
            for _ in 0..200 {
                if held.lost().is_some() {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            assert!(held.lost().is_some());
        }
        held
    }

    #[tokio::test]
    async fn guard_a_dropped_hold_releases_the_lease_only_while_it_is_ours() {
        for keeps in [true, false] {
            let released = Arc::new(AtomicUsize::new(0));
            drop(held_counting(keeps, released.clone()).await);
            tokio::time::sleep(Duration::from_millis(20)).await;
            assert_eq!(released.load(Ordering::SeqCst), usize::from(keeps));
        }
    }

    fn snapshot() -> RunSnapshot {
        RunSnapshot::from_json(&serde_json::json!({
            "runId": "run-F",
            "status": "executing",
            "goal": "g",
            "plan": {"thought": "", "steps": [{"id": "s1", "description": "s"}]},
            "remaining": [{"id": "s1", "description": "s"}],
            "trace": [],
        }))
        .unwrap()
    }

    fn entry() -> JournalEntry {
        JournalEntry::Tool(JournalToolEntry {
            id: "a1:tool:1.t0".into(),
            position: "1.t0".into(),
            attempt: 1,
            at: 0,
            parent: "a1:model:1".into(),
            tool: "note".into(),
            hash: "h".into(),
            ok: true,
            model: None,
            output: None,
            error: None,
            answered: None,
        })
    }

    #[tokio::test]
    async fn guard_a_lost_lease_writes_no_journal_entry_no_resume_record_and_no_park() {
        for keeps in [true, false] {
            let store = Arc::new(MemoryRunStore::with_journal());
            let fenced = FencedPersistence {
                inner: store.clone(),
                held: held(keeps).await,
            };
            let journal = fenced.journal().unwrap();
            let appended = journal.append("run-F", &entry()).await;
            let resumed = fenced.on_run_resume(&snapshot()).await;
            // A park after the loss is not on record: it fails (the run could not park).
            let mut waiting = snapshot();
            waiting.status = RunStatus::Waiting;
            let parked = fenced.on_run_park(&waiting).await;
            if keeps {
                parked.unwrap();
                assert_eq!(store.get("run-F").unwrap()["status"], "waiting");
            } else {
                assert!(
                    matches!(parked, Err(Error::RunLease { lost: true, .. })),
                    "{parked:?}"
                );
                assert!(store.get("run-F").is_none());
            }
            let mut closing = snapshot();
            closing.status = RunStatus::Failed;
            fenced.on_run_complete(&closing).await.unwrap();
            let entries = store.run_journal().unwrap().entries("run-F");
            if keeps {
                appended.unwrap();
                resumed.unwrap();
                assert_eq!(entries.len(), 1);
                let record = store.get("run-F").unwrap();
                assert_eq!(record["status"], "failed");
                assert_eq!(record["leaseOwner"], "worker-1");
            } else {
                for err in [appended.unwrap_err(), resumed.unwrap_err()] {
                    assert!(
                        matches!(&err, Error::RunLease { lost: true, .. }),
                        "{err:?}"
                    );
                }
                assert!(entries.is_empty());
                assert!(store.get("run-F").is_none());
            }
        }
    }
}
