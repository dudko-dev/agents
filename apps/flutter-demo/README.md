# The Flutter demo

The chat of [`dudko_agent_flutter`](../../packages/agent-flutter) as an app for Android, iOS,
macOS, Linux, Windows and the web (CanvasKit / skwasm: `flutter build web --wasm`, which falls
back to CanvasKit in a browser without WebAssembly GC).

Connect either:

- **On this device** - a provider (Anthropic, OpenAI, Google, DeepSeek, xAI, or your own
  OpenAI-compatible server) and your API key: the agent runs in the app, every call straight to
  the provider. The key is kept in the device's vault (the platform's secure storage; in a browser
  a non-extractable WebCrypto key in IndexedDB), for that provider and endpoint only.
  Where this build has an engine for a model **on the device**, the provider menu has "on this
  device": no key, nothing you write leaves the device (below).
- **A server** - the address of an agent that speaks agent-protocol (the swarm gateway on any
  platform, the reference backend, your own). No key in the app.

Then chat: the saved chats on the device (beside the chat, or behind the menu on a phone), the
seven presets and light / dark (the palette button and the sun), the chat's 33 languages (the
translate button), Disconnect. On this device the agent keeps a notebook of lessons (in the
app's database; `save_skill` asks first) - the book button lists them, with Forget.

**MCP servers** (the hub button, on the connect screen too): add your own servers - an https
address (http only on this device), the protocol, no authorization, a header kept in the vault,
or OAuth (Sign in opens the server's page in the browser; on the web it comes back through
`web/auth.html`) - switch them off, connect again, set a rule per tool, and try a tool yourself.
Their tools go to an agent on this device; their questions show as a card in the chat.

## On the web

The web build is published at **https://agent.dudko.dev/demo-flutter/**. `web/index.html` says
what the page is before the app's first frame and to a reader that runs no script;
`web/flutter_bootstrap.js` starts the app (no service worker); `web/auth.html` is where an MCP
server's OAuth sign-in comes back. Served under another path, build it with that path:
`flutter build web --wasm --base-href /your/path/`.

## A model on this device

The two packages bring no engine: `dudko_agent` has the seam (`OnDeviceRuntime`),
`dudko_agent_flutter` the controller and the progress bar (`LocalModelController`,
`ModelLoadBar`), and an engine is the app's - here, `lib/engines/`:

- **The web: the browser's built-in model** (`prompt_api_web.dart`; Chrome's and Edge's Prompt
  API on a desktop - Gemini Nano, Phi). No package and no download of ours: the browser downloads
  its model once, after "Download and load", and runs it on the device. A browser without the API
  shows the entry and says in words that it has no built-in model.
  Written against the documented API and tested in Chromium against a scripted `LanguageModel`
  (`test/web/prompt_api_web_test.dart`); **not yet run against a real built-in model**.
- **Android, iOS, macOS, Linux, Windows: none in this app yet.** The engine exists as a package,
  [`dudko_agent_flutter_llamadart`](../../packages/agent-flutter-llamadart) (an `OnDeviceRuntime`
  over [`llamadart`](https://pub.dev/packages/llamadart), llama.cpp: GGUF models, streaming, the
  model's own chat template), run against a real model in CI on Linux. It is not wired into this
  app: its build hook downloads prebuilt native libraries when the app is built (this app's
  required CI builds would depend on them), it raises the Apple minimums (iOS 16.4, macOS 14), the
  app has no screen yet for choosing and downloading a model, and nobody has run it on a phone.

## Dictation

The composer's microphone button, through `lib/engines/speech_plugin.dart`: the platform's own
speech recognition (Android's recognizer, Apple's Speech framework, Windows') by the plugin
[`speech_to_text`](https://pub.dev/packages/speech_to_text) (BSD-3-Clause; it brings no model). On
the web the chat uses the browser's `SpeechRecognition` itself; Linux has no recognizer, so no
button. The permission is asked when the button is first tapped, never before. The platform ends
a dictation after a pause; tap again for the next phrase. Tested against a scripted platform
(`test/speech_plugin_test.dart`); **not yet run on a device with a microphone**.

What the platforms need for it (already in this app):

- Android, `AndroidManifest.xml`: `<uses-permission android:name="android.permission.RECORD_AUDIO"/>`
  and, in `<queries>`, `<intent><action android:name="android.speech.RecognitionService"/></intent>`.
- iOS and macOS, `Info.plist`: `NSMicrophoneUsageDescription` and
  `NSSpeechRecognitionUsageDescription` (without them the system ends the app at the first tap).
- macOS, both `.entitlements`: `com.apple.security.device.audio-input`.

## Run

```bash
flutter pub get
flutter run -d chrome      # or linux, macos, windows, an emulator, a device
flutter build web --wasm   # build/web
flutter test               # the connect screen, the engines against scripted platforms
flutter test --platform chrome test/web   # the web's model engine, in Chrome
flutter build linux        # needs clang, cmake, ninja, pkg-config, libgtk-3-dev, libsecret-1-dev,
                           # libwebkit2gtk-4.1-dev (the MCP sign-in's web view)
flutter build apk --debug  # Android SDK 36, JDK 17+; minSdk 24
flutter build ios --no-codesign   # Xcode, CocoaPods; iOS 15+
flutter build macos        # Xcode, CocoaPods; macOS 12+
flutter build windows      # Visual Studio's C++ desktop workload with ATL (the vault's plugin);
                           # the WebView2 SDK comes from NuGet at build time
```

The same commands are the nx targets `flutter:build-web`, `-linux`, `-android`, `-ios`, `-macos` and
`-windows`. CI builds every one: web and Linux in `ci.yml`'s "Flutter" job, the other four in
`.github/workflows/flutter-platforms.yml` (a job per platform on its own runner; nothing is signed
or uploaded, and the repository holds no keystore or signing identity - a release build of your
own needs yours).

What the platform folders set for the plugins:

- **Android** (`android/app/src/main/AndroidManifest.xml`): `flutter_web_auth_2`'s
  `CallbackActivity` for the MCP sign-in's redirect scheme (`dudkoagent`, the same as
  `lib/main.dart`'s), and `android:allowBackup="false"` (`flutter_secure_storage`: the vault's keys
  never leave the device, so a restored backup could not be read).
- **macOS** (`macos/Runner/*.entitlements`): the sandbox with `network.client` (the provider, the
  server, the web views) and `files.user-selected.read-write` (`file_picker`: attach a file, save
  one).
- **iOS**: nothing beyond the template (a custom scheme needs no entry for
  `ASWebAuthenticationSession`).

Start-up options, for a link or a screenshot - the web page's query string, or `--dart-define` on
the other platforms: `backend` (connect to that server at once), `ask` (send this first message),
`preset`, `theme` (`auto` | `light` | `dark`), `lang`, `mcp` (`open` shows the MCP servers screen;
an address adds it as the server `demo` and shows the screen), `mcpTry` (with `mcp`: call that tool
of `demo` once it is connected):

```
http://localhost:8080/?backend=http://127.0.0.1:4000&ask=Hello&preset=paper
flutter run -d linux --dart-define=backend=http://127.0.0.1:4000 --dart-define=preset=graphite
```

A server to try it on without a key: the reference backend of
[`agent-protocol`](../../packages/agent-protocol) (`reference/serve.ts --model <an OpenAI-compatible
model>`).
