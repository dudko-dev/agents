// The remote controller's own guards, on a scripted fetch: the protocol version on the wire
// (another major refused, nothing sent again), steering (`steer: true`, then an ordinary message
// on `steer_not_allowed`), a question's answer as the tool's output.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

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
