# Read a text, show that it is being read, stop it

```dart
import 'package:dudko_agent_flutter_tts/dudko_agent_flutter_tts.dart';

final tts = DeviceTts();

/// Reads [text] with the device's first voice of [language] that reads on the device itself.
Future<void> read(String text, {String language = 'en', void Function()? onStart}) async {
  final voices = await tts.voices();
  final voice = voices.where((v) => !v.network && v.locale.startsWith(language)).firstOrNull;
  try {
    // Ends when the text has been read, or when `stop` or the next `speak` cuts it.
    await tts.speak(text, voice: voice, language: language, onStart: onStart);
  } on DeviceTtsException catch (e) {
    print('It could not be read: ${e.message}');
  }
}

Future<void> stop() => tts.stop();
```
