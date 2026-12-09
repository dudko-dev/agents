// Enterprise-managed authorization (ID-JAG) against the REAL test IdP, MCP authorization server
// and MCP server the TypeScript cores' tests use (`packages/test-servers`, started through
// `helpers/enterprise_servers.ts`): both client authentications on both hops, the extension
// declared, a fresh grant on a 401, and every guard of `mcp/enterprise-oauth.ts` - the grant
// target read only from checked discovery, nothing sent to the authorization server when the IdP's
// answer is not an ID-JAG, the secrets never in an error, a log line or the store, the options'
// rules. Each guard has a mutation check (README, "MCP").

import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:http/http.dart' as http;
import 'package:pointycastle/export.dart';
import 'package:test/test.dart';

import 'helpers/mcp_servers.dart';

Future<Object?> callTool(ConnectedMcp c, String key, [Map<String, Object?> args = const {}]) =>
    Future.value(c.tools[key]!.execute!(args, ToolCallOptions(toolCallId: 't1')));

/// The provider the servers' generated credentials describe.
McpEnterpriseOAuthProvider providerFor(
  LocalMcp s, {
  McpOAuthStorage? storage,
  String? expectedIssuer,
  void Function(String, String)? onLog,
  Future<String> Function()? getIdToken,
}) {
  final idp = (s.info['idp'] as Map).cast<String, Object?>();
  final as = (s.info['as'] as Map).cast<String, Object?>();
  final mcp = (s.info['mcp'] as Map).cast<String, Object?>();
  final keyed = idp['clientAuthMethod'] == 'private_key_jwt';
  return McpEnterpriseOAuthProvider(
    serverUrl: mcp['url'] as String,
    clientId: as['clientId'] as String,
    clientSecret: as['clientSecret'] as String?,
    clientAuthMethod: keyed ? 'private_key_jwt' : null,
    privateKey: keyed ? (as['privateJwk'] as Map).cast<String, Object?>() : null,
    keyId: as['keyId'] as String?,
    algorithm: as['algorithm'] as String?,
    expectedIssuer: expectedIssuer ?? as['issuer'] as String,
    idp: EnterpriseIdpOptions(
      tokenEndpoint: idp['tokenEndpoint'] as String,
      issuer: idp['issuer'] as String,
      clientId: idp['clientId'] as String,
      clientSecret: idp['clientSecret'] as String?,
      clientAuthMethod: keyed ? 'private_key_jwt' : null,
      privateKey: keyed ? (idp['privateJwk'] as Map).cast<String, Object?>() : null,
      keyId: idp['keyId'] as String?,
      algorithm: idp['algorithm'] as String?,
    ),
    getIdToken: getIdToken ?? () async => (await s.send({'cmd': 'idToken'}))['idToken'] as String,
    storage: storage,
    onLog: onLog,
  );
}

String mcpUrl(LocalMcp s) => (s.info['mcp'] as Map)['url'] as String;

final client = http.Client();

void main() {
  for (final (auth, protocol) in [('secret', 'legacy'), ('private_key_jwt', 'modern')]) {
    group('$auth on both hops, a $protocol server', () {
      late LocalMcp s;
      setUpAll(
        () async => s = await LocalMcp.start({
          'clientAuth': auth,
          'protocol': protocol,
        }, 'enterprise_servers.ts'),
      );
      tearDownAll(() => s.close());

      test(
        'connects with no human step; the extension declared; a 401 gets a fresh grant',
        () async {
          final storage = MemoryOAuthStorage();
          final idToken = (await s.send({'cmd': 'idToken'}))['idToken'] as String;
          final provider = providerFor(s, storage: storage, getIdToken: () async => idToken);
          final c = await connectMcpHttp({
            'corp': McpHttpServerConfig(
              url: mcpUrl(s),
              authProvider: provider,
              protocol: protocol == 'modern' ? 'modern' : null,
            ),
          });
          addTearDown(c.close);
          expect(c.results.single.connected, isTrue, reason: c.results.single.error);
          expect(await callTool(c, 'corp__echo', {'text': 'jag'}), 'echo:jag');
          var state = await s.state();
          final exchanges = state['exchanges'] as List;
          expect(exchanges, hasLength(1));
          final ex = (exchanges.single as Map).cast<String, Object?>();
          // Hop 1: the audience and the resource are what discovery found for THIS server.
          expect(ex['audience'], (s.info['as'] as Map)['issuer']);
          expect(ex['resource'], mcpUrl(s));
          expect(ex['authMethod'], auth == 'secret' ? 'basic' : 'assertion');
          expect(ex['params'], containsAll(['subject_token', 'requested_token_type']));
          final grants = [
            for (final r in state['tokenRequests'] as List) (r as Map).cast<String, Object?>(),
          ];
          expect(grants.single['grant'], 'urn:ietf:params:oauth:grant-type:jwt-bearer');
          expect(grants.single['authMethod'], auth == 'secret' ? 'basic' : 'assertion');
          if (protocol == 'legacy') {
            final caps = (state['initializeCapabilities'] as List).last as Map;
            expect(
              (caps['extensions'] as Map).keys,
              contains(enterpriseManagedAuthorizationExtension),
            );
          }
          // Only the access token is kept: never the ID token, the ID-JAG or a credential.
          final stored = jsonEncode((storage).map);
          expect(storage.map.keys, everyElement(startsWith('mcp-enterprise-oauth:')));
          expect(stored, contains('access_token'));
          expect(stored, isNot(contains(idToken)));
          expect(stored, isNot(contains('assertion')));
          final secret = (s.info['as'] as Map)['clientSecret'];
          if (secret is String) expect(stored, isNot(contains(secret)));
          // The server stops taking the token: the next call gets a fresh grant, not a person.
          await s.send({'cmd': 'revokeTokens'});
          expect(await callTool(c, 'corp__echo', {'text': 'again'}), 'echo:again');
          state = await s.state();
          expect(state['exchanges'] as List, hasLength(2));
        },
      );
    });
  }

  group('guards', () {
    late LocalMcp s;
    setUpAll(() async => s = await LocalMcp.start({}, 'enterprise_servers.ts'));
    tearDownAll(() => s.close());
    setUp(() async {
      await s.send({'cmd': 'misbehave', 'value': <String, Object?>{}});
      await s.send({'cmd': 'faults', 'value': <String, Object?>{}});
      await s.send({'cmd': 'revokeTokens'});
    });

    Future<int> grantsSoFar() async => ((await s.state())['tokenRequests'] as List).length;

    test('an IdP answer that is not an ID-JAG: nothing reaches the authorization server', () async {
      final before = await grantsSoFar();
      for (final fault in [
        {'issuedTokenType': 'urn:ietf:params:oauth:token-type:access_token'},
        {'omitToken': true},
        {'redirectTo': 'http://127.0.0.1:9/elsewhere'},
      ]) {
        await s.send({'cmd': 'misbehave', 'value': fault});
        final p = providerFor(s);
        final err = await p
            .authorize(client: client)
            .then<Object?>((_) => null, onError: (Object e) => e);
        expect(err, isA<EnterpriseOAuthError>(), reason: '$fault');
        expect((err! as EnterpriseOAuthError).hop, 'idp');
        if (fault.containsKey('redirectTo')) {
          // Not followed: the body holds the ID token and the client's credential.
          expect('$err', contains('a redirect was refused'));
        }
        expect(await p.tokens(), isNull);
      }
      expect(await grantsSoFar(), before);
    });

    test(
      'the server fails with the error that names who refused; the connect reports it',
      () async {
        await s.send({
          'cmd': 'misbehave',
          'value': {'deny': 'not for you'},
        });
        final c = await connectMcpHttp({
          'corp': McpHttpServerConfig(url: mcpUrl(s), authProvider: providerFor(s)),
        });
        expect(c.results.single.connected, isFalse);
        expect(c.results.single.error, contains('Enterprise IdP token exchange failed'));
        expect(c.results.single.error, contains('access_denied'));
      },
    );

    test('secrets never in an error, nor in a log line: a careless IdP and AS echo them', () async {
      final idToken = (await s.send({'cmd': 'idToken'}))['idToken'] as String;
      final idpSecret = (s.info['idp'] as Map)['clientSecret'] as String;
      final asSecret = (s.info['as'] as Map)['clientSecret'] as String;
      await s.send({
        'cmd': 'misbehave',
        'value': {'echoRequest': true},
      });
      final logs = <String>[];
      var p = providerFor(s, getIdToken: () async => idToken, onLog: (_, m) => logs.add(m));
      var err = await p
          .authorize(client: client)
          .then<Object?>((_) => null, onError: (Object e) => e);
      expect(err, isA<EnterpriseOAuthError>());
      expect('$err', contains('[redacted]'));
      for (final secret in [idToken, idpSecret, Uri.encodeQueryComponent(idToken)]) {
        expect('$err', isNot(contains(secret)));
      }
      await s.send({'cmd': 'misbehave', 'value': <String, Object?>{}});
      await s.send({
        'cmd': 'faults',
        'value': {'echoRequest': true},
      });
      p = providerFor(s, getIdToken: () async => idToken, onLog: (_, m) => logs.add(m));
      err = await p.authorize(client: client).then<Object?>((_) => null, onError: (Object e) => e);
      expect((err! as EnterpriseOAuthError).hop, 'authorization-server');
      expect(
        '$err',
        'MCP authorization server refused the ID-JAG grant: invalid_request (HTTP 400)',
      );
      expect(logs, isNotEmpty);
      final said = logs.join('\n');
      expect(said, contains('[redacted]'));
      for (final secret in [asSecret, idpSecret]) {
        expect(said, isNot(contains(secret)));
      }
      // The ID-JAG itself (a JWT the IdP signed) is never in the log either.
      expect(said, isNot(matches(RegExp(r'eyJ[A-Za-z0-9_-]+\.eyJ'))));
    });

    test('an authorization server that refuses the grant: a short typed error', () async {
      await s.send({
        'cmd': 'faults',
        'value': {
          'refuseGrant': {'error': 'invalid_grant', 'description': 'nope'},
        },
      });
      final err = await providerFor(
        s,
      ).authorize(client: client).then<Object?>((_) => null, onError: (Object e) => e);
      expect(err, isA<EnterpriseOAuthError>());
      expect((err! as EnterpriseOAuthError).code, 'invalid_grant');
      expect('$err', 'MCP authorization server refused the ID-JAG grant: invalid_grant (HTTP 400)');
    });

    test('another authorization server than expectedIssuer: the IdP is never asked', () async {
      final before = ((await s.state())['exchanges'] as List).length;
      final p = providerFor(s, expectedIssuer: 'https://as.other.example');
      final err = await p
          .authorize(client: client)
          .then<Object?>((_) => null, onError: (Object e) => e);
      expect((err! as EnterpriseOAuthError).hop, 'discovery');
      expect('$err', contains('expected "https://as.other.example"'));
      expect(((await s.state())['exchanges'] as List).length, before);
      expect(await p.discoveryState(), isNull);
      // Through the connector: a person cannot fix it either - the server needs authorization.
      final c = await connectMcpHttp({
        'corp': McpHttpServerConfig(
          url: mcpUrl(s),
          authProvider: providerFor(s, expectedIssuer: 'https://as.other.example'),
        ),
      });
      expect(c.results.single.connected, isFalse);
      expect(((await s.state())['exchanges'] as List).length, before);
    });

    test('a discovery that fails: nothing kept of the last one, the hop said', () async {
      final storage = MemoryOAuthStorage();
      final p = providerFor(s, storage: storage);
      await p.authorize(client: client);
      expect(await p.discoveryState(), isNotNull);
      final err = await p
          .authorize(client: client, resourceMetadataUrl: 'http://127.0.0.1:9/.well-known/x')
          .then<Object?>((_) => null, onError: (Object e) => e);
      expect((err! as EnterpriseOAuthError).hop, 'discovery');
      expect('$err', startsWith('Enterprise MCP authorization: discovery failed'));
      expect(await p.discoveryState(), isNull);
    });

    test('getIdToken that throws: its words are not repeated', () async {
      final err = await providerFor(
        s,
        getIdToken: () async => throw StateError('tok-123-secret'),
      ).authorize(client: client).then<Object?>((_) => null, onError: (Object e) => e);
      expect((err! as EnterpriseOAuthError).hop, 'idp');
      expect('$err', isNot(contains('tok-123')));
    });
  });

  group('enterpriseGrantTarget (discovery, guard)', () {
    Map<String, Object?> state({
      String asUrl = 'https://as.example',
      Object? issuer = 'https://as.example',
      String? token = 'https://as.example/token',
      String? resource = 'https://mcp.example/mcp',
    }) => {
      'authorizationServerUrl': asUrl,
      'authorizationServerMetadata': {'issuer': ?issuer, 'token_endpoint': ?token},
      if (resource != null) 'resourceMetadata': {'resource': resource},
    };
    const server = 'https://mcp.example/mcp';

    test('the issuer is the URL the metadata was fetched for, and the expected one', () {
      final t = enterpriseGrantTarget(server, state(), 'https://as.example/');
      expect(t.audience, 'https://as.example');
      expect(t.resource, server);
      expect(t.tokenEndpoint, 'https://as.example/token');
      Matcher refused(String text) => throwsA(
        isA<EnterpriseOAuthError>()
            .having((e) => e.hop, 'hop', 'discovery')
            .having((e) => e.message, 'message', contains(text)),
      );
      expect(() => enterpriseGrantTarget(server, null), refused('nothing is known'));
      expect(() => enterpriseGrantTarget(server, state(issuer: null)), refused('no metadata'));
      expect(
        () => enterpriseGrantTarget(server, state(issuer: 'https://honest.example')),
        refused('names another issuer'),
      );
      expect(
        () => enterpriseGrantTarget(server, state(), 'https://as.other.example'),
        refused('expected'),
      );
      expect(
        () => enterpriseGrantTarget(
          server,
          state(asUrl: 'http://as.example', issuer: 'http://as.example'),
        ),
        refused('requires https'),
      );
      expect(
        () => enterpriseGrantTarget(server, state(token: 'http://as.example/token')),
        refused('requires https'),
      );
      expect(
        () => enterpriseGrantTarget(server, state(resource: 'https://mcp.example/other')),
        refused('does not cover'),
      );
      expect(
        () => enterpriseGrantTarget(server, state(resource: 'https://evil.example/mcp')),
        refused('does not cover'),
      );
      // A parent path on the same origin covers it.
      expect(
        enterpriseGrantTarget(server, state(resource: 'https://mcp.example/')).resource,
        'https://mcp.example/',
      );
    });
  });

  group('options (guard: a credential never goes where nobody chose)', () {
    EnterpriseIdpOptions idp({
      String? method,
      String? issuer = 'https://idp.example',
      Map<String, Object?>? key,
      String? secret,
      String? audience,
    }) => EnterpriseIdpOptions(
      tokenEndpoint: 'https://idp.example/token',
      clientId: 'c',
      issuer: issuer,
      clientAuthMethod: method,
      privateKey: key,
      algorithm: key == null ? null : 'ES256',
      clientSecret: secret,
      assertionAudience: audience,
    );
    McpEnterpriseOAuthProvider make({
      String serverUrl = 'https://mcp.example/mcp',
      String clientId = 'c',
      String? secret,
      String? method,
      Map<String, Object?>? key,
      String? expectedIssuer,
      EnterpriseIdpOptions? idpOptions,
      String? assertionType,
    }) => McpEnterpriseOAuthProvider(
      serverUrl: serverUrl,
      clientId: clientId,
      clientSecret: secret,
      clientAuthMethod: method,
      privateKey: key,
      algorithm: key == null ? null : 'ES256',
      expectedIssuer: expectedIssuer,
      idp: idpOptions ?? idp(),
      getIdToken: () => 't',
      assertionType: assertionType,
    );
    final key = {'kty': 'EC', 'crv': 'P-256', 'd': 'AQ', 'x': 'AQ', 'y': 'AQ'};

    test('each rule', () {
      Matcher says(String text) =>
          throwsA(isA<ArgumentError>().having((e) => '${e.message}', 'message', contains(text)));
      expect(make, returnsNormally);
      expect(() => make(secret: 's'), says('clientSecret needs expectedIssuer'));
      expect(() => make(method: 'private_key_jwt', key: key), says('needs expectedIssuer'));
      expect(() => make(method: 'private_key_jwt'), says('needs privateKey'));
      expect(() => make(key: key), says('privateKey is only used'));
      expect(
        () => make(
          clientId: 'https://app.example/client.json',
          secret: 's',
          expectedIssuer: 'https://as.example',
        ),
        says('cannot be used with clientSecret'),
      );
      expect(() => make(clientId: 'https://app.example/'), says('non-root path'));
      expect(() => make(method: 'client_secret_post'), says('needs clientSecret'));
      expect(
        () => make(method: 'none', secret: 's', expectedIssuer: 'https://as.example'),
        says('not used with'),
      );
      expect(() => make(assertionType: 'JWT'), says('only used with'));
      expect(
        () => make(
          idpOptions: idp(method: 'private_key_jwt', key: key, issuer: null),
        ),
        says('needs idp.issuer'),
      );
      expect(
        () => make(
          idpOptions: idp(
            method: 'private_key_jwt',
            key: key,
            issuer: null,
            audience: 'token-endpoint',
          ),
        ),
        returnsNormally,
      );
      expect(() => make(idpOptions: idp(key: key)), says('idp.privateKey is only used'));
      expect(() => make(idpOptions: idp(audience: 'everyone')), says("must be 'issuer'"));
      expect(() => make(serverUrl: 'http://mcp.example/mcp'), throwsArgumentError);
      expect(
        () => McpEnterpriseOAuthProvider(
          serverUrl: 'https://mcp.example/mcp',
          clientId: 'c',
          idp: const EnterpriseIdpOptions(tokenEndpoint: 'http://idp.example/token', clientId: 'c'),
          getIdToken: () => 't',
        ),
        throwsArgumentError,
      );
    });
  });

  group('createClientAssertion (the three families, verified)', () {
    BigInt b(Object? s) {
      final bytes = base64Url.decode(base64Url.normalize(s! as String));
      return bytes.fold(BigInt.zero, (n, x) => (n << 8) | BigInt.from(x));
    }

    String enc(BigInt n) {
      final out = <int>[];
      var v = n;
      while (v > BigInt.zero) {
        out.insert(0, (v & BigInt.from(0xff)).toInt());
        v = v >> 8;
      }
      return base64Url.encode(out).replaceAll('=', '');
    }

    SecureRandom rnd() =>
        FortunaRandom()
          ..seed(KeyParameter(Uint8List.fromList(List.generate(32, (i) => i * 7 + 1))));

    Map<String, Object?> claims(String jwt, int part) =>
        (jsonDecode(utf8.decode(base64Url.decode(base64Url.normalize(jwt.split('.')[part]))))
                as Map)
            .cast();

    test('ES256: the claims, the typ, a signature the public key verifies', () {
      final gen = ECKeyGenerator()
        ..init(ParametersWithRandom(ECKeyGeneratorParameters(ECCurve_secp256r1()), rnd()));
      final pair = gen.generateKeyPair();
      final priv = pair.privateKey;
      final pub = pair.publicKey;
      final jwt = createClientAssertion(
        clientId: 'client-1',
        audience: 'https://as.example',
        privateKey: {'kty': 'EC', 'crv': 'P-256', 'd': enc(priv.d!)},
        algorithm: 'ES256',
        keyId: 'k1',
      );
      final header = claims(jwt, 0);
      final payload = claims(jwt, 1);
      expect(header, {'alg': 'ES256', 'typ': 'client-authentication+jwt', 'kid': 'k1'});
      expect(payload['iss'], 'client-1');
      expect(payload['sub'], 'client-1');
      expect(payload['aud'], 'https://as.example');
      expect((payload['exp']! as int) - (payload['iat']! as int), 60);
      expect(payload['jti'], matches(RegExp(r'^[0-9a-f-]{36}$')));
      final sig = base64Url.decode(base64Url.normalize(jwt.split('.')[2]));
      expect(sig, hasLength(64));
      final verifier = ECDSASigner(SHA256Digest())
        ..init(false, PublicKeyParameter<ECPublicKey>(pub));
      final input = Uint8List.fromList(utf8.encode(jwt.substring(0, jwt.lastIndexOf('.'))));
      BigInt big(List<int> x) => x.fold(BigInt.zero, (n, v) => (n << 8) | BigInt.from(v));
      expect(
        verifier.verifySignature(input, ECSignature(big(sig.sublist(0, 32)), big(sig.sublist(32)))),
        isTrue,
      );
      // typ JWT on request; a key of another curve or kind is refused, never used.
      expect(
        claims(
          createClientAssertion(
            clientId: 'c',
            audience: 'a',
            privateKey: {'kty': 'EC', 'crv': 'P-256', 'd': enc(priv.d!)},
            algorithm: 'ES256',
            type: 'JWT',
          ),
          0,
        )['typ'],
        'JWT',
      );
      expect(
        () => createClientAssertion(
          clientId: 'c',
          audience: 'a',
          privateKey: {'kty': 'EC', 'crv': 'P-256', 'd': enc(priv.d!)},
          algorithm: 'ES384',
        ),
        throwsA(isA<StateError>().having((e) => e.message, 'message', contains('could not sign'))),
      );
      expect(
        () => createClientAssertion(
          clientId: 'c',
          audience: 'a',
          privateKey: {'kty': 'EC', 'crv': 'P-256', 'x': 'AQ'},
          algorithm: 'ES256',
        ),
        throwsStateError,
      );
    });

    test('RS256 and PS256: verified with the public key', () {
      final gen = RSAKeyGenerator()
        ..init(
          ParametersWithRandom(RSAKeyGeneratorParameters(BigInt.from(65537), 2048, 64), rnd()),
        );
      final pair = gen.generateKeyPair();
      final priv = pair.privateKey;
      final pub = pair.publicKey;
      final jwk = {
        'kty': 'RSA',
        'n': enc(priv.modulus!),
        'e': 'AQAB',
        'd': enc(priv.privateExponent!),
        'p': enc(priv.p!),
        'q': enc(priv.q!),
      };
      expect(b(jwk['n']), priv.modulus);
      for (final alg in ['RS256', 'PS256']) {
        final jwt = createClientAssertion(
          clientId: 'c',
          audience: 'a',
          privateKey: jwk,
          algorithm: alg,
        );
        final input = Uint8List.fromList(utf8.encode(jwt.substring(0, jwt.lastIndexOf('.'))));
        final sig = Uint8List.fromList(base64Url.decode(base64Url.normalize(jwt.split('.')[2])));
        final bool ok;
        if (alg == 'RS256') {
          ok =
              (RSASigner(SHA256Digest(), '0609608648016503040201')
                    ..init(false, PublicKeyParameter<RSAPublicKey>(pub)))
                  .verifySignature(input, RSASignature(sig));
        } else {
          ok =
              (PSSSigner(RSAEngine(), SHA256Digest(), SHA256Digest())..init(
                    false,
                    ParametersWithSaltConfiguration(
                      PublicKeyParameter<RSAPublicKey>(pub),
                      rnd(),
                      32,
                    ),
                  ))
                  .verifySignature(input, PSSSignature(sig));
        }
        expect(ok, isTrue, reason: alg);
      }
      expect(
        () => createClientAssertion(
          clientId: 'c',
          audience: 'a',
          privateKey: jwk,
          algorithm: 'ES256',
        ),
        throwsStateError,
      );
    });
  });

  group('a signer in place of the JWK (EnterpriseAssertionSigner)', () {
    late LocalMcp s;
    setUpAll(
      () async => s = await LocalMcp.start({
        'clientAuth': 'private_key_jwt',
        'protocol': 'modern',
      }, 'enterprise_servers.ts'),
    );
    tearDownAll(() => s.close());

    test('both hops sign through it; the provider never holds the key', () async {
      final idp = (s.info['idp'] as Map).cast<String, Object?>();
      final as = (s.info['as'] as Map).cast<String, Object?>();
      final idpSigner = _JwkSigner((idp['privateJwk'] as Map).cast());
      final asSigner = _JwkSigner((as['privateJwk'] as Map).cast());
      final logs = <String>[];
      final provider = McpEnterpriseOAuthProvider(
        serverUrl: mcpUrl(s),
        clientId: as['clientId'] as String,
        clientAuthMethod: 'private_key_jwt',
        privateKey: asSigner,
        keyId: as['keyId'] as String?,
        algorithm: as['algorithm'] as String?,
        expectedIssuer: as['issuer'] as String,
        idp: EnterpriseIdpOptions(
          tokenEndpoint: idp['tokenEndpoint'] as String,
          issuer: idp['issuer'] as String,
          clientId: idp['clientId'] as String,
          clientAuthMethod: 'private_key_jwt',
          privateKey: idpSigner,
          keyId: idp['keyId'] as String?,
          algorithm: idp['algorithm'] as String?,
        ),
        getIdToken: () async => (await s.send({'cmd': 'idToken'}))['idToken'] as String,
        onLog: (_, m) => logs.add(m),
      );
      final c = await connectMcpHttp({
        'corp': McpHttpServerConfig(url: mcpUrl(s), authProvider: provider, protocol: 'modern'),
      });
      addTearDown(c.close);
      expect(c.results.single.connected, isTrue, reason: c.results.single.error);
      expect(await callTool(c, 'corp__echo', {'text': 'signed'}), 'echo:signed');
      expect(idpSigner.calls, 1);
      expect(asSigner.calls, 1);
      final state = await s.state();
      expect(((state['exchanges'] as List).single as Map)['authMethod'], 'assertion');
    });

    test('a signer that fails: the same short error, nothing of it repeated', () async {
      final idp = (s.info['idp'] as Map).cast<String, Object?>();
      final as = (s.info['as'] as Map).cast<String, Object?>();
      final provider = McpEnterpriseOAuthProvider(
        serverUrl: mcpUrl(s),
        clientId: as['clientId'] as String,
        clientAuthMethod: 'private_key_jwt',
        privateKey: _JwkSigner((as['privateJwk'] as Map).cast()),
        algorithm: 'ES256',
        expectedIssuer: as['issuer'] as String,
        idp: EnterpriseIdpOptions(
          tokenEndpoint: idp['tokenEndpoint'] as String,
          issuer: idp['issuer'] as String,
          clientId: idp['clientId'] as String,
          clientAuthMethod: 'private_key_jwt',
          privateKey: _FailingSigner(),
          algorithm: 'ES256',
        ),
        getIdToken: () async => (await s.send({'cmd': 'idToken'}))['idToken'] as String,
      );
      await expectLater(
        provider.authorize(client: client),
        throwsA(
          isA<EnterpriseOAuthError>()
              .having((e) => e.message, 'message', contains('could not sign the client assertion'))
              .having((e) => e.message, 'message', isNot(contains('hsm-pin-1234'))),
        ),
      );
    });

    test('generateEs256PrivateJwk: a fresh P-256 key; its signature verifies with publicJwkOf', () {
      final jwk = generateEs256PrivateJwk();
      expect(jwk.keys.toSet(), {'kty', 'crv', 'x', 'y', 'd'});
      expect(generateEs256PrivateJwk()['d'], isNot(jwk['d']));
      final public = publicJwkOf(jwk);
      expect(public.containsKey('d'), isFalse);
      expect(public['x'], jwk['x']);
      BigInt big(Object? b64) => base64Url
          .decode(base64Url.normalize(b64! as String))
          .fold(BigInt.zero, (n, v) => (n << 8) | BigInt.from(v));
      final curve = ECCurve_secp256r1();
      final q = curve.curve.createPoint(big(public['x']), big(public['y']));
      final input = utf8.encode('header.payload');
      final sig = jwsSign('ES256', jwk, input);
      final verifier = ECDSASigner(SHA256Digest())
        ..init(false, PublicKeyParameter<ECPublicKey>(ECPublicKey(q, curve)));
      expect(
        verifier.verifySignature(
          Uint8List.fromList(input),
          ECSignature(
            big(base64Url.encode(sig.sublist(0, 32))),
            big(base64Url.encode(sig.sublist(32))),
          ),
        ),
        isTrue,
      );
    });

    test('guard: privateKey is a JWK or a signer, nothing else', () {
      expect(
        () => McpEnterpriseOAuthProvider(
          serverUrl: 'https://mcp.example/mcp',
          clientId: 'c',
          clientAuthMethod: 'private_key_jwt',
          privateKey: 'not a key',
          algorithm: 'ES256',
          expectedIssuer: 'https://as.example',
          idp: const EnterpriseIdpOptions(tokenEndpoint: 'https://idp.example/t', clientId: 'c'),
          getIdToken: () => 't',
        ),
        throwsA(
          isA<ArgumentError>().having(
            (e) => '${e.message}',
            'message',
            contains('privateKey must be a private JWK or an EnterpriseAssertionSigner'),
          ),
        ),
      );
    });
  });
}

class _JwkSigner implements EnterpriseAssertionSigner {
  _JwkSigner(this._jwk);
  final Map<String, Object?> _jwk;
  int calls = 0;
  @override
  Future<List<int>> sign(String algorithm, List<int> input) async {
    calls += 1;
    return jwsSign(algorithm, _jwk, input);
  }
}

class _FailingSigner implements EnterpriseAssertionSigner {
  @override
  Future<List<int>> sign(String algorithm, List<int> input) async =>
      throw StateError('the keystore refused: hsm-pin-1234');
}
