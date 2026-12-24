//! The clock a backend stamps its rows with (`updatedAt`, `deletedAt`, `lastTouched`): the
//! system's, or one the conformance hooks move by hand.

use super::types::Millis;
use std::sync::Arc;
use std::sync::atomic::{AtomicI64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone, Debug, Default)]
pub struct Clock {
    manual: Option<Arc<AtomicI64>>,
}

impl Clock {
    /// The machine's time.
    pub fn system() -> Self {
        Self { manual: None }
    }

    /// A clock that moves only by [`Clock::set`] and [`Clock::advance`]; clones share it.
    pub fn manual(start: Millis) -> Self {
        Self {
            manual: Some(Arc::new(AtomicI64::new(start.get()))),
        }
    }

    pub fn now(&self) -> Millis {
        match &self.manual {
            Some(at) => Millis::clamped(at.load(Ordering::SeqCst)),
            None => Millis::clamped(
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX)),
            ),
        }
    }

    /// Set a manual clock; `false` for the system's, which nothing sets.
    pub fn set(&self, now: Millis) -> bool {
        match &self.manual {
            Some(at) => {
                at.store(now.get(), Ordering::SeqCst);
                true
            }
            None => false,
        }
    }

    /// Move a manual clock forward; `false` for the system's.
    pub fn advance(&self, ms: u64) -> bool {
        match &self.manual {
            Some(at) => {
                let by = i64::try_from(ms).unwrap_or(i64::MAX);
                let now = at.load(Ordering::SeqCst).saturating_add(by);
                at.store(Millis::clamped(now).get(), Ordering::SeqCst);
                true
            }
            None => false,
        }
    }
}
