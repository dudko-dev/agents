// The desktop platform of `sessionLock` / `watchSession` / the notices (`file_sync.dart`): the
// file lock and the mailbox. In one process (two tabs on one directory) the protocol runs as the
// core's in-memory tests run it; across PROCESSES a second instance (`helpers/lock_holder.dart`,
// a plain Dart process) holds, tries, posts and is killed. The guards - two holders never at once,
// a dead holder's lock freed, notices carry no data - are named `guard:` and mutation-checked.

@TestOn('vm')
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/src/sync/file_sync.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast_memory.dart';

/// A model whose answer waits for [gate] (when set); counts the calls going at once in [live].
class GateModel extends LanguageModel {
  GateModel({this.answer = 'answer', this.live});
  final String answer;
  final List<int>? live;

  /// Each answer takes this long (from the call).
  int delayMs = 0;
  Completer<void>? gate;
  final calls = <ModelCallOptions>[];
  final started = StreamController<int>.broadcast();
  @override
  String get provider => 'test';
  @override
  String get modelId => 'gate';
  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    calls.add(options);
    started.add(calls.length);
    final l = live;
    if (l != null) {
      l[0] += 1;
      if (l[0] > l[1]) l[1] = l[0];
    }
    try {
      final g = gate;
      if (g != null) await g.future;
      if (delayMs > 0) await Future<void>.delayed(Duration(milliseconds: delayMs));
      yield TextDeltaPart(answer);
      yield const FinishPart(finishReason: 'stop', usage: Usage(inputTokens: 1, outputTokens: 1));
    } finally {
      if (l != null) l[0] -= 1;
    }
  }
}

Future<void> pump([int ms = 50]) => Future<void>.delayed(Duration(milliseconds: ms));

String get _dart {
  final root = Platform.environment['FLUTTER_ROOT'];
  if (root != null) {
    final exe = File('$root/bin/cache/dart-sdk/bin/dart${Platform.isWindows ? '.exe' : ''}');
    if (exe.existsSync()) return exe.path;
  }
  return 'dart';
}

/// Another instance of the app: a Dart process on the same directory.
Future<Process> instance(Directory dir, List<String> args) => Process.start(_dart, [
  '--packages=${File('.dart_tool/package_config.json').absolute.path}',
  'test/helpers/lock_holder.dart',
  dir.path,
  ...args,
]);

Future<String> firstLine(Process p) => p.stdout
    .transform(utf8.decoder)
    .transform(const LineSplitter())
    .first
    .timeout(const Duration(seconds: 60));

void main() {
  late Directory dir;
  setUp(() async => dir = await Directory.systemTemp.createTemp('file-sync-'));
  tearDown(() async {
    try {
      await dir.delete(recursive: true);
    } catch (_) {}
  });

  Future<Agent> agentOn(Database db, SyncTab tab, LanguageModel model, {String? sessionLock}) =>
      createAgent(
        AgentConfig(
          model: model,
          memory: SembastContextStore(db, sync: SyncScope(tab, 'app.db')),
          sessionId: 's1',
          planning: false,
          synthesize: false,
          sessionLock: sessionLock,
          logLevel: 'silent',
        ),
      );

  group('one process, two tabs on one directory', () {
    test("'wait': the second run waits for the first and reads what it left", () async {
      final db = await newDatabaseFactoryMemory().openDatabase('a.db');
      final a = GateModel(answer: 'first')..gate = Completer<void>();
      final b = GateModel(answer: 'second');
      final agentA = await agentOn(db, fileSyncTab(dir), a);
      final agentB = await agentOn(db, fileSyncTab(dir), b);
      final runA = agentA.run('one');
      await a.started.stream.first;
      final events = <AgentEvent>[];
      final runB = agentB.run('two', RunOptions(onEvent: events.add));
      await pump(200);
      expect(b.calls, isEmpty);
      expect(events.single.toJson(), {
        'type': 'session.busy',
        'sessionId': 's1',
        'heldBy': 'another-tab',
      });
      a.gate!.complete();
      await runA;
      expect((await runB).finalText, 'second');
      expect(events[1].type, 'session.acquired');
      expect(b.calls.single.messages.map((m) => m.text).join(), contains('first'));
    });

    test("'fail' refuses while a run goes; 'this-tab' in the same tab", () async {
      final db = await newDatabaseFactoryMemory().openDatabase('a.db');
      final tab = fileSyncTab(dir);
      final a = GateModel()..gate = Completer<void>();
      final agentA = await agentOn(db, tab, a);
      final runA = agentA.run('one');
      await a.started.stream.first;
      final other = await agentOn(db, fileSyncTab(dir), GateModel(), sessionLock: 'fail');
      await expectLater(
        other.run('two'),
        throwsA(isA<SessionBusyError>().having((e) => e.heldBy, 'heldBy', 'another-tab')),
      );
      final same = await agentOn(db, tab, GateModel(), sessionLock: 'fail');
      await expectLater(
        same.run('three'),
        throwsA(isA<SessionBusyError>().having((e) => e.heldBy, 'heldBy', 'this-tab')),
      );
      a.gate!.complete();
      await runA;
      expect((await other.run('four')).finalText, 'answer');
    });

    test('guard: two holders never at once - eight runs in four tabs', () async {
      final db = await newDatabaseFactoryMemory().openDatabase('a.db');
      final live = [0, 0];
      final runs = <Future<RunResult>>[];
      for (var t = 0; t < 4; t += 1) {
        final tab = fileSyncTab(dir);
        for (var r = 0; r < 2; r += 1) {
          final m = GateModel(answer: 'a$t$r', live: live)..delayMs = 10;
          runs.add((await agentOn(db, tab, m)).run('go'));
        }
      }
      final results = await Future.wait(runs);
      expect(results.map((r) => r.finalText).toSet(), hasLength(8));
      expect(live[1], 1);
    });

    test('a stop while it waits frees its place - the next run goes at once', () async {
      final locks = FileSessionLock(Directory('${dir.path}/locks'));
      final first = (await locks.tryAcquire('n'))!;
      final stop = AbortController();
      final waiting = locks.acquire('n', signal: stop.signal);
      await pump();
      stop.abort();
      await expectLater(waiting, throwsA(isA<AbortError>()));
      await first.release();
      expect(await locks.tryAcquire('n'), isNotNull);
    });

    test('another tab watches the run live, sends it a message, stops it', () async {
      final db = await newDatabaseFactoryMemory().openDatabase('a.db');
      final m = GateModel(answer: 'the answer')..gate = Completer<void>();
      final agent = await agentOn(db, fileSyncTab(dir), m);
      final seen = <String>[];
      final watch = watchSession(
        SyncScope(fileSyncTab(dir), 'app.db'),
        sessionId: 's1',
        onEvent: (e) => seen.add(e.type),
      );
      final events = <AgentEvent>[];
      final run = agent.run('one', RunOptions(control: createRunControl(), onEvent: events.add));
      await m.started.stream.first;
      while (seen.isEmpty) {
        await pump();
      }
      expect(seen.first, 'run.start');
      expect(watch.state.running, isTrue);
      expect(await watch.send('from the other window'), isTrue);
      expect(await watch.stop(), isTrue);
      m.gate!.complete();
      expect((await run).stopped, isTrue);
      expect(
        events.firstWhere((e) => e.type == 'message.queued').toJson()['origin'],
        'another-tab',
      );
      while (watch.state.running) {
        await pump();
      }
      expect(watch.state.ended, 'stopped');
      watch.close();
    });

    test('guard: the stores\' notices name the record, never its data', () async {
      final db = await newDatabaseFactoryMemory().openDatabase('a.db');
      final heard = <StorageChange>[];
      final raw = <Object?>[];
      final listener = SyncScope(fileSyncTab(dir), 'app.db');
      final off = onStorageChange(listener, heard.add);
      final offRaw = listener.tab.hubOf(storageChannelName('app.db'))!.listen(raw.add);
      final scope = SyncScope(fileSyncTab(dir), 'app.db');
      await SembastContextStore(
        db,
        sync: scope,
      ).append('chat-1', const StoredMessage(role: 'user', content: 'my secret words'));
      await ChatStore(db, sync: scope).save('chat-1', [
        {'role': 'user', 'text': 'my secret words'},
      ]);
      await SembastVfsStore(db, sync: scope).put(
        'ns:/notes.md',
        VirtualFile(
          path: '/notes.md',
          content: 'file body',
          encoding: 'utf8',
          mimeType: 'text/markdown',
          size: 9,
          updatedAt: 1,
        ),
      );
      await ProviderCredentialStore(
        MemoryVaultForTests(),
        sync: scope,
      ).saveKey(ref: 'openai', providerType: 'openai', apiKey: 'sk-very-secret');
      while (heard.length < 4) {
        await pump();
      }
      expect(heard, [
        const StorageChange(kind: 'session', op: 'put', key: 'chat-1'),
        const StorageChange(kind: 'chats', op: 'put', key: 'chat-1'),
        const StorageChange(kind: 'files', op: 'put', key: '/notes.md', namespace: 'ns'),
        const StorageChange(kind: 'credentials', op: 'put'),
      ]);
      final text = jsonEncode(raw);
      for (final secret in ['my secret words', 'file body', 'sk-very-secret', 'openai']) {
        expect(text, isNot(contains(secret)));
      }
      off();
      offRaw();
    });

    test('a channel never hears its own messages, and keeps a writer\'s order', () async {
      final a = fileSyncTab(dir).hubOf('ch')!;
      final b = fileSyncTab(dir).hubOf('ch')!;
      final heardA = <Object?>[];
      final heardB = <Object?>[];
      final offA = a.listen(heardA.add);
      final offB = b.listen(heardB.add);
      for (var i = 0; i < 20; i += 1) {
        a.post({'i': i});
      }
      while (heardB.length < 20) {
        await pump();
      }
      expect(heardB, [
        for (var i = 0; i < 20; i += 1) {'i': i},
      ]);
      expect(heardA, isEmpty);
      offA();
      offB();
    });

    test('guard: once flushFileSync completes, every post is in the mailbox', () async {
      // A post returns before its file is written; a process that exits after it (a window
      // closing on its last notice) must be able to wait for the files, or the messages die
      // with it. Nothing listens here: the files themselves are the delivery.
      final hub = fileSyncTab(dir).hubOf('flush')!;
      final channel = FileSyncChannel(Directory('${dir.path}/mb'), 'direct');
      for (var i = 0; i < 20; i += 1) {
        hub.post({'i': i});
        channel.post({'i': i});
      }
      channel.close(); // closing does not drop what was posted
      await flushFileSync();
      int count(String path) =>
          Directory(path).listSync(recursive: true).whereType<File>().where((f) {
            return f.path.endsWith('.json') && !f.uri.pathSegments.last.startsWith('.');
          }).length;
      expect(count('${dir.path}/channels'), 20);
      expect(count('${dir.path}/mb'), 20);
      channel.post({'after': 'close'}); // a closed channel posts nothing
      await channel.flush();
      expect(count('${dir.path}/mb'), 20);
      await flushFileSync(); // nothing pending: completes at once
    });

    test('old messages are swept; one posted before a listener opened is not for it', () async {
      // A message of an hour ago, put there by hand. (Not a short time to live: a write slower than
      // it sweeps its own message, and the reader waits for ever.)
      final mailbox = await Directory('${dir.path}/mb').create();
      final old = DateTime.now().subtract(const Duration(hours: 1)).microsecondsSinceEpoch;
      final name = '${old.toString().padLeft(16, '0')}-gone-0000000001.json';
      await File('${mailbox.path}/$name').writeAsString('{"old":true}');
      final channel = FileSyncChannel(mailbox, 'writer');
      final heard = <Object?>[];
      final reader = FileSyncChannel(mailbox, 'reader')..onMessage = heard.add;
      // Some looks into the mailbox while the old one is there: the next post sweeps it.
      await pump(200);
      channel.post({'new': true});
      while (heard.isEmpty) {
        await pump();
      }
      expect(heard, [
        {'new': true},
      ]);
      // The sweep comes after the message is in place: heard is not swept yet.
      await channel.flush();
      final left = mailbox.listSync().whereType<File>().length;
      expect(left, 1, reason: 'the old one was swept on the next post');
      reader.close();
      channel.close();
    });
  });

  group('two processes', () {
    test('guard: two holders never at once - across processes, both ways', () async {
      final holder = await instance(dir, ['hold', 'session-x']);
      expect(await firstLine(holder), 'held');
      final locks = FileSessionLock(Directory('${dir.path}/locks'));
      expect(await locks.tryAcquire('session-x'), isNull);
      expect(await locks.heldExclusively('session-x'), isTrue);
      holder.stdin.writeln('release');
      await holder.exitCode.timeout(const Duration(seconds: 30));
      final mine = await locks.tryAcquire('session-x');
      expect(mine, isNotNull);
      // Asking about a lock this process holds must not touch it (a second handle's lock or close
      // would drop a POSIX lock).
      expect(await locks.heldExclusively('session-x'), isTrue);
      final other = await instance(dir, ['try', 'session-x']);
      expect(await firstLine(other), 'busy');
      await mine!.release();
      final again = await instance(dir, ['try', 'session-x']);
      expect(await firstLine(again), 'held');
    });

    test("guard: a dead holder's lock is freed - a waiting run goes on", () async {
      final holder = await instance(dir, ['hold', 'session-y']);
      expect(await firstLine(holder), 'held');
      final locks = FileSessionLock(Directory('${dir.path}/locks'));
      final waiting = locks.acquire('session-y');
      var got = false;
      unawaited(waiting.then((_) => got = true));
      await pump(300);
      expect(got, isFalse);
      holder.kill(ProcessSignal.sigkill); // the window crashed
      final hold = await waiting.timeout(const Duration(seconds: 10));
      expect(hold.name, 'session-y');
      expect(await locks.heldExclusively('session-y'), isTrue);
      await hold.release();
      expect(await locks.heldExclusively('session-y'), isFalse);
    });

    test('a message from another process arrives, in its order', () async {
      final hub = fileSyncTab(dir).hubOf('relay')!;
      final heard = <Object?>[];
      final off = hub.listen(heard.add);
      final poster = await instance(dir, ['post', 'relay', '5']);
      // "posted": its five files are on disk (it waited for them, not for a guessed time).
      expect(await firstLine(poster), 'posted');
      await poster.exitCode.timeout(const Duration(seconds: 60));
      final deadline = DateTime.now().add(const Duration(seconds: 10));
      while (heard.length < 5) {
        if (DateTime.now().isAfter(deadline)) {
          final files = Directory('${dir.path}/channels')
              .listSync(recursive: true)
              .whereType<File>()
              .map((f) => f.uri.pathSegments.last)
              .toList();
          fail('heard ${heard.length} of 5; the mailbox holds $files');
        }
        await pump();
      }
      expect(heard, [
        for (var i = 0; i < 5; i += 1) {'i': i},
      ]);
      off();
    });
  });
}
