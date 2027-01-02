//! The signal processing: resampling, the echo canceller with its reference aligned, and the
//! loudspeaker's queue. No device, no Node: everything here runs in a test.

mod align;
mod echo;
mod playback;
mod reference;
mod resample;

pub use align::{DelayEstimator, MAX_DELAY_MS};
pub use echo::{EchoProcessor, ProcessorOptions};
pub use playback::{PlayQueue, Spent};
pub use reference::{REFERENCE_RING, Reference, RingReader, RingWriter, ring};
pub use resample::Resampler;

/// What the extension hears: 16-bit PCM, mono, at this rate.
pub const CAPTURE_RATE: u32 = 16_000;
/// The canceller works in pieces of 10 ms.
pub const FRAME: usize = (CAPTURE_RATE / 100) as usize;
