# agent-audio-native

The microphone and the loudspeaker of the VS Code extension's voice modes (`apps/vscode`): a native
Node-API addon, written in Rust, that the extension host loads. A VS Code webview gets no
microphone and the extension host has no audio API; this is both, with echo cancellation between
them.

Private to this repository: never published to npm or crates.io (`publish = false`), shipped only
inside the extension's `.vsix` as `dist/native/<platform>-<arch>/audio.node`.

## What it does

- **Capture**: the system's default microphone, resampled to 16 kHz mono, handed to JavaScript as
  20 ms frames of 16-bit samples.
- **Playback**: 16-bit mono PCM at any rate from 8 to 48 kHz, queued and played on the default
  loudspeaker; how much was played and how much waits can be asked, and it can be silenced at once
  or faded out.
- **Echo cancellation and noise suppression**: what is played is the canceller's reference, so the
  microphone's frames come out with the loudspeaker's sound taken out. The canceller is
  [sonora](https://crates.io/crates/sonora) (a Rust port of WebRTC's audio processing, BSD-3-Clause);
  in front of it a delay aligner (`src/dsp/align.rs`) finds how late the echo comes (up to 2 s) and
  delays the reference to match, for devices - Bluetooth above all - whose echo is later than the
  canceller's own window.
- **Devices**: the list, the system's defaults, and an event when the default changes (the engine
  moves to the new one).
- It opens no connection and writes no file.

## The JavaScript side

```ts
const { AudioEngine, listDevices } = require('./audio.node')
const engine = new AudioEngine()
engine.start(
  { echoCancellation: true, noiseSuppression: true },
  (frame) => {}, // Buffer, 640 bytes: 20 ms, 16 kHz mono, s16le
  (event) => {}, // { type: 'started' | 'device-changed' | 'failed', input?, output?, kind? }
)
engine.play(pcm, 24000) // s16le mono
engine.playedMs() // of what was queued since the last silence()
engine.queuedMs()
engine.fadeOut(80)
engine.silence()
engine.stop() // the system's microphone indicator goes off
```

`start` throws `<kind>: <message>` (`permission-denied`, `no-device`, `no-host`, `busy`,
`unsupported`, `failed`) when the devices cannot be opened. With `tap: true` each frame is 1920
bytes: the processed, the raw and the reference signal side by side (the extension's audio
self-test).

## Measured

`tests/echo.rs` feeds the canceller a known signal and its echo through a six-tap room at half the
level, at a set delay, and measures how much quieter the echo comes out (second half of a 10 s run):

| Echo delay | The canceller alone | With the delay aligner | Delay found |
| --- | --- | --- | --- |
| 50 ms | 78 dB | 78 dB | 50 ms |
| 150 ms | 70 dB | 70 dB | 150 ms |
| 400 ms | 92 dB | 78 dB | 400 ms |
| 800 ms | 2 dB | 58 dB | 800 ms |
| 1200 ms | 1 dB | 43 dB | 1200 ms |

With a near voice over the echo (double talk) the near voice loses 2 to 4 dB. These are numbers for
a synthetic, linear room; a real loudspeaker, a real room and a Bluetooth codec are not in them.
The aligner searches up to 2000 ms; a later echo is not cancelled.

## Checks

```bash
pnpm nx run-many -t rust:format-check rust:check rust:test rust:licenses -p agent-audio-native
node tools/prebuild.mjs            # prebuilds/<platform>-<arch>/audio.node for this machine
```

Linux needs ALSA's headers to build (`libasound2-dev`) and `libasound.so.2` to run.
`tools/check_licenses.py` fails on a crate in `Cargo.lock` whose licence is not MIT, BSD, Apache-2.0,
ISC, Zlib, Unicode or the Unlicense.

## License

MIT. The crates it links, each with its licence and its own licence files, are written by
`tools/prebuild.mjs` into `THIRD_PARTY_NOTICES.txt` beside the binary, and ship with it.
