// The person's own Cloudflare AI Gateway - the port of the app's `providers/cloudflare-gateway.ts`
// (and of the gateway half of `local-url.ts`). Two routes under its one address: chat and
// embeddings on `<gateway>/compat`, with the ids its listing names (`<provider>/<model>`), and
// pictures, speech and speech to text on `<gateway>/workers-ai/<model>` (`gateway_media.dart`).
// The vendors' keys are the gateway's. The person's secrets here - the gateway's own token
// (`cf-aig-authorization`) and a Cloudflare Access service token - are sent only when given, to
// the gateway's address and nowhere else (`ServerClient`). A security boundary: every rule has a
// `guard:` test in `test/providers_gateway_test.dart`.

import 'dart:convert';

import '../models/data.g.dart' as data;
import '../json.dart';
import 'model_info.dart';
import 'registry.dart';
import 'server.dart';

/// The provider id of the person's own Cloudflare AI Gateway (and its provider type).
const gatewayProvider = 'cloudflare-gateway';

/// Its name, as the app shows it.
const gatewayLabel = 'Cloudflare AI Gateway';

/// Whether [provider] is the person's gateway.
bool isGatewayProvider(String provider) => provider == gatewayProvider;

/// An endpoint of the person's own - one of their servers or their gateway: its listing may be
/// long, its models are theirs to choose, and a call that asks for no limit may get a small one
/// (`isOwnEndpoint`).
bool isOwnEndpoint(String provider) => isServerProvider(provider) || isGatewayProvider(provider);

/// The Workers AI picture models offered on every gateway: its listing names none. Each takes
/// `{ prompt }` as JSON. The first is the app's pick.
const gatewayPictureModels = data.gatewayPictureModels;

/// A gateway's chat endpoint (or one of its calls) and its Workers AI route, pasted for the base.
final _gatewayEndpoint = RegExp(
  r'/(?:compat(?:/(?:chat/completions|models|embeddings))?|workers-ai(?:/@(?:cf|hf)/.*)?)$',
  caseSensitive: false,
);
final _loopbackStart = RegExp(r'^(?:localhost|127\.0\.0\.1)(?:[:/]|$)', caseSensitive: false);
final _trailingSlashes = RegExp(r'(?<!/)/+$');

/// A gateway's address, checked (`checkGatewayUrl`) by the rules of a server's
/// ([checkLocalUrl]): the gateway's BASE (no `/v1` is added), with a pasted `…/compat`, one of its
/// calls or a `…/workers-ai` model cut off. A bare domain is read as https (plain http for this
/// computer only).
LocalUrlCheck checkGatewayUrl(String raw) {
  final parsed = parseAddress(raw, (rest) => _loopbackStart.hasMatch(rest) ? 'http' : 'https');
  final url = parsed.url;
  if (url == null) return (ok: false, url: null, problem: parsed.problem);
  final path = url.path
      .replaceAll(_trailingSlashes, '')
      .replaceFirst(_gatewayEndpoint, '')
      .replaceAll(_trailingSlashes, '');
  return (ok: true, url: '${url.origin}$path', problem: null);
}

const _urlCodes = {
  'invalid': 'cf-url-invalid',
  'scheme': 'local-url-scheme',
  'insecure-host': 'local-url-insecure',
  'userinfo': 'local-url-userinfo',
  'query': 'local-url-query',
};

/// The gateway's base address, checked where every URL is made: a [ProviderError] when it breaks
/// a rule.
String gatewayRootUrl(String raw) {
  final checked = checkGatewayUrl(raw);
  if (!checked.ok) throw ProviderError(_urlCodes[checked.problem]!);
  return checked.url!;
}

/// Cloudflare's own AI Gateway host: a browser's preflight is answered without CORS headers, so a
/// page cannot call it (a device can).
bool isCloudflareGatewayHost(String url) =>
    Uri.tryParse(url)?.host.toLowerCase() == 'gateway.ai.cloudflare.com';

final _bearer = RegExp(r'^bearer\s+', caseSensitive: false);

/// The gateway token as typed, a pasted `Bearer ` taken off.
String cleanGatewayToken(String? token) => (token ?? '').trim().replaceFirst(_bearer, '');

/// The headers a request to the gateway carries: its token and the Access service token, each only
/// when given - and the service token's two halves only together (`cf-access-pair`). No
/// `Authorization`: the vendors' keys are the gateway's. A value that may not be a header is
/// refused (`local-header`, the NAME in the detail - never the value).
Map<String, String> gatewayHeaders({String? token, String? accessId, String? accessSecret}) {
  final t = cleanGatewayToken(token);
  final id = (accessId ?? '').trim();
  final secret = (accessSecret ?? '').trim();
  if (id.isEmpty != secret.isEmpty) throw ProviderError('cf-access-pair');
  final headers = {
    if (t.isNotEmpty) 'cf-aig-authorization': 'Bearer $t',
    if (id.isNotEmpty) ...{'CF-Access-Client-Id': id, 'CF-Access-Client-Secret': secret},
  };
  for (final e in headers.entries) {
    if (!headerValueAllowed(e.value)) {
      throw ProviderError('local-header', detail: {'name': e.key});
    }
  }
  return headers;
}

/// What of a request's headers is secret: never in an error, a log or a saved run.
List<String> gatewaySecrets(Map<String, String> headers) => [
  for (final e in headers.entries)
    e.key.toLowerCase() == 'cf-aig-authorization' ? cleanGatewayToken(e.value) : e.value,
];

/// [text] with every one of [secrets] (and its JSON spelling) replaced: a gateway or a model may
/// echo the request it refused.
String hideSecrets(String text, Iterable<String> secrets) {
  final forms = <String>{
    for (final s in secrets)
      if (s.length >= 4) ...[s, jsonEncode(s).substring(1, jsonEncode(s).length - 1)],
  }.toList()..sort((a, b) => b.length - a.length);
  var out = text;
  for (final form in forms) {
    out = out.replaceAll(form, '***');
  }
  return out;
}

/// The Access service token as a [CredentialStore] keeps it: one JSON object `{id, secret}`.
String accessTokenJson(String id, String secret) =>
    jsonEncode({'id': id.trim(), 'secret': secret.trim()});

/// The two halves of a kept [accessTokenJson] (empty strings: none kept).
({String id, String secret}) accessTokenOf(String? stored) {
  final parsed = stored == null || stored.isEmpty ? null : tryJsonDecode(stored);
  final m = asObject(parsed);
  String half(String k) => m?[k] is String ? m![k]! as String : '';
  return (id: half('id'), secret: half('secret'));
}

/// One gateway: what the app's form holds, typed. Nothing secret in it - the token and the Access
/// service token are refs into a [CredentialStore], read at each call.
class GatewaySpec {
  const GatewaySpec({required this.baseUrl, this.tokenRef, this.accessRef, this.imageModel});

  /// The address as given; [root] is what requests are made under.
  final String baseUrl;

  /// Where its token is kept, if it has one.
  final String? tokenRef;

  /// Where the Access service token is kept ([accessTokenJson]), if it has one.
  final String? accessRef;

  /// The picture model typed in the form (a Workers AI id).
  final String? imageModel;

  /// The checked base address: a [ProviderError] when it breaks a rule.
  String get root => gatewayRootUrl(baseUrl);

  /// The picture model typed, as `@cf/…`; another kind of id is refused (`cf-model`).
  String? get pictureModel {
    final typed = imageModel?.trim() ?? '';
    if (typed.isEmpty) return null;
    final model = workersModelOf(typed);
    if (model == null) throw ProviderError('cf-model');
    return model;
  }

  /// The checked headers of a request ([gatewayHeaders]), read at each call.
  Future<Map<String, String>> requestHeaders(CredentialStore? store) async {
    final token = tokenRef == null ? null : await store?.getApiKey(tokenRef!);
    final access = accessTokenOf(accessRef == null ? null : await store?.getApiKey(accessRef!));
    return gatewayHeaders(token: token, accessId: access.id, accessSecret: access.secret);
  }
}

final _workersPrefix = RegExp(r'^workers-ai/');
final _workersModel = RegExp(r'^@(?:cf|hf)/[A-Za-z0-9_-][\w.-]*/[A-Za-z0-9_-][\w.-]*$');

/// A Workers AI model's id as the native route takes it: `@cf/…` (a listed `workers-ai/@cf/…`
/// without its prefix). Null for anything else - no segment may start with a dot, so an id never
/// leaves the route.
String? workersModelOf(String id) {
  final model = id.trim().replaceFirst(_workersPrefix, '');
  return _workersModel.hasMatch(model) ? model : null;
}

/// The native URL of a Workers AI model under [root]: the `@` and the slashes as they are.
String gatewayModelUrl(String root, String id) {
  final model = workersModelOf(id);
  if (model == null) throw ProviderError('cf-model');
  return '$root/workers-ai/$model';
}

/// A chat request as Workers AI takes it (`gatewayRequestBody`): a message's content is a string
/// there, so parts that are text only are joined into one, and on a Workers AI model the `null`
/// an assistant's tool call is sent with becomes ''. A content with a picture or a file goes as it
/// is: a model that reads none refuses it in its own words.
Map<String, Object?> gatewayRequestBody(Map<String, Object?> body) {
  final messages = body['messages'];
  if (messages is! List) return body;
  final workers = '${body['model'] ?? ''}'.startsWith('workers-ai/');
  Object? shaped(Object? raw) {
    final message = asObject(raw);
    if (message == null) return raw;
    final content = message['content'];
    if (workers && content == null && message.containsKey('content')) {
      return {...message, 'content': ''};
    }
    if (content is! List) return raw;
    final texts = [
      for (final part in content)
        if (asObject(part) case final p? when p['type'] == 'text' && p['text'] is String)
          p['text']! as String,
    ];
    return texts.length != content.length ? raw : {...message, 'content': texts.join('\n\n')};
  }

  return {
    ...body,
    'messages': [for (final m in messages) shaped(m)],
  };
}

/// The errors an answer of Workers AI or of the gateway holds: at the top of the body on `/compat`
/// (`internalCode`, `message`), in its `errors` / `error` list on the native route (`code`).
List<({int? code, String message})> gatewayErrors(Object? body) {
  final top = asObject(body is String ? tryJsonDecode(body) : body) ?? const {};
  final listed = [
    for (final v in [top['errors'], top['error']])
      if (v is List) ...v,
  ];
  return [
    for (final raw in [top, ...listed])
      () {
        final e = asObject(raw) ?? const {};
        final code = e['internalCode'] ?? e['code'];
        return (
          code: code is num ? code.toInt() : int.tryParse('${code ?? ''}'),
          message: '${e['message'] ?? ''}',
        );
      }(),
  ];
}

/// A model that is gone for good, as Workers AI says it: retired (410, code 5028) or no such model
/// (5007). `/compat/models` goes on listing such ids.
bool gatewayModelGone(int? status, Object? body) =>
    status == 410 || gatewayErrors(body).any((e) => e.code == 5007 || e.code == 5028);

final _agreement = RegExp(r'\bModel Agreement\b');

/// A model behind a licence the account has not accepted (403, code 5016 "Model Agreement"). The
/// answer asks for the prompt `agree`: accepting is the person's act, and the app never sends it.
/// A 403 without the code or those words is the key's refusal, and stays one.
bool gatewayModelGated(int? status, Object? body) => gatewayErrors(
  body,
).any((e) => e.code == 5016 || (status == 403 && _agreement.hasMatch(e.message)));
