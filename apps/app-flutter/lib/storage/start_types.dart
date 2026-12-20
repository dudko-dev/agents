// What the start of the storage is given and returns (`start.dart` is the platform's start).

import 'dart:async';

import 'app_storage.dart';

/// Said while the start goes (a line a person may be asked for: nothing of what the app holds).
typedef StorageLog = void Function(String line);

/// What a start returns.
class StorageStart {
  const StorageStart(this.storage, {this.failed = false});

  /// Where the app keeps what it keeps for this launch.
  final AppStorage storage;

  /// The move of the old database failed (or the new store would not open): this launch is on the
  /// old database, nothing is written to the new store, and the app tells the person (the next
  /// launch tries again).
  final bool failed;
}

/// What a start can be told (the app gives none of it; a test does).
class StorageStartOptions {
  const StorageStartOptions({this.supportPath, this.onUpdating, this.onProgress, this.log});

  /// The folder the databases are in (the app's support directory by default).
  final String? supportPath;

  /// The old database is about to be moved: the app shows its "updating" screen. Awaited (the
  /// screen is drawn before the work starts).
  final FutureOr<void> Function()? onUpdating;

  /// How far the move is, 0 to 1.
  final void Function(double fraction)? onProgress;

  /// The report of the move and what went wrong (`dart:developer`'s log by default).
  final StorageLog? log;
}
