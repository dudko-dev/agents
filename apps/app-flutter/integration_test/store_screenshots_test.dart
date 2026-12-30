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
import 'package:dudko_agent_app/storage/start_io.dart' show StorageFiles;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart'
    show AgentComposer, MemoryVaultForTests;

import 'package:material_ui/material_ui.dart' show PopupMenuItem;
import 'package:flutter/rendering.dart' show OffsetLayer;
import 'package:flutter/scheduler.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:path_provider/path_provider.dart';

import 'store_loopback.dart';
import 'store_scripted.dart';

const _shotUrl = String.fromEnvironment('SHOT_URL');
const _shotDir = String.fromEnvironment('SHOT_DIR');
const _shotRatio = String.fromEnvironment('SHOT_RATIO');

/// The view's size in points, `WxH` (the macOS runner's display is too small for a 1440 x 900
/// window: the app is laid out at this size through the test's view and drawn from its frames).
const _shotSize = String.fromEnvironment('SHOT_SIZE');

/// Where a local run writes its frames and its log.
Directory get _localDir =>
    Directory(_shotDir.isEmpty ? '${Directory.systemTemp.path}/store-shots' : _shotDir)
      ..createSync(recursive: true);

/// Shaped like the keys, made here: no real credential.
const _googleKey = 'AIzaDEMO-not-a-real-key-0000000000000';
const _openAiKey = 'sk-demo-not-a-real-key-000000000000000000';

/// What a run leaves in the app's support directory: its database (the old file and the new
/// store, with the blobs and what is beside them) - removed at the end, so that a run on a device
/// does not pile up files.
Future<void> _removeDatabase(String name) async {
  final dir = (await getApplicationSupportDirectory()).path;
  final files = StorageFiles(dir, name);
  for (final path in [
    '${files.old}.migrate.lock',
    '${files.old}.migrate.owner',
    files.oldTemp,
    files.old,
    ...files.newFiles,
    files.blobs,
  ]) {
    try {
      final type = await FileSystemEntity.type(path);
      if (type == FileSystemEntityType.directory) {
        await Directory(path).delete(recursive: true);
      } else if (type != FileSystemEntityType.notFound) {
        await File(path).delete();
      }
    } catch (_) {
      // A file the system still holds: left, it is a few kilobytes of a test database.
    }
  }
}

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  // The app draws its own frames, as it does outside a test: the test only waits and taps.
  binding.framePolicy = LiveTestWidgetsFlutterBindingFramePolicy.fullyLive;

  if (_shotUrl.isEmpty) {
    // A local run: the app's output goes nowhere a desktop test shows, so into a file.
    final log = File('${_localDir.path}/log.txt')..writeAsStringSync('');
    debugPrint = (String? message, {int? wrapWidth}) =>
        log.writeAsStringSync('$message\n', mode: FileMode.append, flush: true);
  }

  testWidgets('store screenshots', (tester) async {
    final models = ScriptedModels(await _coverPicture());
    await models.start();
    HttpOverrides.global = LoopbackOverrides(models.port);
    addTearDown(models.close);
    final s = _Scenes(tester, models);
    final size = _shotSize.split('x').map(double.tryParse).toList();
    if (size.length == 2 && size[0] != null && size[1] != null) {
      final ratio = double.tryParse(_shotRatio) ?? 2;
      tester.view.devicePixelRatio = ratio;
      tester.view.physicalSize = Size(size[0]! * ratio, size[1]! * ratio);
      addTearDown(tester.view.reset);
    }
    final database = 'store-shots-${DateTime.now().microsecondsSinceEpoch}.db';
    addTearDown(() => _removeDatabase(database));
    try {
      await runAgentApp(
        vault: MemoryVaultForTests(),
        mcpVault: MemoryVaultForTests(),
        databaseName: database,
        options: const {'theme': 'dark', 'lang': 'en'},
      );
      await s.run();
    } catch (e, st) {
      debugPrint('STORE-FAIL $e\n$st');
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
    // Disposed before the test ends (a tear-down runs after the test's own checks).
    final semantics = t.ensureSemantics();
    try {
      await _scenes();
    } finally {
      semantics.dispose();
    }
  }

  Future<void> _scenes() async {
    await waitFor(find.text('Google AI'));
    await tap(find.text('Google AI'));
    await typeInto(find.byType(EditableText).first, _googleKey);
    await tap(find.text('Connect').last);
    await waitFor(find.text('Start chatting'), timeout: const Duration(seconds: 60));
    await dump('connected');
    await tap(find.text('Start chatting').last);
    await dump('chat-empty');
    await send(tripRequest);
    await waitFor(find.text('Continue'));
    await shot('05-consent');
    await tap(find.text('Continue'));
    await waitFor(find.text('Always allow'));
    await dump('approval');
    await tap(find.text('Always allow').first);
    await waitIdle();
    await tap(find.textContaining(RegExp(r'^3 steps · ')));
    await pumpFor(const Duration(seconds: 2));
    await toTop(find.textContaining(RegExp(r'^3 steps · ')));
    await shot('01-chat-plan');

    await send(pictureRequest);
    await allowIfAsked();
    await waitIdle();
    await tap(find.bySemanticsLabel('Show files'));
    await tap(find.textContaining('/media/image').first);
    await pumpFor(const Duration(seconds: 2));
    await shot('02-files-picture');
    final closePreview = find.bySemanticsLabel(RegExp('^Close'));
    while (found(closePreview)) {
      await tap(closePreview.last);
    }

    await tap(find.bySemanticsLabel('Settings'));
    await dump('settings');
    await tap(find.text('Connect').at(1));
    await dump('openai-connect');
    await typeInto(find.byType(EditableText).last, _openAiKey);
    await tap(find.text('Connect').last);
    await waitFor(find.text('Start chatting'));
    await dump('openai-connected');
    await tap(find.bySemanticsLabel('Back').last);
    await tap(find.text('Models').first);
    await reveal(find.text('Providers').first, 0);
    await shot('03-settings-models');

    await tap(find.text('Memory').first);
    // By key: the label above the box carries the same words.
    final provider = find.byKey(const ValueKey('semantic-provider'));
    await reveal(provider, 0.3);
    await tap(provider);
    await dump('memory-provider');
    await tap(find.text('On this device').last);
    final deviceModel = find.byKey(const ValueKey('semantic-device-model'));
    await tap(deviceModel);
    await dump('memory-device-model');
    await tap(find.byType(PopupMenuItem<String>).last);
    // The model picked: what it is, its size and licence, and the download only on a click.
    await reveal(find.byKey(const ValueKey('semantic-pending')), 0.7);
    await pumpFor(const Duration(seconds: 1));
    await shot('04-on-device-model');
  }

  /// An approval card, if the run asks: Always allow.
  Future<void> allowIfAsked() async {
    final end = DateTime.now().add(const Duration(seconds: 20));
    while (DateTime.now().isBefore(end)) {
      if (found(find.text('Always allow'))) {
        await tap(find.text('Always allow').first);
        return;
      }
      if (found(find.bySemanticsLabel('Send'))) return;
      await _idle(const Duration(milliseconds: 200));
    }
  }

  /// Scrolls [f] into view, [alignment] 0 at the top, 1 at the bottom.
  Future<void> reveal(Finder f, double alignment) async {
    await waitFor(f);
    await Scrollable.ensureVisible(
      f.evaluate().first,
      alignment: alignment,
      duration: const Duration(milliseconds: 300),
    );
    await pumpFor(const Duration(milliseconds: 800));
  }

  /// Scrolls the list that holds [inside] to its first item (the transcript builds lazily, so
  /// an item scrolled away may not be in the tree to reveal).
  Future<void> toTop(Finder inside) async {
    await waitFor(inside);
    final position = find
        .ancestor(of: inside.first, matching: find.byType(Scrollable))
        .evaluate()
        .map((e) => (e as StatefulElement).state as ScrollableState)
        .firstWhere((s) => s.position.axis == Axis.vertical)
        .position;
    final reversed = position.axisDirection == AxisDirection.up;
    // A lazy list learns its extent as it builds: jump until the end stays put.
    for (var i = 0; i < 6; i++) {
      position.jumpTo(reversed ? position.maxScrollExtent : position.minScrollExtent);
      await pumpFor(const Duration(milliseconds: 300));
    }
    await pumpFor(const Duration(milliseconds: 800));
  }

  /// The composer: the words typed, then Send.
  Future<void> send(String text) async {
    final field = find.descendant(
      of: find.byType(AgentComposer),
      matching: find.byType(EditableText),
    );
    await typeInto(field, text);
    await tap(find.bySemanticsLabel('Send'));
  }

  /// A run ended: Send is back.
  Future<void> waitIdle() async {
    await pumpFor(const Duration(seconds: 1));
    await waitFor(find.bySemanticsLabel('Send'), timeout: const Duration(seconds: 120));
    await pumpFor(const Duration(seconds: 2));
  }

  Future<void> typeInto(Finder f, String text) async {
    await tap(f);
    await t.enterText(f, text);
    await pumpFor(const Duration(milliseconds: 400));
  }

  // --- helpers --------------------------------------------------------------------------

  /// Waits [d] while the app runs and draws (a forced frame, in case nothing asked for one).
  Future<void> _idle(Duration d) async {
    SchedulerBinding.instance.scheduleForcedFrame();
    await Future<void>.delayed(d);
  }

  Future<void> pumpFor(Duration d) async {
    final end = DateTime.now().add(d);
    while (DateTime.now().isBefore(end)) {
      await _idle(const Duration(milliseconds: 100));
    }
  }

  /// Whether [f] finds anything (a `.first` / `.last` / `.at` of nothing throws instead).
  bool found(Finder f) {
    try {
      return f.evaluate().isNotEmpty;
    } on StateError {
      return false;
    } on RangeError {
      return false;
    }
  }

  Future<void> waitFor(Finder f, {Duration timeout = const Duration(seconds: 60)}) async {
    final end = DateTime.now().add(timeout);
    while (!found(f)) {
      if (DateTime.now().isAfter(end)) {
        throw TestFailure('Not found in $timeout: ${f.describeMatch(Plurality.zero)}');
      }
      await _idle(const Duration(milliseconds: 100));
    }
    await _idle(const Duration(milliseconds: 100));
  }

  Future<void> tap(Finder f) async {
    await waitFor(f);
    await t.ensureVisible(f.first);
    await _idle(const Duration(milliseconds: 300));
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
    // The root layer is in physical pixels (it scales the logical tree by the view's ratio).
    final dpr = t.view.devicePixelRatio;
    final image = await layer.toImage(Offset.zero & (size * dpr), pixelRatio: ratio / dpr);
    final png = (await image.toByteData(format: ui.ImageByteFormat.png))!.buffer.asUint8List();
    image.dispose();
    if (_shotUrl.isNotEmpty) {
      final c = HttpClient();
      try {
        final req = await c.postUrl(Uri.parse('$_shotUrl?name=${Uri.encodeQueryComponent(name)}'));
        // A length, not chunks: the capture server reads exactly content-length bytes.
        req.contentLength = png.length;
        req.persistentConnection = false;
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
      File('${_localDir.path}/$name.png').writeAsBytesSync(png);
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
