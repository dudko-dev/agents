// A chat model on the person's Cloudflare AI Gateway, watched, with a successor (the app's
// `models/watch.ts` `watchModel` and `withSuccessor`). The gateway's list goes on naming models
// that are retired or wait for a licence: when a call says so of a model Auto picked, it goes to
// the model Auto picks next, and every later call with it, so the run goes on. What the person
// picked by hand is never replaced - its error is shown. The licence is never accepted for them.

import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';

import '../servers/server_calls.dart' show serverAnswer, serverAnswerIn;
import 'search.dart' show isModelUnavailable;
import 'unavailable.dart' show unavailableMessage, unavailableStatus;

/// What a failed call of a gateway model says of it.
enum GatewayRefusal {
  /// Retired, or no such model (410, 5028, 5007).
  gone,

  /// Waits for a licence the account has not accepted (5016).
  gated,

  /// The gateway or the provider behind it has no such model for this account.
  unavailable,

  /// The token or Access was refused (401 / 403).
  refused,
}

/// The error's body as the classifiers read it: parsed JSON, else the text.
Object? _bodyOf(ApiCallError e) {
  final text = e.responseBody;
  if (text == null) return null;
  try {
    return jsonDecode(text);
  } on FormatException {
    return text;
  }
}

/// How a failed call of a gateway model reads (null: an ordinary failure).
GatewayRefusal? gatewayRefusalOf(ApiCallError e) {
  final status = e.statusCode;
  if (status == null) return null;
  final body = _bodyOf(e);
  if (gatewayModelGone(status, body)) return GatewayRefusal.gone;
  if (gatewayModelGated(status, body)) return GatewayRefusal.gated;
  if (isModelUnavailable(gatewayProvider, (status: status, body: body))) {
    return GatewayRefusal.unavailable;
  }
  return status == 401 || status == 403 ? GatewayRefusal.refused : null;
}

/// A model of the gateway as a run has it. One object serves every run.
class GatewayModel extends LanguageModel {
  GatewayModel({
    required this.id,
    required this.build,
    required this.successor,
    required this.onStanding,
  });

  /// Its id in the gateway's list.
  final String id;

  /// The model itself, built at its first call.
  final Future<LanguageModel> Function() build;

  /// What takes over from this model when it is gone or gated (null: nothing): asked once, for
  /// every run.
  final Future<LanguageModel?> Function(GatewayRefusal refusal) successor;

  /// A refusal that nothing takes over, told once per call: it is called as the code of the run
  /// whose call it was, so the app can say it under that run's answer.
  final void Function(GatewayRefusal refusal) onStanding;

  Future<LanguageModel>? _built;
  Future<LanguageModel?>? _asked;
  LanguageModel? _successor;

  @override
  String get provider => _successor?.provider ?? '$gatewayProvider.chat';

  @override
  String get modelId => _successor?.modelId ?? id;

  /// The model that takes this call over, or null: the error stands, and the caller's run is
  /// told. The successor of a model that is gone or gated is asked for once: calls that failed
  /// together share the answer, but each of them is told.
  Future<LanguageModel?> _after(GatewayRefusal refusal) async {
    if (refusal == GatewayRefusal.gone || refusal == GatewayRefusal.gated) {
      if (await (_asked ??= successor(refusal)) case final next?) return _successor = next;
    }
    // Not inside what is asked once: here this is still the caller's code, in its run.
    onStanding(refusal);
    return null;
  }

  /// The error a run gets when nothing takes the call over: of a model that is not there, the
  /// app's sentence with what the gateway said, and no retry; of anything else, as it came.
  ApiCallError _standing(ApiCallError e, GatewayRefusal refusal) {
    if (refusal != GatewayRefusal.gone && refusal != GatewayRefusal.unavailable) return e;
    final said = serverAnswerIn(e.message);
    return ApiCallError(
      message: [
        unavailableMessage(gatewayProvider, id, (status: e.statusCode!, body: _bodyOf(e))),
        if (said != null) serverAnswer(said.id, said.status, said.words),
      ].join('\n'),
      statusCode: unavailableStatus,
      url: e.url,
      isRetryable: false,
    );
  }

  @override
  Future<ModelResponse> doGenerate(ModelCallOptions options) async {
    if (_successor case final next?) return next.doGenerate(options);
    final model = await (_built ??= build());
    try {
      return await model.doGenerate(options);
    } on ApiCallError catch (e) {
      final refusal = gatewayRefusalOf(e);
      if (refusal == null) rethrow;
      final next = await _after(refusal);
      if (next == null) throw _standing(e, refusal);
      return next.doGenerate(options);
    }
  }

  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    if (_successor case final next?) {
      yield* next.doStream(options);
      return;
    }
    final model = await (_built ??= build());
    var started = false;
    try {
      await for (final part in model.doStream(options)) {
        started = true;
        yield part;
      }
    } on ApiCallError catch (e) {
      // An answer that has begun cannot be asked for again.
      final refusal = started ? null : gatewayRefusalOf(e);
      if (refusal == null) rethrow;
      final next = await _after(refusal);
      if (next == null) throw _standing(e, refusal);
      yield* next.doStream(options);
    }
  }
}
