// The client signing key of enterprise-managed authorization (ID-JAG, `private_key_jwt`), kept
// where the platform keeps secrets - never handed to the app as a JWK, never in sembast, a log or
// an error:
//
// - On the WEB: a WebCrypto ECDSA P-256 key made (or imported) NON-EXTRACTABLE and kept as a live
//   `CryptoKey` in IndexedDB - the design of the core's vault: the private key never reaches
//   script, not even this code; it is only USED, by `crypto.subtle.sign` (`enterprise_key_web`).
// - On Android, iOS, macOS, Windows and Linux: the private JWK in the app's secure vault
//   (flutter_secure_storage: Keystore-backed encryption, the Keychain, DPAPI, libsecret), read at
//   signing time and let go with the signature (`enterprise_key_io`). No maintained permissive
//   package gives hardware-backed, non-exportable P-256 signing (Android Keystore / Secure Enclave)
//   with the reach this package asks of a dependency, so the vault is the place.
//
// An `McpEnterpriseKey` is an `EnterpriseAssertionSigner`: pass it to
// `McpEnterpriseOAuthProvider(privateKey: ...)` (or `EnterpriseIdpOptions.privateKey`) with
// `algorithm: 'ES256'` and `keyId: key.keyId`, and register `publicJwk()` with the IdP / the
// authorization server.

import 'package:dudko_agent/dudko_agent.dart';

import '../vault/vault.dart';
import 'enterprise_key_platform.dart' as platform;

/// The one algorithm these keys sign with.
const mcpEnterpriseKeyAlgorithm = 'ES256';

/// A key id: 1-64 letters, digits, `.`, `_` or `-`.
final mcpEnterpriseKeyIdRule = RegExp(r'^[A-Za-z0-9._-]{1,64}$');

/// Where a key's private part is kept in the vault (mobile and desktop).
String mcpEnterpriseKeyVaultId(String keyId) => 'mcp-enterprise-key:$keyId';

/// The client key of enterprise-managed authorization, held by the platform.
abstract class McpEnterpriseKey implements EnterpriseAssertionSigner {
  /// The `kid` the assertion carries, and the id the key is kept under.
  String get keyId;

  /// Always `ES256`.
  String get algorithm => mcpEnterpriseKeyAlgorithm;

  /// The public JWK (`kty`, `crv`, `x`, `y`, `kid`, `alg`, `use`) to register with the IdP and the
  /// authorization server. Never the private part.
  Future<Map<String, Object?>> publicJwk();

  /// Forget the key for good (the next [openMcpEnterpriseKey] with this id makes a new one).
  Future<void> delete();
}

/// The key [keyId] of this app: made the first time (or imported from [importJwk], a private
/// P-256 JWK, the first time - refused when a key with that id exists), then the same key on every
/// later call. [vault] is where it is kept on mobile and desktop (default: [defaultVault] of
/// [namespace]); on the web the key lives in IndexedDB database `<namespace>-mcp-keys` and
/// [vault] is not used.
Future<McpEnterpriseKey> openMcpEnterpriseKey({
  required String keyId,
  SecretVault? vault,
  Map<String, Object?>? importJwk,
  String namespace = 'dudko-agent',
}) {
  if (!mcpEnterpriseKeyIdRule.hasMatch(keyId)) {
    throw ArgumentError('an enterprise key id is 1-64 letters, digits, ".", "_" or "-"');
  }
  if (importJwk != null) checkMcpEnterpriseJwk(importJwk);
  return platform.openPlatformEnterpriseKey(
    keyId: keyId,
    vault: vault ?? defaultVault(namespace: namespace),
    importJwk: importJwk,
    namespace: namespace,
  );
}

/// Throws unless [jwk] is a private P-256 JWK (`kty` EC, `crv` P-256, `x`, `y`, `d`).
void checkMcpEnterpriseJwk(Map<String, Object?> jwk) {
  for (final m in const ['x', 'y', 'd']) {
    if (jwk[m] is! String || (jwk[m] as String).isEmpty) {
      throw ArgumentError('an enterprise key is a private P-256 JWK (kty EC, crv P-256, x, y, d)');
    }
  }
  if (jwk['kty'] != 'EC' || jwk['crv'] != 'P-256') {
    throw ArgumentError('an enterprise key is a private P-256 JWK (kty EC, crv P-256, x, y, d)');
  }
}

/// The public JWK of [jwk] as [McpEnterpriseKey.publicJwk] gives it.
Map<String, Object?> mcpEnterprisePublicJwk(Map<String, Object?> jwk, String keyId) => {
  'kty': 'EC',
  'crv': 'P-256',
  'x': jwk['x'],
  'y': jwk['y'],
  'kid': keyId,
  'alg': mcpEnterpriseKeyAlgorithm,
  'use': 'sig',
};
