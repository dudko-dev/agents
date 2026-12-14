// The browser's own speech recognition, where there is a browser: Flutter web. Elsewhere none.
export 'browser_recognizer_io.dart' if (dart.library.js_interop) 'browser_recognizer_web.dart';
