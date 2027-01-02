//! The microphone and the loudspeaker of this computer, as one engine: what is played is also
//! the echo canceller's reference, so the microphone's frames come out without it.
//!
//! One thread owns both streams (a stream is not `Send` everywhere); dropping them is what turns
//! the system's microphone indicator off. Nothing here touches the network or a file.

use std::collections::VecDeque;
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{ErrorKind, FromSample, Sample, SampleFormat, SizedSample, StreamConfig};

use crate::dsp::{CAPTURE_RATE, EchoProcessor, FRAME, PlayQueue, ProcessorOptions, Resampler};

/// What is to be played is kept at this rate, whatever the device's.
pub const PLAY_RATE: u32 = 48_000;
/// Frames handed to the host: 20 ms.
pub const OUT_FRAME: usize = 2 * FRAME;
/// The reference may run this far ahead of the microphone before the oldest is dropped.
const REFERENCE_MAX: usize = CAPTURE_RATE as usize * 3 / 10;
const REFERENCE_KEEP: usize = CAPTURE_RATE as usize / 10;
/// At most this much waits to be played (two minutes): a caller that never stops cannot grow it.
const QUEUE_MAX: usize = PLAY_RATE as usize * 120;
const POLL: Duration = Duration::from_secs(2);

#[derive(Clone, Debug, Default)]
pub struct EngineOptions {
    pub echo_cancellation: bool,
    pub noise_suppression: bool,
    /// An id of `list_devices`; none: the system's default, followed when it changes.
    pub input: Option<String>,
    pub output: Option<String>,
    /// Hand out the raw microphone and the reference with every frame (the self-test).
    pub tap: bool,
}

#[derive(Clone, Debug)]
pub struct DeviceInfo {
    pub id: String,
    pub name: String,
    pub input: bool,
    pub output: bool,
    pub default_input: bool,
    pub default_output: bool,
}

/// 20 ms at 16 kHz.
pub struct Frame {
    pub processed: Vec<i16>,
    /// With `tap` only: the microphone as it came, and what the loudspeaker was given.
    pub raw: Vec<i16>,
    pub reference: Vec<i16>,
}

#[derive(Clone, Debug)]
pub enum Event {
    /// The streams are open (again): the devices' names.
    Started { input: String, output: String },
    /// The system moved the sound to another device; the engine follows.
    DeviceChanged,
    /// The engine cannot go on: `kind` is a word a host can show a sentence for.
    Failed { kind: &'static str, message: String },
}

pub type OnFrame = Arc<dyn Fn(Frame) + Send + Sync>;
pub type OnEvent = Arc<dyn Fn(Event) + Send + Sync>;

#[derive(Debug)]
pub struct EngineError {
    pub kind: &'static str,
    pub message: String,
}

impl std::fmt::Display for EngineError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.kind, self.message)
    }
}

impl std::error::Error for EngineError {}

fn kind_of(error: &cpal::Error) -> &'static str {
    match error.kind() {
        ErrorKind::PermissionDenied => "permission-denied",
        ErrorKind::DeviceNotAvailable => "no-device",
        ErrorKind::HostUnavailable => "no-host",
        ErrorKind::DeviceBusy => "busy",
        ErrorKind::UnsupportedConfig | ErrorKind::UnsupportedOperation => "unsupported",
        _ => "failed",
    }
}

fn engine_error(error: &cpal::Error) -> EngineError {
    EngineError {
        kind: kind_of(error),
        message: error.to_string(),
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    // A callback that panicked must not take the sound with it.
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// The devices of the system's audio host.
pub fn list_devices() -> Result<Vec<DeviceInfo>, EngineError> {
    let host = cpal::default_host();
    let id_of =
        |device: Option<cpal::Device>| device.and_then(|d| d.id().ok()).map(|id| id.to_string());
    let default_input = id_of(host.default_input_device());
    let default_output = id_of(host.default_output_device());
    let mut out = Vec::new();
    for device in host.devices().map_err(|e| engine_error(&e))? {
        let Ok(id) = device.id().map(|id| id.to_string()) else {
            continue;
        };
        let name = device
            .description()
            .map(|d| d.name().to_string())
            .unwrap_or_else(|_| id.clone());
        out.push(DeviceInfo {
            input: device.supports_input(),
            output: device.supports_output(),
            default_input: default_input.as_deref() == Some(&id),
            default_output: default_output.as_deref() == Some(&id),
            id,
            name,
        });
    }
    Ok(out)
}

/// What both callbacks and the caller share.
struct Shared {
    play: Mutex<Play>,
    /// What the loudspeaker was given, at 16 kHz, for the microphone's callback.
    reference: Mutex<Reference>,
}

struct Play {
    queue: PlayQueue,
    /// The caller's rate → `PLAY_RATE`, kept between pieces of one sound.
    resampler: Option<(u32, Resampler)>,
}

#[derive(Default)]
struct Reference {
    fifo: VecDeque<f32>,
    /// Silence the microphone was given in place of samples that had not come yet: as many are
    /// dropped when they do, so the reference never falls behind the clock.
    debt: usize,
}

impl Reference {
    fn push(&mut self, samples: &[f32]) {
        let skip = self.debt.min(samples.len());
        self.debt -= skip;
        self.fifo.extend(&samples[skip..]);
        if self.fifo.len() > REFERENCE_MAX {
            let drop = self.fifo.len() - REFERENCE_KEEP;
            self.fifo.drain(..drop);
        }
    }

    fn pop(&mut self, out: &mut [f32]) {
        for slot in out.iter_mut() {
            *slot = match self.fifo.pop_front() {
                Some(sample) => sample,
                None => {
                    self.debt = (self.debt + 1).min(REFERENCE_MAX);
                    0.0
                }
            };
        }
    }
}

enum Command {
    Stop,
    Rebuild,
}

pub struct Engine {
    shared: Arc<Shared>,
    commands: Sender<Command>,
    thread: Option<JoinHandle<()>>,
}

impl Engine {
    /// Open the microphone and the loudspeaker. Returns once both run, or with why not.
    pub fn start(
        options: EngineOptions,
        on_frame: OnFrame,
        on_event: OnEvent,
    ) -> Result<Self, EngineError> {
        let shared = Arc::new(Shared {
            play: Mutex::new(Play {
                queue: PlayQueue::default(),
                resampler: None,
            }),
            reference: Mutex::new(Reference::default()),
        });
        let (commands, inbox) = mpsc::channel();
        let (ready, started) = mpsc::channel();
        let thread = {
            let shared = shared.clone();
            let commands = commands.clone();
            thread::Builder::new()
                .name("dudko-agent-audio".into())
                .spawn(move || {
                    let build =
                        || Streams::open(&options, &shared, &on_frame, &on_event, &commands);
                    let mut streams = match build() {
                        Ok(streams) => {
                            let _ = ready.send(Ok(()));
                            streams
                        }
                        Err(error) => {
                            let _ = ready.send(Err(error));
                            return;
                        }
                    };
                    on_event(Event::Started {
                        input: streams.input_name.clone(),
                        output: streams.output_name.clone(),
                    });
                    loop {
                        let rebuild = match inbox.recv_timeout(POLL) {
                            Ok(Command::Stop) | Err(RecvTimeoutError::Disconnected) => break,
                            Ok(Command::Rebuild) => true,
                            // A host that does not tell of a new default device is asked.
                            Err(RecvTimeoutError::Timeout) => streams.defaults_moved(&options),
                        };
                        if !rebuild {
                            continue;
                        }
                        // The old streams are closed first: some systems give a device to one.
                        drop(streams);
                        thread::sleep(Duration::from_millis(200));
                        while inbox
                            .try_recv()
                            .is_ok_and(|c| matches!(c, Command::Rebuild))
                        {}
                        streams = match build() {
                            Ok(streams) => streams,
                            Err(error) => {
                                on_event(Event::Failed {
                                    kind: error.kind,
                                    message: error.message,
                                });
                                return;
                            }
                        };
                        on_event(Event::DeviceChanged);
                        on_event(Event::Started {
                            input: streams.input_name.clone(),
                            output: streams.output_name.clone(),
                        });
                    }
                    // Dropping the streams closes the microphone.
                    drop(streams);
                })
                .map_err(|e| EngineError {
                    kind: "failed",
                    message: e.to_string(),
                })?
        };
        match started.recv() {
            Ok(Ok(())) => Ok(Self {
                shared,
                commands,
                thread: Some(thread),
            }),
            Ok(Err(error)) => {
                let _ = thread.join();
                Err(error)
            }
            Err(_) => Err(EngineError {
                kind: "failed",
                message: "the audio thread ended".into(),
            }),
        }
    }

    /// Add mono samples at `rate` to what is played.
    pub fn play(&self, samples: &[i16], rate: u32) {
        if samples.is_empty() || !(8_000..=192_000).contains(&rate) {
            return;
        }
        let input: Vec<f32> = samples.iter().map(|s| f32::from(*s) / 32768.0).collect();
        let mut play = lock(&self.shared.play);
        if play.queue.queued() > QUEUE_MAX {
            return;
        }
        if rate == PLAY_RATE {
            play.resampler = None;
            play.queue.push(&input);
            return;
        }
        if play
            .resampler
            .as_ref()
            .is_none_or(|(from, _)| *from != rate)
        {
            play.resampler = Some((rate, Resampler::new(rate, PLAY_RATE)));
        }
        let mut out = Vec::with_capacity(input.len() * PLAY_RATE as usize / rate as usize + 64);
        if let Some((_, resampler)) = play.resampler.as_mut() {
            resampler.process(&input, &mut out);
        }
        play.queue.push(&out);
    }

    /// How much of what was added since the last `silence` / `fade_out` the device was given (ms).
    pub fn played_ms(&self) -> f64 {
        lock(&self.shared.play).queue.played() as f64 * 1000.0 / f64::from(PLAY_RATE)
    }

    /// How much still waits (ms).
    pub fn queued_ms(&self) -> f64 {
        lock(&self.shared.play).queue.queued() as f64 * 1000.0 / f64::from(PLAY_RATE)
    }

    pub fn silence(&self) {
        let mut play = lock(&self.shared.play);
        play.queue.silence();
        play.resampler = None;
    }

    pub fn fade_out(&self, ms: u32) {
        let mut play = lock(&self.shared.play);
        play.queue
            .fade_out(ms.min(2_000) as usize * PLAY_RATE as usize / 1000);
        play.resampler = None;
    }

    /// Close both streams; returns once they are closed.
    pub fn stop(&mut self) {
        let _ = self.commands.send(Command::Stop);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        self.stop();
    }
}

struct Streams {
    _input: cpal::Stream,
    _output: cpal::Stream,
    input_name: String,
    output_name: String,
    /// The defaults' ids when the streams were opened.
    default_input: Option<String>,
    default_output: Option<String>,
}

fn default_ids(host: &cpal::Host) -> (Option<String>, Option<String>) {
    let id_of =
        |device: Option<cpal::Device>| device.and_then(|d| d.id().ok()).map(|id| id.to_string());
    (
        id_of(host.default_input_device()),
        id_of(host.default_output_device()),
    )
}

fn pick(host: &cpal::Host, id: Option<&str>, input: bool) -> Result<cpal::Device, EngineError> {
    let missing = || EngineError {
        kind: "no-device",
        message: if input {
            "no microphone".into()
        } else {
            "no loudspeaker".into()
        },
    };
    match id {
        Some(id) => {
            let id: cpal::DeviceId = id.parse().map_err(|_| missing())?;
            host.device_by_id(&id).ok_or_else(missing)
        }
        None if input => host.default_input_device().ok_or_else(missing),
        None => host.default_output_device().ok_or_else(missing),
    }
}

fn name_of(device: &cpal::Device) -> String {
    device
        .description()
        .map(|d| d.name().to_string())
        .unwrap_or_default()
}

impl Streams {
    fn open(
        options: &EngineOptions,
        shared: &Arc<Shared>,
        on_frame: &OnFrame,
        on_event: &OnEvent,
        commands: &Sender<Command>,
    ) -> Result<Self, EngineError> {
        let host = cpal::default_host();
        let (default_input, default_output) = default_ids(&host);
        let input = pick(&host, options.input.as_deref(), true)?;
        let output = pick(&host, options.output.as_deref(), false)?;
        let input_config = input.default_input_config().map_err(|e| engine_error(&e))?;
        let output_config = output
            .default_output_config()
            .map_err(|e| engine_error(&e))?;

        // The reference starts anew with the streams.
        *lock(&shared.reference) = Reference::default();

        let on_error = |commands: Sender<Command>, on_event: OnEvent| {
            move |error: cpal::Error| match error.kind() {
                ErrorKind::Xrun | ErrorKind::RealtimeDenied => {}
                ErrorKind::DeviceChanged => on_event(Event::DeviceChanged),
                // Anything else: open the streams again, on whatever the system has now.
                _ => {
                    let _ = commands.send(Command::Rebuild);
                }
            }
        };

        let capture = Capture::new(
            options,
            input_config.sample_rate(),
            shared.clone(),
            on_frame.clone(),
        );
        let input_stream = build_input(
            &input,
            input_config.sample_format(),
            input_config.config(),
            capture,
            on_error(commands.clone(), on_event.clone()),
        )?;
        let render = Render::new(output_config.sample_rate(), shared.clone());
        let output_stream = build_output(
            &output,
            output_config.sample_format(),
            output_config.config(),
            render,
            on_error(commands.clone(), on_event.clone()),
        )?;
        output_stream.play().map_err(|e| engine_error(&e))?;
        input_stream.play().map_err(|e| engine_error(&e))?;
        Ok(Self {
            input_name: name_of(&input),
            output_name: name_of(&output),
            _input: input_stream,
            _output: output_stream,
            default_input,
            default_output,
        })
    }

    /// The system's default moved while a default is what is used.
    fn defaults_moved(&self, options: &EngineOptions) -> bool {
        let (input, output) = default_ids(&cpal::default_host());
        (options.input.is_none() && input != self.default_input)
            || (options.output.is_none() && output != self.default_output)
    }
}

const TIMEOUT: Option<Duration> = Some(Duration::from_secs(5));

fn unsupported(format: SampleFormat) -> EngineError {
    EngineError {
        kind: "unsupported",
        message: format!("sample format {format:?}"),
    }
}

fn build_input(
    device: &cpal::Device,
    format: SampleFormat,
    config: StreamConfig,
    capture: Capture,
    on_error: impl FnMut(cpal::Error) + Send + 'static,
) -> Result<cpal::Stream, EngineError> {
    fn typed<T>(
        device: &cpal::Device,
        config: StreamConfig,
        mut capture: Capture,
        on_error: impl FnMut(cpal::Error) + Send + 'static,
    ) -> Result<cpal::Stream, cpal::Error>
    where
        T: SizedSample,
        f32: FromSample<T>,
    {
        let channels = usize::from(config.channels).max(1);
        let mut mono = Vec::new();
        device.build_input_stream(
            config,
            move |data: &[T], _: &cpal::InputCallbackInfo| {
                mono.clear();
                mono.extend(data.chunks(channels).map(|frame| {
                    frame.iter().map(|s| f32::from_sample(*s)).sum::<f32>() / frame.len() as f32
                }));
                capture.feed(&mono);
            },
            on_error,
            TIMEOUT,
        )
    }
    match format {
        SampleFormat::F32 => typed::<f32>(device, config, capture, on_error),
        SampleFormat::I16 => typed::<i16>(device, config, capture, on_error),
        SampleFormat::U16 => typed::<u16>(device, config, capture, on_error),
        SampleFormat::I32 => typed::<i32>(device, config, capture, on_error),
        SampleFormat::I24 => typed::<cpal::I24>(device, config, capture, on_error),
        SampleFormat::U8 => typed::<u8>(device, config, capture, on_error),
        other => return Err(unsupported(other)),
    }
    .map_err(|e| engine_error(&e))
}

fn build_output(
    device: &cpal::Device,
    format: SampleFormat,
    config: StreamConfig,
    render: Render,
    on_error: impl FnMut(cpal::Error) + Send + 'static,
) -> Result<cpal::Stream, EngineError> {
    fn typed<T>(
        device: &cpal::Device,
        config: StreamConfig,
        mut render: Render,
        on_error: impl FnMut(cpal::Error) + Send + 'static,
    ) -> Result<cpal::Stream, cpal::Error>
    where
        T: SizedSample + FromSample<f32>,
    {
        let channels = usize::from(config.channels).max(1);
        let mut mono = Vec::new();
        device.build_output_stream(
            config,
            move |data: &mut [T], _: &cpal::OutputCallbackInfo| {
                mono.clear();
                mono.resize(data.len() / channels, 0.0);
                render.fill(&mut mono);
                for (frame, sample) in data.chunks_mut(channels).zip(&mono) {
                    frame.fill(T::from_sample(*sample));
                }
            },
            on_error,
            TIMEOUT,
        )
    }
    match format {
        SampleFormat::F32 => typed::<f32>(device, config, render, on_error),
        SampleFormat::I16 => typed::<i16>(device, config, render, on_error),
        SampleFormat::U16 => typed::<u16>(device, config, render, on_error),
        SampleFormat::I32 => typed::<i32>(device, config, render, on_error),
        SampleFormat::I24 => typed::<cpal::I24>(device, config, render, on_error),
        SampleFormat::U8 => typed::<u8>(device, config, render, on_error),
        other => return Err(unsupported(other)),
    }
    .map_err(|e| engine_error(&e))
}

fn to_i16(sample: f32) -> i16 {
    (sample * 32767.0).clamp(-32768.0, 32767.0) as i16
}

/// The microphone's side: the device's samples in, frames without the echo out.
pub(crate) struct Capture {
    resampler: Option<Resampler>,
    at_16k: Vec<f32>,
    pending: VecDeque<f32>,
    processor: EchoProcessor,
    shared: Arc<Shared>,
    on_frame: OnFrame,
    tap: bool,
    out: Frame,
}

impl Capture {
    fn new(options: &EngineOptions, rate: u32, shared: Arc<Shared>, on_frame: OnFrame) -> Self {
        Self {
            resampler: (rate != CAPTURE_RATE).then(|| Resampler::new(rate, CAPTURE_RATE)),
            at_16k: Vec::new(),
            pending: VecDeque::new(),
            processor: EchoProcessor::new(ProcessorOptions {
                echo_cancellation: options.echo_cancellation,
                noise_suppression: options.noise_suppression,
                align: true,
            }),
            shared,
            on_frame,
            tap: options.tap,
            out: Frame {
                processed: Vec::new(),
                raw: Vec::new(),
                reference: Vec::new(),
            },
        }
    }

    fn feed(&mut self, mono: &[f32]) {
        match self.resampler.as_mut() {
            Some(resampler) => {
                self.at_16k.clear();
                resampler.process(mono, &mut self.at_16k);
                self.pending.extend(&self.at_16k);
            }
            None => self.pending.extend(mono),
        }
        while self.pending.len() >= FRAME {
            let mut capture = [0i16; FRAME];
            for slot in capture.iter_mut() {
                *slot = to_i16(self.pending.pop_front().unwrap_or(0.0));
            }
            let mut played = [0f32; FRAME];
            lock(&self.shared.reference).pop(&mut played);
            let reference: [i16; FRAME] = std::array::from_fn(|i| to_i16(played[i]));
            let mut clean = [0i16; FRAME];
            self.processor.process(&reference, &capture, &mut clean);
            self.out.processed.extend_from_slice(&clean);
            if self.tap {
                self.out.raw.extend_from_slice(&capture);
                self.out.reference.extend_from_slice(&reference);
            }
            if self.out.processed.len() >= OUT_FRAME {
                let frame = std::mem::replace(
                    &mut self.out,
                    Frame {
                        processed: Vec::new(),
                        raw: Vec::new(),
                        reference: Vec::new(),
                    },
                );
                (self.on_frame)(frame);
            }
        }
    }
}

/// The loudspeaker's side: what waits to be played out, and a copy of it as the reference.
pub(crate) struct Render {
    /// `PLAY_RATE` → the device's.
    to_device: Option<Resampler>,
    /// `PLAY_RATE` → 16 kHz.
    to_reference: Resampler,
    ready: VecDeque<f32>,
    scratch: Vec<f32>,
    shared: Arc<Shared>,
}

/// Taken from the queue at a time: 10 ms.
const CHUNK: usize = PLAY_RATE as usize / 100;

impl Render {
    fn new(rate: u32, shared: Arc<Shared>) -> Self {
        Self {
            to_device: (rate != PLAY_RATE).then(|| Resampler::new(PLAY_RATE, rate)),
            to_reference: Resampler::new(PLAY_RATE, CAPTURE_RATE),
            ready: VecDeque::new(),
            scratch: Vec::new(),
            shared,
        }
    }

    fn fill(&mut self, out: &mut [f32]) {
        while self.ready.len() < out.len() {
            let mut chunk = [0f32; CHUNK];
            lock(&self.shared.play).queue.pull(&mut chunk);
            self.scratch.clear();
            self.to_reference.process(&chunk, &mut self.scratch);
            lock(&self.shared.reference).push(&self.scratch);
            match self.to_device.as_mut() {
                Some(resampler) => {
                    self.scratch.clear();
                    resampler.process(&chunk, &mut self.scratch);
                    self.ready.extend(&self.scratch);
                }
                None => self.ready.extend(chunk),
            }
        }
        for slot in out.iter_mut() {
            *slot = self.ready.pop_front().unwrap_or(0.0);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn shared() -> Arc<Shared> {
        Arc::new(Shared {
            play: Mutex::new(Play {
                queue: PlayQueue::default(),
                resampler: None,
            }),
            reference: Mutex::new(Reference::default()),
        })
    }

    #[test]
    fn the_reference_never_falls_behind_the_clock() {
        let mut reference = Reference::default();
        // The microphone asks before the loudspeaker gave anything: silence, and a debt.
        let mut out = [1.0f32; 160];
        reference.pop(&mut out);
        assert_eq!(out, [0.0; 160]);
        // What comes then is as old as that silence: it is dropped, the rest is in time.
        let samples: Vec<f32> = (0..320).map(|i| i as f32).collect();
        reference.push(&samples);
        reference.pop(&mut out);
        assert_eq!(out[0], 160.0);
    }

    #[test]
    fn a_reference_nobody_reads_does_not_grow() {
        let mut reference = Reference::default();
        for _ in 0..1000 {
            reference.push(&[0.5; 160]);
        }
        assert!(reference.fifo.len() <= REFERENCE_MAX);
    }

    #[test]
    fn what_is_played_reaches_the_device_at_its_rate_and_the_reference_at_16k() {
        let shared = shared();
        lock(&shared.play)
            .queue
            .push(&[0.5; PLAY_RATE as usize / 10]);
        let mut render = Render::new(44_100, shared.clone());
        let mut out = vec![0f32; 4410];
        render.fill(&mut out);
        let loud = out.iter().filter(|s| s.abs() > 0.4).count();
        assert!(
            (4200..=4410).contains(&loud),
            "{loud} of 4410 samples sound"
        );
        let reference = lock(&shared.reference).fifo.len();
        assert!(
            (1500..=1800).contains(&reference),
            "{reference} reference samples for 100 ms"
        );
    }

    #[test]
    fn the_microphone_comes_out_in_20_ms_frames_at_16k() {
        let frames = Arc::new(AtomicUsize::new(0));
        let sizes = Arc::new(Mutex::new(Vec::new()));
        let on_frame: OnFrame = {
            let (frames, sizes) = (frames.clone(), sizes.clone());
            Arc::new(move |frame: Frame| {
                frames.fetch_add(1, Ordering::SeqCst);
                lock(&sizes).push((
                    frame.processed.len(),
                    frame.raw.len(),
                    frame.reference.len(),
                ));
            })
        };
        let options = EngineOptions {
            echo_cancellation: true,
            tap: true,
            ..Default::default()
        };
        let mut capture = Capture::new(&options, 48_000, shared(), on_frame);
        // One second of the device's sound, in the pieces a device gives.
        for _ in 0..100 {
            capture.feed(&[0.1; 480]);
        }
        let n = frames.load(Ordering::SeqCst);
        assert!((48..=50).contains(&n), "{n} frames for a second");
        assert!(
            lock(&sizes)
                .iter()
                .all(|s| *s == (OUT_FRAME, OUT_FRAME, OUT_FRAME))
        );
    }
}
