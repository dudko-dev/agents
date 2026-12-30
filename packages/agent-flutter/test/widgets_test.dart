// The chat's widgets: what a person sees and does - the transcript with its activity, the consent
// card's buttons, the question's options, the composer (send, steer, stop), the labels in another
// language, every part hideable and replaceable - at a phone's 320 px without an overflow, in
// every preset, light and dark, with the web's targets, labelled buttons and readable contrast.

import 'dart:convert';

import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/src/widgets/parts.dart' show UsagePart;
import 'package:sembast/sembast_memory.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/web_targets.dart';

import 'helpers/fake_controller.dart';

Future<void> pumpChat(
  WidgetTester tester,
  Widget chat, {
  Size size = const Size(390, 844),
  Brightness brightness = Brightness.light,
}) async {
  tester.view.physicalSize = size * 2;
  tester.view.devicePixelRatio = 2;
  tester.platformDispatcher.platformBrightnessTestValue = brightness;
  addTearDown(tester.view.reset);
  addTearDown(tester.platformDispatcher.clearPlatformBrightnessTestValue);
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(body: SafeArea(child: chat)),
    ),
  );
  await tester.pump();
}

/// A recognizer that hears nothing (the matrix below only draws its button).
class _SilentRecognizer extends SpeechRecognizerLike {
  @override
  void start() {}
  @override
  void stop() => onend?.call();
}

/// Counts how often it is written out (`jsonEncode` asks for `toJson`).
class _Encoded {
  static int times = 0;
  Map<String, Object?> toJson() {
    times++;
    return {'mark': 1};
  }
}

void main() {
  test('a preview of a call reads no further than it shows, and says what it did', () {
    // The whole value written out, then cut: what a preview says.
    String whole(Object? v, int max) {
      String text;
      try {
        text = v is String ? v : jsonEncode(v);
      } catch (_) {
        text = '$v';
      }
      text = text.replaceAll(RegExp(r'\s+'), ' ').trim();
      return text.length > max ? '${text.substring(0, max - 1)}…' : text;
    }

    final values = <Object?>[
      'plain',
      '  spread \n\t over \u00a0\u3000 lines  ',
      'a' * 500,
      '',
      {
        'q': 'x  y ',
        'n': 1,
        'f': 1.5,
        't': true,
        'no': null,
        'list': [1, 'two', <int>[]],
      },
      {'quote': '"\\\u0001\n', 'emoji': '🙂' * 100, 'lone': '\ud800x'},
      '${'a' * 63}🙂${'b' * 100}',
      {'t': '${'a' * 63}🙂${'b' * 100}'},
      [
        for (var i = 0; i < 100; i++) {'i': i},
      ],
      {'k' * 200: 1},
      {'n': double.nan},
      42,
      true,
    ];
    for (final v in values) {
      for (final max in [2, 48, 140, 300]) {
        expect(previewValue(v, max), whole(v, max), reason: '$max of ${whole(v, 80)}');
      }
    }
    _Encoded.times = 0;
    previewValue([for (var i = 0; i < 10000; i++) _Encoded()]);
    expect(_Encoded.times, lessThan(40));
  });

  testWidgets('an open call writes its details once, not on every rebuild', (tester) async {
    // Past what the row's preview reads: only the details reach the mark.
    final input = {'text': 'x' * 400, 'more': _Encoded()};
    Future<void> show(Object? value) => tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ToolCallRow(
            call: ToolCallView({'name': 'save', 'input': value, 'ok': true, 'status': 'done'}),
          ),
        ),
      ),
    );
    _Encoded.times = 0;
    await show(input);
    await tester.tap(find.byType(ToolCallRow));
    await tester.pump();
    expect(_Encoded.times, 1);
    for (var i = 0; i < 3; i++) {
      await show(input);
    }
    expect(_Encoded.times, 1);
    await show({...input});
    expect(_Encoded.times, 2, reason: 'another value is written anew');
    expect(find.textContaining('"mark": 1'), findsOneWidget);
  });

  testWidgets('the transcript: the question, the answer as Markdown, its activity and usage', (
    tester,
  ) async {
    final c = FakeController()..events(conversation());
    final links = <String>[];
    await pumpChat(tester, AgentChat(controller: c, title: 'Assistant', onOpenLink: links.add));
    expect(find.text('Where is my order 42? Please check the warehouse too.'), findsOneWidget);
    expect(find.text('Order 42'), findsOneWidget);
    expect(find.textContaining('2 steps'), findsOneWidget);
    expect(find.textContaining('1 tool call'), findsOneWidget);
    // The activity opens: the plan, the steps, the call.
    await tester.tap(find.textContaining('2 steps'));
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('Look up the order'), findsWidgets);
    expect(find.textContaining('lookup_order'), findsOneWidget);
    expect(find.text('1/2'), findsOneWidget);
    // The usage line.
    expect(find.textContaining('12k↑'), findsWidgets);
    c.dispose();
  });

  testWidgets('a link of the answer goes to the host; only http(s)', (tester) async {
    final c = FakeController()..events(conversation());
    final links = <String>[];
    await pumpChat(tester, AgentChat(controller: c, onOpenLink: links.add));
    final words = find.textContaining('the carrier', findRichText: true);
    await tester.ensureVisible(words.first);
    await tester.pump();
    await tester.tapOnText(find.textRange.ofSubstring('the carrier').first);
    expect(links, ['https://carrier.example/track/42']);
    // A workspace file without a handler is its words, never opened.
    await tester.tapOnText(find.textRange.ofSubstring('the note').first);
    expect(links, ['https://carrier.example/track/42']);
    c.dispose();
  });

  testWidgets('the consent card: allow once, always allow, deny', (tester) async {
    final c = FakeController(status: 'running')..events(waitingForApproval());
    await pumpChat(tester, AgentChat(controller: c));
    expect(find.textContaining('The assistant wants to run', findRichText: true), findsWidgets);
    expect(find.text('write_note'), findsWidgets);
    await tester.tap(find.text('Allow once'));
    expect(c.calls, contains('approve:p1:false'));
    await tester.tap(find.text('Always allow'));
    expect(c.calls, contains('approve:p1:true'));
    await tester.tap(find.text('Deny'));
    expect(c.calls, contains('deny:p1'));
    c.dispose();
  });

  testWidgets('no "Always allow" for a rule, or when the host says so', (tester) async {
    final c = FakeController(status: 'running')
      ..events([
        ...waitingForApproval().take(3),
        {...waitingForApproval().last, 'rule': 'write_*'},
      ]);
    await pumpChat(tester, AgentChat(controller: c));
    expect(find.text('Always allow'), findsNothing);
    expect(find.text('Allow once'), findsOneWidget);
    c.dispose();
  });

  testWidgets('a question: one option answers; Other takes words; Skip declines', (tester) async {
    final c = FakeController(status: 'running')..ask([question()]);
    await pumpChat(tester, AgentChat(controller: c));
    expect(find.text('Which colour should the note be?'), findsOneWidget);
    expect(find.textContaining('If you do not answer'), findsOneWidget);
    await tester.tap(find.text('Red'));
    expect(c.calls.last, 'answer:q1:{choice: [Red]}');
    await tester.tap(find.text('Other…'));
    await tester.pump();
    await tester.enterText(find.byKey(const ValueKey('question-other')), 'Purple');
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('question-other-send')));
    expect(c.calls.last, 'answer:q1:{other: Purple}');
    await tester.tap(find.text('Skip'));
    expect(c.calls.last, 'answer:q1:{declined: true}');
    c.dispose();
  });

  testWidgets('several picks: toggles, then Send, in the order offered', (tester) async {
    final c = FakeController(status: 'running')..ask([question(multiple: true)]);
    await pumpChat(tester, AgentChat(controller: c));
    await tester.tap(find.text('Green'));
    await tester.pump();
    await tester.tap(find.textContaining('Blue'));
    await tester.pump();
    await tester.tap(find.text('Send'));
    expect(c.calls.last, 'answer:q1:{choice: [Blue, Green]}');
    c.dispose();
  });

  testWidgets('the composer: send when ready; steer and stop while it works', (tester) async {
    final c = FakeController();
    await pumpChat(tester, AgentChat(controller: c));
    await tester.enterText(find.byType(TextField), 'Hello');
    await tester.pump();
    await tester.tap(find.byTooltip('Send'));
    expect(c.calls, ['run:Hello']);
    c.status('running');
    await tester.pump();
    await tester.enterText(find.byType(TextField), 'also this');
    await tester.pump();
    await tester.tap(find.byTooltip('Send to the assistant'));
    expect(c.calls.last, 'send:also this');
    await tester.tap(find.byTooltip('Stop'));
    expect(c.calls.last, 'stop');
    c.dispose();
  });

  testWidgets('GUARD: beforeSend refused keeps the message in the box; allowed sends and clears', (
    tester,
  ) async {
    final c = FakeController();
    final asked = <String>[];
    var allow = false;
    await pumpChat(
      tester,
      AgentChat(
        controller: c,
        beforeSend: (text) async {
          asked.add(text);
          return allow;
        },
      ),
    );
    String box() => tester.widget<TextField>(find.byType(TextField)).controller!.text;
    await tester.enterText(find.byType(TextField), 'Hello');
    await tester.pump();
    await tester.tap(find.byTooltip('Send'));
    await tester.pumpAndSettle();
    expect(asked, ['Hello']);
    expect(c.calls.where((x) => x.startsWith('run:')), isEmpty, reason: 'nothing sent');
    expect(box(), 'Hello', reason: 'the words stay in the box');

    allow = true;
    await tester.tap(find.byTooltip('Send'));
    await tester.pumpAndSettle();
    expect(c.calls, contains('run:Hello'));
    expect(box(), isEmpty);
    c.dispose();
  });

  testWidgets('the consent mode switches', (tester) async {
    final c = FakeController();
    await pumpChat(tester, AgentChat(controller: c));
    await tester.tap(find.byKey(const ValueKey('mode-chip')));
    await tester.pumpAndSettle();
    // The menu is 280 px at most and scrolls, as on the web.
    await tester.ensureVisible(find.byKey(const ValueKey('mode-read-only')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('mode-read-only')));
    await tester.pumpAndSettle();
    expect(c.calls.last, 'mode:read-only');
    c.dispose();
  });

  testWidgets('another language: Russian labels and plural forms', (tester) async {
    final c = FakeController()..events(conversation());
    await pumpChat(tester, AgentChat(controller: c, locale: 'ru'));
    expect(find.textContaining('2 шага'), findsOneWidget);
    expect(find.byTooltip('Отправить'), findsOneWidget);
    c.dispose();
  });

  testWidgets('every part can be hidden or replaced', (tester) async {
    final c = FakeController(status: 'running')..events(waitingForApproval());
    await pumpChat(
      tester,
      AgentChat(
        controller: c,
        title: 'T',
        showHeader: false,
        approvalBuilder: (context, approvals, fallback) => Text('mine: ${approvals.length}'),
        composerBuilder: (context, s, fallback) => const Text('my composer'),
        messageBuilder: (context, m, fallback) => m.isUser ? Text('U: ${m.content}') : fallback,
      ),
    );
    expect(find.text('T'), findsNothing);
    expect(find.text('mine: 1'), findsOneWidget);
    expect(find.text('my composer'), findsOneWidget);
    expect(find.text('U: Note: buy milk.'), findsOneWidget);
    c.dispose();
  });

  testWidgets('the header\'s slots and a host\'s box for it (the web\'s headerStart / headerEnd)', (
    tester,
  ) async {
    final c = FakeController();
    await pumpChat(
      tester,
      AgentChat(
        controller: c,
        title: 'T',
        headerStart: const Text('brand', key: ValueKey('start')),
        headerEnd: const Text('gear', key: ValueKey('end')),
        headerStyle: const ChatHeaderStyle(
          height: 62,
          margin: EdgeInsets.all(12),
          decoration: BoxDecoration(color: Color(0xff123456)),
        ),
      ),
    );
    final start = tester.getTopLeft(find.byKey(const ValueKey('start')));
    final title = tester.getTopLeft(find.text('T'));
    final end = tester.getTopLeft(find.byKey(const ValueKey('end')));
    // In the web's order: the start slot before the title, the end slot after everything.
    expect(start.dx, lessThan(title.dx));
    expect(end.dx, greaterThan(title.dx));
    final box = find.byKey(const ValueKey('chat-header'));
    final header = tester.widget<Container>(box);
    expect(header.decoration, const BoxDecoration(color: Color(0xff123456)));
    expect(header.margin, const EdgeInsets.all(12));
    expect(tester.getSize(box).height, 62 + 24, reason: 'its height and its margin');
    c.dispose();
  });

  testWidgets('a host\'s pill gives the header\'s own buttons its round corner', (tester) async {
    for (final (radius, expected) in [(999.0, 999.0), (null, null)]) {
      final c = FakeController();
      await pumpChat(
        tester,
        AgentChat(
          controller: c,
          files: VirtualFileSystem(),
          headerStyle: ChatHeaderStyle(buttonRadius: radius),
        ),
      );
      final button = find.byKey(const ValueKey('files-open'));
      final box = tester.widget<Container>(
        find.descendant(of: button, matching: find.byType(Container)).first,
      );
      final corner = expected ?? AgentChatTheme.of(tester.element(button)).radiusControl;
      expect((box.decoration! as BoxDecoration).borderRadius, BorderRadius.circular(corner));
      await tester.pumpWidget(const SizedBox());
      c.dispose();
    }
  });

  // The longest header a host draws (the demo's: saved chats, its brand, every part on, an answer's
  // total, the files, its gear, its pill) at a phone's width: lower-priority parts give way, as on
  // the web (`.awr-chat__header .awr-chat__title` shrinks, the app drops the total under 360 px).
  for (final width in const [320.0, 390.0]) {
    for (final coarse in [false, true]) {
      testWidgets('the fullest header at ${width.round()} px (${coarse ? 'touch' : 'mouse'}): '
          'no overflow', (tester) async {
        final db = await tester.runAsync(() => databaseFactoryMemory.openDatabase(newChatId()));
        final c = FakeController()..events(conversation());
        final problems = <String>[];
        final report = FlutterError.onError;
        FlutterError.onError = (details) => problems.add('$details');
        addTearDown(() => FlutterError.onError = report);
        await pumpChat(
          tester,
          AgentChat(
            controller: c,
            title: 'Qwen2.5 3B Instruct (Q4_K_M) on this device',
            coarsePointer: coarse,
            history: ChatStore(db!),
            files: VirtualFileSystem(),
            showTotalUsage: true,
            showContext: 32768,
            showThinking: true,
            headerStart: const _Brand(),
            headerEnd: SizedBox(
              key: const ValueKey('gear'),
              width: 44,
              height: 44,
              child: Tooltip(message: 'Settings', child: const Icon(Icons.settings)),
            ),
            headerStyle: const ChatHeaderStyle(
              margin: EdgeInsets.fromLTRB(12, 12, 12, 0),
              padding: EdgeInsetsDirectional.only(start: 4, end: 8),
              height: 62,
            ),
          ),
          size: Size(width, 700),
        );
        FlutterError.onError = report;
        expect(problems, isEmpty);
        final header = tester.getRect(find.byKey(const ValueKey('chat-header')));
        // Everything that stays is inside the pill: the brand, the toggles, the gear.
        for (final key in ['history-toggle', 'files-open', 'gear']) {
          final r = tester.getRect(find.byKey(ValueKey(key)));
          expect(r.left, greaterThanOrEqualTo(header.left - 0.5), reason: key);
          expect(r.right, lessThanOrEqualTo(header.right + 0.5), reason: key);
        }
        expect(find.byKey(const ValueKey('brand')), findsOneWidget);
        c.dispose();
        await tester.runAsync(db.close);
      });
    }
  }

  testWidgets('a wide header keeps every part at its own width', (tester) async {
    final c = FakeController()..events(conversation());
    await pumpChat(
      tester,
      AgentChat(
        controller: c,
        title: 'Assistant',
        showTotalUsage: true,
        files: VirtualFileSystem(),
        headerStart: const _Brand(),
      ),
      size: const Size(1280, 800),
    );
    expect(find.textContaining('12k↑'), findsWidgets);
    final title = tester.getRect(find.text('Assistant'));
    final usage = tester.getRect(find.byType(UsageBadge));
    final files = tester.getRect(find.byKey(const ValueKey('files-open')));
    final header = tester.getRect(find.byKey(const ValueKey('chat-header')));
    // The title takes the room left; the parts after it in their order, the last at the end.
    expect(title.left, greaterThan(tester.getRect(find.byKey(const ValueKey('brand'))).right));
    expect(usage.left, greaterThan(title.left));
    expect(files.left, greaterThan(usage.right));
    expect(files.right, closeTo(header.right - 12, 0.5));
    c.dispose();
  });

  // Every kind of usage at once, on phones on their side, tablets and computers, with the panels
  // closed and open: what has no room goes whole, from the end of the line, and the status, the
  // tokens and the buttons stay.
  for (final size in const [
    Size(320, 568),
    Size(390, 844),
    Size(568, 320),
    Size(667, 375),
    Size(844, 390),
    Size(932, 430),
    Size(768, 1024),
    Size(1024, 768),
    Size(1440, 900),
  ]) {
    for (final scale in const [1.0, 2.0]) {
      testWidgets('the header has room for every kind of usage at ${size.width.round()} x '
          '${size.height.round()}, text x$scale', (tester) async {
        tester.platformDispatcher.textScaleFactorTestValue = scale;
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
        final db = await tester.runAsync(() => databaseFactoryMemory.openDatabase(newChatId()));
        final c = FakeController()..events(conversation());
        c.loaded(const LoadAction([], _everyUsage));
        await pumpChat(
          tester,
          AgentChat(
            controller: c,
            title: '',
            history: ChatStore(db!),
            files: VirtualFileSystem(),
            showTotalUsage: true,
            headerStart: const _Brand(),
            headerEnd: const SizedBox(key: ValueKey('gear'), width: 44, height: 44),
          ),
          size: size,
        );
        void check(String when) {
          final header = tester.getRect(find.byKey(const ValueKey('chat-header')));
          final onScreen = <Rect>[
            for (final e in find.byType(StatusDot).hitTestable().evaluate())
              tester.getRect(find.byWidget(e.widget)),
            for (final key in ['history-toggle', 'files-open', 'gear'])
              tester.getRect(find.byKey(ValueKey(key))),
          ];
          for (final r in onScreen) {
            expect(r.left, greaterThanOrEqualTo(header.left - 0.5), reason: when);
            expect(r.right, lessThanOrEqualTo(header.right + 0.5), reason: when);
          }
          // The parts that are drawn, in their order: each at its own width, none over the next.
          final drawn = <Rect>[
            for (final f in [find.byType(UsageBadge), find.byType(UsagePart)])
              for (final e in f.evaluate())
                if ((e.renderObject! as RenderBox).size.width > 0)
                  tester.getRect(find.byWidget(e.widget)),
          ];
          final files = tester.getRect(find.byKey(const ValueKey('files-open')));
          for (var i = 0; i < drawn.length; i++) {
            final next = i + 1 < drawn.length ? drawn[i + 1] : files;
            expect(drawn[i].right, lessThanOrEqualTo(next.left + 0.5), reason: when);
          }
        }

        expect(tester.takeException(), isNull);
        check('as opened');
        // Large text in a low window with a panel open is the composer's matter, not the header's.
        if (size.width >= 760 && (scale == 1 || size.height >= 600)) {
          await tester.tap(find.byKey(const ValueKey('files-open')));
          await tester.pump(const Duration(seconds: 1));
          expect(tester.takeException(), isNull);
          check('the files panel open');
        }
        await tester.pumpWidget(const SizedBox());
        c.dispose();
        await tester.runAsync(db.close);
      });
    }
  }

  testWidgets('the usage line leaves out its last parts first, and says it all in its tooltip', (
    tester,
  ) async {
    final c = FakeController()..events(conversation());
    c.loaded(const LoadAction([], _everyUsage));
    Future<List<String>> partsAt(double width) async {
      await pumpChat(
        tester,
        AgentChat(controller: c, title: '', showTotalUsage: true, files: VirtualFileSystem()),
        size: Size(width, 430),
      );
      return [
        for (final e in find.byType(UsagePart).evaluate())
          if ((e.renderObject! as RenderBox).size.width > 0)
            tester
                .widget<Text>(
                  find.descendant(of: find.byWidget(e.widget), matching: find.byType(Text)),
                )
                .data!,
      ];
    }

    final all = await partsAt(1600);
    expect(all, [' · 8.7k think', ' · 245k cached', ' · Pictures made: 2', ' · Decision calls: 7']);
    final some = await partsAt(800);
    expect(some.length, inInclusiveRange(1, 3));
    expect(some, all.take(some.length));
    final badge = find.byType(UsageBadge);
    final tip = tester.widget<Tooltip>(find.descendant(of: badge, matching: find.byType(Tooltip)));
    expect(tip.message, contains('Decision calls: 7'));
    c.dispose();
  });

  testWidgets('glass: a pill of the host is its own pane, no strip across the width', (
    tester,
  ) async {
    final c = FakeController();
    const pill = BoxDecoration(
      color: Color(0x80123456),
      borderRadius: BorderRadius.all(Radius.circular(999)),
    );
    await pumpChat(
      tester,
      AgentChat(
        controller: c,
        title: 'T',
        skin: 'glass',
        headerStyle: const ChatHeaderStyle(
          height: 62,
          margin: EdgeInsets.fromLTRB(12, 12, 12, 0),
          decoration: pill,
        ),
      ),
    );
    final box = find.byKey(const ValueKey('chat-header'));
    expect(tester.widget<Container>(box).margin, isNull, reason: 'the margin is outside the blur');
    expect(tester.getSize(box), const Size(390 - 24, 62), reason: 'the pill alone');
    // Blurred inside the pill's own shape...
    final clip = find.ancestor(of: box, matching: find.byType(ClipRRect)).first;
    expect(tester.widget<ClipRRect>(clip).borderRadius, pill.borderRadius);
    expect(find.ancestor(of: box, matching: find.byType(BackdropFilter)), findsOneWidget);
    // ...and nothing painted behind it across the width (the glass pane's colour and edge).
    final panes = find.ancestor(of: box, matching: find.byType(DecoratedBox));
    expect(panes, findsNothing, reason: 'no full-width pane around the host pill');
    c.dispose();
  });

  testWidgets('glass without a box of the host: the full-width pane, as before', (tester) async {
    final c = FakeController();
    await pumpChat(tester, AgentChat(controller: c, title: 'T', skin: 'glass'));
    final box = find.byKey(const ValueKey('chat-header'));
    expect(find.ancestor(of: box, matching: find.byType(BackdropFilter)), findsOneWidget);
    expect(find.ancestor(of: box, matching: find.byType(DecoratedBox)), findsWidgets);
    c.dispose();
  });

  testWidgets('the empty state and the label a host gives', (tester) async {
    final c = FakeController();
    await pumpChat(
      tester,
      AgentChat(
        controller: c,
        labels: AgentLabels.english.withOverrides({'emptyState': 'Nothing yet'}),
      ),
    );
    expect(find.text('Nothing yet'), findsOneWidget);
    c.dispose();
  });

  testWidgets('German and Russian: the empty state and the agents\' rows are translated', (
    tester,
  ) async {
    final empty = FakeController();
    await pumpChat(tester, AgentChat(controller: empty, locale: 'de'));
    expect(find.text('Bitten Sie den Assistenten, etwas zu erledigen.'), findsOneWidget);
    await pumpChat(tester, AgentChat(controller: empty, locale: 'ru'));
    expect(find.text('Попросите ассистента что-нибудь сделать.'), findsOneWidget);
    expect(find.text('Ask the assistant to do something.'), findsNothing);
    empty.dispose();

    for (final (tag, tools, none, stop) in [
      ('de', 'Werkzeuge: lookup_order', 'keine Werkzeuge', 'Diesen Subagenten stoppen'),
      ('ru', 'инструменты: lookup_order', 'без инструментов', 'Остановить этого субагента'),
    ]) {
      final c = FakeController(status: 'running')..events(withAgents());
      await pumpChat(tester, const SizedBox());
      await pumpChat(
        tester,
        AgentChat(controller: c, locale: tag),
        size: const Size(1024, 800),
      );
      await tester.tap(find.byTooltip(AgentLabels.forLocale(tag).t('agentsTitle')));
      await tester.pump(const Duration(milliseconds: 300));
      expect(inAgentsMenu(find.text(tools)), findsOneWidget, reason: tag);
      expect(inAgentsMenu(find.text(none)), findsOneWidget, reason: tag);
      expect(inAgentsMenu(find.byTooltip(stop)), findsNWidgets(2), reason: tag);
      expect(inAgentsMenu(find.text('no tools')), findsNothing);
      expect(inAgentsMenu(find.byTooltip('Stop this subagent')), findsNothing);
      c.dispose();
    }
  });

  testWidgets('the agents chip: the run\'s agents as a tree, Stop for a running one', (
    tester,
  ) async {
    final c = FakeController(status: 'running')..events(withAgents());
    final handle = tester.ensureSemantics();
    await pumpChat(tester, AgentChat(controller: c), size: const Size(1024, 800));
    // Two at work: the helper and its own helper.
    expect(find.text('2 agents'), findsOneWidget);
    await tester.tap(find.byTooltip('Agents of this run'));
    await tester.pump(const Duration(milliseconds: 300));
    expect(inAgentsMenu(find.text('researcher')), findsOneWidget);
    expect(inAgentsMenu(find.text('deep')), findsOneWidget);
    expect(inAgentsMenu(find.text('It costs 12 euros.')), findsOneWidget);
    expect(inAgentsMenu(find.text('a careful clerk')), findsOneWidget);
    expect(inAgentsMenu(find.text('tools: lookup_order')), findsOneWidget);
    expect(inAgentsMenu(find.text('no tools')), findsOneWidget);
    // A finished one has no Stop; each running one has.
    expect(inAgentsMenu(find.byTooltip('Stop this subagent')), findsNWidgets(2));
    await tester.tap(inAgentsMenu(find.byTooltip('Stop this subagent')).last);
    expect(c.calls.last, 'stopSubagent:h2');
    handle.dispose();
    c.dispose();
  });

  testWidgets('the agents chip: an empty run says so; on a phone it waits for agents', (
    tester,
  ) async {
    final c = FakeController();
    await pumpChat(tester, AgentChat(controller: c), size: const Size(1024, 800));
    await tester.tap(find.byTooltip('Agents of this run'));
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('No agents in this run yet'), findsOneWidget);
    await pumpChat(tester, AgentChat(controller: c), size: const Size(320, 640));
    expect(find.byTooltip('Agents of this run'), findsNothing);
    await pumpChat(
      tester,
      AgentChat(controller: c, showAgents: false),
      size: const Size(1024, 800),
    );
    expect(find.byTooltip('Agents of this run'), findsNothing);
    c.dispose();
  });

  testWidgets('320 px with agents at work: no overflow, a11y', (tester) async {
    final c = FakeController(status: 'running')..events(withAgents());
    final handle = tester.ensureSemantics();
    await pumpChat(tester, AgentChat(controller: c), size: const Size(320, 640));
    await tester.tap(find.byTooltip('Agents of this run'));
    await tester.pump(const Duration(milliseconds: 300));
    expect(tester.takeException(), isNull);
    expect(inAgentsMenu(find.text('Count the boxes')), findsOneWidget);
    await expectLater(tester, meetsGuideline(webTapTargetGuideline));
    await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
    await expectLater(tester, meetsGuideline(textContrastGuideline));
    handle.dispose();
    c.dispose();
  });

  for (final preset in [null, ...chatPresetIds]) {
    for (final brightness in Brightness.values) {
      testWidgets('320 px, ${preset ?? 'default'}, ${brightness.name}: no overflow, a11y', (
        tester,
      ) async {
        final c = FakeController(status: 'running')
          ..events([...conversation(), ...waitingForApproval()])
          ..ask([question(multiple: true)]);
        final handle = tester.ensureSemantics();
        await pumpChat(
          tester,
          AgentChat(
            controller: c,
            title: 'A long assistant title that has to be cut',
            preset: preset,
            // The microphone button is drawn where there is a recognizer: a host's, here.
            speech: const ComposerSpeechOptions(createRecognizer: _SilentRecognizer.new),
          ),
          size: const Size(320, 640),
          brightness: brightness,
        );
        expect(tester.takeException(), isNull);
        expect(find.byKey(const ValueKey('composer-mic')), findsOneWidget);
        await expectLater(tester, meetsGuideline(webTapTargetGuideline));
        await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
        await expectLater(tester, meetsGuideline(textContrastGuideline));
        handle.dispose();
        c.dispose();
      });
    }
  }

  testWidgets('a run that ends is saved; the saved chats are listed beside a wide chat', (
    tester,
  ) async {
    final db = await tester.runAsync(() => databaseFactoryMemory.openDatabase(newChatId()));
    final store = ChatStore(db!);
    final c = FakeController();
    await pumpChat(
      tester,
      AgentChat(controller: c, history: store),
      size: const Size(1280, 800),
    );
    await tester.runAsync(() async {
      c.status('running');
      c.events(conversation());
      c.status('ready');
      await Future<void>.delayed(const Duration(milliseconds: 200));
    });
    await tester.pump();
    final saved = await tester.runAsync(store.list);
    expect(saved!.single.title, 'Where is my order 42? Please check the warehouse too.');
    expect(find.text('Where is my order 42? Please check the warehouse too.'), findsNWidgets(2));
    // The chat in view is marked and not opened again (the web's row is disabled while active).
    // (The fake's session 'chat-1' is no chat id: the chat gave it one of its own at mount.)
    final loads = c.calls.where((x) => x.startsWith('load:')).toList();
    await tester.tap(find.text('Where is my order 42? Please check the warehouse too.').first);
    expect(c.calls.where((x) => x.startsWith('load:')), loads);
    expect(find.textContaining('2 messages'), findsOneWidget);
    expect(tester.takeException(), isNull);
    c.dispose();
    await tester.runAsync(db.close);
  });
}

/// A host's brand in the header: the mark and a word that may be cut (the demo's `AppBrand`).
const _everyUsage = <String, Object?>{
  'inputTokens': 683000,
  'outputTokens': 33000,
  'totalTokens': 716000,
  'reasoningTokens': 8700,
  'cachedInputTokens': 245000,
  'mediaCalls': 2,
  'imagesGenerated': 2,
  'decisionCalls': 7,
};

class _Brand extends StatelessWidget {
  const _Brand();
  @override
  Widget build(BuildContext context) => const Padding(
    key: ValueKey('brand'),
    padding: EdgeInsetsDirectional.only(start: 12, end: 4),
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        SizedBox(width: 24, height: 24, child: ColoredBox(color: Color(0xff3366ff))),
        SizedBox(width: 10),
        Flexible(
          child: Text(
            'Agent Flutter',
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(fontSize: 17),
          ),
        ),
      ],
    ),
  );
}
