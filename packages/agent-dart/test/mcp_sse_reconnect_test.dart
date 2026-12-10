// A dropped HTTP+SSE stream opened again (`lib/src/mcp/sse_reconnect.dart`, the port of the
// TypeScript cores' `mcp/sse-reconnect.ts`): the rules on fakes (the attempt is a function the
// test answers, the timers a list the test fires), then the connector against the real test
// server's `/sse` and its `sseFaults` / `dropSse` - the TypeScript cores' tests, the same cases.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

import 'helpers/mcp_servers.dart';

class _FakeTimer {
  _FakeTimer(this.ms, this.fire);
  final int ms;
  final void Function() fire;
  bool cancelled = false;
  void cancel() => cancelled = true;
}

class _Fake {
  final timers = <_FakeTimer>[];
  final logs = <(String, String)>[];
  var attempts = 0;
  Future<void> Function() answer = () async {};
  late final McpSseReconnector r;

  _Fake([McpReconnectionOptions? options]) {
    r = McpSseReconnector(
      server: 's',
      options: mcpSseReconnectionOf(options),
      reconnect: () {
        attempts += 1;
        return answer();
      },
      log: (level, message) => logs.add((level, message)),
      timer: (ms, fire) {
        final t = _FakeTimer(ms, fire);
        timers.add(t);
        return t;
      },
    );
  }

  Future<void> fire(int ms) async {
    final t = timers.firstWhere((x) => !x.cancelled && x.ms == ms);
    t.cancelled = true;
    t.fire();
    for (var i = 0; i < 5; i++) {
      await Future<void>.delayed(Duration.zero);
    }
  }
}

Future<Object?> callTool(
  ConnectedMcp c,
  String key, [
  Map<String, Object?> args = const {},
]) async => c.tools[key]!.execute!(args, ToolCallOptions(toolCallId: 't1'));

Future<void> until(FutureOr<bool> Function() ok, {int ms = 10000}) async {
  final end = DateTime.now().add(Duration(milliseconds: ms));
  while (!await ok()) {
    if (DateTime.now().isAfter(end)) throw StateError('timed out waiting');
    await Future<void>.delayed(const Duration(milliseconds: 10));
  }
}

void main() {
  group('the rules (sse-reconnect.ts, the same names and sentences)', () {
    test('the backoff and the options', () {
      const d = mcpSseReconnectionDefaults;
      expect([0, 1, 2, 3, 4, 20].map((n) => mcpSseReconnectDelay(d, n)).toList(), [
        1000,
        1500,
        2250,
        3375,
        5063,
        30000,
      ]);
      final o = mcpSseReconnectionOf(
        const McpReconnectionOptions(
          initialReconnectionDelay: 10,
          maxReconnectionDelay: 40,
          reconnectionDelayGrowFactor: 2,
          maxRetries: 0,
        ),
      );
      expect(
        [
          o.initialReconnectionDelay,
          o.maxReconnectionDelay,
          o.reconnectionDelayGrowFactor,
          o.maxRetries,
        ],
        [10, 40, 2, 0],
      );
      final bad = mcpSseReconnectionOf(
        const McpReconnectionOptions(
          initialReconnectionDelay: -1,
          maxReconnectionDelay: double.nan,
          reconnectionDelayGrowFactor: 0.5,
          maxRetries: 1.5,
        ),
      );
      expect(
        [
          bad.initialReconnectionDelay,
          bad.maxReconnectionDelay,
          bad.reconnectionDelayGrowFactor,
          bad.maxRetries,
        ],
        [1000, 30000, 1.5, 5],
      );
    });

    test('a drop waits the first delay, one attempt, back to connected', () async {
      final f = _Fake();
      expect(f.r.state, 'connected');
      expect(f.r.dropped('cut'), isTrue);
      expect(f.r.drops, 1);
      expect(f.r.state, 'reconnecting');
      expect(f.r.dropped('again'), isFalse);
      expect(f.r.drops, 1);
      expect(f.attempts, 0);
      await f.fire(1000);
      expect(f.attempts, 1);
      expect(f.r.state, 'connected');
      expect(f.logs.any((l) => l.$1 == 'warn' && l.$2.contains('stream dropped (cut)')), isTrue);
      expect(
        f.logs.any((l) => l.$1 == 'info' && l.$2.contains('reconnected over HTTP+SSE')),
        isTrue,
      );
    });

    test('failed attempts back off, then down after maxRetries', () async {
      final f = _Fake(const McpReconnectionOptions(maxRetries: 3));
      f.answer = () async => throw StateError('refused');
      f.r.dropped('cut');
      await f.fire(1000);
      await f.fire(1500);
      await f.fire(2250);
      expect(f.attempts, 3);
      expect(f.r.state, 'down');
      expect(f.timers.where((t) => !t.cancelled), isEmpty);
      expect(f.logs.where((l) => RegExp(r'attempt \d of 3 failed').hasMatch(l.$2)).length, 3);
      expect(f.logs.last.$1, 'error');
      expect(f.logs.last.$2, contains('gave up reconnecting the HTTP+SSE stream after 3 attempt'));
      await expectLater(
        f.r.ready(1000),
        throwsA(
          isA<McpSseUnavailableError>()
              .having((e) => e.reason, 'reason', 'down')
              .having(
                (e) => e.message,
                'message',
                contains(
                  'is down: its HTTP+SSE stream dropped and 3 reconnection attempt(s) failed',
                ),
              ),
        ),
      );
      expect(f.r.dropped('x'), isFalse);
    });

    test('maxRetries 0 gives up at once', () {
      final f = _Fake(const McpReconnectionOptions(maxRetries: 0));
      f.r.dropped('cut');
      expect(f.r.state, 'down');
      expect(f.attempts, 0);
      expect(f.logs.any((l) => l.$2.contains('no reconnection is tried')), isTrue);
    });

    test('the count starts afresh after a reconnection', () async {
      final f = _Fake(const McpReconnectionOptions(maxRetries: 2));
      var fail = true;
      f.answer = () async {
        if (fail) throw StateError('no');
      };
      f.r.dropped('one');
      await f.fire(1000);
      fail = false;
      await f.fire(1500);
      expect(f.r.state, 'connected');
      fail = true;
      f.r.dropped('two');
      await f.fire(1000);
      expect(f.r.state, 'reconnecting');
      await f.fire(1500);
      expect(f.r.state, 'down');
    });

    test('ready waits while reconnecting - when back, bounded, abortable', () async {
      final f = _Fake();
      await f.r.ready(10);
      f.r.dropped('cut');
      var settled = false;
      final waiting = f.r.ready(60000).then((_) => settled = true);
      await Future<void>.delayed(Duration.zero);
      expect(settled, isFalse);
      await f.fire(1000);
      await waiting;
      expect(settled, isTrue);
      expect(f.timers.where((t) => t.ms == 60000).every((t) => t.cancelled), isTrue);

      f.r.dropped('again');
      final bounded = f.r.ready(250);
      f.timers.firstWhere((x) => !x.cancelled && x.ms == 250).fire();
      await expectLater(
        bounded,
        throwsA(
          isA<McpSseUnavailableError>()
              .having((e) => e.reason, 'reason', 'reconnecting')
              .having((e) => e.message, 'message', contains('did not come back within 250 ms')),
        ),
      );
      final ctrl = AbortController();
      final aborted = f.r.ready(60000, ctrl.signal);
      ctrl.abort(StateError('stop'));
      await expectLater(aborted, throwsA(isA<StateError>()));
      final pre = AbortController()..abort(StateError('before'));
      await expectLater(f.r.ready(60000, pre.signal), throwsA(isA<StateError>()));
    });

    test('a waiting call fails as down when the last attempt fails', () async {
      final f = _Fake(const McpReconnectionOptions(maxRetries: 1));
      f.answer = () async => throw StateError('no');
      f.r.dropped('cut');
      final waiting = f.r.ready(60000);
      final expectation = expectLater(
        waiting,
        throwsA(isA<McpSseUnavailableError>().having((e) => e.reason, 'reason', 'down')),
      );
      await f.fire(1000);
      await expectation;
    });

    test('stop takes the pending attempt down; nothing after it', () async {
      final f = _Fake();
      f.r.dropped('cut');
      final waiting = f.r.ready(60000);
      f.r.stop();
      await waiting;
      expect(f.r.state, 'closed');
      expect(f.timers.every((t) => t.cancelled), isTrue);
      final logged = f.logs.length;
      f.r.stop();
      expect(f.r.dropped('late'), isFalse);
      expect(f.logs.length, logged);
      final g = _Fake();
      final release = Completer<void>();
      g.answer = () => release.future;
      g.r.dropped('cut');
      await g.fire(1000);
      g.r.stop();
      release.complete();
      await Future<void>.delayed(Duration.zero);
      expect(g.r.state, 'closed');
      expect(g.logs.any((l) => l.$2.contains('reconnected')), isFalse);
    });

    test('the dropped sentence names the tool and says it was not sent again', () {
      final e = McpSseUnavailableError('docs', 'dropped', tool: 'write');
      expect(e.name, 'McpSseUnavailableError');
      expect(
        e.message,
        startsWith(
          'MCP server "docs": the HTTP+SSE stream dropped while "write" was in flight; the call was not sent again',
        ),
      );
    });
  });

  group('the connector, over the test server (sseFaults, dropSse)', () {
    late LocalMcp mcp;
    late String sseUrl;
    setUp(() async {
      mcp = await LocalMcp.start({'sse': true});
      sseUrl = mcp.info['sseUrl'] as String;
    });
    tearDown(() => mcp.close());

    const fast = McpReconnectionOptions(
      initialReconnectionDelay: 20,
      maxReconnectionDelay: 50,
      maxRetries: 3,
    );
    Future<int> initializes() async => ((await mcp.state())['requests'] as List)
        .where((r) => (r as Map)['method'] == 'initialize')
        .length;

    test('a dropped stream is a new session; a call in flight fails, never sent again', () async {
      final changed = <String>[];
      final c = await connectMcpHttp({
        'old': McpHttpServerConfig(url: sseUrl, transport: 'sse', reconnection: fast),
      }, ConnectMcpOptions(onToolsChanged: changed.add));
      addTearDown(c.close);
      final names = c.tools.keys.toList();
      await mcp.send({
        'cmd': 'set',
        'key': 'sseFaults',
        'value': {'dropOnCall': 'echo'},
      });
      await expectLater(
        callTool(c, 'old__echo', {'text': 'lost'}),
        throwsA(
          isA<McpSseUnavailableError>()
              .having((e) => e.reason, 'reason', 'dropped')
              .having(
                (e) => e.message,
                'message',
                contains('was in flight; the call was not sent again'),
              ),
        ),
      );
      expect(await callTool(c, 'old__echo', {'text': 'ok'}), 'echo:ok');
      expect(await initializes(), 2);
      expect((await mcp.state())['calls'], [
        {
          'name': 'echo',
          'args': {'text': 'ok'},
        },
      ]);
      expect(c.tools.keys.toList(), names);
      expect(changed, isEmpty);
    });

    test(
      'tools added while away are announced; down after the retries; a new connection works',
      () async {
        final logs = <(String, String)>[];
        final changed = <String>[];
        final c = await connectMcpHttp({
          'old': McpHttpServerConfig(url: sseUrl, transport: 'sse', reconnection: fast),
        }, ConnectMcpOptions(onToolsChanged: changed.add, onLog: (l, m) => logs.add((l, m))));
        addTearDown(c.close);
        await mcp.send({
          'cmd': 'set',
          'key': 'sseFaults',
          'value': {'refuse': true},
        });
        await mcp.send({'cmd': 'dropSse'});
        await mcp.send({'cmd': 'addTool', 'name': 'fresh'});
        await mcp.send({
          'cmd': 'set',
          'key': 'sseFaults',
          'value': {'refuse': false},
        });
        await until(() => changed.isNotEmpty);
        expect(changed, ['old']);
        expect(c.tools.keys, isNot(contains('old__fresh')));
        await c.refreshServer('old');
        expect(await callTool(c, 'old__fresh'), 'fresh:ok');

        await mcp.send({
          'cmd': 'set',
          'key': 'sseFaults',
          'value': {'refuse': true},
        });
        await mcp.send({'cmd': 'dropSse'});
        await until(() => logs.any((l) => l.$2.contains('gave up reconnecting')));
        expect(logs.firstWhere((l) => l.$2.contains('gave up reconnecting')).$1, 'error');
        await expectLater(
          callTool(c, 'old__echo', {'text': 'x'}),
          throwsA(isA<McpSseUnavailableError>().having((e) => e.reason, 'reason', 'down')),
        );
        await mcp.send({
          'cmd': 'set',
          'key': 'sseFaults',
          'value': {'refuse': false},
        });
        final again = await connectMcpHttp({
          'old': McpHttpServerConfig(url: sseUrl, transport: 'sse'),
        });
        addTearDown(again.close);
        expect(await callTool(again, 'old__echo', {'text': 'y'}), 'echo:y');
      },
    );

    test('a call made while reconnecting waits; one past the wait fails; close stops it', () async {
      final logs = <String>[];
      final c = await connectMcpHttp({
        'old': McpHttpServerConfig(
          url: sseUrl,
          transport: 'sse',
          reconnection: const McpReconnectionOptions(initialReconnectionDelay: 300, maxRetries: 3),
        ),
      }, ConnectMcpOptions(onLog: (_, m) => logs.add(m)));
      await mcp.send({'cmd': 'dropSse'});
      await until(() => logs.any((m) => m.contains('HTTP+SSE stream dropped')));
      expect(await callTool(c, 'old__echo', {'text': 'w'}), 'echo:w');
      expect(await initializes(), 2);
      await mcp.send({'cmd': 'dropSse'});
      await until(() => logs.where((m) => m.contains('HTTP+SSE stream dropped')).length == 2);
      await c.close();
      final before = await initializes();
      await Future<void>.delayed(const Duration(milliseconds: 500));
      expect(await initializes(), before);

      final shortLogs = <String>[];
      final short = await connectMcpHttp({
        'old': McpHttpServerConfig(
          url: sseUrl,
          transport: 'sse',
          connectTimeoutMs: 100,
          reconnection: const McpReconnectionOptions(initialReconnectionDelay: 2000, maxRetries: 1),
        ),
      }, ConnectMcpOptions(onLog: (_, m) => shortLogs.add(m)));
      addTearDown(short.close);
      await mcp.send({'cmd': 'dropSse'});
      await until(() => shortLogs.any((m) => m.contains('HTTP+SSE stream dropped')));
      await expectLater(
        callTool(short, 'old__echo', {'text': 'x'}),
        throwsA(
          isA<McpSseUnavailableError>()
              .having((e) => e.reason, 'reason', 'reconnecting')
              .having((e) => e.message, 'message', contains('did not come back within 100 ms')),
        ),
      );
    });
  });
}
