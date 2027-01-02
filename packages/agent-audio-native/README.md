# @dudko.dev/agent-audio-native

[![npm](https://img.shields.io/npm/v/@dudko.dev/agent-audio-native.svg)](https://www.npmjs.com/package/@dudko.dev/agent-audio-native)
[![downloads](https://img.shields.io/npm/dy/@dudko.dev/agent-audio-native.svg)](https://www.npmjs.com/package/@dudko.dev/agent-audio-native)
[![license](https://img.shields.io/npm/l/@dudko.dev/agent-audio-native.svg)](https://github.com/dudko-dev/agents/blob/main/LICENSE)
[![last commit](https://img.shields.io/github/last-commit/dudko-dev/agents.svg?path=packages%2Fagent-audio-native)](https://github.com/dudko-dev/agents/commits/main/packages/agent-audio-native)

**[agent.dudko.dev](https://agent.dudko.dev)** · [docs](https://agent.dudko.dev/docs/audio-native/) · [source](https://github.com/dudko-dev/agents/tree/main/packages/agent-audio-native)

The microphone, the loudspeaker and echo cancellation between them, for a Node or Electron host -
a native Node-API addon written in Rust.

For a host that has no audio API of its own and cannot use the browser's: a VS Code extension (its
webview gets no microphone), a CLI, a server-side worker on a desk. It captures 16 kHz mono PCM,
plays PCM, and takes what it plays out of what it hears, so a voice agent does not listen to
itself. It opens no connection and writes no file.

```bash
npm install @dudko.dev/agent-audio-native
```

The binary for your system comes as an optional dependency
(`@dudko.dev/agent-audio-native-<platform>-<arch>`); nothing is compiled or downloaded at install.

<!-- family -->
## The family

One planning loop: two agents, the layers that put its chat on a page, the storage and server
contract behind them, and a native audio module for a desktop host. Every package has its page at
[agent.dudko.dev/docs](https://agent.dudko.dev/docs/). The
[live demo](https://agent.dudko.dev/demo/) and the [app](https://agent.dudko.dev/app/) are built
on them.

| Package | What it is |
| --- | --- |
| [`@dudko.dev/agent`](https://agent.dudko.dev/docs/node/) | The agent in Node: stdio and HTTP MCP servers, OAuth 2.1, a REPL CLI, persistence and resume |
| [`@dudko.dev/agent-web`](https://agent.dudko.dev/docs/browser/) | The same agent in a browser tab, with no backend: your own key or a local WebGPU model |
| [`@dudko.dev/agent-web-ui`](https://agent.dudko.dev/docs/ui/) | Its chat with no framework: the state, a controller, labels in 33 languages, Markdown |
| [`@dudko.dev/agent-web-react`](https://agent.dudko.dev/docs/react/) | React: the `useAgent` hook and a ready chat panel |
| [`@dudko.dev/agent-web-element`](https://agent.dudko.dev/docs/element/) | `<dd-agent-chat>`: the whole chat as a web component, for a page on any stack |
| [`@dudko.dev/agent-web-vue`](https://agent.dudko.dev/docs/vue/) | Vue 3: the `useAgent()` composable |
| [`@dudko.dev/agent-web-angular`](https://agent.dudko.dev/docs/angular/) | Angular: `injectAgent()`, the chat state as signals |
| [`@dudko.dev/agent-web-svelte`](https://agent.dudko.dev/docs/svelte/) | Svelte 4 and 5: `createAgent()`, the chat state as a store |
| [`@dudko.dev/agent-store-indexeddb`](https://agent.dudko.dev/docs/store-indexeddb/) | The agent's storage in a browser: chats, runs, files and settings in one IndexedDB database |
| [`@dudko.dev/agent-protocol`](https://agent.dudko.dev/docs/protocol/) | The HTTP + SSE API of an agent backend and the storage contract, with conformance runners |
| **[`@dudko.dev/agent-audio-native`](https://agent.dudko.dev/docs/audio-native/)** (this package) | Microphone, loudspeaker and echo cancellation for a Node or Electron host: a native module |
<!-- /family -->

## Supported systems

| System | Processor | Sound API | Needs |
| --- | --- | --- | --- |
| macOS | Apple silicon, Intel | Core Audio | The system's microphone permission for the host program |
| Windows | x64, Arm | WASAPI | "Let desktop apps access your microphone" on |
| Linux (glibc 2.28 and later) | x64, Arm | ALSA (PipeWire and PulseAudio through their ALSA device) | `libasound.so.2` (`libasound2`) |

Node 18 or newer (Node-API 8), any Electron with it. Elsewhere `loadAudio()` throws an
`AudioLoadError` and your program goes on without sound.

The permission prompt, where the system has one, names the **host program** (the terminal, the
editor, your Electron app): the addon runs inside it.

## Use

```ts
import { loadAudio, AudioLoadError, FRAME_BYTES } from '@dudko.dev/agent-audio-native'

let audio
try {
  audio = loadAudio()
} catch (error) {
  if (error instanceof AudioLoadError) console.log(error.code, error.message)
  throw error
}

const engine = new audio.AudioEngine()
engine.start(
  { echoCancellation: true, noiseSuppression: true },
  (frame) => {
    // 20 ms of the microphone: FRAME_BYTES (640) bytes, 16 kHz mono, 16-bit little-endian,
    // with the loudspeaker's sound taken out.
  },
  (event) => {
    // { type: 'started' | 'device-changed' | 'failed', input?, output?, kind?, message? }
    if (event.type === 'failed') console.log(event.kind) // 'permission-denied', 'no-device', …
  },
)

engine.play(pcm, 24000) // 16-bit little-endian mono at 8000…48000 Hz; queued
engine.playedMs() // how much of what was queued has been played
engine.queuedMs() // how much still waits
engine.fadeOut(80) // fade out, then drop the rest
engine.silence() // drop what is queued, at once
engine.stop() // both devices closed: the system's microphone indicator goes off
```

Play the agent's voice **through the engine**, not through another player: what the engine plays is
the canceller's reference. Sound that reaches the loudspeaker some other way is not cancelled.

## API

### `loadAudio(options?)` → `AudioBinding`

Finds and loads the binary. Loading opens no device.

| Option | |
| --- | --- |
| `prebuildsDir` | A folder with `<platform>-<arch>/audio.node` in it, for a host that ships the binaries itself (a bundled app, an extension). Given, only it is tried |
| `platform`, `arch` | Default: this process's |
| `require` | The `require` to load with (a bundler's own, say). Default: one that resolves from this package |

Without `prebuildsDir` it tries this package's own `prebuilds/` (a checkout that built it), then
the platform's package.

Throws **`AudioLoadError`** with `target` and a `code`:

| `code` | |
| --- | --- |
| `unsupported-target` | No binary is built for this platform and processor |
| `not-installed` | The binary for this system is not there (optional dependencies skipped, or not in `prebuildsDir`) |
| `missing-system-library` | Linux without ALSA |
| `invalid` | What was loaded is not this addon |
| `load-failed` | Anything else; the system's error is the `cause` |

### `AudioBinding`

| | |
| --- | --- |
| `new AudioEngine()` | One engine: a microphone, a loudspeaker and the canceller between them |
| `listDevices()` | `{ id, name, input, output, defaultInput, defaultOutput }[]` |

### `AudioEngine`

| | |
| --- | --- |
| `start(options, onFrame, onEvent)` | Begins to open the devices and returns at once: a system may take its time, or ask the person. The outcome is an event, `started` or `failed`. Throws only when no thread can be started (`audioProblemOf(error)` reads it) |
| `play(pcm, rate)` | Queue 16-bit little-endian mono PCM at `rate` (8000 to 48000) |
| `playedMs()`, `queuedMs()` | How much of what was queued since the last `silence()` was played, and how much waits |
| `silence()` | Drop the queue at once |
| `fadeOut(ms)` | Fade out over `ms`, then drop the rest |
| `stop()` → `boolean` | Close both devices; no frame and no event comes afterwards. Waits half a second at most: `false` when the system takes longer, and the devices close without you |

`start`'s options:

| Option | Default | |
| --- | --- | --- |
| `echoCancellation` | `true` | Take the playback out of the microphone's signal |
| `noiseSuppression` | `true` | |
| `input`, `output` | the system's default | A device `id` of `listDevices()`. Left out, the engine follows the system's default and moves when it changes |
| `tap` | `false` | Each frame is `TAP_FRAME_BYTES` (1920): the processed signal, what the microphone heard, and what was played, 640 bytes each. For measuring |

### Events

| `type` | |
| --- | --- |
| `started` | The devices are open; `input` and `output` are their names |
| `device-changed` | The engine moved to other devices (headphones plugged in, the default changed) |
| `failed` | The devices could not be opened, or stopped working; `kind` and `message` say why. The engine is stopped |

Problem kinds: `permission-denied`, `no-device`, `no-host` (no sound service), `busy`,
`unsupported` (a format the engine does not handle), `failed`.

### Also exported

`CAPTURE_RATE` (16000), `FRAME_BYTES` (640), `TAP_FRAME_BYTES`, `TARGETS`, `targetOf(platform?,
arch?)`, `packageOf(target)`, `audioProblemOf(error)`, and the types `AudioEngineOptions`,
`AudioEvent`, `AudioDevice`, `AudioProblemKind`, `AudioLoadCode`, `LoadAudioOptions`, `AudioTarget`.

## Echo cancellation, and its limits

The canceller is [sonora](https://crates.io/crates/sonora), a Rust port of WebRTC's audio
processing (AEC3 and its noise suppressor). In front of it a delay aligner finds how late the echo
comes and delays the reference to match, for devices - Bluetooth above all - whose echo is later
than the canceller's own window.

Measured on a known signal and its echo through a six-tap synthetic room at half the level (how
much quieter the echo comes out, in the last third of a 30 s run; `tests/echo.rs`):

| Echo delay | The canceller alone | With the delay aligner |
| --- | --- | --- |
| 50 ms | 78 dB | 78 dB |
| 150 ms | 70 dB | 70 dB |
| 400 ms | 92 dB | 78 dB |
| 800 ms | 2 dB | 58 dB |
| 1200 ms | 1 dB | 43 dB |

With a near voice over the echo (double talk), the voice that comes out is compared with the same
voice put through the same processing while nothing plays - only where both sound at once. Their
waveforms correlate 0.73 at an echo delay of 50 ms, 0.84 at 150 ms, 0.76 at 400 ms and 0.68 at
800 ms (1 is the same wave, a canceller that merely mutes gives about 0): the voice is heard, and it
is changed.

- An echo later than **2000 ms** is not cancelled: the aligner searches no further.
- These are numbers for a linear room. A small loudspeaker driven hard distorts, and a distorted
  echo is cancelled less; a Bluetooth headset's codec and its switch to the hands-free profile
  change the signal too. Headphones are the easy case, loudspeakers at a high volume the hard one.
- The first half second after `start`, and after a device change, the canceller is still
  converging.
- The system's own echo cancellers (macOS voice processing, Windows' communications effects,
  PipeWire's module) are not used.

## Licences

This package is MIT. The binary links Rust crates under MIT, Apache-2.0, BSD-3-Clause
(sonora), BSD-2-Clause, ISC, Zlib, Unicode-3.0 and the Unlicense; each platform package carries
their notices in `THIRD_PARTY_NOTICES.txt`. On Linux it uses the system's ALSA library
(`libasound.so.2`, LGPL-2.1) by dynamic linking and does not ship it.
