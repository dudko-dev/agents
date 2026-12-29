// Every control a pointer can press is one a screen reader can press.
//
// The app draws its controls itself, and one drawn with its own name and state excludes what is
// under it from the semantics tree - the pointer's tap action with it, unless it is said again
// (`ControlSemantics`). The walk goes over the app's screens and fails on each place a pointer can
// press where no node offers that press, and on each node that says it is a control and offers
// none. The last test goes from the start screen to an answer by semantics actions alone.

import 'dart:ui' show CheckedState, Tristate;

import 'package:dudko_agent_app/app/screens.dart';
import 'package:flutter/semantics.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'demo_app_test.dart';
import 'gateway_app_test.dart' show connect;
import 'helpers/scripted_gemini.dart';

/// Where [node] is on the screen.
Rect _onScreen(SemanticsNode node) {
  var rect = node.rect;
  for (SemanticsNode? n = node; n != null; n = n.parent) {
    if (n.transform case final t?) rect = MatrixUtils.transformRect(t, rect);
  }
  return rect;
}

/// The two are one control: most of what they cover together, they both cover.
bool _same(Rect a, Rect b) {
  final both = a.intersect(b);
  if (both.width <= 0 || both.height <= 0) return false;
  final shared = both.width * both.height;
  return shared / (a.width * a.height + b.width * b.height - shared) >= 0.5;
}

/// The first words drawn under [e]; for a control of a picture alone, its tooltip's ('' for none).
String _words(Element e) {
  String? words;
  void look(Element child) {
    if (child.widget case final Text t) words ??= t.data ?? t.textSpan?.toPlainText();
    if (words == null) child.visitChildren(look);
  }

  look(e);
  if (words == null) {
    e.visitAncestorElements((a) {
      if (a.widget case final Tooltip t) words = t.message;
      return words == null;
    });
  }
  return words ?? '';
}

/// What names [e] in a failure: the nearest key above it and its words.
String _named(Element e) {
  String? key;
  e.visitAncestorElements((a) {
    if (a.widget.key case final ValueKey<String> k) key = k.value;
    return key == null;
  });
  return '${key ?? '?'} "${_words(e)}"';
}

/// A switch drawn inside a row of "Models in use" that IS that switch: the row's node has its
/// name, its state and its press, so the drawn one has no node of its own.
bool _drawnInItsRow(Element e) {
  var inSwitch = false;
  var inRow = false;
  e.visitAncestorElements((a) {
    if (a.widget.key case final ValueKey<String> k) {
      inSwitch |= k.value.startsWith('use-model-');
      inRow |= k.value.startsWith('inuse-model-');
    }
    return !inRow;
  });
  return inSwitch && inRow;
}

/// The controls on the screen a screen reader could not press.
List<String> unpressable(WidgetTester tester) {
  final found = <String>[];
  final view = Offset.zero & tester.view.physicalSize;
  // In the order a screen reader walks: a node no walk reaches is not offered to it.
  final presses = [
    for (final n in find.semantics.byPredicate((n) => !n.isMergedIntoParent).evaluate())
      if (n.getSemanticsData() case final data when data.hasAction(SemanticsAction.tap))
        (rect: _onScreen(n), name: '${data.label}\n${data.tooltip}'),
  ];

  // Where a pointer can press, a node offers that press: one of the control's own size, or a
  // larger one that names it (its words merged with what is around it).
  final pressable = find.byWidgetPredicate(
    (w) => w is GestureDetector && (w.onTap != null || w.onTapUp != null),
  );
  var looked = 0;
  for (final e in pressable.evaluate()) {
    final box = e.renderObject;
    if (box is! RenderBox || !box.hasSize) continue;
    final rect = MatrixUtils.transformRect(box.getTransformTo(null), Offset.zero & box.size);
    // Only what a pointer reaches here: not under a dialog, a menu or the edge of a list.
    if (!view.contains(rect.center) ||
        !tester.hitTestOnBinding(rect.center).path.any((h) => h.target == box)) {
      continue;
    }
    looked++;
    if (_drawnInItsRow(e)) continue;
    final words = _words(e);
    final offered = presses.any(
      (p) =>
          _same(p.rect, rect) ||
          (words.isNotEmpty && p.rect.contains(rect.center) && p.name.contains(words)),
    );
    if (!offered) found.add('no press for ${_named(e)} at $rect');
  }
  expect(looked, greaterThan(0), reason: 'the walk looked at something');

  // And a node that says it is a control, and not a disabled one, offers a press.
  final silent = find.semantics.byPredicate((n) {
    if (n.isMergedIntoParent) return false;
    final data = n.getSemanticsData();
    final f = data.flagsCollection;
    final control =
        f.isButton || f.isLink || f.isChecked != CheckedState.none || f.isToggled != Tristate.none;
    return control && f.isEnabled != Tristate.isFalse && !data.hasAction(SemanticsAction.tap);
  });
  for (final n in silent.evaluate()) {
    found.add('a control with no press: "${n.getSemanticsData().label}" at ${_onScreen(n)}');
  }
  return found;
}

/// The walk's findings, by the screen.
class _Walk {
  _Walk(this.tester);
  final WidgetTester tester;
  final found = <String>[];

  void look(String where) => found.addAll([for (final f in unpressable(tester)) '$where: $f']);

  /// [look], at the screen that shows [key]: one that did not open would pass unwalked.
  void at(String key, String where) {
    expect(find.byKey(ValueKey(key)), findsWidgets, reason: where);
    look(where);
  }

  /// The screen, then again with each of its folded parts open.
  Future<void> open(String where) async {
    look(where);
    for (var i = 0; i < 40; i++) {
      final folded = find.semantics.byPredicate(
        (n) =>
            !n.isMergedIntoParent &&
            n.getSemanticsData().flagsCollection.isExpanded == Tristate.isFalse &&
            n.getSemanticsData().hasAction(SemanticsAction.tap),
      );
      if (folded.evaluate().isEmpty) return;
      tester.semantics.performAction(folded.first, SemanticsAction.tap);
      await settle(tester);
      look('$where, unfolded');
    }
    fail('$where: still folded after 40 presses');
  }

  void expectNothing() => expect(found, isEmpty, reason: found.toSet().join('\n'));
}

/// Tall enough for a whole screen to be laid out and pressable at once.
const _tall = Size(1280, 4000);

/// Press the one node [label] names, as a screen reader does.
Future<void> _press(WidgetTester tester, Pattern label) async {
  tester.semantics.tap(find.semantics.byLabel(label));
  await settle(tester);
}

/// The text field a screen reader reaches (the side panels' search fields aside): focused by its
/// press, then given [text].
Future<void> _write(WidgetTester tester, String text) async {
  final field = find.semantics.byPredicate(
    (n) =>
        !n.isMergedIntoParent &&
        n.getSemanticsData().flagsCollection.isTextField &&
        !n.getSemanticsData().label.startsWith('Search '),
  );
  tester.semantics.tap(field);
  await settle(tester);
  tester.semantics.setText(field, text);
  await settle(tester);
}

void main() {
  testWidgets('every control of the start and Connect screens can be pressed', (tester) async {
    final h = await harness(tester, googleKey: false);
    await pumpApp(tester, h, size: _tall);
    final walk = _Walk(tester);
    await walk.open('start');
    await tap(tester, find.byType(LanguageSelect));
    await tester.pump(const Duration(milliseconds: 400));
    expect(find.text('Deutsch'), findsOneWidget, reason: 'the menu opened');
    walk.look('the language menu');
    await tester.tapAt(const Offset(2, 2));
    await settle(tester);
    for (final provider in ['google', 'cloudflare-gateway', 'add-server', 'backend']) {
      await tap(tester, find.byKey(ValueKey('provider-$provider')));
      expect(find.byKey(const ValueKey('screen-back')), findsOneWidget, reason: provider);
      await walk.open('connect $provider');
      await tap(tester, find.byKey(const ValueKey('screen-back')));
    }
    // A key connected: the roles screen.
    await tap(tester, find.byKey(const ValueKey('provider-google')));
    await connectKey(tester, fakeKey, start: false);
    expect(find.byKey(const ValueKey('roles-continue')), findsOneWidget);
    await walk.open('the roles');
    walk.expectNothing();
  });

  testWidgets('every control of the chat and of Settings can be pressed', (tester) async {
    final h = await harness(tester);
    final gemini = ScriptedGemini();
    await pumpApp(
      tester,
      h,
      size: _tall,
      modelClient: gemini.client,
      // With somewhere to save a backup to and pick one from: their dialogs open.
      saveBackup: (_, _) async => true,
      pickBackup: () async => null,
    );
    final walk = _Walk(tester);
    walk.look('the empty chat');
    await runTo(tester, chatOf(tester).controller, 'What is the capital of France?');
    await settle(tester);
    expect(find.textContaining('Paris', findRichText: true), findsWidgets);
    walk.at('composer-input', 'the chat');
    await tap(tester, find.byKey(const ValueKey('files-open')));
    walk.at('files-add', 'the files');
    await tap(tester, find.byKey(const ValueKey('files-open')));
    await tap(tester, find.byKey(const ValueKey('composer-commands')));
    walk.at('command-palette', 'the commands');
    await tap(tester, find.byKey(const ValueKey('composer-commands')));
    expect(find.byKey(const ValueKey('command-palette')), findsNothing);
    for (final (menu, row) in [
      (RegExp('^Permission to run tools:'), RegExp('^Ask\n')),
      (RegExp('^Model:'), RegExp(r'^No thinking$')),
    ]) {
      await _press(tester, menu);
      expect(find.semantics.byLabel(row), findsOne, reason: 'the menu of $menu');
      walk.look('the menu of $menu');
      await tester.sendKeyEvent(LogicalKeyboardKey.escape);
      await settle(tester);
      expect(find.semantics.byLabel(row), findsNothing, reason: 'closed again');
    }

    // Every tab there is, a new one too.
    for (final tab in settingsTabs) {
      await openSettings(tester, tab.id);
      expect(find.byKey(ValueKey('tab-body-${tab.id}')), findsOneWidget);
      await walk.open('settings ${tab.id}');
    }
    // What the last tab must have shown for the walk to have met it.
    expect(find.byKey(const ValueKey('withdraw-provider:google')), findsOneWidget);
    await openSettings(tester, 'skills');
    await tap(tester, find.byKey(const ValueKey('skill-add')));
    walk.at('skill-add', 'a new skill');
    await openSettings(tester, 'app');
    for (final dialog in ['backup-open', 'restore-open']) {
      await tap(tester, find.byKey(ValueKey(dialog)));
      walk.at('dialog-close', dialog);
      await tap(tester, find.byKey(const ValueKey('dialog-close')));
    }
    walk.expectNothing();
  });

  testWidgets('every control of the screens behind Settings can be pressed', (tester) async {
    // The gateway: its models screens have "Models in use" too.
    await connect(tester);
    tester.view.physicalSize = _tall;
    await settle(tester);
    final walk = _Walk(tester);
    await openSettings(tester, 'providers');
    final shown = [
      for (final tab in settingsTabs)
        if (find.byKey(ValueKey('tab-${tab.id}')).evaluate().isNotEmpty) tab.id,
    ];
    for (final tab in shown) {
      await openSettings(tester, tab);
      await walk.open('gateway settings $tab');
    }
    await openSettings(tester, 'models');
    await tap(tester, find.byKey(const ValueKey('roles-open')));
    walk.at('roles-continue', 'the roles');
    await walk.open('the roles');
    await tap(tester, find.byKey(const ValueKey('choose-models-cloudflare-gateway')));
    walk.at('inuse-screen-cloudflare-gateway', 'models in use');
    await walk.open('models in use');
    await tap(tester, find.byKey(const ValueKey('screen-back')));
    await tap(tester, find.byKey(const ValueKey('tune-smart')));
    expect(find.byKey(const ValueKey('roles-continue')), findsNothing, reason: 'fine-tune');
    await walk.open('fine-tune');
    await tap(tester, find.byKey(const ValueKey('screen-close')));
    // Every model of every provider, from the chat's model menu.
    await _press(tester, RegExp('^Model:'));
    await _press(tester, RegExp('^All models'));
    walk.at('pick-screen', 'all models');
    walk.expectNothing();
  });

  testWidgets('from the start screen to an answer by semantics actions alone', (tester) async {
    final h = await harness(tester, googleKey: false);
    final gemini = ScriptedGemini();
    final app = await pumpApp(tester, h, size: _tall, modelClient: gemini.client);
    await _press(tester, 'Google AI');
    await _press(tester, 'Show');
    await _write(tester, fakeKey);
    await _press(tester, 'Connect');
    await _press(tester, 'Start chatting');
    expect(app.screens, isEmpty);
    await _write(tester, 'What is the capital of France?');
    await _press(tester, 'Send');
    // Asked once before the first message to Google: the dialog's own button.
    await _press(tester, 'Continue');
    for (var i = 0; i < 100 && chatOf(tester).controller.value.isRunning; i++) {
      await settle(tester);
    }
    await settle(tester);
    expect(gemini.calls, isNotEmpty);
    expect(find.textContaining('Paris', findRichText: true), findsWidgets);
  });

  testWidgets('radios and checkboxes say their state and take a screen reader\'s press', (
    tester,
  ) async {
    final h = await harness(tester);
    await pumpApp(tester, h, size: _tall, saveBackup: (_, _) async => true);

    // A radio: "When I ask for a picture".
    await openSettings(tester, 'images');
    SemanticsNode node(String label) => find.semantics.byLabel(label).evaluate().single;
    expect(
      node('Always draw'),
      isSemantics(
        hasCheckedState: true,
        isChecked: false,
        isInMutuallyExclusiveGroup: true,
        hasTapAction: true,
      ),
    );
    await _press(tester, 'Always draw');
    expect(node('Always draw'), isSemantics(isChecked: true));
    expect(node('Ask me'), isSemantics(isChecked: false));

    // A checkbox: the backup's "Include files".
    await openSettings(tester, 'app');
    await tap(tester, find.byKey(const ValueKey('backup-open')));
    final before = node('Include files').flagsCollection.isChecked;
    expect(before, isNot(CheckedState.none));
    expect(node('Include files'), isSemantics(hasEnabledState: true, isEnabled: true));
    await _press(tester, 'Include files');
    expect(node('Include files').flagsCollection.isChecked, isNot(before));
  });
}
