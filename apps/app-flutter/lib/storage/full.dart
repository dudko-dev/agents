// The notice that the storage is full: a save the browser (or the device) refused for want of room
// is not a thing the person can see happen - the chat on the screen is intact, the saved copy is
// not - so the app says so, once per run.
//
// Three places report to [StorageFull.report]: the two handlers every error of the app passes
// (`full_watch.dart`: `FlutterError.onError`, `PlatformDispatcher.instance.onError`), and the
// seams where a write is made and its error may be dropped by whoever asked for it (the ports
// store, [ToldBackend]; the fallback's records, [told]). Whoever reports, the caller's error is
// the caller's, unchanged.
//
// Pure Dart: no Flutter (the page that shows it is `DemoApp`).

import 'dart:async';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show StorageBackend, StorageNotice;

import 'quota.dart';

/// The one notice of a run.
abstract final class StorageFull {
  static bool Function()? _show;
  static bool _told = false;

  /// Whether the person was told in this run.
  static bool get told => _told;

  /// The page that shows the notice: [show] returns whether it did (a page that is not built
  /// yet cannot, and leaves the telling for the next failure). Returns what stops listening; it
  /// takes away this listener only, not a newer page's.
  static void Function() listen(bool Function() show) {
    _show = show;
    return () {
      if (identical(_show, show)) _show = null;
    };
  }

  /// [error] came out of a save or a handler: when it is a refusal for want of room, the person
  /// is told (once per run). Returns whether it is one; never throws ([isQuotaFailure] does not).
  static bool report(Object? error) {
    final full = isQuotaFailure(error);
    if (!full || _told) return full;
    try {
      if (_show?.call() ?? false) _told = true;
    } catch (_) {
      // A page that cannot say it is not a reason to lose the error it was told of.
    }
    return full;
  }

  /// A new run (a test's): nobody listens, nobody was told.
  static void reset() {
    _show = null;
    _told = false;
  }
}

/// What [work] does, as it is; when it fails the failure is [StorageFull.report]ed first, and is
/// the caller's all the same.
Future<T> told<T>(Future<T> Function() work) async {
  try {
    return await work();
  } catch (e) {
    StorageFull.report(e);
    rethrow;
  }
}

/// The storage ports as they are, with every refused write reported (the stores of the app hold
/// this one: a write is made by a dozen callers, and the error of some of them is dropped).
class ToldBackend implements StorageBackend {
  ToldBackend(this.inner);

  /// The backend under it.
  final StorageBackend inner;

  @override
  Future<Object?> call(String op, Map<String, Object?> args) => told(() => inner.call(op, args));

  @override
  Stream<StorageNotice> get notices => inner.notices;

  @override
  Future<void> close() => inner.close();
}
