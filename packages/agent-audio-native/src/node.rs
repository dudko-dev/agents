//! The Node-API surface: what the extension host calls.
//!
//! Sound crosses as bytes: 16-bit little-endian mono PCM. A frame is 20 ms at 16 kHz (640
//! bytes); with `tap` it is three of them one after another - without the echo, as the
//! microphone gave it, and what the loudspeaker was given.

use std::sync::Arc;

use napi::bindgen_prelude::{Buffer, Function};
use napi::threadsafe_function::ThreadsafeFunctionCallMode;
use napi_derive::napi;

use crate::device::{self, Engine, EngineOptions, Event, Frame};

#[napi(object)]
pub struct AudioDevice {
    pub id: String,
    pub name: String,
    pub input: bool,
    pub output: bool,
    pub default_input: bool,
    pub default_output: bool,
}

#[napi(object)]
pub struct StartOptions {
    /// Take the loudspeaker's sound out of the microphone's. Default true.
    pub echo_cancellation: Option<bool>,
    /// Default true.
    pub noise_suppression: Option<bool>,
    /// A device's id of `listDevices`; none: the system's default, followed when it changes.
    pub input: Option<String>,
    pub output: Option<String>,
    /// Frames carry the raw microphone and the reference too (the self-test).
    pub tap: Option<bool>,
}

#[napi(object)]
pub struct AudioEvent {
    /// `started` | `device-changed` | `failed`.
    pub r#type: String,
    pub input: Option<String>,
    pub output: Option<String>,
    /// With `failed`: `permission-denied` | `no-device` | `no-host` | `busy` | `unsupported` |
    /// `failed`.
    pub kind: Option<String>,
    pub message: Option<String>,
}

fn reason(error: device::EngineError) -> napi::Error {
    napi::Error::new(
        napi::Status::GenericFailure,
        format!("{}: {}", error.kind, error.message),
    )
}

fn bytes(samples: &[i16], out: &mut Vec<u8>) {
    out.extend(samples.iter().flat_map(|s| s.to_le_bytes()));
}

/// The sound devices of this computer.
#[napi]
pub fn list_devices() -> napi::Result<Vec<AudioDevice>> {
    Ok(device::list_devices()
        .map_err(reason)?
        .into_iter()
        .map(|d| AudioDevice {
            id: d.id,
            name: d.name,
            input: d.input,
            output: d.output,
            default_input: d.default_input,
            default_output: d.default_output,
        })
        .collect())
}

/// The microphone and the loudspeaker as one engine. Nothing is open until `start`.
#[napi]
pub struct AudioEngine {
    engine: Option<Engine>,
}

impl Default for AudioEngine {
    fn default() -> Self {
        Self::new()
    }
}

#[napi]
impl AudioEngine {
    #[napi(constructor)]
    pub fn new() -> Self {
        Self { engine: None }
    }

    /// Begin to open the microphone and the loudspeaker, and return at once: a system may take
    /// its time. `onEvent` tells `started`, or `failed` with its kind, and later what happens to
    /// the devices; `onFrame` gets the microphone's sound.
    #[napi]
    pub fn start(
        &mut self,
        options: StartOptions,
        on_frame: Function<'_, Buffer, ()>,
        on_event: Function<'_, AudioEvent, ()>,
    ) -> napi::Result<()> {
        self.stop();
        // Weak: a running engine does not keep the extension host alive.
        let frames = on_frame
            .build_threadsafe_function()
            .weak::<true>()
            .callee_handled::<false>()
            .build()?;
        let events = on_event
            .build_threadsafe_function()
            .weak::<true>()
            .callee_handled::<false>()
            .build()?;
        let on_frame = Arc::new(move |frame: Frame| {
            let mut out = Vec::with_capacity(
                (frame.processed.len() + frame.raw.len() + frame.reference.len()) * 2,
            );
            bytes(&frame.processed, &mut out);
            bytes(&frame.raw, &mut out);
            bytes(&frame.reference, &mut out);
            frames.call(out.into(), ThreadsafeFunctionCallMode::NonBlocking);
        });
        let on_event = Arc::new(move |event: Event| {
            let none = || AudioEvent {
                r#type: String::new(),
                input: None,
                output: None,
                kind: None,
                message: None,
            };
            let event = match event {
                Event::Started { input, output } => AudioEvent {
                    r#type: "started".into(),
                    input: Some(input),
                    output: Some(output),
                    ..none()
                },
                Event::DeviceChanged => AudioEvent {
                    r#type: "device-changed".into(),
                    ..none()
                },
                Event::Failed { kind, message } => AudioEvent {
                    r#type: "failed".into(),
                    kind: Some(kind.into()),
                    message: Some(message),
                    ..none()
                },
            };
            events.call(event, ThreadsafeFunctionCallMode::NonBlocking);
        });
        let options = EngineOptions {
            echo_cancellation: options.echo_cancellation.unwrap_or(true),
            noise_suppression: options.noise_suppression.unwrap_or(true),
            input: options.input,
            output: options.output,
            tap: options.tap.unwrap_or(false),
        };
        self.engine = Some(Engine::start(options, on_frame, on_event).map_err(reason)?);
        Ok(())
    }

    /// Add 16-bit little-endian mono PCM at `rate` to what is played.
    #[napi]
    pub fn play(&self, pcm: Buffer, rate: u32) {
        if let Some(engine) = &self.engine {
            let samples: Vec<i16> = pcm
                .as_chunks::<2>()
                .0
                .iter()
                .map(|pair| i16::from_le_bytes(*pair))
                .collect();
            engine.play(&samples, rate);
        }
    }

    /// How much of what was added since the last `silence` / `fadeOut` the device was given (ms).
    #[napi]
    pub fn played_ms(&self) -> f64 {
        self.engine.as_ref().map_or(0.0, Engine::played_ms)
    }

    /// How much still waits to be played (ms).
    #[napi]
    pub fn queued_ms(&self) -> f64 {
        self.engine.as_ref().map_or(0.0, Engine::queued_ms)
    }

    /// Stop the sound at once and forget the rest.
    #[napi]
    pub fn silence(&self) {
        if let Some(engine) = &self.engine {
            engine.silence();
        }
    }

    /// Let what sounds die away over `ms`.
    #[napi]
    pub fn fade_out(&self, ms: u32) {
        if let Some(engine) = &self.engine {
            engine.fade_out(ms);
        }
    }

    #[napi(getter)]
    pub fn running(&self) -> bool {
        self.engine.is_some()
    }

    /// Close the microphone and the loudspeaker; no frame and no event comes afterwards. True:
    /// they are closed. False: the system had not closed them after half a second, and does so
    /// without the caller waiting.
    #[napi]
    pub fn stop(&mut self) -> bool {
        self.engine.take().is_none_or(|mut engine| engine.stop())
    }
}
