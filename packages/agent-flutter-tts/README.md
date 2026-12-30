# dudko_agent_flutter_tts

Read a text aloud with the device's own voices: the Flutter plugin of the app "AI Agent by
dudko.dev". It links no speech engine and ships no voice.

| Platform   | What reads                                                |
| ---------- | --------------------------------------------------------- |
| Android    | `android.speech.tts.TextToSpeech`                         |
| iOS, macOS | `AVSpeechSynthesizer` (a Swift package)                   |
| Windows    | `Windows.Media.SpeechSynthesis`, played by a `MediaPlayer` |

It has no Linux or web implementation.

## Use

```dart
final tts = DeviceTts();
final voices = await tts.voices(); // DeviceVoice(name, locale, network)
await tts.speak('Hello.', voice: voices.first, language: 'en'); // ends when read or stopped
await tts.stop();
```

- One text at a time: `speak` ends the one before it.
- The voice: the one given (by name and locale) while the device has it, else one of `language`,
  else the device's default. Rate, pitch and volume are the device's.
- `speak` always ends: the text was read, it was stopped, or a `DeviceTtsException` - also when an
  engine goes quiet without reporting anything (it is asked every 2 seconds; five answers of no in
  a row end the reading).
- A long text is the caller's to cut: Android takes at most 4000 characters at once.
- A `network` voice (Android) sends the text to its maker.

## What an app needs

- Android: in the manifest's `<queries>`, an intent with
  `android.intent.action.TTS_SERVICE` (Android 11 and newer). No permission.
- iOS: the audio session is the app's - the plugin neither configures nor activates it. After a text
  read to its end, a session set to duck or interrupt other audio is let go.
