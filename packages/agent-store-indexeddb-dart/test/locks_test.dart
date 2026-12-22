@TestOn('browser')
@Timeout(Duration(minutes: 1))
library;

// Web Locks as a function: one holder at a time, freed when the body ends or fails.
//
// The browser grants and queues a lock in its own time, so no number of turns or delay proves that
// a holder is in, or that another is kept out: the tests wait for what they are about - a body says
// it is in, the browser says a request waits.
import 'dart:async';
import 'dart:js_interop';

import 'package:dudko_agent_store_indexeddb/dudko_agent_store_indexeddb.dart';
import 'package:test/test.dart';
import 'package:web/web.dart';

import 'support/db.dart';

/// How many requests the browser keeps waiting for the lock [name].
Future<int> waitingFor(String name) async {
  final state = await window.navigator.locks.query().toDart;
  return state.pending.toDart.where((lock) => lock.name == name).length;
}

/// Returns once [done] holds; fails the test, saying [what] did not happen, if it never does.
Future<void> until(FutureOr<bool> Function() done, String what) async {
  final watch = Stopwatch()..start();
  while (!await done()) {
    if (watch.elapsed > const Duration(seconds: 30)) fail('after 30 s still not: $what');
    await Future<void>.delayed(const Duration(milliseconds: 1));
  }
}

void main() {
  test('this browser has Web Locks', () {
    expect(webLocksAvailable(), isTrue);
  });

  test('two holders of one name run one after the other', () async {
    final name = freshName('lock');
    final log = <String>[];
    final aIn = Completer<void>();
    final release = Completer<void>();
    final a = withWebLock(name, () async {
      log.add('a in');
      aIn.complete();
      await release.future;
      log.add('a out');
      return 'a';
    });
    await aIn.future;
    final b = withWebLock(name, () async {
      log.add('b in');
      return 'b';
    });
    // The browser has b's request: it waits, or - were the lock no lock - b is in.
    await until(
      () async => log.contains('b in') || await waitingFor(name) == 1,
      'b waits or is in',
    );
    expect(log, ['a in'], reason: 'b waits');
    release.complete();
    expect(await a, 'a');
    expect(await b, 'b');
    expect(log, ['a in', 'a out', 'b in']);
  });

  test('ifAvailable does not wait, and does not run the body', () async {
    final name = freshName('lock');
    final aIn = Completer<void>();
    final held = Completer<void>();
    final a = withWebLock(name, () {
      aIn.complete();
      return held.future.then((_) => 1);
    });
    await aIn.future;
    var ran = false;
    final got = await withWebLock(name, () async {
      ran = true;
      return 2;
    }, ifAvailable: true);
    expect(got, isNull);
    expect(ran, isFalse);
    held.complete();
    expect(await a, 1);
    // Free now: it runs.
    expect(await withWebLock(name, () async => 3, ifAvailable: true), 3);
  });

  test('shared holders coexist, and an exclusive one waits for them', () async {
    final name = freshName('lock');
    final release = Completer<void>();
    var inside = 0;
    var most = 0;
    Future<int> reader() => withWebLock(name, () async {
      inside++;
      most = inside > most ? inside : most;
      await release.future;
      inside--;
      return 1;
    }, shared: true).then((v) => v!);
    final readers = [reader(), reader(), reader()];
    await until(() => inside == 3, 'three readers in at once');
    expect(most, 3);
    var wrote = false;
    final writer = withWebLock(name, () async => wrote = true);
    await until(() async => wrote || await waitingFor(name) == 1, 'the writer waits or wrote');
    expect(wrote, isFalse);
    release.complete();
    await Future.wait(readers);
    expect(await writer, isTrue);
  });

  test('the lock is freed when the body fails', () async {
    final name = freshName('lock');
    await expectLater(
      withWebLock<void>(name, () async => throw StateError('boom')),
      throwsA(isA<StateError>()),
    );
    expect(await withWebLock(name, () async => 'free', ifAvailable: true), 'free');
  });
}
