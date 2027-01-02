//! From one sound callback to another without a lock: a ring of samples, and the echo
//! canceller's reference read from it in step with the microphone.
//!
//! The loudspeaker's callback writes what it gives the device, the microphone's reads as much as
//! it heard. Two devices have two clocks and start at two moments, so what waits in between is
//! kept short: a reference that waits is late, and one that comes after its own echo cancels
//! nothing.

use std::sync::Arc;
use std::sync::atomic::{AtomicU32, AtomicUsize, Ordering};

use super::{CAPTURE_RATE, FRAME};

/// One writer, one reader, no waiting on either side. A writer that gets a whole ring ahead
/// overwrites the oldest samples; the reader then goes on from what is still there.
struct Ring {
    /// The samples' bits; the length is a power of two.
    slots: Box<[AtomicU32]>,
    written: AtomicUsize,
}

pub struct RingWriter(Arc<Ring>);

pub struct RingReader {
    ring: Arc<Ring>,
    at: usize,
}

/// A ring of at least `samples`.
pub fn ring(samples: usize) -> (RingWriter, RingReader) {
    let ring = Arc::new(Ring {
        slots: (0..samples.next_power_of_two())
            .map(|_| AtomicU32::new(0))
            .collect(),
        written: AtomicUsize::new(0),
    });
    (RingWriter(ring.clone()), RingReader { ring, at: 0 })
}

impl RingWriter {
    pub fn write(&mut self, samples: impl IntoIterator<Item = f32>) {
        let ring = &*self.0;
        let mut at = ring.written.load(Ordering::Relaxed);
        for sample in samples {
            ring.slots[at & (ring.slots.len() - 1)].store(sample.to_bits(), Ordering::Relaxed);
            at = at.wrapping_add(1);
        }
        ring.written.store(at, Ordering::Release);
    }
}

impl RingReader {
    /// How many samples wait (at most half of the ring: older ones may be overwritten as they
    /// are read, and are given up here).
    pub fn waiting(&mut self) -> usize {
        let written = self.ring.written.load(Ordering::Acquire);
        let waiting = written.wrapping_sub(self.at);
        let most = self.ring.slots.len() / 2;
        if waiting > most {
            self.at = written.wrapping_sub(most);
            return most;
        }
        waiting
    }

    pub fn skip(&mut self, samples: usize) {
        self.at = self.at.wrapping_add(samples);
    }

    /// Of a sample that waits (`waiting`).
    pub fn take(&mut self) -> f32 {
        let slots = &self.ring.slots;
        let bits = slots[self.at & (slots.len() - 1)].load(Ordering::Relaxed);
        self.at = self.at.wrapping_add(1);
        f32::from_bits(bits)
    }
}

/// What may always wait: the callbacks do not come to the millisecond.
const LEAD: usize = CAPTURE_RATE as usize / 200;
/// The least that waited over this long is what waits for nothing.
const WINDOW: usize = CAPTURE_RATE as usize / 2;
/// More than this is no drift of a clock (a device that stood still): given up at once.
const CUT: usize = CAPTURE_RATE as usize / 20;
/// Room for two seconds: a loudspeaker that runs long before the microphone.
pub const REFERENCE_RING: usize = 4 * CAPTURE_RATE as usize;

/// The reference, read by the microphone's clock.
pub struct Reference {
    reader: RingReader,
    started: bool,
    /// The least that waited in this window, and how much of it has passed.
    low: usize,
    passed: usize,
    /// Still to be given up, one sample in each step of 10 ms: never a jump.
    excess: usize,
    last: f32,
}

impl Reference {
    pub fn new(reader: RingReader) -> Self {
        Self {
            reader,
            started: false,
            low: usize::MAX,
            passed: 0,
            excess: 0,
            last: 0.0,
        }
    }

    /// What was played while the microphone heard `out.len()` samples.
    pub fn read(&mut self, out: &mut [f32]) {
        if !self.started {
            // Played before the microphone ran: nobody will hear its echo.
            self.started = true;
            let waiting = self.reader.waiting();
            self.reader
                .skip(waiting.saturating_sub(out.len().saturating_add(LEAD)));
        }
        for step in out.chunks_mut(FRAME) {
            let mut waiting = self.reader.waiting();
            if self.excess > 0 && waiting > step.len() {
                self.reader.skip(1);
                self.excess -= 1;
                waiting -= 1;
            }
            for slot in step.iter_mut() {
                if waiting > 0 {
                    waiting -= 1;
                    self.last = self.reader.take();
                } else {
                    // Not there yet (a slower clock): the last one dies away in its place, and
                    // what comes is that much later - until the excess is given up again.
                    self.last *= 0.9;
                }
                *slot = self.last;
            }
            self.low = self.low.min(waiting);
            self.passed += step.len();
            if self.passed >= WINDOW {
                if self.low > CUT {
                    self.reader.skip(self.low - LEAD);
                    self.excess = 0;
                } else {
                    self.excess = self.low.saturating_sub(LEAD);
                }
                self.low = usize::MAX;
                self.passed = 0;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The two devices on one clock moved by hand: every sample played carries its number, so
    /// how late the reference is can be read from what comes out.
    struct Clock {
        writer: RingWriter,
        reference: Reference,
        written: u64,
        carry: f64,
    }

    struct Seen {
        /// The most the reference was behind what was played last (ms).
        lag_ms: f32,
        /// The largest step from one sample to the next (1: none was left out).
        step: f32,
    }

    impl Clock {
        fn new() -> Self {
            let (writer, reader) = ring(REFERENCE_RING);
            Self {
                writer,
                reference: Reference::new(reader),
                written: 0,
                carry: 0.0,
            }
        }

        fn play(&mut self, samples: usize) {
            let from = self.written;
            self.writer
                .write((0..samples as u64).map(|i| (from + i + 1) as f32));
            self.written += samples as u64;
        }

        /// `seconds` of both, the loudspeaker's clock `drift` faster, `block` ms at a time.
        fn run(&mut self, seconds: usize, drift: f64, block: usize) -> Seen {
            let mut seen = Seen {
                lag_ms: 0.0,
                step: 0.0,
            };
            let mut last: Option<f32> = None;
            for _ in 0..seconds * 1000 / block {
                self.carry += (16 * block) as f64 * (1.0 + drift);
                let n = self.carry as usize;
                self.carry -= n as f64;
                self.play(n);
                for _ in 0..block / 10 {
                    let mut out = [0f32; FRAME];
                    self.reference.read(&mut out);
                    for sample in out {
                        if let Some(last) = last {
                            seen.step = seen.step.max(sample - last);
                        }
                        // (One that dies away in a gap is no number.)
                        last = Some(last.map_or(sample, |last| last.max(sample)));
                    }
                }
                let behind = self.written as f32 - last.unwrap_or(0.0);
                seen.lag_ms = seen.lag_ms.max(behind / 16.0);
            }
            seen
        }
    }

    #[test]
    fn what_was_played_before_the_microphone_ran_does_not_wait() {
        for lead in [20, 250, 1500] {
            let mut clock = Clock::new();
            clock.play(lead * 16);
            let seen = clock.run(2, 0.0, 10);
            assert!(
                seen.lag_ms <= 10.0,
                "{lead} ms played first: the reference is {} ms late",
                seen.lag_ms
            );
        }
    }

    #[test]
    fn a_clock_that_drifts_is_followed_sample_by_sample() {
        // 0.1 % is ten times what two sound cards differ by: 600 ms over ten minutes.
        for drift in [0.001, -0.001] {
            for block in [10, 40] {
                let mut clock = Clock::new();
                clock.run(1, drift, block);
                let seen = clock.run(600, drift, block);
                assert!(
                    seen.lag_ms <= 20.0,
                    "{drift} in {block} ms: {} ms late",
                    seen.lag_ms
                );
                // (Two: one sample left out. A slower clock's gap is one that dies away.)
                if drift > 0.0 {
                    assert!(seen.step <= 2.0, "{drift}: a jump of {}", seen.step);
                }
            }
        }
    }

    #[test]
    fn a_loudspeaker_that_stood_still_is_caught_up_with() {
        let mut clock = Clock::new();
        clock.run(2, 0.0, 10);
        // The microphone went on for 300 ms; then all of it is played at once.
        for _ in 0..30 {
            clock.reference.read(&mut [0f32; FRAME]);
        }
        clock.play(300 * 16);
        clock.run(2, 0.0, 10);
        let after = clock.run(1, 0.0, 10);
        assert!(after.lag_ms <= 10.0, "{} ms late", after.lag_ms);
    }

    #[test]
    fn a_reference_nobody_reads_is_not_kept() {
        let (mut writer, mut reader) = ring(1000);
        writer.write((0..100_000).map(|i| i as f32));
        assert_eq!(reader.waiting(), 512);
        assert_eq!(reader.take(), 99_488.0);
    }
}
