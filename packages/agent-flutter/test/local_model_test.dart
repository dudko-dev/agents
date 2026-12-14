// A model on the device as a chat loads it: `LocalModelController` (the React package's
// `useLocalModel`) against a FAKE engine - progress, a failure, a superseded load, an unload -
// and against the Dart core's `OnDeviceRuntime` through `createOnDeviceEngine`, and the load
// bar. No model file is downloaded here, ever.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

class FakeModel extends LanguageModel {
  FakeModel(this.modelId, this.window);
  @override
  final String modelId;
  final int? window;
  @override
  String get provider => 'fake';
  @override
  Stream<StreamPart> doStream(ModelCallOptions options) => const Stream.empty();
}

/// A scripted engine: every `create` waits for its gate when one is set.
class FakeEngine {
  final created = <String>[];
  final warmed = <String>[];
  final unloaded = <String>[];
  final windows = <int?>[];
  final gates = <String, Completer<void>>{};
  Object? createFails;
  Object? warmUpFails;
  bool canRun = true;
  bool unloadFails = false;

  LocalModelEngine<FakeModel> get engine => LocalModelEngine<FakeModel>(
    create: (id, ctx) async {
      created.add(id);
      windows.add(ctx.contextWindowTokens);
      final fail = createFails;
      if (fail != null) throw fail;
      return FakeModel(id, ctx.contextWindowTokens ?? 4096);
    },
    warmUp: (model, ctx) async {
      warmed.add(model.modelId);
      ctx.onProgress(const LocalModelProgress(0.5, 'Downloading'));
      await gates[model.modelId]?.future;
      final fail = warmUpFails;
      if (fail != null) throw fail;
      ctx.onProgress(const LocalModelProgress(1, 'Ready'));
    },
    unload: (model) async {
      unloaded.add(model.modelId);
      if (unloadFails) throw StateError('could not free it');
    },
    supported: () => canRun,
    unsupportedMessage: 'No GPU here.',
    contextWindowOf: (model) => model.window,
  );
}

class FakeSession extends OnDeviceSession {
  FakeSession(this.window);
  final int? window;
  var unloaded = 0;
  @override
  int? get contextWindowTokens => window;
  @override
  Stream<OnDeviceChunk> generate(OnDeviceRequest request) =>
      Stream.fromIterable(const [OnDeviceChunk.text('ok')]);
  @override
  Future<void> unload() async => unloaded += 1;
}

class FakeRuntime extends OnDeviceRuntime {
  FakeRuntime({this.canRun = true});
  bool canRun;
  Object? failure;
  final loads = <String>[];
  final sessions = <FakeSession>[];
  @override
  String get name => 'fake';
  @override
  bool get supported => canRun;
  @override
  String get unsupportedMessage => 'This phone has too little memory.';
  @override
  Future<OnDeviceSession> load(String modelId, OnDeviceLoadOptions options) async {
    loads.add(modelId);
    options.onProgress?.call(const OnDeviceLoadProgress(0.4, 'Downloading weights'));
    final err = failure;
    if (err != null) throw err;
    final session = FakeSession(options.contextWindowTokens ?? 2048);
    sessions.add(session);
    return session;
  }
}

void main() {
  test('guard: nothing is created or downloaded until load() is called', () async {
    final fake = FakeEngine();
    final local = LocalModelController<FakeModel>('tiny', fake.engine);
    addTearDown(local.dispose);
    await pumpEventQueue();
    expect(fake.created, isEmpty);
    expect(local.ready, isFalse);
    expect(local.loading, isFalse);
    expect(local.model, isNull);
    expect(local.progress, 0);
    expect(local.supported, isTrue);
  });

  test('a load: progress while it loads, then ready with the model and its window', () async {
    final fake = FakeEngine()..gates['tiny'] = Completer<void>();
    final local = LocalModelController<FakeModel>('tiny', fake.engine);
    addTearDown(local.dispose);
    var notified = 0;
    local.addListener(() => notified += 1);
    final loading = local.load();
    await pumpEventQueue();
    expect(local.loading, isTrue);
    expect(local.progress, 0.5);
    expect(local.text, 'Downloading');
    expect(local.ready, isFalse);
    fake.gates['tiny']!.complete();
    final model = await loading;
    expect(model!.modelId, 'tiny');
    expect(local.ready, isTrue);
    expect(local.loading, isFalse);
    expect(local.progress, 0);
    expect(local.model, same(model));
    expect(local.loadedModelId, 'tiny');
    expect(local.contextWindow, 4096);
    expect(notified, greaterThan(2));
    // Loaded: a second load is the same model, nothing built again.
    expect(await local.load(), same(model));
    expect(fake.created, ['tiny']);
  });

  test('two loads of one id share the download', () async {
    final fake = FakeEngine()..gates['tiny'] = Completer<void>();
    final local = LocalModelController<FakeModel>('tiny', fake.engine);
    addTearDown(local.dispose);
    final a = local.load();
    final b = local.load();
    fake.gates['tiny']!.complete();
    expect(await a, same(await b));
    expect(fake.created, ['tiny']);
  });

  test('a failure is the error of that id; the next load retries', () async {
    final fake = FakeEngine()..warmUpFails = StateError('the disk is full');
    final local = LocalModelController<FakeModel>('tiny', fake.engine);
    addTearDown(local.dispose);
    expect(await local.load(), isNull);
    expect(local.error, 'the disk is full');
    expect(local.ready, isFalse);
    expect(local.loading, isFalse);
    expect(fake.unloaded, ['tiny'], reason: 'what was built before the failure is freed');
    // The error is about that id only.
    local.modelId = 'other';
    expect(local.error, isNull);
    local.modelId = 'tiny';
    expect(local.error, 'the disk is full');
    fake.warmUpFails = null;
    expect(await local.load(), isNotNull);
    expect(local.error, isNull);
    expect(local.ready, isTrue);
  });

  test(
    'guard: a device that cannot run it - an error in words, and the engine never asked',
    () async {
      final fake = FakeEngine()..canRun = false;
      final local = LocalModelController<FakeModel>('tiny', fake.engine);
      addTearDown(local.dispose);
      expect(local.supported, isFalse);
      expect(await local.load(), isNull);
      expect(local.error, 'No GPU here.');
      expect(fake.created, isEmpty);
    },
  );

  test(
    'switching the id: the state is the new id\'s; the old model stays until the next load',
    () async {
      final fake = FakeEngine();
      final local = LocalModelController<FakeModel>('a', fake.engine);
      addTearDown(local.dispose);
      await local.load();
      local.modelId = 'b';
      expect(local.model, isNull);
      expect(local.ready, isFalse);
      expect(local.loadedModelId, 'a', reason: 'still in memory: switching back is instant');
      local.modelId = 'a';
      expect(local.ready, isTrue);
      local.modelId = 'b';
      await local.load();
      // One model per controller: the previous one was freed BEFORE the next was built.
      expect(fake.unloaded, ['a']);
      expect(fake.created, ['a', 'b']);
      expect(local.loadedModelId, 'b');
    },
  );

  test('guard: a load superseded by another frees its model - two never stay in memory', () async {
    final fake = FakeEngine()..gates['a'] = Completer<void>();
    final local = LocalModelController<FakeModel>('a', fake.engine);
    addTearDown(local.dispose);
    final first = local.load();
    await pumpEventQueue();
    local.modelId = 'b';
    final second = local.load();
    expect(await second, isNotNull);
    fake.gates['a']!.complete();
    expect(await first, isNull, reason: 'the superseded load gives no model');
    expect(fake.unloaded, ['a']);
    expect(local.loadedModelId, 'b');
    expect(local.ready, isTrue);
    expect(local.loading, isFalse);
  });

  test('unload: frees the model, and drops a load in flight', () async {
    final fake = FakeEngine();
    final local = LocalModelController<FakeModel>('a', fake.engine);
    addTearDown(local.dispose);
    await local.load();
    await local.unload();
    expect(fake.unloaded, ['a']);
    expect(local.ready, isFalse);
    expect(local.loadedModelId, isNull);
    // In flight: it becomes stale and frees itself.
    fake.gates['a'] = Completer<void>();
    final loading = local.load();
    await pumpEventQueue();
    expect(local.loading, isTrue);
    await local.unload();
    expect(local.loading, isFalse);
    fake.gates['a']!.complete();
    expect(await loading, isNull);
    expect(fake.unloaded, ['a', 'a']);
    expect(local.ready, isFalse);
    // An engine that fails to free does not fail the unload.
    fake
      ..gates.clear()
      ..unloadFails = true;
    await local.load();
    await local.unload();
    expect(local.ready, isFalse);
  });

  test('another window is another load', () async {
    final fake = FakeEngine();
    final local = LocalModelController<FakeModel>('a', fake.engine);
    addTearDown(local.dispose);
    await local.load();
    expect(fake.windows, [null]);
    local.contextWindowTokens = 8192;
    expect(local.ready, isFalse);
    await local.load();
    expect(fake.windows, [null, 8192]);
    expect(local.contextWindow, 8192);
    expect(fake.unloaded, ['a']);
  });

  test('dispose frees the model and silences a load in flight', () async {
    final fake = FakeEngine();
    final local = LocalModelController<FakeModel>('a', fake.engine);
    await local.load();
    local.dispose();
    await pumpEventQueue();
    expect(fake.unloaded, ['a']);
    final late = FakeEngine()..gates['a'] = Completer<void>();
    final other = LocalModelController<FakeModel>('a', late.engine);
    final loading = other.load();
    await pumpEventQueue();
    other.dispose();
    late.gates['a']!.complete();
    expect(await loading, isNull);
    expect(late.unloaded, ['a']);
  });

  group('createOnDeviceEngine (the core\'s runtime)', () {
    test('built without loading; the load reports the runtime\'s progress; unload frees', () async {
      final rt = FakeRuntime();
      final local = LocalModelController('tiny', createOnDeviceEngine(rt));
      addTearDown(local.dispose);
      expect(rt.loads, isEmpty);
      final seen = <String>[];
      local.addListener(() {
        if (local.loading && local.text.isNotEmpty) seen.add('${local.progress} ${local.text}');
      });
      final model = await local.load();
      expect(rt.loads, ['tiny']);
      expect(seen, contains('0.4 Downloading weights'));
      expect(model!.loaded, isTrue);
      expect(model.provider, 'on-device.fake');
      expect(local.contextWindow, 2048);
      expect(selectToolMode(model), 'prompted');
      await local.unload();
      expect(rt.sessions.single.unloaded, 1);
    });

    test('the asked window reaches the runtime; a failed load is the error', () async {
      final rt = FakeRuntime()..failure = StateError('out of memory');
      final local = LocalModelController(
        'tiny',
        createOnDeviceEngine(rt),
        contextWindowTokens: 8192,
      );
      addTearDown(local.dispose);
      expect(await local.load(), isNull);
      expect(local.error, 'out of memory');
      rt.failure = null;
      await local.load();
      expect(local.contextWindow, 8192);
    });

    test('a device that cannot run it says so in the runtime\'s words', () async {
      final rt = FakeRuntime(canRun: false);
      final local = LocalModelController('tiny', createOnDeviceEngine(rt));
      addTearDown(local.dispose);
      expect(local.supported, isFalse);
      await local.load();
      expect(local.error, 'This phone has too little memory.');
      expect(rt.loads, isEmpty);
    });
  });

  group('ModelLoadBar', () {
    for (final brightness in Brightness.values) {
      testWidgets('320 px, ${brightness.name}: the words, the percent, no overflow - a11y', (
        tester,
      ) async {
        tester.view.physicalSize = const Size(320, 640) * 2;
        tester.view.devicePixelRatio = 2;
        tester.platformDispatcher.platformBrightnessTestValue = brightness;
        addTearDown(tester.view.reset);
        addTearDown(tester.platformDispatcher.clearPlatformBrightnessTestValue);
        final handle = tester.ensureSemantics();
        await tester.pumpWidget(
          const MaterialApp(
            home: Scaffold(
              body: ChatCard(
                child: ModelLoadBar(
                  progress: 0.426,
                  text:
                      'Downloading the weights of a model with a very long name that does not fit on one line of a phone',
                ),
              ),
            ),
          ),
        );
        expect(tester.takeException(), isNull);
        expect(find.text('43%'), findsOneWidget);
        expect(
          tester.getSemantics(find.byType(ModelLoadBar)),
          matchesSemantics(
            label:
                'Downloading the weights of a model with a very long name that does not fit on one line of a phone',
            value: '43%',
          ),
        );
        await expectLater(tester, meetsGuideline(textContrastGuideline));
        handle.dispose();
      });
    }

    testWidgets('out-of-range progress is clamped; no words - the percent alone', (tester) async {
      await tester.pumpWidget(const MaterialApp(home: Scaffold(body: ModelLoadBar(progress: 1.7))));
      expect(find.text('100%'), findsOneWidget);
      await tester.pumpWidget(
        const MaterialApp(
          home: Scaffold(body: ModelLoadBar(progress: double.nan)),
        ),
      );
      expect(find.text('0%'), findsOneWidget);
    });
  });
}
