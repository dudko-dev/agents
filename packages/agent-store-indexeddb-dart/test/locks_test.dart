@TestOn('browser')
@Timeout(Duration(minutes: 1))
library;

// Web Locks as a function: one holder at a time, freed when the body ends or fails.
import 'dart:async';

import 'package:dudko_agent_store_indexeddb/dudko_agent_store_indexeddb.dart';
import 'package:test/test.dart';

import 'support/db.dart';

void main() {
  test('this browser has Web Locks', () {
    expect(webLocksAvailable(), isTrue);
  });

  test('two holders of one name run one after the other', () async {
    final name = freshName('lock');
    final log = <String>[];
    final first = Completer<void>();
    final a = withWebLock(name, () async {
      log.add('a in');
      await first.future;
      log.add('a out');
      return 'a';
    });
    // Let `a` take the lock before `b` asks.
    await flush();
    final b = withWebLock(name, () async {
      log.add('b in');
      return 'b';
    });
    await flush();
    expect(log, ['a in'], reason: 'b waits');
    first.complete();
    expect(await a, 'a');
    expect(await b, 'b');
    expect(log, ['a in', 'a out', 'b in']);
  });

  test('ifAvailable does not wait, and does not run the body', () async {
    final name = freshName('lock');
    final held = Completer<void>();
    final a = withWebLock(name, () => held.future.then((_) => 1));
    await flush();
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
    await flush();
    expect(most, 3);
    var wrote = false;
    final writer = withWebLock(name, () async => wrote = true);
    await flush();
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
