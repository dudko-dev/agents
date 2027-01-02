//! A streaming resampler for one channel: a windowed sinc, its cutoff at the lower of the two
//! rates. Pieces of any length go in, and what comes out joined is the whole signal - no click
//! where two pieces meet.

use std::f64::consts::PI;

/// Taps on each side of the centre.
const HALF: usize = 16;
/// Phases the kernel is tabulated at.
const PHASES: usize = 128;

pub struct Resampler {
    /// Input samples per output sample.
    step: f64,
    /// The next output's place in `history`, counted from its start.
    at: f64,
    history: Vec<f32>,
    /// `PHASES + 1` rows of `2 * HALF` taps.
    kernel: Vec<f32>,
}

impl Resampler {
    pub fn new(from: u32, to: u32) -> Self {
        let step = f64::from(from) / f64::from(to);
        // Below the lower Nyquist, with room for the window's slope.
        let cutoff = (1.0 / step).min(1.0) * 0.92;
        let mut kernel = Vec::with_capacity((PHASES + 1) * 2 * HALF);
        for phase in 0..=PHASES {
            let frac = phase as f64 / PHASES as f64;
            let mut row = [0f64; 2 * HALF];
            let mut sum = 0.0;
            for (tap, value) in row.iter_mut().enumerate() {
                let x = tap as f64 - (HALF as f64 - 1.0) - frac;
                let sinc = if x.abs() < 1e-9 {
                    1.0
                } else {
                    (PI * cutoff * x).sin() / (PI * cutoff * x)
                };
                // Blackman: side lobes under -58 dB.
                let w = (x / HALF as f64).clamp(-1.0, 1.0);
                let window = 0.42 + 0.5 * (PI * w).cos() + 0.08 * (2.0 * PI * w).cos();
                *value = cutoff * sinc * window;
                sum += *value;
            }
            kernel.extend(row.iter().map(|v| (*v / sum) as f32));
        }
        Self {
            step,
            at: HALF as f64,
            history: vec![0.0; 2 * HALF],
            kernel,
        }
    }

    /// Resample `input`, adding to `out`.
    pub fn process(&mut self, input: &[f32], out: &mut Vec<f32>) {
        if (self.step - 1.0).abs() < 1e-12 {
            out.extend_from_slice(input);
            return;
        }
        self.history.extend_from_slice(input);
        // An output at `at` reads `history[floor(at) - HALF + 1 ..= floor(at) + HALF]`.
        while (self.at.floor() as usize) + HALF < self.history.len() {
            let base = self.at.floor() as usize;
            let frac = self.at - base as f64;
            let phase = (frac * PHASES as f64).round() as usize;
            let row = &self.kernel[phase * 2 * HALF..(phase + 1) * 2 * HALF];
            let taps = &self.history[base + 1 - HALF..base + 1 + HALF];
            out.push(row.iter().zip(taps).map(|(k, s)| k * s).sum());
            self.at += self.step;
        }
        // Keep what the next output still reads.
        let keep_from = (self.at.floor() as usize).saturating_sub(HALF);
        if keep_from > 0 {
            self.history.drain(..keep_from);
            self.at -= keep_from as f64;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(rate: u32, hz: f64, n: usize) -> Vec<f32> {
        (0..n)
            .map(|i| (2.0 * PI * hz * i as f64 / f64::from(rate)).sin() as f32 * 0.5)
            .collect()
    }

    fn rms(x: &[f32]) -> f64 {
        (x.iter().map(|v| f64::from(*v).powi(2)).sum::<f64>() / x.len() as f64).sqrt()
    }

    #[test]
    fn a_tone_keeps_its_level_and_length_at_every_pair_of_rates() {
        for (from, to) in [
            (48_000, 16_000),
            (44_100, 16_000),
            (16_000, 48_000),
            (24_000, 44_100),
        ] {
            let input = tone(from, 440.0, from as usize);
            let mut out = Vec::new();
            let mut r = Resampler::new(from, to);
            // In uneven pieces, as a device hands them over.
            for piece in input.chunks(441) {
                r.process(piece, &mut out);
            }
            let expected = to as usize;
            assert!(
                out.len().abs_diff(expected) <= 2 * HALF + 2,
                "{from}->{to}: {}",
                out.len()
            );
            let level = rms(&out[to as usize / 10..]);
            assert!(
                (level - rms(&input)).abs() < 0.01,
                "{from}->{to}: level {level}"
            );
        }
    }

    #[test]
    fn what_is_above_the_new_nyquist_is_taken_out() {
        let input = tone(48_000, 11_000.0, 48_000);
        let mut out = Vec::new();
        Resampler::new(48_000, 16_000).process(&input, &mut out);
        assert!(rms(&out[1600..]) < 0.003, "aliased: {}", rms(&out[1600..]));
    }

    #[test]
    fn pieces_join_without_a_click() {
        let input = tone(44_100, 300.0, 44_100);
        let (mut whole, mut pieces) = (Vec::new(), Vec::new());
        Resampler::new(44_100, 16_000).process(&input, &mut whole);
        let mut r = Resampler::new(44_100, 16_000);
        for piece in input.chunks(97) {
            r.process(piece, &mut pieces);
        }
        let n = whole.len().min(pieces.len());
        assert!(n > 15_000);
        for i in 0..n {
            assert!((whole[i] - pieces[i]).abs() < 1e-5, "sample {i}");
        }
    }
}
