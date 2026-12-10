// The enterprise client key on mobile and desktop (`enterprise_key_io.dart`): the private JWK only
// in the vault, read at signing time and never kept in the object; the public JWK without a
// private member; made or imported once; and an enterprise sign-in that signs both hops with it
// against the real test IdP and authorization server. A security boundary: each `guard:` is
// mutation-checked (keep the JWK in a field, put `d` in the public JWK, write the key elsewhere).

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/src/mcp/enterprise_key_io.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/mcp_servers.dart';

/// A vault that counts its reads and remembers every write.
class _CountingVault extends MemoryVaultForTests {
  int reads = 0;
  final writes = <String>[];
  @override
  Future<String?> getSecret(String id) {
    reads += 1;
    return super.getSecret(id);
  }

  @override
  Future<void> setSecret(String id, String value) {
    writes.add(id);
    return super.setSecret(id, value);
  }
}

void main() {
  test('on this platform openMcpEnterpriseKey is the vault key', () async {
    final key = await openMcpEnterpriseKey(keyId: 'k1', vault: MemoryVaultForTests());
    expect(key, isA<VaultEnterpriseKey>());
    expect(key.algorithm, 'ES256');
  });

  test('guard: made once, kept only in the vault, under its id, as a private P-256 JWK', () async {
    final vault = _CountingVault();
    final key = await openMcpEnterpriseKey(keyId: 'corp-1', vault: vault);
    expect(vault.writes, ['mcp-enterprise-key:corp-1']);
    final stored = (jsonDecode(vault.raw['mcp-enterprise-key:corp-1']!) as Map).cast();
    expect(stored.keys.toSet(), {'kty', 'crv', 'x', 'y', 'd'});
    // Opened again: the same key, nothing written.
    final again = await openMcpEnterpriseKey(keyId: 'corp-1', vault: vault);
    expect(vault.writes, hasLength(1));
    expect(await again.publicJwk(), await key.publicJwk());
  });

  test('guard: the public JWK has no private member', () async {
    final key = await openMcpEnterpriseKey(keyId: 'pub', vault: MemoryVaultForTests());
    final jwk = await key.publicJwk();
    expect(jwk.keys.toSet(), {'kty', 'crv', 'x', 'y', 'kid', 'alg', 'use'});
    expect(jwk['kid'], 'pub');
    expect(jsonEncode(jwk), isNot(contains('"d"')));
  });

  test('guard: the key is read from the vault for each signature, never kept', () async {
    final vault = _CountingVault();
    final key = await openMcpEnterpriseKey(keyId: 'reads', vault: vault);
    final before = vault.reads;
    final a = await key.sign('ES256', utf8.encode('one'));
    final b = await key.sign('ES256', utf8.encode('two'));
    expect(a, hasLength(64));
    expect(b, hasLength(64));
    expect(vault.reads - before, 2);
    // Gone from the vault: the object cannot sign from memory.
    await key.delete();
    await expectLater(key.sign('ES256', [1]), throwsStateError);
  });

  test('a signature verifies with the public JWK; ES256 only', () async {
    final vault = MemoryVaultForTests();
    final key = await openMcpEnterpriseKey(keyId: 'v', vault: vault);
    final private = (jsonDecode(vault.raw['mcp-enterprise-key:v']!) as Map).cast<String, Object?>();
    // Deterministic nonces (RFC 6979): the core's signer with the same JWK gives the same bytes.
    expect(await key.sign('ES256', [1, 2, 3]), jwsSign('ES256', private, [1, 2, 3]));
    await expectLater(key.sign('RS256', [1]), throwsArgumentError);
  });

  test('import once; a second import under the same id is refused; ids and keys checked', () async {
    final vault = MemoryVaultForTests();
    final jwk = generateEs256PrivateJwk();
    final key = await openMcpEnterpriseKey(keyId: 'imp', vault: vault, importJwk: jwk);
    expect((await key.publicJwk())['x'], jwk['x']);
    await expectLater(
      openMcpEnterpriseKey(keyId: 'imp', vault: vault, importJwk: generateEs256PrivateJwk()),
      throwsStateError,
    );
    expect(() => openMcpEnterpriseKey(keyId: 'bad id', vault: vault), throwsArgumentError);
    expect(() => openMcpEnterpriseKey(keyId: '', vault: vault), throwsArgumentError);
    expect(
      () => openMcpEnterpriseKey(
        keyId: 'rsa',
        vault: vault,
        importJwk: {'kty': 'RSA', 'n': 'AQ', 'd': 'AQ'},
      ),
      throwsArgumentError,
    );
    expect(
      () => openMcpEnterpriseKey(keyId: 'pub-only', vault: vault, importJwk: publicJwkOf(jwk)),
      throwsArgumentError,
    );
    // Every member there, but another curve: refused.
    expect(
      () => openMcpEnterpriseKey(keyId: 'p384', vault: vault, importJwk: {...jwk, 'crv': 'P-384'}),
      throwsArgumentError,
    );
  });

  test('an enterprise sign-in signs both hops with vault keys (private_key_jwt)', () async {
    final s = await LocalMcp.start(const {
      'clientAuth': 'private_key_jwt',
      'protocol': 'modern',
    }, 'enterprise_servers.ts');
    addTearDown(s.close);
    final idp = (s.info['idp'] as Map).cast<String, Object?>();
    final as = (s.info['as'] as Map).cast<String, Object?>();
    final url = (s.info['mcp'] as Map)['url'] as String;
    final vault = MemoryVaultForTests();
    // The servers registered these keys: imported once into the vault, used from there.
    final idpKey = await openMcpEnterpriseKey(
      keyId: 'idp-key',
      vault: vault,
      importJwk: (idp['privateJwk'] as Map).cast(),
    );
    final asKey = await openMcpEnterpriseKey(
      keyId: 'as-key',
      vault: vault,
      importJwk: (as['privateJwk'] as Map).cast(),
    );
    final provider = McpEnterpriseOAuthProvider(
      serverUrl: url,
      clientId: as['clientId'] as String,
      clientAuthMethod: 'private_key_jwt',
      privateKey: asKey,
      keyId: as['keyId'] as String?,
      algorithm: as['algorithm'] as String?,
      expectedIssuer: as['issuer'] as String,
      idp: EnterpriseIdpOptions(
        tokenEndpoint: idp['tokenEndpoint'] as String,
        issuer: idp['issuer'] as String,
        clientId: idp['clientId'] as String,
        clientAuthMethod: 'private_key_jwt',
        privateKey: idpKey,
        keyId: idp['keyId'] as String?,
        algorithm: idp['algorithm'] as String?,
      ),
      getIdToken: () async => (await s.send({'cmd': 'idToken'}))['idToken'] as String,
    );
    final c = await connectMcpHttp({
      'corp': McpHttpServerConfig(url: url, authProvider: provider, protocol: 'modern'),
    });
    addTearDown(c.close);
    expect(c.results.single.connected, isTrue, reason: c.results.single.error);
    expect(
      await c.tools['corp__echo']!.execute!({'text': 'k'}, ToolCallOptions(toolCallId: 't')),
      'echo:k',
    );
    final state = await s.state();
    expect(((state['exchanges'] as List).single as Map)['authMethod'], 'assertion');
  });
}
