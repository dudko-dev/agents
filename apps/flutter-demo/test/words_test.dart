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
}
