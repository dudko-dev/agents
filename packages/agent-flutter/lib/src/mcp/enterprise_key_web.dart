// The enterprise client key on the web: the design of the core's vault. An ECDSA P-256 key made
// (or imported) by WebCrypto NON-EXTRACTABLE and kept as a live `CryptoKey` in IndexedDB (a
// CryptoKey is structured-cloneable: it persists across reloads WITHOUT its private bytes ever
// reaching script - not even this code can read it out, only sign with it through
// `crypto.subtle.sign`). Next to it the PUBLIC JWK, for registering the key with the IdP.

import 'dart:async';
import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:typed_data';

import 'package:web/web.dart' as web;

import '../vault/vault.dart';
import 'enterprise_key.dart';

/// The platform's key for this build ([vault] is not used: the key lives in IndexedDB).
Future<McpEnterpriseKey> openPlatformEnterpriseKey({
  required String keyId,
  required SecretVault vault,
  Map<String, Object?>? importJwk,
  required String namespace,
}) =>
    WebCryptoEnterpriseKey.open(keyId: keyId, dbName: '$namespace-mcp-keys', importJwk: importJwk);

const _store = 'keys';

Future<T> _request<T extends JSAny?>(web.IDBRequest req) {
  final done = Completer<T>();
  req.onsuccess = ((web.Event _) => done.complete(req.result as T)).toJS;
  req.onerror = ((web.Event _) => done.completeError(
    StateError('IndexedDB: ${req.error?.message ?? 'failed'}'),
  )).toJS;
  return done.future;
}

Future<web.IDBDatabase> _openDb(String name) {
  final done = Completer<web.IDBDatabase>();
  final req = web.window.indexedDB.open(name, 1);
  req.onupgradeneeded = ((web.Event _) {
    final db = req.result as web.IDBDatabase;
    if (!db.objectStoreNames.contains(_store)) db.createObjectStore(_store);
  }).toJS;
  req.onsuccess = ((web.Event _) {
    final db = req.result as web.IDBDatabase;
    db.onversionchange = ((web.Event _) => db.close()).toJS;
    done.complete(db);
  }).toJS;
  req.onerror = ((web.Event _) => done.completeError(
    StateError('IndexedDB: ${req.error?.message ?? 'cannot open'}'),
  )).toJS;
  return done.future;
}

JSObject _ecdsa() => JSObject()
  ..setProperty('name'.toJS, 'ECDSA'.toJS)
  ..setProperty('namedCurve'.toJS, 'P-256'.toJS);

web.SubtleCrypto get _subtle => web.window.crypto.subtle;

/// An [McpEnterpriseKey] on WebCrypto + IndexedDB (see the file's header).
class WebCryptoEnterpriseKey extends McpEnterpriseKey {
  WebCryptoEnterpriseKey._(this.keyId, this.dbName);

  @override
  final String keyId;
  final String dbName;

  /// Open the key [keyId] in database [dbName]: made (or imported from [importJwk]) the first time.
  static Future<WebCryptoEnterpriseKey> open({
    required String keyId,
    required String dbName,
    Map<String, Object?>? importJwk,
  }) async {
    final db = await _openDb(dbName);
    try {
      final held = await _request<JSAny?>(
        db.transaction(_store.toJS, 'readonly').objectStore(_store).get(keyId.toJS),
      );
      if (held != null) {
        if (importJwk != null) {
          throw StateError(
            'an enterprise key "$keyId" exists already; delete it before importing another',
          );
        }
        return WebCryptoEnterpriseKey._(keyId, dbName);
      }
      JSObject privateKey;
      Map<String, Object?> public;
      if (importJwk != null) {
        // Imported NON-extractable: from here on, only usable.
        final jwk = JSObject()
          ..setProperty('kty'.toJS, 'EC'.toJS)
          ..setProperty('crv'.toJS, 'P-256'.toJS)
          ..setProperty('x'.toJS, (importJwk['x']! as String).toJS)
          ..setProperty('y'.toJS, (importJwk['y']! as String).toJS)
          ..setProperty('d'.toJS, (importJwk['d']! as String).toJS);
        privateKey =
            await _subtle
                    .importKey('jwk', jwk, _ecdsa(), /* extractable */ false, ['sign'.toJS].toJS)
                    .toDart
                as JSObject;
        public = mcpEnterprisePublicJwk(importJwk, keyId);
      } else {
        final pair =
            await _subtle
                    .generateKey(
                      _ecdsa(),
                      /* extractable */ false,
                      ['sign'.toJS, 'verify'.toJS].toJS,
                    )
                    .toDart
                as JSObject;
        privateKey = pair.getProperty<JSObject>('privateKey'.toJS);
        // A key pair's public key is always extractable; its private key is not.
        final exported =
            await _subtle.exportKey('jwk', pair.getProperty<web.CryptoKey>('publicKey'.toJS)).toDart
                as JSObject;
        public = mcpEnterprisePublicJwk({
          'x': exported.getProperty<JSString>('x'.toJS).toDart,
          'y': exported.getProperty<JSString>('y'.toJS).toDart,
        }, keyId);
      }
      final record = JSObject()
        ..setProperty('privateKey'.toJS, privateKey)
        ..setProperty('publicJwk'.toJS, jsonEncode(public).toJS);
      // Double-checked inside one readwrite transaction: another tab may have made one meanwhile.
      final store = db.transaction(_store.toJS, 'readwrite').objectStore(_store);
      final winner = await _request<JSAny?>(store.get(keyId.toJS));
      if (winner == null) await _request<JSAny?>(store.put(record, keyId.toJS));
      return WebCryptoEnterpriseKey._(keyId, dbName);
    } finally {
      db.close();
    }
  }

  Future<JSObject> _record() async {
    final db = await _openDb(dbName);
    try {
      final held = await _request<JSAny?>(
        db.transaction(_store.toJS, 'readonly').objectStore(_store).get(keyId.toJS),
      );
      if (held == null) throw StateError('the enterprise key "$keyId" is not in IndexedDB');
      return held as JSObject;
    } finally {
      db.close();
    }
  }

  @override
  Future<List<int>> sign(String algorithm, List<int> input) async {
    if (algorithm != mcpEnterpriseKeyAlgorithm) {
      throw ArgumentError('an enterprise key signs with $mcpEnterpriseKeyAlgorithm only');
    }
    final key = (await _record()).getProperty<web.CryptoKey>('privateKey'.toJS);
    final params = JSObject()
      ..setProperty('name'.toJS, 'ECDSA'.toJS)
      ..setProperty('hash'.toJS, 'SHA-256'.toJS);
    // WebCrypto's ECDSA signature is already the fixed-size `r || s` a JWS wants.
    final sig = await _subtle.sign(params, key, Uint8List.fromList(input).toJS).toDart;
    return (sig as JSArrayBuffer).toDart.asUint8List();
  }

  @override
  Future<Map<String, Object?>> publicJwk() async =>
      (jsonDecode((await _record()).getProperty<JSString>('publicJwk'.toJS).toDart) as Map)
          .cast<String, Object?>();

  @override
  Future<void> delete() async {
    final db = await _openDb(dbName);
    try {
      await _request<JSAny?>(
        db.transaction(_store.toJS, 'readwrite').objectStore(_store).delete(keyId.toJS),
      );
    } finally {
      db.close();
    }
  }

  /// What IndexedDB holds for this key, as stored (a test checks the key is non-extractable and
  /// no private member is there).
  Future<JSObject> rawRecordForTests() => _record();
}
