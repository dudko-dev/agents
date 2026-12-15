// The app's words for numbers and provider failures, as the app (apps/app) says them.
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_demo/app/words.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('a window in tokens is said compactly, as Intl.NumberFormat compact (one decimal)', () {
    expect(compactTokens(900), '900');
    expect(compactTokens(1000), '1K');
    expect(compactTokens(131072), '131.1K');
    expect(compactTokens(200000), '200K');
    expect(compactTokens(999999), '1M');
    expect(compactTokens(1048576), '1M');
    expect(compactTokens(2097152), '2.1M');
  });

  test('a refused key is said in the app\'s words, never the provider\'s text', () {
    final refused = ProviderError('unauthorized', status: 401, detail: {'message': 'API key bad'});
    expect(providerErrorText(refused), startsWith('The provider did not accept the key (401).'));
    expect(providerErrorText(refused), isNot(contains('API key bad')));
    expect(providerErrorText(StateError('boom')), isNot(contains('boom')));
  });

  test('a run that failed is said in the app\'s words, by what ended it', () {
    final general = runErrorWords('Error: Something the provider said, 500');
    expect(general.text, startsWith('The answer could not be finished.'));
    expect(general.text, isNot(contains('provider said')));
    expect(general.tune, isFalse);

    const window =
        'Error: The conversation no longer fits the context window of "Gemini Pro" (40000 tokens; '
        'the window is 32000).';
    final first = runErrorWords(window, firstTurn: true);
    expect(first.text, contains('alone need about 40K tokens'));
    expect(first.text, contains('Gemini Pro'));
    expect(first.tune, isTrue);
    final later = runErrorWords(window, model: 'Pro');
    expect(later.text, contains('too long for Pro (its window is ~32K tokens)'));
    expect(later.tune, isTrue);
    // No size in the error and the model's window only a guess: no number is said.
    const noSize = 'Error: The conversation no longer fits the context window of "X".';
    expect(
      runErrorWords(noSize, window: 8000, windowAssumed: true).text,
      contains('too long for the window of X'),
    );
    expect(runErrorWords(noSize, window: 8000).text, contains('~8K tokens'));

    final cut = runErrorWords(
      "[planner] the model's output was cut off at 2048 tokens, the default cap for this stage "
      '(a share of the 32000-token window)',
      model: 'M',
    );
    expect(
      cut.text,
      'M was cut off at 2048 tokens before it finished its plan. Pick a stronger '
      'model, or one with a larger window.',
    );
    expect(cut.tune, isTrue);
    final noPlan = runErrorWords('[planner] the model returned no text', model: 'M');
    expect(noPlan.text, startsWith("M did not follow the agent's format"));
    expect(noPlan.tune, isFalse);
    final noAnswer = runErrorWords('[synthesizer] the model returned no answer', model: 'M');
    expect(noAnswer.text, 'M wrote no answer. Try again, or pick a stronger model.');
  });
}
