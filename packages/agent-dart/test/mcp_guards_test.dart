// MCP's client against hand-made servers, for what the shared test servers do not play: two
// renewals at once, another authorization server behind one MCP server, a client the server
// forgot, a line with no end, a stream that closes at once. No Node needed. Every test here has a
// mutation check (CLAUDE.md, "Security guards").

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:http/http.dart' as http;
import 'package:test/test.dart';

/// An MCP server and its authorization servers (`/a`, `/b`) in one.
class Servers {
  Servers._(this._server);
  final HttpServer _server;

  String get base => 'http://127.0.0.1:${_server.port}';
  String get url => '$base/mcp';
  String get metadataUrl => '$base/.well-known/oauth-protected-resource/mcp';

  /// What the protected resource names: the authorization server, and itself.
  var authorizationServer = 'a';
  String? resource;

  /// The `issuer` an authorization server's metadata states, when not its own address.
  final issuers = <String, String>{};

  var access = 'T1';
  var refresh = 'R1';
  final clients = <String>{'c1'};
  var registrations = 0;
  var unknownClient = 'invalid_client';

  /// Every token request: the authorization server it went to, and its form.
  final tokenRequests = <(String, Map<String, String>)>[];

  /// Runs while a token request (or a 401) is under way: what another tab does meanwhile.
  Future<void> Function()? meanwhile;

  /// How late a refresh that is taken is answered (a refused one is answered at once).
  var answerDelay = Duration.zero;

  Map<String, Object?> metadata(String as) => {
    'issuer': issuers[as] ?? '$base/$as',
    'authorization_endpoint': '$base/$as/authorize',
    'token_endpoint': '$base/$as/token',
    'registration_endpoint': '$base/$as/register',
  };

  static Future<Servers> start() async {
    final s = Servers._(await HttpServer.bind(InternetAddress.loopbackIPv4, 0));
    s._server.listen(s._handle);
    addTearDown(() => s._server.close(force: true));
    return s;
  }

  Future<void> _handle(HttpRequest req) async {
    final body = await utf8.decodeStream(req);
    final path = req.uri.path;
    Future<void> answer(int status, [Object? json]) async {
      req.response.statusCode = status;
      req.response.headers.contentType = ContentType.json;
      if (json != null) req.response.write(jsonEncode(json));
      await req.response.close();
    }

    if (path.startsWith('/.well-known/oauth-protected-resource')) {
      return answer(200, {
        'resource': resource ?? url,
        'authorization_servers': ['$base/$authorizationServer'],
      });
    }
    if (path.startsWith('/.well-known/oauth-authorization-server/')) {
      return answer(200, metadata(path.split('/').last));
    }
    final parts = path.split('/');
    if (parts.last == 'register') {
      final id = 'dcr-${++registrations}';
      clients.add(id);
      // Whatever it says about an issuer is not the stamp the client keeps.
      return answer(201, {'client_id': id, 'issuer': 'https://elsewhere.example'});
    }
    if (parts.last == 'token') {
      final form = Uri.splitQueryString(body);
      tokenRequests.add((parts[1], form));
      await meanwhile?.call();
      if (!clients.contains(form['client_id'])) return answer(400, {'error': unknownClient});
      if (form['refresh_token'] != refresh) return answer(400, {'error': 'invalid_grant'});
      final n = int.parse(refresh.substring(1)) + 1;
      access = 'T$n';
      refresh = 'R$n';
      final tokens = {'access_token': access, 'refresh_token': refresh, 'token_type': 'Bearer'};
      await Future<void>.delayed(answerDelay);
      return answer(200, tokens);
    }
    if (path == '/mcp') {
      if (req.headers.value('authorization') != 'Bearer $access') {
        await meanwhile?.call();
        return answer(401);
      }
      final id = (jsonDecode(body) as Map)['id'];
      return answer(200, {'jsonrpc': '2.0', 'id': id, 'result': <String, Object?>{}});
    }
    return answer(404);
  }
}

/// A provider signed in with `/a` as client `c1`, its access token no longer taken. The records
/// are saved through the public methods: they carry no `issuer`, as ones saved by 0.2.4 do not.
Future<(McpOAuthProvider, List<Uri>)> signedIn(Servers s) async {
  final asked = <Uri>[];
  final p = McpOAuthProvider(
    serverUrl: s.url,
    redirectUrl: 'http://127.0.0.1/cb',
    onRedirect: asked.add,
  );
  await p.saveDiscoveryState({
    'authorizationServerUrl': '${s.base}/a',
    'authorizationServerMetadata': s.metadata('a'),
  });
  await p.saveClientInformation({'client_id': 'c1'});
  await p.saveTokens({'access_token': 'T0', 'refresh_token': 'R1'});
  return (p, asked);
}

http.Client newClient() {
  final client = http.Client();
  addTearDown(client.close);
  return client;
}

McpTransport transport(Servers s, McpOAuthProvider p) {
  final client = newClient();
  return McpTransport(
    url: Uri.parse(s.url),
    client: client,
    auth: McpOAuthTransportAuth(p, client),
  );
}

/// A server of event streams: [handle] answers each request.
Future<String> eventServer(FutureOr<void> Function(HttpRequest req) handle) async {
  final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
  server.listen(handle);
  addTearDown(() => server.close(force: true));
  return 'http://127.0.0.1:${server.port}';
}

Future<void> openStream(HttpResponse res, String text) async {
  res.headers.contentType = ContentType('text', 'event-stream');
  res.bufferOutput = false;
  res.write(text);
  await res.flush();
}

void main() {
  group('guard: one silent renewal of a server at a time', () {
    test('two calls refused at once make one refresh, and both are answered', () async {
      final s = await Servers.start();
      s.answerDelay = const Duration(milliseconds: 200);
      final (p, asked) = await signedIn(s);
      final t = transport(s, p);
      await Future.wait([
        t.request('tools/call', {'name': 'one'}),
        t.request('tools/call', {'name': 'two'}),
      ]);
      expect(s.tokenRequests, hasLength(1));
      expect((await p.tokens())?['refresh_token'], 'R2');
      expect(asked, isEmpty);
    });

    test('a 401 for a token that was renewed meanwhile is retried, with no refresh', () async {
      final s = await Servers.start();
      final (p, _) = await signedIn(s);
      s.meanwhile = () => p.saveTokens({'access_token': s.access, 'refresh_token': s.refresh});
      await transport(s, p).request('tools/call', {'name': 'one'});
      expect(s.tokenRequests, isEmpty);
    });

    test('invalid_grant keeps a pair another tab saved while the request was under way', () async {
      final s = await Servers.start();
      final (p, asked) = await signedIn(s);
      s.meanwhile = () async {
        s.refresh = 'R7';
        await p.saveTokens({'access_token': 'T7', 'refresh_token': 'R7'});
      };
      expect(await mcpAuth(p, client: newClient()), 'AUTHORIZED');
      expect((await p.tokens())?['refresh_token'], 'R7');
      expect(asked, isEmpty);
    });

    test('invalid_grant for the refresh token still stored: deleted, and a person asked', () async {
      final s = await Servers.start();
      s.refresh = 'R9';
      final (p, asked) = await signedIn(s);
      expect(await mcpAuth(p, client: newClient()), 'REDIRECT');
      expect(await p.tokens(), isNull);
      expect(asked, hasLength(1));
    });

    test('nothing waits for a person who is signing in', () async {
      final s = await Servers.start();
      final redirected = Completer<void>();
      final p = McpOAuthProvider(
        serverUrl: s.url,
        redirectUrl: 'http://127.0.0.1/cb',
        onRedirect: (_) {
          redirected.complete();
          return Completer<void>().future; // the person never comes back
        },
      );
      final client = newClient();
      unawaited(mcpAuth(p, client: client));
      await redirected.future;
      await p.saveTokens({'access_token': 'T1'});
      expect(
        await mcpAuth(p, client: client, staleToken: '').timeout(const Duration(seconds: 5)),
        'AUTHORIZED',
      );
    });
  });

  group('guard: tokens and client are bound to the authorization server that issued them', () {
    test('another authorization server gets nothing the first one issued', () async {
      final s = await Servers.start();
      final (p, _) = await signedIn(s);
      s.authorizationServer = 'b';
      expect(await mcpAuth(p, client: newClient(), resourceMetadataUrl: s.metadataUrl), 'REDIRECT');
      expect(s.tokenRequests, isEmpty);
      expect(s.registrations, 1);
      expect(p.authorizationUrl!.path, '/b/authorize');
      expect(p.authorizationUrl!.queryParameters['client_id'], 'dcr-1');
      expect((await p.clientInformation())?['issuer'], '${s.base}/b');
    });

    test('records with no issuer go on working with the server on record, and get one', () async {
      final s = await Servers.start();
      final (p, asked) = await signedIn(s);
      expect(
        await mcpAuth(p, client: newClient(), resourceMetadataUrl: s.metadataUrl),
        'AUTHORIZED',
      );
      expect(s.registrations, 0);
      expect(asked, isEmpty);
      expect((await p.tokens())?['issuer'], '${s.base}/a');
      expect((await p.clientInformation())?['issuer'], '${s.base}/a');
    });

    test('metadata that names another issuer is not used', () async {
      final s = await Servers.start();
      s.issuers['a'] = 'https://other.example';
      final p = McpOAuthProvider(serverUrl: s.url, redirectUrl: 'http://127.0.0.1/cb');
      await expectLater(
        mcpAuth(p, client: newClient()),
        throwsA(predicate((e) => '$e'.contains('names another issuer'))),
      );
      expect(await p.discoveryState(), isNull);
      expect(s.registrations, 0);
    });

    test('... and a rediscovery of the server on record keeps what is stored', () async {
      final s = await Servers.start();
      final (p, _) = await signedIn(s);
      final recorded = s.metadata('a');
      s.issuers['a'] = 'https://other.example';
      expect(
        await mcpAuth(p, client: newClient(), resourceMetadataUrl: s.metadataUrl),
        'AUTHORIZED',
      );
      expect((await p.discoveryState())?['authorizationServerMetadata'], recorded);
    });
  });

  group('guard: a client the authorization server does not know', () {
    for (final error in ['invalid_client', 'unauthorized_client']) {
      test('$error: registered again in the same flow', () async {
        final s = await Servers.start();
        s.unknownClient = error;
        s.clients.clear();
        final (p, _) = await signedIn(s);
        expect(await mcpAuth(p, client: newClient()), 'REDIRECT');
        expect(s.registrations, 1);
        expect(p.authorizationUrl!.queryParameters['client_id'], 'dcr-1');
      });
    }

    test('forgotten between the redirect and the exchange: it does not stay', () async {
      final s = await Servers.start();
      final p = McpOAuthProvider(serverUrl: s.url, redirectUrl: 'http://127.0.0.1/cb');
      final client = newClient();
      expect(await mcpAuth(p, client: client), 'REDIRECT');
      s.clients.clear();
      await expectLater(
        mcpAuth(p, client: client, authorizationCode: 'code'),
        throwsA(isA<McpOAuthError>().having((e) => e.error, 'error', 'invalid_client')),
      );
      expect(await p.clientInformation(), isNull);
    });

    test('a refresh only forgets it and registers nothing', () async {
      final s = await Servers.start();
      s.clients.clear();
      final (p, _) = await signedIn(s);
      expect(await mcpAuth(p, client: newClient(), refreshOnly: true), 'REDIRECT');
      expect(await p.clientInformation(), isNull);
      expect(s.registrations, 0);
    });

    test('a client another tab registered meanwhile stays', () async {
      final s = await Servers.start();
      s.clients
        ..clear()
        ..add('c2');
      final (p, _) = await signedIn(s);
      s.meanwhile = () => p.saveClientInformation({'client_id': 'c2'});
      expect(await mcpAuth(p, client: newClient()), 'REDIRECT');
      expect(p.authorizationUrl!.queryParameters['client_id'], 'c2');
      expect(s.registrations, 0);
    });
  });

  test('guard: the declared resource is the server or a parent of it by whole segments', () async {
    final s = await Servers.start();
    s.resource = '${s.base}/mc';
    final p = McpOAuthProvider(serverUrl: s.url, redirectUrl: 'http://127.0.0.1/cb');
    await expectLater(
      mcpAuth(p, client: newClient()),
      throwsA(predicate((e) => '$e'.contains('does not match the MCP server'))),
    );
    expect(s.registrations, 0);
  });

  group('guard: the streams', () {
    test('a line with no end is refused at the size bound', () async {
      final base = await eventServer(
        (req) => openStream(req.response, 'data: ${'a' * 5000}'), // and then nothing
      );
      final t = McpTransport(
        url: Uri.parse('$base/mcp'),
        client: newClient(),
        maxMessageBytes: 1024,
        requestTimeoutMs: 5000,
      );
      await expectLater(t.request('tools/list', null), throwsA(isA<McpMessageTooLargeError>()));
      await t.close();
    });

    test(
      'a notice stream closed at once is not asked again in a loop, whatever retry says',
      () async {
        var gets = 0;
        final base = await eventServer((req) async {
          gets++;
          await openStream(req.response, 'retry: 0\ndata: {}\n\n');
          await req.response.close();
        });
        final t = McpTransport(url: Uri.parse('$base/mcp'), client: newClient());
        t.openNoticeStream();
        await Future<void>.delayed(const Duration(milliseconds: 1500));
        await t.close();
        expect(gets, inInclusiveRange(1, 2));
      },
    );

    test('... and one that carries no event is given up after maxRetries', () async {
      var gets = 0;
      final base = await eventServer((req) async {
        gets++;
        await openStream(req.response, '');
        await req.response.close();
      });
      final t = McpTransport(
        url: Uri.parse('$base/mcp'),
        client: newClient(),
        reconnection: const McpSseReconnection(
          initialReconnectionDelay: 10,
          maxReconnectionDelay: 10,
          reconnectionDelayGrowFactor: 1,
          maxRetries: 3,
        ),
      );
      t.openNoticeStream();
      await Future<void>.delayed(const Duration(milliseconds: 1000));
      await t.close();
      expect(gets, 4);
    });

    test('HTTP+SSE: a stream that ends while a POST is under way fails the call only', () async {
      HttpResponse? stream;
      final base = await eventServer((req) async {
        if (req.method == 'GET') {
          stream = req.response;
          await openStream(req.response, 'event: endpoint\ndata: /post\n\n');
          return;
        }
        final msg = jsonDecode(await utf8.decodeStream(req)) as Map;
        if (msg['method'] == 'initialize') {
          stream!.write(
            'data: ${jsonEncode({
              'jsonrpc': '2.0',
              'id': msg['id'],
              'result': {'protocolVersion': '2025-11-25', 'capabilities': <String, Object?>{}},
            })}\n\n',
          );
          await stream!.flush();
        } else if (msg['id'] != null) {
          await stream!.close();
          await Future<void>.delayed(const Duration(milliseconds: 200));
        }
        req.response.statusCode = 202;
        await req.response.close();
      });
      final t = McpTransport(url: Uri.parse('$base/sse'), client: newClient(), sse: true);
      await t.connect('legacy');
      await expectLater(t.request('tools/list', null), throwsA(isA<StateError>()));
      await t.close();
    });
  });
}
