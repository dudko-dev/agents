// The web build's page (`lib/update/web_build_web.dart`): the build it names, and the reload it
// allows itself without a press.
//
//   flutter test --platform chrome test/web/web_build_web_test.dart

@TestOn('browser')
library;

import 'package:dudko_agent_app/update/web_build.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:web/web.dart' as web;

void main() {
  setUp(() => web.window.sessionStorage.clear());

  test('the build is the one the page names; a page that names none has none', () {
    expect(platformWebBuild()!.running, isNull);
    final meta = web.HTMLMetaElement()
      ..name = 'app-build'
      ..content = '0f9a';
    web.document.head!.appendChild(meta);
    addTearDown(() => meta.remove());
    expect(platformWebBuild()!.running, '0f9a');
  });

  test('guard: one reload without a press for a build, not one after another', () {
    final page = platformWebBuild()!;
    expect(page.takeTurn('b2'), isTrue);
    expect(page.takeTurn('b2'), isFalse);
    expect(platformWebBuild()!.takeTurn('b2'), isFalse);
    expect(page.takeTurn('c3'), isTrue);
  });
}
