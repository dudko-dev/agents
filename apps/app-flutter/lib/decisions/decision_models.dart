// Who can answer the agent's closed questions among the connected providers (the web app's
// `agent/decision-models.ts` and `providerDecisionModel` of `agent/decision.ts`): a cloud
// provider's Decisions API, or a model of one of the person's servers read through token
// logprobs. The classifier on this device is `classifier.dart`.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';

/// The decision model each cloud provider offers (`DECISION_MODELS`), by the provider's id - also
/// the core's `providerType` for its Decisions API.
const decisionModels = <String, String>{
  'google': 'gemini-decision-1',
  'openai': 'gpt-6-luna',
  'openrouter': 'typesafe/jev-1.13',
};

/// Whether a model of a server's listing can answer: a chat model, not one of its pictures, voices
/// or embeddings.
bool canDecide(ModelInfo m) => !m.image && !m.speech && !m.embedding;

/// A connected provider's decision model, built by [build] for each question (its key is read
/// then and not kept), and asked only where the person allowed that provider to receive their
/// text. A server that answered without logprobs is not asked again.
class ProviderDecisions implements DecisionModel {
  ProviderDecisions({required this.name, required this.allowed, required this.build});

  @override
  final String name;
  final bool Function() allowed;
  final Future<DecisionModel> Function() build;
  Object? _refused;

  @override
  Future<DecisionAnswer> decide(DecisionQuestion question, DecisionCallOptions options) async {
    if (_refused case final error?) throw error;
    if (!allowed()) throw StateError('decisionModel: the provider is not allowed');
    final model = await build();
    try {
      return await model.decide(question, options);
    } catch (e) {
      // The core's words for it (`LogprobsDecisionModel`).
      if ('$e'.contains('answered without logprobs')) _refused = e;
      rethrow;
    }
  }
}
