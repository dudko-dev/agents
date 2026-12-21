/// The storage contract's ports, the SAME library `package:dudko_agent_store/ports.dart` is: the
/// constants, `StorageError`, `StorageNotice`, `StorageBackend`, `keyOf` and the id and ordering
/// helpers. Pure Dart: a host that only types its calls against the ports (the Flutter package, a
/// test double) imports `dudko_agent_store` and carries no IndexedDB code.
library;

export 'package:dudko_agent_store/ports.dart';
