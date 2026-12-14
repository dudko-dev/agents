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
translate button), Disconnect. On this device the agent keeps a notebook of lessons (in the
app's database; `save_skill` asks first) - the book button lists them, with Forget.

**MCP servers** (the hub button, on the connect screen too): add your own servers - an https
address (http only on this device), the protocol, no authorization, a header kept in the vault,
or OAuth (Sign in opens the server's page in the browser; on the web it comes back through
`web/auth.html`) - switch them off, connect again, set a rule per tool, and try a tool yourself.
Their tools go to an agent on this device; their questions show as a card in the chat.

## Run

```bash
flutter pub get
flutter run -d chrome      # or linux, macos, windows, an emulator, a device
flutter build web --wasm   # build/web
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
