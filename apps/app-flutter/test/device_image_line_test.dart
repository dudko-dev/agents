// A picture made ON THIS DEVICE as the chat shows it (the app's `DeviceImageLine`): the pipeline
// reports the model loading and then each of its steps; the chat draws a line above the composer
// while a picture is made - "Loading <model> on this device…", then "Making the picture on this
// device: N%" with a bar - and its Stop stops that picture only (the tool says it was stopped, in
// the app's words); nothing once the picture is made. At 320 px, nothing overflows.

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/ondevice/parts.dart';
import 'package:dudko_agent_app/pictures/device_image_line.dart';
import 'package:dudko_agent_app/pictures/lcm.dart';
import 'package:dudko_agent_app/pictures/picture_catalog.dart';
import 'package:dudko_agent_app/pictures/pictures.dart';
import 'package:dudko_agent_app/search/device/catalog.dart';
import 'package:dudko_agent_app/search/device/download.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_app/speech/asr.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show AgentChatTheme;
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast_memory.dart' hide Finder;

import 'demo_app_test.dart' show harness, pumpApp, settle;

class _Store implements ModelFileStore {
  _Store() {
    for (final f in lcmDreamshaper.files) {
      files[fileUrl(lcmDreamshaper, f)] = f.bytes;
    }
  }
  final files = <String, int>{};
  @override
  Future<int?> sizeOf(String url) async => files[url];
  @override
  Future<ModelFileSink> create(String url) => throw StateError('no download here');
  @override
  Future<List<String>> keys() async => files.keys.toList();
  @override
  Future<void> delete(String url) async => files.remove(url);
}

/// The model's sessions, each part held until the test lets it go.
class _Runtime extends PartsRuntime {
  final loaded = Completer<void>();
  Completer<void> step = Completer<void>();
  final asked = <String>[];
  var closed = 0;

  /// A UNet step is waiting for [step].
  var waiting = false;

  /// The UNet steps let go so far.
  var passed = 0;

  /// Lets the waiting step go, once one waits.
  Future<void> next() async {
    while (!waiting) {
      await Future<void>.delayed(const Duration(milliseconds: 1));
    }
    final want = passed + 1;
    step.complete();
    while (passed < want) {
      await Future<void>.delayed(const Duration(milliseconds: 1));
    }
  }

  @override
  Future<Map<String, Uint8List>> start() async {
    await loaded.future;
    return {
      lcmVocabPath: utf8.encode(jsonEncode({'a</w>': 320, 'fox</w>': 3240})),
      lcmMergesPath: utf8.encode('#version: 0.2\n'),
    };
  }

  @override
  Future<Map<String, SttTensor>> run(
    String part,
    Map<String, SttFeed> feeds, {
    List<String> fetch = const [],
    Map<String, String> keep = const {},
  }) async {
    asked.add(part);
    if (part == 'unet') {
      waiting = true;
      await step.future;
      waiting = false;
      passed++;
      if (closed > 0) throw const PartsError('failed');
      step = Completer<void>();
    }
    return switch (part) {
      'text' => {
        'last_hidden_state': SttTensor('float32', [1, 77, 2], Float32List(154)),
      },
      'unet' => {
        'out_sample': SttTensor('float32', [1, 4, 64, 64], Float32List(4 * 64 * 64)),
      },
      _ => {
        'sample': SttTensor('float32', [1, 3, 8, 8], Float32List(3 * 64)),
      },
    };
  }

  @override
  Future<void> clear() async {}

  @override
  void close() => closed++;
}

DevicePicturesController _pictures(_Runtime runtime) => DevicePicturesController(
  store: () async => _Store(),
  fetch: (_, _) => throw StateError('nothing is fetched here'),
  runtimeOf: (_, _) => runtime,
  random: math.Random(1).nextDouble,
);

/// Pictures for the record (DEMO_RENDERS_DIR names where they go; else none): Roboto from the
/// Flutter SDK's cache instead of the test font's boxes, as `renders_test.dart` has it.
final _renders = Platform.environment['DEMO_RENDERS_DIR'] ?? '';

Future<void> _loadFonts() async {
  final root = Platform.environment['FLUTTER_ROOT'] ?? '/opt/flutter';
  final dir = '$root/bin/cache/artifacts/material_fonts';
  final t = AgentChatTheme.resolve();
  for (final family in {'Roboto', t.font.family ?? 'Roboto', t.mono.family ?? 'monospace'}) {
    final loader = FontLoader(family);
    for (final face in ['Regular', 'Medium', 'Bold']) {
      loader.addFont(
        Future.value(ByteData.sublistView(File('$dir/Roboto-$face.ttf').readAsBytesSync())),
      );
    }
    await loader.load();
  }
}

Future<void> _render(WidgetTester tester, String name) async {
  if (_renders.isEmpty) return;
  final boundary = tester.renderObject<RenderRepaintBoundary>(find.byType(RepaintBoundary).first);
  await tester.runAsync(() async {
    final image = await boundary.toImage(pixelRatio: 2);
    final data = await image.toByteData(format: ui.ImageByteFormat.png);
    final file = File('$_renders/$name.png');
    await file.parent.create(recursive: true);
    await file.writeAsBytes(data!.buffer.asUint8List());
  });
}

void main() {
  setUpAll(() async {
    if (_renders.isNotEmpty) await _loadFonts();
  });

  group('the pipeline reports how far the picture is', () {
    test('loading, then each step and the decoder, in order and once each', () async {
      final runtime = _Runtime();
      final device = _pictures(runtime);
      await device.refresh();
      final seen = <(int, int)?>[];
      device.progress.addListener(() => seen.add(device.progress.value));
      final made = device.imageModel().generate(
        const ImageRequest(prompt: 'a fox'),
        AbortController().signal,
      );
      await pumpEventQueue();
      expect(seen, [(0, 0)]);
      runtime.loaded.complete();
      for (var i = 0; i < Lcm.steps; i++) {
        await runtime.next();
      }
      await made;
      expect(seen, [(0, 0), (0, 5), (1, 5), (2, 5), (3, 5), (4, 5), (5, 5), null]);
      device.dispose();
    });

    test('guard: its own Stop closes the runtime and is "stopped" - not a failure', () async {
      final runtime = _Runtime();
      final device = _pictures(runtime);
      await device.refresh();
      // Nothing made: nothing to stop.
      device.stopPicture();
      expect(runtime.closed, 0);
      final made = device.imageModel().generate(
        const ImageRequest(prompt: 'a fox'),
        AbortController().signal,
      );
      runtime.loaded.complete();
      await pumpEventQueue();
      expect(device.progress.value, (0, 5));
      device.stopPicture();
      expect(runtime.closed, 1);
      runtime.step.complete();
      await expectLater(
        made,
        throwsA(
          isA<DevicePictureError>()
              .having((e) => e.why, 'why', 'stopped')
              .having(
                (e) => e.toString(),
                'text',
                'picture failed: the person stopped the picture while it was made (do not make it '
                    'again unless asked) [device image stopped]',
              ),
        ),
      );
      expect(device.progress.value, isNull);
      device.dispose();
    });

    test('guard: stopped while the model loads - no step is run', () async {
      final runtime = _Runtime();
      final device = _pictures(runtime);
      await device.refresh();
      final made = device.imageModel().generate(
        const ImageRequest(prompt: 'a fox'),
        AbortController().signal,
      );
      await pumpEventQueue();
      device.stopPicture();
      runtime.loaded.complete();
      await expectLater(
        made,
        throwsA(isA<DevicePictureError>().having((e) => e.why, 'why', 'stopped')),
      );
      expect(runtime.asked, isEmpty);
      device.dispose();
    });
  });

  test('the words: the app\'s keys, the share rounded down', () {
    expect(deviceImageLineText((0, 0), 'LCM'), 'Loading LCM on this device…');
    expect(deviceImageLineText((0, 5), 'LCM'), 'Making the picture on this device: 0%');
    expect(deviceImageLineText((2, 5), 'LCM'), 'Making the picture on this device: 40%');
    expect(deviceImageLineText((5, 5), 'LCM'), 'Making the picture on this device: 100%');
  });

  testWidgets('the chat at 320 px: the line while a picture is made, its Stop, gone after', (
    tester,
  ) async {
    final h = await harness(tester);
    await tester.runAsync(
      () => StoreRef<String, Object?>.main()
          .record('settings')
          .put(h.db, DemoSettings({'imageGeneration': true, 'imageProvider': 'device'}).toStored()),
    );
    final runtime = _Runtime();
    final device = _pictures(runtime);
    addTearDown(device.dispose);
    await tester.runAsync(device.refresh);
    await pumpApp(tester, h, size: const Size(320, 700), pictureModel: DevicePictures.only(device));
    expect((h.config.media!.imageModel! as ImageModel).provider, 'device');
    final line = find.byKey(const ValueKey('device-image-progress'));
    expect(line, findsNothing);

    // The model loading: said, no bar yet.
    // Driven in the test's own time: each part of the pipeline let go by the test.
    Future<void> until(bool Function() done) async {
      for (var i = 0; i < 200 && !done(); i++) {
        await tester.pump();
      }
      expect(done(), isTrue);
      await tester.pump();
    }

    Object? error;
    final made = device
        .imageModel()
        .generate(const ImageRequest(prompt: 'a fox'), AbortController().signal)
        .then<Uint8List?>((png) => png, onError: (Object e) => (error = e, null).$2);
    await until(() => device.progress.value != null);
    expect(line, findsOneWidget);
    expect(
      find.descendant(of: line, matching: find.text('Loading LCM-Dreamshaper v7 on this device…')),
      findsOneWidget,
    );
    expect(find.byKey(const ValueKey('device-image-bar')), findsNothing);
    await _render(tester, 'chat-320-loading');

    // Two steps of five made: 40%, the bar two fifths full.
    runtime.loaded.complete();
    for (var i = 1; i <= 2; i++) {
      await until(() => runtime.waiting);
      runtime.step.complete();
      await until(() => runtime.passed == i);
    }
    await tester.pump();
    expect(device.progress.value, (2, 5));
    expect(
      find.descendant(of: line, matching: find.text('Making the picture on this device: 40%')),
      findsOneWidget,
    );
    final bar = tester.widget<FractionallySizedBox>(
      find.descendant(
        of: find.byKey(const ValueKey('device-image-bar')),
        matching: find.byType(FractionallySizedBox),
      ),
    );
    expect(bar.widthFactor, closeTo(0.4, 1e-9));
    // Inside the phone's width, and above the composer.
    final box = tester.getRect(line);
    expect(box.left, greaterThanOrEqualTo(0));
    expect(box.right, lessThanOrEqualTo(320));
    await _render(tester, 'chat-320-40');
    expect(tester.takeException(), isNull);

    // Stop: that picture only - the runtime closed, the tool's error says it was stopped.
    await tester.tap(find.byKey(const ValueKey('device-image-stop')));
    expect(runtime.closed, 1);
    await until(() => runtime.waiting);
    runtime.step.complete();
    await until(() => error != null);
    expect(await made, isNull);
    await settle(tester);
    expect(error, isA<DevicePictureError>().having((e) => e.why, 'why', 'stopped'));
    expect(line, findsNothing);
    expect(tester.takeException(), isNull);
  });
}
