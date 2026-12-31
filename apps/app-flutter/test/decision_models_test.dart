// A connected provider's decision model (`decisions/decision_models.dart`): asked only where the
// person allowed it, built for each question.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/decisions/decision_models.dart';
import 'package:flutter_test/flutter_test.dart';

const _question = DecisionQuestion(
  id: 'replan',
  prompt: 'Continue or finish?',
  options: [
    DecisionOption(id: 'continue'),
    DecisionOption(id: 'finish'),
  ],
);
const _options = DecisionCallOptions();

void main() {
  test('GUARD: a provider not allowed to receive the text is never built or asked', () async {
    var built = 0;
    var allowed = false;
    final decisions = ProviderDecisions(
      name: 'openai:gpt-6-luna',
      allowed: () => allowed,
      build: () async {
        built++;
        return FunctionDecisionModel(
          (q, o) async => const DecisionAnswer(choice: 'finish', confidence: 0.9),
        );
      },
    );
    await expectLater(decisions.decide(_question, _options), throwsStateError);
    expect(built, 0);
    allowed = true;
    expect((await decisions.decide(_question, _options)).choice, 'finish');
    // Built anew for each question, so a key removed since is not used.
    await decisions.decide(_question, _options);
    expect(built, 2);
  });

  test('a server that answers without logprobs is not asked again', () async {
    var asked = 0;
    final decisions = ProviderDecisions(
      name: 'local:srv00001:small',
      allowed: () => true,
      build: () async => FunctionDecisionModel((q, o) async {
        asked++;
        throw StateError('decisionModel: the server answered without logprobs');
      }),
    );
    await expectLater(decisions.decide(_question, _options), throwsStateError);
    await expectLater(decisions.decide(_question, _options), throwsStateError);
    expect(asked, 1);
  });
}
