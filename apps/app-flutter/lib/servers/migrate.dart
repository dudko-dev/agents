// The one server of an earlier version (its address, the model typed for it, its key saved as
// `openai-compatible`) as the first of the person's servers - at a start, and after a backup of
// an earlier version was restored. Safe to run every time: with nothing to move it does nothing,
// and when the vault or the store refuses, the choice is left as it was and the next start tries
// again. The old key is removed only once the new one and the choice are saved.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show ProviderCredentialStore;

import '../settings/demo_settings.dart';
import 'own_server.dart';
import 'plain_http.dart';
import 'server_secrets.dart';

/// The id the earlier version's one server had as a model, and the ref of its key.
const legacyServerOption = 'own-server';
const legacyServerKeyRef = 'openai-compatible';

/// The model the earlier version asked for while none was typed.
const legacyServerModel = 'llama3.2';

/// What [choice] becomes, or null when there is nothing to move or it could not be moved now.
/// `chosen` is the server's model the chat was on (null: the chat was on something else).
Future<({ModelChoice choice, RoleModel? chosen})?> migrateOwnServer(
  ModelChoice choice, {
  required ProviderCredentialStore keys,
  required Future<void> Function(ModelChoice choice) save,
}) async {
  final address = choice.ownServerUrl.trim();
  if (address.isEmpty) return null;
  // Plain http to another computer is called as before by a native app (`plain_http.dart`).
  final checked = checkLocalUrl(address, plainHttp: plainHttpServers);
  // An address this platform's rules refuse (plain http to another computer, in a browser) is
  // kept as it was: the app says why it cannot be called, and the person changes it.
  final url = checked.ok ? checked.url! : address;
  if (storableAddress(url) == null) return null;
  final onIt = choice.id == legacyServerOption;
  final typed =
      storableText(choice.customModelIds[legacyServerOption] ?? '') ??
      (onIt ? legacyServerModel : '');
  final same = choice.servers.where((s) => s.url == url).firstOrNull;
  if (same == null && choice.servers.length >= maxServers) return null;
  final ids = [for (final s in choice.servers) s.id];
  final id = same?.id ?? (ids.contains(migratedServerId) ? newServerId(ids) : migratedServerId);
  final server = same != null
      ? (same.model.isEmpty ? same.copyWith(model: typed) : same)
      : OwnServer(
          id: id,
          name: uniqueServerName(choice.servers, id, addressName(url)),
          url: url,
          model: typed,
        );
  try {
    final old = await keys.keyFor(
      legacyServerKeyRef,
      providerType: serverSecretType,
      baseURL: address,
    );
    if (old != null && await serverKey(keys, server) == null) {
      await keys.saveKey(
        ref: server.keyRef,
        providerType: serverSecretType,
        baseURL: server.url,
        apiKey: old,
      );
    }
    final next = choice.copyWith(
      id: onIt ? server.provider : choice.id,
      ownServerUrl: '',
      customModelIds: {...choice.customModelIds}..remove(legacyServerOption),
      servers: same != null
          ? [for (final s in choice.servers) s.id == id ? server : s]
          : [...choice.servers, server],
    );
    await save(next);
    if (old != null) await keys.deleteKey(legacyServerKeyRef).catchError((Object _) {});
    return (
      choice: next,
      chosen: onIt && typed.isNotEmpty ? (provider: server.provider, id: typed) : null,
    );
  } catch (_) {
    return null;
  }
}
