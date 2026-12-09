# The Flutter demo

The chat of [`dudko_agent_flutter`](../../packages/agent-flutter) as an app for Android, iOS,
macOS, Linux, Windows and the web (CanvasKit / skwasm: `flutter build web --wasm`, which falls
back to CanvasKit in a browser without WebAssembly GC).

Connect either:

- **On this device** - a provider (Anthropic, OpenAI, Google, DeepSeek, xAI, or your own
  OpenAI-compatible server) and your API key: the agent runs in the app, every call straight to
  the provider. The key is kept in the device's vault (the platform's secure storage; in a browser
  a non-extractable WebCrypto key in IndexedDB), for that provider and endpoint only.
- **A server** - the address of an agent that speaks agent-protocol (the swarm gateway on any
  platform, the reference backend, your own). No key in the app.

Then chat: the saved chats on the device (beside the chat, or behind the menu on a phone), the
seven presets and light / dark (the palette button and the sun), the chat's 33 languages (the
translate button), Disconnect.

## Run

```bash
flutter pub get
flutter run -d chrome      # or linux, macos, windows, an emulator, a device
flutter build web --wasm   # build/web
flutter build linux        # needs clang, cmake, ninja, pkg-config, libgtk-3-dev, libsecret-1-dev
```

Start-up options, for a link or a screenshot - the web page's query string, or `--dart-define` on
the other platforms: `backend` (connect to that server at once), `ask` (send this first message),
`preset`, `theme` (`auto` | `light` | `dark`), `lang`:

```
http://localhost:8080/?backend=http://127.0.0.1:4000&ask=Hello&preset=paper
flutter run -d linux --dart-define=backend=http://127.0.0.1:4000 --dart-define=preset=graphite
```

A server to try it on without a key: the reference backend of
[`agent-protocol`](../../packages/agent-protocol) (`reference/serve.ts --model <an OpenAI-compatible
model>`).
