// What a server's form makes of what was typed (the web's `serverFormOf` / `mergeServerEdit`,
// `providers/local.ts`), and how it is checked before anything is kept. Pure but for the listing,
// read over the client given.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:http/http.dart' as http;

import '../settings/demo_settings.dart' show storableAddress, storableText;
import 'own_server.dart';
import 'plain_http.dart';
import 'probe.dart';
import 'server_secrets.dart';

/// The form as typed. A secret left empty is the stored one (see [serverOfDraft]).
class ServerDraft {
  const ServerDraft({
    this.name = '',
    this.url = '',
    this.apiKey = '',
    this.headers = const [],
    this.nativeTools = false,
    this.vision = false,
    this.imageModel = '',
    this.imageEdits = false,
    this.speechModel = '',
    this.model = '',
  });
  final String name;
  final String url;
  final String apiKey;
  final List<(String, String)> headers;
  final bool nativeTools;
  final bool vision;
  final String imageModel;
  final bool imageEdits;
  final String speechModel;

  /// A model id typed by hand ('': none).
  final String model;
}

/// A server as it would be kept, with its secrets.
typedef ServerEdit = ({OwnServer server, String key, Map<String, String> headers});

/// The server [draft] makes, with id [id]. [stored] is the server being edited (null: a new one)
/// and [storedKey] / [storedHeaders] its secrets: a key or a header value left empty is the
/// stored one ONLY while the address is the same checked base URL - a secret given for one
/// address never goes to another because a field was left empty. A header taken off the form is
/// gone. No name: its address. Throws the address' or a header's [ProviderError].
ServerEdit serverOfDraft(
  ServerDraft draft, {
  required String id,
  required List<OwnServer> servers,
  OwnServer? stored,
  String storedKey = '',
  Map<String, String> storedHeaders = const {},
}) {
  final url = serverBaseUrl(draft.url.trim(), plainHttp: plainHttpServers);
  // One the settings would not keep (too long, or with a credential in it) is refused here.
  if (storableAddress(url) == null) throw ProviderError('local-url-invalid');
  final before = stored == null ? null : checkLocalUrl(stored.url, plainHttp: plainHttpServers);
  final same = before != null && before.ok && before.url == url;
  final typedKey = draft.apiKey.trim();
  final headers = <String, String>{};
  for (final (rawName, rawValue) in draft.headers) {
    final name = rawName.trim();
    if (name.isEmpty) continue;
    final value = rawValue.trim();
    if (value.isNotEmpty) {
      headers[name] = value;
    } else if (same) {
      if (storedHeaders[name] case final kept?) headers[name] = kept;
    }
  }
  checkServerHeaders(headers);
  final name = cleanServerName(draft.name);
  String text(String v) => storableText(v) ?? '';
  return (
    server: OwnServer(
      id: id,
      name: name.isEmpty ? uniqueServerName(servers, id, addressName(url)) : name,
      url: url,
      nativeTools: draft.nativeTools,
      vision: draft.vision,
      window: stored?.window,
      models: stored?.models,
      imageModel: text(draft.imageModel),
      imageEdits: draft.imageEdits,
      speechModel: text(draft.speechModel),
      model: text(draft.model),
    ),
    key: typedKey.isNotEmpty ? typedKey : (same ? storedKey : ''),
    headers: headers,
  );
}

/// What the server lists, asked with the edit's secrets (nothing is stored). A request that got
/// no answer is explained as this platform can (a browser's permission or CORS).
Future<Listing> listServer(ServerEdit edit, {http.Client? client}) async {
  try {
    return await listModels(
      edit.server.provider,
      ListingConfig(
        enabled: {edit.server.provider},
        credentials: ServerCredentials(edit.server, key: edit.key, headers: edit.headers),
        servers: [edit.server.spec],
        client: client,
      ),
    );
  } on ProviderError catch (e) {
    if (e.code == 'network' && e.status == null) {
      throw await unreachableError(edit.server.url);
    }
    rethrow;
  }
}

/// Whether a listing that failed this way may be passed over for a model typed by hand: the
/// server answered, so it is there and lets the app in - it only lists nothing usable.
bool typedModelSuffices(ProviderError error) => const {
  'not-found',
  'server',
  'bad-response',
  'local-no-models',
  'rate-limited',
}.contains(error.code);
