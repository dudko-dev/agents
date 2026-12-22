// Whether an error is the storage saying it has no room left. The recogniser behind the notice
// that a save did not go through (`full.dart`).
//
// What is recognised, and only that: the store's own code for it (`quota_exceeded`, which the web's
// IndexedDB store gives for a write the browser refused or a transaction it aborted for want of
// room), and, on the web, the browser's `QuotaExceededError` as it came (`quota_raw_web.dart`).
//
// A device's full disk is not here: SQLite's "database or disk is full" reaches the storage port
// as `internal` with the engine's text, and the text is not matched.

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show StorageError;

import 'quota_raw.dart' if (dart.library.js_interop) 'quota_raw_web.dart';

/// The store's code for a write refused for want of room (`IdbErrorCode.quotaExceeded` of
/// `dudko_agent_store_indexeddb`, which this file cannot import: it is the web's alone; the web
/// tests hold the two equal).
const quotaExceededCode = 'quota_exceeded';

/// Whether [error] is the storage (or the browser under it) saying it has no room left.
bool isQuotaFailure(Object? error) {
  if (error is StorageError) return error.code == quotaExceededCode;
  return rawQuotaFailure(error);
}
