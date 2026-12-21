/// The agent's storage contract in pure Dart, for every backend and every host: the ports
/// (`StorageBackend` and what it answers with), the key rule of records an older store held
/// (`keyOf`), the rules of saving a chat another window saved too (`mergeChat`) and the check of a
/// call's arguments against the contract (`ArgsValidator`).
///
/// No `dart:io`, no `dart:ffi`, no native code: a backend for a device
/// (`package:dudko_agent_store_sqlite`) or for a browser (`package:dudko_agent_store_indexeddb`)
/// implements `StorageBackend` over this library, and a host (the Flutter package, an app, a web
/// build) types its calls against it without knowing which one it gets.
library;

export 'json.dart';
export 'merge.dart';
export 'ports.dart';
export 'validate.dart';
