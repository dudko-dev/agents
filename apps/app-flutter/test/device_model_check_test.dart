// The self-check after an offered model's first load on this device (`device_models.dart`:
// `DeviceModelCheck`, `deviceModelToolCheck`; `engines/model_checks.dart`): one prompted tool call
// through the agent's loop, its answer kept per model, a failure said on the model's row and
// blocking nothing - against scripted models (no engine, no file, no network).

import 'dart:async';
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/device_models.dart';
import 'package:dudko_agent_app/device_models_panel.dart';
import 'package:dudko_agent_app/engines/model_checks.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helpers/fake_device.dart';

/// A model on the device that answers each stage of the agent as a small model does in the
/// prompted mode: a plan, then the executor's actions - with a call of the tool, or without.
class ScriptedSession extends OnDeviceSession {
  ScriptedSession({required this.callsTool});
  final bool callsTool;

  @override
  int? get contextWindowTokens => 4096;

  @override
  Stream<OnDeviceChunk> generate(OnDeviceRequest request) {
    final text = request.messages.map((m) => m.text).join('\n');
    final String answer;
    if (text.contains('You are the PLANNER')) {
      answer = '{"reply": "Looking it up.", "plan": ["Look up order A-1042."], "skills": []}';
    } else if (text.contains('You are the EXECUTOR')) {
      answer = callsTool && !text.contains('TRK-')
          ? '{"reply": "Looking up.", "actions": [{"tool": "lookup_order", "args": {"order_id": "A-1042"}}]}'
          : '{"reply": "Done.", "actions": []}';
    } else {
      answer = 'The tracking code is in the lookup.';
    }
    return Stream.value(OnDeviceChunk.text(answer));
  }

  @override
  Future<void> unload() async {}
}

class ScriptedRuntime extends OnDeviceRuntime {
  ScriptedRuntime({required this.callsTool});
  final bool callsTool;
  @override
  String get name => 'scripted';
  @override
  bool get supported => true;
  @override
  Future<OnDeviceSession> load(String modelId, OnDeviceLoadOptions options) async =>
      ScriptedSession(callsTool: callsTool);
}

/// A check whose answer the test gives, and when.
class GatedCheck {
  final runs = <String>[];
  Completer<bool> answer = Completer<bool>();
  Future<bool> run(LanguageModel model) {
    runs.add(model.modelId);
    return answer.future;
  }
}

final phi = curatedDeviceModels.firstWhere((m) => m.id == 'phi-4-mini-instruct-q4');

void main() {
  test(
    'the check passes when the model drives the tool, and fails when it answers without',
    () async {
      for (final callsTool in [true, false]) {
        final model = await createOnDeviceModel(ScriptedRuntime(callsTool: callsTool), 'm');
        expect(selectToolMode(model), 'prompted', reason: 'the same path as the chat');
        expect(await deviceModelToolCheck(model), callsTool, reason: 'callsTool: $callsTool');
        await unloadOnDeviceModel(model);
      }
    },
  );

  testWidgets('after the first load: checking, then a failure said on the row; not run again', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 900) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final host = FakeHost()..disk[phi.id] = DeviceModelOnDisk(DeviceModelPresence.ready, phi.bytes);
    final store = MemoryDeviceModelCheckStore();
    final gated = GatedCheck();
    final models = DeviceModelPicker(
      host: host,
      models: [phi],
      check: DeviceModelCheck(store: store, run: gated.run),
    );
    addTearDown(models.dispose);
    var started = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ListView(
            padding: const EdgeInsets.all(16),
            children: [DeviceModelsPanel(models: models, onStart: () => started += 1)],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('Load'));
    await tester.pump();
    await tester.pump();
    expect(gated.runs, [phi.id], reason: 'the check runs on the model just loaded');
    expect(models.checkingId, phi.id);
    expect(find.textContaining('Checking that the model can call a tool'), findsOneWidget);
    final start = find.widgetWithText(DeviceModelButton, 'Start the chat');
    expect(
      tester.widget<DeviceModelButton>(start).onPressed,
      isNull,
      reason: 'one generation at a time',
    );

    gated.answer.complete(false);
    await tester.pumpAndSettle();
    expect(models.checkingId, isNull);
    expect(models.checkPassed(phi), isFalse);
    expect(store.entries, {phi.id: false}, reason: 'kept on the device');
    expect(find.textContaining('did not call a tool in its check'), findsOneWidget);
    // Said, never blocking: the chat starts on it.
    await tester.tap(find.text('Start the chat'));
    expect(started, 1);
    expect(tester.takeException(), isNull, reason: 'no overflow at 320 px');

    // Loaded again: the answer is known, the check is not run a second time.
    await models.unload();
    await tester.pumpAndSettle();
    await tester.tap(find.text('Load'));
    await tester.pumpAndSettle();
    expect(gated.runs, hasLength(1));
    expect(find.textContaining('did not call a tool in its check'), findsOneWidget);
  });

  test('a passed check is kept and says nothing; one cut short by an unload is not kept', () async {
    final host = FakeHost()..disk[phi.id] = DeviceModelOnDisk(DeviceModelPresence.ready, phi.bytes);
    final store = MemoryDeviceModelCheckStore();
    final gated = GatedCheck();
    final models = DeviceModelPicker(
      host: host,
      models: [phi],
      check: DeviceModelCheck(store: store, run: gated.run),
    );
    await models.refresh();

    final first = models.load(phi.id);
    await pumpEventQueue();
    expect(models.checkingId, phi.id);
    await models.unload();
    gated.answer.complete(false);
    await first;
    expect(store.entries, isEmpty, reason: 'the person unloaded it: no answer');
    expect(models.checkPassed(phi), isNull);

    gated.answer = Completer<bool>()..complete(true);
    await models.load(phi.id);
    expect(gated.runs, hasLength(2), reason: 'checked again, since the first was cut short');
    expect(store.entries, {phi.id: true});
    expect(models.checkPassed(phi), isTrue);

    // A new start of the app reads the answer and does not check again.
    final again = DeviceModelPicker(
      host: host,
      models: [phi],
      check: DeviceModelCheck(store: store, run: gated.run),
    );
    await again.refresh();
    expect(again.checkPassed(phi), isTrue);
    await again.load(phi.id);
    expect(gated.runs, hasLength(2));
    models.dispose();
    again.dispose();
  });

  test('a person\'s own file is not checked', () async {
    final host = FakeHost()..pick = '/models/mine.gguf';
    final gated = GatedCheck()..answer.complete(true);
    final models = DeviceModelPicker(
      host: host,
      models: [phi],
      check: DeviceModelCheck(store: MemoryDeviceModelCheckStore(), run: gated.run),
    );
    await models.refresh();
    await models.chooseFile();
    await models.load('/models/mine.gguf');
    expect(gated.runs, isEmpty);
    models.dispose();
  });

  test('the answers are kept in a file beside the models, whole', () async {
    final dir = await Directory.systemTemp.createTemp('checks-');
    addTearDown(() => dir.delete(recursive: true));
    final store = FileDeviceModelCheckStore(() async => dir.path);
    expect(await store.read(), isEmpty);
    await store.write('a', true);
    await store.write('b', false);
    expect(await FileDeviceModelCheckStore(() async => dir.path).read(), {'a': true, 'b': false});
    expect(File('${dir.path}/$deviceModelChecksFile.tmp').existsSync(), isFalse);
    // Anything else in the file is ignored, not trusted.
    await File('${dir.path}/$deviceModelChecksFile').writeAsString('{"a": "yes", "c": true}');
    expect(await store.read(), {'c': true});
  });
}
