// The App Store screenshots, taken from the app itself on the device it runs on (the iOS / iPadOS
// simulators and macOS: `.github/workflows/store-screenshots.yml`). It starts the app as `main`
// does (`runAgentApp`: the platform's engines, database, models on this device), with fake keys
// in a vault in memory, and walks it through five scenes by its real code paths. The model is
// scripted (`store_scripted.dart`) on 127.0.0.1, and every request to a provider goes there
// (`store_loopback.dart`): nothing leaves the device.
//
// At each scene the test asks the capture server for a picture: `--dart-define=SHOT_URL=<url>`
// (the workflow's, on loopback). It POSTs the app's own frame as a PNG (at SHOT_RATIO, the
// device's pixel ratio by default) and waits while the server takes the system's screenshot
// (`xcrun simctl io ... screenshot`: the status bar included). Without SHOT_URL the frames are
// written to SHOT_DIR (a local run on Linux, for working on the scenes).
//
// Not part of `flutter test` (that runs test/ only). Build with `--dart-define=STORE=true`.

import 'dart:io';
import 'dart:ui' as ui;

import 'package:dudko_agent_app/main.dart' show runAgentApp;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show MemoryVaultForTests;
import 'package:flutter/rendering.dart' show OffsetLayer;
import 'package:flutter/widgets.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

import 'store_loopback.dart';
import 'store_scripted.dart';

const _shotUrl = String.fromEnvironment('SHOT_URL');
const _shotDir = String.fromEnvironment('SHOT_DIR');
const _shotRatio = String.fromEnvironment('SHOT_RATIO');

/// Shaped like the keys, made here: no real credential.
const _googleKey = 'AIzaDEMO-not-a-real-key-0000000000000';
const _openAiKey = 'sk-demo-not-a-real-key-000000000000000000';

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  binding.framePolicy = LiveTestWidgetsFlutterBindingFramePolicy.fullyLive;

  testWidgets('store screenshots', (tester) async {
    final models = ScriptedModels(await _coverPicture());
    await models.start();
    HttpOverrides.global = LoopbackOverrides(models.port);
    addTearDown(models.close);
    final s = _Scenes(tester, models);
    try {
      await runAgentApp(
        vault: MemoryVaultForTests(),
        databaseName: 'store-shots-${DateTime.now().microsecondsSinceEpoch}.db',
        options: const {'theme': 'dark', 'lang': 'en'},
      );
      await s.run();
    } catch (e) {
      await s.dump('failure');
      debugPrint('STORE-LOG ${models.log.join('\n')}');
      rethrow;
    }
  }, timeout: const Timeout(Duration(minutes: 15)));
}

class _Scenes {
  _Scenes(this.t, this.models);
  final WidgetTester t;
  final ScriptedModels models;

  Future<void> run() async {
    await waitFor(find.text('Google AI'));
    await dump('start');
    await tap(find.text('Google AI'));
    await dump('connect');
  }

  // --- helpers --------------------------------------------------------------------------

  Future<void> pumpFor(Duration d) async {
    final end = DateTime.now().add(d);
    while (DateTime.now().isBefore(end)) {
      await t.pump(const Duration(milliseconds: 50));
    }
  }

  Future<void> waitFor(Finder f, {Duration timeout = const Duration(seconds: 60)}) async {
    final end = DateTime.now().add(timeout);
    while (f.evaluate().isEmpty) {
      if (DateTime.now().isAfter(end)) throw TestFailure('Not found in $timeout: $f');
      await t.pump(const Duration(milliseconds: 100));
    }
    await t.pump(const Duration(milliseconds: 100));
  }

  Future<void> waitGone(Finder f, {Duration timeout = const Duration(seconds: 90)}) async {
    final end = DateTime.now().add(timeout);
    while (f.evaluate().isNotEmpty) {
      if (DateTime.now().isAfter(end)) throw TestFailure('Still there after $timeout: $f');
      await t.pump(const Duration(milliseconds: 100));
    }
  }

  Future<void> tap(Finder f) async {
    await waitFor(f);
    await t.ensureVisible(f.first);
    await t.pump(const Duration(milliseconds: 300));
    await t.tap(f.first, warnIfMissed: false);
    await pumpFor(const Duration(milliseconds: 600));
  }

  /// The visible words, for working on a scene.
  Future<void> dump(String tag) async {
    final words = <String>[];
    for (final e in find.byType(RichText).evaluate()) {
      final w = e.widget as RichText;
      final s = w.text.toPlainText().replaceAll('\n', ' ').trim();
      if (s.isNotEmpty && s.length < 140) words.add(s);
    }
    debugPrint('== $tag\n${words.join(' | ')}');
    await shot('x-$tag');
  }

  /// The keyboard away, the frame still, then the picture.
  Future<void> shot(String name) async {
    FocusManager.instance.primaryFocus?.unfocus();
    await SystemChannels.textInput.invokeMethod<void>('TextInput.hide');
    await pumpFor(const Duration(milliseconds: 1500));
    final view = t.binding.renderViews.first;
    final ratio = double.tryParse(_shotRatio) ?? t.view.devicePixelRatio;
    final layer = view.debugLayer! as OffsetLayer;
    final size = view.size;
    final image = await layer.toImage(Offset.zero & size, pixelRatio: ratio);
    final png = (await image.toByteData(format: ui.ImageByteFormat.png))!.buffer.asUint8List();
    image.dispose();
    if (_shotUrl.isNotEmpty) {
      final c = HttpClient();
      try {
        final req = await c.postUrl(Uri.parse('$_shotUrl?name=${Uri.encodeQueryComponent(name)}'));
        req.headers.contentType = ContentType('image', 'png');
        req.add(png);
        final res = await req.close();
        await res.drain<void>();
        if (res.statusCode != 200) {
          throw TestFailure('The capture server answered ${res.statusCode}');
        }
      } finally {
        c.close();
      }
    } else {
      final dir = Directory(
        _shotDir.isEmpty ? '${Directory.systemTemp.path}/store-shots' : _shotDir,
      )..createSync(recursive: true);
      File('${dir.path}/$name.png').writeAsBytesSync(png);
    }
    debugPrint('STORE-SHOT $name');
  }
}

/// The picture the image model "makes": peaks at sunrise over a small lake, drawn here.
Future<Uint8List> _coverPicture() async {
  const w = 1024.0, h = 768.0;
  final rec = ui.PictureRecorder();
  final c = Canvas(rec);
  c.drawRect(
    const Rect.fromLTWH(0, 0, w, h),
    Paint()
      ..shader = ui.Gradient.linear(
        const Offset(0, 0),
        const Offset(0, h * .62),
        const [Color(0xFF3B4B8C), Color(0xFFB36A8E), Color(0xFFF2B27A)],
        const [0, .55, 1],
      ),
  );
  c.drawCircle(const Offset(w * .68, h * .5), 70, Paint()..color = const Color(0xFFFFE2A8));
  Path peaks(List<Offset> pts) {
    final p = Path()..moveTo(0, h * .66);
    for (final o in pts) {
      p.lineTo(o.dx, o.dy);
    }
    return p
      ..lineTo(w, h * .66)
      ..close();
  }

  c.drawPath(
    peaks(const [
      Offset(120, 300),
      Offset(230, 390),
      Offset(380, 200),
      Offset(520, 380),
      Offset(640, 270),
      Offset(800, 400),
      Offset(900, 290),
    ]),
    Paint()..color = const Color(0xFF6B5B8E),
  );
  c.drawPath(
    peaks(const [Offset(200, 420), Offset(470, 300), Offset(700, 450), Offset(860, 380)]),
    Paint()..color = const Color(0xFF473F6E),
  );
  for (final (x, y) in const [(380.0, 200.0), (640.0, 270.0), (900.0, 290.0)]) {
    c.drawPath(
      Path()
        ..moveTo(x, y)
        ..lineTo(x - 28, y + 34)
        ..lineTo(x + 26, y + 32)
        ..close(),
      Paint()..color = const Color(0xFFF4F1FA),
    );
  }
  c.drawRect(
    const Rect.fromLTWH(0, h * .66, w, h * .34),
    Paint()
      ..shader = ui.Gradient.linear(const Offset(0, h * .66), const Offset(0, h), const [
        Color(0xFF5E7FB0),
        Color(0xFF2C3D6B),
      ]),
  );
  for (final x in const [90.0, 150.0, 930.0]) {
    c.drawPath(
      Path()
        ..moveTo(x, h * .58)
        ..lineTo(x - 22, h * .68)
        ..lineTo(x + 22, h * .68)
        ..close(),
      Paint()..color = const Color(0xFF1F2A44),
    );
  }
  final img = await rec.endRecording().toImage(w.toInt(), h.toInt());
  final data = await img.toByteData(format: ui.ImageByteFormat.png);
  img.dispose();
  return data!.buffer.asUint8List();
}
