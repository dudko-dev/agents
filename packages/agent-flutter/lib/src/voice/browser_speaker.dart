// The browser's own `speechSynthesis`, where there is a browser: Flutter web. Elsewhere none.
export 'browser_speaker_io.dart' if (dart.library.js_interop) 'browser_speaker_web.dart';
