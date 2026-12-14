// The vault on Android, iOS, macOS, Linux and Windows: the platform's secure storage
// (flutter_secure_storage: Android Keystore-backed encryption, the Keychain, libsecret, DPAPI).

import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'vault.dart';

/// The platform's vault for this build.
SecretVault createPlatformVault(String namespace, {bool macOsDataProtectionKeychain = true}) =>
    SecureStorageVault(
      namespace: namespace,
      storage: FlutterSecureStorage(
        mOptions: MacOsOptions(usesDataProtectionKeychain: macOsDataProtectionKeychain),
      ),
    );

/// A [SecretVault] on the platform's secure storage. Every id is prefixed with [namespace].
class SecureStorageVault implements SecretVault {
  SecureStorageVault({required this.namespace, FlutterSecureStorage? storage})
    : _storage = storage ?? const FlutterSecureStorage();
  final String namespace;
  final FlutterSecureStorage _storage;

  /// The storage behind this vault (its platform options).
  FlutterSecureStorage get storage => _storage;

  String _key(String id) => '$namespace/$id';

  @override
  Future<void> setSecret(String id, String value) => _storage.write(key: _key(id), value: value);

  @override
  Future<String?> getSecret(String id) => _storage.read(key: _key(id));

  @override
  Future<void> deleteSecret(String id) => _storage.delete(key: _key(id));

  @override
  Future<List<String>> listSecretIds() async {
    final all = await _storage.readAll();
    final prefix = '$namespace/';
    return [
      for (final k in all.keys)
        if (k.startsWith(prefix)) k.substring(prefix.length),
    ];
  }
}
