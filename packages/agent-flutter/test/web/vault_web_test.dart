// The web vault in a real browser (`flutter test --platform chrome test/web`): the key is a
// NON-EXTRACTABLE AES-GCM CryptoKey kept in IndexedDB, what IndexedDB holds for a secret is
// ciphertext with a fresh IV (never the text), and the secret comes back. A security boundary:
// each `guard:` is mutation-checked (make the key extractable / store the plain text: it fails).

@TestOn('browser')
library;

import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:typed_data';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/src/vault/vault_web.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('defaultVault in a browser is the WebCrypto vault', () {
    expect(defaultVault(), isA<WebCryptoVault>());
  });

  test('a secret comes back; listing and deleting', () async {
    final v = WebCryptoVault(
      dbName: 'vault-test-roundtrip-${DateTime.now().microsecondsSinceEpoch}',
    );
    await v.setSecret('a', 'sk-secret-1');
    await v.setSecret('b', 'ключ 2');
    expect(await v.getSecret('a'), 'sk-secret-1');
    expect(await v.getSecret('b'), 'ключ 2');
    expect((await v.listSecretIds())..sort(), ['a', 'b']);
    await v.deleteSecret('a');
    expect(await v.getSecret('a'), isNull);
  });

  test('guard: the key is a non-extractable AES-GCM CryptoKey', () async {
    final v = WebCryptoVault(dbName: 'vault-test-key-${DateTime.now().microsecondsSinceEpoch}');
    await v.setSecret('a', 'x');
    final key = await v.rawKeyForTests();
    expect(key, isNotNull);
    expect(key!.getProperty<JSBoolean>('extractable'.toJS).toDart, isFalse);
    final algorithm = key.getProperty<JSObject>('algorithm'.toJS);
    expect(algorithm.getProperty<JSString>('name'.toJS).toDart, 'AES-GCM');
    expect(algorithm.getProperty<JSNumber>('length'.toJS).toDartInt, 256);
  });

  test('guard: IndexedDB holds ciphertext, never the secret, with a fresh IV each write', () async {
    final v = WebCryptoVault(dbName: 'vault-test-raw-${DateTime.now().microsecondsSinceEpoch}');
    const secret = 'sk-very-secret-value';
    await v.setSecret('a', secret);
    final first = await v.rawRecordForTests('a');
    final iv1 = Uint8List.fromList(first!.getProperty<JSUint8Array>('iv'.toJS).toDart);
    final cipher = first.getProperty<JSArrayBuffer>('ciphertext'.toJS).toDart.asUint8List();
    expect(iv1.length, 12);
    expect(String.fromCharCodes(cipher), isNot(contains('very-secret')));
    expect(first.has('value'), isFalse);
    await v.setSecret('a', secret);
    final second = await v.rawRecordForTests('a');
    final iv2 = Uint8List.fromList(second!.getProperty<JSUint8Array>('iv'.toJS).toDart);
    expect(iv2, isNot(equals(iv1)));
  });

  test('a second vault on the same database reads with the same key', () async {
    final name = 'vault-test-shared-${DateTime.now().microsecondsSinceEpoch}';
    await WebCryptoVault(dbName: name).setSecret('k', 'v');
    expect(await WebCryptoVault(dbName: name).getSecret('k'), 'v');
  });
}
