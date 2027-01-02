//! The microphone's sound with the loudspeaker's taken out of it: WebRTC's audio processing
//! (AEC3, noise suppression, a high-pass filter; `sonora`, a Rust port of the code Chromium
//! uses), with the reference aligned first (`align`).
//!
//! Driven in steps of 10 ms at 16 kHz: for each, what the loudspeaker played in it and what the
//! microphone heard.

use std::collections::VecDeque;

use sonora::config::{EchoCanceller, HighPassFilter, NoiseSuppression};
use sonora::{AudioProcessing, Config, StreamConfig};

use super::align::{DelayEstimator, MAX_DELAY_MS};
use super::{CAPTURE_RATE, FRAME};

/// Of a delay that was found, this much is left for the canceller to find itself: it wants the
/// reference BEFORE its echo, never after.
const LEFT_MS: usize = 60;
/// Below this the canceller needs no help.
const HELP_FROM_MS: usize = 250;

#[derive(Clone, Copy, Debug)]
pub struct ProcessorOptions {
    pub echo_cancellation: bool,
    pub noise_suppression: bool,
    /// Look for a long delay and align the reference (on by default; the test switches it off to
    /// measure the canceller alone).
    pub align: bool,
}

impl Default for ProcessorOptions {
    fn default() -> Self {
        Self {
            echo_cancellation: true,
            noise_suppression: true,
            align: true,
        }
    }
}

pub struct EchoProcessor {
    apm: AudioProcessing,
    options: ProcessorOptions,
    estimator: DelayEstimator,
    /// The reference kept back by `shift` steps.
    line: VecDeque<[i16; FRAME]>,
    shift: usize,
}

impl EchoProcessor {
    pub fn new(options: ProcessorOptions) -> Self {
        let stream = StreamConfig::new(CAPTURE_RATE, 1);
        let config = Config {
            high_pass_filter: Some(HighPassFilter::default()),
            echo_canceller: options.echo_cancellation.then(EchoCanceller::default),
            noise_suppression: options.noise_suppression.then(NoiseSuppression::default),
            ..Default::default()
        };
        let apm = AudioProcessing::builder()
            .config(config)
            .capture_config(stream)
            .render_config(stream)
            .build();
        Self {
            apm,
            options,
            estimator: DelayEstimator::new(),
            line: VecDeque::new(),
            shift: 0,
        }
    }

    /// One step. `reference`: what the loudspeaker was given in it (silence when nothing plays);
    /// `capture`: what the microphone heard; `out`: that without the echo.
    pub fn process(
        &mut self,
        reference: &[i16; FRAME],
        capture: &[i16; FRAME],
        out: &mut [i16; FRAME],
    ) {
        if !self.options.echo_cancellation {
            let _ = self.apm.process_capture_i16(capture, out);
            return;
        }
        if self.options.align {
            self.estimator.push(reference, capture);
            let wanted = match self.estimator.delay_ms() {
                Some(ms) if ms >= HELP_FROM_MS => (ms - LEFT_MS) / 10,
                _ => 0,
            };
            if wanted != self.shift {
                self.shift = wanted.min(MAX_DELAY_MS / 10);
            }
        }
        self.line.push_back(*reference);
        // The step `shift` back; before there is one, silence.
        while self.line.len() > self.shift + 1 {
            self.line.pop_front();
        }
        let delayed = if self.line.len() == self.shift + 1 {
            self.line[0]
        } else {
            [0; FRAME]
        };
        let mut unused = [0i16; FRAME];
        let _ = self.apm.process_render_i16(&delayed, &mut unused);
        let _ = self.apm.process_capture_i16(capture, out);
    }

    /// The loudspeaker's delay as far as it is known (ms).
    pub fn delay_ms(&self) -> Option<usize> {
        self.estimator.delay_ms()
    }
}
