//! The echo canceller on a known signal: speech-like sound on the loudspeaker, the same sound
//! coming back through the microphone late, quieter and through a small room - and nobody
//! speaking. What is left of it after the canceller is the number this file is for.
//!
//! `cargo test --no-default-features --test echo -- --nocapture` prints the table.

use dudko_agent_audio::dsp::{EchoProcessor, FRAME, ProcessorOptions};

const RATE: f64 = 16_000.0;

/// A small deterministic generator (no crate for it).
struct Noise(u64);
impl Noise {
    fn next(&mut self) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) as f64 / (1u64 << 53) as f64 * 2.0 - 1.0
    }
}

/// Something like a voice: a pitch that wanders, its harmonics through moving formants, in
/// syllables with pauses between phrases, and some breath.
fn voice(seconds: f64, seed: u64) -> Vec<f64> {
    let mut noise = Noise(seed);
    let n = (seconds * RATE) as usize;
    let mut out = Vec::with_capacity(n);
    let (mut phase, mut pitch, mut env) = (0.0f64, 120.0 + (seed % 60) as f64, 0.0f64);
    let mut syllable_left = 0usize;
    let mut target = 0.0;
    let mut formant = 700.0;
    for i in 0..n {
        if syllable_left == 0 {
            // A syllable of 120-300 ms, one in five a pause.
            syllable_left = ((0.12 + 0.18 * (noise.next() * 0.5 + 0.5)) * RATE) as usize;
            target = if noise.next() > 0.6 {
                0.0
            } else {
                0.4 + 0.6 * (noise.next() * 0.5 + 0.5)
            };
            formant = 400.0 + 1800.0 * (noise.next() * 0.5 + 0.5);
            pitch *= 1.0 + 0.08 * noise.next();
            pitch = pitch.clamp(90.0, 260.0);
        }
        syllable_left -= 1;
        env += (target - env) * 0.002;
        phase += pitch / RATE;
        let mut sample = 0.0;
        for h in 1..=24 {
            let hz = pitch * h as f64;
            if hz > 7000.0 {
                break;
            }
            // A formant's bell and the voice's own slope.
            let bell = (-((hz - formant) / 500.0).powi(2)).exp()
                + 0.5 * (-((hz - 2600.0) / 700.0).powi(2)).exp();
            sample += (std::f64::consts::TAU * phase * h as f64).sin() * (0.15 + bell) / h as f64;
        }
        sample += 0.05 * noise.next();
        out.push(sample * env * 0.35);
        let _ = i;
    }
    out
}

/// The room between loudspeaker and microphone: the direct sound and a few reflections.
fn room(signal: &[f64], delay_ms: usize, gain: f64) -> Vec<f64> {
    let delay = delay_ms * 16;
    let taps = [
        (0usize, 1.0),
        (37, 0.45),
        (91, -0.3),
        (173, 0.2),
        (420, 0.12),
        (811, -0.07),
    ];
    let mut out = vec![0.0; signal.len()];
    for (offset, weight) in taps {
        let shift = delay + offset;
        for i in shift..signal.len() {
            out[i] += signal[i - shift] * weight * gain;
        }
    }
    out
}

fn to_i16(x: f64) -> i16 {
    (x * 32767.0).clamp(-32768.0, 32767.0) as i16
}

fn db(power: f64) -> f64 {
    10.0 * (power + 1e-12).log10()
}

struct Outcome {
    /// How much quieter the echo is after the canceller than before it, over the last third (dB).
    attenuation_db: f64,
    found_ms: Option<usize>,
}

/// Run `far` through the loudspeaker and `mic` (its echo, with or without somebody speaking)
/// through the canceller; the attenuation is measured on `echo` alone where `near` is silent.
fn run(far: &[f64], mic: &[f64], options: ProcessorOptions) -> (Vec<i16>, Option<usize>) {
    let mut processor = EchoProcessor::new(options);
    let mut out = Vec::with_capacity(mic.len());
    for (reference, capture) in far
        .as_chunks::<FRAME>()
        .0
        .iter()
        .zip(mic.as_chunks::<FRAME>().0)
    {
        let reference: [i16; FRAME] = std::array::from_fn(|i| to_i16(reference[i]));
        let capture: [i16; FRAME] = std::array::from_fn(|i| to_i16(capture[i]));
        let mut frame = [0i16; FRAME];
        processor.process(&reference, &capture, &mut frame);
        out.extend_from_slice(&frame);
    }
    (out, processor.delay_ms())
}

fn power_i16(x: &[i16]) -> f64 {
    x.iter()
        .map(|s| (f64::from(*s) / 32768.0).powi(2))
        .sum::<f64>()
        / x.len() as f64
}

fn power(x: &[f64]) -> f64 {
    x.iter().map(|s| s * s).sum::<f64>() / x.len() as f64
}

fn echo_only(delay_ms: usize, options: ProcessorOptions) -> Outcome {
    let far = voice(30.0, 7);
    let echo = room(&far, delay_ms, 0.5);
    let (out, found_ms) = run(&far, &echo, options);
    let from = out.len() * 2 / 3;
    Outcome {
        attenuation_db: db(power(&echo[from..out.len()])) - db(power_i16(&out[from..])),
        found_ms,
    }
}

const ALONE: ProcessorOptions = ProcessorOptions {
    echo_cancellation: true,
    noise_suppression: true,
    align: false,
};

#[test]
fn the_echo_is_taken_out_at_every_delay_a_loudspeaker_has() {
    println!("delay  canceller alone  with the reference aligned  delay found");
    for delay in [50, 150, 400, 800, 1200] {
        let alone = echo_only(delay, ALONE);
        let aligned = echo_only(delay, ProcessorOptions::default());
        println!(
            "{delay:>4} ms  {:>8.1} dB      {:>8.1} dB                {:?}",
            alone.attenuation_db, aligned.attenuation_db, aligned.found_ms
        );
        // What the addon promises, at every delay up to a slow Bluetooth loudspeaker's.
        assert!(
            aligned.attenuation_db >= 25.0,
            "{delay} ms: only {:.1} dB",
            aligned.attenuation_db
        );
        if delay >= 250 {
            let found = aligned.found_ms.expect("a long delay is found");
            assert!(found.abs_diff(delay) <= 40, "{delay} ms found as {found}");
        }
    }
}

#[test]
fn the_canceller_alone_loses_a_late_echo_which_is_why_the_reference_is_aligned() {
    // The limit as a number: without the alignment an echo 800 ms late passes almost whole.
    let alone = echo_only(800, ALONE);
    assert!(
        alone.attenuation_db < 10.0,
        "alone it took out {:.1} dB",
        alone.attenuation_db
    );
}

/// How much of somebody's voice is in `out`, over the steps in which the echo is audible and
/// they speak (no other counts: that is where a gate would be silent): the correlation of the
/// two waveforms at the lag that fits best. 1 is the voice alone, 0 nothing of it. `voice` is
/// what the same processing makes of the clean voice with nothing playing: its filters turn the
/// phase, which is no loss.
fn voice_kept(out: &[i16], voice: &[i16], echo: &[f64]) -> f64 {
    const MAX_LAG: usize = 320;
    let steps: Vec<usize> = (MAX_LAG..out.len().saturating_sub(FRAME))
        .step_by(FRAME)
        .filter(|at| {
            power_i16(&voice[*at - MAX_LAG..*at + FRAME]) > AUDIBLE
                && power(&echo[*at..*at + FRAME]) > AUDIBLE
        })
        .collect();
    assert!(
        steps.len() > 100,
        "too little speech over the echo to judge"
    );
    let mut best = 0.0f64;
    for lag in 0..=MAX_LAG {
        let (mut both, mut of_voice, mut of_out) = (0.0, 0.0, 0.0);
        for i in steps.iter().flat_map(|at| *at..*at + FRAME) {
            let (x, y) = (f64::from(voice[i - lag]), f64::from(out[i]));
            both += x * y;
            of_voice += x * x;
            of_out += y * y;
        }
        best = best.max(both / (of_voice * of_out).sqrt().max(1e-9));
    }
    best
}

/// How much quieter `out` is than the voice alone, over the same steps (dB). A gate that turns
/// everything down while the echo sounds keeps the waveform, and only this shows it.
fn voice_lost_db(out: &[i16], voice: &[i16], echo: &[f64]) -> f64 {
    let (mut of_voice, mut of_out) = (0.0, 0.0);
    for at in (0..out.len().saturating_sub(FRAME)).step_by(FRAME) {
        let steps = at..at + FRAME;
        if power_i16(&voice[steps.clone()]) > AUDIBLE && power(&echo[steps.clone()]) > AUDIBLE {
            of_voice += power_i16(&voice[steps.clone()]);
            of_out += power_i16(&out[steps]);
        }
    }
    db(of_voice) - db(of_out)
}

/// Above this (mean square) a step is heard: -50 dB.
const AUDIBLE: f64 = 1e-5;
/// The least of the voice that must be left.
const KEPT: f64 = 0.6;

/// 30 s of echo with somebody speaking over it in the last third, when the canceller has settled.
struct DoubleTalk {
    far: Vec<f64>,
    echo: Vec<f64>,
    mic: Vec<f64>,
    /// The clean voice, through the processor with nothing playing.
    voice: Vec<i16>,
    from: usize,
}

fn double_talk(delay_ms: usize) -> DoubleTalk {
    let far = voice(30.0, 7);
    let echo = room(&far, delay_ms, 0.5);
    let from = far.len() * 2 / 3;
    let near: Vec<f64> = voice(30.0, 99)
        .iter()
        .enumerate()
        .map(|(i, v)| if i >= from { v * 0.8 } else { 0.0 })
        .collect();
    let mic = echo.iter().zip(&near).map(|(e, n)| e + n).collect();
    let (voice, _) = run(&vec![0.0; far.len()], &near, ProcessorOptions::default());
    DoubleTalk {
        far,
        echo,
        mic,
        voice,
        from,
    }
}

#[test]
fn somebody_speaking_over_the_echo_is_still_heard() {
    for delay in [50, 150, 400, 800] {
        let t = double_talk(delay);
        let (out, _) = run(&t.far, &t.mic, ProcessorOptions::default());
        let kept = voice_kept(&out[t.from..], &t.voice[t.from..], &t.echo[t.from..]);
        let lost = voice_lost_db(&out[t.from..], &t.voice[t.from..], &t.echo[t.from..]);
        println!(
            "{delay:>4} ms  the voice over the echo: correlation {kept:.2} with itself, {lost:.1} dB quieter"
        );
        assert!(kept >= KEPT, "{delay} ms: only {kept:.2} of the voice");
    }
}

#[test]
fn a_gate_that_mutes_while_the_echo_sounds_is_no_canceller() {
    // What such a gate would let through: the microphone, silent wherever the echo is audible.
    // The measure above must refuse it.
    let t = double_talk(150);
    let gated: Vec<i16> = t
        .mic
        .as_chunks::<FRAME>()
        .0
        .iter()
        .zip(t.echo.as_chunks::<FRAME>().0)
        .flat_map(|(m, e)| m.map(|s| if power(e) > AUDIBLE { 0 } else { to_i16(s) }))
        .collect();
    let kept = voice_kept(&gated[t.from..], &t.voice[t.from..], &t.echo[t.from..]);
    assert!(kept < 0.1, "a gate passes: {kept:.2}");
}

#[test]
fn with_nothing_playing_a_voice_passes_as_it_is() {
    let near = voice(10.0, 5);
    let silence = vec![0.0; near.len()];
    let (out, found) = run(&silence, &near, ProcessorOptions::default());
    let from = out.len() / 2;
    let kept = db(power_i16(&out[from..])) - db(power(&near[from..out.len()]));
    assert!(kept.abs() < 3.0, "changed by {kept:.1} dB");
    assert_eq!(found, None);
}
