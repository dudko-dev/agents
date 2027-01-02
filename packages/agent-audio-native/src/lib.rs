//! Microphone capture, playback and echo cancellation for the VS Code extension
//! "Agent by dudko.dev".
//!
//! A webview in VS Code gets no microphone and the extension host has no audio API, so the
//! extension loads this as a Node-API addon. It owns BOTH directions - what is played is the
//! reference the echo canceller needs - and hands the extension 16 kHz mono PCM with the
//! loudspeaker's sound taken out of it.
//!
//! - [`dsp`]: the signal processing, with no device and no Node in it (tested offline);
//! - `device` (feature `device`): the sound devices through cpal;
//! - `node` (feature `node`): the Node-API surface.
//!
//! It makes no network request and writes no file.
// No `unsafe` of our own; the Node-API macros generate theirs inside `node` only.
#![deny(unsafe_code)]

pub mod dsp;

#[cfg(feature = "device")]
pub mod device;

// Not in the test build: nothing there links Node.
#[cfg(all(feature = "node", not(test)))]
#[allow(unsafe_code)]
mod node;
