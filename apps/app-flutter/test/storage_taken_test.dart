// What the app does when the database is taken from under its launch (`lib/storage/taken.dart`):
// the screen with Try again, and Try again closes the storage the app is ON and starts again.

import 'dart:async';
import 'dart:io';

import 'package:dudko_agent_app/storage/app_storage.dart';
import 'package:dudko_agent_app/storage/start_types.dart';
import 'package:dudko_agent_app/storage/taken.dart';
import 'package:flutter_test/flutter_test.dart';

/// A storage that says only whether it was closed (and may fail at it).
class _Storage extends Fake implements AppStorage {
  _Storage(this.name, this.log, {this.failsToClose = false});

  final String name;
  final List<String> log;
  final bool failsToClose;
  int closes = 0;

  @override
  Future<void> close() async {
    closes++;
    log.add('close $name');
    if (failsToClose) throw StateError('already taken');
  }
}

StorageBlocked problem(String detail) => StorageBlocked(detail: detail);

Future<void> settle() => Future<void>.delayed(const Duration(milliseconds: 20));

void main() {
  late List<String> log;
  late StreamController<StorageBlocked> detached;
  setUp(() {
    log = [];
    detached = StreamController<StorageBlocked>.broadcast();
  });
  tearDown(() => detached.close());

  test('a detach puts the screen up, with the problem, and nothing is closed until the person '
      'asks to try again', () async {
    final first = _Storage('first', log);
    final shown = <StorageBlocked>[];
    final taken = StorageTaken(
      current: () => first,
      show: (p, retry) async => shown.add(p),
      restart: () async => log.add('restart'),
    );
    taken.watch(StorageStart(first, detached: detached.stream));
    detached.add(problem('another window'));
    await settle();
    expect(shown.single.detail, 'another window');
    expect(log, isEmpty);
  });

  test('Try again closes the storage the app is on NOW, not the one the launch began with, and '
      'starts again after', () async {
    final began = _Storage('began', log);
    final live = _Storage('live', log);
    AppStorage on = began;
    late Future<void> Function() retry;
    final taken = StorageTaken(
      current: () => on,
      show: (p, r) async => retry = r,
      restart: () async => log.add('restart'),
    );
    taken.watch(StorageStart(began, detached: detached.stream));
    // "Delete everything" on a launch that ran on the old database: the app goes on on another.
    on = live;
    detached.add(problem('taken'));
    await settle();
    await retry();
    expect(log, ['close live', 'restart']);
    expect(began.closes, 0);
    expect(live.closes, 1);
  });

  test(
    'a storage that cannot be closed (the browser took it) does not stop the start again',
    () async {
      final live = _Storage('live', log, failsToClose: true);
      late Future<void> Function() retry;
      final taken = StorageTaken(
        current: () => live,
        show: (p, r) async => retry = r,
        restart: () async => log.add('restart'),
      );
      taken.watch(StorageStart(live, detached: detached.stream));
      detached.add(problem('taken'));
      await settle();
      await retry();
      expect(log, ['close live', 'restart']);
    },
  );

  test('a start that is watched in its place: only the new one is listened to', () async {
    final first = _Storage('first', log);
    final other = StreamController<StorageBlocked>.broadcast();
    addTearDown(other.close);
    final shown = <String>[];
    final taken = StorageTaken(
      current: () => first,
      show: (p, r) async => shown.add(p.detail),
      restart: () async {},
    );
    taken.watch(StorageStart(first, detached: detached.stream));
    taken.watch(StorageStart(first, detached: other.stream));
    detached.add(problem('old'));
    other.add(problem('new'));
    await settle();
    expect(shown, ['new']);
  });

  test('a start that cannot be taken from under (a device\'s own file) is not listened to', () {
    final first = _Storage('first', log);
    final taken = StorageTaken(
      current: () => first,
      show: (p, r) async => log.add('shown'),
      restart: () async {},
    );
    taken.watch(StorageStart(first));
    expect(log, isEmpty);
  });

  test('the app asks for the storage it is on, and for the reason it stayed on the old data', () {
    // `main.dart` is the app's start and runs the platform; what it hands to the pieces is read
    // from its source, so that the storage Try again closes cannot go back to the launch's first.
    final code = File('lib/main.dart').readAsStringSync();
    expect(code, contains('current: () => deps.storage,'));
    expect(code, contains('storageStopped: start.stopped,'));
    expect(code, contains('..storageStopped = again.stopped;'));
    expect(code, contains('taken.watch(start);'));
    expect(code, contains('taken.watch(again);'));
  });

  test('a launch that is on the old database says why: failed, unless it was told otherwise', () {
    final s = _Storage('s', log);
    expect(StorageStart(s).stopped, isNull);
    expect(StorageStart(s, failed: true).stopped, MoveStopped.failed);
    expect(
      StorageStart(s, failed: true, stopped: MoveStopped.noEstimate).stopped,
      MoveStopped.noEstimate,
    );
    expect(StorageStart(s, failed: true, stopped: MoveStopped.noRoom).stopped, MoveStopped.noRoom);
  });
}
