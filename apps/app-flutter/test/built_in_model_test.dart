// The browser's built-in model on "Chat on this device" (the web build): which model it is, named
// per browser (Chrome: Gemini Nano, Edge: Phi-4-mini), that the browser downloads and keeps it and
// nothing is sent, whether it is here (the Prompt API's `availability()`), and in plain words what
// is needed where it is not - with Start only where it can run.

import 'package:dudko_agent_app/device_chat/built_in.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

import 'demo_app_test.dart' show harness, pumpApp, openConnect, tap, settle;
import 'helpers/fake_device.dart';

class _Probe implements BuiltInProbe {
  _Probe(this.state, [this.browserModel]);
  BuiltInAvailability state;
  @override
  final BrowserModel? browserModel;
  var asked = 0;
  @override
  Future<BuiltInAvailability> availability() async {
    asked++;
    return state;
  }
}

const _chromeUa =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) '
    'Chrome/148.0.0.0 Safari/537.36';

void main() {
  group('the API’s answer', () {
    test('today’s words and the first versions’ words', () {
      expect(builtInAvailabilityOf('available'), BuiltInAvailability.available);
      expect(builtInAvailabilityOf('readily'), BuiltInAvailability.available);
      expect(builtInAvailabilityOf('downloadable'), BuiltInAvailability.downloadable);
      expect(builtInAvailabilityOf('after-download'), BuiltInAvailability.downloadable);
      expect(builtInAvailabilityOf('downloading'), BuiltInAvailability.downloading);
      expect(builtInAvailabilityOf('unavailable'), BuiltInAvailability.unavailable);
      expect(builtInAvailabilityOf('no'), BuiltInAvailability.unavailable);
    });

    test('guard: an answer it does not know is never read as one that runs', () {
      for (final odd in [null, '', 'maybe', 'Available']) {
        expect(builtInAvailabilityOf(odd), BuiltInAvailability.unavailable, reason: '$odd');
      }
    });
  });

  group('which model: named per browser', () {
    test('by the browser’s brands', () {
      expect(browserModelOf(brands: ['Chromium', 'Google Chrome', 'Not.A/Brand']), chromeModel);
      expect(browserModelOf(brands: ['Chromium', 'Microsoft Edge']), edgeModel);
      expect(chromeModel.model, 'Gemini Nano');
      expect(edgeModel.model, 'Phi-4-mini');
    });

    test('another browser on Chromium carries neither model: not named', () {
      expect(browserModelOf(brands: ['Chromium', 'Brave']), isNull);
      expect(browserModelOf(brands: ['Chromium', 'Opera']), isNull);
    });

    test('by the user agent where the brands are not given', () {
      expect(browserModelOf(userAgent: _chromeUa), chromeModel);
      expect(browserModelOf(userAgent: '$_chromeUa Edg/148.0.0.0'), edgeModel);
      expect(browserModelOf(userAgent: '$_chromeUa OPR/120.0.0.0'), isNull);
      expect(
        browserModelOf(
          userAgent:
              'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 '
              '(KHTML, like Gecko) Version/26.0 Safari/605.1.15',
        ),
        isNull,
      );
      expect(browserModelOf(userAgent: 'Mozilla/5.0 (X11; Linux) Gecko Firefox/140.0'), isNull);
    });
  });

  group('the connect screen', () {
    Future<void> open(WidgetTester tester, _Probe probe) async {
      final h = await harness(tester);
      final device = LocalModelController('browser-built-in', createOnDeviceEngine(FakeHost()));
      addTearDown(device.dispose);
      await pumpApp(tester, h, device: device, builtIn: probe, size: const Size(1280, 900));
      await openConnect(tester, 'device');
    }

    testWidgets('Chrome with the model here: named, what it is, ready, Start', (tester) async {
      final probe = _Probe(BuiltInAvailability.available, chromeModel);
      await open(tester, probe);
      expect(find.text('The browser’s own model'), findsOneWidget);
      expect(
        find.text(
          'Chrome has a model of its own: Gemini Nano. The browser downloads it once, keeps it '
          'and updates it itself — this app downloads nothing for it, and what you write to it '
          'is sent nowhere.',
        ),
        findsOneWidget,
      );
      expect(find.text('It is on this device: ready to start.'), findsOneWidget);
      expect(find.text('Start the built-in model'), findsOneWidget);
      expect(probe.asked, greaterThan(0));
    });

    testWidgets('Edge, not downloaded yet: named, the browser downloads it on Start', (
      tester,
    ) async {
      await open(tester, _Probe(BuiltInAvailability.downloadable, edgeModel));
      expect(find.textContaining('Edge has a model of its own: Phi-4-mini.'), findsOneWidget);
      expect(find.textContaining('the browser downloads it when you start it'), findsOneWidget);
      expect(find.text('Start the built-in model'), findsOneWidget);
    });

    testWidgets('the browser is downloading it: said, Start still there', (tester) async {
      await open(tester, _Probe(BuiltInAvailability.downloading, chromeModel));
      expect(find.text('The browser is downloading it now.'), findsOneWidget);
      expect(find.text('Start the built-in model'), findsOneWidget);
    });

    testWidgets('no Prompt API: both models named, what is needed, no Start', (tester) async {
      await open(tester, _Probe(BuiltInAvailability.none));
      expect(find.textContaining('Chrome has Gemini Nano, Edge has Phi-4-mini'), findsOneWidget);
      expect(find.textContaining('Chrome 148 or later on a computer'), findsOneWidget);
      expect(find.textContaining('chrome://flags/#prompt-api-for-gemini-nano'), findsOneWidget);
      expect(find.textContaining('edge://flags/#edge-llm-prompt-api-for-phi-mini'), findsOneWidget);
      expect(find.text('Start the built-in model'), findsNothing);
    });

    testWidgets('the browser says it cannot run here: said why, no Start', (tester) async {
      await open(tester, _Probe(BuiltInAvailability.unavailable, chromeModel));
      expect(find.textContaining('cannot run on this device'), findsOneWidget);
      expect(find.text('Start the built-in model'), findsNothing);
    });

    testWidgets('Start loads it and hands it to the chat', (tester) async {
      await open(tester, _Probe(BuiltInAvailability.available, chromeModel));
      await tap(tester, find.byKey(const ValueKey('built-in-start')));
      await settle(tester);
      expect(find.text('Start the built-in model'), findsNothing);
    });
  });
}
