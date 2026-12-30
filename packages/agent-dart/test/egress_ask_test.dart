// `egress.ask`: web_fetch of a host off the allow list is asked of the person instead of refused.
// A security boundary - every test named `guard: ...` fails when its guard is taken out.

@TestOn('vm')
library;

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent/src/tools/egress.dart' show egressFollowsRedirects;
import 'package:dudko_agent/src/tools/site_consent.dart' show SiteVerdict, markSiteVerdict;
import 'package:test/test.dart';

import 'helpers/scripted_openai.dart';

const listed = 'docs.example.com';

/// A transport that answers every request and records what it was told to do.
class Web {
  Web([this.answer]);
  final EgressResponse? Function(Uri url)? answer;
  final seen = <({String url, bool followRedirects})>[];
  List<String> get urls => [for (final s in seen) s.url];

  Future<EgressResponse> fetch(EgressRequest request) async {
    seen.add((url: '${request.url}', followRedirects: request.followRedirects));
    return answer?.call(request.url) ?? page('${request.url}', 'page of ${request.url}');
  }
}

EgressResponse page(String url, String body) => EgressResponse(
  status: 200,
  headers: const {'content-type': 'text/plain'},
  url: url,
  body: Stream.value(utf8.encode(body)),
);

EgressResponse redirect(Uri from, String to) => EgressResponse(
  status: 302,
  headers: {'location': to},
  url: '$from',
  body: const Stream.empty(),
);

int _rounds(Map<String, Object?> req) => (req['messages'] as List)
    .cast<Map<String, Object?>>()
    .where((m) => m['role'] == 'assistant' && m['tool_calls'] != null)
    .length;

ScriptedReply _calls(List<String> urls) => ScriptedReply(
  toolCalls: [
    for (final url in urls) (name: 'web_fetch', args: {'url': url}),
  ],
);

/// The executor calls web_fetch round by round: the addresses of one round at once.
Script reading(List<List<String>> rounds) => (req) {
  if (stageOf(req) != 'executor') return const ScriptedReply(text: 'Done.');
  final round = _rounds(req);
  return round < rounds.length ? _calls(rounds[round]) : const ScriptedReply(text: 'Read.');
};

ProviderModelSpec spec(LocalOpenAI s) => ProviderModelSpec(
  providerType: 'openai-compatible',
  baseURL: s.baseURL,
  model: 'scripted',
  apiKey: 'not-a-real-key',
);

typedef Answer =
    FutureOr<ToolApprovalDecision> Function(
      ToolApprovalRequest req,
      int n,
      ToolApprovalContext ctx,
    );

ToolApprovalDecision once(ToolApprovalRequest req, int n, ToolApprovalContext ctx) =>
    const ToolApprovalDecision.allow();
ToolApprovalDecision always(ToolApprovalRequest req, int n, ToolApprovalContext ctx) =>
    const ToolApprovalDecision.allow(remember: true);
ToolApprovalDecision no(ToolApprovalRequest req, int n, ToolApprovalContext ctx) =>
    const ToolApprovalDecision.deny();

final _servers = <LocalOpenAI>[];

Future<LocalOpenAI> serve(Script script) async {
  final server = await startLocalOpenAI(script);
  _servers.add(server);
  return server;
}

class Setup {
  Setup(this.agent, this.web, this.asked, this.open, this.kept, this.server);
  final Agent agent;
  final Web web;
  final List<ToolApprovalRequest> asked;
  final ({int now, int most}) Function() open;
  final List<String> kept;
  final LocalOpenAI server;
  final events = <AgentEvent>[];

  Future<RunResult> run([AbortSignal? signal]) =>
      agent.run('read the pages', RunOptions(onEvent: events.add, signal: signal));
}

Future<Setup> setup({
  required List<List<String>> rounds,
  Answer? answer,
  List<String>? allow,
  bool ask = true,
  List<String>? deny,
  bool allowPrivateNetwork = false,
  List<String>? protocols,
  bool? followRedirects,
  FutureOr<void> Function(String host)? onAllowHost,
  ToolApprovalMode mode = ToolApprovalMode.autopilot,
  Map<String, ToolPermission>? rules,
  int? timeoutMs,
  EgressResponse? Function(Uri url)? respond,
}) async {
  final web = Web(respond);
  final asked = <ToolApprovalRequest>[];
  final kept = <String>[];
  var now = 0;
  var most = 0;
  final server = await serve(reading(rounds));
  final agent = await createAgent(
    AgentConfig(
      model: spec(server),
      planning: false,
      synthesize: false,
      logLevel: 'silent',
      egress: EgressPolicy(
        allow: allow ?? const [listed],
        ask: ask,
        deny: deny,
        allowPrivateNetwork: allowPrivateNetwork,
        protocols: protocols,
        followRedirects: followRedirects,
        fetch: web.fetch,
        onAllowHost: onAllowHost ?? kept.add,
      ),
      toolApproval: ToolApprovalConfig(
        mode: mode,
        rules: rules,
        timeoutMs: timeoutMs,
        onRequest: answer == null
            ? null
            : (req, ctx) async {
                asked.add(req);
                now += 1;
                if (now > most) most = now;
                try {
                  // Long enough for every call of a round to reach its question.
                  await Future<void>.delayed(const Duration(milliseconds: 5));
                  return await answer(req, asked.length, ctx);
                } finally {
                  now -= 1;
                }
              },
      ),
    ),
  );
  return Setup(agent, web, asked, () => (now: now, most: most), kept, server);
}

typedef Call = ({String url, bool ok, String said});

List<Call> callsOf(RunResult result) => [
  for (final step in result.trace)
    for (final c in step.toolCalls)
      (
        url: (c.input as Map)['url'] as String,
        ok: c.ok,
        said: c.output is Map ? '${(c.output as Map)['text']}' : '${c.output}',
      ),
];

Future<(Setup, List<Call>)> read({
  required List<List<String>> rounds,
  Answer? answer,
  List<String>? allow,
  bool ask = true,
  List<String>? deny,
  bool allowPrivateNetwork = false,
  List<String>? protocols,
  bool? followRedirects,
  FutureOr<void> Function(String host)? onAllowHost,
  ToolApprovalMode mode = ToolApprovalMode.autopilot,
  Map<String, ToolPermission>? rules,
  int? timeoutMs,
  EgressResponse? Function(Uri url)? respond,
}) async {
  final s = await setup(
    rounds: rounds,
    answer: answer,
    allow: allow,
    ask: ask,
    deny: deny,
    allowPrivateNetwork: allowPrivateNetwork,
    protocols: protocols,
    followRedirects: followRedirects,
    onAllowHost: onAllowHost,
    mode: mode,
    rules: rules,
    timeoutMs: timeoutMs,
    respond: respond,
  );
  return (s, callsOf(await s.run()));
}

/// The last request a model got with the results of its calls in it.
Map<String, Object?> toolRound(List<Map<String, Object?>> requests) =>
    requests.lastWhere((r) => toolResults(r).isNotEmpty);

String card(ToolApprovalRequest r) => r.site?.host ?? r.toolName;

void main() {
  tearDown(() async {
    for (final s in _servers) {
      await s.close();
    }
    _servers.clear();
  });

  test(
    'a site the person refused is no failed lookup of a task, one nobody answered for is',
    () async {
      Future<List<Object?>> told(List<List<String>> rounds, Answer answer, {int? timeoutMs}) async {
        final s = await setup(rounds: rounds, answer: answer, timeoutMs: timeoutMs);
        final board = createTaskBoard(agent: () => s.agent);
        final dispatcher = createTaskDispatcher(board: board, tools: s.agent.listTools);
        final started = await dispatcher.execute('task_start', {
          'title': 'Read',
          'instructions': 'Read.',
        });
        final id = started['id']! as String;
        await board.wait(id);
        final task = (await dispatcher.execute('task_status', {'id': id}))['task']! as Map;
        final reads = (task['calls'] as Map)['reads'] as Map;
        return [task['trouble'], reads['refused'], reads['failed']];
      }

      const a = 'https://a.example/1';
      expect(
        await told([
          [a],
        ], no),
        [null, 1, 0],
      );
      // Another address of the site, at once and later: refused with it, without a question.
      expect(
        await told([
          [a, 'https://a.example/2'],
          ['https://a.example/3'],
        ], no),
        [null, 3, 0],
      );
      // What the policy refuses by itself is not the person's.
      expect(
        await told([
          [a],
          ['http://b.example/'],
        ], no),
        [
          ['failed-lookups'],
          1,
          1,
        ],
      );
      expect(
        await told(
          [
            [a],
          ],
          (_, _, _) => Completer<ToolApprovalDecision>().future,
          timeoutMs: 50,
        ),
        [
          ['failed-lookups'],
          null,
          1,
        ],
      );
    },
  );

  group('off unless asked for', () {
    test('guard: without `ask` an unlisted host is refused as ever and nobody is asked', () async {
      final (s, calls) = await read(
        rounds: [
          ['https://example.com/'],
        ],
        answer: once,
        ask: false,
      );
      expect(s.asked, isEmpty);
      expect(s.web.urls, isEmpty);
      expect(calls.single.said, contains('example.com is not on the allow list'));
      expect(calls.single.said, isNot(contains('nobody')));
    });

    test(
      'guard: with no allow list `ask` means nothing - the policy is the one without it',
      () async {
        expect(resolveEgressPolicy(const EgressPolicy(ask: true)).ask, isFalse);
        expect(resolveEgressPolicy(const EgressPolicy(ask: true, allow: [' '])).ask, isFalse);
        expect(resolveEgressPolicy(const EgressPolicy(allow: ['a.example'])).ask, isFalse);
        expect(
          resolveEgressPolicy(const EgressPolicy(ask: true, allow: ['a.example'])).ask,
          isTrue,
        );
        final (s, _) = await read(
          rounds: [
            ['https://example.com/'],
          ],
          answer: once,
          allow: const [],
        );
        expect(s.asked, isEmpty);
        expect(s.web.seen.single, (url: 'https://example.com/', followRedirects: true));
      },
    );
  });

  group('what is asked about', () {
    test(
      'the question carries the host and the address of the validated URL, not the words',
      () async {
        final (s, calls) = await read(
          rounds: [
            ['HTTPS://WWW.Example.COM:443/a/../pricing?q=1#frag'],
          ],
          answer: once,
        );
        expect(s.asked.single.site!.toJson(), {
          'host': 'www.example.com',
          'url': 'https://www.example.com/pricing?q=1',
        });
        expect(s.asked.single.toolName, 'web_fetch');
        // What is fetched is what was shown.
        expect(s.web.urls, ['https://www.example.com/pricing?q=1']);
        final requested = s.events.whereType<ToolApprovalRequestedEvent>().single.toJson();
        expect(requested['site'], s.asked.single.site!.toJson());
        expect(calls.single.ok, isTrue);
      },
    );

    test('a public address literal can be asked about', () async {
      final (s, _) = await read(
        rounds: [
          ['https://93.184.216.34/x'],
        ],
        answer: once,
      );
      expect(s.asked.single.site!.host, '93.184.216.34');
      expect(s.web.urls, hasLength(1));
    });

    test(
      'guard: what would be refused whatever a person says is refused without a question',
      () async {
        final refused = <({String url, List<String>? allow, bool wide, List<String>? protocols})>[
          for (final url in [
            'https://10.0.0.1/',
            'https://127.0.0.1/',
            'https://169.254.1.1/',
            'https://169.254.169.254/latest/meta-data',
            'https://[::1]/',
            'https://2130706433/',
            'https://localhost/',
            'https://printer.local/',
            'https://intranet/',
            'http://example.com/',
            'ftp://example.com/',
            'https://user:secret@example.com/',
            'https://example.com:8443/',
            'https://evil.example.net/',
            // A host with other signs: kept by "Always" it could be a pattern.
            'https://*.example.com/',
            'https://*.com/',
            'https://a..b/',
            // Non-ASCII names are refused on this side as ever: there is no punycode here.
            'https://bücher.example.com/',
            'https://${'a' * 260}.example.com/',
            'not a url',
          ])
            (url: url, allow: null, wide: false, protocols: null),
          // Also where private networks are allowed.
          (url: 'https://10.0.0.1/', allow: null, wide: true, protocols: null),
          (url: 'https://printer.local/', allow: null, wide: true, protocols: null),
          // Not https, also where the policy permits http.
          (url: 'http://example.com/', allow: null, wide: false, protocols: ['https', 'http']),
        ];
        for (final r in refused) {
          final (s, calls) = await read(
            rounds: [
              [r.url],
            ],
            answer: always,
            deny: const ['*.example.net'],
            allowPrivateNetwork: r.wide,
            protocols: r.protocols,
          );
          expect(s.asked, isEmpty, reason: r.url);
          expect(s.web.urls, isEmpty, reason: r.url);
          expect(calls.single.ok, isFalse, reason: r.url);
          expect(s.kept, isEmpty, reason: r.url);
        }
      },
    );
  });

  group('once, always, no', () {
    test('guard: "Once" is that one call - the next one is asked again', () async {
      final (s, _) = await read(
        rounds: [
          ['https://example.com/a'],
          ['https://example.com/a'],
        ],
        answer: once,
      );
      expect(s.asked, hasLength(2));
      expect(s.web.urls, hasLength(2));
      expect(s.kept, isEmpty);
    });

    test(
      'guard: "Always" is exactly that host, for the agent\'s life, and the app is told',
      () async {
        final s = await setup(
          rounds: [
            ['https://example.com/a'],
            ['https://example.com/b'],
            ['https://www.example.com/'],
            ['https://com/'],
          ],
          answer: (req, n, ctx) => n == 1 ? always(req, n, ctx) : const ToolApprovalDecision.deny(),
        );
        final first = callsOf(await s.run());
        expect(s.asked.map(card), ['example.com', 'www.example.com']);
        expect(s.kept, ['example.com']);
        expect(first.map((c) => c.ok), [true, true, false, false]);
        // Another run of the same agent: still allowed, not asked, the app not told again.
        final again = callsOf(await s.run());
        expect(again.map((c) => c.ok), [true, true, false, false]);
        expect(s.asked.skip(2).map(card), ['www.example.com']);
        expect(s.kept, ['example.com']);
      },
    );

    test('a store of the app\'s that fails takes nothing back', () async {
      for (final FutureOr<void> Function(String) keep in [
        (_) => throw StateError('quota'),
        (_) => Future<void>.error(StateError('quota')),
      ]) {
        final (s, calls) = await read(
          rounds: [
            ['https://example.com/a'],
            ['https://example.com/b'],
          ],
          answer: always,
          onAllowHost: keep,
        );
        expect(s.asked, hasLength(1));
        expect(calls.map((c) => c.ok), [true, true]);
      }
    });

    test('guard: "No" is told to the model and the host is not asked again in that run', () async {
      final s = await setup(
        rounds: [
          ['https://example.com/a'],
          ['https://example.com/b'],
        ],
        answer: (_, _, _) => const ToolApprovalDecision.deny('not that one'),
      );
      final calls = callsOf(await s.run());
      expect(s.asked, hasLength(1));
      expect(s.web.urls, isEmpty);
      expect(
        calls[0].said,
        contains('the person declined example.com: not that one. Do not retry'),
      );
      expect(calls[1].said, contains('already declined example.com in this run'));
      final refused = s.events.whereType<EgressRequestEvent>().toList();
      expect(refused.map((e) => e.allowed), [false, false]);
      // The next run asks again.
      await s.run();
      expect(s.asked, hasLength(2));
    });

    test('guard: after three "No"s a run asks about no more sites', () async {
      final (s, calls) = await read(
        rounds: [
          ['https://a.example/'],
          ['https://b.example/'],
          ['https://c.example/'],
          ['https://d.example/'],
        ],
        answer: no,
      );
      expect(s.asked, hasLength(3));
      expect(calls[3].said, contains('declined 3 sites in this run: no more are asked about'));
      expect(s.web.urls, isEmpty);
    });
  });

  group('who answers', () {
    test('guard: asked in every mode, whatever a rule that allows the tool says', () async {
      for (final mode in ToolApprovalMode.values) {
        final (s, calls) = await read(
          rounds: [
            ['https://example.com/'],
          ],
          answer: once,
          mode: mode,
        );
        expect(s.asked, hasLength(1), reason: '${mode.wire}: one card');
        expect(s.asked.single.site, isNotNull, reason: mode.wire);
        expect(calls.single.ok, isTrue, reason: mode.wire);
      }
      final (ruled, _) = await read(
        rounds: [
          ['https://example.com/'],
        ],
        answer: once,
        rules: const {'web_fetch': ToolPermission.allow},
      );
      expect(ruled.asked.single.site, isNotNull);
    });

    test(
      'guard: an "always allow" of web_fetch answers no site, and a site\'s "Always" grants no tool',
      () async {
        final (s, _) = await read(
          rounds: [
            ['https://$listed/'],
            ['https://example.com/'],
            ['https://$listed/'],
            ['https://other.example/'],
          ],
          answer: always,
          mode: ToolApprovalMode.askAll,
        );
        expect(s.asked.map(card), ['web_fetch', 'example.com', 'other.example']);
        final (other, _) = await read(
          rounds: [
            ['https://example.com/'],
            ['https://$listed/'],
            ['https://example.com/'],
          ],
          answer: (req, n, ctx) => n == 1 ? always(req, n, ctx) : once(req, n, ctx),
          mode: ToolApprovalMode.askAll,
        );
        expect(other.asked.map(card), ['example.com', 'web_fetch', 'web_fetch']);
      },
    );

    test(
      'guard: a rule or a mode that refuses the tool refuses the call, with no question',
      () async {
        final (s, calls) = await read(
          rounds: [
            ['https://example.com/'],
          ],
          answer: once,
          rules: const {'web_fetch': ToolPermission.deny},
        );
        expect(s.asked, isEmpty);
        expect(calls.single.said, contains('blocked by policy'));
        expect(s.web.urls, isEmpty);
      },
    );

    test('guard: with nobody to ask the call is refused and says so', () async {
      final (s, calls) = await read(
        rounds: [
          ['https://example.com/'],
          ['https://example.com/'],
        ],
      );
      expect(
        calls[0].said,
        contains('example.com is not on the allow list, and there is nobody to ask'),
      );
      expect(calls[1].said, contains('nobody to ask'));
      expect(s.web.urls, isEmpty);
    });

    test(
      'guard: the card covers the call that asked; one that waited on it still passes the gate',
      () async {
        const url = 'https://example.com/';
        final (s, calls) = await read(
          rounds: [
            [url, url],
          ],
          answer: once,
          mode: ToolApprovalMode.askAll,
        );
        expect(s.asked.map(card), ['example.com', 'web_fetch']);
        expect([for (final c in calls) c.ok], [true, true]);
      },
    );

    test('one card covers both when web_fetch itself needs consent', () async {
      final (s, calls) = await read(
        rounds: [
          ['https://example.com/'],
        ],
        answer: once,
        mode: ToolApprovalMode.askAll,
      );
      expect(s.asked, hasLength(1));
      expect(s.events.whereType<ToolApprovalRequestedEvent>(), hasLength(1));
      expect(calls.single.ok, isTrue);
    });
  });

  group('several calls at once', () {
    test('guard: calls at once to one address are one question; to two hosts, two', () async {
      final (same, _) = await read(
        rounds: [
          ['https://example.com/a', 'https://example.com/a'],
        ],
        answer: once,
      );
      expect(same.asked, hasLength(1));
      expect(same.web.urls, hasLength(2));
      final (two, _) = await read(
        rounds: [
          ['https://a.example/', 'https://b.example/'],
        ],
        answer: once,
      );
      expect(two.asked.map(card), unorderedEquals(['a.example', 'b.example']));
    });

    test(
      'guard: calls at once to one host: "Always" and "No" answer them all with one question',
      () async {
        final urls = ['https://example.com/a', 'https://example.com/b', 'https://example.com/c'];
        final (yes, _) = await read(rounds: [urls], answer: always);
        expect(yes.asked, hasLength(1));
        expect(yes.web.urls, hasLength(3));
        final (nope, calls) = await read(rounds: [urls], answer: no);
        expect(nope.asked, hasLength(1));
        expect(nope.web.urls, isEmpty);
        expect(calls.map((c) => c.ok), everyElement(isFalse));
      },
    );

    test(
      'guard: "Once" covers only the address shown; another of the host is asked about, one at a time',
      () async {
        final (s, _) = await read(
          rounds: [
            ['https://example.com/shown', 'https://example.com/?data=secret'],
          ],
          answer: (req, n, ctx) => req.site!.url.contains('secret')
              ? const ToolApprovalDecision.deny()
              : once(req, n, ctx),
        );
        expect(s.asked.map((a) => a.site!.url), [
          'https://example.com/shown',
          'https://example.com/?data=secret',
        ]);
        expect(s.open().most, 1, reason: 'never two cards of one host');
        expect(s.web.urls, ['https://example.com/shown']);
      },
    );

    test(
      'guard: a call waiting on another\'s question still passes the tool\'s own consent',
      () async {
        final (s, _) = await read(
          rounds: [
            ['https://example.com/a', 'https://example.com/b'],
          ],
          answer: always,
          mode: ToolApprovalMode.askAll,
        );
        expect(s.asked.map((a) => a.site != null ? 'site' : (a.input as Map)['url']), [
          'site',
          'https://example.com/b',
        ]);
      },
    );

    test(
      'a question nobody answers in time refuses the calls waiting on it; a later one asks again',
      () async {
        final (s, calls) = await read(
          rounds: [
            ['https://example.com/a', 'https://example.com/b'],
            ['https://example.com/a'],
          ],
          answer: (req, n, ctx) =>
              n == 1 ? Completer<ToolApprovalDecision>().future : once(req, n, ctx),
          timeoutMs: 40,
        );
        expect(s.asked, hasLength(2));
        expect(calls[0].said, contains('got no answer: no approval decision within 40 ms'));
        expect(calls[1].said, contains('got no answer'));
        expect(calls[2].ok, isTrue);
      },
    );

    test('guard: stopping the run ends an open question and the calls waiting on it', () async {
      final stop = AbortController();
      final reasons = <Object?>[];
      final s = await setup(
        rounds: [
          ['https://example.com/a', 'https://example.com/b'],
        ],
        answer: (req, n, ctx) {
          Timer(const Duration(milliseconds: 10), stop.abort);
          final done = Completer<ToolApprovalDecision>();
          ctx.signal.addListener(() {
            reasons.add(ctx.signal.reason);
            done.complete(const ToolApprovalDecision.deny());
          });
          return done.future;
        },
      );
      final result = await s.run(stop.signal).timeout(const Duration(seconds: 10));
      expect(result.stopped, isTrue);
      expect(s.asked, hasLength(1));
      expect(s.web.urls, isEmpty);
      expect(reasons.single, isA<AbortError>());
    });
  });

  group('redirects and the granted request', () {
    test('guard: with `ask` a transport is never told to follow a redirect by itself', () async {
      final (s, _) = await read(
        rounds: [
          ['https://example.com/'],
          ['https://$listed/'],
        ],
        answer: once,
        followRedirects: true,
      );
      expect(s.web.seen.map((r) => r.followRedirects), [false, false]);
      // Without it the option still does what it did.
      final plain = Web();
      await createGuardedFetch(
        EgressPolicy(allow: const [listed], followRedirects: true, fetch: plain.fetch),
      )('https://$listed/');
      expect(plain.seen.single.followRedirects, isTrue);
    });

    test('guard: on the web `ask` follows none', () {
      expect(egressFollowsRedirects(true, pins: false, ask: true), isFalse);
      expect(egressFollowsRedirects(null, pins: false, ask: true), isFalse);
      expect(egressFollowsRedirects(true, pins: false, ask: false), isTrue);
      expect(egressFollowsRedirects(null, pins: true, ask: true), isTrue);
      expect(egressFollowsRedirects(false, pins: true, ask: true), isFalse);
    });

    test(
      'guard: a redirect to a site nobody was asked about is refused before it is requested',
      () async {
        for (final url in ['https://example.com/', 'https://$listed/']) {
          final (s, calls) = await read(
            rounds: [
              [url],
            ],
            answer: once,
            respond: (u) =>
                u.host == 'elsewhere.example' ? null : redirect(u, 'https://elsewhere.example/'),
          );
          expect(s.web.urls, [url]);
          expect(calls.single.ok, isFalse);
          expect(calls.single.said, contains('elsewhere.example is not on the allow list'));
        }
      },
    );

    test('a redirect within the allowed site, or to a listed one, is followed', () async {
      final (s, calls) = await read(
        rounds: [
          ['https://example.com/a'],
        ],
        answer: once,
        respond: (u) => switch ('$u') {
          'https://example.com/a' => redirect(u, '/b'),
          'https://example.com/b' => redirect(u, 'https://$listed/c'),
          _ => null,
        },
      );
      expect(s.web.urls, ['https://example.com/a', 'https://example.com/b', 'https://$listed/c']);
      expect(calls.single.ok, isTrue);
    });

    test('guard: an answer that came from a site nobody was asked about is withheld', () async {
      final (s, calls) = await read(
        rounds: [
          ['https://example.com/'],
        ],
        answer: once,
        respond: (_) => page('https://elsewhere.example/', 'followed'),
      );
      expect(calls.single.ok, isFalse);
      expect(calls.single.said, contains('elsewhere.example is not on the allow list'));
      expect(s.web.urls, ['https://example.com/']);
    });

    test(
      'guard: the request a person allowed reaches public https only, whatever the policy says',
      () async {
        final (inside, a) = await read(
          rounds: [
            ['https://example.com/'],
          ],
          answer: once,
          allow: const [listed, '10.0.0.1'],
          allowPrivateNetwork: true,
          respond: (u) => u.host == '10.0.0.1' ? null : redirect(u, 'https://10.0.0.1/'),
        );
        expect(a.single.said, contains('non-public address'));
        expect(inside.web.urls, ['https://example.com/']);
        final (plain, b) = await read(
          rounds: [
            ['https://example.com/'],
          ],
          answer: once,
          protocols: const ['https', 'http'],
          respond: (u) => u.scheme == 'http' ? null : redirect(u, 'http://$listed/'),
        );
        expect(b.single.ok, isFalse);
        expect(plain.web.urls, ['https://example.com/']);
      },
    );

    test(
      'guard: an allowed site that resolves to a private address is refused at the connect',
      () async {
        // The built-in transport: nothing is connected to.
        final server = await serve(
          reading([
            ['https://example.com/'],
          ]),
        );
        final agent = await createAgent(
          AgentConfig(
            model: spec(server),
            planning: false,
            synthesize: false,
            logLevel: 'silent',
            egress: EgressPolicy(
              allow: const [listed],
              ask: true,
              allowPrivateNetwork: true,
              lookup: (_) async => const [ResolvedAddress('127.0.0.1', 4)],
            ),
            toolApproval: ToolApprovalConfig(
              onRequest: (_, _) => const ToolApprovalDecision.allow(),
            ),
          ),
        );
        final calls = callsOf(await agent.run('read'));
        expect(calls.single.said, contains('non-public address'));
      },
    );

    test('guard: a tool run outside the gate asks nobody and refuses', () async {
      final web = Web();
      final tool = createWebFetchTool(
        policy: EgressPolicy(allow: const [listed], ask: true, fetch: web.fetch),
      );
      await expectLater(
        () async =>
            tool.execute!({'url': 'https://example.com/'}, ToolCallOptions(toolCallId: 'c')),
        throwsA(isA<EgressError>().having((e) => e.code, 'code', 'not-allowed-host')),
      );
      // A verdict for another address grants nothing.
      final options = ToolCallOptions(toolCallId: 'c');
      markSiteVerdict(
        options,
        const SiteVerdict.granted(EgressSite(host: 'example.com', url: 'https://example.com/a')),
      );
      await expectLater(
        () async => tool.execute!({'url': 'https://example.com/b'}, options),
        throwsA(isA<EgressError>().having((e) => e.code, 'code', 'not-allowed-host')),
      );
      expect(web.urls, isEmpty);
    });

    test('the model is told the person is asked, only when there is somebody to ask about', () {
      String describe(EgressPolicy p) => createWebFetchTool(policy: p).description!;
      expect(
        describe(const EgressPolicy(allow: [listed], ask: true)),
        contains('the person is asked about another'),
      );
      expect(describe(const EgressPolicy(allow: [listed])), isNot(contains('person is asked')));
      expect(describe(const EgressPolicy(ask: true)), isNot(contains('person is asked')));
    });
  });

  group("the run's other hands", () {
    test(
      'guard: a helper asks through the same gate, marked, and a "No" holds for it too',
      () async {
        final web = Web();
        final asked = <ToolApprovalRequest>[];
        final server = await serve((req) {
          if (stageOf(req) != 'executor') return const ScriptedReply(text: 'Done.');
          final round = _rounds(req);
          if (userOf(req).contains('[[helper]]')) {
            final rounds = ['https://example.com/h', 'https://helper.example/'];
            return round < rounds.length
                ? _calls([rounds[round]])
                : const ScriptedReply(text: 'Read.');
          }
          if (round == 0) return _calls(['https://example.com/']);
          if (round == 1) {
            return const ScriptedReply(
              toolCalls: [
                (
                  name: 'spawn_subagent',
                  args: {
                    'task': '[[helper]] read',
                    'tools': ['web_fetch'],
                  },
                ),
              ],
            );
          }
          return const ScriptedReply(text: 'Read.');
        });
        final agent = await createAgent(
          AgentConfig(
            model: spec(server),
            planning: false,
            synthesize: false,
            logLevel: 'silent',
            subagents: const SubagentsConfig(dynamic: true),
            egress: EgressPolicy(allow: const [listed], ask: true, fetch: web.fetch),
            toolApproval: ToolApprovalConfig(
              onRequest: (req, _) {
                asked.add(req);
                return req.site?.host == 'helper.example'
                    ? const ToolApprovalDecision.allow()
                    : const ToolApprovalDecision.deny();
              },
            ),
          ),
        );
        final events = <AgentEvent>[];
        await agent.run('read', RunOptions(onEvent: events.add));
        expect(asked.map((a) => (card(a), a.subagent?.depth)), [
          ('example.com', null),
          ('helper.example', 1),
        ]);
        expect(web.urls, ['https://helper.example/']);
        final relayed = events
            .whereType<SubagentEventEvent>()
            .map((e) => e.event)
            .whereType<ToolApprovalRequestedEvent>()
            .single;
        expect(relayed.site!.host, 'helper.example');
      },
    );

    test(
      'guard: a subagent\'s host tool is asked about by the parent, once, and keeps the "No"',
      () async {
        final web = Web();
        final asked = <ToolApprovalRequest>[];
        final childAsked = <ToolApprovalRequest>[];
        final policy = EgressPolicy(allow: const [listed], ask: true, fetch: web.fetch);
        final child = await serve(
          reading([
            ['https://example.com/c'],
            ['https://child.example/'],
          ]),
        );
        final parent = await serve((req) {
          if (stageOf(req) != 'executor') return const ScriptedReply(text: 'Done.');
          return switch (_rounds(req)) {
            0 => _calls(['https://example.com/']),
            1 => const ScriptedReply(
              toolCalls: [
                (name: 'research', args: {'task': 'look it up'}),
              ],
            ),
            _ => const ScriptedReply(text: 'Delegated.'),
          };
        });
        final agent = await createAgent(
          AgentConfig(
            model: spec(parent),
            planning: false,
            synthesize: false,
            logLevel: 'silent',
            egress: policy,
            tools: {
              'research': createSubagentTool(
                SubagentToolOptions(
                  name: 'research',
                  description: 'Research',
                  config: AgentConfig(
                    model: spec(child),
                    planning: false,
                    synthesize: false,
                    logLevel: 'silent',
                    // A handler of the child's own is not asked about a host tool.
                    toolApproval: ToolApprovalConfig(
                      onRequest: (req, _) {
                        childAsked.add(req);
                        return const ToolApprovalDecision.allow();
                      },
                    ),
                  ),
                  tools: {'web_fetch': createWebFetchTool(policy: policy)},
                ),
              ),
            },
            toolApproval: ToolApprovalConfig(
              mode: ToolApprovalMode.askAll,
              onRequest: (req, _) {
                asked.add(req);
                return req.site?.host == 'example.com'
                    ? const ToolApprovalDecision.deny()
                    : const ToolApprovalDecision.allow();
              },
            ),
          ),
        );
        await agent.run('read');
        expect(asked.map(card), ['example.com', 'research', 'child.example']);
        expect(childAsked, isEmpty);
        expect(web.urls, ['https://child.example/']);
      },
    );

    test('guard: a subagent\'s own web_fetch keeps the run\'s "No"', () async {
      final web = Web();
      final childAsked = <ToolApprovalRequest>[];
      final policy = EgressPolicy(allow: const [listed], ask: true, fetch: web.fetch);
      final child = await serve(
        reading([
          ['https://example.com/c'],
        ]),
      );
      final parent = await serve((req) {
        if (stageOf(req) != 'executor') return const ScriptedReply(text: 'Done.');
        return switch (_rounds(req)) {
          0 => _calls(['https://example.com/']),
          1 => const ScriptedReply(
            toolCalls: [
              (name: 'research', args: {'task': 'look it up'}),
            ],
          ),
          _ => const ScriptedReply(text: 'Delegated.'),
        };
      });
      final agent = await createAgent(
        AgentConfig(
          model: spec(parent),
          planning: false,
          synthesize: false,
          logLevel: 'silent',
          egress: policy,
          tools: {
            'research': createSubagentTool(
              SubagentToolOptions(
                name: 'research',
                description: 'Research',
                config: AgentConfig(
                  model: spec(child),
                  planning: false,
                  synthesize: false,
                  logLevel: 'silent',
                  egress: policy,
                  toolApproval: ToolApprovalConfig(
                    onRequest: (req, _) {
                      childAsked.add(req);
                      return const ToolApprovalDecision.allow();
                    },
                  ),
                ),
              ),
            ),
          },
          toolApproval: ToolApprovalConfig(
            onRequest: (req, _) => req.site == null
                ? const ToolApprovalDecision.allow()
                : const ToolApprovalDecision.deny(),
          ),
        ),
      );
      await agent.run('read');
      expect(childAsked, isEmpty);
      expect(web.urls, isEmpty);
      expect(toolResults(toolRound(child.requests)).single, contains('already declined'));
    });

    test('guard: a subagent with a web_fetch of its own and nobody to ask is refused', () async {
      final web = Web();
      final asked = <ToolApprovalRequest>[];
      final child = await serve(
        reading([
          ['https://child.example/'],
        ]),
      );
      final parent = await serve((req) {
        if (stageOf(req) != 'executor' || _rounds(req) > 0) {
          return const ScriptedReply(text: 'Done.');
        }
        return const ScriptedReply(
          toolCalls: [
            (name: 'research', args: {'task': 'look it up'}),
          ],
        );
      });
      final agent = await createAgent(
        AgentConfig(
          model: spec(parent),
          planning: false,
          synthesize: false,
          logLevel: 'silent',
          tools: {
            'research': createSubagentTool(
              SubagentToolOptions(
                name: 'research',
                description: 'Research',
                config: AgentConfig(
                  model: spec(child),
                  planning: false,
                  synthesize: false,
                  logLevel: 'silent',
                  egress: EgressPolicy(allow: const [listed], ask: true, fetch: web.fetch),
                ),
              ),
            ),
          },
          toolApproval: ToolApprovalConfig(
            onRequest: (req, _) {
              asked.add(req);
              return const ToolApprovalDecision.allow();
            },
          ),
        ),
      );
      await agent.run('read');
      expect(asked, isEmpty);
      expect(web.urls, isEmpty);
      expect(toolResults(toolRound(child.requests)).single, contains('nobody to ask'));
    });
  });

  group('the whole loop', () {
    test(
      'integration: a scripted model is asked about a site - Once, then Always, then No',
      () async {
        final (s, calls) = await read(
          rounds: [
            ['https://once.example/pricing'],
            ['https://always.example/'],
            ['https://no.example/'],
          ],
          answer: (req, _, _) => req.site!.host == 'no.example'
              ? const ToolApprovalDecision.deny()
              : ToolApprovalDecision.allow(remember: req.site!.host == 'always.example'),
        );
        expect(calls.map((c) => (c.ok, c.url)), [
          (true, 'https://once.example/pricing'),
          (true, 'https://always.example/'),
          (false, 'https://no.example/'),
        ]);
        expect(calls[0].said, 'page of https://once.example/pricing');
        expect(calls[2].said, contains('the person declined no.example'));
        expect(s.kept, ['always.example']);
        expect(s.web.urls, ['https://once.example/pricing', 'https://always.example/']);
        expect(
          s.events.whereType<ToolApprovalResolvedEvent>().map((e) => (e.approved, e.automatic)),
          [(true, false), (true, false), (false, false)],
        );
        // The model read each answer in its next round.
        expect(
          toolResults(toolRound(s.server.requests)).last,
          contains('the person declined no.example'),
        );
      },
    );
  });
}
