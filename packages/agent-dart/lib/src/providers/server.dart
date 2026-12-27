// The person's own OpenAI-compatible servers ("Your server (OpenAI-compatible)": Ollama, LM
// Studio, llama.cpp's `llama-server`, vLLM, a gateway) - the port of the app's
// `providers/local.ts`, `local-url.ts` and `servers.ts`: several servers, each a provider of its
// own (`local:<id>`), a typed spec instead of the app's key form, and the same rules - the base
// URL checked where every URL is made, the key and the extra headers sent to that base only, a
// redirect never followed. A security boundary: every rule has a `guard:` test in
// `test/providers_listing_test.dart`.

import 'dart:convert';

import 'package:http/http.dart' as http;

import '../models/data.g.dart' as data;
import 'model_info.dart';
import 'registry.dart';

/// Why a base URL is refused (`LocalUrlProblem`): `invalid`, `scheme`, `insecure-host`,
/// `userinfo`, `query`.
typedef LocalUrlCheck = ({bool ok, String? url, String? problem});

final _endpoint = RegExp(r'/(?:models|chat/completions|completions|embeddings)/?$');
final _otherSchemes = RegExp(
  r'^(?:javascript|vbscript|data|blob|file|filesystem|about|mailto|tel|sms|ftp|ftps|ws|wss|chrome|chrome-extension|moz-extension|view-source|intent|ssh|git|ldap):',
  caseSensitive: false,
);
final _hasScheme = RegExp(r'^[a-z][a-z0-9+.-]*://', caseSensitive: false);
final _httpNoSlashes = RegExp(r'^https?:', caseSensitive: false);
final _schemeNoPort = RegExp(r'^[a-z][a-z0-9+.-]*:(?!\d)', caseSensitive: false);
final _trailingSlashes = RegExp(r'(?<!/)/+$');
const _maxUrl = 500;

/// An address the person typed, by the rules every base URL follows (`parseAddress`), as a URI -
/// before anything is done with its path. A bare `host:port` takes the scheme [schemeOf] gives it.
({Uri? url, String? problem}) parseAddress(
  String raw,
  String Function(String hostAndRest) schemeOf, {
  bool plainHttp = false,
}) {
  ({Uri? url, String? problem}) no(String problem) => (url: null, problem: problem);
  final text = raw.trim();
  if (text.isEmpty || text.length > _maxUrl) return no('invalid');
  final hasScheme = _hasScheme.hasMatch(text);
  if (!hasScheme && _httpNoSlashes.hasMatch(text)) return no('invalid');
  if (_otherSchemes.hasMatch(text)) return no('scheme');
  if (!hasScheme && _schemeNoPort.hasMatch(text)) return no('scheme');
  Uri url;
  try {
    url = Uri.parse(hasScheme ? text : '${schemeOf(text)}://$text');
  } on FormatException {
    return no('invalid');
  }
  if (url.scheme != 'http' && url.scheme != 'https') return no('scheme');
  if (url.host.isEmpty || url.host.contains('%')) return no('invalid');
  if (url.userInfo.isNotEmpty) return no('userinfo');
  if (url.hasQuery || url.hasFragment || text.contains('?') || text.contains('#')) {
    return no('query');
  }
  if (!plainHttp && url.scheme == 'http' && !data.loopbackHosts.contains(url.host)) {
    return no('insecure-host');
  }
  return (url: url, problem: null);
}

/// The base URL of a server, checked (`checkLocalUrl`): http(s) only; plain http only to
/// `localhost` / `127.0.0.1`; no user name or password, query or fragment; no path → `/v1`; a
/// pasted endpoint (`…/v1/models`, `…/chat/completions`) cut back to its base.
///
/// [plainHttp]: plain http to any host, the key and the chat unencrypted on the way. For a host
/// whose platform may make such a call to a server on the person's own network (an app on a
/// device, a command line); never for a page, where the browser blocks it (mixed content).
LocalUrlCheck checkLocalUrl(String raw, {bool plainHttp = false}) {
  final parsed = parseAddress(raw, (_) => 'http', plainHttp: plainHttp);
  final url = parsed.url;
  if (url == null) return (ok: false, url: null, problem: parsed.problem);
  final given = url.path.replaceAll(_trailingSlashes, '');
  final path = given.isNotEmpty
      ? given.replaceAll(_endpoint, '').replaceAll(_trailingSlashes, '')
      : '/v1';
  return (ok: true, url: '${url.origin}$path', problem: null);
}

const _urlCodes = {
  'invalid': 'local-url-invalid',
  'scheme': 'local-url-scheme',
  'insecure-host': 'local-url-insecure',
  'userinfo': 'local-url-userinfo',
  'query': 'local-url-query',
};

/// The checked base URL, or a [ProviderError] with its reason (`localBaseUrlOf`).
String serverBaseUrl(String raw, {bool plainHttp = false}) {
  final c = checkLocalUrl(raw, plainHttp: plainHttp);
  if (!c.ok) throw ProviderError(_urlCodes[c.problem]!);
  return c.url!;
}

/// Whether [requestUrl] is under the checked [base]: the same origin, no credentials, and the
/// base's path then `/` or nothing (`isUnderBase`). Where the key may travel.
bool isUnderBase(String requestUrl, String base) {
  try {
    final req = Uri.parse(requestUrl);
    final b = Uri.parse(base);
    if (req.origin != b.origin || req.userInfo.isNotEmpty) return false;
    final root = b.path.replaceAll(_trailingSlashes, '');
    final path = req.path.isEmpty ? '/' : req.path;
    return path == root || path.startsWith('$root/');
  } catch (_) {
    return false;
  }
}

/// Whether a name may be one of a server's extra headers (`headerNameAllowed`): an HTTP token,
/// not one the browser forbids, not hop-by-hop, not `Host` / `Cookie` / `Origin`, not the two the
/// client sets itself (`Authorization`, `Content-Type`), no `Proxy-*` / `Sec-*`.
bool headerNameAllowed(String name) {
  if (!data.headerNamePattern.hasMatch(name)) return false;
  final lower = name.toLowerCase();
  return !data.forbiddenHeaders.contains(lower) &&
      !lower.startsWith('proxy-') &&
      !lower.startsWith('sec-');
}

final _control = RegExp('[\u0000-\u001f\u007f]');

/// Whether a value may be sent: one line, no control character, nothing around it, bounded.
bool headerValueAllowed(String value) =>
    value.isNotEmpty &&
    value.length <= data.headerLimitValueChars &&
    value == value.trim() &&
    !_control.hasMatch(value);

/// A server's extra headers, each checked (`localHeadersOf`): a name or value that breaks a rule
/// refuses the whole call before anything is sent (`local-header`, the NAME in the detail - never
/// the value); two names that differ by case are one header, refused.
Map<String, String> checkServerHeaders(Map<String, Object?> headers) {
  if (headers.length > data.headerLimitCount) {
    throw ProviderError('local-header', detail: {'name': '…'});
  }
  final out = <String, String>{};
  final seen = <String>{};
  for (final MapEntry(key: name, :value) in headers.entries) {
    final shown = name.length > 64 ? name.substring(0, 64) : name;
    if (!headerNameAllowed(name) || seen.contains(name.toLowerCase())) {
      throw ProviderError('local-header', detail: {'name': shown});
    }
    if (value is! String || !headerValueAllowed(value)) {
      throw ProviderError('local-header', detail: {'name': shown});
    }
    seen.add(name.toLowerCase());
    out[name] = value;
  }
  return out;
}

/// The headers of a JSON object kept in a [CredentialStore] (the app keeps them in the vault).
Map<String, String> parseServerHeaders(String? raw) {
  final text = raw?.trim() ?? '';
  if (text.isEmpty) return const {};
  Object? parsed;
  try {
    parsed = jsonDecode(text);
  } on FormatException {
    throw ProviderError('local-header', detail: {'name': '?'});
  }
  if (parsed is! Map<String, Object?>) {
    throw ProviderError('local-header', detail: {'name': '?'});
  }
  return checkServerHeaders(parsed);
}

/// A server's name as kept (`cleanServerName`): one line, trimmed, bounded.
String cleanServerName(String value) {
  final one = value.replaceAll(RegExp('[\u0000-\u001f\u007f]+'), ' ').trim();
  return (one.length > data.maxServerName ? one.substring(0, data.maxServerName) : one).trim();
}

/// How a server's models call tools: through the core's prompted JSON (the safe default: a model
/// or a server without function calling still works) or natively.
enum ServerToolMode { prompted, native }

/// One of the person's own OpenAI-compatible servers: what the app's key form holds, typed.
/// Nothing secret in it - the key and (optionally) the extra headers are refs into a
/// [CredentialStore], read at each call.
class ServerSpec {
  ServerSpec({
    required this.id,
    String? name,
    required this.baseUrl,
    this.keyRef,
    this.headers = const {},
    this.headersRef,
    this.tools = ServerToolMode.prompted,
    this.vision = false,
    this.window,
    this.imageModel,
    this.imageEdits = false,
    this.speechModel,
    this.plainHttp = false,
  }) : name = cleanServerName(name ?? '').isEmpty ? id : cleanServerName(name!) {
    if (!data.serverIdPattern.hasMatch(id)) {
      throw ArgumentError.value(id, 'id', 'a server id is 1-24 lowercase letters and digits');
    }
  }

  /// The server's own id (`[a-z0-9]{1,24}`): the provider is `local:<id>`.
  final String id;

  /// The person's name for it (one line, at most 40 characters).
  final String name;

  /// The address as given; [checkedBaseUrl] is what requests are made to.
  final String baseUrl;

  /// Where its API key is kept, if it has one (no key: no `Authorization` header at all).
  final String? keyRef;

  /// Extra headers (a gateway's own auth header): checked before every request.
  final Map<String, String> headers;

  /// Extra headers kept as a JSON object in the [CredentialStore] (their values secret).
  final String? headersRef;

  final ServerToolMode tools;

  /// Its models read pictures (the person's word).
  final bool vision;

  /// The window it was started with, in tokens (else the listing's, else 4,096).
  final int? window;

  /// The model that makes pictures (else found by its id).
  final String? imageModel;

  /// The server takes reference pictures (`POST /images/edits`).
  final bool imageEdits;

  /// The model that reads aloud (else found by its id).
  final String? speechModel;

  /// The host may call it over plain http at any address ([checkLocalUrl]).
  final bool plainHttp;

  /// `local:<id>`.
  String get provider => serverProvider(id);

  /// The base URL, checked: a [ProviderError] (`local-url-*`) when it breaks a rule.
  String get checkedBaseUrl => serverBaseUrl(baseUrl, plainHttp: plainHttp);

  /// The app's credential fields (`baseUrl`, `tools`: `native`, `images`: `yes`, `window`,
  /// `imageModel`, `imageEdits`: `yes`, `speechModel`) as a spec - anything but `native` / `yes`
  /// is the safe value; a window that is not a number in range is refused (`local-window`).
  factory ServerSpec.fromCredential(
    String id,
    Map<String, String> credential, {
    String? name,
    String? keyRef,
    String? headersRef,
  }) {
    final raw = (credential['window'] ?? '').replaceAll(RegExp(r"[\s_.,']"), '');
    int? window;
    if (raw.isNotEmpty) {
      final n = RegExp(r'^\d{1,9}$').hasMatch(raw) ? int.parse(raw) : -1;
      if (n < data.localWindowMin || n > data.localWindowMax) throw ProviderError('local-window');
      window = n;
    }
    String? named(String key) {
      final v = credential[key]?.trim();
      return v == null || v.isEmpty ? null : v;
    }

    return ServerSpec(
      id: id,
      name: name,
      baseUrl: credential['baseUrl'] ?? '',
      keyRef: keyRef,
      headersRef: headersRef,
      tools: credential['tools'] == 'native' ? ServerToolMode.native : ServerToolMode.prompted,
      vision: credential['images'] == 'yes',
      window: window,
      imageModel: named('imageModel'),
      imageEdits: credential['imageEdits'] == 'yes',
      speechModel: named('speechModel'),
    );
  }

  /// The window is checked like the form's (`local-window`).
  int? get checkedWindow {
    final w = window;
    if (w != null && (w < data.localWindowMin || w > data.localWindowMax)) {
      throw ProviderError('local-window');
    }
    return w;
  }

  /// The headers a request carries: the checked extra headers (the spec's, then the store's), and
  /// the key as `Authorization: Bearer` - never in the URL. Read at each call.
  Future<Map<String, String>> requestHeaders(CredentialStore? store) async {
    final extra = <String, Object?>{...headers};
    if (headersRef != null) {
      extra.addAll(parseServerHeaders(await store?.getApiKey(headersRef!)));
    }
    final checked = checkServerHeaders(extra);
    final key = keyRef == null ? null : await store?.getApiKey(keyRef!);
    return {...checked, if (key != null && key.isNotEmpty) 'authorization': 'Bearer $key'};
  }

  /// The model of [modelId] on this server as a [ProviderModelSpec] (`openai-compatible`, the
  /// checked base, the key by its ref, the checked extra headers of [headers]).
  ProviderModelSpec modelSpec(String modelId) => ProviderModelSpec(
    providerType: 'openai-compatible',
    model: modelId,
    baseURL: checkedBaseUrl,
    credentialRef: keyRef,
    headers: checkServerHeaders(headers),
  );
}

/// The stored list of servers, checked again when read (`parseServers`): an entry that does not
/// fit is left out, an id only once, at most 12.
List<({String id, String name})> parseServers(Object? value) {
  if (value is! List) return const [];
  final out = <({String id, String name})>[];
  for (final raw in value) {
    if (raw is! Map) continue;
    final id = raw['id'];
    final name = raw['name'];
    if (id is! String || !data.serverIdPattern.hasMatch(id) || out.any((s) => s.id == id)) {
      continue;
    }
    final clean = name is String ? cleanServerName(name) : '';
    out.add((id: id, name: clean.isEmpty ? id : clean));
    if (out.length >= data.maxServers) break;
  }
  return out;
}

/// An [http.Client] for one server: a request to anything but [base] is refused before it
/// leaves (`local-url-outside`: the key would go with it), the [extra] headers are added after
/// that check (so they reach this base and nothing else), and a redirect is never followed.
class ServerClient extends http.BaseClient {
  ServerClient(this.base, {http.Client? inner, this.extra = const {}})
    : _inner = inner ?? http.Client();
  final String base;
  final Map<String, String> extra;
  final http.Client _inner;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) {
    if (!isUnderBase('${request.url}', base)) {
      return Future.error(ProviderError('local-url-outside', detail: {'base': base}));
    }
    request.followRedirects = false;
    request.headers.addAll(extra);
    return _inner.send(request);
  }

  @override
  void close() => _inner.close();
}
