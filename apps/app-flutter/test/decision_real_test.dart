// The Decisions role's classifier FOR REAL: the pinned mDeBERTa-v3 XNLI files through ONNX
// Runtime's native library in an isolate (`parts_native.dart`), the app's own triage question.
// Skipped unless DUDKO_ORT_LIBRARY names the library and DUDKO_MODEL_ROOT a folder holding the
// model as the app keeps it (`huggingface.co/<repo>/resolve/<commit>/...`). The logits are held to
// what the app's own pipeline gives on the same input (`test/fixtures/decision_model.json`,
// `tool/gen_device_extras.mjs --model`).
@TestOn('vm')
library;

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/decisions/classifier.dart';
import 'package:dudko_agent_app/decisions/decision_catalog.dart';
import 'package:dudko_agent_app/decisions/nli.dart' show deviceDecisionThresholdFp16;
import 'package:dudko_agent_app/search/device/catalog.dart' show fileUrl;
import 'package:dudko_agent_app/ondevice/parts_native.dart';
import 'package:dudko_agent_app/search/device/store_native.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final lib = Platform.environment['DUDKO_ORT_LIBRARY'];
  final root = Platform.environment['DUDKO_MODEL_ROOT'];
  final skip = lib == null || root == null
      ? 'needs DUDKO_ORT_LIBRARY and DUDKO_MODEL_ROOT (a real model and runtime)'
      : null;

  test(
    'the triage of a one-line request, as the app classifies it',
    () async {
      final fixture =
          jsonDecode(File('test/fixtures/decision_model.json').readAsStringSync())
              as Map<String, Object?>;
      final store = FileModelStore(Directory(root!));
      final device = DeviceDecisionController(
        store: () async => store,
        fetch: (_, _) => throw StateError('nothing is downloaded here'),
        runtimeOf: (m, s) => nativePartsRuntime(m, s as FileModelStore),
      );
      await device.refresh();
      expect(device.status.ready, isTrue);
      for (final c in (fixture['cases'] as List).cast<Map<String, Object?>>()) {
        final pairs = [
          for (final h in (c['hypotheses'] as List).cast<String>()) (c['premise'] as String, h),
        ];
        final watch = Stopwatch()..start();
        final logits = await device.classify(pairs, null);
        // ignore: avoid_print
        print('${c['premise']}: $logits in ${watch.elapsedMilliseconds} ms');
        final want = (c['entailment'] as List).cast<num>();
        for (var i = 0; i < want.length; i++) {
          expect(logits[i], closeTo(want[i].toDouble(), 2e-3));
        }
      }
      final answer = await device.decisionModel().decide(
        const DecisionQuestion(
          id: 'triage',
          prompt: 'Does this need a plan?',
          context: 'The request: Write me a short poem about the sea.',
          options: [
            DecisionOption(id: 'direct'),
            DecisionOption(id: 'plan'),
            DecisionOption(id: 'graph'),
          ],
        ),
        const DecisionCallOptions(),
      );
      // ignore: avoid_print
      print('triage: ${answer.choice} ${answer.confidence}');
      expect(answer.choice, 'direct');
      device.dispose();
    },
    skip: skip,
    timeout: const Timeout(Duration(minutes: 5)),
  );

  // The float16 weights (iOS / macOS: on CoreML, `acceleratorFor`; elsewhere on the CPU), held to
  // the app's pipeline on the same weights (`decision_model_fp16.json`), and their own threshold.
  final fp16Here =
      root != null &&
      File(
        FileModelStore(
          Directory(root),
        ).pathOf(fileUrl(mdebertaXnliFp16, mdebertaXnliFp16.file(classifierFp16OnnxPath))),
      ).existsSync();
  test(
    'the float16 weights on this machine\'s plan: the app\'s logits, their own threshold',
    () async {
      final fixture =
          jsonDecode(File('test/fixtures/decision_model_fp16.json').readAsStringSync())
              as Map<String, Object?>;
      final store = FileModelStore(Directory(root!));
      final device = DeviceDecisionController(
        model: mdebertaXnliFp16,
        store: () async => store,
        fetch: (_, _) => throw StateError('nothing is downloaded here'),
        runtimeOf: (m, s) => nativePartsRuntime(m, s as FileModelStore),
      );
      await device.refresh();
      expect(device.status.ready, isTrue);
      for (final c in (fixture['cases'] as List).cast<Map<String, Object?>>()) {
        final pairs = [
          for (final h in (c['hypotheses'] as List).cast<String>()) (c['premise'] as String, h),
        ];
        final watch = Stopwatch()..start();
        final logits = await device.classify(pairs, null);
        // ignore: avoid_print
        print('fp16 ${c['premise']}: $logits in ${watch.elapsedMilliseconds} ms');
        final want = (c['entailment'] as List).cast<num>();
        for (var i = 0; i < want.length; i++) {
          expect(logits[i], closeTo(want[i].toDouble(), 2e-2));
        }
      }
      expect(device.model.threshold, deviceDecisionThresholdFp16);
      device.dispose();
    },
    skip: skip ?? (fp16Here ? null : 'needs the float16 weights in DUDKO_MODEL_ROOT'),
    timeout: const Timeout(Duration(minutes: 10)),
  );
}
