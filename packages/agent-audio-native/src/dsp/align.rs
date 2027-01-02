//! How late the loudspeaker's sound comes back through the microphone.
//!
//! WebRTC's canceller finds the delay itself, but only within about 400 ms (measured: see
//! `tests/echo.rs`). A Bluetooth loudspeaker can be later than that. This estimator looks much
//! further - the loudness of both signals in 10 ms steps, correlated over the last seconds - and
//! the processor then hands the canceller a reference delayed by most of it, so what is left is
//! inside the canceller's own reach.

use std::collections::VecDeque;

/// The longest delay looked for.
pub const MAX_DELAY_MS: usize = 2000;
const STEP_MS: usize = 10;
const MAX_LAG: usize = MAX_DELAY_MS / STEP_MS;
/// The stretch of loudness compared.
const WINDOW: usize = 400;
/// Looked at again this often (steps).
const EVERY: usize = 50;
/// The loudness curves must agree this well at the delay (Pearson's coefficient) ...
const MIN_PEAK: f32 = 0.6;
/// ... and that much better than at any delay further than `NEAR` steps from it.
const MIN_MARGIN: f32 = 0.15;
const NEAR: usize = 20;
/// And the reference must have been loud enough to tell (mean square, 16-bit).
const MIN_POWER: f32 = 2_000.0;

pub struct DelayEstimator {
    /// Log loudness per step: the reference's reaches `MAX_LAG` further back.
    reference: VecDeque<f32>,
    capture: VecDeque<f32>,
    power: VecDeque<f32>,
    since: usize,
    /// The same answer twice in a row counts.
    candidate: Option<usize>,
    delay_ms: Option<usize>,
}

impl Default for DelayEstimator {
    fn default() -> Self {
        Self::new()
    }
}

fn loudness(frame: &[i16]) -> (f32, f32) {
    let power =
        frame.iter().map(|s| f32::from(*s).powi(2)).sum::<f32>() / frame.len().max(1) as f32;
    ((power + 1.0).ln(), power)
}

impl DelayEstimator {
    pub fn new() -> Self {
        Self {
            reference: VecDeque::with_capacity(WINDOW + MAX_LAG + 1),
            capture: VecDeque::with_capacity(WINDOW + 1),
            power: VecDeque::with_capacity(WINDOW + 1),
            since: 0,
            candidate: None,
            delay_ms: None,
        }
    }

    /// One step: what was played and what the microphone heard in the same 10 ms.
    pub fn push(&mut self, reference: &[i16], capture: &[i16]) {
        let (r, power) = loudness(reference);
        self.reference.push_back(r);
        self.power.push_back(power);
        self.capture.push_back(loudness(capture).0);
        if self.reference.len() > WINDOW + MAX_LAG {
            self.reference.pop_front();
        }
        if self.capture.len() > WINDOW {
            self.capture.pop_front();
            self.power.pop_front();
        }
        self.since += 1;
        if self.since >= EVERY && self.reference.len() == WINDOW + MAX_LAG {
            self.since = 0;
            self.look();
        }
    }

    /// The delay, once it is known; it moves only when a new one was found twice.
    pub fn delay_ms(&self) -> Option<usize> {
        self.delay_ms
    }

    fn look(&mut self) {
        // Silence on the loudspeaker says nothing.
        let power = self.power.iter().sum::<f32>() / self.power.len() as f32;
        if power < MIN_POWER {
            return;
        }
        let capture: Vec<f32> = centred(self.capture.iter().copied());
        let capture_norm = capture.iter().map(|v| v * v).sum::<f32>().sqrt();
        if capture_norm < 1e-3 {
            return;
        }
        let reference: Vec<f32> = self.reference.iter().copied().collect();
        // Pearson's coefficient of the two loudness curves at every lag.
        let mut scores = [0f32; MAX_LAG + 1];
        for (lag, score) in scores.iter_mut().enumerate() {
            // The capture's window against the reference `lag` steps earlier.
            let start = MAX_LAG - lag;
            let part = centred(reference[start..start + WINDOW].iter().copied());
            let norm = part.iter().map(|v| v * v).sum::<f32>().sqrt();
            if norm > 1e-3 {
                *score = part.iter().zip(&capture).map(|(a, b)| a * b).sum::<f32>()
                    / (norm * capture_norm);
            }
        }
        let (best, peak) = scores
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.total_cmp(b.1))
            .map(|(lag, score)| (lag, *score))
            .unwrap_or((0, 0.0));
        // The next best away from the peak: a voice's loudness repeats, an echo's peak stands out.
        let other = scores
            .iter()
            .enumerate()
            .filter(|(lag, _)| lag.abs_diff(best) > NEAR)
            .map(|(_, score)| *score)
            .fold(f32::MIN, f32::max);
        if peak < MIN_PEAK || peak - other < MIN_MARGIN {
            self.candidate = None;
            return;
        }
        if self.candidate.is_some_and(|c| c.abs_diff(best) <= 2) {
            self.delay_ms = Some(best * STEP_MS);
        }
        self.candidate = Some(best);
    }
}

fn centred(values: impl Iterator<Item = f32>) -> Vec<f32> {
    let values: Vec<f32> = values.collect();
    let mean = values.iter().sum::<f32>() / values.len().max(1) as f32;
    values.into_iter().map(|v| v - mean).collect()
}
