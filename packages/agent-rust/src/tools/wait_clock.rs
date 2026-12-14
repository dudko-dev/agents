//! A clock that stands still while the run waits for a person (`wait-clock.ts`): a step's time
//! limit does not run out while an approval or a question is on the screen.

use std::sync::Mutex;
use std::time::Duration;
use tokio::time::Instant;

#[derive(Debug, Default)]
struct State {
    waiting: u32,
    since: Option<Instant>,
    paused: Duration,
}

/// Counts the time a run spent waiting for people.
#[derive(Debug, Default)]
pub struct WaitClock(Mutex<State>);

/// Ends a pause when dropped.
pub struct PauseGuard<'a>(&'a WaitClock);

impl Drop for PauseGuard<'_> {
    fn drop(&mut self) {
        self.0.resume()
    }
}

/// Ends a pause when dropped; holds the clock (for a wait that outlives a borrow).
pub struct OwnedPause(std::sync::Arc<WaitClock>);

impl Drop for OwnedPause {
    fn drop(&mut self) {
        self.0.resume()
    }
}

impl WaitClock {
    pub fn new() -> Self {
        Self::default()
    }

    /// Stop the clock until the guard is dropped. Pauses nest.
    pub fn pause(&self) -> PauseGuard<'_> {
        let mut s = self.0.lock().unwrap();
        s.waiting += 1;
        if s.since.is_none() {
            s.since = Some(Instant::now());
        }
        PauseGuard(self)
    }

    /// [`WaitClock::pause`] for a holder of the clock's `Arc`.
    pub fn pause_owned(self: &std::sync::Arc<Self>) -> OwnedPause {
        std::mem::forget(self.pause());
        OwnedPause(self.clone())
    }

    fn resume(&self) {
        let mut s = self.0.lock().unwrap();
        s.waiting = s.waiting.saturating_sub(1);
        if s.waiting == 0
            && let Some(since) = s.since.take()
        {
            s.paused += since.elapsed();
        }
    }

    fn paused(&self) -> (Duration, bool) {
        let s = self.0.lock().unwrap();
        (
            s.paused + s.since.map(|t| t.elapsed()).unwrap_or_default(),
            s.since.is_some(),
        )
    }

    /// Resolves once `ms` milliseconds of un-paused time have passed.
    pub async fn sleep(&self, ms: u64) {
        let start = Instant::now();
        let (base, _) = self.paused();
        let limit = Duration::from_millis(ms);
        loop {
            let (paused, waiting) = self.paused();
            let active = start.elapsed().saturating_sub(paused.saturating_sub(base));
            if !waiting && active >= limit {
                return;
            }
            let left = limit.saturating_sub(active);
            let tick = if waiting {
                Duration::from_millis(25)
            } else {
                left
            };
            tokio::time::sleep(tick.max(Duration::from_millis(1))).await;
        }
    }
}
