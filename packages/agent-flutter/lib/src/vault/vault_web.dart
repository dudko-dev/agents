// The vault on the web: the design of @dudko.dev/agent-web's `IndexedDBVault`. An AES-GCM key
// generated NON-EXTRACTABLE by WebCrypto and kept as a live `CryptoKey` in IndexedDB (a CryptoKey
// is structured-cloneable: it persists across reloads WITHOUT its raw bytes ever reaching script -
// not even this code can read it out, only use it); every secret encrypted under it with a fresh
// 96-bit IV. An IndexedDB dump yields ciphertext only. Never localStorage, never plain text.
//
// The key is created once per database, double-checked inside one readwrite transaction so two
// tabs racing never encrypt under different keys.

import 'dart:async';
import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:typed_data';

import 'package:web/web.dart' as web;

import 'vault.dart';

/// The platform's vault for this build.
SecretVault createPlatformVault(String namespace, {bool macOsDataProtectionKeychain = true}) =>
    WebCryptoVault(dbName: '$namespace-vault');

const _keysStore = 'keys';
const _secretsStore = 'secrets';
const _keyId = 'vault-key-v1';

Future<T> _request<T extends JSAny?>(web.IDBRequest req) {
  final done = Completer<T>();
  req.onsuccess = ((web.Event _) => done.complete(req.result as T)).toJS;
  req.onerror = ((web.Event _) => done.completeError(
    StateError('IndexedDB: ${req.error?.message ?? 'failed'}'),
  )).toJS;
  return done.future;
}

/// A [SecretVault] on IndexedDB + WebCrypto (see the file's header).
class WebCryptoVault implements SecretVault {
  WebCryptoVault({this.dbName = 'dudko-agent-vault'});
  final String dbName;
  Future<web.IDBDatabase>? _db;
  Future<JSObject>? _key;

  Future<web.IDBDatabase> _open() => _db ??= () {
    final done = Completer<web.IDBDatabase>();
    final req = web.window.indexedDB.open(dbName, 1);
    req.onupgradeneeded = ((web.Event _) {
      final db = req.result as web.IDBDatabase;
      if (!db.objectStoreNames.contains(_keysStore)) db.createObjectStore(_keysStore);
      if (!db.objectStoreNames.contains(_secretsStore)) db.createObjectStore(_secretsStore);
    }).toJS;
    req.onsuccess = ((web.Event _) {
      final db = req.result as web.IDBDatabase;
      // Another tab deletes or upgrades the database: let go of this connection.
      db.onversionchange = ((web.Event _) {
        db.close();
        _db = null;
        _key = null;
      }).toJS;
      done.complete(db);
    }).toJS;
    req.onerror = ((web.Event _) {
      _db = null;
      done.completeError(StateError('IndexedDB: ${req.error?.message ?? 'cannot open'}'));
    }).toJS;
    return done.future;
  }();

  web.SubtleCrypto get _subtle => web.window.crypto.subtle;

  Future<JSObject> _vaultKey(web.IDBDatabase db) => _key ??= () async {
    final existing = await _request<JSAny?>(
      db.transaction(_keysStore.toJS, 'readonly').objectStore(_keysStore).get(_keyId.toJS),
    );
    if (existing != null && existing.isA<JSObject>()) return existing as JSObject;
    final algorithm = JSObject()
      ..setProperty('name'.toJS, 'AES-GCM'.toJS)
      ..setProperty('length'.toJS, 256.toJS);
    final made = await _subtle
        .generateKey(algorithm, /* extractable */ false, ['encrypt'.toJS, 'decrypt'.toJS].toJS)
        .toDart;
    // Double-check inside one readwrite transaction: another tab may have made one meanwhile.
    final store = db.transaction(_keysStore.toJS, 'readwrite').objectStore(_keysStore);
    final winner = await _request<JSAny?>(store.get(_keyId.toJS));
    if (winner != null && winner.isA<JSObject>()) return winner as JSObject;
    await _request<JSAny?>(store.put(made, _keyId.toJS));
    return made as JSObject;
  }();

  static JSObject _gcm(Uint8List iv) => JSObject()
    ..setProperty('name'.toJS, 'AES-GCM'.toJS)
    ..setProperty('iv'.toJS, iv.toJS);

  @override
  Future<void> setSecret(String id, String value) async {
    final db = await _open();
    final key = await _vaultKey(db);
    final iv = Uint8List(12);
    web.window.crypto.getRandomValues(iv.toJS);
    final data = utf8.encode(jsonEncode(value));
    final cipher = await _subtle.encrypt(_gcm(iv), key as web.CryptoKey, data.toJS).toDart;
    final blob = JSObject()
      ..setProperty('iv'.toJS, iv.toJS)
      ..setProperty('ciphertext'.toJS, cipher);
    await _request<JSAny?>(
      db.transaction(_secretsStore.toJS, 'readwrite').objectStore(_secretsStore).put(blob, id.toJS),
    );
  }

  @override
  Future<String?> getSecret(String id) async {
    final db = await _open();
    final blob = await _request<JSAny?>(
      db.transaction(_secretsStore.toJS, 'readonly').objectStore(_secretsStore).get(id.toJS),
    );
    if (blob == null || !blob.isA<JSObject>()) return null;
    final o = blob as JSObject;
    final iv = Uint8List.fromList((o.getProperty<JSUint8Array>('iv'.toJS)).toDart);
    final key = await _vaultKey(db);
    final plain = await _subtle
        .decrypt(_gcm(iv), key as web.CryptoKey, o.getProperty<JSObject>('ciphertext'.toJS))
        .toDart;
    final text = utf8.decode((plain as JSArrayBuffer).toDart.asUint8List());
    final value = jsonDecode(text);
    return value is String ? value : null;
  }

  @override
  Future<void> deleteSecret(String id) async {
    final db = await _open();
    await _request<JSAny?>(
      db.transaction(_secretsStore.toJS, 'readwrite').objectStore(_secretsStore).delete(id.toJS),
    );
  }

  @override
  Future<List<String>> listSecretIds() async {
    final db = await _open();
    final keys = await _request<JSArray<JSAny?>>(
      db.transaction(_secretsStore.toJS, 'readonly').objectStore(_secretsStore).getAllKeys(),
    );
    return [
      for (final k in keys.toDart)
        if (k != null && k.isA<JSString>()) (k as JSString).toDart,
    ];
  }

  /// What IndexedDB holds for [id], as stored (a test checks it is no plain text).
  Future<JSObject?> rawRecordForTests(String id) async {
    final db = await _open();
    final blob = await _request<JSAny?>(
      db.transaction(_secretsStore.toJS, 'readonly').objectStore(_secretsStore).get(id.toJS),
    );
    return blob == null ? null : blob as JSObject;
  }

  /// The stored key object (a test checks it is a non-extractable CryptoKey).
  Future<JSObject?> rawKeyForTests() async {
    final db = await _open();
    final k = await _request<JSAny?>(
      db.transaction(_keysStore.toJS, 'readonly').objectStore(_keysStore).get(_keyId.toJS),
    );
    return k == null ? null : k as JSObject;
  }
}
