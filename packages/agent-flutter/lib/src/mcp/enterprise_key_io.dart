// The enterprise client key on Android, iOS, macOS, Windows and Linux: the private JWK in the
// app's secure vault (flutter_secure_storage), under `mcp-enterprise-key:<keyId>`. Nothing of the
// private part is kept in this object: every signature reads the vault, signs and lets the JWK go
// (it lives in the local variables of one call, never in a field, a cache, a log or an error).

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';

import '../vault/vault.dart';
import 'enterprise_key.dart';

/// The platform's key for this build.
Future<McpEnterpriseKey> openPlatformEnterpriseKey({
  required String keyId,
  required SecretVault vault,
  Map<String, Object?>? importJwk,
  required String namespace,
}) => VaultEnterpriseKey.open(keyId: keyId, vault: vault, importJwk: importJwk);

/// An [McpEnterpriseKey] kept in a [SecretVault] (see the file's header).
class VaultEnterpriseKey extends McpEnterpriseKey {
  VaultEnterpriseKey._(this.keyId, this._vault);

  @override
  final String keyId;
  final SecretVault _vault;

  /// Open the key [keyId] of [vault]: made (or imported from [importJwk]) the first time.
  static Future<VaultEnterpriseKey> open({
    required String keyId,
    required SecretVault vault,
    Map<String, Object?>? importJwk,
  }) async {
    final id = mcpEnterpriseKeyVaultId(keyId);
    final held = await vault.getSecret(id);
    if (held != null) {
      if (importJwk != null) {
        throw StateError(
          'an enterprise key "$keyId" exists already; delete it before importing another',
        );
      }
    } else {
      final jwk = importJwk ?? generateEs256PrivateJwk();
      checkMcpEnterpriseJwk(jwk);
      await vault.setSecret(
        id,
        jsonEncode({'kty': 'EC', 'crv': 'P-256', 'x': jwk['x'], 'y': jwk['y'], 'd': jwk['d']}),
      );
    }
    return VaultEnterpriseKey._(keyId, vault);
  }

  Future<Map<String, Object?>> _read() async {
    final text = await _vault.getSecret(mcpEnterpriseKeyVaultId(keyId));
    if (text == null) throw StateError('the enterprise key "$keyId" is not in the vault');
    return (jsonDecode(text) as Map).cast<String, Object?>();
  }

  @override
  Future<List<int>> sign(String algorithm, List<int> input) async {
    if (algorithm != mcpEnterpriseKeyAlgorithm) {
      throw ArgumentError('an enterprise key signs with $mcpEnterpriseKeyAlgorithm only');
    }
    // Read for this signature only: the JWK is a local of this call.
    return jwsSign(algorithm, await _read(), input);
  }

  @override
  Future<Map<String, Object?>> publicJwk() async => mcpEnterprisePublicJwk(await _read(), keyId);

  @override
  Future<void> delete() => _vault.deleteSecret(mcpEnterpriseKeyVaultId(keyId));
}
