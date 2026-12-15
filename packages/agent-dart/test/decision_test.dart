// The decision model (`config.decisionModel`): the judge of an answer (threshold, options,
// timeout, errors), the logprobs model, the three Decisions APIs' wire, the guarded post (a
// security boundary: every guard has a mutation check), the triage (`planning: 'auto'`) and the
// replanner's quick decision, and tool search (`find_tools`) - over real sockets.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:test/test.dart';

import 'helpers/scripted_openai.dart';

DecisionModel fixed(Object? choice, Object? confidence, {Duration? delay, Object? error}) =>
    FunctionDecisionModel((q, o) async {
      if (delay != null) await Future<void>.delayed(delay);
      if (error != null) throw error;
      return DecisionAnswer(
        choice: choice,
        confidence: confidence,
        usage: (inputTokens: 7, outputTokens: 1),
      );
    }, name: 'fixed');

const question = DecisionQuestion(
  id: 'replan',
  prompt: 'What next?',
  options: [
    DecisionOption(id: 'continue', description: 'Go on.'),
    DecisionOption(id: 'finish'),
  ],
  context: 'ctx',
);

/// A loopback server that answers every POST with [answer] and records the requests.
class Api {
  Api._(this._server, this.requests);
  final HttpServer _server;
  final List<({String path, Map<String, String> headers, Object? body})> requests;
  String get base => 'http://127.0.0.1:${_server.port}';
  Future<void> close() => _server.close(force: true);

  static Future<Api> start(
    FutureOr<void> Function(HttpRequest req, HttpResponse res, Object? body) answer,
  ) async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    final requests = <({String path, Map<String, String> headers, Object? body})>[];
    server.listen((req) async {
      final text = await utf8.decoder.bind(req).join();
      final body = text.isEmpty ? null : jsonDecode(text);
      final headers = <String, String>{};
      req.headers.forEach((k, v) => headers[k] = v.join(','));
      requests.add((path: req.uri.path, headers: headers, body: body));
      try {
        await answer(req, req.response, body);
      } finally {
        await req.response.close();
      }
    });
    return Api._(server, requests);
  }
}

void json(HttpResponse res, Object body, [int status = 200]) {
  res.statusCode = status;
  res.headers.contentType = ContentType.json;
  res.write(jsonEncode(body));
}

Map<String, Object?> logprobsAnswer(Map<String, double> letters) => {
  'choices': [
    {
      'index': 0,
      'message': {'role': 'assistant', 'content': letters.keys.first},
      'logprobs': {
        'content': [
          {
            'token': letters.keys.first,
            'logprob': letters.values.first,
            'top_logprobs': [
              for (final e in letters.entries) {'token': e.key, 'logprob': e.value},
            ],
          },
        ],
      },
      'finish_reason': 'length',
    },
  ],
  'usage': {'prompt_tokens': 30, 'completion_tokens': 1},
};

void main() {
  group('askDecisionModel', () {
    test('accepted at or above the threshold; the event and the usage', () async {
      final o = await askDecisionModel(fixed('finish', 0.9), question);
      expect(o.accepted, isTrue);
      expect(o.choice, 'finish');
      expect(o.threshold, 0.8);
      final e = decisionEventOf('replan', o, fixed('x', 1)).toJson();
      expect(e['type'], 'decision');
      expect(e['point'], 'replan');
      expect(e['accepted'], true);
      expect(e['model'], 'fixed');
      expect(e.containsKey('reason'), isFalse);
      final u = decisionUsageOf(o);
      expect(u.totalTokens, 8);
      expect(u.decisionCalls, 1);
    });

    test('everything else is "not accepted" with its reason, never an exception', () async {
      Future<String?> why(DecisionModel m, [DecisionConfig? c]) async =>
          (await askDecisionModel(m, question, c)).reason;
      expect(await why(fixed('finish', 0.79)), 'low-confidence');
      expect(
        await why(fixed('finish', 0.5), const DecisionConfig(confidenceThreshold: 0.4)),
        isNull,
      );
      expect(await why(fixed('revise', 0.99)), 'invalid-choice');
      expect(await why(fixed(3, 0.99)), 'invalid-choice');
      expect(await why(fixed('finish', 1.2)), 'invalid-confidence');
      expect(await why(fixed('finish', double.nan)), 'invalid-confidence');
      expect(await why(fixed('finish', '0.9')), 'invalid-confidence');
      expect(await why(fixed('finish', 0.9, error: StateError('boom'))), 'error');
      expect(
        await why(
          fixed('finish', 0.9, delay: const Duration(milliseconds: 300)),
          const DecisionConfig(timeoutMs: 50),
        ),
        'timeout',
      );
    });

    test('a stop of the run throws', () async {
      final c = AbortController();
      final f = askDecisionModel(
        fixed('finish', 0.9, delay: const Duration(seconds: 2)),
        question,
        null,
        c.signal,
      );
      c.abort();
      await expectLater(f, throwsA(isA<AbortError>()));
    });
  });

  group('the logprobs decision model', () {
    test('a lettered question cut to one token; the letters renormalised', () async {
      expect(
        logprobsDecisionPrompt(question),
        '<context>\nctx\n</context>\n\nQuestion: What next?\n\nOptions:\nA. continue: Go on.\nB. finish\n\nAnswer with one letter (A, B) and nothing else.',
      );
      final d = logprobsDistribution([
        (token: 'B', logprob: -0.1),
        (token: 'B', logprob: -0.1),
        (token: ' A', logprob: -3.0),
        (token: 'A.', logprob: -3.0),
        (token: 'Z', logprob: -0.01),
        (token: 'hello', logprob: -0.01),
      ], 2)!;
      expect(d.keys.toSet(), {'A', 'B'});
      expect(d['B']! + d['A']!, closeTo(1, 1e-9));
      expect(d['B']!, greaterThan(0.8));
      expect(logprobsDistribution([(token: 'x', logprob: -1)], 2), isNull);
    });

    test(
      'over HTTP: the request, the choice, its probability; no logprobs = never again',
      () async {
        var withLogprobs = true;
        final api = await Api.start((req, res, body) {
          json(res, withLogprobs ? logprobsAnswer({'B': -0.05, 'A': -3}) : {'choices': []});
        });
        addTearDown(api.close);
        final m = await resolveDecisionModel(
          DecisionModelSpec(
            providerType: 'openai-compatible',
            model: 'small',
            baseURL: '${api.base}/v1/',
            allowPrivateNetwork: true,
          ),
        );
        final a = await m!.decide(question, const DecisionCallOptions());
        expect(a.choice, 'finish');
        expect(a.confidence as double, greaterThan(0.9));
        expect(a.usage?.inputTokens, 30);
        final sent = api.requests.single;
        expect(sent.path, '/v1/chat/completions');
        final body = sent.body! as Map;
        expect(body['max_tokens'], 1);
        expect(body['logprobs'], true);
        expect(body['top_logprobs'], 20);
        expect(((body['messages'] as List).first as Map)['content'], logprobsDecisionSystem);
        withLogprobs = false;
        await expectLater(
          m.decide(question, const DecisionCallOptions()),
          throwsA(predicate((e) => '$e'.contains('without logprobs'))),
        );
        await expectLater(m.decide(question, const DecisionCallOptions()), throwsA(anything));
        expect(api.requests.length, 2);
      },
    );
  });

  group('the Decisions APIs over HTTP', () {
    for (final provider in ['google', 'openai', 'openrouter']) {
      test('$provider: the request and the answer', () async {
        final api = await Api.start((req, res, body) {
          if (provider == 'openai') {
            json(res, {
              'answers': [
                {
                  'type': 'choice',
                  'name': 'decision',
                  'choice': 'finish',
                  'probabilities': [
                    {'value': 'finish', 'probability': 0.93},
                    {'value': 'continue', 'probability': 0.07},
                  ],
                },
              ],
              'usage': {'input_tokens': 12, 'output_tokens': 1},
            });
          } else {
            json(res, {
              'answers': {
                'decision': {
                  'type': 'choice',
                  'choice': 'finish',
                  'probabilities': {'finish': 0.93, 'continue': 0.07},
                },
              },
              'usage': provider == 'google'
                  ? {'total_input_tokens': 12, 'total_output_tokens': 1}
                  : {'input_tokens': 12, 'output_tokens': 1},
            });
          }
        });
        addTearDown(api.close);
        final m = await resolveDecisionModel(
          DecisionModelSpec(
            providerType: provider,
            model: 'decider-1',
            credentialRef: 'k',
            baseURL: '${api.base}/api',
            allowPrivateNetwork: true,
          ),
          MapCredentialStore({'k': 'sk-test'}),
        );
        expect(m!.name, '$provider:decider-1');
        final a = await m.decide(question, const DecisionCallOptions());
        expect(a.choice, 'finish');
        expect(a.confidence, 0.93);
        expect(a.usage?.inputTokens, 12);
        final sent = api.requests.single;
        expect(sent.path, '/api/decisions');
        final body = sent.body! as Map;
        expect(body['model'], 'decider-1');
        if (provider == 'google') {
          expect(sent.headers['x-goog-api-key'], 'sk-test');
          expect(body['input'], [
            {'type': 'text', 'text': 'ctx'},
          ]);
          expect((body['questions'] as Map)['decision'], {
            'type': 'choice',
            'instructions': 'What next?',
            'criteria': {'continue': 'Go on.', 'finish': 'finish'},
          });
        } else if (provider == 'openai') {
          expect(sent.headers['authorization'], 'Bearer sk-test');
          expect((body['questions'] as List).single, {
            'type': 'choice',
            'name': 'decision',
            'instructions': 'What next?',
            'choices': [
              {'value': 'continue', 'description': 'Go on.'},
              {'value': 'finish', 'description': 'finish'},
            ],
          });
        } else {
          expect(sent.headers['authorization'], 'Bearer sk-test');
          expect(body['state'], [
            {'type': 'text', 'text': 'ctx'},
          ]);
        }
      });
    }

    test('an answer without a probability has confidence 0 (never used)', () async {
      final api = await Api.start((req, res, body) {
        json(res, {
          'answers': {
            'decision': {'type': 'choice', 'choice': 'finish', 'probabilities': {}},
          },
        });
      });
      addTearDown(api.close);
      final m = await resolveDecisionModel(
        DecisionModelSpec(
          providerType: 'google',
          model: 'd',
          baseURL: api.base,
          allowPrivateNetwork: true,
        ),
      );
      final o = await askDecisionModel(m!, question);
      expect(o.accepted, isFalse);
      expect(o.reason, 'low-confidence');
    });
  });

  group('the spec and the guarded post', () {
    test('a bad spec is a configuration error', () async {
      Future<void> bad(DecisionModelSpec s, [CredentialStore? c]) =>
          expectLater(resolveDecisionModel(s, c), throwsArgumentError);
      await bad(const DecisionModelSpec(providerType: 'anthropic', model: 'x', credentialRef: 'k'));
      await bad(const DecisionModelSpec(providerType: 'openai-compatible', model: 'x'));
      await bad(const DecisionModelSpec(providerType: 'google', model: 'x'));
      await bad(const DecisionModelSpec(providerType: 'google', model: 'x', credentialRef: 'k'));
      await bad(
        const DecisionModelSpec(providerType: 'google', model: 'x', credentialRef: 'k'),
        MapCredentialStore({}),
      );
      await bad(
        const DecisionModelSpec(providerType: 'google', model: '', baseURL: 'https://g.example'),
      );
      await bad(
        const DecisionModelSpec(providerType: 'google', model: 'x', baseURL: 'ftp://g.example'),
      );
      expect(await resolveDecisionModel(null), isNull);
      final own = fixed('a', 1);
      expect(await resolveDecisionModel(own), same(own));
      await expectLater(resolveDecisionModel('nope'), throwsArgumentError);
    });

    test('private and loopback hosts by their literal', () {
      for (final h in [
        'localhost',
        'a.localhost',
        '127.0.0.1',
        '10.1.2.3',
        '172.16.0.1',
        '172.31.255.255',
        '192.168.1.1',
        '169.254.169.254',
        '100.64.0.1',
        '0.0.0.0',
        '[::1]',
        '::',
        'fc00::1',
        'fd12::1',
        'fe80::1',
        '::ffff:127.0.0.1',
        'LOCALHOST.',
      ]) {
        expect(isPrivateHost(h), isTrue, reason: h);
      }
      for (final h in [
        'api.openai.com',
        '8.8.8.8',
        '172.32.0.1',
        '172.15.0.1',
        '192.169.0.1',
        '2001:db8::1',
        '100.128.0.1',
      ]) {
        expect(isPrivateHost(h), isFalse, reason: h);
      }
    });

    test('only the API\'s origin, no private address unless allowed', () async {
      final api = await Api.start((req, res, body) => json(res, {'ok': true}));
      addTearDown(api.close);
      final base = Uri.parse('${api.base}/v1');
      final allowed = guardedDecisionPost(base, allowPrivateNetwork: true);
      expect((await allowed(Uri.parse('${api.base}/v1/x'), {}, '{}', null)).status, 200);
      await expectLater(
        allowed(Uri.parse('http://127.0.0.2:${base.port}/v1/x'), {}, '{}', null),
        throwsA(predicate((e) => '$e'.contains("not the decision API's origin"))),
      );
      await expectLater(
        allowed(Uri.parse('https://127.0.0.1:${base.port}/v1/x'), {}, '{}', null),
        throwsA(predicate((e) => '$e'.contains("not the decision API's origin"))),
      );
      await expectLater(
        allowed(Uri.parse('http://127.0.0.1:1/v1/x'), {}, '{}', null),
        throwsA(predicate((e) => '$e'.contains("not the decision API's origin"))),
      );
      final closed = guardedDecisionPost(base);
      await expectLater(
        closed(Uri.parse('${api.base}/v1/x'), {}, '{}', null),
        throwsA(predicate((e) => '$e'.contains('private or loopback'))),
      );
      expect(api.requests.length, 1);
    });

    test('no redirect followed; the answer bounded in size and time', () async {
      final api = await Api.start((req, res, body) async {
        switch (req.uri.path) {
          case '/redirect':
            res.statusCode = 307;
            res.headers.set('location', 'http://127.0.0.1:1/elsewhere');
          case '/big':
            res.write('x' * 2000);
          case '/slow':
            await Future<void>.delayed(const Duration(milliseconds: 600));
            res.write('{}');
        }
      });
      addTearDown(api.close);
      final base = Uri.parse(api.base);
      final post = guardedDecisionPost(
        base,
        allowPrivateNetwork: true,
        maxResponseBytes: 1000,
        timeoutMs: 200,
      );
      await expectLater(
        post(Uri.parse('${api.base}/redirect'), {}, '{}', null),
        throwsA(predicate((e) => '$e'.contains('redirect'))),
      );
      await expectLater(
        post(Uri.parse('${api.base}/big'), {}, '{}', null),
        throwsA(predicate((e) => '$e'.contains('larger than 1000 bytes'))),
      );
      await expectLater(
        post(Uri.parse('${api.base}/slow'), {}, '{}', null),
        throwsA(isA<TimeoutError>()),
      );
      expect(api.requests.where((r) => r.path == '/elsewhere'), isEmpty);
    });
  });

  group('in a run', () {
    late LocalOpenAI server;
    tearDown(() => server.close());

    ProviderModelSpec spec() => ProviderModelSpec(
      providerType: 'openai-compatible',
      baseURL: server.baseURL,
      model: 'scripted',
      apiKey: 'not-a-real-key',
    );

    test('planning auto: the decision model says direct - no planner, one step', () async {
      server = await startLocalOpenAI((req) => const ScriptedReply(text: 'Hi there.'));
      final asked = <DecisionQuestion>[];
      final agent = await createAgent(
        AgentConfig(
          model: spec(),
          planning: 'auto',
          synthesize: false,
          logLevel: 'silent',
          decisionModel: FunctionDecisionModel((q, _) {
            asked.add(q);
            return const DecisionAnswer(choice: 'direct', confidence: 0.95);
          }, name: 'judge'),
        ),
      );
      final events = <AgentEvent>[];
      final result = await agent.run('Hello!', RunOptions(onEvent: events.add));
      expect(result.finalText, 'Hi there.');
      expect(asked.single.id, 'triage');
      expect(asked.single.context, contains('The request:\nHello!'));
      final decision = events.whereType<DecisionEvent>().single.toJson();
      expect(decision['point'], 'triage');
      expect(decision['accepted'], true);
      final triage = events.whereType<TriageDecidedEvent>().single.toJson();
      expect(triage['planning'], false);
      expect(triage['by'], 'decision-model');
      expect(server.requests.map(stageOf), ['executor']);
      expect(result.usage.decisionCalls, 1);
      final charged = events.whereType<UsageEvent>().where((u) => u.phase == 'decision');
      expect(charged.single.usage.decisionCalls, 1);
    });

    test(
      'planning auto without a decision model: the planner model decides (structured)',
      () async {
        server = await startLocalOpenAI((req) {
          if (systemOf(req).contains('You are the Triage')) {
            return ScriptedReply(text: jsonEncode({'route': 'plan', 'reason': 'two things'}));
          }
          switch (stageOf(req)) {
            case 'planner':
              return ScriptedReply(
                text: jsonEncode({
                  'thought': 'ok',
                  'steps': [
                    {'description': 'Do it'},
                  ],
                }),
              );
            case 'executor':
              return const ScriptedReply(text: 'Done.');
            default:
              return const ScriptedReply(text: 'All done.');
          }
        });
        final agent = await createAgent(
          AgentConfig(model: spec(), planning: 'auto', logLevel: 'silent'),
        );
        final events = <AgentEvent>[];
        await agent.run('Do two things', RunOptions(onEvent: events.add));
        final triage = events.whereType<TriageDecidedEvent>().single.toJson();
        expect(triage, containsPair('planning', true));
        expect(triage, containsPair('by', 'model'));
        expect(triage, containsPair('reason', 'two things'));
        expect(events.whereType<DecisionEvent>(), isEmpty);
        final first = server.requests.first;
        expect(first['response_format'], isNotNull);
        expect(userOf(first), contains('The request:\nDo two things'));
      },
    );

    test('chooseMode: the triage of mode auto asked on its own - the graph a third answer, the '
        'cost counted, no run, the plan mode when it fails', () async {
      server = await startLocalOpenAI((req) => const ScriptedReply(text: 'I am not sure.'));
      String choice = 'graph';
      var confidence = 0.95;
      final asked = <DecisionQuestion>[];
      final agent = await createAgent(
        AgentConfig(
          model: spec(),
          logLevel: 'silent',
          memory: MemoryStore(),
          decisionModel: FunctionDecisionModel((q, _) {
            asked.add(q);
            return DecisionAnswer(choice: choice, confidence: confidence);
          }, name: 'judge'),
        ),
      );
      final graph = await agent.chooseMode(input: 'Research three vendors and compare them');
      expect([graph.mode, graph.planning, graph.by], ['orchestrator', true, 'decision-model']);
      expect(asked.single.options.map((o) => o.id), contains('graph'));
      expect(asked.single.context, contains('The request:\nResearch three vendors'));
      expect(graph.events.map((e) => e.type), ['decision', 'triage.decided']);
      expect(graph.events.last.toJson(), containsPair('mode', 'orchestrator'));
      expect(graph.usage.decisionCalls, 1);
      expect(agent.usage.decisionCalls, 1);
      expect(server.requests, isEmpty, reason: 'the decision model answered: no model call');
      choice = 'direct';
      final direct = await agent.chooseMode(input: 'Hello!');
      expect([direct.mode, direct.planning], ['plan', false]);
      // Not sure, and the language model does not say either: the plan mode, the safe side.
      confidence = 0.1;
      final unsure = await agent.chooseMode(input: 'Hm', sessionId: 's2');
      expect([unsure.mode, unsure.planning, unsure.by], ['plan', true, 'fallback']);
      expect(server.requests.map(systemOf).every((s) => s.contains('You are the Triage')), isTrue);
      expect(agent.sessionUsage('s2').totalTokens, greaterThan(0));
      expect(unsure.usage.totalTokens, agent.sessionUsage('s2').totalTokens);
      // A stop before the question: nothing is asked.
      final stop = AbortController()..abort();
      final before = asked.length;
      await expectLater(
        agent.chooseMode(input: 'x', signal: stop.signal),
        throwsA(isA<AbortError>()),
      );
      expect(asked.length, before);
    });

    test('a triage that fails plans: the safe side', () async {
      server = await startLocalOpenAI((req) {
        if (systemOf(req).contains('You are the Triage')) {
          return const ScriptedReply(text: 'I am not sure.');
        }
        if (stageOf(req) == 'planner') {
          return ScriptedReply(text: jsonEncode({'thought': 'ok', 'steps': <Object?>[]}));
        }
        return const ScriptedReply(text: 'Answer.');
      });
      final agent = await createAgent(
        AgentConfig(
          model: spec(),
          planning: 'auto',
          logLevel: 'silent',
          decisionModel: fixed('direct', 0.2),
        ),
      );
      final events = <AgentEvent>[];
      await agent.run('Something', RunOptions(onEvent: events.add));
      expect(events.whereType<DecisionEvent>().single.reason, 'low-confidence');
      final triage = events.whereType<TriageDecidedEvent>().single;
      expect(triage.planning, isTrue);
      expect(triage.by, 'fallback');
      expect(server.requests.map(stageOf), contains('planner'));
    });

    test(
      'the replanner: finish from the decision model; revise hands over to the replanner',
      () async {
        String? choice;
        server = await startLocalOpenAI((req) {
          switch (stageOf(req)) {
            case 'planner':
              return ScriptedReply(
                text: jsonEncode({
                  'thought': 'ok',
                  'steps': [
                    {'description': 'One'},
                    {'description': 'Two'},
                  ],
                }),
              );
            case 'executor':
              return const ScriptedReply(text: 'done');
            case 'replanner':
              return ScriptedReply(text: jsonEncode({'decision': 'finish', 'reason': 'model'}));
            default:
              return const ScriptedReply(text: 'final');
          }
        });
        Future<List<AgentEvent>> runWith(String c) async {
          choice = c;
          final agent = await createAgent(
            AgentConfig(
              model: spec(),
              replanAfter: 'always',
              logLevel: 'silent',
              decisionModel: FunctionDecisionModel(
                (q, _) => DecisionAnswer(choice: choice, confidence: 0.97),
              ),
            ),
          );
          final events = <AgentEvent>[];
          await agent.run('Two things', RunOptions(onEvent: events.add));
          return events;
        }

        var events = await runWith('finish');
        var decision = events.whereType<ReplanDecisionEvent>().single.toJson();
        expect(decision['cause'], 'decision-model');
        expect(decision['mode'], 'finish');
        expect(decision['confidence'], 0.97);
        expect(server.requests.where((r) => stageOf(r) == 'replanner'), isEmpty);
        expect(events.whereType<StepStartEvent>().length, 1);

        events = await runWith('revise');
        expect(events.whereType<DecisionEvent>().first.reason, 'needs-model');
        decision = events.whereType<ReplanDecisionEvent>().first.toJson();
        expect(decision['cause'], 'llm-decision');
        expect(server.requests.where((r) => stageOf(r) == 'replanner'), isNotEmpty);
      },
    );

    test('decision.replan false: the replanner runs as before', () async {
      server = await startLocalOpenAI((req) {
        if (stageOf(req) == 'planner') {
          return ScriptedReply(
            text: jsonEncode({
              'thought': 'ok',
              'steps': [
                {'description': 'One'},
                {'description': 'Two'},
              ],
            }),
          );
        }
        if (stageOf(req) == 'replanner') {
          return ScriptedReply(text: jsonEncode({'decision': 'finish', 'reason': 'model'}));
        }
        return const ScriptedReply(text: 'done');
      });
      var asked = 0;
      final agent = await createAgent(
        AgentConfig(
          model: spec(),
          replanAfter: 'always',
          logLevel: 'silent',
          decision: const DecisionConfig(replan: false),
          decisionModel: FunctionDecisionModel((q, _) {
            asked += 1;
            return const DecisionAnswer(choice: 'finish', confidence: 1);
          }),
        ),
      );
      await agent.run('One thing');
      expect(asked, 0);
      expect(server.requests.where((r) => stageOf(r) == 'replanner'), isNotEmpty);
    });
  });

  group('tool search', () {
    test('tokenize, rank, render', () {
      expect(tokenize('getWeather_now-Fast'), ['get', 'weather', 'now', 'fast']);
      final catalog = [
        const ToolCatalogEntryOf(name: 'mail__send', description: 'Send an e-mail', server: 'mail'),
        const ToolCatalogEntryOf(name: 'weather_now', description: 'The weather now'),
        const ToolCatalogEntryOf(
          name: 'calendar__list',
          description: 'List the events',
          server: 'calendar',
        ),
      ];
      expect(searchTools(catalog, 'weather').map((e) => e.name), ['weather_now']);
      expect(searchTools(catalog, 'mail').map((e) => e.name), ['mail__send']);
      expect(searchTools(catalog, '', server: 'calendar').map((e) => e.name), ['calendar__list']);
      expect(searchTools(catalog, 'nothing'), isEmpty);
      expect(
        searchTools(catalog, 'send list weather', exclude: {'weather_now'}).map((e) => e.name),
        ['mail__send', 'calendar__list'],
      );
      final shown = renderSearchCatalog(catalog);
      expect(shown, contains('[mail] 1 tool(s)'));
      expect(shown, contains('[(host)] 1 tool(s)'));
      expect(renderSearchCatalog(catalog, 30), contains('more tool(s)'));
    });

    test('auto over the threshold: find_tools activates the tools it found', () async {
      final server = await startLocalOpenAI((req) {
        final results = toolResults(req);
        if (stageOf(req) != 'executor') return const ScriptedReply(text: 'final');
        if (results.isEmpty) {
          return const ScriptedReply(
            toolCalls: [
              (name: 'find_tools', args: {'query': 'weather'}),
            ],
          );
        }
        if (results.length == 1) {
          return const ScriptedReply(toolCalls: [(name: 'weather_now', args: {})]);
        }
        return const ScriptedReply(text: 'It is sunny.');
      });
      addTearDown(server.close);
      final tools = <String, AgentTool>{
        for (var i = 0; i < 5; i += 1)
          'other_$i': defineTool(description: 'Unrelated $i.', execute: (_, _) => 'x'),
        'weather_now': defineTool(
          description: 'The weather now.',
          readOnly: true,
          execute: (_, _) => 'sunny',
        ),
      };
      final agent = await createAgent(
        AgentConfig(
          model: ProviderModelSpec(
            providerType: 'openai-compatible',
            baseURL: server.baseURL,
            model: 'scripted',
            apiKey: 'not-a-real-key',
          ),
          tools: tools,
          toolSearchThreshold: 3,
          planning: false,
          synthesize: false,
          logLevel: 'silent',
        ),
      );
      expect(agent.toolStrategy, 'search');
      final events = <AgentEvent>[];
      final result = await agent.run('Weather?', RunOptions(onEvent: events.add));
      expect(result.finalText, 'It is sunny.');
      final found = events.whereType<ToolsDiscoveredEvent>().single;
      expect(found.names, ['weather_now']);
      expect(found.query, 'weather');
      final offered = [
        for (final r in server.requests.where((r) => stageOf(r) == 'executor')) toolNames(r),
      ];
      expect(offered.first, ['find_tools']);
      expect(offered[1], containsAll(['find_tools', 'weather_now']));
      expect(offered[1], isNot(contains('other_0')));
      expect(systemOf(server.requests.first), contains('find_tools'));
      await expectLater(
        createAgent(
          AgentConfig(
            model: ProviderModelSpec(providerType: 'openai', model: 'm', apiKey: 'k'),
            tools: {...tools, 'find_tools': tools['weather_now']!},
            toolSelectionStrategy: 'search',
          ),
        ),
        throwsArgumentError,
      );
    });
  });

  group('decisionModelFromLanguageModel (decisionModelFromAiSdk)', () {
    test("each provider's own Decisions API, with the model's endpoint and key", () async {
      final requests = <http.Request>[];
      final client = MockClient((r) async {
        requests.add(r);
        return http.Response('{}', 200);
      });
      Future<void> ask(LanguageModel model) async {
        final m = decisionModelFromLanguageModel(model, httpClient: client);
        await m.decide(question, const DecisionCallOptions()).then((_) {}, onError: (_) {});
      }

      await ask(GoogleModel(modelId: 'gemini-2.5-flash', apiKey: 'g-key'));
      await ask(
        OpenAICompatibleModel(
          modelId: 'gpt-5',
          baseURL: 'https://api.openai.com/v1',
          apiKey: 'o-key',
          providerName: 'openai',
        ),
      );
      await ask(
        OpenAICompatibleModel(
          modelId: 'some/model',
          baseURL: 'https://openrouter.ai/api/v1',
          apiKey: 'r-key',
          providerName: 'openrouter',
        ),
      );
      await ask(
        OpenAICompatibleModel(
          modelId: 'local',
          baseURL: 'https://llm.example.test/v1',
          apiKey: 'l-key',
        ),
      );
      expect(requests.map((r) => r.url.toString()), [
        'https://generativelanguage.googleapis.com/v1beta/decisions',
        'https://api.openai.com/v1/decisions',
        'https://openrouter.ai/api/alpha/decisions',
        'https://llm.example.test/v1/chat/completions',
      ]);
      expect(requests[0].headers['x-goog-api-key'], 'g-key');
      expect(requests[1].headers['authorization'], 'Bearer o-key');
      expect(requests[2].headers['authorization'], 'Bearer r-key');
      for (final r in requests) {
        expect(r.url.query, isEmpty);
      }
      expect(
        decisionModelFromLanguageModel(GoogleModel(modelId: 'gemini-2.5-flash')).name,
        'google.generative-ai:gemini-2.5-flash',
      );
    });

    test('guard: a model with no Decisions API here is refused, not guessed', () {
      expect(
        () => decisionModelFromLanguageModel(AnthropicModel(modelId: 'claude', apiKey: 'k')),
        throwsArgumentError,
      );
    });

    test('guard: the same guarded post - a private address only on request', () async {
      final m = decisionModelFromLanguageModel(
        OpenAICompatibleModel(modelId: 'local', baseURL: 'http://127.0.0.1:9/v1'),
        httpClient: MockClient((_) async => http.Response('{}', 200)),
      );
      await expectLater(
        m.decide(question, const DecisionCallOptions()),
        throwsA(predicate((e) => '$e'.contains('private or loopback'))),
      );
    });
  });
}
