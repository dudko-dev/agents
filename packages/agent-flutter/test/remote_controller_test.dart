// The remote controller's own guards, on a scripted fetch: the protocol version on the wire
// (another major refused, nothing sent again), steering (`steer: true`, then an ordinary message
// on `steer_not_allowed`), a question's answer as the tool's output.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/voice_session.dart' show VoiceListenFor;
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'helpers/voice_chat.dart' show Chained, until;

Future<void> settle() async {
  for (var i = 0; i < 20; i++) {
    await Future<void>.delayed(Duration.zero);
  }
}

class Gateway {
  Gateway({this.version = '1', this.steerAllowed = true});
  final String version;
  final bool steerAllowed;
  final posts = <({String path, Map<String, Object?> body})>[];
  final stream = StreamController<List<int>>();
  var streams = 0;

  void frame(String id, Map<String, Object?> event) =>
      stream.add(utf8.encode('id: $id\ndata: ${jsonEncode({'event': event})}\n\n'));

  late final client = MockClient.streaming((req, body) async {
    final path = req.url.path;
    final headers = {'agent-protocol-version': version, 'content-type': 'application/json'};
    if (req.method == 'GET') {
      streams++;
      return http.StreamedResponse(stream.stream, 200, headers: headers);
    }
    final text = await body.bytesToString();
    final json = (jsonDecode(text.isEmpty ? '{}' : text) as Map).cast<String, Object?>();
    posts.add((path: path, body: json));
    http.StreamedResponse answer(int status, Object body) => http.StreamedResponse(
      Stream.value(utf8.encode(jsonEncode(body))),
      status,
      headers: headers,
    );
    if (path == '/sessions') return answer(201, {'sessionId': 'S'});
    if (path.endsWith('/messages') && json['steer'] == true && !steerAllowed) {
      return answer(400, {
        'error': {'code': 'steer_not_allowed', 'message': 'no'},
      });
    }
    return answer(202, {});
  });
}

void main() {
  _lostSessions();

  test('guard: a server of another protocol major is refused, nothing sent again', () async {
    final gw = Gateway(version: '2');
    final c = RemoteAgentController(baseUrl: 'http://gw.invalid', client: gw.client);
    await c.run('Hello');
    await settle();
    expect(c.value.error, contains('protocol version'));
    expect(gw.streams, 0, reason: 'its stream is never opened');
    final before = gw.posts.length;
    await c.run('Again');
    await settle();
    expect(gw.posts.length, before, reason: 'nothing more is sent');
    c.dispose();
  });

  test('a minor version and a server that names none are spoken', () async {
    expect(remoteProtocolProblem(null), isNull);
    expect(remoteProtocolProblem(''), isNull);
    expect(remoteProtocolProblem('1'), isNull);
    expect(remoteProtocolProblem('1.4'), isNull);
    expect(remoteProtocolProblem('2'), isNotNull);
    expect(remoteProtocolProblem('one'), isNotNull);
  });

  test('the page context goes as the message\'s `context`; none when off or turned off', () async {
    final gw = Gateway();
    var screen = 'Orders';
    final c = RemoteAgentController(
      baseUrl: 'http://gw.invalid',
      client: gw.client,
      newMessageId: () => 'm${gw.posts.length}',
      pageContextOptions: PageContextOptions(extra: () => {'screen': screen}),
    );
    unawaited(c.run('Go'));
    await settle();
    expect(gw.posts.single.path, '/sessions');
    expect(gw.posts.single.body['context'], {'screen': 'Orders'});
    gw.frame('1:0:0', {
      'type': 'turn.started',
      'turn': 1,
      'messageIds': ['m0'],
      'input': 'Go',
    });
    await settle();
    screen = 'Invoices';
    expect(c.send('this one'), isTrue);
    await settle();
    expect(gw.posts.last.body['context'], {'screen': 'Invoices'});
    expect(c.send('not this', context: const {}), isTrue);
    await settle();
    expect(gw.posts.last.body.containsKey('context'), isFalse, reason: 'turned off: none');
    c.dispose();
    await gw.stream.close();

    final off = Gateway();
    final plain = RemoteAgentController(baseUrl: 'http://gw.invalid', client: off.client);
    unawaited(plain.run('Go'));
    await settle();
    expect(
      off.posts.single.body.containsKey('context'),
      isFalse,
      reason: 'nothing on: the wire as it was',
    );
    plain.dispose();
    await off.stream.close();
  });

  test('send steers the running turn; a gateway that does not steer gets a message', () async {
    for (final allowed in [true, false]) {
      final gw = Gateway(steerAllowed: allowed);
      final c = RemoteAgentController(
        baseUrl: 'http://gw.invalid',
        client: gw.client,
        newMessageId: () => 'm${gw.posts.length}',
      );
      unawaited(c.run('Go'));
      await settle();
      gw.frame('1:0:0', {
        'type': 'turn.started',
        'turn': 1,
        'messageIds': ['m0'],
        'input': 'Go',
      });
      await settle();
      expect(c.send('also this'), isTrue);
      await settle();
      final messages = gw.posts.where((p) => p.path.endsWith('/messages')).toList();
      expect(messages.first.body['steer'], isTrue);
      if (!allowed) {
        expect(messages, hasLength(2));
        expect(messages.last.body.containsKey('steer'), isFalse);
      }
      expect(c.value.queued.single.text, 'also this');
      c.dispose();
      await gw.stream.close();
    }
  });

  test(
    'guard: a frame at or before the last cursor is skipped (a replay without the cursor)',
    () async {
      final gw = Gateway();
      final c = RemoteAgentController(
        baseUrl: 'http://gw.invalid',
        client: gw.client,
        newMessageId: () => 'm0',
      );
      unawaited(c.run('Go'));
      await settle();
      final started = {
        'type': 'turn.started',
        'turn': 1,
        'messageIds': ['m0'],
        'input': 'Go',
      };
      gw.frame('1:0:0', started);
      gw.frame('1:1:1', {'type': 'final.text-delta', 'delta': 'Hi'});
      gw.frame('1:0:0', started);
      gw.frame('1:1:1', {'type': 'final.text-delta', 'delta': 'Hi'});
      await settle();
      expect(c.value.messages.where((m) => m.isUser), hasLength(1));
      expect(c.value.finalText, 'Hi');
      c.dispose();
      await gw.stream.close();
    },
  );

  test("a question's answer is posted as the tool's output, once", () async {
    final gw = Gateway();
    final c = RemoteAgentController(
      baseUrl: 'http://gw.invalid',
      client: gw.client,
      newMessageId: () => 'm0',
    );
    unawaited(c.run('Pick'));
    await settle();
    gw.frame('1:0:0', {
      'type': 'turn.started',
      'turn': 1,
      'messageIds': ['m0'],
      'input': 'Pick',
    });
    gw.frame('1:1:1', {
      'type': 'user.question-asked',
      'id': 'q1',
      'question': 'Which?',
      'options': [
        {'label': 'A'},
        {'label': 'B'},
      ],
      'multiple': false,
      'allowOther': false,
    });
    await settle();
    expect(c.value.pendingQuestions.single.question, 'Which?');
    expect(c.answerQuestion('q1', const QuestionChoice(['B'])), isTrue);
    expect(c.value.pendingQuestions, isEmpty, reason: 'not offered twice meanwhile');
    expect(c.answerQuestion('q1', const QuestionChoice(['A'])), isFalse);
    await settle();
    final answer = gw.posts.singleWhere((p) => p.path.contains('/answers/'));
    expect(answer.path, '/sessions/S/answers/q1');
    expect(answer.body, {
      'output': {
        'choice': ['B'],
      },
    });
    c.dispose();
    await gw.stream.close();
  });

  // A whole turn on the stream: the run it started ends.
  void turn(Gateway gw, int n, String id, String input) {
    gw.frame('$n:0:0', {
      'type': 'turn.started',
      'turn': n,
      'messageIds': [id],
      'input': input,
    });
    gw.frame('$n:1:1', {'type': 'turn.ended', 'turn': n, 'status': 'completed', 'text': 'ok'});
  }

  test(
    "thinking: each message carries the person's level (off = none, auto = nothing); a level not offered is refused",
    () async {
      final gw = Gateway();
      final c = RemoteAgentController(
        baseUrl: 'http://gw.invalid',
        client: gw.client,
        newMessageId: () => 'm${gw.posts.length}',
        thinking: 'high',
        thinkingLevels: const ['auto', 'off', 'high'],
      );
      expect(c.value.thinking, 'high');
      expect(c.value.thinkingLevels, ['auto', 'off', 'high']);
      // POST /sessions: the first message.
      var run = c.run('hello');
      await settle();
      expect(gw.posts.last.path, '/sessions');
      expect(gw.posts.last.body, {'message': 'hello', 'id': 'm0', 'thinking': 'high'});
      turn(gw, 1, 'm0', 'hello');
      await run;
      // POST /messages: 'off' is the protocol's 'none'.
      expect(c.setThinking('off'), isTrue);
      expect(c.value.thinking, 'off');
      run = c.run('again');
      await settle();
      expect(gw.posts.last.path, '/sessions/S/messages');
      expect(gw.posts.last.body, {'text': 'again', 'id': 'm1', 'thinking': 'none'});
      // A steer carries the level too (a message that becomes the next turn takes it).
      gw.frame('2:0:0', {
        'type': 'turn.started',
        'turn': 2,
        'messageIds': ['m1'],
        'input': 'again',
      });
      await settle();
      expect(c.setThinking('high'), isTrue);
      expect(c.send('and this'), isTrue);
      await settle();
      expect(gw.posts.last.body, {
        'text': 'and this',
        'id': 'm2',
        'thinking': 'high',
        'steer': true,
      });
      gw.frame('2:1:1', {'type': 'message.delivered', 'messageId': 'm2', 'text': 'and this'});
      gw.frame('2:2:2', {'type': 'turn.ended', 'turn': 2, 'status': 'completed', 'text': 'ok'});
      await run;
      // 'auto' sends nothing: the server's config decides.
      expect(c.setThinking('auto'), isTrue);
      run = c.run('once more');
      await settle();
      expect(gw.posts.last.body, {'text': 'once more', 'id': 'm3'});
      expect(c.send('nor here'), isTrue);
      await settle();
      expect(gw.posts.last.body.containsKey('thinking'), isFalse);
      // Not offered, not a level, the protocol's own word: refused, the snapshot the same object.
      final before = c.value;
      expect(c.setThinking('low'), isFalse);
      expect(c.setThinking('none'), isFalse);
      expect(c.setThinking('very hard'), isFalse);
      expect(identical(c.value, before), isTrue);
      expect(c.value.thinking, 'auto');
      c.dispose();
      expect(c.setThinking('high'), isFalse);
      await gw.stream.close();
    },
  );

  test('thinking: every level goes out under its own name; a gateway that only queues gets it '
      'on the ordinary message too', () async {
    for (final level in ['low', 'medium', 'high', 'xhigh', 'max']) {
      final gw = Gateway(steerAllowed: false);
      final c = RemoteAgentController(
        baseUrl: 'http://gw.invalid',
        client: gw.client,
        newMessageId: () => 'm${gw.posts.length}',
        thinking: level,
      );
      expect(c.value.thinkingLevels, thinkingChoices);
      unawaited(c.run('go'));
      await settle();
      expect(gw.posts.single.body['thinking'], level);
      gw.frame('1:0:0', {
        'type': 'turn.started',
        'turn': 1,
        'messageIds': ['m0'],
        'input': 'go',
      });
      await settle();
      expect(c.send('more'), isTrue);
      await settle();
      final messages = gw.posts.where((p) => p.path.endsWith('/messages')).toList();
      expect(messages, hasLength(2));
      expect(messages.first.body, containsPair('steer', true));
      expect(messages.last.body, {'text': 'more', 'id': 'm1', 'thinking': level});
      c.dispose();
      await gw.stream.close();
    }
  });

  test('setThinkingLevels - a live chat offers other levels: the same session, a level no longer '
      'offered becomes auto, nothing posted until the next message', () async {
    final gw = Gateway();
    final c = RemoteAgentController(
      baseUrl: 'http://gw.invalid',
      client: gw.client,
      newMessageId: () => 'm${gw.posts.length}',
      thinking: 'high',
      thinkingLevels: const ['auto', 'low', 'high'],
    );
    var run = c.run('hello');
    await settle();
    turn(gw, 1, 'm0', 'hello');
    await run;
    final posts = gw.posts.length;
    var told = 0;
    c.addListener(() => told += 1);
    c.setThinkingLevels(['auto', 'off', 'high']);
    expect(c.value.thinking, 'high', reason: 'still offered: kept');
    expect(c.value.thinkingLevels, ['auto', 'off', 'high']);
    expect(told, 1);
    // The same levels again (another order, an unknown entry): nothing changes.
    final same = c.value;
    c.setThinkingLevels(['high', 'off', 'auto', 'bogus']);
    expect(identical(c.value, same), isTrue);
    expect(told, 1);
    c.setThinkingLevels(['auto', 'low']);
    expect(c.value.thinking, 'auto');
    expect(c.value.thinkingLevels, ['auto', 'low']);
    expect(gw.posts.length, posts, reason: 'nothing sent');
    expect(c.value.sessionId, 'S');
    expect(c.setThinking('high'), isFalse, reason: 'refused now');
    expect(c.setThinking('low'), isTrue);
    run = c.run('again');
    await settle();
    expect(gw.posts.last.path, '/sessions/S/messages', reason: 'the same session');
    expect(gw.posts.last.body['thinking'], 'low');
    // Without 'auto' among them: the first level offered.
    c.setThinkingLevels(['medium', 'high']);
    expect(c.value.thinking, 'medium');
    c.dispose();
    final frozen = c.value;
    c.setThinkingLevels(['off']);
    expect(identical(c.value, frozen), isTrue, reason: 'nothing after dispose');
    await gw.stream.close();
  });

  test('thinking: the level is told at once while a session is read back', () async {
    final gw = Gateway();
    final c = RemoteAgentController(
      baseUrl: 'http://gw.invalid',
      client: gw.client,
      sessionId: 'S',
    );
    expect(c.value.restoring, isTrue);
    var told = 0;
    c.addListener(() => told += 1);
    expect(c.setThinking('max'), isTrue);
    expect(told, 1);
    expect(c.value.thinking, 'max');
    expect(c.value.restoring, isTrue);
    c.dispose();
    await gw.stream.close();
  });

  test("guard: the person's message keeps its identity from the send to the answer, in EVERY "
      'snapshot (a new chat, the next turn, after a reset)', () async {
    // A session per POST /sessions, a stream per session (a new chat opens another).
    final streams = <String, StreamController<List<int>>>{};
    final posts = <String>[];
    var sessions = 0;
    const headers = {'agent-protocol-version': '1', 'content-type': 'application/json'};
    final client = MockClient.streaming((req, body) async {
      final parts = req.url.pathSegments;
      if (req.method == 'GET') {
        final s = streams.putIfAbsent(parts[1], StreamController<List<int>>.new);
        return http.StreamedResponse(s.stream, 200, headers: headers);
      }
      await body.drain<void>();
      posts.add(req.url.path);
      final made = req.url.path == '/sessions';
      return http.StreamedResponse(
        Stream.value(utf8.encode(jsonEncode(made ? {'sessionId': 'S${++sessions}'} : {}))),
        made ? 201 : 202,
        headers: headers,
      );
    });
    var n = 0;
    final c = RemoteAgentController(
      baseUrl: 'http://gw.invalid',
      client: client,
      newMessageId: () => 'm${n++}',
    );
    // Every snapshot a view is told of: the person's message must be in each from the moment it
    // shows, with the same id (a view keys its node by it: another id is the node drawn again).
    final seen = <List<String>>[];
    var watching = '';
    List<String> idsOf(String text) => [
      for (final m in c.value.messages)
        if (m.isUser && m.content == text) m.id,
    ];
    c.addListener(() {
      if (watching.isEmpty) return;
      final ids = idsOf(watching);
      // From the moment it is shown (the turn's "running" comes a moment before it).
      if (ids.isNotEmpty || seen.isNotEmpty) seen.add(ids);
    });
    Future<void> turn(int number, String text) async {
      watching = text;
      seen.clear();
      final id = 'm$n';
      final done = c.run(text);
      final first = idsOf(text);
      expect(first, hasLength(1), reason: '$text: shown at the send');
      await settle();
      // The turn starts some time after the send, then is told piece by piece.
      final stream = streams[c.sessionId]!;
      void frame(int seq, Map<String, Object?> event) =>
          stream.add(utf8.encode('id: $number:0:$seq\ndata: ${jsonEncode({'event': event})}\n\n'));
      frame(0, {
        'type': 'turn.started',
        'turn': number,
        'messageIds': [id],
        'input': text,
      });
      await settle();
      frame(1, {'type': 'final.text-delta', 'delta': 'You said: '});
      await settle();
      frame(2, {'type': 'final.text-delta', 'delta': text});
      await settle();
      frame(3, {'type': 'final', 'text': 'You said: $text'});
      await settle();
      frame(4, {
        'type': 'turn.ended',
        'turn': number,
        'status': 'completed',
        'text': 'You said: $text',
      });
      await done;
      await settle();
      expect(seen.length, greaterThan(3), reason: '$text: the turn was told piece by piece');
      for (final ids in seen) {
        expect(ids, first, reason: '$text: the message was replaced or gone');
      }
      // The answer is the message drawn at the send too.
      final messages = c.value.messages;
      final at = messages.indexWhere((m) => m.id == first.single);
      expect(messages[at + 1].content, 'You said: $text');
      watching = '';
    }

    // A new chat's first message (the session starts with it), then the next turn.
    await turn(1, 'привет');
    await turn(2, 'again');
    // "New chat", and its first message.
    c.reset();
    await turn(1, 'a fresh start');
    expect(posts.where((p) => p == '/sessions'), hasLength(2));
    c.dispose();
    for (final s in streams.values) {
      await s.close();
    }
  });
}

/// Wait (real time) for [done].
Future<void> _until(bool Function() done, [Duration timeout = const Duration(seconds: 10)]) async {
  final sw = Stopwatch()..start();
  while (!done()) {
    if (sw.elapsed > timeout) fail('not reached');
    await Future<void>.delayed(const Duration(milliseconds: 1));
  }
}

/// A gateway that can forget its sessions ([gone]: 404 on the stream and on their messages) and
/// refuse their stream ([token], [refuse]).
class _Forgetful {
  var gone = false;
  var made = 0;
  var gets = 0;

  /// While set, the stream is refused (401) to a request without this bearer.
  String? token;

  /// While set, the stream is refused (403) whatever the request carries.
  var refuse = false;
  final posts = <({String path, Map<String, Object?> body})>[];
  final streams = <StreamController<List<int>>>[];

  /// While set, a message into a session is answered only when this completes (with its status).
  Completer<int>? held;

  /// While set, a new session is answered only when this completes.
  Completer<void>? starting;

  void frame(String id, Map<String, Object?> event) =>
      streams.last.add(utf8.encode('id: $id\ndata: ${jsonEncode({'event': event})}\n\n'));

  late final client = MockClient.streaming((req, body) async {
    final path = req.url.path;
    final headers = {'agent-protocol-version': '1', 'content-type': 'application/json'};
    http.StreamedResponse answer(int status, Object body) => http.StreamedResponse(
      Stream.value(utf8.encode(jsonEncode(body))),
      status,
      headers: headers,
    );
    if (req.method == 'GET') {
      gets++;
      if (gone) return answer(404, {});
      if (token != null && req.headers['authorization'] != 'Bearer $token') {
        return answer(401, {
          'error': {'message': 'a valid bearer token is required'},
        });
      }
      if (refuse) return answer(403, {});
      streams.add(StreamController<List<int>>());
      return http.StreamedResponse(streams.last.stream, 200, headers: headers);
    }
    final text = await body.bytesToString();
    final json = (jsonDecode(text.isEmpty ? '{}' : text) as Map).cast<String, Object?>();
    posts.add((path: path, body: json));
    if (path == '/sessions') {
      await starting?.future;
      gone = false;
      return answer(201, {'sessionId': 'S${++made}'});
    }
    final wait = held;
    if (wait != null) return answer(await wait.future, {});
    return answer(gone ? 404 : 202, {});
  });

  /// The connection is lost and the stream asked for again: now it answers as [gone] says.
  Future<void> reopen(RemoteAgentController c) async {
    c.dropStream();
    c.reload();
    await settle();
  }

  RemoteAgentController controller({
    String? sessionId,
    Map<String, String> Function()? headers,
    List<String?>? sessions,
    void Function(Map<String, Object?> event, RemoteEventInfo info)? onEvent,
  }) => RemoteAgentController(
    baseUrl: 'http://gw.invalid',
    sessionId: sessionId,
    headers: headers,
    client: client,
    onSessionId: sessions?.add,
    onEvent: onEvent,
    reconnectMinMs: 1,
    reconnectMaxMs: 5,
    newMessageId: () => 'm${posts.length}',
  );
}

void _lostSessions() {
  test(
    'a session the server forgot ends what was under way; the next message starts one',
    () async {
      final gw = _Forgetful();
      final c = gw.controller();
      ChatRunResult? result;
      var answered = false;
      unawaited(
        c.run('Go').then((r) {
          result = r;
          answered = true;
        }),
      );
      await settle();
      gw.frame('1:0:0', {
        'type': 'turn.started',
        'turn': 1,
        'messageIds': ['m0'],
        'input': 'Go',
      });
      await settle();
      // Said into the turn, and no turn took it.
      expect(c.send('also this'), isTrue);
      await settle();
      expect(c.value.isRunning, isTrue);

      gw.gone = true;
      await gw.reopen(c);
      expect(answered, isTrue);
      expect(result, isNull);
      expect(c.value.isRunning, isFalse);
      expect(c.value.status, 'ready');
      expect(c.value.sessionId, isEmpty);
      expect(c.value.undelivered, ['also this']);
      expect(c.value.error, contains('no longer knows this conversation'));
      expect(c.value.messages.last.pending, isFalse, reason: 'the answer is closed');

      unawaited(c.run('Next'));
      await settle();
      expect(gw.posts.last.path, '/sessions');
      expect(gw.posts.last.body['message'], 'Next');
      expect(c.value.sessionId, 'S2');
      c.dispose();
    },
  );

  test('a message still on its way when the session is found gone is offered back once', () async {
    final gw = _Forgetful();
    final c = gw.controller();
    unawaited(c.run('Go'));
    await settle();
    gw.frame('1:0:0', {
      'type': 'turn.started',
      'turn': 1,
      'messageIds': ['m0'],
      'input': 'Go',
    });
    gw.frame('1:1:0', {'type': 'turn.ended', 'turn': 1, 'status': 'completed', 'text': 'ok'});
    await settle();

    // A run's own message, then one said into it: both unanswered when the stream says 404.
    gw.held = Completer<int>();
    var answered = false;
    unawaited(c.run('two').then((_) => answered = true));
    await settle();
    expect(c.send('three'), isTrue);
    await settle();
    gw.gone = true;
    await gw.reopen(c);
    expect(c.value.undelivered, ['two', 'three']);
    final error = c.value.error;

    gw.held!.complete(404);
    await settle();
    expect(answered, isTrue);
    expect(c.value.undelivered, ['two', 'three'], reason: 'the failed posts add nothing');
    expect(c.value.error, error);
    expect(c.value.isRunning, isFalse);
    expect([for (final m in c.value.messages) m.content], ['Go', 'ok']);
    c.dispose();
  });

  test('New chat or another chat while the first message is on its way: its session is not taken '
      'up', () async {
    for (final leave in ['reset', 'loadChat']) {
      final gw = _Forgetful()..starting = Completer<void>();
      final sessions = <String?>[];
      final c = gw.controller(sessions: sessions);
      final run = c.run('one');
      await settle();
      leave == 'reset' ? c.reset() : c.loadChat('other');
      gw.starting!.complete();
      expect(await run, isNull);
      await settle();
      expect(c.value.sessionId, leave == 'reset' ? '' : 'other', reason: leave);
      expect(sessions, leave == 'reset' ? isEmpty : ['other'], reason: leave);
      expect(gw.streams, hasLength(leave == 'reset' ? 0 : 1), reason: 'the new one not followed');
      expect(c.value.messages, isEmpty);
      expect(c.value.undelivered, isEmpty);
      c.dispose();
    }
  });

  test('a reset before the message left sends nothing', () async {
    final gw = _Forgetful();
    final c = gw.controller();
    final run = c.run('never');
    c.reset();
    expect(await run, isNull);
    await settle();
    expect(gw.posts, isEmpty);
    c.dispose();
  });

  test('a message that fails after New chat adds nothing to the new chat', () async {
    final gw = _Forgetful();
    final c = gw.controller();
    unawaited(c.run('Go'));
    await settle();
    gw.frame('1:0:0', {
      'type': 'turn.started',
      'turn': 1,
      'messageIds': ['m0'],
      'input': 'Go',
    });
    gw.frame('1:1:0', {'type': 'turn.ended', 'turn': 1, 'status': 'completed', 'text': 'ok'});
    await settle();
    gw.held = Completer<int>();
    unawaited(c.run('two'));
    await settle();
    c.reset();
    gw.held!.complete(500);
    await settle();
    expect(c.value.messages, isEmpty);
    expect(c.value.undelivered, isEmpty);
    expect(c.value.error, isNull);
    c.dispose();
  });

  test('a session forgotten under a parked approval closes the question', () async {
    final gw = _Forgetful();
    final c = gw.controller();
    unawaited(c.run('Go'));
    await settle();
    gw.frame('1:0:0', {
      'type': 'turn.started',
      'turn': 1,
      'messageIds': ['m0'],
      'input': 'Go',
    });
    gw.frame('1:1:0', {
      'type': 'tool.approval-requested',
      'id': 'a1',
      'name': 'write_note',
      'input': <String, Object?>{},
      'readOnly': false,
    });
    await settle();
    expect(c.value.pendingApprovals, hasLength(1));
    gw.gone = true;
    await gw.reopen(c);
    expect(c.value.pendingApprovals, isEmpty);
    expect(c.value.isRunning, isFalse);
    c.dispose();
  });

  test('a session forgotten before the turn began gives the message back', () async {
    final gw = _Forgetful();
    final c = gw.controller(sessionId: 'S');
    await settle();
    var answered = false;
    unawaited(c.run('are you there').then((_) => answered = true));
    await settle();
    expect(gw.posts.single.path, '/sessions/S/messages');
    gw.gone = true;
    await gw.reopen(c);
    expect(answered, isTrue);
    expect(c.value.undelivered, ['are you there']);
    expect(c.value.messages, isEmpty);
    expect(c.value.status, 'ready');
    c.dispose();
  });

  test('a refused stream is said once and asked again only with other headers', () async {
    final gw = _Forgetful()..token = 'right';
    var token = 'stale';
    var asked = 0;
    var errors = 0;
    final c = gw.controller(
      sessionId: 'S',
      headers: () {
        asked++;
        return {'authorization': 'Bearer $token'};
      },
      onEvent: (e, _) => errors += e['type'] == 'error' ? 1 : 0,
    );
    // Several waits go by: the headers are read, nothing is sent with the same ones.
    await _until(() => asked > 8);
    expect(gw.gets, 1);
    expect(errors, 1);
    expect(c.value.error, 'a valid bearer token is required');
    token = 'right';
    await _until(() => gw.streams.length == 1);
    expect(gw.gets, 2);
    c.dispose();
  });

  test('a refused stream is opened again by reload, another session, or a request taken', () async {
    // A cookie, say: the server takes it again while the headers stay the same.
    final gw = _Forgetful()..refuse = true;
    final c = gw.controller(sessionId: 'S');
    await _until(() => c.value.error != null);
    await Future<void>.delayed(const Duration(milliseconds: 40));
    expect(gw.gets, 1);
    c.reload();
    await _until(() => gw.gets == 2);
    gw.refuse = false;
    await Future<void>.delayed(const Duration(milliseconds: 40));
    expect(gw.gets, 2);
    // A message is taken: its turn has to be heard.
    unawaited(c.run('hi'));
    await _until(() => gw.streams.length == 1);
    expect(gw.gets, 3);
    c.dispose();

    // Another session is asked for at once.
    final two = _Forgetful()..refuse = true;
    final d = two.controller(sessionId: 'S');
    await _until(() => d.value.error != null);
    two.refuse = false;
    d.loadChat('T');
    await _until(() => two.streams.length == 1);
    expect(two.gets, 2);
    d.dispose();
  });

  test('guard: dispose while a long replay comes in leaves no timer', () async {
    final made = <(Duration, Timer)>[];
    final gw = _Forgetful();
    await runZoned(
      () async {
        final c = gw.controller(sessionId: 'S');
        await _until(() => gw.streams.length == 1);
        gw.frame('1:0:0', {'type': 'turn.started', 'input': 'x'});
        await settle();
        c.dispose();
      },
      zoneSpecification: ZoneSpecification(
        createTimer: (self, parent, zone, duration, f) {
          final timer = parent.createTimer(zone, duration, f);
          made.add((duration, timer));
          return timer;
        },
      ),
    );
    // The replay's timers: its quiet, its hold, its longest.
    const replay = [replayQuietMs, replayHoldMs, replayMaxMs];
    final ours = [
      for (final (d, t) in made)
        if (replay.contains(d.inMilliseconds)) t,
    ];
    expect(ours.length, greaterThanOrEqualTo(3));
    expect(ours.where((t) => t.isActive), isEmpty);
  });

  test('a long turn is folded in time that grows with its events, not their square', () async {
    // Every event of a part (a step, the answer) was checked against all the turn's events.
    Future<int> fold(int count) async {
      final data = jsonEncode({
        'event': {
          'type': 'step.text-delta',
          'step': {'id': 's1', 'description': 'd'},
          'delta': '',
        },
      });
      final frames = StringBuffer(
        'id: 1:0:0\ndata: ${jsonEncode({
          'event': {'type': 'turn.started', 'input': 'x'},
        })}\n\n',
      );
      for (var i = 1; i <= count; i++) {
        frames.write('id: 1:1:$i\ndata: $data\n\n');
      }
      final stream = StreamController<List<int>>()..add(utf8.encode('$frames'));
      var seen = 0;
      final sw = Stopwatch()..start();
      final c = RemoteAgentController(
        baseUrl: 'http://gw.invalid',
        sessionId: 's',
        client: MockClient.streaming(
          (_, _) async =>
              http.StreamedResponse(stream.stream, 200, headers: {'agent-protocol-version': '1'}),
        ),
        onEvent: (e, _) => seen += e['type'] == 'step.text-delta' ? 1 : 0,
      );
      await _until(() => seen == count, const Duration(minutes: 2));
      final ms = sw.elapsedMilliseconds;
      c.dispose();
      return ms;
    }

    await fold(2000);
    final few = await fold(8000);
    final many = await fold(64000);
    // Eight times the events: about 8 times the time when linear, 64 when each is checked
    // against all.
    expect(many, lessThan((few > 20 ? few : 20) * 28), reason: '$few ms -> $many ms');
  });

  test('a run is under way at once, also while the page context is read', () async {
    final gw = Gateway();
    var ids = 1;
    final c = RemoteAgentController(
      baseUrl: 'http://gw.invalid',
      client: gw.client,
      newMessageId: () => 'm${ids++}',
      pageContextOptions: PageContextOptions(extra: () => {'screen': 'Orders'}),
    );
    unawaited(c.run('Go'));
    expect(c.value.isRunning, isTrue);
    expect(c.value.messages.first.content, 'Go');
    await settle();
    expect(gw.posts.single.body['context'], {'screen': 'Orders'});
    const turn = {'turn': 1};
    gw
      ..frame('1:0:0', {
        'type': 'turn.started',
        ...turn,
        'messageIds': ['m1'],
        'input': 'Go',
      })
      ..frame('1:0:1', {'type': 'turn.ended', ...turn, 'status': 'completed', 'text': 'Done'});
    await settle();
    expect(c.value.isRunning, isFalse);

    // Stopped meanwhile: the words are back, and never go.
    final again = c.run('Again');
    c.stop();
    expect(await again, isNull);
    expect(c.value.undelivered, ['Again']);
    await settle();
    expect([for (final p in gw.posts) p.path], ['/sessions', '/sessions/S/stop']);

    // Another chat, or none, meanwhile.
    for (final leave in [c.reset, c.dispose]) {
      final left = c.run('Left');
      expect(c.value.isRunning, isTrue);
      leave();
      expect(await left, isNull);
      await settle();
      expect(gw.posts, hasLength(2));
    }
  });

  test('what is said to an agent on a server is not told as failed while it begins', () async {
    final gw = Gateway();
    final c = RemoteAgentController(
      baseUrl: 'http://gw.invalid',
      client: gw.client,
      pageContextOptions: PageContextOptions(extra: () => {'screen': 'Orders'}),
    );
    addTearDown(c.dispose);
    final h = Chained(c, listenFor: VoiceListenFor.everything);
    await h.voice.start();
    await h.say('send the report');
    await until(() => gw.posts.isNotEmpty, 'the message');
    await h.tick(1000);
    expect(gw.posts.single.body['message'], 'send the report');
    expect(c.value.isRunning, isTrue);
    expect(h.spoken, isEmpty);
    h.voice.dispose();
  });
}
