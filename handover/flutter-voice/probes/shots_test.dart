import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/voice_screen.dart';
import 'helpers/voice_rig.dart';

const out = 'voice-ui-shots';
Future<void> fonts() async {
  final names = {'Inter', AgentChatTheme.resolve().font.family ?? 'Inter'};
  for (final n in names) {
    final l = FontLoader(n);
    for (final w in ['Regular', 'Medium', 'SemiBold', 'Bold', 'Italic']) {
      l.addFont(
        Future.value(
          ByteData.sublistView(
            File('/usr/share/fonts/opentype/inter/Inter-$w.otf').readAsBytesSync(),
          ),
        ),
      );
    }
    await l.load();
  }
  final m = FontLoader(AgentChatTheme.resolve().mono.family ?? 'monospace');
  m.addFont(
    Future.value(
      ByteData.sublistView(
        File('/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf').readAsBytesSync(),
      ),
    ),
  );
  await m.load();
}

void main() {
  setUpAll(fonts);
  Future<void> shot(WidgetTester t, String name) async {
    await t.runAsync(() async {
      final layer = t.binding.renderViews.first.debugLayer! as OffsetLayer;
      final img = await layer.toImage(Offset.zero & t.view.physicalSize);
      final b = await img.toByteData(format: ui.ImageByteFormat.png);
      File('$out/$name.png')
        ..createSync(recursive: true)
        ..writeAsBytesSync(b!.buffer.asUint8List());
    });
  }

  final only = Platform.environment['ONLY'];
  for (final (w, h) in [
    (390.0, 844.0),
    (320.0, 568.0),
    (844.0, 390.0),
    (568.0, 320.0),
    (1100.0, 700.0),
  ]) {
    for (final b in [Brightness.light, Brightness.dark]) {
      if (b == Brightness.dark && w != 390 && w != 1100) continue;
      for (final e in voiceStates.entries) {
        final name = '${e.key.replaceAll(' ', '-')}-${w.round()}x${h.round()}-${b.name}';
        if (only != null && !RegExp(only).hasMatch(name)) continue;
        testWidgets(name, (t) async {
          final r = VoiceRig(t, start: e.value);
          await r.pump(size: Size(w, h), brightness: b);
          expect(t.takeException(), isNull);
          await shot(t, name);
        });
      }
      final name = 'dialog-${w.round()}x${h.round()}-${b.name}';
      if (only != null && !RegExp(only).hasMatch(name)) continue;
      testWidgets(name, (t) async {
        final r = VoiceRig(t, options: voiceFull);
        await r.pump(size: Size(w, h), brightness: b);
        await r.tap(voiceKey('entry'));
        expect(t.takeException(), isNull);
        await shot(t, name);
      });
    }
  }
  for (final (w,h,sc,tag) in [(390.0,844.0,1.0,'en'),(320.0,568.0,2.0,'de'),(320.0,568.0,1.0,'ar'),(1100.0,700.0,1.0,'ru')]) {
    final name='extra-text-card-${w.round()}-x$sc-$tag';
    testWidgets(name, (t) async {
      final r = VoiceRig(t, start: voiceOn(approval: voiceRequest));
      await r.pump(size: Size(w,h), scale: sc, locale: tag=='ar'?'en':tag, direction: tag=='ar'?TextDirection.rtl:null);
      await r.tap(named(r.labels.t('voice.text')).first);
      await shot(t, name);
    });
    testWidgets('$name d', (t) async {
      final r = VoiceRig(t, options: voiceFull);
      await r.pump(size: Size(w,h), scale: sc, locale: tag=='ar'?'en':tag, direction: tag=='ar'?TextDirection.rtl:null);
      await r.tap(voiceKey('entry'));
      await shot(t, 'extra-dialog-${w.round()}-x$sc-$tag');
      await r.tap(voiceKey('cancel'));
      await r.show(voiceStates['speaking']!);
      await shot(t, 'extra-screen-${w.round()}-x$sc-$tag');
      showModalBottomSheet<void>(context: t.element(find.byType(AgentChat)), builder: (_) => const SizedBox(height: 300, child: Center(child: Text('A sheet'))));
      await r.settle();
      await shot(t, 'extra-sheet-${w.round()}-x$sc-$tag');
      await r.show(voiceFailed);
    });
  }
}
