/// No wake lock off the web: the package links no plugin for one. A host gives its own
/// (`VoiceTurns(wakeLock:)`).
Future<void Function()?> platformWakeLock() async => null;
