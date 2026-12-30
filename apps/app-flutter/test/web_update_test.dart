// The web build's look for a newer deployment: when it asks the server, when it loads the page
// again by itself and when it offers, what counts as something to lose - in the app itself - and
// what the person sees. The browser's half is `update/web_build_web.dart`.

import 'dart:async';

import 'package:dudko_agent_app/update/web_update.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';

import 'demo_app_test.dart';
import 'helpers/scripted_gemini.dart';

/// A page of build `a1`, over a server that answers with [server].
class _Page implements WebBuild {
  @override
  String? running = 'a1';
  String? server = 'a1';
  bool turn = true;
  int asked = 0;
  int reloads = 0;

  @override
  Future<String?> latest() async {
    asked++;
    return server;
  }

  @override
  void reload() => reloads++;

  @override
  bool takeTurn(String build) => turn;
}

Finder _key(String key) => find.byKey(ValueKey(key));

const _hour = Duration(hours: 1);
const _halfAnHour = Duration(minutes: 31);

/// The page shown or hidden, through `inactive` as the framework has it from a real one.
Future<void> _show(WidgetTester tester, {required bool shown}) async {
  tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
  tester.binding.handleAppLifecycleStateChanged(
    shown ? AppLifecycleState.resumed : AppLifecycleState.hidden,
  );
  await tester.pump();
}

/// Runs [body] with a started [WebUpdate], disposed before the test's look for timers left.
Future<void> _watching(
  WidgetTester tester,
  _Page page,
  Future<void> Function(WebUpdate update) body, {
  bool Function()? busy,
  Future<void> Function()? settle,
}) async {
  final update = WebUpdate(
    build: page,
    busy: busy ?? () => false,
    settle: settle,
    now: () => tester.binding.clock.now(),
  )..start();
  try {
    await body(update);
  } finally {
    update.dispose();
  }
}

void main() {
  test('the build a page names', () {
    expect(buildOf('<head>\n  <meta name="app-build" content="0f9a">\n</head>'), '0f9a');
    expect(buildOf('<head></head>'), isNull);
  });

  testWidgets('it asks every half hour while shown, never while hidden', (tester) async {
    final page = _Page();
    await _watching(tester, page, (_) async {
      await tester.pump(_halfAnHour);
      expect(page.asked, 1);
      await _show(tester, shown: false);
      await tester.pump(_hour);
      expect(page.asked, 1);
      await _show(tester, shown: true);
      expect(page.asked, 2);
    });
  });

  testWidgets('coming back asks, not more than once a minute', (tester) async {
    final page = _Page();
    await _watching(tester, page, (_) async {
      for (var i = 0; i < 3; i++) {
        await _show(tester, shown: false);
        await _show(tester, shown: true);
      }
      expect(page.asked, 1);
      await tester.pump(const Duration(minutes: 1));
      await _show(tester, shown: false);
      await _show(tester, shown: true);
      expect(page.asked, 2);
    });
  });

  testWidgets('no answer does not count: the next look asks again', (tester) async {
    final page = _Page()..server = null;
    await _watching(tester, page, (_) async {
      await _show(tester, shown: false);
      await _show(tester, shown: true);
      await _show(tester, shown: false);
      await _show(tester, shown: true);
      expect(page.asked, 2);
    });
  });

  testWidgets('a page that names no build asks nothing', (tester) async {
    final page = _Page()..running = null;
    await _watching(tester, page, (_) async {
      await tester.pump(_hour);
      await _show(tester, shown: false);
      await _show(tester, shown: true);
      expect(page.asked, 0);
    });
  });

  testWidgets('idle: loaded again at once, and no line', (tester) async {
    final page = _Page()..server = 'b2';
    await _watching(tester, page, (update) async {
      await tester.pump(_halfAnHour);
      expect(page.reloads, 1);
      expect(update.offered, isFalse);
    });
  });

  testWidgets('busy: offered, and taken as soon as that is over', (tester) async {
    final page = _Page()..server = 'b2';
    var busy = true;
    await _watching(tester, page, busy: () => busy, (update) async {
      await tester.pump(_halfAnHour);
      expect((update.offered, page.reloads), (true, 0));
      await tester.pump(const Duration(seconds: 2));
      expect(page.reloads, 0);
      busy = false;
      await tester.pump(const Duration(seconds: 2));
      expect(page.reloads, 1);
    });
  });

  testWidgets('what is finished first, and asked again after it', (tester) async {
    final page = _Page()..server = 'b2';
    var busy = false;
    final saved = Completer<void>();
    await _watching(tester, page, busy: () => busy, settle: () => saved.future, (update) async {
      await tester.pump(_halfAnHour);
      expect(page.reloads, 0);
      busy = true;
      saved.complete();
      await tester.pump();
      expect((update.offered, page.reloads), (true, 0));
      unawaited(update.reload());
      await tester.pump();
      expect(page.reloads, 1, reason: 'the press');
    });
  });

  testWidgets('the same build asked for again soon: offered, not round and round', (tester) async {
    final page = _Page()
      ..server = 'b2'
      ..turn = false;
    await _watching(tester, page, (update) async {
      await tester.pump(_halfAnHour);
      expect((update.offered, page.reloads), (true, 0));
    });
  });

  testWidgets('a deployment taken back: the line goes', (tester) async {
    final page = _Page()..server = 'b2';
    await _watching(tester, page, busy: () => true, (update) async {
      await tester.pump(_halfAnHour);
      expect(update.offered, isTrue);
      page.server = 'a1';
      await tester.pump(_halfAnHour);
      expect(update.offered, isFalse);
    });
  });

  group('in the app', () {
    Future<void> deploy(WidgetTester tester, _Page page) async {
      page.server = 'b2';
      await _show(tester, shown: false);
      await _show(tester, shown: true);
      await settle(tester);
    }

    Future<void> quiet(WidgetTester tester) async {
      await tester.pump(const Duration(seconds: 2));
      await settle(tester);
    }

    testWidgets('nothing going on: a newer build is taken at once', (tester) async {
      final h = await harness(tester);
      final page = _Page();
      await pumpApp(tester, h, webBuild: page);
      await deploy(tester, page);
      expect(page.reloads, 1);
      expect(_key('update-banner'), findsNothing);
    });

    for (final (width, size) in [
      ('phone', const Size(390, 844)),
      ('desktop', const Size(1280, 800)),
    ]) {
      testWidgets('$width: a message being written: offered, the box stays put, Reload takes it', (
        tester,
      ) async {
        final h = await harness(tester);
        final page = _Page();
        await pumpApp(tester, h, size: size, webBuild: page);
        await tester.enterText(_key('composer-input'), 'half a thought');
        await settle(tester);
        final box = tester.getRect(_key('composer-input'));
        await deploy(tester, page);
        expect(page.reloads, 0);
        expect(tester.widget<Text>(_key('update-text')).data, 'A new version of the app is ready.');
        expect(tester.getRect(_key('composer-input')), box);
        expect(find.text('half a thought'), findsOneWidget);
        await tap(tester, _key('web-update-reload'));
        expect(page.reloads, 1);
        expect(tester.takeException(), isNull);
      });
    }

    testWidgets('the message cleared: taken without a press', (tester) async {
      final h = await harness(tester);
      final page = _Page();
      await pumpApp(tester, h, webBuild: page);
      await tester.enterText(_key('composer-input'), 'half a thought');
      await settle(tester);
      await deploy(tester, page);
      expect(page.reloads, 0);
      await tester.enterText(_key('composer-input'), '');
      await quiet(tester);
      expect(page.reloads, 1);
    });

    testWidgets("typed into a field no form tells of (the chats' search): offered until cleared", (
      tester,
    ) async {
      final h = await harness(tester);
      final page = _Page();
      await pumpApp(tester, h, size: const Size(1280, 800), webBuild: page);
      await tester.enterText(_key('chat-search'), 'paris');
      FocusManager.instance.primaryFocus?.unfocus();
      await settle(tester);
      await deploy(tester, page);
      expect(page.reloads, 0);
      expect(_key('update-banner'), findsOneWidget);
      await tester.enterText(_key('chat-search'), '');
      await quiet(tester);
      expect(page.reloads, 1);
    });

    testWidgets("a form in Settings (an MCP server's): offered, taken back on the chat", (
      tester,
    ) async {
      final h = await harness(tester);
      final page = _Page();
      await pumpApp(tester, h, webBuild: page);
      await openSettings(tester, 'mcp');
      await tap(tester, _key('mcp-add-open'));
      await tester.enterText(
        find.descendant(of: _key('mcp-url'), matching: find.byType(EditableText)),
        'https://mcp.example.com/mcp',
      );
      await settle(tester);
      await deploy(tester, page);
      expect(page.reloads, 0);
      expect(_key('update-banner'), findsOneWidget);
      await tap(tester, _key('screen-back'));
      await quiet(tester);
      expect(page.reloads, 1);
    });

    testWidgets('a dialog open: offered until it is closed', (tester) async {
      final h = await harness(tester);
      final page = _Page();
      await pumpApp(tester, h, webBuild: page);
      unawaited(
        showDialog<void>(
          context: tester.element(_key('composer-input')),
          builder: (_) => const AlertDialog(content: Text('a question')),
        ),
      );
      await settle(tester);
      await deploy(tester, page);
      expect(page.reloads, 0);
      Navigator.of(tester.element(find.text('a question'))).pop();
      await quiet(tester);
      expect(page.reloads, 1);
    });

    testWidgets('a run in progress: offered, and taken once it has finished', (tester) async {
      final h = await harness(tester);
      final page = _Page();
      final gate = Completer<void>();
      final gemini = ScriptedGemini();
      final client = MockClient((r) async {
        await gate.future;
        final copy = http.Request(r.method, r.url)
          ..headers.addAll(r.headers)
          ..bodyBytes = r.bodyBytes;
        return http.Response.fromStream(await gemini.client.send(copy));
      });
      await pumpApp(tester, h, webBuild: page, modelClient: client);
      final c = chatOf(tester).controller;
      unawaited(c.run('What is the capital of France?'));
      await settle(tester);
      if (_key('consent-continue').evaluate().isNotEmpty) {
        await tap(tester, _key('consent-continue'));
      }
      expect(c.value.isRunning, isTrue);
      await deploy(tester, page);
      expect(page.reloads, 0);
      gate.complete();
      for (var i = 0; i < 100 && c.value.isRunning; i++) {
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 5)));
        await tester.pump(const Duration(milliseconds: 100));
      }
      expect(c.value.isRunning, isFalse);
      await quiet(tester);
      expect(page.reloads, 1);
    });
  });
}
