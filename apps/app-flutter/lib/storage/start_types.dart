// What the start of the storage is given and returns (`start.dart` is the platform's start).

import 'dart:async';
import 'dart:typed_data';

import 'app_storage.dart';

/// Said while the start goes (a line a person may be asked for: nothing of what the app holds).
typedef StorageLog = void Function(String line);

/// Saves [bytes] as a file named [name] where the person picks (the app's own dialog of a backup);
/// false when the person cancelled.
typedef StorageSaveFile = Future<bool> Function(String name, Uint8List bytes);

/// Why a launch is on the old database although its move was due ([StorageStart.stopped]).
enum MoveStopped {
  /// The move was tried and failed, or ended without completing, or the new store could not be
  /// made.
  failed,

  /// The browser said how much room there is, and it is not enough for the copy of the old
  /// database (the free quota against twice its size). Nothing of the move was written.
  noRoom,

  /// The browser would not say how much room there is (no `navigator.storage.estimate()`, or it
  /// refused or answered nothing usable): the move is not started on a guess. Nothing of it was
  /// written. Told apart from [noRoom] because the remedy differs - there is nothing the person
  /// can free to make a browser answer.
  noEstimate,
}

/// What a start returns.
class StorageStart {
  const StorageStart(
    this.storage, {
    this.failed = false,
    MoveStopped? stopped,
    this.afterFirstFrame,
    this.detached,
  }) : stopped = stopped ?? (failed ? MoveStopped.failed : null);

  /// Where the app keeps what it keeps for this launch.
  final AppStorage storage;

  /// The move of the old database failed: this launch is on the old database (the new store is not
  /// complete, so the old one is the data), nothing is written to the new store, and the app
  /// tells the person (the next launch tries again).
  final bool failed;

  /// Why, when [failed]: the move failed, or it was not started for want of room or of an answer
  /// about room. Null when the launch is not on the old database.
  final MoveStopped? stopped;

  /// Told when the database was taken from under this launch (the web: another window is deleting
  /// or upgrading it, or the browser closed it): the app shows its screen with Try again at once,
  /// instead of failing on the next save. Null where that cannot happen (a device's own file).
  final Stream<StorageBlocked>? detached;

  /// What may wait for the first frame (a look at the old database that is only told in a log):
  /// the app runs it once the page is up, never before.
  final Future<void> Function()? afterFirstFrame;
}

/// The start cannot go on, and the old database is NOT to be used instead: the new store is there
/// (its file exists) and cannot be opened or read, so the data may be only in it - writing the old
/// database would give the person old data to work on, and lose that work at the next good launch.
/// The app shows a screen that names it and offers what can be done.
class StorageBlocked {
  const StorageBlocked({required this.detail, this.folder, this.export, this.quit});

  /// What went wrong, as the store said it (not translated: it is for a person who reports it).
  final String detail;

  /// The folder the store's files are in, for a person who copies it by hand (null when it is not
  /// known: the support directory could not even be found).
  final String? folder;

  /// Saves a copy of the store's files (the database, its log, the folder of blobs, the old
  /// database) where the person picks: true when it was saved, false when the person cancelled,
  /// an exception when it could not be. Null when there is nothing to copy.
  final Future<bool> Function()? export;

  /// Ends the app (a computer; a phone's app is left by the person).
  final void Function()? quit;
}

/// The copy of the store's files is more than one file can hold: the person copies [folder] by hand
/// (what [StorageBlocked.export] throws).
class StorageCopyTooLarge implements Exception {
  const StorageCopyTooLarge(this.folder);

  final String folder;

  @override
  String toString() => 'StorageCopyTooLarge: $folder';
}

/// [startStorage] could not open the storage, and was not told how to ask the person
/// ([StorageStartOptions.onBlocked]).
class StorageUnavailable implements Exception {
  const StorageUnavailable(this.detail);

  final String detail;

  @override
  String toString() => 'StorageUnavailable: $detail';
}

/// What a start can be told (the app gives none of it; a test does).
class StorageStartOptions {
  const StorageStartOptions({
    this.supportPath,
    this.onUpdating,
    this.onProgress,
    this.onWaiting,
    this.onBlocked,
    this.save,
    this.log,
  });

  /// The folder the databases are in (the app's support directory by default).
  final String? supportPath;

  /// The old database is about to be moved, or this window has to wait for another that holds it
  /// ([onWaiting]): the app shows its "updating" screen. Called once for the screen, by whichever
  /// needs it first - and again only if another screen ([onBlocked]) took its place meanwhile.
  /// Awaited (the screen is drawn before the work starts).
  final FutureOr<void> Function()? onUpdating;

  /// How far the move is, 0 to 1.
  final void Function(double fraction)? onProgress;

  /// Another window of the app holds the old database (it is moving it, or it runs on it): true
  /// while this one waits for it - the "updating" screen, put up for the wait if it was not yet,
  /// says why this window does not go on -, false when it is let in.
  final FutureOr<void> Function(bool waiting)? onWaiting;

  /// The start cannot go on and must not fall back to the old database ([StorageBlocked]): the
  /// app shows its screen and returns when the person asks to try again. Without it the start
  /// throws [StorageUnavailable].
  final Future<void> Function(StorageBlocked problem)? onBlocked;

  /// How a copy of the store's files is saved (the person's own dialog); without it a blocked
  /// start offers no copy.
  final StorageSaveFile? save;

  /// The report of the move and what went wrong (`dart:developer`'s log by default).
  final StorageLog? log;
}
