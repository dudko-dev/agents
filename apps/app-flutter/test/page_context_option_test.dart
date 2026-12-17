// The web build's page context: off by default, on only by start-up options; the host page
// around an iframe only by exact origins, and none at all when one of them is bad.

import 'package:dudko_agent_app/page_context_option.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('guard: off by default, and off the web whatever the options say', () {
    expect(appPageContextOptions(web: true), isNull);
    expect(appPageContextOptions(web: true, names: '', frameOrigins: ''), isNull);
    expect(appPageContextOptions(web: true, names: 'bogus'), isNull);
    expect(
      appPageContextOptions(web: false, names: 'path title', frameOrigins: 'https://a.test'),
      isNull,
    );
  });

  test('the names switch on their collectors, never a field value', () {
    final o = appPageContextOptions(web: true, names: 'path,title focus')!;
    expect(o.collect.path && o.collect.title && o.collect.focus, isTrue);
    expect(o.collect.url || o.collect.selection, isFalse);
    expect(o.collect.focusValues, isFalse);
    expect(o.frame, isNull);
  });

  test('the frame by exact origins', () {
    final o = appPageContextOptions(web: true, frameOrigins: 'https://a.test, https://b.test')!;
    expect(o.frame!.allowedOrigins, ['https://a.test', 'https://b.test']);
    expect(o.collect.none, isTrue);
  });

  test('guard: one bad origin, no frame at all - never a looser one', () {
    expect(appPageContextOptions(web: true, frameOrigins: 'https://a.test *'), isNull);
    expect(appPageContextOptions(web: true, frameOrigins: 'http://a.test'), isNull);
    final o = appPageContextOptions(web: true, names: 'title', frameOrigins: '*')!;
    expect(o.frame, isNull);
  });
}
