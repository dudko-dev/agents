// The passphrase's key, derived off the UI thread: 600,000 rounds of PBKDF2-SHA-256 are seconds of
// work (`keys.dart`, the Dart implementation). On a device an isolate of its own runs it; on the
// web the browser's own WebCrypto does, off the page's thread. The same bytes either way.
export 'derive_web.dart' if (dart.library.io) 'derive_native.dart';
