//! A clock that stands still while the run waits for a person (`wait-clock.ts`): a step's time
//! limit does not run out while an approval or a question is on the screen.

use crate::events::AgentEvent;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::watch;
use tokio::time::Instant;

#[derive(Debug, Default)]
struct State {
    waiting: u32,
    since: Option<Instant>,
    paused: Duration,
}

/// Counts the time a run spent waiting for people.
#[derive(Debug)]
pub struct WaitClock(Mutex<State>, watch::Sender<bool>);

impl Default for WaitClock {
    fn default() -> Self {
        WaitClock(Mutex::default(), watch::Sender::new(false))
    }
}

/// Ends a pause when dropped.
pub struct PauseGuard<'a>(&'a WaitClock);

impl Drop for PauseGuard<'_> {
    fn drop(&mut self) {
        self.0.resume()
    }
}

/// Ends a pause when dropped; holds the clock (for a wait that outlives a borrow).
pub struct OwnedPause(Arc<WaitClock>);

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
            self.1.send_replace(true);
        }
        PauseGuard(self)
    }

    /// [`WaitClock::pause`] for a holder of the clock's `Arc`.
    pub fn pause_owned(self: &Arc<Self>) -> OwnedPause {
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
            self.1.send_replace(false);
        }
    }

    /// Whether a wait is going on.
    pub fn is_paused(&self) -> bool {
        self.0.lock().unwrap().since.is_some()
    }

    /// Be told when the clock stops (`true`) and runs again (`false`): the clock's `watch`.
    pub fn watch(&self) -> watch::Receiver<bool> {
        self.1.subscribe()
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

/// Run `work` while keeping `follower` stopped whenever `leader` is (`followClock`): a step of a
/// subagent that waits for a call running under another run's clock does not run out of time
/// while that run waits for a person. Once `work` is over, `follower` runs again if it was held.
pub async fn follow_clock<F: std::future::Future>(
    follower: &Arc<WaitClock>,
    leader: &WaitClock,
    work: F,
) -> F::Output {
    let mut told = leader.watch();
    let mut held = told.borrow_and_update().then(|| follower.pause_owned());
    tokio::pin!(work);
    loop {
        tokio::select! {
            out = &mut work => return out,
            changed = told.changed() => {
                if changed.is_err() {
                    // The leader is gone: nothing will stop it again.
                    drop(held.take());
                    return work.await;
                }
                if *told.borrow_and_update() {
                    held.get_or_insert_with(|| follower.pause_owned());
                } else {
                    held = None;
                }
            }
        }
    }
}

const MAX_NESTING: usize = 64;

/// Whether an event of a run (or of a subagent of it, at any depth) says that a person started
/// or stopped being asked (`humanWaitOf`): a tool approval, an MCP elicitation or an `ask_user`
/// question. The key pairs the two events of one question - the ids of the subagents the event
/// passed through are part of it.
pub fn human_wait_of(event: &AgentEvent) -> Option<(String, bool)> {
    let mut current = event;
    let mut path = String::new();
    for _ in 0..MAX_NESTING {
        match current {
            AgentEvent::SubagentEvent { id, event, .. } => {
                path.push_str(id);
                path.push('/');
                current = &event.event;
            }
            _ => break,
        }
    }
    let (kind, id, waiting) = match current {
        AgentEvent::ToolApprovalRequested { id, .. } => ("approval", id, true),
        AgentEvent::ToolApprovalResolved { id, .. } => ("approval", id, false),
        AgentEvent::McpElicitationRequested { id, .. } => ("elicitation", id, true),
        AgentEvent::McpElicitationAnswered { id, .. } => ("elicitation", id, false),
        AgentEvent::UserQuestionAsked { id, .. } => ("question", id, true),
        AgentEvent::UserQuestionAnswered { id, .. } => ("question", id, false),
        _ => return None,
    };
    Some((format!("{path}{kind}:{id}"), waiting))
}

/// Keep a clock stopped for as long as a subagent waits for a person, going by its events
/// (`followHumanWaits`): a question that was put stops it until that same question is closed.
pub struct HumanWaits {
    clock: Arc<WaitClock>,
    open: Mutex<HashMap<String, OwnedPause>>,
}

impl HumanWaits {
    pub fn new(clock: Arc<WaitClock>) -> Self {
        HumanWaits {
            clock,
            open: Mutex::default(),
        }
    }

    /// Give it every event of the subagent, as it arrives.
    pub fn see(&self, event: &AgentEvent) {
        let Some((key, waiting)) = human_wait_of(event) else {
            return;
        };
        let mut open = self.open.lock().unwrap();
        if waiting {
            open.entry(key).or_insert_with(|| self.clock.pause_owned());
        } else {
            open.remove(&key);
        }
    }

    /// The subagent is over: any wait still counted ends here.
    pub fn end(&self) {
        self.open.lock().unwrap().clear();
    }
}

impl Drop for HumanWaits {
    fn drop(&mut self) {
        self.end();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test(start_paused = true)]
    async fn follow_clock_holds_the_follower_while_the_leader_waits() {
        let leader = Arc::new(WaitClock::new());
        let follower = Arc::new(WaitClock::new());
        let (l, f) = (leader.clone(), follower.clone());
        let work = tokio::spawn(async move {
            follow_clock(&f, &l, tokio::time::sleep(Duration::from_millis(500))).await;
        });
        tokio::task::yield_now().await;
        assert!(!follower.is_paused());
        let pause = leader.pause();
        tokio::time::sleep(Duration::from_millis(10)).await;
        assert!(follower.is_paused());
        drop(pause);
        tokio::time::sleep(Duration::from_millis(10)).await;
        assert!(!follower.is_paused());
        // Held at the start when the leader already waits, and let go when the work ends.
        let _waiting = leader.pause();
        tokio::time::sleep(Duration::from_millis(10)).await;
        assert!(follower.is_paused());
        work.await.unwrap();
        assert!(!follower.is_paused());
        let (l, f) = (leader.clone(), follower.clone());
        let late = tokio::spawn(async move {
            follow_clock(&f, &l, async {
                tokio::time::sleep(Duration::from_millis(5)).await;
            })
            .await;
        });
        tokio::time::sleep(Duration::from_millis(1)).await;
        assert!(follower.is_paused());
        late.await.unwrap();
        assert!(!follower.is_paused());
    }
}
