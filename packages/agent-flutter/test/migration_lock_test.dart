// The lock around the migration: callers of one isolate take turns (a caller that gives up does not
// let the one behind it in), isolates of one process exclude each other (the OS's lock cannot: it
// belongs to the process), another process's lock is respected and a left-behind one is taken over.
//
// The first test that needs another process compiles its script (`helpers/compiled.dart`): a minute
// on a busy machine.

@Timeout(Duration(minutes: 5))
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:isolate';

import 'package:dudko_agent_flutter/migration.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/compiled.dart';

const _beat = Duration(milliseconds: 30);
const _stale = Duration(milliseconds: 400);

MigrationLock _beside(String path) =>
    MigrationLock.beside(path, heartbeat: _beat, staleAfter: _stale);

// ---------------------------------------------------------------------------------------------
// what other isolates run (top-level, so that nothing but a few strings is sent)

/// [rounds] times: take the lock, be alone in it for a moment. True when nobody else ever was.
Future<bool> _exclusive(String path, int id, int rounds) async {
  final lock = _beside(path);
  final marker = File('$path.inside');
  var alone = true;
  for (var i = 0; i < rounds; i++) {
    final lease = await lock.acquire(timeout: const Duration(seconds: 60));
    if (marker.existsSync()) alone = false;
    marker.writeAsStringSync('$id');
    await Future<void>.delayed(const Duration(milliseconds: 10));
    if (marker.readAsStringSync() != '$id') alone = false;
    marker.deleteSync();
    await lease.release();
  }
  return alone;
}

Future<bool> _inIsolate(String path, int id, int rounds) =>
    Isolate.run(() => _exclusive(path, id, rounds));

/// Ask for the lock for [wait] and give up: true when it timed out, as it should.
Future<bool> _giveUp(String path, Duration wait) async {
  try {
    await _beside(path).acquire(timeout: wait);
    return false;
  } on TimeoutException {
    return true;
  }
}

Future<bool> _giveUpInIsolate(String path, Duration wait) => Isolate.run(() => _giveUp(path, wait));

/// An isolate that takes the lock, says so, and never lets go (it is killed).
Future<void> _holdForever(List<Object> a) async {
  await _beside(a[1] as String).acquire();
  (a[0] as SendPort).send('locked');
  final keepAlive = ReceivePort();
  await keepAlive.first;
}

void main() {
  tearDownAll(deleteCompiled);
  late Directory dir;
  late String path;

  setUp(() {
    dir = Directory.systemTemp.createTempSync('agent-flutter-lock-');
    addTearDown(() => dir.deleteSync(recursive: true));
    path = '${dir.path}/dudko-agent.db';
  });

  group('callers of one isolate take turns', () {
    for (final kind in ['in the isolate only', 'beside a database']) {
      MigrationLock lockOf() =>
          kind == 'in the isolate only' ? MigrationLock.inIsolate(path) : _beside(path);

      test('$kind: a waiter that gives up does not let the one behind it in', () async {
        final lock = lockOf();
        final holder = await lock.acquire();
        // A asks, with a short patience; C asks after it and waits as long as it takes.
        final a = lock.acquire(timeout: const Duration(milliseconds: 100));
        final aGaveUp = expectLater(a, throwsA(isA<TimeoutException>()));
        var cHolds = false;
        final c = lock.acquire().then((l) {
          cHolds = true;
          return l;
        });
        await aGaveUp;
        await Future<void>.delayed(const Duration(milliseconds: 300));
        expect(cHolds, isFalse, reason: 'the holder holds still');
        await holder.release();
        final lease = await c;
        expect(cHolds, isTrue);
        await lease.release();
      });

      test('$kind: in the order they asked, and a lock that was let go is free', () async {
        final lock = lockOf();
        final order = <int>[];
        final first = await lock.acquire();
        final waiters = [
          for (var i = 1; i <= 3; i++)
            lock.acquire().then((l) async {
              order.add(i);
              await l.release();
            }),
        ];
        await Future<void>.delayed(const Duration(milliseconds: 50));
        expect(order, isEmpty);
        await first.release();
        await Future.wait(waiters);
        expect(order, [1, 2, 3]);
        await (await lock.acquire(timeout: const Duration(seconds: 1))).release();
      });
    }

    test('a lease is let go twice without harm', () async {
      final lease = await _beside(path).acquire();
      await lease.release();
      await lease.release();
      await (await _beside(path).acquire(timeout: const Duration(seconds: 1))).release();
    });
  });

  group('isolates of one process', () {
    test('exclude each other, though the OS lock would grant it to all of them', () async {
      final results = await Future.wait([for (var i = 0; i < 4; i++) _inIsolate(path, i, 5)]);
      expect(results, everyElement(isTrue), reason: 'nobody else was in the lock');
      expect(File('$path.migrate.owner').existsSync(), isFalse, reason: 'let go');
    });

    test('one that gives up does not take the OS lock away from the one that holds it', () async {
      final holder = await _beside(path).acquire();
      expect(await _giveUpInIsolate(path, const Duration(milliseconds: 300)), isTrue);
      // Asked as another process would.
      final probe = await Process.run(dartExecutable, [
        await compiled('test/support/try_lock.dart'),
        path,
      ]);
      expect('${probe.stdout}'.trim(), 'busy', reason: '${probe.stderr}');
      await holder.release();
      final after = await Process.run(dartExecutable, [
        await compiled('test/support/try_lock.dart'),
        path,
      ]);
      expect('${after.stdout}'.trim(), 'free', reason: '${after.stderr}');
    });

    test('the owner keeps its file fresh while it holds the lock', () async {
      final holder = await _beside(path).acquire();
      await Future<void>.delayed(const Duration(milliseconds: 600));
      final age = DateTime.now().difference(File('$path.migrate.owner').statSync().modified);
      expect(age, lessThan(const Duration(milliseconds: 300)), reason: 'beat every 30 ms');
      // So that one that holds it longer than the time it is judged by is not taken from.
      expect(await _giveUpInIsolate(path, const Duration(milliseconds: 900)), isTrue);
      await holder.release();
    });

    test('an isolate that was killed holding the lock does not hold it for ever', () async {
      final port = ReceivePort();
      final isolate = await Isolate.spawn(_holdForever, <Object>[port.sendPort, path]);
      expect(await port.first, 'locked');
      isolate.kill(priority: Isolate.immediate);
      final since = Stopwatch()..start();
      // Not at once: it may be alive.
      expect(await _giveUp(path, const Duration(milliseconds: 100)), isTrue);
      final lease = await _beside(path).acquire(timeout: const Duration(seconds: 10));
      expect(since.elapsed, greaterThanOrEqualTo(_stale), reason: 'it is left behind once stale');
      await lease.release();
    });
  });

  group('a clock that was set back, and a holder that is only quiet', () {
    final future = DateTime.now().add(const Duration(hours: 1));

    test(
      'the owner file of a process that is gone, with a time in the future, is taken over',
      () async {
        // A process that is gone: it ran and ended.
        final gone = (await Process.run('true', const [])).pid;
        final owner = File('$path.migrate.owner')..writeAsStringSync('$gone:left-behind');
        owner.setLastModifiedSync(future);
        final since = Stopwatch()..start();
        final lease = await _beside(path).acquire(timeout: const Duration(seconds: 10));
        expect(since.elapsed, lessThan(const Duration(seconds: 5)), reason: 'not an hour');
        await lease.release();
      },
    );

    test('the owner file of a live process is not taken from it, whatever its time says', () async {
      final stop = '${dir.path}/stop';
      final holder = await Process.start(dartExecutable, [
        await compiled('test/support/hold_lock.dart'),
        path,
        stop,
        '30000',
        '400',
      ]);
      addTearDown(holder.kill);
      final out = holder.stdout.transform(utf8.decoder).transform(const LineSplitter());
      final locked = Completer<void>();
      out.listen((l) {
        if (l == 'locked' && !locked.isCompleted) locked.complete();
      });
      await locked.future.timeout(const Duration(seconds: 120));
      final owner = File('$path.migrate.owner');
      final who = owner.readAsStringSync();
      owner.setLastModifiedSync(future);
      await expectLater(
        _beside(path).acquire(timeout: const Duration(milliseconds: 1500)),
        throwsA(isA<TimeoutException>()),
      );
      expect(owner.readAsStringSync(), who, reason: 'its OS lock is held: it is alive');
      File(stop).writeAsStringSync('go');
      expect(await holder.exitCode, 0);
    });

    test(
      'an owner of this process is judged from when it was first seen, not by its time',
      () async {
        // A file of this process (an isolate that was killed) whose time is long past: a waiter
        // that first sees it now gives it the time it is judged by, from now.
        final owner = File('$path.migrate.owner')..writeAsStringSync('$pid:left-behind');
        owner.setLastModifiedSync(DateTime.now().subtract(const Duration(hours: 1)));
        final since = Stopwatch()..start();
        final lease = await _beside(path).acquire(timeout: const Duration(seconds: 10));
        expect(since.elapsed, greaterThanOrEqualTo(_stale));
        expect(since.elapsed, lessThan(const Duration(seconds: 5)));
        await lease.release();
      },
    );

    test(
      'an owner of this process that shows signs of life is not taken from, whatever its time',
      () async {
        // Its beats put its time at odd places (the clock was set back): the file changes, which is
        // what is looked at.
        final owner = File('$path.migrate.owner')..writeAsStringSync('$pid:alive');
        var beat = 0;
        void touch() => owner.setLastModifiedSync(
          DateTime.now().subtract(Duration(hours: 1, milliseconds: beat++)),
        );
        touch();
        final beating = Timer.periodic(const Duration(milliseconds: 100), (_) => touch());
        addTearDown(beating.cancel);
        await expectLater(
          _beside(path).acquire(timeout: const Duration(milliseconds: 1500)),
          throwsA(isA<TimeoutException>()),
        );
        beating.cancel();
        final since = Stopwatch()..start();
        final lease = await _beside(path).acquire(timeout: const Duration(seconds: 10));
        expect(since.elapsed, greaterThanOrEqualTo(_stale), reason: 'from the last sign of life');
        await lease.release();
      },
    );
  });

  group('processes', () {
    test('a live owner whose file has gone stale is not taken from: its OS lock is held', () async {
      final stop = '${dir.path}/stop';
      // It beats every 30 s: its file is stale after 400 ms, and the owner is alive.
      final holder = await Process.start(dartExecutable, [
        await compiled('test/support/hold_lock.dart'),
        path,
        stop,
        '30000',
        '400',
      ]);
      addTearDown(holder.kill);
      final out = holder.stdout.transform(utf8.decoder).transform(const LineSplitter());
      final locked = Completer<void>();
      out.listen((l) {
        if (l == 'locked' && !locked.isCompleted) locked.complete();
      });
      await locked.future.timeout(const Duration(seconds: 120));
      final owner = File('$path.migrate.owner');
      final who = owner.readAsStringSync();
      await expectLater(
        _beside(path).acquire(timeout: const Duration(milliseconds: 1500)),
        throwsA(isA<TimeoutException>()),
      );
      expect(owner.existsSync(), isTrue, reason: 'its file was not taken from it');
      expect(owner.readAsStringSync(), who);
      File(stop).writeAsStringSync('go');
      expect(await holder.exitCode, 0);
      expect(owner.existsSync(), isFalse);
      await (await _beside(path).acquire(timeout: const Duration(seconds: 2))).release();
    });
  });
}
