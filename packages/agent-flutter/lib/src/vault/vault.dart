// Keys at rest. A SECRET VAULT keeps strings encrypted on the device - never in plain storage:
// on Android / iOS / macOS / Linux / Windows the platform's secure storage (Keystore, Keychain,
// libsecret, DPAPI) through flutter_secure_storage; on the web the design of @dudko.dev/agent-web's
// `IndexedDBVault` (a NON-EXTRACTABLE WebCrypto AES-GCM key kept as a live `CryptoKey` in
// IndexedDB, every secret encrypted under it with a fresh IV). `defaultVault()` picks the one of
// the platform.
//
// On top of it, `ProviderCredentialStore` keeps the person's API keys, each BOUND to the provider
// it was saved for and that provider's endpoint: a key is handed only to a model of that provider
// type at that origin (`scopedTo(config)`, which the local controller applies by itself). A
// security boundary: every guard has a test in `test/vault_test.dart` and a mutation check.
//
// What it does not defend against (as the web vault says): code that already runs inside the app
// can ask the vault. It is for the person's OWN key on their OWN device (bring your own key); a
// key the app owns never belongs in an app - put it behind a server.

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';

import 'vault_platform.dart' as platform;

/// An encrypted key/value store of secret strings.
abstract interface class SecretVault {
  Future<void> setSecret(String id, String value);
  Future<String?> getSecret(String id);
  Future<void> deleteSecret(String id);
  Future<List<String>> listSecretIds();
}

/// The platform's vault: secure storage on mobile and desktop, the WebCrypto vault on the web.
/// [namespace] separates apps that share an origin (the web) or a keychain group.
///
/// [macOsDataProtectionKeychain] is for macOS only. flutter_secure_storage keeps its values in the
/// data protection keychain by default, which needs the `keychain-access-groups` entitlement (and
/// so a provisioning profile); `false` is the legacy keychain, which needs neither. The two
/// keychains do not see each other's values: choose once.
SecretVault defaultVault({
  String namespace = 'dudko-agent',
  bool macOsDataProtectionKeychain = true,
}) => platform.createPlatformVault(
  namespace,
  macOsDataProtectionKeychain: macOsDataProtectionKeychain,
);

/// A vault in memory, for TESTS only: nothing is encrypted, nothing outlives the process.
class MemoryVaultForTests implements SecretVault {
  final Map<String, String> _data = {};
  @override
  Future<void> setSecret(String id, String value) async => _data[id] = value;
  @override
  Future<String?> getSecret(String id) async => _data[id];
  @override
  Future<void> deleteSecret(String id) async => _data.remove(id);
  @override
  Future<List<String>> listSecretIds() async => _data.keys.toList();

  /// What is stored, as it is stored (a test looks for a key in plain text).
  Map<String, String> get raw => Map.unmodifiable(_data);
}

/// Where each built-in provider type sends its key: the origin of its default endpoint.
const providerOrigins = {
  'openai': 'https://api.openai.com',
  'anthropic': 'https://api.anthropic.com',
  'google': 'https://generativelanguage.googleapis.com',
  'xai': 'https://api.x.ai',
  'deepseek': 'https://api.deepseek.com',
};

/// Why a key was not saved or not handed out.
class CredentialRefused implements Exception {
  const CredentialRefused(this.message);
  final String message;
  @override
  String toString() => message;
}

bool _loopback(String host) =>
    host == 'localhost' || host == '127.0.0.1' || host == '::1' || host == '[::1]';

/// The origin a key may be sent to for `providerType` at `baseURL` (`scheme://host[:port]`):
/// `https`, or `http` on a loopback host only. Null when there is none (an unknown provider
/// without a `baseURL`, another scheme, an address that is not one). [plainHttp]: `http` on any
/// host too, for an `openai-compatible` server only (the person's own, on their network).
String? credentialOriginOf(String providerType, String? baseURL, {bool plainHttp = false}) {
  final raw = (baseURL ?? '').trim();
  if (raw.isEmpty) return providerOrigins[providerType];
  final uri = Uri.tryParse(raw);
  if (uri == null || !uri.hasAuthority || uri.host.isEmpty) return null;
  if (uri.userInfo.isNotEmpty) return null;
  final scheme = uri.scheme.toLowerCase();
  final plain = plainHttp && providerType == 'openai-compatible';
  if (scheme != 'https' && !(scheme == 'http' && (plain || _loopback(uri.host.toLowerCase())))) {
    return null;
  }
  final defaultPort = scheme == 'https' ? 443 : 80;
  final port = uri.hasPort && uri.port != defaultPort ? ':${uri.port}' : '';
  return '$scheme://${uri.host.toLowerCase()}$port';
}

/// A saved key's binding, without the key.
class CredentialBinding {
  const CredentialBinding({required this.ref, required this.providerType, required this.origin});
  final String ref;
  final String providerType;
  final String origin;
}

const _prefix = 'credential:';

/// The person's API keys in a [SecretVault], each bound to its provider and endpoint.
class ProviderCredentialStore implements CredentialStore {
  ProviderCredentialStore(this.vault, {this.sync, this.plainHttpServers = false});
  final SecretVault vault;

  /// An `openai-compatible` server at a plain-`http` address may have a key, not only one on a
  /// loopback host: the key then crosses that network unencrypted. Off by default; for a native
  /// app that lets the person use a server on another computer of their network (a page cannot:
  /// the browser blocks the call). The binding to the server's origin stays.
  final bool plainHttpServers;

  String? _origin(String providerType, String? baseURL) =>
      credentialOriginOf(providerType, baseURL, plainHttp: plainHttpServers);

  /// Where the app's other instances hear that a key was saved or removed (a `credentials`
  /// notice: no ref, never a key).
  final SyncScope? sync;

  /// Save [apiKey] under [ref] for [providerType] (at [baseURL], for `openai-compatible` and a
  /// provider's own endpoint). Refused: an empty key, a ref that is not `[A-Za-z0-9._-]{1,64}`,
  /// an endpoint that is not `https` (or loopback `http`; see [plainHttpServers]).
  Future<void> saveKey({
    required String ref,
    required String providerType,
    String? baseURL,
    required String apiKey,
  }) async {
    if (!RegExp(r'^[A-Za-z0-9._-]{1,64}$').hasMatch(ref)) {
      throw const CredentialRefused('a key name is 1-64 letters, digits, dots, dashes');
    }
    final key = apiKey.trim();
    if (key.isEmpty) throw const CredentialRefused('the key is empty');
    if (providerType == 'openai-compatible' && (baseURL ?? '').trim().isEmpty) {
      throw const CredentialRefused('an OpenAI-compatible server needs its address');
    }
    final origin = _origin(providerType, baseURL);
    if (origin == null) {
      throw const CredentialRefused('a key is sent over https only (or http to this device)');
    }
    await vault.setSecret(
      '$_prefix$ref',
      jsonEncode({'v': 1, 'provider': providerType, 'origin': origin, 'key': key}),
    );
    postStorageChange(sync, const StorageChange(kind: 'credentials', op: 'put'));
  }

  /// Forget the key under [ref].
  Future<void> deleteKey(String ref) async {
    await vault.deleteSecret('$_prefix$ref');
    postStorageChange(sync, const StorageChange(kind: 'credentials', op: 'delete'));
  }

  /// The saved keys' bindings - never a key.
  Future<List<CredentialBinding>> bindings() async {
    final out = <CredentialBinding>[];
    for (final id in await vault.listSecretIds()) {
      if (!id.startsWith(_prefix)) continue;
      final rec = await _record(id.substring(_prefix.length));
      if (rec != null) {
        out.add(
          CredentialBinding(
            ref: id.substring(_prefix.length),
            providerType: rec.provider,
            origin: rec.origin,
          ),
        );
      }
    }
    return out;
  }

  Future<({String provider, String origin, String key})?> _record(String ref) async {
    final raw = await vault.getSecret('$_prefix$ref');
    if (raw == null) return null;
    try {
      final m = jsonDecode(raw);
      if (m is Map &&
          m['v'] == 1 &&
          m['provider'] is String &&
          m['origin'] is String &&
          m['key'] is String) {
        return (
          provider: m['provider'] as String,
          origin: m['origin'] as String,
          key: m['key'] as String,
        );
      }
    } catch (_) {
      // not one of ours
    }
    return null;
  }

  /// The key of [ref] for a model of [providerType] at [baseURL] - or null when it was saved for
  /// another provider or another endpoint.
  Future<String?> keyFor(String ref, {required String providerType, String? baseURL}) async {
    final rec = await _record(ref);
    if (rec == null) return null;
    if (rec.provider != providerType) return null;
    final origin = _origin(providerType, baseURL);
    if (origin == null || origin != rec.origin) return null;
    return rec.key;
  }

  /// Unscoped: a ref alone does not say which provider asks, so the store answers nothing. Use
  /// [scopedTo] (the local controller does).
  @override
  Future<String?> getApiKey(String credentialRef) async => null;

  /// The store as one agent's config may use it: a ref is answered only for the provider type
  /// and endpoint of the stages that name it (all of them the same - a ref two providers share is
  /// answered for none).
  CredentialStore scopedTo(AgentConfig config) {
    final specs = <ProviderModelSpec>[];
    void add(StageInput? input, String name) {
      try {
        final r = resolveStage(config.model, input, name);
        if (r is SpecStage) specs.add(r.spec);
      } catch (_) {
        // the core reports a stage it cannot resolve itself
      }
    }

    add(null, 'model');
    add(config.planner, 'planner');
    add(config.synthesizer, 'synthesizer');
    config.executorTiers?.forEach((tier, input) => add(input, 'executorTiers'));
    return _ScopedCredentials(this, specs);
  }
}

class _ScopedCredentials implements CredentialStore {
  _ScopedCredentials(this.store, this.specs);
  final ProviderCredentialStore store;
  final List<ProviderModelSpec> specs;

  @override
  Future<String?> getApiKey(String credentialRef) async {
    final users = [
      for (final s in specs)
        if (s.credentialRef == credentialRef) s,
    ];
    if (users.isEmpty) return null;
    final first = users.first;
    final origin = store._origin(first.providerType, first.baseURL);
    for (final s in users) {
      if (s.providerType != first.providerType ||
          store._origin(s.providerType, s.baseURL) != origin) {
        return null;
      }
    }
    return store.keyFor(credentialRef, providerType: first.providerType, baseURL: first.baseURL);
  }
}
