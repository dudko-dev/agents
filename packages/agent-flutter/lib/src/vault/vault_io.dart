// The vault on Android, iOS, macOS, Linux and Windows: the platform's secure storage
// (flutter_secure_storage: Android Keystore-backed encryption, the Keychain, libsecret, DPAPI).

import 'dart:convert';

import 'package:flutter/foundation.dart' show TargetPlatform, defaultTargetPlatform;
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'vault.dart';

/// The platform's vault for this build.
SecretVault createPlatformVault(String namespace, {bool macOsDataProtectionKeychain = true}) =>
    SecureStorageVault(
      namespace: namespace,
      keepsIds: defaultTargetPlatform == TargetPlatform.macOS && !macOsDataProtectionKeychain,
      storage: FlutterSecureStorage(
        mOptions: MacOsOptions(usesDataProtectionKeychain: macOsDataProtectionKeychain),
      ),
    );

/// A [SecretVault] on the platform's secure storage. Every id is prefixed with [namespace].
class SecureStorageVault implements SecretVault {
  SecureStorageVault({
    required this.namespace,
    FlutterSecureStorage? storage,
    this.keepsIds = false,
  }) : _storage = storage ?? const FlutterSecureStorage();
  final String namespace;
  final FlutterSecureStorage _storage;

  /// The vault keeps the list of its ids itself, in an entry of its own. For macOS's legacy
  /// keychain: it refuses a query for every entry with its value (`errSecParam`), which is how
  /// the plugin lists, so nothing saved there could be found again.
  final bool keepsIds;

  String get _idsKey => '$namespace/.ids';

  /// The changes of the list, one after another.
  Future<void> _turn = Future.value();

  /// The storage behind this vault (its platform options).
  FlutterSecureStorage get storage => _storage;

  String _key(String id) => '$namespace/$id';

  Future<Set<String>> _ids() async {
    final raw = await _storage.read(key: _idsKey);
    if (raw == null) return {};
    try {
      return {...(jsonDecode(raw) as List).cast<String>()};
    } on Object {
      return {};
    }
  }

  Future<void> _inTurn(Future<void> Function() change) {
    final done = _turn.then((_) => change());
    _turn = done.then((_) {}, onError: (_) {});
    return done;
  }

  // The id is listed before its value is written and until it is gone: a stop in between leaves
  // an id without a value, which `listSecretIds` leaves out, never a value nobody can find.
  @override
  Future<void> setSecret(String id, String value) {
    if (!keepsIds) return _storage.write(key: _key(id), value: value);
    return _inTurn(() async {
      final ids = await _ids();
      if (ids.add(id)) await _storage.write(key: _idsKey, value: jsonEncode([...ids]));
      await _storage.write(key: _key(id), value: value);
    });
  }

  @override
  Future<String?> getSecret(String id) => _storage.read(key: _key(id));

  @override
  Future<void> deleteSecret(String id) {
    if (!keepsIds) return _storage.delete(key: _key(id));
    return _inTurn(() async {
      await _storage.delete(key: _key(id));
      final ids = await _ids();
      if (!ids.remove(id)) return;
      if (ids.isEmpty) return _storage.delete(key: _idsKey);
      await _storage.write(key: _idsKey, value: jsonEncode([...ids]));
    });
  }

  @override
  Future<List<String>> listSecretIds() async {
    if (keepsIds) {
      await _turn;
      return [
        for (final id in await _ids())
          if (await _storage.containsKey(key: _key(id))) id,
      ];
    }
    final all = await _storage.readAll();
    final prefix = '$namespace/';
    return [
      for (final k in all.keys)
        if (k.startsWith(prefix)) k.substring(prefix.length),
    ];
  }
}
