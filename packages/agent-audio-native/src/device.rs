//! The microphone and the loudspeaker of this computer, as one engine: what is played is also
//! the echo canceller's reference, so the microphone's frames come out without it.
//!
//! One thread owns both streams (a stream is not `Send` everywhere); dropping them is what turns
//! the system's microphone indicator off. The caller never waits for the system: `start` returns
//! at once and the outcome is an event, `stop` waits `STOP_LIMIT` at most. The devices' own
//! callbacks wait for nobody and do no more than hand samples over; the echo is taken out on a
//! thread of its own. Nothing here touches the network or a file.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, MutexGuard, TryLockError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{ErrorKind, FromSample, Sample, SampleFormat, SizedSample, StreamConfig};

use crate::dsp::{
    CAPTURE_RATE, EchoProcessor, FRAME, PlayQueue, ProcessorOptions, REFERENCE_RING, Reference,
    Resampler, RingReader, RingWriter, ring,
};

/// What is to be played is kept at this rate, whatever the device's.
pub const PLAY_RATE: u32 = 48_000;
/// Frames handed to the host: 20 ms.
pub const OUT_FRAME: usize = 2 * FRAME;
/// At most this much waits to be played (two minutes): a caller that never stops cannot grow it.
const QUEUE_MAX: usize = PLAY_RATE as usize * 120;
/// A new default device is looked for this often.
const POLL: Duration = Duration::from_secs(2);
/// Between closing the streams and opening them again: some systems give a device to one.
const SETTLE: Duration = Duration::from_millis(200);
/// `stop` waits this long for the streams to close; a system that takes longer closes them
/// without the caller.
pub const STOP_LIMIT: Duration = Duration::from_millis(500);
/// How often the microphone's sound is taken up by the echo canceller.
const TAKE_UP: Duration = Duration::from_millis(5);
/// The microphone's sound that may wait for it: two seconds of pairs.
const HEARD_RING: usize = 8 * CAPTURE_RATE as usize;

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

/// What the loudspeaker's callback and the caller share.
#[derive(Default)]
struct Shared {
    play: Mutex<PlayQueue>,
    /// `stop` was called: no frame and no event comes after it.
    closed: AtomicBool,
}

impl Shared {
    fn closed(&self) -> bool {
        self.closed.load(Ordering::Acquire)
    }
}

enum Command {
    Stop,
    Rebuild,
}

enum Told<'a, S> {
    Started(&'a S),
    Changed,
    Failed(EngineError),
}

/// Wait out `SETTLE`, more requests to open anew with it. False: a stop came, or the caller is
/// gone.
fn settled(inbox: &Receiver<Command>, settle: Duration) -> bool {
    let until = Instant::now() + settle;
    loop {
        match inbox.recv_timeout(until.saturating_duration_since(Instant::now())) {
            Ok(Command::Rebuild) => {}
            Ok(Command::Stop) | Err(RecvTimeoutError::Disconnected) => return false,
            Err(RecvTimeoutError::Timeout) => return true,
        }
    }
}

/// The engine's thread: `open` the streams, open them anew when asked or when the defaults
/// `moved`, close them at a stop. Returns with them closed.
fn serve<S>(
    inbox: &Receiver<Command>,
    settle: Duration,
    mut open: impl FnMut() -> Result<S, EngineError>,
    moved: impl Fn(&S) -> bool,
    tell: impl Fn(Told<'_, S>),
) {
    let mut streams = match open() {
        Ok(streams) => streams,
        Err(error) => return tell(Told::Failed(error)),
    };
    tell(Told::Started(&streams));
    loop {
        match inbox.recv_timeout(POLL) {
            Ok(Command::Stop) | Err(RecvTimeoutError::Disconnected) => return,
            Ok(Command::Rebuild) => {}
            // A host that does not tell of a new default device is asked.
            Err(RecvTimeoutError::Timeout) => {
                if !moved(&streams) {
                    continue;
                }
            }
        }
        drop(streams);
        if !settled(inbox, settle) {
            return;
        }
        streams = match open() {
            Ok(streams) => streams,
            Err(error) => return tell(Told::Failed(error)),
        };
        tell(Told::Changed);
        tell(Told::Started(&streams));
    }
}

/// A thread that is waited for no longer than a limit.
struct Bounded {
    thread: JoinHandle<()>,
    /// Disconnected when the thread is over.
    over: Receiver<()>,
}

impl Bounded {
    fn spawn(name: &str, run: impl FnOnce() + Send + 'static) -> Result<Self, EngineError> {
        let (running, over) = mpsc::channel::<()>();
        let thread = thread::Builder::new()
            .name(name.into())
            .spawn(move || {
                let _running = running;
                run();
            })
            .map_err(|e| EngineError {
                kind: "failed",
                message: e.to_string(),
            })?;
        Ok(Self { thread, over })
    }

    /// True: it is over. Otherwise it is left to end by itself.
    fn join(self, limit: Duration) -> bool {
        if self.over.recv_timeout(limit) == Err(RecvTimeoutError::Timeout) {
            return false;
        }
        let _ = self.thread.join();
        true
    }
}

pub struct Engine {
    shared: Arc<Shared>,
    commands: Sender<Command>,
    thread: Option<Bounded>,
    /// The caller's rate → `PLAY_RATE`, kept between pieces of one sound. Never held together
    /// with the queue.
    resampler: Mutex<Option<(u32, Resampler)>>,
}

impl Engine {
    /// Begin to open the microphone and the loudspeaker; returns at once. `Event::Started` says
    /// that both run, `Event::Failed` why not.
    pub fn start(
        options: EngineOptions,
        on_frame: OnFrame,
        on_event: OnEvent,
    ) -> Result<Self, EngineError> {
        let shared = Arc::new(Shared::default());
        let (commands, inbox) = mpsc::channel();
        let on_event: OnEvent = {
            let shared = shared.clone();
            Arc::new(move |event| {
                if !shared.closed() {
                    on_event(event);
                }
            })
        };
        let thread = {
            let (shared, commands) = (shared.clone(), commands.clone());
            Bounded::spawn("dudko-agent-audio", move || {
                serve(
                    &inbox,
                    SETTLE,
                    || Streams::open(&options, &shared, &on_frame, &on_event, &commands),
                    |streams| streams.defaults_moved(&options),
                    |told| match told {
                        Told::Started(streams) => on_event(Event::Started {
                            input: streams.input_name.clone(),
                            output: streams.output_name.clone(),
                        }),
                        Told::Changed => on_event(Event::DeviceChanged),
                        Told::Failed(EngineError { kind, message }) => {
                            on_event(Event::Failed { kind, message });
                        }
                    },
                );
            })?
        };
        Ok(Self {
            shared,
            commands,
            thread: Some(thread),
            resampler: Mutex::new(None),
        })
    }

    /// Add mono samples at `rate` to what is played.
    pub fn play(&self, samples: &[i16], rate: u32) {
        if samples.is_empty() || !(8_000..=192_000).contains(&rate) {
            return;
        }
        if lock(&self.shared.play).queued() > QUEUE_MAX {
            return;
        }
        let input: Vec<f32> = samples.iter().map(|s| f32::from(*s) / 32768.0).collect();
        let sound = {
            let mut resampler = lock(&self.resampler);
            if rate == PLAY_RATE {
                *resampler = None;
                input
            } else {
                if resampler.as_ref().is_none_or(|(from, _)| *from != rate) {
                    *resampler = Some((rate, Resampler::new(rate, PLAY_RATE)));
                }
                let mut out =
                    Vec::with_capacity(input.len() * PLAY_RATE as usize / rate as usize + 64);
                if let Some((_, resampler)) = resampler.as_mut() {
                    resampler.process(&input, &mut out);
                }
                out
            }
        };
        // The queue is let go of before what it has finished with is freed.
        let spent = lock(&self.shared.play).push(sound);
        drop(spent);
    }

    /// How much of what was added since the last `silence` / `fade_out` the device was given (ms).
    pub fn played_ms(&self) -> f64 {
        lock(&self.shared.play).played() as f64 * 1000.0 / f64::from(PLAY_RATE)
    }

    /// How much still waits (ms).
    pub fn queued_ms(&self) -> f64 {
        lock(&self.shared.play).queued() as f64 * 1000.0 / f64::from(PLAY_RATE)
    }

    pub fn silence(&self) {
        *lock(&self.resampler) = None;
        let spent = lock(&self.shared.play).silence();
        drop(spent);
    }

    pub fn fade_out(&self, ms: u32) {
        *lock(&self.resampler) = None;
        let samples = ms.min(2_000) as usize * PLAY_RATE as usize / 1000;
        let spent = lock(&self.shared.play).fade_out(samples);
        drop(spent);
    }

    /// Close both streams. No frame and no event comes after this. True: they are closed; false:
    /// the system takes longer than `STOP_LIMIT`, and they close as soon as it lets them.
    pub fn stop(&mut self) -> bool {
        self.shared.closed.store(true, Ordering::Release);
        let _ = self.commands.send(Command::Stop);
        self.thread
            .take()
            .is_none_or(|thread| thread.join(STOP_LIMIT))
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
    /// After the streams: what they handed over is taken up by it.
    _canceller: Canceller,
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

        // The reference and what was heard start anew with the streams.
        let (played, reference) = ring(REFERENCE_RING);
        let (heard, pairs) = ring(HEARD_RING);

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

        let capture = Capture::new(input_config.sample_rate(), reference, heard);
        let input_stream = build_input(
            &input,
            input_config.sample_format(),
            input_config.config(),
            capture,
            on_error(commands.clone(), on_event.clone()),
        )?;
        let render = Render::new(output_config.sample_rate(), shared.clone(), played);
        let output_stream = build_output(
            &output,
            output_config.sample_format(),
            output_config.config(),
            render,
            on_error(commands.clone(), on_event.clone()),
        )?;
        let canceller = Canceller::spawn(options, pairs, shared.clone(), on_frame.clone())?;
        output_stream.play().map_err(|e| engine_error(&e))?;
        input_stream.play().map_err(|e| engine_error(&e))?;
        Ok(Self {
            input_name: name_of(&input),
            output_name: name_of(&output),
            _input: input_stream,
            _output: output_stream,
            _canceller: canceller,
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
        let mut mono = Vec::with_capacity(SCRATCH);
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
        let mut mono = Vec::with_capacity(SCRATCH);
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

/// Room in the callbacks' buffers for the longest block a device is likely to ask for, so that
/// they grow no more.
const SCRATCH: usize = 16_384;

fn to_i16(sample: f32) -> i16 {
    (sample * 32767.0).clamp(-32768.0, 32767.0) as i16
}

/// The microphone's callback: what it heard at 16 kHz, each sample with the one the loudspeaker
/// was given meanwhile.
struct Capture {
    resampler: Option<Resampler>,
    at_16k: Vec<f32>,
    played: Vec<f32>,
    reference: Reference,
    heard: RingWriter,
}

impl Capture {
    fn new(rate: u32, reference: RingReader, heard: RingWriter) -> Self {
        Self {
            resampler: (rate != CAPTURE_RATE).then(|| Resampler::new(rate, CAPTURE_RATE)),
            at_16k: Vec::with_capacity(SCRATCH),
            played: Vec::with_capacity(SCRATCH),
            reference: Reference::new(reference),
            heard,
        }
    }

    fn feed(&mut self, mono: &[f32]) {
        self.at_16k.clear();
        match self.resampler.as_mut() {
            Some(resampler) => resampler.process(mono, &mut self.at_16k),
            None => self.at_16k.extend_from_slice(mono),
        }
        self.played.clear();
        self.played.resize(self.at_16k.len(), 0.0);
        self.reference.read(&mut self.played);
        let pairs = self.at_16k.iter().zip(&self.played);
        self.heard
            .write(pairs.flat_map(|(mic, ref_)| [*mic, *ref_]));
    }
}

/// Takes the echo out of what the microphone's callback handed over, and gives the host frames.
struct Cancelling {
    pairs: RingReader,
    processor: EchoProcessor,
    shared: Arc<Shared>,
    on_frame: OnFrame,
    tap: bool,
}

impl Cancelling {
    fn new(
        options: &EngineOptions,
        pairs: RingReader,
        shared: Arc<Shared>,
        on_frame: OnFrame,
    ) -> Self {
        Self {
            pairs,
            processor: EchoProcessor::new(ProcessorOptions {
                echo_cancellation: options.echo_cancellation,
                noise_suppression: options.noise_suppression,
                align: true,
            }),
            shared,
            on_frame,
            tap: options.tap,
        }
    }

    /// Every whole frame that waits.
    fn take_up(&mut self) {
        while !self.shared.closed() && self.pairs.waiting() >= 2 * OUT_FRAME {
            let mut frame = Frame {
                processed: Vec::with_capacity(OUT_FRAME),
                raw: Vec::new(),
                reference: Vec::new(),
            };
            for _ in 0..OUT_FRAME / FRAME {
                let (mut capture, mut reference) = ([0i16; FRAME], [0i16; FRAME]);
                for (mic, played) in capture.iter_mut().zip(&mut reference) {
                    *mic = to_i16(self.pairs.take());
                    *played = to_i16(self.pairs.take());
                }
                let mut clean = [0i16; FRAME];
                self.processor.process(&reference, &capture, &mut clean);
                frame.processed.extend_from_slice(&clean);
                if self.tap {
                    frame.raw.extend_from_slice(&capture);
                    frame.reference.extend_from_slice(&reference);
                }
            }
            if !self.shared.closed() {
                (self.on_frame)(frame);
            }
        }
    }
}

/// The thread of `Cancelling`, as long as the streams.
struct Canceller {
    over: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Canceller {
    fn spawn(
        options: &EngineOptions,
        pairs: RingReader,
        shared: Arc<Shared>,
        on_frame: OnFrame,
    ) -> Result<Self, EngineError> {
        let mut cancelling = Cancelling::new(options, pairs, shared, on_frame);
        let over = Arc::new(AtomicBool::new(false));
        let thread = {
            let over = over.clone();
            thread::Builder::new()
                .name("dudko-agent-echo".into())
                .spawn(move || {
                    while !over.load(Ordering::Acquire) {
                        cancelling.take_up();
                        thread::sleep(TAKE_UP);
                    }
                })
                .map_err(|e| EngineError {
                    kind: "failed",
                    message: e.to_string(),
                })?
        };
        Ok(Self {
            over,
            thread: Some(thread),
        })
    }
}

impl Drop for Canceller {
    fn drop(&mut self) {
        self.over.store(true, Ordering::Release);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

/// The loudspeaker's callback: what waits to be played out, and a copy of it as the reference.
struct Render {
    /// `PLAY_RATE` → the device's.
    to_device: Option<Resampler>,
    /// `PLAY_RATE` → 16 kHz.
    to_reference: Resampler,
    ready: VecDeque<f32>,
    scratch: Vec<f32>,
    shared: Arc<Shared>,
    played: RingWriter,
}

/// Taken from the queue at a time: 10 ms.
const CHUNK: usize = PLAY_RATE as usize / 100;
/// The caller holds the queue for a few instructions; after this many tries it was put aside by
/// the system while it did, and the sound has a gap of one chunk.
const TRIES: usize = 2_000;

/// The next chunk, without waiting for a caller that holds the queue.
fn pull(play: &Mutex<PlayQueue>, chunk: &mut [f32]) {
    for _ in 0..TRIES {
        let mut queue = match play.try_lock() {
            Ok(queue) => queue,
            Err(TryLockError::Poisoned(poisoned)) => poisoned.into_inner(),
            Err(TryLockError::WouldBlock) => {
                std::hint::spin_loop();
                continue;
            }
        };
        queue.pull(chunk);
        return;
    }
}

impl Render {
    fn new(rate: u32, shared: Arc<Shared>, played: RingWriter) -> Self {
        Self {
            to_device: (rate != PLAY_RATE).then(|| Resampler::new(PLAY_RATE, rate)),
            to_reference: Resampler::new(PLAY_RATE, CAPTURE_RATE),
            ready: VecDeque::with_capacity(SCRATCH),
            scratch: Vec::with_capacity(SCRATCH),
            shared,
            played,
        }
    }

    fn fill(&mut self, out: &mut [f32]) {
        while self.ready.len() < out.len() {
            let mut chunk = [0f32; CHUNK];
            pull(&self.shared.play, &mut chunk);
            self.scratch.clear();
            self.to_reference.process(&chunk, &mut self.scratch);
            self.played.write(self.scratch.iter().copied());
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
    use std::sync::atomic::AtomicUsize;

    /// Streams that count themselves: how many are open now.
    struct Fake(Arc<AtomicUsize>);
    impl Fake {
        fn open(open: &Arc<AtomicUsize>) -> Self {
            open.fetch_add(1, Ordering::SeqCst);
            Self(open.clone())
        }
    }
    impl Drop for Fake {
        fn drop(&mut self) {
            self.0.fetch_sub(1, Ordering::SeqCst);
        }
    }

    /// The engine's thread on fake streams; it must be over soon after a stop.
    fn stops(before: &[Command]) {
        let open = Arc::new(AtomicUsize::new(0));
        let (commands, inbox) = mpsc::channel();
        for command in before {
            let _ = commands.send(match command {
                Command::Stop => Command::Stop,
                Command::Rebuild => Command::Rebuild,
            });
        }
        let thread = {
            let open = open.clone();
            Bounded::spawn("test", move || {
                serve(
                    &inbox,
                    Duration::from_millis(50),
                    || Ok(Fake::open(&open)),
                    |_| false,
                    |_| {},
                );
            })
            .unwrap()
        };
        // (`commands` lives on: the streams' callbacks hold one too.)
        assert!(
            thread.join(Duration::from_secs(1)),
            "the thread goes on with the microphone after a stop"
        );
        assert_eq!(open.load(Ordering::SeqCst), 0, "a stream is still open");
        drop(commands);
    }

    #[test]
    fn a_stop_that_comes_while_the_streams_are_opened_anew_is_not_lost() {
        stops(&[Command::Stop]);
        stops(&[Command::Rebuild, Command::Stop]);
        stops(&[Command::Rebuild, Command::Rebuild, Command::Stop]);
    }

    #[test]
    fn a_system_that_hangs_holds_the_caller_no_longer_than_the_limit() {
        // Opening the device takes for ever: `start` has returned, and `stop` does too.
        let (release, hang) = mpsc::channel::<()>();
        let thread = Bounded::spawn("test", move || {
            let _ = hang.recv();
        })
        .unwrap();
        let (commands, _inbox) = mpsc::channel();
        let mut engine = Engine {
            shared: Arc::new(Shared::default()),
            commands,
            thread: Some(thread),
            resampler: Mutex::new(None),
        };
        let began = Instant::now();
        assert!(!engine.stop(), "it is not closed, and says so");
        assert!(began.elapsed() < STOP_LIMIT * 3, "{:?}", began.elapsed());
        assert!(engine.shared.closed());
        drop(release);
    }

    #[test]
    fn a_start_that_fails_is_an_event() {
        let (_commands, inbox) = mpsc::channel();
        let told = Mutex::new(Vec::new());
        serve(
            &inbox,
            Duration::ZERO,
            || {
                Err::<(), _>(EngineError {
                    kind: "busy",
                    message: "held".into(),
                })
            },
            |()| false,
            |t| {
                lock(&told).push(match t {
                    Told::Failed(e) => e.kind,
                    _ => "other",
                });
            },
        );
        assert_eq!(*lock(&told), ["busy"]);
    }

    #[test]
    fn what_is_played_reaches_the_device_at_its_rate_and_the_reference_at_16k() {
        let shared = Arc::new(Shared::default());
        drop(lock(&shared.play).push(vec![0.5; PLAY_RATE as usize / 10]));
        let (played, mut reference) = ring(REFERENCE_RING);
        let mut render = Render::new(44_100, shared, played);
        let mut out = vec![0f32; 4410];
        render.fill(&mut out);
        let loud = out.iter().filter(|s| s.abs() > 0.4).count();
        assert!(
            (4200..=4410).contains(&loud),
            "{loud} of 4410 samples sound"
        );
        let reference = reference.waiting();
        assert!(
            (1500..=1800).contains(&reference),
            "{reference} reference samples for 100 ms"
        );
    }

    #[test]
    fn a_caller_that_holds_the_queue_does_not_hold_the_loudspeaker() {
        let play = Mutex::new(PlayQueue::default());
        let _held = lock(&play);
        let mut chunk = [0f32; CHUNK];
        pull(&play, &mut chunk);
        assert_eq!(chunk, [0.0; CHUNK]);
    }

    /// The microphone's callback and the canceller after it, without their threads.
    fn listening(rate: u32, tap: bool) -> (Capture, Cancelling, RingWriter, Heard) {
        let (played, reference) = ring(REFERENCE_RING);
        let (heard, pairs) = ring(HEARD_RING);
        let frames = Heard::default();
        let on_frame: OnFrame = {
            let frames = frames.clone();
            Arc::new(move |frame| lock(&frames).push(frame))
        };
        let options = EngineOptions {
            echo_cancellation: true,
            tap,
            ..Default::default()
        };
        (
            Capture::new(rate, reference, heard),
            Cancelling::new(&options, pairs, Arc::new(Shared::default()), on_frame),
            played,
            frames,
        )
    }
    type Heard = Arc<Mutex<Vec<Frame>>>;

    #[test]
    fn the_microphone_comes_out_in_20_ms_frames_at_16k() {
        let (mut capture, mut cancelling, _played, frames) = listening(48_000, true);
        // One second of the device's sound, in the pieces a device gives.
        for _ in 0..100 {
            capture.feed(&[0.1; 480]);
            cancelling.take_up();
        }
        let frames = lock(&frames);
        assert!(
            (48..=50).contains(&frames.len()),
            "{} frames for a second",
            frames.len()
        );
        assert!(frames.iter().all(|f| {
            [&f.processed, &f.raw, &f.reference].map(Vec::len) == [OUT_FRAME, OUT_FRAME, OUT_FRAME]
        }));
    }

    #[test]
    fn nothing_is_heard_after_a_stop() {
        let (mut capture, mut cancelling, _played, frames) = listening(16_000, false);
        capture.feed(&[0.1; OUT_FRAME]);
        cancelling.shared.closed.store(true, Ordering::Release);
        cancelling.take_up();
        assert!(lock(&frames).is_empty());
    }

    #[test]
    fn the_echo_goes_also_when_the_loudspeaker_ran_long_before_the_microphone() {
        // 300 ms are played before the microphone's first callback, and the echo comes 40 ms
        // after its sound: a reference that waited those 300 ms would come after its echo.
        let (mut capture, mut cancelling, mut played, frames) = listening(16_000, true);
        let mut seed = 1u32;
        let sound: Vec<f32> = (0..16_000 * 12)
            .map(|i| {
                seed ^= seed << 13;
                seed ^= seed >> 17;
                seed ^= seed << 5;
                let syllable = ((i / 2_400) % 3 != 0) as u32 as f32;
                (seed as f32 / u32::MAX as f32 - 0.5) * 0.5 * syllable
            })
            .collect();
        let (lead, delay) = (4_800, 640);
        played.write(sound[..lead].iter().copied());
        for at in (lead..sound.len() - FRAME).step_by(FRAME) {
            played.write(sound[at..at + FRAME].iter().copied());
            let echo: Vec<f32> = sound[at - delay..at - delay + FRAME]
                .iter()
                .map(|s| s * 0.5)
                .collect();
            capture.feed(&echo);
            cancelling.take_up();
        }
        let frames = lock(&frames);
        let end = &frames[frames.len() * 2 / 3..];
        let power = |of: fn(&Frame) -> &Vec<i16>| {
            end.iter()
                .flat_map(of)
                .map(|s| f64::from(*s).powi(2))
                .sum::<f64>()
                + 1.0
        };
        let db = 10.0 * (power(|f| &f.raw) / power(|f| &f.processed)).log10();
        assert!(db > 25.0, "only {db:.1} dB of the echo went");
    }
}
