// A model the key cannot use (the app's `models/watch.ts` `watchModel`, `providers/unavailable.ts`
// and `agent/use-unavailable.ts`): a model call the provider answers "not available to this key" -
// Gemini's 429 RESOURCE_EXHAUSTED with a quota of `limit: 0` on a free-tier key, a 403 / 404 of
// the model - is reported with its provider and model, never asked again, and the chat says which
// model, in which role, is not available with this key, with the way to choose another. Nothing
// is replaced or retried by itself: the person decides (the app's rule).
//
// WHERE: the app wraps the model, and the AI SDK retries OUTSIDE it - its `ModelUnavailableError`
// is no `APICallError`, so it is not retried. The Dart core's providers retry INSIDE the model, on
// the answer's status (`http_util.dart`: 408 / 409 / 429 / 5xx, two more times, 2 s then 4 s).
// So the demo watches one step lower, at the HTTP client the agent is given (`AgentConfig.
// httpClient`): such an answer reaches the core as 400 - not retryable, and still a failure a
// stronger tier may take over, as the app's error is (`isEscalatableError`) - carrying the app's
// own sentence instead of the provider's text (which can quote the key, and would be saved with
// the chat).

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';

import '../servers/server_calls.dart' show serverAnswer, serverAnswerIn, serverProviderOfRequest;
import '../settings/controls.dart';
import '../settings/look.dart';
import 'controls.dart';

import 'helpers.dart' show HelperProfile, helperTool;
import 'search.dart' show FailedCall, failureWord, isModelUnavailable;
import 'words.dart';
import 'i18n.dart';

/// The status the core is given for a model the key cannot use: one it does not retry.
const unavailableStatus = 400;

/// The model a call is for: Gemini names it in the path (`/models/<id>:generateContent`), the
/// others in the JSON body (`model`) of their chat endpoint. Null for any other request.
String? modelOfRequest(http.BaseRequest request) {
  final path = request.url.path;
  final gemini = RegExp(
    r'/models/([^/:]+):(?:generateContent|streamGenerateContent)$',
  ).firstMatch(path);
  if (gemini != null) return Uri.decodeComponent(gemini[1]!);
  if (request is! http.Request) return null;
  if (!RegExp(r'/(?:chat/completions|messages|responses)$').hasMatch(path)) return null;
  try {
    final body = jsonDecode(request.body);
    final model = body is Map ? body['model'] : null;
    return model is String && model.isNotEmpty ? model : null;
  } catch (_) {
    return null;
  }
}

/// The app's `ModelUnavailableError` message: the model and the provider's status word, never
/// its text.
String unavailableMessage(String provider, String model, FailedCall call) {
  final word = failureWord(call);
  final failure = word == null ? '${call.status}' : '${call.status} $word';
  return 'The model $model is not available with this key [provider $provider $failure].';
}

/// The HTTP client of the agent's model calls, watched (`watchModel`): an answer of [providerOf]'s
/// provider that says the key cannot use the model is reported ([onUnavailable]) and handed to
/// the core as [unavailableStatus] with the app's sentence; every other answer passes as it came.
class UnavailableWatch extends http.BaseClient {
  UnavailableWatch(this._inner, {required this.providerOf, required this.onUnavailable});
  final http.Client _inner;

  /// The connected provider a request goes to (by its origin), or null. One of the person's
  /// servers is told by its model's mark, not by its address: two may share one.
  final String? Function(Uri url) providerOf;

  /// A model the key cannot use: its provider and id.
  final void Function(String provider, String model) onUnavailable;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    // Read before the request goes on: the server's mark is taken off there.
    final provider = serverProviderOfRequest(request) ?? providerOf(request.url);
    final model = provider == null ? null : modelOfRequest(request);
    final res = await _inner.send(request);
    if (provider == null || model == null || res.statusCode < 400) return res;
    // An error's body is small: read it whole to judge it, and hand on the same bytes.
    final bytes = await res.stream.toBytes();
    Object? body;
    try {
      body = jsonDecode(utf8.decode(bytes, allowMalformed: true));
    } catch (_) {
      body = null;
    }
    final call = (status: res.statusCode, body: body);
    if (!isModelUnavailable(provider, call)) return _again(res, bytes, res.statusCode);
    onUnavailable(provider, model);
    // What one of the person's servers said of it stays with the app's sentence.
    final error = body is Map ? body['error'] : null;
    final message = error is Map ? error['message'] : null;
    final answer = isServerProvider(provider) && message is String ? serverAnswerIn(message) : null;
    final said = utf8.encode(
      jsonEncode({
        'error': {
          'code': res.statusCode,
          'message': [
            unavailableMessage(provider, model, call),
            if (answer != null) serverAnswer(answer.id, answer.status, answer.words),
          ].join('\n'),
          'status': ?failureWord(call),
        },
      }),
    );
    return _again(res, said, unavailableStatus);
  }

  http.StreamedResponse _again(http.StreamedResponse res, List<int> bytes, int status) =>
      http.StreamedResponse(
        Stream.value(bytes),
        status,
        contentLength: bytes.length,
        request: res.request,
        headers: {...res.headers}..remove('content-length'),
        isRedirect: res.isRedirect,
        persistentConnection: res.persistentConnection,
        reasonPhrase: status == res.statusCode ? res.reasonPhrase : null,
      );

  @override
  void close() => _inner.close();
}

/// A model of a run that the key could not use (`UnavailableModel`), named with its roles, or the
/// helper profiles (`ask_model`) that ran on it when it plays none.
class UnavailableModel {
  const UnavailableModel({
    required this.provider,
    required this.id,
    required this.label,
    required this.tiers,
    required this.helpers,
    this.refused = false,
  });

  /// The key (the gateway's token) was refused, not the model missing.
  final bool refused;
  final String provider;
  final String id;
  final String label;
  final List<String> tiers;
  final List<String> helpers;
}

/// The failed models of a run, each once, named with their roles (`describeUnavailable`, pure).
List<UnavailableModel> describeUnavailable(
  List<({String provider, String id})> failures,
  RolePicks? picks, [
  List<HelperProfile> helpers = const [],
  Set<String> refused = const {},
]) {
  final seen = <String, ({String provider, String id})>{};
  for (final f in failures) {
    seen['${f.provider}|${f.id}'] = f;
  }
  return [
    for (final f in seen.values)
      () {
        final roles = picks == null
            ? const <String>[]
            : [
                for (final t in tiers)
                  if (picks[t].provider == f.provider && picks[t].model.id == f.id) t,
              ];
        final own = helpers.where((h) => h.provider == f.provider && h.model.id == f.id).toList();
        final label = roles.isNotEmpty
            ? picks![roles.first].model.label
            : (own.firstOrNull?.model.label ?? f.id);
        return UnavailableModel(
          provider: f.provider,
          id: f.id,
          label: label,
          tiers: roles,
          helpers: roles.isNotEmpty ? const [] : [for (final h in own) h.name],
          refused: refused.contains('${f.provider}|${f.id}'),
        );
      }(),
  ];
}

/// `unavail.message`: "{model} ({tier}) is not available with this key." - the provider named
/// with the model when more than one is connected ([named]).
String unavailableText(UnavailableModel m, {required bool named, required String providerName}) {
  final model = named ? '${m.label} · $providerName' : m.label;
  final tier = m.tiers.isNotEmpty
      ? m.tiers.map(tierName).join(', ')
      : m.helpers.isNotEmpty
      ? m.helpers.map((h) => '$helperTool $h').join(', ')
      : '—';
  return tr(m.refused ? 'unavail.refused' : 'unavail.message', {
    'model': model,
    'tier': tier,
    'provider': providerName,
  });
}

/// `unavail.action`.
String get unavailableAction => tr('unavail.action');

/// `Unavailable`: each model of the answer's run that the key could not use - which, in which
/// role, on which provider - and the way to the roles to choose another. Never replaced silently.
class UnavailableNotice extends StatelessWidget {
  const UnavailableNotice({
    super.key,
    required this.models,
    required this.named,
    required this.nameOf,
    required this.onModels,
  });
  final List<UnavailableModel> models;

  /// Name the provider with the model (more than one is connected).
  final bool named;
  final String Function(String provider) nameOf;
  final VoidCallback onModels;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Semantics(
      liveRegion: true,
      child: Gapped(
        key: const ValueKey('model-unavailable'),
        gap: 8,
        children: [
          for (final m in models)
            AppNote(
              unavailableText(m, named: named, providerName: nameOf(m.provider)),
              key: ValueKey('model-unavailable-${m.provider}|${m.id}'),
            ),
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: AppButton(
              key: const ValueKey('model-unavailable-choose'),
              label: unavailableAction,
              onPressed: onModels,
            ),
          ),
          SizedBox(height: look.radiusSm / 2),
        ],
      ),
    );
  }
}
