//! What the loudspeaker plays: a queue of mono samples at the device's rate, with a count of how
//! much of it was handed to the device, and a tail for a sound that is to die away.

use std::collections::VecDeque;

#[derive(Default)]
pub struct PlayQueue {
    queue: VecDeque<f32>,
    /// Samples of `queue` handed to the device since the last `silence` / `fade_out`.
    played: u64,
    /// A sound dying away, its ramp already applied: mixed over whatever plays next.
    tail: VecDeque<f32>,
}

impl PlayQueue {
    pub fn push(&mut self, samples: &[f32]) {
        self.queue.extend(samples.iter().copied());
    }

    /// Fill `out` with the next samples, silence where there are none. True: something sounded.
    pub fn pull(&mut self, out: &mut [f32]) -> bool {
        let mut sounded = false;
        for slot in out.iter_mut() {
            let mut value = 0.0;
            if let Some(sample) = self.tail.pop_front() {
                value += sample;
                sounded = true;
            }
            if let Some(sample) = self.queue.pop_front() {
                value += sample;
                self.played += 1;
                sounded = true;
            }
            *slot = value.clamp(-1.0, 1.0);
        }
        sounded
    }

    /// Stop at once and forget the rest.
    pub fn silence(&mut self) {
        self.queue.clear();
        self.tail.clear();
        self.played = 0;
    }

    /// What sounds dies away over `samples`; what is pushed afterwards is not touched by it.
    pub fn fade_out(&mut self, samples: usize) {
        let n = samples.min(self.queue.len());
        let mut tail: VecDeque<f32> = self
            .queue
            .drain(..n)
            .enumerate()
            .map(|(i, sample)| sample * (1.0 - i as f32 / samples.max(1) as f32))
            .collect();
        // A tail still sounding goes on under the new one.
        for (slot, old) in tail.iter_mut().zip(self.tail.iter()) {
            *slot += old;
        }
        if self.tail.len() > tail.len() {
            tail.extend(self.tail.iter().skip(tail.len()).copied());
        }
        self.tail = tail;
        self.queue.clear();
        self.played = 0;
    }

    pub fn played(&self) -> u64 {
        self.played
    }

    pub fn queued(&self) -> usize {
        self.queue.len()
    }

    pub fn is_idle(&self) -> bool {
        self.queue.is_empty() && self.tail.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_plays_in_order_and_counts_what_the_device_took() {
        let mut q = PlayQueue::default();
        q.push(&[0.1, 0.2, 0.3]);
        let mut out = [9.0; 2];
        assert!(q.pull(&mut out));
        assert_eq!(out, [0.1, 0.2]);
        assert_eq!(q.played(), 2);
        let mut out = [9.0; 3];
        assert!(q.pull(&mut out));
        assert_eq!(out, [0.3, 0.0, 0.0]);
        assert_eq!(q.played(), 3);
        assert!(!q.pull(&mut out));
    }

    #[test]
    fn silence_stops_at_once_and_forgets_the_count() {
        let mut q = PlayQueue::default();
        q.push(&[0.5; 100]);
        q.pull(&mut [0.0; 10]);
        q.silence();
        assert_eq!((q.played(), q.queued()), (0, 0));
        let mut out = [1.0; 4];
        assert!(!q.pull(&mut out));
        assert_eq!(out, [0.0; 4]);
    }

    #[test]
    fn a_fade_dies_away_and_leaves_what_comes_after_untouched() {
        let mut q = PlayQueue::default();
        q.push(&[1.0; 1000]);
        q.fade_out(4);
        q.push(&[0.25; 6]);
        let mut out = [0.0; 8];
        q.pull(&mut out);
        // The tail ramps 1, .75, .5, .25 over the new sound, which is whole.
        assert_eq!(out, [1.0, 1.0, 0.75, 0.5, 0.25, 0.25, 0.0, 0.0]);
        assert_eq!(q.played(), 6);
        assert!(q.is_idle());
    }
}
