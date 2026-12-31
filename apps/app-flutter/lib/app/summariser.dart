// The model that writes the summaries (Settings → Models → Advanced, the web app's
// `agentPrefs.summariser`): built at its first summary, and asked only where the person allowed
// its provider to receive their text - otherwise no summary is written, and the core shortens the
// older part without one.

import 'package:dudko_agent/dudko_agent.dart';

class SummaryModel extends LanguageModel {
  SummaryModel({required this.spec, required this.allowed, required this.build});
  final ProviderModelSpec spec;
  final bool Function() allowed;
  final Future<LanguageModel> Function() build;
  Future<LanguageModel>? _built;

  @override
  String get provider => switch (spec.providerType) {
    'google' => 'google.generative-ai',
    'anthropic' => 'anthropic.messages',
    final type => '$type.chat',
  };

  @override
  String get modelId => spec.model;

  Future<LanguageModel> _model() async {
    if (!allowed()) throw StateError('the summariser\'s provider is not allowed');
    try {
      return await (_built ??= build());
    } on Object {
      // Not kept: the next summary tries again.
      _built = null;
      rethrow;
    }
  }

  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    yield* (await _model()).doStream(options);
  }

  @override
  Future<ModelResponse> doGenerate(ModelCallOptions options) async =>
      (await _model()).doGenerate(options);
}
