// Every screen that once did not fit, on small screens and in large text: nothing overflows,
// what a dialog asks can be answered, and the field being typed in stays above the keyboard.

import 'dart:io';

import 'package:dudko_agent_app/app/controls.dart';
import 'package:dudko_agent_app/app/screens.dart';
import 'package:dudko_agent_app/storage/update_screen.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'demo_app_test.dart' show chatOf, harness, openSettings, pumpApp, settle, tap;

final _keyboard = {Size(320, 568): 250.0, Size(568, 320): 160.0, Size(768, 1024): 300.0};

Finder _key(String key) => find.byKey(ValueKey(key));

/// The SDK's Roboto: the test font's square letters are twice as wide as any a person sees.
Future<void> _realLetters() async {
  final root = Platform.environment['FLUTTER_ROOT'];
  if (root == null) return;
  // Under the names the theme asks for.
  for (final family in ['Roboto', 'Segoe UI']) {
    final loader = FontLoader(family);
    for (final weight in ['Regular', 'Medium', 'Bold']) {
      final file = File('$root/bin/cache/artifacts/material_fonts/Roboto-$weight.ttf');
      loader.addFont(Future.value(ByteData.sublistView(file.readAsBytesSync())));
    }
    await loader.load();
  }
}

void main() {
  setUpAll(_realLetters);
  for (final (lang, scale) in const [('de', 1.0), ('ru', 2.0)]) {
    for (final MapEntry(key: size, value: keyboard) in _keyboard.entries) {
      testWidgets('screens fit ${size.width.round()}x${size.height.round()}, text x$scale', (
        tester,
      ) async {
        tester.platformDispatcher.textScaleFactorTestValue = scale;
        addTearDown(tester.platformDispatcher.clearAllTestValues);
        final h = await harness(tester);
        // A second provider, so that each model in use names its own.
        await tester.runAsync(
          () => h.keys.saveKey(ref: 'openai', providerType: 'openai', apiKey: 'test-openai-0000'),
        );
        await pumpApp(tester, h, size: size, options: {'lang': lang});

        void fits(String screen) => expect(tester.takeException(), isNull, reason: screen);

        // Every button of the dialog can be brought on screen.
        Future<void> answerable(String dialog) async {
          fits(dialog);
          final buttons = find.descendant(
            of: _key(dialog),
            matching: find.byWidgetPredicate((w) => w is AppButton || w is ChatButton),
          );
          expect(buttons, findsAtLeast(2), reason: dialog);
          final screen = Offset.zero & size;
          for (var i = 0; i < buttons.evaluate().length; i++) {
            await tester.ensureVisible(buttons.at(i));
            await tester.pump();
            final rect = tester.getRect(buttons.at(i));
            expect(screen.expandToInclude(rect), screen, reason: '$dialog: $rect');
          }
          Navigator.of(tester.element(_key(dialog))).pop(false);
          await settle(tester);
        }

        Future<void> keyboardUp(bool up) async {
          tester.view.viewInsets = FakeViewPadding(bottom: up ? keyboard : 0);
          await settle(tester);
        }

        // The field that has the focus is whole above the keyboard.
        void typingIn(Finder field, String reason) {
          final rect = tester.getRect(field);
          final shown = Offset.zero & Size(size.width, size.height - keyboard);
          expect(shown.expandToInclude(rect), shown, reason: '$reason: $rect in $shown');
        }

        fits('chat');

        // Files: the question before all of them go.
        await tester.runAsync(() => chatOf(tester).files!.write('a/b/c/d/e/f/g/h/i/j.txt', 'x'));
        await settle(tester);
        await tap(tester, _key('files-open'));
        fits('files');
        await tap(tester, _key('files-more'));
        await tap(tester, _key('files-delete-all-item'));
        await answerable('files-delete-all');
        await tester.pumpWidget(const SizedBox());
        await pumpApp(tester, h, size: size, options: {'lang': lang});

        for (final tab in settingsTabs) {
          await openSettings(tester, tab.id);
          fits('settings ${tab.id}');
        }

        // The sites that may be read: no part of a name broken beside its button.
        await openSettings(tester, 'tools');
        for (final site in ['en.wikipedia.org', 'api.github.com']) {
          final name = tester.renderObject<RenderParagraph>(
            find.descendant(of: _key('site-$site'), matching: find.byType(RichText)).first,
          );
          final shown = name.text.toPlainText(includeSemanticsLabels: false);
          for (final part in RegExp(r'[^.\u200b]+').allMatches(shown)) {
            final lines = name.getBoxesForSelection(
              TextSelection(baseOffset: part.start, extentOffset: part.end),
            );
            expect(lines.map((box) => box.top).toSet(), hasLength(1), reason: '$site: ${part[0]}');
          }
        }

        // The models in use: no name broken inside a word beside its provider.
        await openSettings(tester, 'models');
        for (final tier in ['smart', 'medium', 'cheap']) {
          final row = _key('pick-$tier');
          expect(find.descendant(of: row, matching: find.byType(AppBadge)), findsOneWidget);
          final name = tester.renderObject<RenderParagraph>(
            find.descendant(of: row, matching: find.byType(RichText)).at(1),
          );
          expect(
            name.size.width,
            greaterThanOrEqualTo(name.getMinIntrinsicWidth(double.infinity) - 0.5),
            reason: '$tier: ${name.text.toPlainText()}',
          );
        }

        // An MCP server's form, typed in with the keyboard up.
        await openSettings(tester, 'mcp');
        await tap(tester, _key('mcp-add-open'));
        fits('mcp form');
        final fields = find.byType(EditableText);
        for (final i in [0, 1]) {
          await keyboardUp(false);
          await tester.ensureVisible(fields.at(i));
          await tester.pump();
          await tester.showKeyboard(fields.at(i));
          await keyboardUp(true);
          fits('mcp form with the keyboard');
          typingIn(fields.at(i), 'mcp field $i');
        }
        FocusManager.instance.primaryFocus?.unfocus();
        await keyboardUp(false);

        // What deletes everything.
        await openSettings(tester, 'app');
        await tap(tester, _key('delete-all'));
        await answerable('confirm-dialog');

        // Connecting a server of one's own: a long title.
        await openSettings(tester, 'providers');
        await tap(tester, _key('connect-add-server'));
        fits('connect a server');

        // Choosing among all models, with the keyboard up.
        await tap(tester, _key('screen-close'));
        await tap(tester, _key('model-chip'));
        await tap(tester, _key('model-option-all'));
        await keyboardUp(true);
        fits('all models with the keyboard');
        await keyboardUp(false);

        await tester.pumpWidget(
          StorageUpdateScreen(progress: ValueNotifier(0.4), waiting: ValueNotifier(true)),
        );
        await tester.pump();
        fits('storage update');

        await tester.pumpWidget(const SizedBox());
        await tester.pump(const Duration(seconds: 30));
      });
    }
  }
}
