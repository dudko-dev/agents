// MCP Apps (`mcp/apps.ts`, the apps part of `mcp/http.ts`, `app-sampling.ts` and the agent's
// `approveAppToolCall` / `sampleForApp`, ported) against the REAL test MCP server the TypeScript
// cores use (`packages/test-servers`, `appTools: true`: the travel app). Every guard of the
// extension's data side: the tool's link to its app and who may call it, the resource read only
// from the server that declared it and checked (MIME type, size, URI), the CSP's origins and
// nothing else, what of a result an app is given, the app's tool calls through the consent gate
// with a grant of the app's own, an app's completion request checked, rate-limited and asked. Each
// guard has a mutation check (README, "MCP").

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

import 'helpers/mcp_servers.dart';
import 'helpers/scripted_openai.dart';

Future<Object?> callTool(
  ConnectedMcp c,
  String key,
  ToolCallOptions o, [
  Map<String, Object?>? a,
]) => Future.sync(() => c.tools[key]!.execute!(a ?? const {}, o));

void main() {
  group('the rules (guard)', () {
    test('a ui:// URI, who may call, the MIME type, origins and nothing else', () {
      expect(isMcpAppUri('ui://travel/results.html'), isTrue);
      for (final bad in ['https://x/y', 'ui://', 'ui://a\nb', 'ui://${'a' * 2100}', 42]) {
        expect(isMcpAppUri(bad), isFalse, reason: '$bad');
      }
      expect(
        mcpAppToolMeta({
          '_meta': {
            'ui': {
              'resourceUri': 'ui://a/b.html',
              'visibility': ['app', 'bogus'],
            },
          },
        }).visibility,
        ['app'],
      );
      expect(
        mcpAppToolMeta({
          '_meta': {'ui/resourceUri': 'ui://old/x.html'},
        }).resourceUri,
        'ui://old/x.html',
      );
      expect(
        mcpAppToolMeta({
          '_meta': {
            'ui': {'resourceUri': 'https://evil.example/app.html'},
          },
        }).refusedUri,
        'https://evil.example/app.html',
      );
      expect(isMcpAppMimeType('text/html;profile=mcp-app'), isTrue);
      expect(isMcpAppMimeType('TEXT/HTML; charset=utf-8; profile="mcp-app"'), isTrue);
      expect(isMcpAppMimeType('text/html'), isFalse);
      expect(isMcpAppMimeType('text/plain;profile=mcp-app'), isFalse);
      expect(isMcpAppMimeType('text/html;profile=mcp-app;x=1'), isFalse);
      expect(mcpAppOrigin('https://api.example.com'), 'https://api.example.com');
      expect(mcpAppOrigin('https://*.example.com'), 'https://*.example.com');
      expect(mcpAppOrigin('http://127.0.0.1:8080'), 'http://127.0.0.1:8080');
      for (final bad in [
        'https://*.com',
        "'unsafe-eval'",
        'https://a.example/path',
        'http://evil.example',
        'https://a.example; script-src *',
        '*',
        'data:',
      ]) {
        expect(mcpAppOrigin(bad), isNull, reason: bad);
      }
      final csp = mcpAppCspOf({
        'connectDomains': ['https://api.example.com', "'unsafe-inline'"],
        'resourceDomains': List.generate(40, (i) => 'https://cdn$i.example.com'),
      });
      expect(csp.csp.connectDomains, ['https://api.example.com']);
      expect(csp.csp.resourceDomains, hasLength(mcpAppMaxDomains));
      expect(csp.refused, contains("'unsafe-inline'"));
      expect(mcpAppPermissionsOf({'camera': {}, 'microphone': true, 'usb': {}}), {'camera'});
      expect(mcpAppsModeOf(false, true), 'declined');
      expect(mcpAppsModeOf(null, true), 'on');
      expect(mcpAppsModeOf(null, null), 'off');
    });

    test('the resource: that URI, that type, within the cap; a result handed whole or not', () {
      Map<String, Object?> answer(Map<String, Object?> e) => {
        'contents': [e],
      };
      const uri = 'ui://t/a.html';
      final ok = mcpAppResourceOf(
        's',
        uri,
        answer({'uri': uri, 'mimeType': mcpAppMimeType, 'text': '<p>hi</p>'}),
      );
      expect(ok.html, '<p>hi</p>');
      expect(
        mcpAppResourceOf(
          's',
          uri,
          answer({'uri': uri, 'mimeType': mcpAppMimeType, 'blob': base64.encode(utf8.encode('é'))}),
        ).html,
        'é',
      );
      Matcher refused(String text) =>
          throwsA(isA<McpAppResourceError>().having((e) => e.message, 'm', contains(text)));
      expect(
        () => mcpAppResourceOf(
          's',
          uri,
          answer({'uri': 'ui://other', 'mimeType': mcpAppMimeType, 'text': ''}),
        ),
        refused('does not contain'),
      );
      expect(
        () => mcpAppResourceOf('s', uri, answer({'uri': uri, 'mimeType': 'text/html', 'text': ''})),
        refused('is not an MCP App'),
      );
      expect(
        () => mcpAppResourceOf(
          's',
          uri,
          answer({'uri': uri, 'mimeType': mcpAppMimeType, 'text': 'x' * 11}),
          10,
        ),
        refused('larger than'),
      );
      expect(
        () => mcpAppResourceOf(
          's',
          uri,
          answer({'uri': uri, 'mimeType': mcpAppMimeType, 'blob': '%%%'}),
        ),
        refused('not base64'),
      );
      expect(mcpAppToolResultOf({'content': [], 'secret': 1}), {'content': []});
      expect(
        mcpAppToolResultOf({
          'content': ['x' * 100],
        }, 50),
        isNull,
      );
      expect(
        () => mcpAppDownloadOf(uri, answer({'uri': uri, 'text': 'x' * 11}), 10),
        refused('larger than 10 bytes'),
      );
    });

    test('an app\'s completion request: checked, its tools refused, its rate kept', () {
      ({
        List<AppSamplingMessage> messages,
        String? systemPrompt,
        int maxTokens,
        int requestedMaxTokens,
        double? temperature,
      })
      check(Object? p) => appSamplingRequestOf(p, maxTokens: 100, maxInputChars: 50, images: false);
      final ok = check({
        'messages': [
          {
            'role': 'user',
            'content': {'type': 'text', 'text': 'Hi​ there'},
          },
        ],
        'maxTokens': 500,
        'systemPrompt': 'Be brief',
      });
      expect(ok.messages.single.text, 'Hi there');
      expect(ok.maxTokens, 100);
      expect(ok.requestedMaxTokens, 500);
      Matcher code(String c) => throwsA(isA<AppSamplingError>().having((e) => e.code, 'code', c));
      final msg = [
        {
          'role': 'user',
          'content': {'type': 'text', 'text': 'x'},
        },
      ];
      expect(
        () => check({
          'messages': msg,
          'maxTokens': 1,
          'tools': [{}],
        }),
        code('unsupported'),
      );
      expect(() => check({'messages': msg}), code('invalid'));
      expect(() => check({'messages': msg, 'maxTokens': 1, 'temperature': 3}), code('invalid'));
      expect(
        () => check({
          'messages': [
            {
              'role': 'user',
              'content': {'type': 'image', 'mimeType': 'image/png', 'data': 'AA=='},
            },
          ],
          'maxTokens': 1,
        }),
        code('unsupported'),
      );
      expect(
        () => check({
          'messages': [
            {
              'role': 'user',
              'content': {'type': 'text', 'text': 'y' * 60},
            },
          ],
          'maxTokens': 1,
        }),
        code('invalid'),
      );
      final limiter = AppSamplingLimiter(2, 3);
      expect(limiter.take('a', 0), isNull);
      expect(limiter.take('a', 1), isNull);
      expect(limiter.take('a', 2), 'minute');
      expect(limiter.take('a', 61000), isNull);
      expect(limiter.take('a', 200000), 'total');
      expect(appSamplingRpcCodes['denied'], -1);
    });
  });

  group('against the test server (appTools)', () {
    late LocalMcp mcp;
    setUpAll(() async => mcp = await LocalMcp.start({'appTools': true}));
    tearDownAll(() => mcp.close());

    test('off: nothing declared, every tool mounted - the wire as before', () async {
      final c = await connectMcpHttp({'travel': McpHttpServerConfig(url: mcp.url)});
      addTearDown(c.close);
      expect(c.apps, isNull);
      expect(c.tools.keys, contains('travel__flights_refresh'));
      final caps = ((await mcp.state())['initializeCapabilities'] as List).last as Map;
      expect(caps['extensions'], isNull);
    });

    test(
      'on: declared, app-only tools for the app, an mcp.app event, the app read and called',
      () async {
        final c = await connectMcpHttp({
          'travel': McpHttpServerConfig(url: mcp.url),
        }, const ConnectMcpOptions(apps: true));
        addTearDown(c.close);
        final caps = ((await mcp.state())['initializeCapabilities'] as List).last as Map;
        expect((caps['extensions'] as Map)[mcpAppsExtension], {
          'mimeTypes': [mcpAppMimeType],
        });
        expect(c.tools.keys, isNot(contains('travel__flights_refresh')));
        expect(c.tools.keys, containsAll(['travel__flights_search', 'travel__flights_book']));
        final refresh = c.listed.firstWhere((t) => t.name == 'flights.refresh');
        expect(refresh.mounted, isFalse);
        expect(refresh.appCallable, isTrue);
        expect(c.listed.firstWhere((t) => t.name == 'flights.admin').appCallable, isFalse);
        final events = <AgentEvent>[];
        await callTool(
          c,
          'travel__flights_search',
          ToolCallOptions(
            toolCallId: 't',
            agentRun: ToolRunContext(
              emit: events.add,
              addUsage: (_, [_]) {},
              approve: (_, _, _, [_]) async {},
            ),
          ),
          {'from': 'LIS', 'to': 'SFO', 'date': '2026-12-24'},
        );
        final app = events.single.toJson();
        expect(app['type'], 'mcp.app');
        expect(app['server'], 'travel');
        expect(app['resourceUri'], 'ui://travel/results.html');
        expect(app['result'], isA<Map<String, Object?>>());
        expect(jsonEncode(app), isNot(contains('<html')));
        final apps = c.apps!;
        final res = await apps.readUiResource('travel', 'ui://travel/results.html');
        expect(res.html, contains('<'));
        expect(
          identical(await apps.readUiResource('travel', 'ui://travel/results.html'), res),
          isTrue,
        );
        await expectLater(
          apps.readUiResource('travel', 'ui://travel/not-declared.html'),
          throwsStateError,
        );
        await expectLater(
          apps.readUiResource('travel', 'ui://travel/bad.html'),
          throwsA(isA<McpAppResourceError>()),
        );
        expect(apps.appTool('travel', 'flights.admin'), isNull);
        final hold = apps.appTool('travel', 'flights.hold')!;
        expect(hold.serverId, startsWith('mcp-server-'));
        final out = await apps.callAppTool('travel', 'flights.hold', {'flight': 'SL 418'});
        expect(out['content'], isA<List<Object?>>());
        await expectLater(apps.callAppTool('travel', 'flights.admin', {}), throwsStateError);
        expect([
          for (final call in (await mcp.state())['calls'] as List) (call as Map)['name'],
        ], isNot(contains('flights.admin')));
      },
    );

    test('declined for this server: app-only tools are not mounted, nothing declared', () async {
      final c = await connectMcpHttp({
        'travel': McpHttpServerConfig(url: mcp.url, apps: false),
      }, const ConnectMcpOptions(apps: true));
      addTearDown(c.close);
      expect(c.tools.keys, isNot(contains('travel__flights_refresh')));
      expect(c.tools.keys, contains('travel__flights_search'));
      final caps = ((await mcp.state())['initializeCapabilities'] as List).last as Map;
      expect(caps['extensions'], isNull);
      expect(c.apps, isNull);
    });

    test('a server whose apps were declined is never read for an app', () async {
      final c = await connectMcpHttp({
        'travel': McpHttpServerConfig(url: mcp.url),
        'other': McpHttpServerConfig(url: mcp.url, apps: false),
      }, const ConnectMcpOptions(apps: true));
      addTearDown(c.close);
      await expectLater(
        c.apps!.readResource('other', 'ui://travel/results.html'),
        throwsA(isA<StateError>().having((e) => e.message, 'm', contains('MCP Apps are off'))),
      );
    });

    test('a resource that misbehaves is refused', () async {
      await mcp.send({
        'cmd': 'set',
        'key': 'appFaults',
        'value': {'mime': 'text/html'},
      });
      addTearDown(
        () => mcp.send({
          'cmd': 'set',
          'key': 'appFaults',
          'value': {'mime': null},
        }),
      );
      final c = await connectMcpHttp({
        'travel': McpHttpServerConfig(url: mcp.url),
      }, const ConnectMcpOptions(apps: true));
      addTearDown(c.close);
      await expectLater(
        c.apps!.readUiResource('travel', 'ui://travel/results.html'),
        throwsA(isA<McpAppResourceError>()),
      );
    });
  });

  group('the agent (guard: the app asks, the person decides)', () {
    late LocalOpenAI model;
    setUp(() async {
      model = await startLocalOpenAI((_) => const ScriptedReply(text: 'Lisbon.'));
    });
    tearDown(() => model.close());

    Future<Agent> agent({ToolApprovalConfig? approval, AppSamplingSettings? sampling}) =>
        createAgent(
          AgentConfig(
            model: ProviderModelSpec(
              providerType: 'openai-compatible',
              baseURL: model.baseURL,
              model: 'scripted',
              apiKey: 'not-a-real-key',
            ),
            logLevel: 'silent',
            toolApproval: approval,
            appSampling: sampling,
          ),
        );
    const call = AppToolCallRequest(
      tool: 'travel__flights_book',
      toolName: 'flights.book',
      server: 'travel',
      resourceUri: 'ui://travel/results.html',
      input: {'flight': 'SL 418'},
      readOnly: false,
      serverId: 'conn-1',
    );

    test(
      'an app\'s call through the gate, said to be the app\'s; "always" kept for that app only',
      () async {
        final asked = <ToolApprovalRequest>[];
        final a = await agent(
          approval: ToolApprovalConfig(
            mode: ToolApprovalMode.askAll,
            onRequest: (req, _) {
              asked.add(req);
              return const ToolApprovalDecision.allow(remember: true);
            },
          ),
        );
        final events = <AgentEvent>[];
        await a.approveAppToolCall(call, onEvent: events.add);
        expect(asked.single.app, (
          server: 'travel',
          tool: 'flights.book',
          resourceUri: 'ui://travel/results.html',
        ));
        expect(events.first.toJson()['app'], containsPair('server', 'travel'));
        await a.approveAppToolCall(call);
        expect(asked, hasLength(1));
        // Another connection under the same name inherits nothing.
        await a.approveAppToolCall(
          const AppToolCallRequest(
            tool: 'travel__flights_book',
            toolName: 'flights.book',
            server: 'travel',
            resourceUri: 'ui://travel/results.html',
            input: {},
            readOnly: false,
            serverId: 'conn-2',
          ),
        );
        expect(asked, hasLength(2));
        final denied = await agent(
          approval: const ToolApprovalConfig(rules: {'travel__*': ToolPermission.deny}),
        );
        await expectLater(denied.approveAppToolCall(call), throwsA(isA<ToolDeniedError>()));
        // The model's "always allow" is not the app's.
        expect(
          appGrantKey(call),
          isNot(
            appGrantKey(
              const AppToolCallRequest(
                tool: 'travel__flights_book',
                toolName: 'flights.book',
                server: 'travel',
                resourceUri: 'ui://travel/other.html',
                input: {},
                readOnly: false,
                serverId: 'conn-1',
              ),
            ),
          ),
        );
      },
    );

    test('an app\'s completion: asked with what the model gets, sent only on a yes', () async {
      final a = await agent(sampling: const AppSamplingSettings(maxRequestsPerMinute: 2));
      final params = {
        'messages': [
          {
            'role': 'user',
            'content': {'type': 'text', 'text': 'Where is the flight going?'},
          },
        ],
        'maxTokens': 50,
      };
      final shown = <AppSamplingView>[];
      final events = <AgentEvent>[];
      final r = await a.sampleForApp(
        server: 'travel',
        resourceUri: 'ui://travel/results.html',
        params: params,
        approve: (view, _) {
          shown.add(view);
          return true;
        },
        onEvent: events.add,
      );
      expect(shown.single.messages.single.text, 'Where is the flight going?');
      expect((r['content'] as Map)['text'], 'Lisbon.');
      expect(r['stopReason'], 'endTurn');
      expect(events.single.toJson()['phase'], 'app');
      final before = model.requests.length;
      await expectLater(
        a.sampleForApp(
          server: 'travel',
          resourceUri: 'ui://travel/results.html',
          params: params,
          approve: (_, _) => false,
        ),
        throwsA(isA<AppSamplingError>().having((e) => e.rpcCode, 'rpc', -1)),
      );
      expect(model.requests.length, before);
      await expectLater(
        a.sampleForApp(
          server: 'travel',
          resourceUri: 'ui://travel/results.html',
          params: params,
          approve: (_, _) => true,
        ),
        throwsA(isA<AppSamplingError>().having((e) => e.code, 'code', 'rate-limited')),
      );
      final off = await agent(sampling: const AppSamplingSettings.off());
      await expectLater(
        off.sampleForApp(
          server: 'travel',
          resourceUri: 'ui://travel/results.html',
          params: params,
          approve: (_, _) => true,
        ),
        throwsA(isA<AppSamplingError>().having((e) => e.code, 'code', 'disabled')),
      );
    });
  });
}
