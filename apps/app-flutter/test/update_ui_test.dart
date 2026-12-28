// The app's own updates as the person sees them: the band over the screens, Settings → App and
// data → Updates, at a phone's and a desktop's width; that an update waits for a run or a message
// not sent; and that a store build or the web offers nothing.

import 'dart:async';

import 'package:dudko_agent_app/distribution.dart';
import 'package:dudko_agent_app/update/release.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';

import 'demo_app_test.dart';
import 'helpers/fake_updater.dart';
import 'helpers/scripted_gemini.dart';

const _direct = Distribution(store: false, platform: TargetPlatform.linux);
const _phone = Size(390, 844);
const _desktop = Size(1280, 800);

Future<String> _current() async => '0.0.3';

Finder _key(String key) => find.byKey(ValueKey(key));

String _bannerText(WidgetTester tester) => tester.widget<Text>(_key('update-text')).data!;

/// [text] in the chat's message box.
Future<void> _write(WidgetTester tester, String text) async {
  await tester.enterText(_key('composer-input'), text);
  await settle(tester);
}

void main() {
  for (final (width, size) in [('phone', _phone), ('desktop', _desktop)]) {
    testWidgets('$width: a newer version is offered quietly, and can be skipped', (tester) async {
      final h = await harness(tester);
      final updater = FakeUpdater();
      await pumpApp(
        tester,
        h,
        size: size,
        distribution: _direct,
        updater: updater,
        appVersion: _current,
      );
      expect(updater.fetches, 1);
      expect(_bannerText(tester), 'Version 0.0.9 is available.');
      expect(_key('update-now'), findsOneWidget);
      // Above the screens, not over them.
      expect(tester.getRect(_key('update-banner')).top, 0);
      expect(
        tester.getRect(_key('update-banner')).bottom,
        lessThanOrEqualTo(tester.getRect(_key('open-settings')).top),
      );
      await tap(tester, _key('update-skip'));
      expect(_key('update-banner'), findsNothing);
      expect(tester.takeException(), isNull);
    });

    testWidgets('$width: Settings: the switch, the check by hand and what it says', (tester) async {
      final h = await harness(tester);
      final updater = FakeUpdater(latest: '0.0.3');
      await pumpApp(
        tester,
        h,
        size: size,
        distribution: _direct,
        updater: updater,
        appVersion: _current,
      );
      expect(_key('update-banner'), findsNothing);
      await openSettings(tester, 'app');
      expect(_key('update-auto'), findsOneWidget);
      expect(find.textContaining('agent.dudko.dev'), findsWidgets);
      await tap(tester, _key('update-check'));
      expect(find.text('You have the latest version.'), findsOneWidget);
      updater.fetchError = const UpdateError(UpdateProblem.network);
      await tap(tester, _key('update-check'));
      expect(
        find.descendant(of: _key('update-error'), matching: find.textContaining('agent.dudko.dev')),
        findsOneWidget,
      );
      // A check's failure is said here, not in the band.
      expect(_key('update-banner'), findsNothing);
      updater
        ..fetchError = null
        ..latest = '0.0.9';
      await tap(tester, _key('update-check'));
      expect(_key('update-error'), findsNothing);
      expect(_bannerText(tester), 'Version 0.0.9 is available.');
      await tap(tester, _key('update-auto'));
      expect(_key('update-banner'), findsNothing);
      expect(await tester.runAsync(h.dump), contains('checks: false'));
      expect(tester.takeException(), isNull);
    });

    testWidgets('$width: progress, a failure with its reason, and another try', (tester) async {
      final h = await harness(tester);
      final updater = FakeUpdater()..hold = Completer<void>();
      await pumpApp(
        tester,
        h,
        size: size,
        distribution: _direct,
        updater: updater,
        appVersion: _current,
      );
      updater.downloadError = const UpdateError(UpdateProblem.digest);
      await tap(tester, _key('update-now'));
      expect(_bannerText(tester), 'Downloading version 0.0.9: 50%');
      expect(
        tester.widget<LinearProgressIndicator>(find.byType(LinearProgressIndicator)).value,
        0.5,
      );
      updater.hold!.complete();
      await settle(tester);
      expect(_bannerText(tester), contains('damaged'));
      expect(find.textContaining('anyway'), findsNothing);
      updater
        ..downloadError = null
        ..hold = null;
      await tap(tester, _key('update-retry'));
      expect(updater.done.last, 'quit');
      expect(_bannerText(tester), 'Restarting…');
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('a message typed and not sent: the restart waits for the person', (tester) async {
    final h = await harness(tester);
    final updater = FakeUpdater();
    await pumpApp(tester, h, distribution: _direct, updater: updater, appVersion: _current);
    await _write(tester, 'half a question');
    await tap(tester, _key('update-now'));
    expect(updater.done, ['download ai-agent-0.0.9-linux.tar.gz', 'stage 0.0.9 over 0.0.3']);
    expect(_bannerText(tester), contains('0.0.9'));
    expect(_key('update-restart'), findsOneWidget);
    // Seen from another screen too: the chat keeps what was typed.
    await openSettings(tester, 'app');
    await tap(tester, _key('update-restart'));
    expect(updater.done, isNot(contains('launch')));
    await tap(tester, _key('screen-back'));
    await _write(tester, '');
    expect(updater.done, isNot(contains('launch')), reason: 'nothing restarts by itself');
    await tap(tester, _key('update-restart'));
    expect(updater.done.sublist(2), ['launch', 'commit', 'quit']);
  });

  testWidgets('a run in progress is said, and finishes before anything restarts', (tester) async {
    final h = await harness(tester);
    final updater = FakeUpdater();
    final gate = Completer<void>();
    final gemini = ScriptedGemini();
    final client = MockClient((r) async {
      await gate.future;
      final copy = http.Request(r.method, r.url)
        ..headers.addAll(r.headers)
        ..bodyBytes = r.bodyBytes;
      return http.Response.fromStream(await gemini.client.send(copy));
    });
    await pumpApp(
      tester,
      h,
      distribution: _direct,
      updater: updater,
      appVersion: _current,
      modelClient: client,
    );
    final c = chatOf(tester).controller;
    unawaited(c.run('What is the capital of France?'));
    await settle(tester);
    if (_key('consent-continue').evaluate().isNotEmpty) {
      await tap(tester, _key('consent-continue'));
    }
    expect(c.value.isRunning, isTrue);
    await tap(tester, _key('update-now'));
    expect(_key('update-restart'), findsOneWidget);
    expect(updater.done, isNot(contains('launch')));
    await tap(tester, _key('update-restart'));
    expect(updater.done, isNot(contains('launch')));
    expect(c.value.isRunning, isTrue, reason: 'the run is not stopped for an update');
    gate.complete();
    for (var i = 0; i < 100 && c.value.isRunning; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 5)));
      await tester.pump(const Duration(milliseconds: 100));
    }
    expect(c.value.isRunning, isFalse);
    await settle(tester);
    await tap(tester, _key('update-restart'));
    expect(updater.done.sublist(2), ['launch', 'commit', 'quit']);
  });

  testWidgets('cancel puts the offer back', (tester) async {
    final h = await harness(tester);
    final updater = FakeUpdater();
    await pumpApp(tester, h, distribution: _direct, updater: updater, appVersion: _current);
    await _write(tester, 'draft');
    await tap(tester, _key('update-now'));
    await tap(tester, _key('update-cancel'));
    expect(updater.done.last, 'discard');
    expect(_bannerText(tester), 'Version 0.0.9 is available.');
  });

  testWidgets('a store build and the web offer nothing and ask nothing', (tester) async {
    for (final distribution in const [
      Distribution(store: true, platform: TargetPlatform.macOS),
      Distribution(store: true, platform: TargetPlatform.windows),
      Distribution(store: false, platform: TargetPlatform.android),
      Distribution(store: false, platform: TargetPlatform.iOS),
      Distribution(store: false, platform: null),
    ]) {
      final h = await harness(tester);
      final updater = FakeUpdater();
      await pumpApp(tester, h, distribution: distribution, updater: updater, appVersion: _current);
      expect(_key('update-banner'), findsNothing);
      await openSettings(tester, 'app');
      expect(_key('update-check'), findsNothing);
      expect(_key('update-auto'), findsNothing);
      expect(updater.fetches, 0, reason: '${distribution.platform} ${distribution.store}');
      expect(updater.done, isEmpty);
    }
  });
}
