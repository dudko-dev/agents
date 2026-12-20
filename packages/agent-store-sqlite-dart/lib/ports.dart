/// The storage contract's ports, the SAME library `package:dudko_agent_store/ports.dart` is: the
/// constants, `StorageError`, `StorageNotice`, `StorageBackend`, `keyOf` and the id and ordering
/// helpers. Pure Dart (no `dart:io`, no `dart:ffi`): a host that only types its calls against the
/// ports - a web build, the Flutter package - imports `dudko_agent_store` and carries no SQLite.
library;

export 'package:dudko_agent_store/ports.dart';
