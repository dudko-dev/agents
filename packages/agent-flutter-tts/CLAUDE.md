# agent-flutter-tts

> `packages/agent-flutter-tts` — the Flutter plugin `dudko_agent_flutter_tts`: the app's
> text-to-speech with the device's own voices. On pub.dev (`../agent-dart/PUBLISHING.md`); no
> `package.json`.

## Rules

- Only what `apps/app-flutter` uses: the voices, one text read with a voice or a language, stop,
  and the start of a reading. A new need of the app comes with its API; no more than that.
- The code is this repository's. No other plugin's source is copied, and no third-party code is
  linked.
- A reading always ends. Every path of a native side answers the `speak` call: read, stopped,
  replaced, or an error. A report about a text that is over is dropped (Android: the utterance id;
  Apple: the utterance object; Windows: the generation number). `stop` answers the waiting call at
  once, without waiting for the engine's report.
- `darwin/` is one Swift package for iOS and macOS, with no podspec: the app has no CocoaPods.

## The channel

`dev.dudko.agent/tts`, the standard codec. Dart calls, native answers:

| Method     | Arguments                                    | Answer                                    |
| ---------- | -------------------------------------------- | ----------------------------------------- |
| `voices`   |                                              | a list of `{name, locale, network?}`      |
| `speak`    | `{id, text, voice?: {name, locale}, language?}` | null when read or stopped, else error `tts` |
| `stop`     |                                              | null                                      |
| `speaking` | `{id}`                                       | is that text still being read or prepared |

Native calls Dart: `start` `{id}`, when a text is first heard.

A change to it is made in `lib/`, `android/`, `darwin/` and `windows/` together.

## Tests

- Dart, a mock channel: `pnpm nx run agent-flutter-tts:flutter:test` (CI's "Flutter" job).
- Kotlin, `Speaker` with a fake engine (`android/src/test`): after `flutter build apk` in the app,
  `cd apps/app-flutter/android && ./gradlew :dudko_agent_flutter_tts:testDebugUnitTest`
  (`flutter-platforms.yml`, Android).
- The real engines: `apps/app-flutter/integration_test/tts_test.dart` (`flutter-platforms.yml`,
  macOS and Windows). Swift and C++ have no unit tests: a change there needs that run.

The Windows plugin is built with the app's `/W4 /WX`; C++/WinRT comes with the Windows SDK.
