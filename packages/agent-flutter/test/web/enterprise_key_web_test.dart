// The enterprise client key in a real browser (`flutter test --platform chrome test/web`): an ECDSA
// P-256 CryptoKey made or imported NON-EXTRACTABLE and kept in IndexedDB; what IndexedDB holds is
// that key and the public JWK (never a private member); a signature verifies with the public JWK
// through WebCrypto; the private key cannot be exported. A security boundary: each `guard:` is
// mutation-checked (make the key extractable / store the private JWK beside it: it fails).

@TestOn('browser')
library;

import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/src/mcp/enterprise_key_web.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:web/web.dart' as web;

String _ns() => 'enterprise-key-test-${DateTime.now().microsecondsSinceEpoch}';

Future<bool> _verify(Map<String, Object?> publicJwk, List<int> data, List<int> sig) async {
  final subtle = web.window.crypto.subtle;
  final jwk = JSObject()
    ..setProperty('kty'.toJS, 'EC'.toJS)
    ..setProperty('crv'.toJS, 'P-256'.toJS)
    ..setProperty('x'.toJS, (publicJwk['x']! as String).toJS)
    ..setProperty('y'.toJS, (publicJwk['y']! as String).toJS);
  final alg = JSObject()
    ..setProperty('name'.toJS, 'ECDSA'.toJS)
    ..setProperty('namedCurve'.toJS, 'P-256'.toJS);
  final key = await subtle.importKey('jwk', jwk, alg, true, ['verify'.toJS].toJS).toDart;
  final params = JSObject()
    ..setProperty('name'.toJS, 'ECDSA'.toJS)
    ..setProperty('hash'.toJS, 'SHA-256'.toJS);
  final ok = await subtle
      .verify(params, key, Uint8List.fromList(sig).toJS, Uint8List.fromList(data).toJS)
      .toDart;
  return (ok as JSBoolean).toDart;
}

void _guardRecord(JSObject record) {
  final key = record.getProperty<JSObject>('privateKey'.toJS);
  expect(key.getProperty<JSBoolean>('extractable'.toJS).toDart, isFalse);
  expect(key.getProperty<JSString>('type'.toJS).toDart, 'private');
  final algorithm = key.getProperty<JSObject>('algorithm'.toJS);
  expect(algorithm.getProperty<JSString>('name'.toJS).toDart, 'ECDSA');
  expect(algorithm.getProperty<JSString>('namedCurve'.toJS).toDart, 'P-256');
  // Nothing else but the key and the public JWK: no private member anywhere in the record.
  final keys = (globalContext.getProperty<JSObject>(
    'Object'.toJS,
  )).callMethod<JSArray<JSString>>('keys'.toJS, record).toDart.map((k) => k.toDart).toSet();
  expect(keys, {'privateKey', 'publicJwk'});
  final public = jsonDecode(record.getProperty<JSString>('publicJwk'.toJS).toDart) as Map;
  expect(public.containsKey('d'), isFalse);
}

void main() {
  test('openMcpEnterpriseKey in a browser is the WebCrypto key', () async {
    final key = await openMcpEnterpriseKey(keyId: 'k', namespace: _ns());
    expect(key, isA<WebCryptoEnterpriseKey>());
  });

  test('guard: a made key is a non-extractable P-256 CryptoKey; it signs; it persists', () async {
    final ns = _ns();
    final key = await openMcpEnterpriseKey(keyId: 'made', namespace: ns);
    _guardRecord(await (key as WebCryptoEnterpriseKey).rawRecordForTests());
    final data = utf8.encode('header.payload');
    final sig = await key.sign('ES256', data);
    expect(sig, hasLength(64));
    final public = await key.publicJwk();
    expect(public.keys.toSet(), {'kty', 'crv', 'x', 'y', 'kid', 'alg', 'use'});
    expect(await _verify(public, data, sig), isTrue);
    // Opened again (a reload): the same key.
    final again = await openMcpEnterpriseKey(keyId: 'made', namespace: ns);
    expect(await again.publicJwk(), public);
    expect(await _verify(public, data, await again.sign('ES256', data)), isTrue);
  });

  test('guard: the private key cannot be exported', () async {
    final key = await openMcpEnterpriseKey(keyId: 'x', namespace: _ns()) as WebCryptoEnterpriseKey;
    final record = await key.rawRecordForTests();
    final privateKey = record.getProperty<web.CryptoKey>('privateKey'.toJS);
    await expectLater(
      web.window.crypto.subtle.exportKey('jwk', privateKey).toDart,
      throwsA(anything),
    );
  });

  test('guard: an imported key is non-extractable too; its JWK is not kept', () async {
    final jwk = generateEs256PrivateJwk();
    final key =
        await openMcpEnterpriseKey(keyId: 'imp', namespace: _ns(), importJwk: jwk)
            as WebCryptoEnterpriseKey;
    final record = await key.rawRecordForTests();
    _guardRecord(record);
    expect(
      record.getProperty<JSString>('publicJwk'.toJS).toDart,
      isNot(contains(jwk['d']! as String)),
    );
    final data = [1, 2, 3];
    expect(await _verify(publicJwkOf(jwk), data, await key.sign('ES256', data)), isTrue);
    await expectLater(
      openMcpEnterpriseKey(
        keyId: 'imp',
        namespace: key.dbName.replaceAll('-mcp-keys', ''),
        importJwk: jwk,
      ),
      throwsStateError,
    );
  });

  test('ES256 only; deleted is gone', () async {
    final key = await openMcpEnterpriseKey(keyId: 'gone', namespace: _ns());
    await expectLater(key.sign('RS256', [1]), throwsArgumentError);
    await key.delete();
    await expectLater(key.sign('ES256', [1]), throwsStateError);
  });
}
