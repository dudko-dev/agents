// CONFORMANCE: agent-protocol's client traces (packages/agent-protocol/conformance/client-traces),
// replayed frame by frame into the Dart remote controller; after the send and after EVERY frame
// its snapshot must be the web UI's - `createRemoteAgentController`'s snapshot as the trace
// recorded it (minus the raw event log), field by field. The traces are made with a clock that is
// the frame's index (`TRACE_EPOCH + index * 1000`) and the message id the gateway's
// `turn.started` names; the controller here gets the same. Known gaps of the web client (the
// README's "Known gaps") are in the traces, and so in this controller.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const traceEpoch = 1700000000000;
final tracesDir = Directory('../agent-protocol/conformance/client-traces');

Future<void> settle() async {
  for (var i = 0; i < 10; i++) {
    await Future<void>.delayed(Duration.zero);
  }
}

/// The trace replayed: the snapshot after the send, then after each frame.
/// What a trace records of the controller's snapshot (agent-protocol's `stateOf`): everything but
/// the raw event log and the person's settings for the next turn (`thinking`, `thinkingLevels`:
/// the controller's options, not state folded from the frames; `chatLanguage`: set by the person,
/// of no stream).
Json stateOf(AgentSnapshot snapshot) =>
    without(snapshot.toJson(), const ['thinking', 'thinkingLevels', 'chatLanguage']);

/// The `thinking` of the message that starts a trace's scenario (its `create` step), if any.
String? thinkingOf(Json trace) {
  final file = Directory('../agent-protocol/conformance/scenarios')
      .listSync()
      .whereType<File>()
      .where((f) => f.path.endsWith('.json'))
      .map((f) => (jsonDecode(f.readAsStringSync()) as Map).cast<String, Object?>())
      .where((s) => s['name'] == trace['scenario']);
  if (file.isEmpty) return null;
  for (final step in (file.first['steps'] as List).cast<Map<String, Object?>>()) {
    if (step['do'] == 'create') return (step['message'] as Map?)?['thinking'] as String?;
  }
  return null;
}

Future<({Json initial, List<Json> states, List<Json> posts, List<AgentSnapshot> snapshots})> replay(
  Json trace, {
  String? thinking,
}) async {
  final steps = (trace['steps'] as List).cast<Map<String, Object?>>();
  final frames = [for (final s in steps) (s['frame'] as Map).cast<String, Object?>()];
  var firstId = 'm-1';
  for (final f in frames) {
    final event = (jsonDecode(f['data'] as String) as Map)['event'] as Map;
    if (event['type'] == 'turn.started') {
      firstId = ((event['messageIds'] as List?)?.first as String?) ?? 'm-1';
      break;
    }
  }
  final body = StreamController<List<int>>();
  final posts = <Json>[];
  final snapshots = <AgentSnapshot>[];
  final client = MockClient.streaming((request, sent) async {
    final url = request.url.toString();
    if (request.method == 'POST') {
      final text = await sent.bytesToString();
      posts.add((jsonDecode(text.isEmpty ? '{}' : text) as Map).cast<String, Object?>());
    }
    if (request.method == 'POST' && url.endsWith('/sessions')) {
      return http.StreamedResponse(
        Stream.value(utf8.encode(jsonEncode({'sessionId': 'SESSION', 'messageId': firstId}))),
        201,
        headers: {'content-type': 'application/json', 'agent-protocol-version': '1'},
      );
    }
    if (request.method == 'GET' && url.endsWith('/events')) {
      return http.StreamedResponse(
        body.stream,
        200,
        headers: {'content-type': 'text/event-stream', 'agent-protocol-version': '1'},
      );
    }
    return http.StreamedResponse(Stream.value(utf8.encode('{}')), 202);
  });
  var tick = 0;
  final controller = RemoteAgentController(
    baseUrl: 'http://gateway.invalid',
    client: client,
    reconnectMinMs: 60000,
    reconnectMaxMs: 60000,
    now: () => traceEpoch + tick * 1000,
    newMessageId: () => firstId,
    // The person's pick for the turn ('none' is the chat's 'off').
    thinking: thinking == 'none' ? 'off' : thinking,
  );
  final run = controller.run(trace['input'] as String);
  await settle();
  snapshots.add(controller.value);
  final initial = stateOf(controller.value);
  final states = <Json>[];
  for (final f in frames) {
    tick += 1;
    body.add(utf8.encode('id: ${f['id']}\ndata: ${f['data']}\n\n'));
    await settle();
    snapshots.add(controller.value);
    states.add(stateOf(controller.value));
  }
  await body.close();
  controller.dispose();
  await run;
  return (initial: initial, states: states, posts: posts, snapshots: snapshots);
}

void main() {
  final files = tracesDir.existsSync()
      ? (tracesDir.listSync().whereType<File>().where((f) => f.path.endsWith('.json')).toList()
          ..sort((a, b) => a.path.compareTo(b.path)))
      : <File>[];

  test('the client traces are there', () {
    expect(
      files.length,
      greaterThanOrEqualTo(7),
      reason: 'expected the traces in ${tracesDir.path}',
    );
  });

  for (final file in files) {
    final trace = (jsonDecode(file.readAsStringSync()) as Map).cast<String, Object?>();
    test('trace ${trace['scenario']}: the state after the send and after every frame', () async {
      expect(trace['protocolVersion'], '1');
      // Sent as the scenario's message was: its `thinking` is the person's level in the chat.
      final thinking = thinkingOf(trace);
      final got = await replay(trace, thinking: thinking);
      expect(got.posts.first, {
        'message': trace['input'],
        'id': got.posts.first['id'],
        'thinking': ?thinking,
      }, reason: 'what the first message carries');
      // The snapshot HAS the person's settings (the traces leave them out, see `stateOf`): the
      // level sent with the message, and every level offered - the same after every frame.
      for (final s in got.snapshots) {
        expect(s.thinking, thinking == null ? 'auto' : (thinking == 'none' ? 'off' : thinking));
        expect(s.thinkingLevels, thinkingChoices);
        expect(s.toJson().keys, containsAll(['thinking', 'thinkingLevels']));
      }
      final diff0 = jsonDiff(got.initial, trace['initial']);
      expect(diff0, isNull, reason: 'initial: $diff0');
      final steps = (trace['steps'] as List).cast<Map<String, Object?>>();
      for (var i = 0; i < steps.length; i++) {
        final frame = steps[i]['frame'] as Map;
        final diff = jsonDiff(got.states[i], steps[i]['state']);
        expect(diff, isNull, reason: 'after frame ${frame['id']} (#$i): $diff');
      }
    });
  }

  test('mutation check: a reducer that drops a field fails the comparison', () async {
    final file = files.firstWhere((f) => f.path.endsWith('tool-call.json'));
    final trace = (jsonDecode(file.readAsStringSync()) as Map).cast<String, Object?>();
    final got = await replay(trace);
    final broken = Json.of(got.states.last)..remove('finalText');
    expect(jsonDiff(broken, (trace['steps'] as List).last['state']), isNotNull);
  });

  test('the thinking trace is sent with its level (and a trace without one sends none)', () async {
    final file = files.firstWhere((f) => f.path.endsWith('thinking.json'));
    final trace = (jsonDecode(file.readAsStringSync()) as Map).cast<String, Object?>();
    expect(thinkingOf(trace), 'high');
    final got = await replay(trace, thinking: thinkingOf(trace));
    expect(got.posts.first['thinking'], 'high');
    final plain =
        (jsonDecode(files.firstWhere((f) => f.path.endsWith('tool-call.json')).readAsStringSync())
                as Map)
            .cast<String, Object?>();
    expect(thinkingOf(plain), isNull);
    expect((await replay(plain)).posts.first.containsKey('thinking'), isFalse);
  });
}
