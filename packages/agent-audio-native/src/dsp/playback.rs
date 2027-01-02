//! What the loudspeaker plays: a queue of mono samples at the device's rate, with a count of how
//! much of it was handed to the device, and a tail for a sound that is to die away.
//!
//! It is shared with the loudspeaker's callback, which must not wait: pieces are handed over
//! whole (nothing is copied while the queue is held), and the callback frees no memory - what it
//! has finished with is kept in `spent` for the caller to let go of.

use std::collections::VecDeque;

/// A sound of which the samples before `at` are over.
#[derive(Default)]
struct Piece {
    samples: Vec<f32>,
    at: usize,
}

impl Piece {
    fn next(&mut self) -> Option<f32> {
        let sample = self.samples.get(self.at).copied();
        self.at += usize::from(sample.is_some());
        sample
    }

    fn rest(&self) -> &[f32] {
        &self.samples[self.at..]
    }
}

/// What the caller drops once it has let go of the queue.
pub type Spent = Vec<Vec<f32>>;

#[derive(Default)]
pub struct PlayQueue {
    pieces: VecDeque<Piece>,
    queued: usize,
    /// Samples handed to the device since the last `silence` / `fade_out`.
    played: u64,
    /// A sound dying away, its ramp already applied: mixed over whatever plays next.
    tail: Piece,
    spent: Spent,
}

impl PlayQueue {
    #[must_use = "dropped once the queue is let go of"]
    pub fn push(&mut self, samples: Vec<f32>) -> Spent {
        self.queued += samples.len();
        self.pieces.push_back(Piece { samples, at: 0 });
        // Room for every piece, so that the callback allocates nothing.
        std::mem::replace(&mut self.spent, Vec::with_capacity(self.pieces.len()))
    }

    /// Fill `out` with the next samples, silence where there are none. True: something sounded.
    pub fn pull(&mut self, out: &mut [f32]) -> bool {
        let mut sounded = false;
        for slot in out.iter_mut() {
            let mut value = 0.0;
            if let Some(sample) = self.tail.next() {
                value += sample;
                sounded = true;
            }
            while let Some(piece) = self.pieces.front_mut() {
                if let Some(sample) = piece.next() {
                    value += sample;
                    self.queued -= 1;
                    self.played += 1;
                    sounded = true;
                    break;
                }
                if let Some(piece) = self.pieces.pop_front() {
                    self.spent.push(piece.samples);
                }
            }
            *slot = value.clamp(-1.0, 1.0);
        }
        sounded
    }

    /// Stop at once and forget the rest.
    #[must_use = "dropped once the queue is let go of"]
    pub fn silence(&mut self) -> Spent {
        self.end(Piece::default())
    }

    /// What sounds dies away over `samples`; what is pushed afterwards is not touched by it.
    #[must_use = "dropped once the queue is let go of"]
    pub fn fade_out(&mut self, samples: usize) -> Spent {
        let mut tail: Vec<f32> = self
            .pieces
            .iter()
            .flat_map(|piece| piece.rest())
            .take(samples)
            .enumerate()
            .map(|(i, sample)| sample * (1.0 - i as f32 / samples.max(1) as f32))
            .collect();
        // A tail still sounding goes on under the new one.
        let old = self.tail.rest();
        for (slot, old) in tail.iter_mut().zip(old) {
            *slot += old;
        }
        if old.len() > tail.len() {
            tail.extend_from_slice(&old[tail.len()..]);
        }
        self.end(Piece {
            samples: tail,
            at: 0,
        })
    }

    fn end(&mut self, tail: Piece) -> Spent {
        let mut spent = std::mem::take(&mut self.spent);
        spent.extend(self.pieces.drain(..).map(|piece| piece.samples));
        spent.push(std::mem::replace(&mut self.tail, tail).samples);
        self.queued = 0;
        self.played = 0;
        spent
    }

    pub fn played(&self) -> u64 {
        self.played
    }

    pub fn queued(&self) -> usize {
        self.queued
    }

    pub fn is_idle(&self) -> bool {
        self.queued == 0 && self.tail.rest().is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_plays_in_order_and_counts_what_the_device_took() {
        let mut q = PlayQueue::default();
        drop(q.push(vec![0.1, 0.2]));
        drop(q.push(vec![0.3]));
        let mut out = [9.0; 2];
        assert!(q.pull(&mut out));
        assert_eq!(out, [0.1, 0.2]);
        assert_eq!((q.played(), q.queued()), (2, 1));
        let mut out = [9.0; 3];
        assert!(q.pull(&mut out));
        assert_eq!(out, [0.3, 0.0, 0.0]);
        assert_eq!((q.played(), q.queued()), (3, 0));
        assert!(!q.pull(&mut out));
        // What was played is handed back to the caller, not freed by the callback.
        assert_eq!(q.push(vec![0.4]).len(), 2);
    }

    #[test]
    fn silence_stops_at_once_and_forgets_the_count() {
        let mut q = PlayQueue::default();
        drop(q.push(vec![0.5; 100]));
        q.pull(&mut [0.0; 10]);
        drop(q.silence());
        assert_eq!((q.played(), q.queued()), (0, 0));
        let mut out = [1.0; 4];
        assert!(!q.pull(&mut out));
        assert_eq!(out, [0.0; 4]);
    }

    #[test]
    fn a_fade_dies_away_and_leaves_what_comes_after_untouched() {
        let mut q = PlayQueue::default();
        drop(q.push(vec![1.0; 1000]));
        drop(q.fade_out(4));
        drop(q.push(vec![0.25; 6]));
        let mut out = [0.0; 8];
        q.pull(&mut out);
        // The tail ramps 1, .75, .5, .25 over the new sound, which is whole.
        assert_eq!(out, [1.0, 1.0, 0.75, 0.5, 0.25, 0.25, 0.0, 0.0]);
        assert_eq!(q.played(), 6);
        assert!(q.is_idle());
    }
}
