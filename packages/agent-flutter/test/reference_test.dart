// The Dart remote controller against agent-protocol's REFERENCE BACKEND (reference/serve.ts, Node,
// started here) and its GATEWAY CONFORMANCE FLOWS (conformance/scenarios/*.json): every scenario's
// steps played as a client plays them - the message sent, the approval approved and the question
// answered, the steering message, Stop, the stream dropped and resumed - THROUGH the controller,
// and the refusals the scenario expects (a bad answer, an unknown item, a second answer, a
// session that ended) as raw requests. The model is the scenario's script (test/helpers, a port
// of the scripted model). What must happen: the scenario's events in order, none of its absent
// ones, no frame twice, and the answer the web UI's trace shows.
//
// Needs Node (>= 22.6) and the packages the reference imports built:
//   pnpm nx run-many -t build -p @dudko.dev/agent @dudko.dev/agent-web @dudko.dev/agent-web-ui swarm-shared

@Timeout(Duration(minutes: 5))
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'helpers/matchers.dart';
import 'helpers/scripted_model.dart';

final protocolDir = Directory('../agent-protocol');

void main() {
  late ScriptedModel model;
  late Process server;
  late String gateway;

  setUpAll(() async {
    model = await ScriptedModel.start();
    server = await Process.start('node', [
      '--experimental-strip-types',
      '--disable-warning=ExperimentalWarning',
      'reference/serve.ts',
      '--model',
      model.baseURL,
      '--port',
      '0',
    ], workingDirectory: protocolDir.path);
    final url = Completer<String>();
    final err = StringBuffer();
    server.stdout.transform(utf8.decoder).transform(const LineSplitter()).listen((line) {
      final m = RegExp(r'reference gateway on (\S+)').firstMatch(line);
      if (m != null && !url.isCompleted) url.complete(m[1]!);
    });
    server.stderr.transform(utf8.decoder).listen(err.write);
    unawaited(
      server.exitCode.then((code) {
        if (!url.isCompleted) url.completeError('the reference exited ($code): $err');
      }),
    );
    gateway = (await url.future.timeout(
      const Duration(seconds: 60),
    )).replaceFirst(RegExp(r'/$'), '');
  });

  tearDownAll(() async {
    server.kill();
    await model.close();
  });

  final files =
      Directory(
          '${protocolDir.path}/conformance/scenarios',
        ).listSync().whereType<File>().where((f) => f.path.endsWith('.json')).toList()
        ..sort((a, b) => a.path.compareTo(b.path));

  for (final file in files) {
    final scenario = (jsonDecode(file.readAsStringSync()) as Map).cast<String, Object?>();
    test('scenario ${scenario['name']} through the controller', () async {
      await _play(scenario, model, gateway);
    });
  }
}

Future<void> _until(bool Function() ok, String what, {int seconds = 20}) async {
  final end = DateTime.now().add(Duration(seconds: seconds));
  while (!ok()) {
    if (DateTime.now().isAfter(end)) fail('timed out waiting for $what');
    await Future<void>.delayed(const Duration(milliseconds: 20));
  }
}

Future<void> _play(Map<String, Object?> scenario, ScriptedModel model, String gateway) async {
  model.use((scenario['model'] as Map?)?.cast<String, Object?>() ?? {'rules': <Object?>[]});
  final vars = <String, Object?>{};
  final events = <Map<String, Object?>>[];
  final cursors = <String>[];
  final ids = <String>[];
  final http.Client raw = http.Client();
  final controller = RemoteAgentController(
    baseUrl: gateway,
    reconnectMinMs: 60000,
    reconnectMaxMs: 60000,
    newMessageId: () =>
        ids.isNotEmpty ? ids.removeAt(0) : 'm-${DateTime.now().microsecondsSinceEpoch}',
    onSessionId: (id) {
      if (id != null) vars['sessionId'] = id;
    },
    onEvent: (e, info) {
      events.add(e);
      // One frame may be told as two events (a turn's end: `stopped` and the marker).
      if (info.id != null && (cursors.isEmpty || cursors.last != info.id)) cursors.add(info.id!);
    },
  );
  Future<ChatRunResult?>? running;

  Future<({int status, Object? body})> request(
    String method,
    String path, {
    Object? body,
    String? rawBody,
    Map<String, String>? headers,
  }) async {
    final req = http.Request(method, Uri.parse('$gateway${pathWithVars(path, vars)}'));
    if (headers != null) req.headers.addAll(headers);
    if (body != null) {
      req.headers['content-type'] = 'application/json';
      req.body = jsonEncode(withVars(body, vars));
    } else if (rawBody != null) {
      req.body = rawBody;
    }
    final res = await http.Response.fromStream(await raw.send(req));
    Object? parsed;
    try {
      parsed = jsonDecode(res.body);
    } catch (_) {
      parsed = null;
    }
    return (status: res.statusCode, body: parsed);
  }

  void check(({int status, Object? body}) got, Object? want, String what) {
    if (want is! Map) return;
    if (want['status'] != null) {
      expect(got.status, want['status'], reason: '$what: status (body ${got.body})');
    }
    if (want.containsKey('body')) {
      final m = mismatch(got.body, want['body'], vars);
      expect(m, isNull, reason: '$what: $m');
    }
  }

  String sid() => '${vars['sessionId'] ?? ''}';
  for (final s in (scenario['steps'] as List).cast<Map<String, Object?>>()) {
    final what = '${scenario['name']}: ${s['do']}';
    final exp = s['expect'] as Map?;
    switch (s['do']) {
      case 'create':
        final message = (s['message'] as Map?)?.cast<String, Object?>();
        if (message == null) {
          final made = await request('POST', '/sessions', body: s['body']);
          check(made, exp ?? {'status': 201}, what);
          vars['sessionId'] = (made.body as Map?)?['sessionId'];
          break;
        }
        ids.add(message['id'] as String);
        // The message's `thinking`, as a person picks it in the chat ('none' is the chat's 'off').
        final thinking = message['thinking'];
        if (thinking is String) {
          expect(
            controller.setThinking(thinking == 'none' ? 'off' : thinking),
            isTrue,
            reason: '$what: a level the chat offers',
          );
        }
        running = controller.run(message['text'] as String);
        await _until(() => vars['sessionId'] != null, 'the session');
      case 'waitFor':
        final want = s['event'];
        late Map<String, Object?> found;
        await _until(() {
          for (final e in events) {
            if (matchesScenario(e, want, vars)) {
              found = e;
              return true;
            }
          }
          return false;
        }, '${jsonEncode(want)} (got ${events.map((e) => e['type']).join(', ')})');
        (s['capture'] as Map?)?.forEach((k, v) => vars['$k'] = found['$v']);
      case 'waitForModel':
        await model.waitForRequests((s['requests'] as num).toInt());
      case 'releaseModel':
        model.release();
      case 'poll':
        final want = s['until'];
        final status = (s['status'] as num?)?.toInt() ?? 200;
        ({int status, Object? body})? last;
        final end = DateTime.now().add(const Duration(seconds: 20));
        while (true) {
          last = await request('GET', s['path'] as String);
          if (last.status == status && matchesScenario(last.body, want, vars)) break;
          if (DateTime.now().isAfter(end)) fail('$what: ${jsonEncode(want)}, last ${last.body}');
          await Future<void>.delayed(const Duration(milliseconds: 50));
        }
      case 'get':
        check(await request('GET', s['path'] as String), exp, what);
      case 'request':
        check(
          await request(
            s['method'] as String,
            s['path'] as String,
            body: s['body'],
            rawBody: s['raw'] as String?,
            headers: (s['headers'] as Map?)?.cast<String, String>(),
          ),
          exp,
          what,
        );
      case 'message':
        if (s['steer'] == true && exp?['status'] == 202) {
          ids.add(s['id'] as String);
          expect(controller.send(s['text'] as String), isTrue, reason: '$what: send');
        } else {
          check(
            await request(
              'POST',
              '/sessions/{sessionId}/messages',
              body: {
                'text': s['text'],
                'id': s['id'],
                if (s['steer'] == true) 'steer': true,
                'thinking': ?s['thinking'],
              },
            ),
            exp,
            what,
          );
        }
      case 'answer':
        final id = '${withVars(s['requestId'], vars)}';
        final body = (s['body'] as Map).cast<String, Object?>();
        if (exp?['status'] == 202) {
          if (controller.value.approvals.any((a) => a.id == id)) {
            body['approved'] == true ? controller.approve(id) : controller.deny(id);
          } else {
            final choice = ((body['output'] as Map)['choice'] as List).cast<String>();
            expect(controller.answerQuestion(id, QuestionChoice(choice)), isTrue, reason: what);
          }
        } else {
          check(
            await request(
              'POST',
              '/sessions/{sessionId}/answers/${Uri.encodeComponent(id)}',
              body: body,
            ),
            exp,
            what,
          );
        }
      case 'stop':
        final body = (s['body'] as Map?)?.cast<String, Object?>() ?? const {};
        if (body['end'] == true || !controller.value.isRunning) {
          check(await request('POST', '/sessions/{sessionId}/stop', body: body), exp, what);
        } else {
          controller.stop();
        }
      case 'disconnect':
        controller.dropStream();
      case 'reconnect':
        controller.reload();
      default:
        fail('$what: a step this runner does not know');
    }
  }

  // The scenario's events, in order, among what the controller folded.
  final expectBlock = (scenario['expect'] as Map?)?.cast<String, Object?>() ?? const {};
  final want = (expectBlock['events'] as List? ?? const []);
  if (want.isNotEmpty) {
    await _until(
      () {
        var k = 0;
        for (final e in events) {
          if (k < want.length && matchesScenario(e, want[k], vars)) k++;
        }
        return k == want.length;
      },
      'the events in order: ${jsonEncode(want)}\n got ${jsonEncode(events.map((e) => e['type']).toList())}',
    );
  }
  for (final a in (expectBlock['absent'] as List? ?? const [])) {
    expect(
      events.where((e) => matchesScenario(e, a, vars)),
      isEmpty,
      reason: 'absent ${jsonEncode(a)}',
    );
  }
  expect(cursors.toSet().length, cursors.length, reason: 'a frame came twice: $cursors');

  // The answer is the one the web UI shows for the same stream (its client trace).
  final trace = File('${protocolDir.path}/conformance/client-traces/${scenario['name']}.json');
  if (trace.existsSync() && scenario['name'] != 'reconnect') {
    final t = jsonDecode(trace.readAsStringSync()) as Map;
    final last = ((t['steps'] as List).last as Map)['state'] as Map;
    final webAnswers = [
      for (final m in (last['messages'] as List))
        if ((m as Map)['role'] == 'assistant') m['content'],
    ];
    final ours = [
      for (final m in controller.value.messages)
        if (!m.isUser) m.content,
    ];
    expect(ours.first, webAnswers.first, reason: 'the first answer as the web UI shows it');
  }
  if (sid().isNotEmpty) await running?.timeout(const Duration(seconds: 1), onTimeout: () => null);
  controller.dispose();
  raw.close();
}
