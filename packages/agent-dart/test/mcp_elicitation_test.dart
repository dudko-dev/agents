// MCP elicitation (`mcp/elicitation.ts`, ported): the form's checks before a host sees it, the
// answer's before a server does, the caps, the time limit, a failed handler, a helper's call, the
// link check - and the whole round trip against the REAL test server in both revisions (an
// `elicitation/create` request on the 2025 wire, an `input_required` result on 2026-07-28).
// A consent boundary: no value the person typed is ever in an event, a log or an error.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

import 'helpers/mcp_servers.dart';

const _secret = 'Ann-the-secret-name';

Map<String, Object?> get _profile => {'name': _secret, 'email': 'ann@example.com'};

void main() {
  group('the form (guard: only a flat form reaches a host)', () {
    test('a flat form is kept, cleaned and capped; anything else is refused with a reason', () {
      final ok = normalizeMcpElicitationSchema({
        'type': 'object',
        'properties': {
          'name': {'type': 'string', 'title': 'Name\u202E', 'maxLength': 40, 'x-extra': 1},
          'age': {'type': 'integer', 'minimum': 0, 'default': -5},
          'color': {
            'type': 'string',
            'enum': ['red', 'blue'],
          },
        },
        'required': ['name', 'name'],
      });
      expect(ok.ok, isTrue);
      final props = ok.value!['properties'] as Map;
      expect(props['name'], {'type': 'string', 'title': 'Name', 'maxLength': 40});
      // A default the field refuses is left out.
      expect((props['age'] as Map).containsKey('default'), isFalse);
      expect(ok.value!['required'], ['name']);
      String? why(Object? schema) => normalizeMcpElicitationSchema(schema).reason;
      expect(why({'type': 'array'}), contains('not an object with properties'));
      expect(
        why({
          'type': 'object',
          'properties': {
            'a': {'type': 'object', 'properties': {}},
          },
        }),
        contains('unsupported type'),
      );
      expect(
        why({
          'type': 'object',
          'properties': {
            'a': {'type': 'string', 'properties': {}},
          },
        }),
        contains('nested object'),
      );
      expect(
        why({
          'type': 'object',
          'properties': {
            '__proto__': {'type': 'string'},
          },
        }),
        contains('cannot be used'),
      );
      expect(
        why({
          'type': 'object',
          'properties': {
            for (var i = 0; i < 51; i++) 'f$i': {'type': 'string'},
          },
        }),
        contains('more than 50 fields'),
      );
      expect(
        why({
          'type': 'object',
          'properties': {
            'a': {'type': 'string', 'format': 'regex'},
          },
        }),
        contains('unsupported format'),
      );
      expect(
        why({
          'type': 'object',
          'properties': {
            'a': {'type': 'string'},
          },
          'required': ['b'],
        }),
        contains('requires a field it does not have'),
      );
    });

    test('a link: https (loopback http), no credentials, nothing invisible', () {
      expect(checkMcpElicitationUrl('https://example.com/x').ok, isTrue);
      expect(checkMcpElicitationUrl('http://127.0.0.1:8/x').ok, isTrue);
      expect(checkMcpElicitationUrl('http://example.com/x').ok, isFalse);
      expect(checkMcpElicitationUrl('javascript:alert(1)').ok, isFalse);
      expect(checkMcpElicitationUrl('https://u:p@example.com/').reason, contains('credentials'));
      expect(checkMcpElicitationUrl('https://exa\u200Bmple.com/').ok, isFalse);
    });
  });

  group('the answer (guard: only what the form asked, as it asked, ever goes back)', () {
    final schema = normalizeMcpElicitationSchema({
      'type': 'object',
      'properties': {
        'name': {'type': 'string', 'maxLength': 5},
        'n': {'type': 'integer', 'maximum': 3},
        'tags': {
          'type': 'array',
          'items': {
            'type': 'string',
            'enum': ['a', 'b'],
          },
          'maxItems': 1,
        },
      },
      'required': ['name'],
    }).value!;

    test('fits, or is refused naming the field and never the value', () {
      expect(validateMcpElicitationContent(schema, {'name': 'Ann', 'n': 2}).value, {
        'name': 'Ann',
        'n': 2,
      });
      final reasons = [
        validateMcpElicitationContent(schema, {'name': 'Ann', 'extra': 'TOPSECRET'}).reason,
        validateMcpElicitationContent(schema, {'n': 1}).reason,
        validateMcpElicitationContent(schema, {'name': 'TOPSECRET'}).reason,
        validateMcpElicitationContent(schema, {'name': 'a', 'n': 2.5}).reason,
        validateMcpElicitationContent(schema, {'name': 'a', 'n': 4}).reason,
        validateMcpElicitationContent(schema, {
          'name': 'a',
          'tags': ['a', 'b'],
        }).reason,
        validateMcpElicitationContent(schema, {
          'name': 'a',
          'tags': ['TOPSECRET'],
        }).reason,
        validateMcpElicitationContent(schema, 'TOPSECRET').reason,
      ];
      expect(reasons, everyElement(isNotNull));
      expect(reasons.join(' '), isNot(contains('TOPSECRET')));
      expect(reasons[0], contains('"extra" is not a field of the form'));
      expect(reasons[1], contains('"name" is required'));
    });

    test('the settings: defaults, no limit, and a configuration error', () {
      final d = resolveMcpElicitationOptions(null);
      expect(
        [d.timeoutMs, d.maxPerToolCall, d.maxPerRun, d.url, d.subagents],
        [300000, 5, 20, false, false],
      );
      expect(resolveMcpElicitationOptions(const McpElicitationOptions(timeoutMs: 0)).timeoutMs, 0);
      expect(
        resolveMcpElicitationOptions(
          const McpElicitationOptions(timeoutMs: double.infinity),
        ).timeoutMs,
        0,
      );
      expect(
        () => resolveMcpElicitationOptions(const McpElicitationOptions(maxPerRun: 0)),
        throwsArgumentError,
      );
      expect(
        () => resolveMcpElicitationOptions(const McpElicitationOptions(timeoutMs: -1)),
        throwsArgumentError,
      );
    });
  });

  for (final protocol in ['legacy', 'modern']) {
    group('against a $protocol server', () {
      late LocalMcp mcp;
      setUpAll(
        () async => mcp = await LocalMcp.start({'protocol': protocol, 'elicitationTools': true}),
      );
      tearDownAll(() => mcp.close());

      Future<(ConnectedMcp, List<McpElicitationRequest>, List<String>)> connect(
        FutureOr<McpElicitationResult> Function(McpElicitationRequest r, AbortSignal s)? handler, {
        McpElicitationOptions? options,
      }) async {
        final asked = <McpElicitationRequest>[];
        final logs = <String>[];
        final c = await connectMcpHttp(
          {
            's': McpHttpServerConfig(
              url: mcp.url,
              protocol: protocol == 'modern' ? 'modern' : null,
            ),
          },
          ConnectMcpOptions(
            onLog: (_, m) => logs.add(m),
            elicitation: options,
            onElicitation: handler == null
                ? null
                : (r, s) {
                    asked.add(r);
                    return handler(r, s);
                  },
          ),
        );
        addTearDown(c.close);
        expect(c.results.single.connected, isTrue, reason: c.results.single.error);
        return (c, asked, logs);
      }

      Future<Object?> call(
        ConnectedMcp c,
        String tool, {
        List<AgentEvent>? events,
        ({String id, int depth})? subagent,
        AbortSignal? signal,
      }) async {
        final run = ToolRunContext(
          emit: (e) => events?.add(e),
          addUsage: (_, [_]) {},
          approve: (_, _, _, [_]) async {},
          runId: 'run-1',
          elicitations: AskedCount(0),
          subagent: subagent,
          signal: signal,
        );
        return await c.tools['s__$tool']!.execute!(
          const <String, Object?>{},
          ToolCallOptions(toolCallId: 't', agentRun: run),
        );
      }

      test(
        'a form is shown, answered, checked and sent; events carry names, never values',
        () async {
          final (c, asked, logs) = await connect((r, _) => McpElicitationResult.accept(_profile));
          final events = <AgentEvent>[];
          final out = await call(c, 'elicit_form', events: events);
          final result = jsonDecode(out as String) as Map;
          expect(result['action'], 'accept');
          expect(asked.single.server, 's');
          expect(asked.single.tool, 's__elicit_form');
          expect(asked.single.mode, 'form');
          expect(asked.single.message, 'Fill in the profile');
          expect((asked.single.requestedSchema!['properties'] as Map).keys, contains('toppings'));
          expect(events.map((e) => e.type), [
            'mcp.elicitation-requested',
            'mcp.elicitation-answered',
          ]);
          final answered = events.last.toJson();
          expect(answered['action'], 'accept');
          expect(answered['automatic'], false);
          expect(answered['fields'], ['name', 'email']);
          // What the person typed is nowhere but in the answer to the server.
          expect(jsonEncode([for (final e in events) e.toJson()]), isNot(contains(_secret)));
          expect(logs.join('\n'), isNot(contains(_secret)));
          final rounds = (await mcp.state())['elicitations'] as List;
          expect(jsonEncode(rounds.last), contains(_secret));
        },
      );

      test('a decline is a result, not a failure', () async {
        final (c, _, _) = await connect((r, _) => const McpElicitationResult.decline());
        final result = jsonDecode(await call(c, 'elicit_form') as String) as Map;
        expect(result['action'], 'decline');
      });

      test('cap per call: the next question is cancelled unasked and the call fails', () async {
        final (c, asked, _) = await connect(
          (r, _) => McpElicitationResult.accept(
            r.message == 'Who is it?' ? {'name': 'Ann'} : {'color': 'red'},
          ),
          options: const McpElicitationOptions(maxPerToolCall: 1),
        );
        final events = <AgentEvent>[];
        await expectLater(
          call(c, 'elicit_twice', events: events),
          throwsA(
            isA<McpElicitationError>().having(
              (e) => e.message,
              'message',
              contains('maxPerToolCall'),
            ),
          ),
        );
        expect(asked, hasLength(1));
        expect(events.last.toJson()['reason'], 'cap-per-call');
        expect(events.last.toJson()['automatic'], true);
      });

      test('cap per run: counted on the run, across calls', () async {
        final (c, asked, _) = await connect(
          (r, _) => McpElicitationResult.accept(_profile),
          options: const McpElicitationOptions(maxPerRun: 1),
        );
        final run = ToolRunContext(
          emit: (_) {},
          addUsage: (_, [_]) {},
          approve: (_, _, _, [_]) async {},
          elicitations: AskedCount(0),
        );
        final opts = ToolCallOptions(toolCallId: 't', agentRun: run);
        await c.tools['s__elicit_form']!.execute!(const <String, Object?>{}, opts);
        await expectLater(
          c.tools['s__elicit_form']!.execute!(const <String, Object?>{}, opts),
          throwsA(predicate((e) => '$e'.contains('maxPerRun'))),
        );
        expect(asked, hasLength(1));
      });

      test('no answer in time: cancelled, the call fails; the host\'s signal is aborted', () async {
        AbortSignal? seen;
        final (c, _, _) = await connect((r, s) {
          seen = s;
          return Completer<McpElicitationResult>().future;
        }, options: const McpElicitationOptions(timeoutMs: 200));
        await expectLater(
          call(c, 'elicit_form'),
          throwsA(predicate((e) => '$e'.contains('timeoutMs'))),
        );
        expect(seen!.aborted, isTrue);
      });

      test('a handler that throws: only the kind of error is said', () async {
        final (c, _, logs) = await connect((r, _) => throw StateError('typed $_secret'));
        await expectLater(
          call(c, 'elicit_form'),
          throwsA(predicate((e) => '$e'.contains('handler failed') && !'$e'.contains(_secret))),
        );
        expect(logs.join(), isNot(contains(_secret)));
      });

      test('an answer that breaks the form is not sent', () async {
        final before = ((await mcp.state())['elicitations'] as List).length;
        final (c, _, _) = await connect(
          (r, _) => McpElicitationResult.accept({..._profile, 'extra': 'x'}),
        );
        final events = <AgentEvent>[];
        await expectLater(
          call(c, 'elicit_form', events: events),
          throwsA(isA<McpElicitationError>()),
        );
        expect(events.last.toJson()['reason'], 'invalid-answer');
        final rounds = ((await mcp.state())['elicitations'] as List).skip(before);
        expect(jsonEncode(rounds.toList()), isNot(contains(_secret)));
      });

      test('a helper\'s call does not ask the person (elicitation.subagents off)', () async {
        final (c, asked, _) = await connect((r, _) => McpElicitationResult.accept(_profile));
        await expectLater(
          call(c, 'elicit_form', subagent: (id: 'h1', depth: 1)),
          throwsA(predicate((e) => '$e'.contains('helper is not allowed'))),
        );
        expect(asked, isEmpty);
      });

      test(
        'URL mode is not offered unless asked for: the server is told so, nobody is asked',
        () async {
          final (c, asked, _) = await connect((r, _) => const McpElicitationResult.accept());
          // Only the form is declared, so the server does not send a link: the call fails.
          await expectLater(call(c, 'elicit_url'), throwsA(anything));
          expect(asked, isEmpty);
          expect(jsonEncode((await mcp.state())['elicitations']), isNot(contains('"url":{}')));
        },
      );

      test('URL mode asked for: the link is handed to the host, never opened here', () async {
        final (c, asked, _) = await connect(
          (r, _) => const McpElicitationResult.decline(),
          options: const McpElicitationOptions(url: true),
        );
        final result = jsonDecode(await call(c, 'elicit_url') as String) as Map;
        expect(result['action'], 'decline');
        expect(asked.single.mode, 'url');
        expect(asked.single.url, startsWith('http://127.0.0.1:'));
        expect(asked.single.requestedSchema, isNull);
      });

      test('a stop while the person is asked ends the call with the stop', () async {
        final stop = AbortController();
        final (c, _, _) = await connect((r, s) {
          Timer(const Duration(milliseconds: 100), stop.abort);
          return Completer<McpElicitationResult>().future;
        });
        await expectLater(call(c, 'elicit_form', signal: stop.signal), throwsA(isA<AbortError>()));
      });

      test('without a handler nothing is declared and nobody is asked', () async {
        final (c, _, _) = await connect(null);
        final state = await mcp.state();
        if (protocol == 'legacy') {
          expect((state['initializeCapabilities'] as List).last, isNot(contains('elicitation')));
        }
        await expectLater(call(c, 'elicit_form'), throwsA(anything));
      });
    });
  }
}
