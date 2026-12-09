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
}
