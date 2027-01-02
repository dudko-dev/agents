// Where the sound devices are told to have changed (`VoiceTurnsEchoGateOptions.onDeviceChange`'s
// default): the browser's `devicechange` on the web, nothing elsewhere - a host gives its own.
export 'device_change_io.dart' if (dart.library.js_interop) 'device_change_web.dart';
