// The web build's page, as `web_update.dart` asks it: none off the web.

export 'web_build_stub.dart' if (dart.library.js_interop) 'web_build_web.dart';
