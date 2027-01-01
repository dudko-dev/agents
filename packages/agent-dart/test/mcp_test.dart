// MCP over Streamable HTTP against the REAL test servers the TypeScript cores use
// (`packages/test-servers`, started through `helpers/mcp_servers.ts`): both protocol revisions,
// the tools' names and marks, structured results, tool list changes, OAuth (DCR, CIMD, PKCE,
// state, iss, refresh, the token bound to its server) - and the bounds the client keeps (pages,
// message size, deadlines) against hand-made servers. Every guard here has a mutation check
// (README, "MCP").

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:http/http.dart' as http;
import 'package:test/test.dart';

import 'helpers/mcp_servers.dart';
import 'helpers/scripted_openai.dart';

Future<Object?> callTool(
  ConnectedMcp c,
  String key, [
  Map<String, Object?> args = const {},
]) async => c.tools[key]!.execute!(args, ToolCallOptions(toolCallId: 't1'));

/// A hand-made JSON-RPC server for the client's bounds: [answer] gets each request.
Future<HttpServer> fakeMcp(
  FutureOr<Object?> Function(Map<String, Object?> msg, HttpRequest req) answer,
) async {
  final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
  server.listen((req) async {
    final body = await utf8.decoder.bind(req).join();
    final msg = body.isEmpty
        ? <String, Object?>{}
        : (jsonDecode(body) as Map).cast<String, Object?>();
    if (msg['id'] == null) {
      req.response.statusCode = 202;
      await req.response.close();
      return;
    }
    final out = await answer(msg, req);
    if (out == null) return; // held
    req.response.headers.contentType = ContentType.json;
    req.response.write(jsonEncode({'jsonrpc': '2.0', 'id': msg['id'], 'result': out}));
    await req.response.close();
  });
  return server;
}

Map<String, Object?> initResult([Map<String, Object?> extra = const {}]) => {
  'protocolVersion': '2025-11-25',
  'capabilities': {'tools': {}},
  'serverInfo': {'name': 'fake', 'version': '1'},
  ...extra,
};

void main() {
  group('shared (mcp/shared.ts, word for word)', () {
    test(
      'instructions: quoted line by line, capped per server and in total, named when omitted',
      () {
        expect(renderMcpInstructions([]), '');
        expect(
          renderMcpInstructions([const McpServerInstructions(server: 'a', instructions: '  ')]),
          '',
        );
        final one = renderMcpInstructions([
          const McpServerInstructions(server: 'docs "x"', instructions: 'Line 1\r\nLine 2\u202E'),
        ]);
        expect(one, startsWith('MCP SERVER INSTRUCTIONS:\n$mcpInstructionsPreamble\n\n'));
        expect(one, contains("Server \"docs 'x'\":\n| Line 1\n| Line 2"));
        expect(one, isNot(contains('\u202E')));
        final big = renderMcpInstructions([
          for (var i = 0; i < 5; i++)
            McpServerInstructions(server: 's$i', instructions: 'x' * 3000),
        ]);
        expect(big, contains('| ${'x' * 2000}$mcpInstructionsTruncated'));
        expect(big, contains('(notes of "s4" omitted: the total length cap was reached)'));
        expect(
          RegExp('x+')
              .allMatches(big)
              .map((m) => m.group(0)!.length)
              .where((n) => n > 1)
              .fold<int>(0, (a, b) => a + b),
          8000,
        );
      },
    );

    test('structured content reaches the model once; a note names a broken schema', () {
      final s = {'a': 1, 'b': 2};
      expect(
        dropStructuredDuplicates([
          {'type': 'text', 'text': '{"b":2,"a":1}'},
          {'type': 'text', 'text': 'A sentence.'},
        ], s),
        [
          {'type': 'text', 'text': 'A sentence.'},
        ],
      );
      expect(withStructuredContent('', s), s);
      expect(withStructuredContent('t', null), 't');
      expect(withStructuredContent('t', s, 'n'), {
        'note': 'n',
        'structuredContent': s,
        'content': 't',
      });
      expect(outputSchemaNote('t', 'bad\n  value'), contains('(bad value)'));
      expect(
        flattenContent([
          {'type': 'text', 'text': 'a'},
          {'type': 'text', 'text': 'b'},
        ]),
        'a\nb',
      );
    });

    test('protocol: three names, anything else is a configuration error', () {
      expect(mcpProtocolMode(null, 's'), 'legacy');
      expect(mcpProtocolMode('auto', 's'), 'auto');
      expect(() => mcpProtocolMode('2026', 's'), throwsArgumentError);
    });
  });

  for (final protocol in ['legacy', 'modern']) {
    group('a $protocol server', () {
      late LocalMcp mcp;
      setUpAll(() async {
        mcp = await LocalMcp.start({
          'protocol': protocol,
          'instructions': 'Use echo for echoes.',
          'structuredTools': true,
        });
      });
      tearDownAll(() => mcp.close());

      test('tools mounted as server__tool, read-only marked, called, results shaped', () async {
        final c = await connectMcpHttp({
          'local': McpHttpServerConfig(
            url: mcp.url,
            protocol: protocol == 'modern' ? 'auto' : null,
          ),
        });
        addTearDown(c.close);
        expect(c.results.single.connected, isTrue, reason: c.results.single.error);
        expect(
          c.tools.keys,
          containsAll(['local__echo', 'local__secret', 'local__boom', 'local__report']),
        );
        expect(c.tools['local__secret']!.readOnly, isTrue);
        expect(c.tools['local__echo']!.readOnly, isFalse);
        expect(c.catalog.firstWhere((e) => e.name == 'local__secret').readOnly, isTrue);
        final echo = c.listed.firstWhere((t) => t.name == 'echo');
        expect(echo.destructive, isTrue);
        expect(c.protocols.single.version, protocol == 'modern' ? '2026-07-28' : '2025-11-25');
        expect(c.protocols.single.era, protocol);
        expect(c.instructions.single.instructions, 'Use echo for echoes.');
        expect(mcpToolOriginOf(c.tools['local__echo'])!.server, 'local');
        expect(await callTool(c, 'local__echo', {'text': 'hi'}), 'echo:hi');
        expect(await callTool(c, 'local__secret'), mcp.secret);
        await expectLater(callTool(c, 'local__boom'), throwsA(isA<McpToolError>()));
        expect(await callTool(c, 'local__report'), {
          'city': 'Lisbon',
          'temperature': 21,
          'tags': ['mild', 'clear'],
        });
        // A result that breaks the declared outputSchema is passed on, with a note.
        await mcp.send({
          'cmd': 'set',
          'key': 'structuredFaults',
          'value': {'result': 'mismatch'},
        });
        final out = await callTool(c, 'local__report') as Map;
        expect(out['note'], contains('does not follow the output schema'));
        await mcp.send({
          'cmd': 'set',
          'key': 'structuredFaults',
          'value': {'result': null},
        });
        final state = await mcp.state();
        if (protocol == 'modern') {
          // Every request of 2026-07-28 carries its revision: no initialize was sent.
          final methods = [for (final r in state['requests'] as List) (r as Map)['method']];
          expect(methods, isNot(contains('initialize')));
          expect(methods, contains('server/discover'));
        }
      });

      test('a tool list change is announced, refreshServer re-lists in place', () async {
        final changed = Completer<String>();
        final c = await connectMcpHttp(
          {
            'local': McpHttpServerConfig(
              url: mcp.url,
              protocol: protocol == 'modern' ? 'modern' : null,
            ),
          },
          ConnectMcpOptions(
            onToolsChanged: (s) {
              if (!changed.isCompleted) changed.complete(s);
            },
          ),
        );
        addTearDown(c.close);
        final tools = c.tools;
        await Future<void>.delayed(const Duration(milliseconds: 200));
        await mcp.send({'cmd': 'addTool', 'name': 'extra'});
        expect(await changed.future.timeout(const Duration(seconds: 10)), 'local');
        await c.refreshServer('local');
        expect(identical(tools, c.tools), isTrue);
        expect(c.tools.keys, contains('local__extra'));
        await mcp.send({'cmd': 'removeTool', 'name': 'extra'});
        await c.refreshServer('local');
        expect(c.tools.keys, isNot(contains('local__extra')));
      });
    });
  }

  group('HTTP+SSE, the deprecated 2024-11-05 transport (transport: sse)', () {
    late LocalMcp mcp;
    setUpAll(() async {
      mcp = await LocalMcp.start({'sse': true, 'requireAuth': true});
      await mcp.send({'cmd': 'addToken', 'name': 'sse-token'});
    });
    tearDownAll(() => mcp.close());

    test('the stream names the endpoint; tools mounted, called, notices read off it', () async {
      final sseUrl = mcp.info['sseUrl'] as String;
      final changed = Completer<String>();
      final c = await connectMcpHttp(
        {
          'old': McpHttpServerConfig(
            url: sseUrl,
            transport: 'sse',
            headers: {'Authorization': 'Bearer sse-token'},
          ),
        },
        ConnectMcpOptions(
          onToolsChanged: (s) {
            if (!changed.isCompleted) changed.complete(s);
          },
        ),
      );
      addTearDown(c.close);
      expect(c.results.single.connected, isTrue, reason: c.results.single.error);
      expect(c.protocols.single.era, 'legacy');
      expect(c.tools.keys, containsAll(['old__echo', 'old__secret']));
      expect(c.tools['old__secret']!.readOnly, isTrue);
      expect(await callTool(c, 'old__echo', {'text': 'sse'}), 'echo:sse');
      // A tool list change arrives on the same stream (no GET stream of its own).
      await mcp.send({'cmd': 'addTool', 'name': 'sse_extra'});
      expect(await changed.future.timeout(const Duration(seconds: 10)), 'old');
      await c.refreshServer('old');
      // (The test server builds an SSE session's tool list once: the list read again is the same.)
      expect(c.tools.keys, contains('old__echo'));
      await mcp.send({'cmd': 'removeTool', 'name': 'sse_extra'});
    });

    test('without the header the stream is refused as an authorization', () async {
      final c = await connectMcpHttp({
        'old': McpHttpServerConfig(url: mcp.info['sseUrl'] as String, transport: 'sse'),
      });
      expect(c.results.single.connected, isFalse);
      expect(c.results.single.needsAuthorization, isTrue);
    });

    test('guard: the 2025 revisions only; an unknown transport is a configuration error', () async {
      expect(mcpHttpTransportOf(null, 'legacy', 's'), 'streamable-http');
      expect(mcpHttpTransportOf('sse', 'legacy', 's'), 'sse');
      expect(() => mcpHttpTransportOf('sse', 'auto', 's'), throwsArgumentError);
      expect(() => mcpHttpTransportOf('sse', 'modern', 's'), throwsArgumentError);
      expect(() => mcpHttpTransportOf('websocket', 'legacy', 's'), throwsArgumentError);
      final c = await connectMcpHttp({
        'old': McpHttpServerConfig(
          url: mcp.info['sseUrl'] as String,
          transport: 'sse',
          protocol: 'auto',
        ),
      });
      expect(c.results.single.connected, isFalse);
      expect(c.results.single.error, contains('the 2025 revisions only'));
    });
  });

  test('guard: an SSE endpoint on another origin is refused before anything is posted', () async {
    var posts = 0;
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    server.listen((req) async {
      if (req.method == 'POST') {
        posts += 1;
        req.response.statusCode = 202;
        await req.response.close();
        return;
      }
      req.response.headers.set('content-type', 'text/event-stream');
      req.response.bufferOutput = false;
      req.response.write('event: endpoint\ndata: http://evil.example/messages?sessionId=1\n\n');
      await req.response.flush();
    });
    final c = await connectMcpHttp({
      'old': McpHttpServerConfig(
        url: 'http://127.0.0.1:${server.port}/sse',
        transport: 'sse',
        connectTimeoutMs: 5000,
      ),
    });
    expect(c.results.single.connected, isFalse);
    expect(c.results.single.error, contains('does not match connection origin'));
    expect(posts, 0);
  });

  test('auto speaks 2025 to a 2025 server; modern refuses it with the hint', () async {
    final mcp = await LocalMcp.start({'protocol': 'legacy'});
    addTearDown(mcp.close);
    final auto = await connectMcpHttp({'s': McpHttpServerConfig(url: mcp.url, protocol: 'auto')});
    addTearDown(auto.close);
    expect(auto.protocols.single.era, 'legacy');
    final modern = await connectMcpHttp({
      's': McpHttpServerConfig(url: mcp.url, protocol: 'modern'),
    });
    expect(modern.results.single.connected, isFalse);
    expect(modern.results.single.error, contains(mcpModernRefusedHint));
    expect(modern.tools, isEmpty);
  });

  test('one failing server does not hold the others; results in declaration order', () async {
    final mcp = await LocalMcp.start();
    addTearDown(mcp.close);
    final c = await connectMcpHttp({
      'down': const McpHttpServerConfig(url: 'http://127.0.0.1:9/mcp', connectTimeoutMs: 3000),
      'up': McpHttpServerConfig(url: mcp.url),
    });
    addTearDown(c.close);
    expect([for (final r in c.results) '${r.name}:${r.connected}'], ['down:false', 'up:true']);
    expect(c.tools.keys.every((k) => k.startsWith('up__')), isTrue);
  });

  group('names (guard: one key per tool, never another server\'s)', () {
    test('sanitized, a clash suffixed, a name over 64 characters skipped', () async {
      final long = 'x' * 70;
      final server = await fakeMcp((msg, _) {
        if (msg['method'] == 'initialize') return initResult();
        if (msg['method'] == 'tools/list') {
          return {
            'tools': [
              for (final n in ['a.b', 'a-b', 'a/b', long])
                {
                  'name': n,
                  'inputSchema': {'type': 'object'},
                },
            ],
          };
        }
        return {'content': []};
      });
      addTearDown(() => server.close(force: true));
      final c = await connectMcpHttp({
        'srv.v1': McpHttpServerConfig(url: 'http://127.0.0.1:${server.port}/mcp'),
      });
      addTearDown(c.close);
      expect(c.tools.keys.toList(), ['srv_v1__a_b', 'srv_v1__a-b', 'srv_v1__a_b_2']);
      final skipped = c.listed.firstWhere((t) => t.name == long);
      expect(skipped.mounted, isFalse);
      expect(c.tools.containsKey(skipped.key), isFalse);
      // What a rule is filed under without a listing is what the listing gives.
      expect(
        [for (final t in c.listed) t.key],
        [
          mcpToolKey('srv.v1', 'a.b'),
          mcpToolKey('srv.v1', 'a-b'),
          mcpToolKey('srv.v1', 'a/b', nth: 2),
          mcpToolKey('srv.v1', long),
        ],
      );
    });

    test('pagination is followed, a repeated cursor ends it, and it stops at 100 pages', () async {
      var pages = 0;
      var repeat = false;
      final server = await fakeMcp((msg, _) {
        if (msg['method'] == 'initialize') return initResult();
        if (msg['method'] == 'tools/list') {
          pages++;
          return {
            'tools': [
              {
                'name': 't$pages',
                'inputSchema': {'type': 'object'},
              },
            ],
            'nextCursor': repeat ? 'same' : 'c$pages',
          };
        }
        return {};
      });
      addTearDown(() => server.close(force: true));
      final url = 'http://127.0.0.1:${server.port}/mcp';
      final logs = <String>[];
      final c = await connectMcpHttp({
        'p': McpHttpServerConfig(url: url),
      }, ConnectMcpOptions(onLog: (_, m) => logs.add(m)));
      addTearDown(c.close);
      expect(pages, maxToolListPages);
      expect(c.tools.length, maxToolListPages);
      expect(logs.any((l) => l.contains('still paginating after 100 pages')), isTrue);
      pages = 0;
      repeat = true;
      final d = await connectMcpHttp({'p': McpHttpServerConfig(url: url)});
      addTearDown(d.close);
      expect(pages, 2);
    });
  });

  group('bounds (guard)', () {
    test('a message larger than the bound is refused', () async {
      final server = await fakeMcp((msg, _) {
        if (msg['method'] == 'initialize') return initResult();
        return {'tools': [], 'pad': 'x' * 5000};
      });
      addTearDown(() => server.close(force: true));
      final client = http.Client();
      addTearDown(client.close);
      final t = McpTransport(
        url: Uri.parse('http://127.0.0.1:${server.port}/mcp'),
        client: client,
        maxMessageBytes: 4000,
      );
      await t.connect('legacy');
      await expectLater(t.request('tools/list', null), throwsA(isA<McpMessageTooLargeError>()));
      await t.close();
    });

    test('a request that is never answered fails at its deadline; a connect at its own', () async {
      final server = await fakeMcp((msg, req) {
        if (msg['method'] == 'initialize') return initResult();
        return null; // never answered
      });
      addTearDown(() => server.close(force: true));
      final url = 'http://127.0.0.1:${server.port}/mcp';
      final client = http.Client();
      addTearDown(client.close);
      final t = McpTransport(url: Uri.parse(url), client: client, requestTimeoutMs: 300);
      await t.connect('legacy');
      await expectLater(t.request('tools/list', null), throwsA(isA<TimeoutError>()));
      await t.close();
      final c = await connectMcpHttp({'h': McpHttpServerConfig(url: url, connectTimeoutMs: 500)});
      expect(c.results.single.error, contains('timed out'));
    });
  });

  group('OAuth (guards: PKCE, state, iss, the token bound to its server, https)', () {
    test(
      'a loopback redirect: registered without a port, asked for and exchanged with it, the code '
      'the test authorization server issued',
      () async {
        final mcp = await LocalMcp.start({'requireAuth': true});
        addTearDown(mcp.close);
        final provider = McpOAuthProvider(
          serverUrl: mcp.url,
          redirectUrl: 'http://127.0.0.1/callback',
        );
        expect(provider.redirectUri, 'http://127.0.0.1/callback');
        expect(provider.clientMetadata['redirect_uris'], ['http://127.0.0.1/callback']);
        provider.redirectPort = 49152;
        expect(provider.redirectUri, 'http://127.0.0.1:49152/callback');
        final client = http.Client();
        addTearDown(client.close);
        expect(await beginMcpOAuth(provider, client: client), 'REDIRECT');
        final url = provider.authorizationUrl!;
        expect(url.queryParameters['redirect_uri'], 'http://127.0.0.1:49152/callback');
        // The authorization server's answer (no page: it redirects at once).
        final req = http.Request('GET', url)..followRedirects = false;
        final res = await client.send(req);
        expect(res.statusCode, 302);
        final back = Uri.parse(res.headers['location']!);
        expect(back.port, 49152);
        final callback = readOAuthCallback('$back')!;
        await finishMcpOAuth(provider, callback, client: client);
        expect((await provider.tokens())?['access_token'], startsWith('access-'));
        // A port is for an http loopback redirect only.
        expect(
          () => McpOAuthProvider(serverUrl: mcp.url, redirectUrl: 'dudkoagent://cb')
            ..redirectPort = 1
            ..redirectUri,
          throwsStateError,
        );
      },
    );

    test(
      'DCR + PKCE: needsAuthorization, the round trip, then the tools; tokens keyed by server',
      () async {
        final mcp = await LocalMcp.start({'requireAuth': true});
        addTearDown(mcp.close);
        final storage = MemoryOAuthStorage();
        final provider = McpOAuthProvider(
          serverUrl: mcp.url,
          redirectUrl: 'http://127.0.0.1:5555/callback',
          storage: storage,
        );
        final first = await connectMcpHttp({
          's': McpHttpServerConfig(url: mcp.url, authProvider: provider),
        });
        expect(first.results.single.connected, isFalse);
        expect(first.results.single.needsAuthorization, isTrue);
        final url = provider.authorizationUrl!;
        final q = url.queryParameters;
        expect(url.path, '/authorize');
        expect(q['code_challenge_method'], 'S256');
        expect(q['code_challenge'], hasLength(43));
        expect(q['client_id'], 'dcr-1');
        expect(q['response_type'], 'code');
        expect(q['resource'], mcp.url);
        expect(q['state'], isNotEmpty);
        expect(q['redirect_uri'], 'http://127.0.0.1:5555/callback');
        // A forged state: refused before any token request.
        await expectLater(
          finishMcpOAuth(provider, const McpOAuthCallback(code: 'c', state: 'forged')),
          throwsA(isA<StateError>()),
        );
        expect((await mcp.state())['grants'], isEmpty);
        // The state is single use: start again for an honest round trip.
        await beginMcpOAuth(provider);
        final again = provider.authorizationUrl!.queryParameters;
        await finishMcpOAuth(provider, McpOAuthCallback(code: 'code-1', state: again['state']));
        final req = ((await mcp.state())['tokenRequests'] as List).last as Map;
        final params = req['params'] as Map;
        expect(params['grant_type'], 'authorization_code');
        expect(params['code_verifier'], hasLength(43));
        expect(params['resource'], mcp.url);
        expect(await provider.isAuthorized(), isTrue);
        // Every key is the server's: origin + path.
        final ns = mcpOAuthNamespace(mcp.url);
        expect(storage.map.keys.every((k) => k.startsWith('$ns:')), isTrue);
        expect(ns, 'mcp-oauth:${mcp.url}');
        // Another server on the same origin sees nothing of it.
        final other = McpOAuthProvider(
          serverUrl: '${mcp.origin}/other',
          redirectUrl: 'http://127.0.0.1:5555/callback',
          storage: storage,
        );
        expect(await other.tokens(), isNull);
        final c = await connectMcpHttp({
          's': McpHttpServerConfig(url: mcp.url, authProvider: provider),
        });
        addTearDown(c.close);
        expect(c.results.single.connected, isTrue);
        expect(await callTool(c, 's__echo', {'text': 'ok'}), 'echo:ok');
        // The server forgets the token mid-session: a 401 is answered by a refresh, once.
        await mcp.send({'cmd': 'revokeTokens'});
        expect(await callTool(c, 's__echo', {'text': 'again'}), 'echo:again');
        expect((await mcp.state())['grants'], contains('refresh_token'));
      },
    );

    test('an expired token is refreshed before the connect', () async {
      final mcp = await LocalMcp.start({'requireAuth': true, 'expiresIn': 1});
      addTearDown(mcp.close);
      final provider = McpOAuthProvider(
        serverUrl: mcp.url,
        redirectUrl: 'http://127.0.0.1:5555/cb',
      );
      await beginMcpOAuth(provider);
      await finishMcpOAuth(
        provider,
        McpOAuthCallback(code: 'c', state: provider.authorizationUrl!.queryParameters['state']),
      );
      expect(await provider.isAccessTokenExpired(), isTrue); // 1 s < the 30 s skew
      final c = await connectMcpHttp({
        's': McpHttpServerConfig(url: mcp.url, authProvider: provider),
      });
      addTearDown(c.close);
      expect(c.results.single.connected, isTrue);
      expect((await mcp.state())['grants'], ['authorization_code', 'refresh_token']);
    });

    test(
      'RFC 9207: a response from another issuer, or none when promised, is never exchanged',
      () async {
        final mcp = await LocalMcp.start({'requireAuth': true, 'issParameter': true});
        addTearDown(mcp.close);
        final provider = McpOAuthProvider(
          serverUrl: mcp.url,
          redirectUrl: 'http://127.0.0.1:5555/cb',
        );
        await beginMcpOAuth(provider);
        var state = provider.authorizationUrl!.queryParameters['state'];
        await expectLater(
          finishMcpOAuth(
            provider,
            McpOAuthCallback(code: 'c', state: state, iss: 'https://evil.example'),
          ),
          throwsA(predicate((e) => '$e'.contains('mix-up'))),
        );
        await beginMcpOAuth(provider);
        state = provider.authorizationUrl!.queryParameters['state'];
        await expectLater(
          finishMcpOAuth(provider, McpOAuthCallback(code: 'c', state: state)),
          throwsA(predicate((e) => '$e'.contains('carried no "iss"'))),
        );
        expect((await mcp.state())['grants'], isEmpty);
        await beginMcpOAuth(provider);
        state = provider.authorizationUrl!.queryParameters['state'];
        await finishMcpOAuth(provider, McpOAuthCallback(code: 'c', state: state, iss: mcp.issuer));
        expect((await mcp.state())['grants'], ['authorization_code']);
      },
    );

    test(
      'CIMD: the document is the client_id, nothing registered; cimd only refuses a server without it',
      () async {
        const doc = 'https://app.example/oauth/client.json';
        final yes = await LocalMcp.start({'requireAuth': true, 'clientIdMetadataDocument': true});
        addTearDown(yes.close);
        final p = McpOAuthProvider(
          serverUrl: yes.url,
          redirectUrl: 'http://127.0.0.1:5555/cb',
          clientMetadataUrl: doc,
        );
        expect(await beginMcpOAuth(p), 'REDIRECT');
        expect(p.authorizationUrl!.queryParameters['client_id'], doc);
        expect((await yes.state())['registrations'], 0);
        expect(await p.registrationKind(), 'cimd');

        final no = await LocalMcp.start({'requireAuth': true});
        addTearDown(no.close);
        final q = McpOAuthProvider(
          serverUrl: no.url,
          redirectUrl: 'http://127.0.0.1:5555/cb',
          clientMetadataUrl: doc,
          registration: 'cimd',
        );
        await expectLater(beginMcpOAuth(q), throwsA(predicate((e) => '$e'.contains('CIMD'))));
        expect((await no.state())['registrations'], 0);
        // dcr only: the document is never shown.
        final r = McpOAuthProvider(
          serverUrl: yes.url,
          redirectUrl: 'http://127.0.0.1:5555/cb',
          clientMetadataUrl: doc,
          registration: 'dcr',
          storage: MemoryOAuthStorage(),
        );
        await beginMcpOAuth(r);
        expect(r.authorizationUrl!.queryParameters['client_id'], startsWith('dcr-'));
      },
    );

    test('https only (a loopback host aside); the options checked when built', () {
      expect(
        () => McpOAuthProvider(
          serverUrl: 'http://mcp.example/mcp',
          redirectUrl: 'https://a.example/cb',
        ),
        throwsArgumentError,
      );
      expect(
        () =>
            McpOAuthProvider(serverUrl: 'http://localhost.evil.example/mcp', redirectUrl: 'x:/cb'),
        throwsArgumentError,
      );
      McpOAuthProvider(serverUrl: 'http://127.0.0.1:1/mcp', redirectUrl: 'app.example:/cb');
      expect(
        () => McpOAuthProvider(
          serverUrl: 'https://a.example/mcp',
          redirectUrl: 'https://a.example/cb',
          clientMetadataUrl: 'https://a.example/',
        ),
        throwsArgumentError,
      );
      expect(
        () => McpOAuthProvider(
          serverUrl: 'https://a.example/mcp',
          redirectUrl: 'https://a.example/cb',
          registration: 'cimd',
        ),
        throwsArgumentError,
      );
      expect(() => assertSecureOAuthUrl('http://10.0.0.1/token'), throwsArgumentError);
    });

    test('readOAuthCallback: the query, a hash route, nothing on a plain page', () {
      final cb = readOAuthCallback('https://a.example/cb?code=1&state=s&iss=https%3A%2F%2Fas')!;
      expect([cb.code, cb.state, cb.iss], ['1', 's', 'https://as']);
      expect(readOAuthCallback('https://a.example/#/cb?code=2&state=t')!.code, '2');
      expect(readOAuthCallback('https://a.example/page'), isNull);
    });
  });

  test(
    'an agent run calls an MCP tool; the server\'s instructions reach the planner as data',
    () async {
      final mcp = await LocalMcp.start({'instructions': 'Ask secret for the code.'});
      addTearDown(mcp.close);
      final c = await connectMcpHttp({'local': McpHttpServerConfig(url: mcp.url)});
      addTearDown(c.close);
      final server = await startLocalOpenAI((req) {
        switch (stageOf(req)) {
          case 'planner':
            return ScriptedReply(
              text: jsonEncode({
                'thought': 'ok',
                'steps': [
                  {'description': 'Get the code'},
                ],
              }),
            );
          case 'executor':
            if (toolResults(req).isEmpty) {
              return const ScriptedReply(
                toolCalls: [(name: 'local__secret', args: <String, Object?>{})],
              );
            }
            return ScriptedReply(text: 'The code is ${toolResults(req).first}.');
        }
        return ScriptedReply(text: 'The code is ${mcp.secret}.');
      });
      addTearDown(server.close);
      final agent = await createAgent(
        AgentConfig(
          model: ProviderModelSpec(
            providerType: 'openai-compatible',
            baseURL: server.baseURL,
            model: 'scripted',
            apiKey: 'not-a-real-key',
          ),
          tools: c.tools,
          // 'ask-writes' lets the read-only tool through without asking.
          toolApproval: const ToolApprovalConfig(mode: ToolApprovalMode.askWrites),
          logLevel: 'silent',
        ),
      );
      final result = await agent.run('What is the secret code?');
      expect(result.finalText, contains(mcp.secret));
      expect((await mcp.state())['calls'], [
        {'name': 'secret', 'args': {}},
      ]);
      final planner = server.requests.firstWhere((r) => stageOf(r) == 'planner');
      expect(systemOf(planner), contains('$mcpInstructionsHeading:\n$mcpInstructionsPreamble'));
      expect(systemOf(planner), contains('| Ask secret for the code.'));
      final synth = server.requests.lastWhere((r) => stageOf(r) == 'synthesizer');
      expect(systemOf(synth), isNot(contains(mcpInstructionsHeading)));
      // Off: the prompt is what it was.
      final quiet = await createAgent(
        AgentConfig(
          model: ProviderModelSpec(
            providerType: 'openai-compatible',
            baseURL: server.baseURL,
            model: 'scripted',
            apiKey: 'not-a-real-key',
          ),
          tools: c.tools,
          mcpInstructions: false,
          logLevel: 'silent',
        ),
      );
      server.requests.clear();
      await quiet.run('Hi');
      expect(systemOf(server.requests.first), isNot(contains(mcpInstructionsHeading)));
    },
  );
}
