// The person's MCP servers (`McpServers`) against the REAL test servers (`packages/test-servers`,
// started through the Dart core's helper): headers and OAuth tokens in the vault and BOUND to the
// server's address, the OAuth round trip through a browser (here a stand-in that plays the
// person), a rule per tool, a server switched off, removed (its secrets with it), and a server's
// question waiting in the queue for the chat's card. A security boundary: each guard has a test
// here and a mutation check.

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'helpers/mcp_servers.dart';

const _redirect = 'dudkoagent://oauth/callback';

/// The least of a 2025 MCP server: a session per `initialize`, one tool; which were ended.
class _Sessions {
  var made = 0;
  final ended = <String>{};

  late final client = MockClient((req) async {
    if (req.method == 'DELETE') {
      ended.add(req.headers['mcp-session-id']!);
      return http.Response('', 200);
    }
    if (req.method != 'POST') return http.Response('', 405);
    final message = jsonDecode(req.body) as Map;
    if (message['id'] == null) return http.Response('', 202);
    final first = message['method'] == 'initialize';
    return http.Response(
      jsonEncode({
        'jsonrpc': '2.0',
        'id': message['id'],
        'result': first
            ? {
                'protocolVersion': '2025-06-18',
                'capabilities': {'tools': <String, Object?>{}},
                'serverInfo': {'name': 'sessions', 'version': '1'},
              }
            : {
                'tools': [
                  {
                    'name': 'look',
                    'inputSchema': {'type': 'object'},
                  },
                ],
              },
      }),
      200,
      headers: {'content-type': 'application/json', if (first) 'mcp-session-id': 's${++made}'},
    );
  });
}

void main() {
  test('a server that was down is tried again by itself, and at once when asked', () async {
    final server = _Sessions();
    var up = false;
    var tries = 0;
    final client = MockClient((r) async {
      if (!up) {
        tries++;
        throw http.ClientException('connection refused');
      }
      final again = http.Request(r.method, r.url)
        ..headers.addAll(r.headers)
        ..bodyBytes = r.bodyBytes;
      return http.Response.fromStream(await server.client.send(again));
    });
    McpServers make(List<Duration> waits) => McpServers(
      vault: MemoryVaultForTests(),
      redirectUrl: _redirect,
      httpClient: client,
      retryAfter: waits,
    );
    final own = make(const [Duration(milliseconds: 20)]);
    await own.add(McpServerSpec(name: 'x', url: 'https://mcp.invalid/mcp'));
    expect(own.server('x')!.status, McpServerStatus.error);
    up = true;
    for (var i = 0; i < 100 && own.server('x')!.status != McpServerStatus.connected; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 20));
    }
    expect(own.tools.keys, ['x__look'], reason: own.server('x')!.error);
    own.dispose();

    up = false;
    final asked = make(const []);
    await asked.add(McpServerSpec(name: 'x', url: 'https://mcp.invalid/mcp'));
    final before = tries;
    await Future<void>.delayed(const Duration(milliseconds: 60));
    expect(tries, before, reason: 'no waits given: nothing on its own');
    up = true;
    await asked.retryFailed();
    expect(asked.server('x')!.status, McpServerStatus.connected);
    // Switched off: never tried.
    await asked.setEnabled('x', false);
    await asked.retryFailed();
    expect(asked.server('x')!.status, McpServerStatus.off);
    asked.dispose();
  });

  test('two connects of one server at once keep one connection and end the other', () async {
    final server = _Sessions();
    final m = McpServers(
      vault: MemoryVaultForTests(),
      redirectUrl: _redirect,
      httpClient: server.client,
    );
    await m.add(McpServerSpec(name: 'x', url: 'https://mcp.invalid/mcp'));
    expect(m.server('x')!.status, McpServerStatus.connected, reason: m.server('x')!.error);
    await Future.wait([m.reconnect('x'), m.reconnect('x')]);
    expect(server.made, 3);
    // The first one, and whichever of the two lost its place: one session is left.
    expect(server.ended, hasLength(2));
    expect(server.ended, contains('s1'));
    expect(m.server('x')!.status, McpServerStatus.connected);
    expect(m.tools.keys, ['x__look']);
    m.dispose();
    await pumpEventQueue();
    expect(server.ended, {'s1', 's2', 's3'});
  });

  test('HTTP+SSE: a server on the deprecated transport connects, the choice is kept', () async {
    final mcp = await LocalMcp.start({'sse': true});
    addTearDown(mcp.close);
    final vault = MemoryVaultForTests();
    final m = McpServers(vault: vault, redirectUrl: _redirect);
    addTearDown(m.dispose);
    await m.add(McpServerSpec(name: 'old', url: mcp.info['sseUrl'] as String, transport: 'sse'));
    expect(m.server('old')!.status, McpServerStatus.connected, reason: m.server('old')!.error);
    expect(m.server('old')!.protocol!.era, 'legacy');
    expect(m.tools.keys, contains('old__echo'));
    expect(jsonDecode(vault.raw['mcp-servers']!), [containsPair('transport', 'sse')]);
    // Read back from the list as it was saved.
    final again = McpServers(vault: vault, redirectUrl: _redirect);
    addTearDown(again.dispose);
    await again.load();
    expect(again.server('old')!.spec.transport, 'sse');
    expect(again.server('old')!.status, McpServerStatus.connected);
    // HTTP+SSE with 2026-07-28 is a configuration error, said and nothing connected.
    await m.add(
      McpServerSpec(
        name: 'bad',
        url: mcp.info['sseUrl'] as String,
        transport: 'sse',
        protocol: 'auto',
      ),
    );
    expect(m.server('bad')!.status, McpServerStatus.error);
    expect(m.server('bad')!.error, contains('the 2025 revisions only'));
  });

  test('enterprise sign-in (ID-JAG): no human step, the token in the vault, forgotten with the '
      'server; without the app\'s provider nothing connects', () async {
    final s = await LocalMcp.start(const {}, 'enterprise_servers.ts');
    addTearDown(s.close);
    final idp = (s.info['idp'] as Map).cast<String, Object?>();
    final as = (s.info['as'] as Map).cast<String, Object?>();
    final url = (s.info['mcp'] as Map)['url'] as String;
    final vault = MemoryVaultForTests();
    final made = <String>[];
    final m = McpServers(
      vault: vault,
      redirectUrl: _redirect,
      enterpriseProvider: (spec, storage) {
        made.add(spec.url);
        return McpEnterpriseOAuthProvider(
          serverUrl: spec.url,
          clientId: as['clientId'] as String,
          clientSecret: as['clientSecret'] as String,
          expectedIssuer: as['issuer'] as String,
          idp: EnterpriseIdpOptions(
            tokenEndpoint: idp['tokenEndpoint'] as String,
            clientId: idp['clientId'] as String,
            clientSecret: idp['clientSecret'] as String,
          ),
          getIdToken: () async => (await s.send({'cmd': 'idToken'}))['idToken'] as String,
          storage: storage,
        );
      },
    );
    addTearDown(m.dispose);
    await m.add(McpServerSpec(name: 'corp', url: url, auth: McpAuthKind.enterprise));
    expect(m.server('corp')!.status, McpServerStatus.connected, reason: m.server('corp')!.error);
    expect(m.tools.keys, contains('corp__echo'));
    expect(made, [url]);
    final kept = vault.raw.keys.where((k) => k.startsWith('mcp-enterprise-oauth:')).toList();
    expect(kept, isNotEmpty);
    expect(vault.raw['mcp-servers'], isNot(contains('access_token')));
    await m.remove('corp');
    expect(vault.raw.keys.where((k) => k.startsWith('mcp-enterprise-oauth:')), isEmpty);
    // An app without an enterprise provider: the server is said to fail, nothing is sent.
    final plain = McpServers(vault: MemoryVaultForTests(), redirectUrl: _redirect);
    addTearDown(plain.dispose);
    await plain.add(McpServerSpec(name: 'corp', url: url, auth: McpAuthKind.enterprise));
    expect(plain.server('corp')!.status, McpServerStatus.error);
    expect(plain.server('corp')!.error, contains('no enterprise sign-in'));
    // A provider made for another address is refused (it would get this server's grant).
    final wrong = McpServers(
      vault: MemoryVaultForTests(),
      redirectUrl: _redirect,
      enterpriseProvider: (spec, storage) => McpEnterpriseOAuthProvider(
        serverUrl: '$url?tenant=other',
        clientId: 'c',
        idp: EnterpriseIdpOptions(tokenEndpoint: idp['tokenEndpoint'] as String, clientId: 'c'),
        getIdToken: () => 't',
      ),
    );
    addTearDown(wrong.dispose);
    await wrong.add(McpServerSpec(name: 'corp', url: url, auth: McpAuthKind.enterprise));
    expect(wrong.server('corp')!.error, contains('was made for'));
  });

  test(
    'a server\'s skills: on when the person switched them on, into the agent\'s catalog',
    () async {
      final mcp = await LocalMcp.start({'protocol': 'modern', 'skills': true});
      addTearDown(mcp.close);
      final vault = MemoryVaultForTests();
      final m = McpServers(vault: vault, redirectUrl: _redirect);
      addTearDown(m.dispose);
      await m.add(McpServerSpec(name: 'docs', url: mcp.url, protocol: 'modern'));
      expect(m.server('docs')!.skillCount, 0);
      await m.add(McpServerSpec(name: 'docs', url: mcp.url, protocol: 'modern', skills: true));
      expect(m.server('docs')!.status, McpServerStatus.connected, reason: m.server('docs')!.error);
      expect(m.server('docs')!.skillCount, greaterThan(0));
      expect(jsonDecode(vault.raw['mcp-servers']!), [containsPair('skills', true)]);
      final skills = m.server('docs')!.skillCount;
      await m.setToolPermission('docs', 'docs__search', ToolPermission.ask);
      expect(m.server('docs')!.skillCount, skills, reason: 'a rule changes no count');
      final agent = await createAgent(
        m.applyTo(
          AgentConfig(
            model: ProviderModelSpec(
              providerType: 'openai-compatible',
              baseURL: 'http://127.0.0.1:9/v1',
              model: 'x',
              apiKey: 'not-a-real-key',
            ),
            logLevel: 'silent',
          ),
        ),
      );
      expect(
        agent.skills.firstWhere((s) => s['name'] == 'docs/git-workflow'),
        containsPair('server', 'docs'),
      );
    },
  );

  test('a server\'s apps: off by default; on, the host reads them from that server only', () async {
    final mcp = await LocalMcp.start({'appTools': true});
    addTearDown(mcp.close);
    final vault = MemoryVaultForTests();
    // A platform that shows apps (this test may run on Linux, which does not).
    final m = McpServers(vault: vault, redirectUrl: _redirect, appsSupported: true);
    addTearDown(m.dispose);
    await m.add(McpServerSpec(name: 'travel', url: mcp.url));
    expect(m.appsOf('travel'), isNull);
    // Off: an app-only tool is not mounted at all.
    expect(m.tools.keys, isNot(contains('travel__flights.refresh')));
    await m.add(McpServerSpec(name: 'travel', url: mcp.url, apps: true));
    expect(
      m.server('travel')!.status,
      McpServerStatus.connected,
      reason: m.server('travel')!.error,
    );
    expect(jsonDecode(vault.raw['mcp-servers']!), [containsPair('apps', true)]);
    final apps = m.appsOf('travel')!;
    final res = await apps.readUiResource('travel', 'ui://travel/results.html');
    expect(res.html, isNotEmpty);
    expect(m.appsOf('elsewhere'), isNull);
    // The card's switches: its apps off, on again; its skills kept in the list.
    await m.setApps('travel', false);
    expect(m.appsOf('travel'), isNull);
    expect(m.tools.keys, isNot(contains('travel__flights.refresh')));
    await m.setApps('travel', true);
    expect(m.server('travel')!.status, McpServerStatus.connected);
    expect(m.appsOf('travel'), isNotNull);
    // Switched off (disabled) again: nothing to read from.
    await m.setEnabled('travel', false);
    expect(m.appsOf('travel'), isNull);
  });

  group('headers (guard: kept in the vault, bound to the address)', () {
    late LocalMcp mcp;
    setUpAll(() async => mcp = await LocalMcp.start({'requireAuth': true}));
    tearDownAll(() => mcp.close());

    test('sent to their server; never in the list; not to another address', () async {
      await mcp.send({'cmd': 'addToken', 'name': 'host-token-1'});
      final vault = MemoryVaultForTests();
      final m = McpServers(vault: vault, redirectUrl: _redirect);
      addTearDown(m.dispose);
      await m.add(
        McpServerSpec(name: 'docs', url: mcp.url, auth: McpAuthKind.headers),
        headers: {'Authorization': 'Bearer host-token-1'},
      );
      expect(m.server('docs')!.status, McpServerStatus.connected, reason: m.server('docs')!.error);
      expect(m.server('docs')!.hasHeaders, isTrue);
      expect(m.tools.keys, containsAll(['docs__echo', 'docs__secret']));
      // The secret is in the vault under the server's address, and nowhere else.
      expect(vault.raw[mcpHeadersKey(mcp.url)], contains('host-token-1'));
      expect(vault.raw['mcp-servers'], isNot(contains('host-token-1')));
      // Another server at another address (another tenant) of the same host: not sent.
      await m.add(
        McpServerSpec(name: 'other', url: '${mcp.url}?tenant=c', auth: McpAuthKind.headers),
      );
      expect(m.server('other')!.status, McpServerStatus.needsAuthorization);
      // A server without headers at the very same address: not sent either.
      await m.add(McpServerSpec(name: 'plain', url: mcp.url));
      expect(m.server('plain')!.status, McpServerStatus.needsAuthorization);
      expect(m.server('docs')!.status, McpServerStatus.connected);
      // The same name at another address (another tenant): the header does not follow.
      await m.add(
        McpServerSpec(name: 'docs', url: '${mcp.url}?tenant=b', auth: McpAuthKind.headers),
      );
      expect(m.server('docs')!.status, McpServerStatus.needsAuthorization);
      expect(m.server('docs')!.hasHeaders, isFalse);
      expect(vault.raw.keys.where((k) => k.startsWith('mcp-headers:')), isEmpty);
    });

    test('a header or a sign-in over plain http is refused (a loopback host aside)', () async {
      final m = McpServers(vault: MemoryVaultForTests(), redirectUrl: _redirect);
      addTearDown(m.dispose);
      await expectLater(
        m.add(
          const McpServerSpec(name: 'x', url: 'http://mcp.example/mcp', auth: McpAuthKind.headers),
          headers: {'Authorization': 'Bearer t'},
        ),
        throwsArgumentError,
      );
      await expectLater(
        m.add(const McpServerSpec(name: 'y', url: 'https://u:p@mcp.example/mcp')),
        throwsArgumentError,
      );
      await expectLater(
        m.add(const McpServerSpec(name: 'bad name', url: 'https://a.example')),
        throwsArgumentError,
      );
      expect(mcpServerUrlProblem('http://mcp.example/mcp', McpAuthKind.none), isNull);
      expect(mcpServerUrlProblem('http://127.0.0.1:9/mcp', McpAuthKind.oauth), isNull);
    });
  });

  group('OAuth (guard: the round trip, the tokens bound to the server)', () {
    late LocalMcp mcp;
    setUpAll(() async => mcp = await LocalMcp.start({'requireAuth': true}));
    tearDownAll(() => mcp.close());

    test(
      'sign-in needed, the browser round trip, connected; tokens in the vault under its address',
      () async {
        final vault = MemoryVaultForTests();
        final opened = <Uri>[];
        final m = McpServers(
          vault: vault,
          redirectUrl: _redirect,
          loopbackSignIn: false,
          browser: (url, scheme) async {
            opened.add(url);
            expect(scheme, 'dudkoagent');
            // The person signs in: the server sends them back with a code and the state.
            return '$_redirect?code=c-1&state=${url.queryParameters['state']}';
          },
        );
        addTearDown(m.dispose);
        await m.add(McpServerSpec(name: 'crm', url: mcp.url, auth: McpAuthKind.oauth));
        expect(m.server('crm')!.status, McpServerStatus.needsAuthorization);
        expect(opened, isEmpty, reason: 'nothing is opened until the person asks');
        await m.signIn('crm');
        expect(opened.single.queryParameters['code_challenge_method'], 'S256');
        expect(m.server('crm')!.status, McpServerStatus.connected);
        final ns = mcpOAuthNamespace(mcp.url);
        expect(vault.raw['$ns:tokens'], contains('access-'));
        expect(vault.raw['mcp-servers'], isNot(contains('access-')));
        // Removed: its tokens and registration go too.
        await m.remove('crm');
        expect(vault.raw.keys.where((k) => k.startsWith(ns)), isEmpty);
        expect(m.tools, isEmpty);
      },
    );

    test('added without authorization, and the server asks for one: the sign-in is offered, and '
        'kept once it worked', () async {
      final vault = MemoryVaultForTests();
      var refuse = true;
      final m = McpServers(
        vault: vault,
        redirectUrl: _redirect,
        loopbackSignIn: false,
        browser: (url, scheme) async {
          if (refuse) throw StateError('closed');
          return '$_redirect?code=c-1&state=${url.queryParameters['state']}';
        },
      );
      addTearDown(m.dispose);
      await m.add(McpServerSpec(name: 'crm', url: mcp.url));
      expect(m.server('crm')!.status, McpServerStatus.needsAuthorization);
      expect(m.canSignIn('crm'), isTrue);
      await expectLater(m.signIn('crm'), throwsStateError);
      expect(m.servers.single.spec.auth, McpAuthKind.none);
      refuse = false;
      await m.signIn('crm');
      expect(m.server('crm')!.status, McpServerStatus.connected, reason: m.server('crm')!.error);
      expect(m.server('crm')!.spec.auth, McpAuthKind.oauth);
      expect(vault.raw['mcp-servers'], contains('oauth'));
      // Not over plain http beyond this device, and not for a server that takes headers.
      await m.add(McpServerSpec(name: 'h', url: '${mcp.url}?t=h', auth: McpAuthKind.headers));
      expect(m.canSignIn('h'), isFalse);
      await expectLater(m.signIn('h'), throwsStateError);
    });

    test('who the app is: its name in the registration and in initialize, its extra metadata; '
        'the defaults without them', () async {
      Future<(Map<String, Object?>, String?)> register({
        String? clientName,
        Map<String, Object?>? clientMetadata,
      }) async {
        final rec = _Recording();
        addTearDown(rec.close);
        final m = McpServers(
          vault: MemoryVaultForTests(),
          redirectUrl: _redirect,
          loopbackSignIn: false,
          httpClient: rec,
          clientName: clientName ?? 'dudko-agent-flutter',
          clientMetadata: clientMetadata,
          browser: (url, _) async => '$_redirect?code=c-2&state=${url.queryParameters['state']}',
        );
        addTearDown(m.dispose);
        await m.add(McpServerSpec(name: 'crm', url: mcp.url, auth: McpAuthKind.oauth));
        await m.signIn('crm');
        expect(m.server('crm')!.status, McpServerStatus.connected, reason: m.server('crm')!.error);
        final reg = rec.bodies.where((b) => b.$1.path.endsWith('/register')).single.$2;
        final init = rec.bodies
            .map((b) => b.$2)
            .firstWhere((b) => b['method'] == 'initialize', orElse: () => const {});
        final info = (init['params'] as Map?)?['clientInfo'] as Map?;
        return (reg, info?['name'] as String?);
      }

      final (own, ownName) = await register(
        clientName: 'AI Agent by dudko.dev',
        clientMetadata: {
          'client_uri': 'https://agent.example/app/',
          'logo_uri': 'https://agent.example/icon.png',
        },
      );
      expect(own['client_name'], 'AI Agent by dudko.dev');
      expect(own['client_uri'], 'https://agent.example/app/');
      expect(own['logo_uri'], 'https://agent.example/icon.png');
      expect(own['redirect_uris'], [_redirect]);
      expect(own['token_endpoint_auth_method'], 'none');
      expect(ownName, 'AI Agent by dudko.dev');

      final (plain, plainName) = await register();
      expect(plain['client_name'], 'dudko-agent-flutter');
      expect(plain.containsKey('client_uri'), isFalse);
      expect(plain.containsKey('logo_uri'), isFalse);
      expect(plainName, 'dudko-agent-flutter');
    });

    test('a callback to another address, or with a forged state, is never exchanged', () async {
      final before = ((await mcp.state())['grants'] as List).length;
      final foreign = McpServers(
        vault: MemoryVaultForTests(),
        redirectUrl: _redirect,
        loopbackSignIn: false,
        browser: (url, _) async =>
            'https://evil.example/cb?code=c&state=${url.queryParameters['state']}',
      );
      addTearDown(foreign.dispose);
      await foreign.add(McpServerSpec(name: 'a', url: mcp.url, auth: McpAuthKind.oauth));
      await expectLater(foreign.signIn('a'), throwsStateError);
      final forged = McpServers(
        vault: MemoryVaultForTests(),
        redirectUrl: _redirect,
        loopbackSignIn: false,
        browser: (url, _) async => '$_redirect?code=c&state=forged',
      );
      addTearDown(forged.dispose);
      await forged.add(McpServerSpec(name: 'b', url: mcp.url, auth: McpAuthKind.oauth));
      await expectLater(forged.signIn('b'), throwsStateError);
      expect(((await mcp.state())['grants'] as List).length, before);
    });
  });

  group('tools, rules, a server switched off', () {
    late LocalMcp mcp;
    setUpAll(() async => mcp = await LocalMcp.start({'elicitationTools': true}));
    tearDownAll(() => mcp.close());

    test('a rule per tool reaches the consent gate; the host\'s own rules win', () async {
      final m = McpServers(vault: MemoryVaultForTests(), redirectUrl: _redirect);
      addTearDown(m.dispose);
      await m.add(McpServerSpec(name: 'local', url: mcp.url));
      final listed = m.server('local')!.tools;
      expect(listed.firstWhere((t) => t.name == 'secret').readOnly, isTrue);
      await m.setToolPermission('local', 'local__boom', ToolPermission.deny);
      await m.setToolPermission('local', 'local__echo', ToolPermission.ask);
      expect(m.toolRules, {'local__boom': ToolPermission.deny, 'local__echo': ToolPermission.ask});
      final config = m.applyTo(
        AgentConfig(
          model: const ProviderModelSpec(providerType: 'openai', model: 'unused'),
          tools: {'mine': defineTool(description: 'x', execute: (_, _) => 1)},
          toolApproval: const ToolApprovalConfig(
            mode: ToolApprovalMode.autopilot,
            rules: {'local__echo': ToolPermission.allow},
          ),
        ),
      );
      expect(config.tools!.keys, containsAll(['mine', 'local__echo', 'local__boom']));
      expect(config.toolApproval!.mode, ToolApprovalMode.autopilot);
      expect(config.toolApproval!.rules, {
        'local__boom': ToolPermission.deny,
        'local__echo': ToolPermission.allow,
      });
      // Off: its tools leave the agent, its rules too.
      await m.setEnabled('local', false);
      expect(m.tools, isEmpty);
      expect(m.toolRules, isEmpty);
      expect(m.server('local')!.status, McpServerStatus.off);
      // And they come back, with the list saved.
      final again = McpServers(vault: m.vault, redirectUrl: _redirect);
      addTearDown(again.dispose);
      await again.load();
      expect(again.server('local')!.status, McpServerStatus.off);
      await again.setEnabled('local', true);
      expect(again.tools.keys, contains('local__echo'));
      expect(again.toolRules['local__boom'], ToolPermission.deny);
    });

    test('a server\'s question waits in the queue for the person; the answer goes back', () async {
      final m = McpServers(vault: MemoryVaultForTests(), redirectUrl: _redirect);
      addTearDown(m.dispose);
      await m.add(McpServerSpec(name: 'local', url: mcp.url));
      final call = m.tools['local__elicit_twice']!.execute!(
        const <String, Object?>{},
        ToolCallOptions(toolCallId: 't'),
      );
      Future<PendingElicitation> next() async {
        for (var i = 0; i < 200; i++) {
          if (m.pendingElicitations.isNotEmpty) return m.pendingElicitations.first;
          await Future<void>.delayed(const Duration(milliseconds: 20));
        }
        throw StateError('no question came');
      }

      final first = await next();
      expect(first.request.message, 'Who is it?');
      expect(first.expiresAt, isNotNull);
      expect(
        m.answerElicitation(first.id, const McpElicitationResult.accept({'name': 'Ann'})),
        isTrue,
      );
      expect(m.answerElicitation(first.id, const McpElicitationResult.decline()), isFalse);
      final second = await next();
      m.answerElicitation(second.id, const McpElicitationResult.accept({'color': 'red'}));
      final out = jsonDecode(await call as String) as Map;
      expect(out['action'], 'accept');
      expect(m.pendingElicitations, isEmpty);
    });

    test('a question still waiting when the servers go is cancelled, its call given up', () async {
      final m = McpServers(vault: MemoryVaultForTests(), redirectUrl: _redirect);
      await m.add(McpServerSpec(name: 'local', url: mcp.url));
      final call = Future.value(
        m.tools['local__elicit_form']!.execute!(
          const <String, Object?>{},
          ToolCallOptions(toolCallId: 't'),
        ),
      );
      for (var i = 0; i < 200 && m.pendingElicitations.isEmpty; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 20));
      }
      expect(m.pendingElicitations, hasLength(1));
      m.dispose();
      expect(m.pendingElicitations, isEmpty);
      await expectLater(call.timeout(const Duration(seconds: 10)), throwsA(anything));
    });
  });

  test('the elicitation queue: a question settles once; a stop cancels it', () async {
    final changes = <int>[];
    final q = ElicitationQueue(
      timeoutMs: () => 1000,
      now: () => 5,
      onChange: (p) => changes.add(p.length),
    );
    const request = McpElicitationRequest(
      id: 'q1',
      server: 's',
      tool: 't',
      mode: 'form',
      message: 'm',
    );
    final stop = AbortController();
    final answer = q.handler(request, stop.signal);
    expect(q.pending.single.expiresAt, 1005);
    // The same id again is not a second question.
    expect((await q.handler(request, stop.signal)).action, 'cancel');
    stop.abort();
    expect((await answer).action, 'cancel');
    expect(q.answer('q1', const McpElicitationResult.accept()), isFalse);
    expect(changes, [1, 0]);
    q.dispose();
    expect((await q.handler(request, AbortController().signal)).action, 'cancel');
  });
}

/// An HTTP client that remembers the JSON bodies it sends (a registration, `initialize`).
class _Recording extends http.BaseClient {
  final _inner = http.Client();
  final bodies = <(Uri, Map<String, Object?>)>[];

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) {
    if (request is http.Request && request.body.isNotEmpty) {
      try {
        final body = jsonDecode(request.body);
        if (body is Map<String, Object?>) bodies.add((request.url, body));
      } on FormatException {
        // Not JSON: a token request.
      }
    }
    return _inner.send(request);
  }

  @override
  void close() => _inner.close();
}
