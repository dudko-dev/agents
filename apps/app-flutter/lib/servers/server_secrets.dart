// A server's key and its extra headers in the vault: each bound to the server's address (the
// vault answers them for no other), the headers as one JSON object, as the web keeps them. The
// only two places their values go: the vault, and a request to that address.

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show ProviderCredentialStore;

import 'own_server.dart';

/// The provider type a server's secrets are bound as.
const serverSecretType = 'openai-compatible';

/// The vault ref of a server's key (`server-<id>`) or of its headers (`server-<id>-headers`).
final serverRefPattern = RegExp(r'^server-([a-z0-9]{1,24})(-headers)?$');

/// The saved key of [server], for its address only (null: none).
Future<String?> serverKey(ProviderCredentialStore keys, OwnServer server) =>
    keys.keyFor(server.keyRef, providerType: serverSecretType, baseURL: server.url);

/// The saved extra headers of [server], for its address only.
Future<Map<String, String>> serverHeaders(ProviderCredentialStore keys, OwnServer server) async =>
    parseServerHeaders(
      await keys.keyFor(server.headersRef, providerType: serverSecretType, baseURL: server.url),
    );

/// Keep [server]'s key and headers as given: an empty one is removed. A refusal of the vault
/// throws.
Future<void> saveServerSecrets(
  ProviderCredentialStore keys,
  OwnServer server, {
  required String key,
  required Map<String, String> headers,
}) async {
  if (key.isEmpty) {
    await keys.deleteKey(server.keyRef);
  } else {
    await keys.saveKey(
      ref: server.keyRef,
      providerType: serverSecretType,
      baseURL: server.url,
      apiKey: key,
    );
  }
  if (headers.isEmpty) {
    await keys.deleteKey(server.headersRef);
  } else {
    await keys.saveKey(
      ref: server.headersRef,
      providerType: serverSecretType,
      baseURL: server.url,
      apiKey: jsonEncode(headers),
    );
  }
}

Future<void> deleteServerSecrets(ProviderCredentialStore keys, OwnServer server) async {
  await keys.deleteKey(server.keyRef);
  await keys.deleteKey(server.headersRef);
}

/// The key and headers of ONE server as a listing reads them (`ServerSpec.requestHeaders`): the
/// ones typed on its form, or the ones read from the vault just before.
class ServerCredentials implements CredentialStore {
  ServerCredentials(this.server, {required this.key, required this.headers});
  final OwnServer server;
  final String key;
  final Map<String, String> headers;

  @override
  Future<String?> getApiKey(String credentialRef) async {
    if (credentialRef == server.keyRef) return key.isEmpty ? null : key;
    if (credentialRef == server.headersRef) {
      return headers.isEmpty ? null : jsonEncode(headers);
    }
    return null;
  }

  @override
  String toString() => 'ServerCredentials(${server.id})';
}
