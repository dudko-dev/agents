// What the app does when the database is taken from under its launch (`StorageStart.detached`): it
// shows its screen with Try again, and Try again closes what is left of the storage and starts it
// again.
//
// Which storage is "what is left" is the storage the app is ON, asked when the person presses Try
// again - not the one the launch began with. A launch that ran on the old database goes on, after
// "Delete everything", on a new store (`DemoRoot.onStorage`): closing the storage the launch began
// with would close an old database that is already closed, and leave the live store open.

import 'dart:async';

import 'app_storage.dart';
import 'start_types.dart';

class StorageTaken {
  StorageTaken({required this.current, required this.show, required this.restart});

  /// The storage the app is on now.
  final AppStorage Function() current;

  /// Puts the screen up: [problem], and [retry] to run when the person asks to try again.
  final Future<void> Function(StorageBlocked problem, Future<void> Function() retry) show;

  /// Starts the storage again, with its screens, and builds the page on what it opens.
  final Future<void> Function() restart;

  StreamSubscription<StorageBlocked>? _sub;

  /// Listens to [start]'s `detached` (and stops listening to the start before it).
  void watch(StorageStart start) {
    unawaited(_sub?.cancel());
    _sub = null;
    final stream = start.detached;
    if (stream == null) return;
    _sub = stream.listen((problem) => unawaited(show(problem, retry)));
  }

  /// Try again: close the storage the app is on, then start again.
  Future<void> retry() async {
    try {
      await current().close();
    } catch (_) {
      // What is closed, or taken, is closed.
    }
    await restart();
  }
}
