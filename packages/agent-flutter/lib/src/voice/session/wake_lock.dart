// The screen kept on while voice turn by turn is (`VoiceTurns(wakeLock:)`'s default): the
// browser's Screen Wake Lock on the web, nothing elsewhere - a host gives its own.
export 'wake_lock_io.dart' if (dart.library.js_interop) 'wake_lock_web.dart';
