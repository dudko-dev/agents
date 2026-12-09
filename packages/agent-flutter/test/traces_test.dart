// CONFORMANCE: agent-protocol's client traces (packages/agent-protocol/conformance/client-traces),
// replayed frame by frame into the Dart remote controller; after the send and after EVERY frame
// its snapshot must be the web UI's - `createRemoteAgentController`'s snapshot as the trace
// recorded it (minus the raw event log), field by field. The traces are made with a clock that is
// the frame's index (`TRACE_EPOCH + index * 1000`) and the message id the gateway's
// `turn.started` names; the controller here gets the same. Known gaps of the web client (the
// README's "Known gaps") are in the traces, and so in this controller's default behaviour.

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
Future<({Json initial, List<Json> states})> replay(
  Json trace, {
  bool steer = false,
  bool answerQuestions = false,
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
  final client = MockClient.streaming((request, _) async {
    final url = request.url.toString();
    if (request.method == 'POST' && url.endsWith('/sessions')) {
      return http.StreamedResponse(
        Stream.value(utf8.encode(jsonEncode({'sessionId': 'SESSION', 'messageId': firstId}))),
        201,
        headers: {'content-type': 'application/json'},
      );
    }
    if (request.method == 'GET' && url.endsWith('/events')) {
      return http.StreamedResponse(
        body.stream,
        200,
        headers: {'content-type': 'text/event-stream'},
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
    steer: steer,
    answerQuestions: answerQuestions,
  );
  final run = controller.run(trace['input'] as String);
  await settle();
  final initial = controller.value.toJson();
  final states = <Json>[];
  for (final f in frames) {
    tick += 1;
    body.add(utf8.encode('id: ${f['id']}\ndata: ${f['data']}\n\n'));
    await settle();
    states.add(controller.value.toJson());
  }
  await body.close();
  controller.dispose();
  await run;
  return (initial: initial, states: states);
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
      final got = await replay(trace);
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

  // The opt-ins change only what they are about: with them on, every trace's transcript, steps
  // and answer are still the web UI's.
  for (final file in files) {
    final trace = (jsonDecode(file.readAsStringSync()) as Map).cast<String, Object?>();
    test('trace ${trace['scenario']} with steer + answerQuestions: the same transcript', () async {
      final got = await replay(trace, steer: true, answerQuestions: true);
      final steps = (trace['steps'] as List).cast<Map<String, Object?>>();
      final last = (steps.last['state'] as Map).cast<String, Object?>();
      // With `steer`, a steering event's note carries the MESSAGE's id (`messageId`), not the
      // run's: the one difference, by design.
      Object? noteIdsOff(Object? v) => v is Map
          ? {
              for (final e in v.entries)
                e.key: e.key == 'notes' && e.value is List
                    ? [
                        for (final n in e.value as List) {...(n as Map), 'id': '-'},
                      ]
                    : noteIdsOff(e.value),
            }
          : v is List
          ? [for (final x in v) noteIdsOff(x)]
          : v;
      for (final key in ['messages', 'steps', 'finalText', 'status', 'approvals', 'queued']) {
        final diff = jsonDiff(noteIdsOff(got.states.last[key]), noteIdsOff(last[key]));
        expect(diff, isNull, reason: '$key: $diff');
      }
      if (trace['scenario'] == 'steering') {
        final notes = got.states.last['notes'] as List;
        expect((notes.single as Map)['id'], 'm-steer-2');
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
}
