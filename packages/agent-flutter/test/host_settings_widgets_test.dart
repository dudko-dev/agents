// The agent sets up its own app, as a person sees it: the card for a change (the host's words, no
// "always allow"), the line under an answer with its "Undo", the built-in "App settings" card
// beside the MCP servers (never "Allow"), the names no server may take - at 320 px in every preset,
// light and dark, without an overflow, with the web's targets and labels, and still where the
// system asks for reduced motion.

import 'package:dudko_agent/dudko_agent.dart' show NamedError;
import 'package:dudko_agent/host_settings.dart';
import 'package:dudko_agent/src/host_settings/web_address.dart' as core show whatwgHref;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/src/widgets/motion.dart' show ChatLeave;
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_controller.dart';
import 'helpers/web_targets.dart';

/// The host the tests declare: a look, a model that answers from the next message, a switch.
class _App {
  var appearance = 'light';
  var model = 'small';
  var memory = true;
  final added = <String>[];

  late final host = createHostSettings(
    HostSettingsDeclaration(
      settings: [
        HostSetting.choice(
          id: 'appearance',
          label: 'Appearance',
          choices: () => const [HostChoice('light', 'Light'), HostChoice('dark', 'Dark')],
          read: () => appearance,
          write: (v) => appearance = v,
        ),
        HostSetting.choice(
          id: 'chat_model',
          label: 'Chat model',
          applies: HostApplies.nextMessage,
          choices: () => const [HostChoice('small', 'Small'), HostChoice('large', 'Large')],
          read: () => model,
          write: (v) => model = v,
        ),
        HostSetting.boolean(
          id: 'memory',
          label: 'Memory',
          read: () => memory,
          write: (v) => memory = v,
        ),
      ],
      actions: [
        HostAction(
          id: 'connect_mcp_server',
          label: 'Connect an MCP server',
          description: 'Add a server by its address.',
          input: const {'url': HostField.url()},
          run: (input) {
            added.add('${input['url']}');
            return const HostActionOutcome.done('added');
          },
          undo: HostActionUndo(
            state: (input) =>
                added.contains(input['url']) ? HostUndoState.applied : HostUndoState.undone,
            run: (input) => added.remove(input['url']),
          ),
        ),
      ],
    ),
  );
}

Map<String, Object?> _setting(
  String id,
  String label,
  Object from,
  Object to, {
  String? fromText,
  String? toText,
  String applies = 'now',
}) => {
  'changed': true,
  'kind': 'setting',
  'id': id,
  'label': label,
  'from': {'value': from, 'text': ?fromText},
  'to': {'value': to, 'text': ?toText},
  'applies': applies,
  'undoable': true,
};

const _server = 'https://xn--mcp-8cd.example:8443/sse?team=1';

const _theme = {
  'kind': 'setting',
  'id': 'appearance',
  'label': 'Appearance',
  'from': {'value': 'light', 'text': 'Light'},
  'to': {'value': 'dark', 'text': 'Dark'},
};

const _connect = {
  'kind': 'action',
  'id': 'connect_mcp_server',
  'label': 'Connect an MCP server',
  'url': _server,
  'lines': [
    {'label': 'Server', 'value': 'team'},
  ],
  'note': 'It gets what you write to it.',
};

Map<String, Object?> _request(String id, Map<String, Object?> change) => {
  'type': 'tool.approval-requested',
  'id': id,
  'name': change['kind'] == 'setting' ? 'set_app_setting' : 'run_app_action',
  'input': {'model': 'words the model wrote'},
  'readOnly': false,
  'change': change,
};

/// An answer that made [outputs], one tool call each.
List<Json> _answer(List<Map<String, Object?>> outputs, {bool done = true}) {
  const step = {'id': 's1', 'description': 'Change the app'};
  return [
    {'type': 'run.start', 'goal': 'Set the app up.'},
    {'type': 'step.start', 'step': step, 'index': 1, 'total': 1},
    for (final o in outputs) ...[
      {'type': 'step.tool-call', 'step': step, 'name': 'set_app_setting', 'input': {}},
      {
        'type': 'step.tool-result',
        'step': step,
        'name': 'set_app_setting',
        'ok': true,
        'output': o,
      },
    ],
    if (done) {'type': 'final', 'text': 'Done.'},
  ];
}

/// A chat that runs animates its status for ever: its parts are given their time instead.
Future<void> _settle(WidgetTester tester) async {
  await tester.pump(const Duration(milliseconds: 500));
  await tester.pump(const Duration(milliseconds: 500));
}

Future<void> _pump(
  WidgetTester tester,
  Widget child, {
  Size size = const Size(390, 844),
  Brightness brightness = Brightness.light,
  bool still = false,
}) async {
  tester.view.physicalSize = size * 2;
  tester.view.devicePixelRatio = 2;
  tester.platformDispatcher.platformBrightnessTestValue = brightness;
  addTearDown(tester.view.reset);
  addTearDown(tester.platformDispatcher.clearPlatformBrightnessTestValue);
  await tester.pumpWidget(
    MaterialApp(
      builder: (context, app) => MediaQuery(
        data: MediaQuery.of(context).copyWith(disableAnimations: still),
        child: app!,
      ),
      home: Scaffold(body: SafeArea(child: child)),
    ),
  );
  await tester.pump();
}

/// The words on screen, a rich text's too.
List<String> _words(WidgetTester tester) => [
  for (final t in tester.widgetList<Text>(find.byType(Text))) t.data ?? t.textSpan!.toPlainText(),
];

/// As the core refuses an "Undo" while another one of the action is running: by its name, which is
/// all the card goes by (a published core may be without the class).
class _StillBusy extends NamedError {
  @override
  String get name => 'UndoStillBusyError';
  @override
  String get message => 'still busy';
}

/// A host whose "Undo" throws `refusal` while there is one.
class _Refusing implements HostSettings {
  _Refusing(this.inner);
  final HostSettings inner;
  Object? refusal;

  @override
  HostChange? changeOf(String toolName, Object? output) => inner.changeOf(toolName, output);

  @override
  Future<HostChangeState> changeState(HostChange change) => inner.changeState(change);

  @override
  Future<HostUndoResult> undo(HostChange change) async =>
      refusal == null ? inner.undo(change) : throw refusal!;

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

/// The card as a host would keep it: the switch and the names that are off.
class _Card extends StatefulWidget {
  const _Card(this.entries, {this.told});
  final List<HostSettingsEntry> entries;
  final List<String>? told;

  @override
  State<_Card> createState() => _CardState();
}

class _CardState extends State<_Card> {
  var enabled = true;
  final off = <String>{};

  @override
  Widget build(BuildContext context) => SingleChildScrollView(
    child: Padding(
      padding: const EdgeInsets.all(12),
      child: HostSettingsCard(
        entries: widget.entries,
        enabled: enabled,
        onEnabledChange: (v) => setState(() {
          enabled = v;
          widget.told?.add('enabled:$v');
        }),
        off: off,
        onOffChange: (name, v) => setState(() {
          v ? off.add(name) : off.remove(name);
          widget.told?.add('off:$name:$v');
        }),
      ),
    ),
  );
}

void main() {
  test('a change on a request reaches the state; a broken one does not', () {
    final c = FakeController(status: 'running')
      ..events([
        {'type': 'run.start', 'goal': 'go'},
        _request('a', _theme),
        _request('b', {'kind': 'setting', 'id': 'appearance'}),
        _request('c', {..._theme, 'kind': 'other'}),
      ]);
    final asked = c.value.pendingApprovals;
    expect(asked[0].change?.label, 'Appearance');
    expect(asked[1].change, isNull);
    expect(asked[2].change, isNull);
  });

  testWidgets('the card of a setting: was and will be, the host\'s words, no "always allow"', (
    tester,
  ) async {
    final c = FakeController(status: 'running')
      ..events([
        {'type': 'run.start', 'goal': 'go'},
        _request('a', _theme),
      ]);
    // Even where the host offers "Always allow" on every other card.
    await _pump(tester, AgentChat(controller: c, allowRemember: true));
    await _settle(tester);
    expect(
      _words(tester),
      containsAll([
        'The assistant wants to change a setting',
        'Appearance',
        'Now',
        'Light',
        'Will be',
        'Dark',
      ]),
    );
    expect(_words(tester).join(' '), isNot(contains('words the model wrote')));
    expect(find.byKey(const ValueKey('always-a')), findsNothing);
    await tester.tap(find.byKey(const ValueKey('approve-a')));
    await tester.tap(find.byKey(const ValueKey('deny-a')));
    expect(c.calls, ['approve:a:false', 'deny:a']);
  });

  testWidgets('the card of an action: the address in full, its host set apart', (tester) async {
    final c = FakeController(status: 'running')
      ..events([
        {'type': 'run.start', 'goal': 'go'},
        _request('a', _connect),
      ]);
    await _pump(tester, AgentChat(controller: c), size: const Size(320, 700));
    await _settle(tester);
    expect(
      _words(tester),
      containsAll([
        'The assistant wants to do this in the app',
        'Connect an MCP server',
        'Address',
        _server,
        'Server',
        'team',
        'It gets what you write to it.',
      ]),
    );
    final address = tester.widget<Text>(
      find.descendant(of: find.byType(HostAddress), matching: find.byType(Text)),
    );
    final spans = <TextSpan>[];
    address.textSpan!.visitChildren((s) {
      spans.add(s as TextSpan);
      return true;
    });
    final marked = spans.where((s) => s.style?.backgroundColor != null).single;
    expect(marked.text, 'xn--mcp-8cd.example:8443');
    expect(tester.takeException(), isNull);
  });

  testWidgets('what stands before an @ is never set apart as the host', (tester) async {
    await _pump(tester, const HostAddress(url: 'https://good.example@evil.example/x'));
    final address = tester.widget<Text>(find.byType(Text));
    final marked = <String>[];
    address.textSpan!.visitChildren((s) {
      if (s is TextSpan && s.style?.backgroundColor != null) marked.add(s.text!);
      return true;
    });
    expect(marked, ['evil.example']);
  });

  testWidgets('a change card rises in and folds away; with reduced motion nothing moves', (
    tester,
  ) async {
    for (final still in [false, true]) {
      final c = FakeController(status: 'running')
        ..events([
          {'type': 'run.start', 'goal': 'go'},
        ]);
      await tester.pumpWidget(const SizedBox());
      await _pump(tester, AgentChat(controller: c), still: still);
      await _settle(tester);
      c.events([_request('a', _theme)]);
      await tester.pump();
      final card = find.byKey(const ValueKey('change-a'));
      final first = tester.getTopLeft(card).dy;
      await _settle(tester);
      final rest = tester.getTopLeft(card).dy;
      expect(first - rest, still ? 0 : closeTo(6, 0.5), reason: 'still: $still');

      c.events([
        {'type': 'tool.approval-resolved', 'id': 'a', 'approved': true},
      ]);
      await tester.pump();
      // On its way out it is a picture of itself: no press reaches it, even while still whole.
      expect(card, still ? findsNothing : findsOneWidget, reason: 'still: $still');
      if (!still) {
        await tester.tap(find.byKey(const ValueKey('approve-a')), warnIfMissed: false);
        expect(c.calls, isEmpty);
      }
      await tester.pump(const Duration(milliseconds: 60));
      await _settle(tester);
      expect(card, findsNothing);
    }
  });

  testWidgets('by touch, every new control is 40 px or more', (tester) async {
    for (final size in const [Size(390, 844), Size(1280, 800)]) {
      final app = _App()..appearance = 'dark';
      void atLeast40(String key) {
        final box = tester.getSize(find.byKey(ValueKey(key)));
        expect(box.width, greaterThanOrEqualTo(40), reason: '$key, width, $size');
        expect(box.height, greaterThanOrEqualTo(40), reason: '$key, height, $size');
      }

      final c = FakeController(status: 'running')
        ..events([
          ..._answer([
            _setting('appearance', 'Appearance', 'light', 'dark', fromText: 'L', toText: 'D'),
          ], done: false),
          _request('a', _theme),
        ]);
      await tester.pumpWidget(const SizedBox());
      await _pump(
        tester,
        AgentChat(controller: c, hostSettings: app.host),
        size: size,
      );
      await _settle(tester);
      atLeast40('approve-a');
      atLeast40('deny-a');
      atLeast40('host-change-undo');

      await tester.pumpWidget(const SizedBox());
      await _pump(tester, _Card(app.host.entries), size: size);
      await _settle(tester);
      atLeast40('host-settings-switch');
      atLeast40('host-tool-permission-set_app_setting');
    }
  }, variant: const TargetPlatformVariant({TargetPlatform.android, TargetPlatform.iOS}));

  testWidgets('a change of the skin keeps the chat: typed words, the transcript, no stale card', (
    tester,
  ) async {
    final c = FakeController(status: 'running')
      ..events([
        {'type': 'run.start', 'goal': 'go'},
      ]);
    Future<void> skin(String skin) => _pump(tester, AgentChat(controller: c, skin: skin));
    await skin('glass');
    await _settle(tester);
    c.events([_request('a', _theme)]);
    await _settle(tester);
    final box = find.descendant(
      of: find.byType(AgentComposer),
      matching: find.byType(EditableText),
    );
    await tester.enterText(box, 'half a thought');
    final transcript = tester.state(find.byType(MessageList));
    // Allowed, and the change is the look itself: the card is on its way out as the skin goes.
    c.events([
      {'type': 'tool.approval-resolved', 'id': 'a', 'approved': true},
    ]);
    await skin('default');
    await _settle(tester);
    expect(tester.widget<EditableText>(box).controller.text, 'half a thought');
    expect(tester.state(find.byType(MessageList)), same(transcript));
    expect(find.byKey(const ValueKey('change-a')), findsNothing);
    await skin('glass');
    await _settle(tester);
    expect(tester.widget<EditableText>(box).controller.text, 'half a thought');
  });

  testWidgets('the card folds away even when a message arrives above it', (tester) async {
    final c = FakeController(status: 'running')
      ..events([
        {'type': 'run.start', 'goal': 'go'},
      ]);
    await _pump(tester, AgentChat(controller: c));
    await _settle(tester);
    c.events([_request('a', _theme)]);
    await _settle(tester);
    final card = find.byKey(const ValueKey('change-a'));
    final part = tester.element(card);
    c.events([
      {'type': 'tool.approval-resolved', 'id': 'a', 'approved': true},
    ]);
    await tester.pump();
    // The next message's run starts while the card is on its way out.
    c.events([
      {'type': 'run.start', 'goal': 'and another'},
    ]);
    await tester.pump(const Duration(milliseconds: 30));
    expect(card, findsOneWidget);
    expect(tester.element(card), same(part));
    await _settle(tester);
    expect(card, findsNothing);
  });

  testWidgets('a part that is already leaving when it is built is gone at once', (tester) async {
    var gone = 0;
    await _pump(
      tester,
      ChatLeave(leaving: true, onGone: () => gone++, child: const Text('answered')),
    );
    expect(tester.getSize(find.byType(ChatLeave)).height, 0);
    await tester.pump();
    expect(gone, 1);
  });

  testWidgets('the line under an answer says what changed and takes it back once', (tester) async {
    final app = _App()
      ..appearance = 'dark'
      ..model = 'large';
    final c = FakeController()
      ..events(
        _answer([
          _setting('appearance', 'Appearance', 'light', 'dark', fromText: 'Light', toText: 'Dark'),
          _setting(
            'chat_model',
            'Chat model',
            'small',
            'large',
            fromText: 'Small',
            toText: 'Large',
            applies: 'next-message',
          ),
          _setting('memory', 'Memory', true, false),
        ]),
      );
    await _pump(tester, AgentChat(controller: c, hostSettings: app.host));
    await tester.pumpAndSettle();
    expect(
      _words(tester),
      containsAll([
        'Setting changed',
        'Appearance: Light → Dark',
        'Chat model: Small → Large',
        'Applies from your next message',
        'Memory: On → Off',
      ]),
    );
    // Memory is as it was (on): nothing to take back.
    expect(_words(tester), contains('Undone'));
    final undo = find.byKey(const ValueKey('host-change-undo'));
    expect(undo, findsNWidgets(2));
    expect(find.bySemanticsLabel('Undo: Appearance'), findsOneWidget);
    await tester.tap(undo.first);
    await tester.pumpAndSettle();
    expect(app.appearance, 'light');
    expect(app.model, 'large', reason: 'only the one');
    expect(undo, findsOneWidget);
    expect(_words(tester).where((w) => w == 'Undone').length, 2);
  });

  testWidgets('an "Undo" that is still busy says so, and may be pressed again', (tester) async {
    final app = _App()..appearance = 'dark';
    final host = _Refusing(app.host)..refusal = _StillBusy();
    final c = FakeController()
      ..events(_answer([_setting('appearance', 'Appearance', 'light', 'dark')]));
    await _pump(tester, AgentChat(controller: c, hostSettings: host));
    await tester.pumpAndSettle();
    const busy = 'Still busy, try again in a moment';
    final undo = find.byKey(const ValueKey('host-change-undo'));
    expect(_words(tester), isNot(contains(busy)));
    await tester.tap(undo);
    await tester.pumpAndSettle();
    expect(_words(tester), contains(busy));
    expect(app.appearance, 'dark');
    // Any other refusal says nothing of being busy.
    host.refusal = StateError('no');
    await tester.tap(undo);
    await tester.pumpAndSettle();
    expect(_words(tester), isNot(contains(busy)));
    host.refusal = _StillBusy();
    await tester.tap(undo);
    await tester.pumpAndSettle();
    expect(_words(tester), contains(busy));
    host.refusal = null;
    await tester.tap(undo);
    await tester.pumpAndSettle();
    expect(app.appearance, 'light');
    expect(_words(tester), contains('Undone'));
    expect(_words(tester), isNot(contains(busy)));
  });

  testWidgets('the words of a busy "Undo" go when the line stands another way', (tester) async {
    final app = _App()..appearance = 'dark';
    final host = _Refusing(app.host)..refusal = _StillBusy();
    final c = FakeController()
      ..events(_answer([_setting('appearance', 'Appearance', 'light', 'dark')]));
    Future<void> draw() async {
      await _pump(tester, AgentChat(controller: c, hostSettings: host));
      await tester.pumpAndSettle();
    }

    await draw();
    const busy = 'Still busy, try again in a moment';
    final undo = find.byKey(const ValueKey('host-change-undo'));
    await tester.tap(undo);
    await tester.pumpAndSettle();
    expect(_words(tester), contains(busy));
    // Drawn again once the value is another one, and again once it is the change's own.
    app.appearance = 'sepia';
    await draw();
    expect(_words(tester), contains('Changed again since'));
    app.appearance = 'dark';
    await draw();
    expect(undo, findsOneWidget);
    expect(_words(tester), isNot(contains(busy)));
  });

  testWidgets('changed again since: no "Undo"; a value changed under the button is kept', (
    tester,
  ) async {
    final app = _App()..appearance = 'dark';
    final c = FakeController()
      ..events(_answer([_setting('appearance', 'Appearance', 'light', 'dark')]));
    await _pump(tester, AgentChat(controller: c, hostSettings: app.host));
    await tester.pumpAndSettle();
    // The person picks something else after the line was drawn, then presses its "Undo".
    app.appearance = 'sepia';
    await tester.tap(find.byKey(const ValueKey('host-change-undo')));
    await tester.pumpAndSettle();
    expect(app.appearance, 'sepia');
    expect(_words(tester), contains('Changed again since'));
    expect(find.byKey(const ValueKey('host-change-undo')), findsNothing);
  });

  testWidgets('no line without hostSettings, with showHostChanges off, or for another tool', (
    tester,
  ) async {
    final app = _App()..appearance = 'dark';
    final output = _setting('appearance', 'Appearance', 'light', 'dark');
    for (final chat in [
      AgentChat(controller: FakeController()..events(_answer([output]))),
      AgentChat(
        controller: FakeController()..events(_answer([output])),
        hostSettings: app.host,
        showHostChanges: false,
      ),
      AgentChat(
        controller: FakeController()
          ..events(
            _answer([
              {'saved': true},
            ]),
          ),
        hostSettings: app.host,
      ),
    ]) {
      await tester.pumpWidget(const SizedBox());
      await _pump(tester, chat);
      await tester.pumpAndSettle();
      expect(find.byType(HostChangeNote), findsNothing);
    }
    // The host's own card for the same call wins.
    await tester.pumpWidget(const SizedBox());
    await _pump(
      tester,
      AgentChat(
        controller: FakeController()..events(_answer([output])),
        hostSettings: app.host,
        toolCardBuilder: (context, call, message) => const Text('the host\'s card'),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byType(HostChangeNote), findsNothing);
    expect(find.text('the host\'s card'), findsOneWidget);
  });

  testWidgets('the built-in card: ask every time or off, never allow, and a switch', (
    tester,
  ) async {
    final app = _App();
    final told = <String>[];
    await _pump(tester, _Card(app.host.entries, told: told));
    await tester.pumpAndSettle();
    expect(
      _words(tester),
      containsAll([
        'App settings',
        'Built in',
        'Ask every time',
        'Reads only',
        'Connect an MCP server',
      ]),
    );
    expect(find.byType(ChatMenuAnchor), findsNWidgets(app.host.entries.length));
    final permission = find.byKey(const ValueKey('host-tool-permission-set_app_setting'));
    await tester.tap(permission);
    await tester.pumpAndSettle();
    final options = [
      for (final item in tester.widgetList<ChatMenuItem>(find.byType(ChatMenuItem))) item.label,
    ];
    expect(options, ['Ask every time', 'Off']);
    await tester.tap(find.byType(ChatMenuItem).last);
    await tester.pumpAndSettle();
    expect(told, ['off:set_app_setting:true']);
    expect(find.descendant(of: permission, matching: find.text('Off')), findsOneWidget);

    // The switch off: the tools fold away, and nothing of them can be pressed or read.
    await tester.tap(find.byKey(const ValueKey('host-settings-switch')));
    await tester.pumpAndSettle();
    expect(told.last, 'enabled:false');
    expect(permission, findsNothing);
    expect(find.text('App settings'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('host-settings-switch')));
    await tester.pumpAndSettle();
    expect(permission, findsOneWidget);
  });

  testWidgets('the card folds by height, at once with reduced motion', (tester) async {
    final app = _App();
    for (final still in [false, true]) {
      await tester.pumpWidget(const SizedBox());
      await _pump(tester, _Card(app.host.entries), still: still);
      await tester.pumpAndSettle();
      final card = find.byKey(const ValueKey('host-settings'));
      final open = tester.getSize(card).height;
      await tester.tap(find.byKey(const ValueKey('host-settings-switch')));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 60));
      final during = tester.getSize(card).height;
      await tester.pumpAndSettle();
      final closed = tester.getSize(card).height;
      expect(closed, lessThan(open));
      if (still) {
        expect(during, closed);
      } else {
        expect(during, inExclusiveRange(closed, open));
      }
    }
  });

  testWidgets('the servers\' panel draws it first, before the person\'s own', (tester) async {
    final servers = McpServers(
      vault: MemoryVaultForTests(),
      redirectUrl: 'https://app.example/auth',
    );
    addTearDown(servers.dispose);
    await servers.add(
      const McpServerSpec(name: 'docs', url: 'https://docs.example/mcp', enabled: false),
    );
    final app = _App();
    await _pump(tester, McpServersPanel(servers: servers, builtIn: _Card(app.host.entries)));
    await tester.pumpWidget(const SizedBox());
    await _pump(
      tester,
      McpServersPanel(
        servers: servers,
        builtIn: HostSettingsCard(
          entries: app.host.entries,
          enabled: true,
          onEnabledChange: (_) {},
          off: const [],
          onOffChange: (_, _) {},
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(
      tester.getTopLeft(find.text('App settings')).dy,
      lessThan(tester.getTopLeft(find.text('docs')).dy),
    );
    // Framed like a server's card: the same border and corners.
    BoxDecoration frame(Finder inside) {
      final card = find.ancestor(of: inside, matching: find.byType(ChatCard));
      expect(card, findsOneWidget);
      final box = find.descendant(of: card, matching: find.byType(Container)).first;
      return tester.widget<Container>(box).decoration! as BoxDecoration;
    }

    final own = frame(find.byKey(const ValueKey('host-settings')));
    final server = frame(find.text('docs'));
    expect(own.border, server.border);
    expect(own.borderRadius, server.borderRadius);
    // Not a server: the list has the one the person added.
    expect(servers.servers.map((s) => s.spec.name), ['docs']);
    expect(find.text('Remove this server'), findsOneWidget);
  });

  test('no server takes the card\'s name or its tools\', however it is written', () async {
    for (final name in [
      'App_settings',
      'app-settings',
      'APPSETTINGS',
      'set_app_setting',
      'get_app_settings',
      'Run-App-Action',
    ]) {
      expect(isReservedServerName(name), isTrue, reason: name);
      final made = mcpServerNameOf(name, 'https://docs.example', const [], reserve: true);
      expect(made, '${name}_2', reason: name);
      final servers = McpServers(vault: MemoryVaultForTests(), redirectUrl: 'https://a.example/x');
      await expectLater(
        servers.add(McpServerSpec(name: name, url: 'https://docs.example/mcp', enabled: false)),
        throwsArgumentError,
        reason: name,
      );
      expect(servers.servers, isEmpty);
      servers.dispose();
    }
    expect(isReservedServerName('settings'), isFalse);
    expect(
      mcpServerNameOf('', 'https://appsettings.example', const [], reserve: true),
      'appsettings_2',
    );
    // A name already stored is checked for its form only.
    expect(mcpServerNameOf('App_settings', 'https://x.example', const []), 'App_settings');
    final vault = MemoryVaultForTests();
    await vault.setSecret(
      'mcp-servers',
      '[{"name":"App_settings","url":"https://docs.example/mcp","enabled":false}]',
    );
    final servers = McpServers(vault: vault, redirectUrl: 'https://a.example/x');
    addTearDown(servers.dispose);
    await servers.load();
    expect(servers.servers.single.spec.name, 'App_settings');
    await servers.add(servers.servers.single.spec);
    expect(servers.servers.single.spec.name, 'App_settings');
  });

  testWidgets('a name typed into the form that is the app\'s gets a number', (tester) async {
    final servers = McpServers(vault: MemoryVaultForTests(), redirectUrl: 'https://a.example/x');
    addTearDown(servers.dispose);
    await _pump(tester, SingleChildScrollView(child: McpServerForm(servers: servers)));
    await tester.enterText(
      find.descendant(
        of: find.byKey(const ValueKey('mcp-url')),
        matching: find.byType(EditableText),
      ),
      'https://127.0.0.1:1/mcp',
    );
    await tester.enterText(
      find.descendant(
        of: find.byKey(const ValueKey('mcp-name')),
        matching: find.byType(EditableText),
      ),
      'App settings',
    );
    final save = find.byKey(const ValueKey('mcp-save'));
    await tester.ensureVisible(save);
    await tester.tap(save);
    await tester.pump();
    expect(servers.servers.map((s) => s.spec.name), ['App_settings_2']);
  });

  testWidgets('on a phone the offered form is brought into view, below a tall card', (
    tester,
  ) async {
    final servers = McpServers(vault: MemoryVaultForTests(), redirectUrl: 'https://a.example/x');
    addTearDown(servers.dispose);
    await _pump(
      tester,
      McpServersPanel(
        servers: servers,
        // Far taller than the screen and the list's cache: nothing below it is built by itself.
        builtIn: const SizedBox(height: 1600),
        prefill: (url: _server, name: 'team'),
      ),
      size: const Size(390, 640),
    );
    await tester.pumpAndSettle();
    final field = find.descendant(
      of: find.byKey(const ValueKey('mcp-header-value')),
      matching: find.byType(EditableText),
    );
    expect(field, findsOneWidget);
    expect(tester.widget<EditableText>(field).focusNode.hasFocus, isTrue);
    final box = tester.getRect(field);
    expect(box.top, greaterThanOrEqualTo(0));
    expect(box.bottom, lessThanOrEqualTo(640));
  });

  testWidgets('the way to the offered form moves with the theme\'s motion, and not at all with '
      'reduced motion', (tester) async {
    final servers = McpServers(vault: MemoryVaultForTests(), redirectUrl: 'https://a.example/x');
    addTearDown(servers.dispose);
    for (final still in [true, false]) {
      await tester.pumpWidget(const SizedBox());
      await _pump(
        tester,
        McpServersPanel(
          servers: servers,
          builtIn: const SizedBox(height: 1600),
          prefill: (url: _server, name: 'team'),
        ),
        size: const Size(390, 640),
        still: still,
      );
      final field = find.byKey(const ValueKey('mcp-header-value'));
      expect(tester.getRect(field).bottom <= 640, still, reason: 'still: $still');
      await tester.pumpAndSettle();
      expect(tester.getRect(field).bottom, lessThanOrEqualTo(640));
    }
  });

  testWidgets('an address offered to the panel opens the form with it, ready for a key: nothing is '
      'added, the built-in card stays first', (tester) async {
    final servers = McpServers(vault: MemoryVaultForTests(), redirectUrl: 'https://a.example/x');
    addTearDown(servers.dispose);
    for (var i = 0; i < 6; i++) {
      await servers.add(McpServerSpec(name: 's$i', url: 'https://s$i.example/mcp', enabled: false));
    }
    var used = 0;
    McpPrefill? offered = (url: _server, name: 'team');
    late StateSetter redraw;
    await _pump(
      tester,
      StatefulBuilder(
        builder: (context, set) {
          redraw = set;
          return McpServersPanel(
            servers: servers,
            builtIn: const Text('built in'),
            prefill: offered,
            onPrefillUsed: () {
              used++;
              set(() => offered = null);
            },
          );
        },
      ),
      // Tall: every card is built, so their order can be read.
      size: const Size(390, 2400),
    );
    await tester.pumpAndSettle();
    double top(Finder f) => tester.getTopLeft(f).dy;
    expect(top(find.text('built in')), lessThan(top(find.byKey(const ValueKey('mcp-add')))));
    expect(
      top(find.byKey(const ValueKey('mcp-add'))),
      lessThan(top(find.byKey(const ValueKey('mcp-server-s0')))),
    );
    String field(String key) => tester
        .widget<EditableText>(
          find.descendant(of: find.byKey(ValueKey(key)), matching: find.byType(EditableText)),
        )
        .controller
        .text;
    expect(used, 1);
    expect(field('mcp-url'), _server);
    expect(field('mcp-name'), 'team');
    expect(field('mcp-header-value'), '');
    final value = tester.widget<EditableText>(
      find.descendant(
        of: find.byKey(const ValueKey('mcp-header-value')),
        matching: find.byType(EditableText),
      ),
    );
    expect(value.focusNode.hasFocus, isTrue);
    expect(servers.servers, hasLength(6));
    expect(find.byKey(const ValueKey('mcp-add-open')), findsNothing);

    // Another address while it is open: another form, with that one.
    redraw(() => offered = (url: 'https://other.example/mcp', name: 'other'));
    await tester.pumpAndSettle();
    expect(field('mcp-url'), 'https://other.example/mcp');
    expect(used, 2);

    final cancel = find.byKey(const ValueKey('mcp-cancel'));
    await tester.ensureVisible(cancel);
    await tester.tap(cancel);
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('mcp-add')), findsNothing);
    expect(servers.servers, hasLength(6));

    // Opened by hand afterwards, the form is empty.
    final open = find.byKey(const ValueKey('mcp-add-open'));
    await tester.scrollUntilVisible(open, 300, scrollable: find.byType(Scrollable).first);
    await tester.tap(open);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byKey(const ValueKey('mcp-url')));
    expect(field('mcp-url'), '');
  });

  test(
    'the core writes an address as the MCP Apps here do: a host in another script as punycode',
    () {
      for (final url in [
        'https://пример.рф/путь?q=1#ф',
        'https://xn--e1afmkfd.xn--p1ai/x',
        'https://ex‍ample.com/a b',
        'HTTPS://Exa­mple.COM:443/./a/../b',
        'https://ｅｘａｍｐｌｅ.com/',
        'http://127.0.0.1:8080/mcp',
        'https://[::1]:8443/mcp',
        'https://user:pw@example.com/',
        'https://münchen.example/%2e%2e/x',
        'not an address',
        'javascript:alert(1)',
        'https:///nohost',
      ]) {
        expect(core.whatwgHref(url), whatwgHref(url), reason: url);
      }
    },
  );

  testWidgets('320 px, every preset, light and dark: no overflow, targets, labels, contrast', (
    tester,
  ) async {
    final handle = tester.ensureSemantics();
    final app = _App()..appearance = 'dark';
    for (final preset in [null, ...chatPresetIds]) {
      for (final brightness in Brightness.values) {
        final asking = FakeController(status: 'running')
          ..events([
            ..._answer([
              _setting(
                'appearance',
                'Appearance',
                'light',
                'dark',
                fromText: 'Light',
                toText: 'Dark',
              ),
            ], done: false),
            _request('a', _connect),
            _request('b', _theme),
          ]);
        await tester.pumpWidget(const SizedBox());
        await _pump(
          tester,
          AgentChat(controller: asking, hostSettings: app.host, preset: preset),
          size: const Size(320, 900),
          brightness: brightness,
        );
        await _settle(tester);
        final reason = 'preset $preset, $brightness';
        expect(tester.takeException(), isNull, reason: reason);
        await expectLater(tester, meetsGuideline(webTapTargetGuideline), reason: reason);
        await expectLater(tester, meetsGuideline(labeledTapTargetGuideline), reason: reason);
        await expectLater(tester, meetsGuideline(textContrastGuideline), reason: reason);

        await tester.pumpWidget(const SizedBox());
        await _pump(
          tester,
          AgentChatThemeScope(
            theme: AgentChatTheme.resolve(preset: preset, platformBrightness: brightness),
            child: Builder(
              builder: (context) =>
                  ColoredBox(color: AgentChatTheme.of(context).bg, child: _Card(app.host.entries)),
            ),
          ),
          size: const Size(320, 900),
          brightness: brightness,
        );
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull, reason: reason);
        await expectLater(tester, meetsGuideline(webTapTargetGuideline), reason: reason);
        await expectLater(tester, meetsGuideline(labeledTapTargetGuideline), reason: reason);
        await expectLater(tester, meetsGuideline(textContrastGuideline), reason: reason);
      }
    }
    handle.dispose();
  });
}
