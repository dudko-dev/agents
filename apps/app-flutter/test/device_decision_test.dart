// The Decisions role ON THIS DEVICE: what the classifier is given and how its answer is read, held
// to the APP's own (`tool/gen_device_extras.mjs`: `nli.ts` on a set of questions, transformers.js'
// tokenizer on pairs with every vocabulary piece they can reach), the batch around the model, and
// the guards - the catalogue pinned, the threshold the app measured, nothing downloaded before the
// consent, a classifier that is not here never reaching the runtime (the core falls back), a stop
// that ends the wait and not the runtime. Each `guard:` test was seen to fail with its guard broken.

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/decisions/classifier.dart';
import 'package:dudko_agent_app/decisions/decision_catalog.dart';
import 'package:dudko_agent_app/decisions/nli.dart';
import 'package:dudko_agent_app/ondevice/parts.dart';
import 'package:dudko_agent_app/search/device/catalog.dart';
import 'package:dudko_agent_app/search/device/download.dart';
import 'package:dudko_agent_app/search/device/tokenizer.dart';
import 'package:dudko_agent_app/settings/agent_config.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:dudko_agent_app/settings/models.dart';
import 'package:dudko_agent_app/speech/asr.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, Object?> _fixture(String name) =>
    jsonDecode(File('test/fixtures/$name').readAsStringSync()) as Map<String, Object?>;

DebertaTokenizer _tokenizer() {
  final f = _fixture('decision_tokens.json');
  return DebertaTokenizer(
    pieces: {
      for (final row in f['vocab'] as List)
        (row as List)[0] as String: (id: row[2] as int, score: (row[1] as num).toDouble()),
    },
    minScore: (f['minScore'] as num).toDouble(),
  );
}

NliQuestion _question(Map<String, Object?> q) => (
  id: q['id'] as String,
  prompt: q['prompt'] as String,
  context: q['context'] as String?,
  options: [
    for (final o in (q['options'] as List).cast<Map<String, Object?>>())
      (id: o['id'] as String, description: o['description'] as String?),
  ],
);

/// A store that holds whatever the test puts in it (a file whole and checked, as the download
/// leaves it).
class _Store implements ModelFileStore {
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

/// A runtime that answers with the logits it is given, counting what it is asked.
class _Runtime extends PartsRuntime {
  _Runtime(this.logits);
  final List<double> Function(int rows) logits;
  var starts = 0, runs = 0, closed = 0;
  Completer<void>? hold;
  Map<String, SttFeed>? lastFeeds;

  @override
  Future<Map<String, Uint8List>> start() async {
    starts++;
    return {
      classifierTokenizerPath: utf8.encode(
        jsonEncode({
          'model': {
            'type': 'Unigram',
            'unk_id': 3,
            'vocab': [
              ['[PAD]', 0],
              ['[CLS]', 0],
              ['[SEP]', 0],
              ['[UNK]', 0],
              ['▁', -2],
              ['▁a', -3],
            ],
          },
        }),
      ),
      classifierConfigPath: utf8.encode(
        jsonEncode({
          'label2id': {'contradiction': 2, 'entailment': 1, 'neutral': 0},
        }),
      ),
    };
  }

  @override
  Future<Map<String, SttTensor>> run(
    String part,
    Map<String, SttFeed> feeds, {
    List<String> fetch = const [],
    Map<String, String> keep = const {},
  }) async {
    runs++;
    lastFeeds = feeds;
    await hold?.future;
    final rows = (feeds['input_ids']! as FeedTensor).tensor.shape[0];
    final e = logits(rows);
    // Three labels a row, ENTAILMENT at 1 (the config above): the others are noise.
    return {
      'logits': SttTensor(
        'float32',
        [rows, 3],
        Float32List.fromList([
          for (final x in e) ...[9, x, -9],
        ]),
      ),
    };
  }

  @override
  Future<void> clear() async {}

  @override
  void close() => closed++;
}

Future<FetchAnswer> _noFetch(Uri url, AbortSignal signal) =>
    throw StateError('nothing is fetched here');

Future<(DeviceDecisionController, _Store)> _device(_Runtime runtime, {bool here = true}) async {
  final store = _Store();
  if (here) {
    for (final f in mdebertaXnli.files) {
      store.files[fileUrl(mdebertaXnli, f)] = f.bytes;
    }
  }
  final device = DeviceDecisionController(
    store: () async => store,
    fetch: _noFetch,
    runtimeOf: (m, s) => runtime,
  );
  await device.refresh();
  return (device, store);
}

const _triage = DecisionQuestion(
  id: 'triage',
  prompt: 'Does this need a plan?',
  context: 'The request: a',
  options: [
    DecisionOption(id: 'direct'),
    DecisionOption(id: 'plan'),
    DecisionOption(id: 'graph'),
  ],
);

void main() {
  group('the app\'s questions, as nli.ts asks them', () {
    final f = _fixture('decision_nli.json');
    test('guard: the threshold is the one the app measured, and the limits are its', () {
      expect(deviceDecisionThreshold, f['threshold']);
      expect(deviceDecisionThreshold, 0.7);
      // The float16 weights' own, measured there the same way.
      expect(deviceDecisionThresholdFp16, f['thresholdFp16']);
      expect(deviceDecisionThresholdFp16, 0.995);
      final limits = f['limits'] as Map<String, Object?>;
      expect(nliPremiseChars, limits['premise']);
      expect(nliHypothesisChars, limits['hypothesis']);
      expect(nliMaxOptions, limits['options']);
    });
    test('premise, hypotheses, distribution and answer of every case', () {
      for (final c in (f['cases'] as List).cast<Map<String, Object?>>()) {
        final q = _question(c['question'] as Map<String, Object?>);
        expect(nliPremise(q), c['premise']);
        expect(nliHypotheses(q), c['hypotheses']);
        final logits = [for (final x in c['logits'] as List) (x as num).toDouble()];
        final dist = entailmentDistribution(logits);
        final want = [for (final x in c['distribution'] as List) (x as num).toDouble()];
        for (var i = 0; i < want.length; i++) {
          expect(dist[i], closeTo(want[i], 1e-15));
        }
        final answer = c['answer'] as Map<String, Object?>;
        final a = nliAnswer(q, dist);
        expect(a.choice, answer['choice']);
        expect(a.confidence, closeTo((answer['confidence'] as num).toDouble(), 1e-15));
      }
    });
    test('a distribution of nothing, or of a non-number, is refused', () {
      expect(() => entailmentDistribution(const []), throwsStateError);
      expect(() => entailmentDistribution(const [1, double.nan]), throwsStateError);
    });
  });

  group('the classifier\'s tokenizer, as transformers.js', () {
    final f = _fixture('decision_tokens.json');
    final tokenizer = _tokenizer();
    test('every pair as the app tokenizes it (strip, no collapsing, specials, 512)', () {
      expect(f['revision'], mdebertaXnli.revision);
      for (final p in (f['pairs'] as List).cast<List<Object?>>()) {
        final [a as String, b as String, ids as List] = p;
        expect(tokenizer.encodePair(a, b), ids.cast<int>(), reason: a);
      }
    });
    test('a batch padded to the longest with [PAD], the mask over the ids', () {
      final batch = f['batch'] as Map<String, Object?>;
      final pairs = [
        for (final p in ((f['pairs'] as List).take(3)).cast<List<Object?>>())
          (p[0] as String, p[1] as String),
      ];
      final feeds = classifierFeeds(tokenizer, pairs);
      final ids = (feeds['input_ids']! as FeedTensor).tensor;
      final mask = (feeds['attention_mask']! as FeedTensor).tensor;
      expect(ids.type, 'int64');
      expect(mask.type, 'int64');
      final rows = (batch['ids'] as List).cast<List<Object?>>();
      expect(ids.shape, [rows.length, rows.first.length]);
      expect(ids.ints, [for (final r in rows) ...r.cast<int>()]);
      expect(mask.ints, [
        for (final r in (batch['mask'] as List).cast<List<Object?>>()) ...r.cast<int>(),
      ]);
      expect(debertaPadId, 0);
    });
    test('another tokenizer is refused', () {
      expect(
        () => DebertaTokenizer.fromJson({
          'model': {'type': 'Unigram', 'unk_id': 0, 'vocab': []},
        }),
        throwsFormatException,
      );
    });
  });

  group('guard: the catalogue', () {
    test('pinned: a 40-digit commit, huggingface.co, sizes and SHA-256 of every file', () {
      final m = mdebertaXnli;
      expect(m.revision, matches(RegExp(r'^[0-9a-f]{40}$')));
      for (final f in m.files) {
        expect(f.sha256, matches(RegExp(r'^[0-9a-f]{64}$')), reason: f.path);
        expect(f.bytes, greaterThan(0), reason: f.path);
        expect(f.repo, isNull);
        expect(isModelFileUrl(m, fileUrl(m, f)), isTrue);
        expect(
          fileUrl(m, f),
          startsWith('https://huggingface.co/${m.repo}/resolve/${m.revision}/'),
        );
      }
      expect(m.bytes, 338679132 + 16316151 + 1061 + 492 + 173 + 23);
      expect(m.license, 'MIT');
      expect(m.licenseTextUrl, 'https://opensource.org/license/mit');
    });
    test('guard: a threshold per weights file, each the one the app measured for it', () {
      expect(mdebertaXnli.threshold, deviceDecisionThreshold);
      expect(mdebertaXnliFp16.threshold, deviceDecisionThresholdFp16);
      for (final m in deviceDecisionModels) {
        expect(m.threshold, m.weights == 'fp16' ? 0.995 : 0.7, reason: m.weights);
      }
    });
    test('guard: the float16 weights - the same model, files and commit, their graph pinned', () {
      final m = mdebertaXnliFp16;
      expect(
        (m.id, m.repo, m.revision, m.license, m.texts),
        (
          mdebertaXnli.id,
          mdebertaXnli.repo,
          mdebertaXnli.revision,
          mdebertaXnli.license,
          mdebertaXnli.texts,
        ),
      );
      expect(m.parts, {'model': 'onnx/model_fp16.onnx'});
      expect(m.file('onnx/model_fp16.onnx').bytes, 558802560);
      expect(
        m.file('onnx/model_fp16.onnx').sha256,
        'a8aa1307f5119d313f4bfe1677db8d99c7eb7cad0a0cb4ef0a2725a74d7d1956',
      );
      for (final f in mdebertaXnli.files.where((f) => f.path != classifierOnnxPath)) {
        expect(m.file(f.path).sha256, f.sha256);
        expect(m.file(f.path).bytes, f.bytes);
      }
      expect(m.files, hasLength(mdebertaXnli.files.length));
      for (final f in m.files) {
        expect(isModelFileUrl(m, fileUrl(m, f)), isTrue, reason: f.path);
      }
      expect(m.bytes, 558802560 + 16316151 + 1061 + 492 + 173 + 23);
      expect(formatModelSize(m.bytes), '548.5 MB');
      expect(m.replaces, [classifierOnnxPath]);
      expect((m.weights, mdebertaXnli.weights), ('fp16', 'q8'));
      expect(mdebertaXnli.replaces, isEmpty);
    });
    test('guard: the float16 weights need their own consent, at their own size', () {
      expect(
        consentHolds(mdebertaXnliFp16, DownloadConsent(mdebertaXnli.id, mdebertaXnli.bytes)),
        isFalse,
      );
      expect(
        consentHolds(mdebertaXnliFp16, DownloadConsent(mdebertaXnli.id, mdebertaXnliFp16.bytes)),
        isTrue,
      );
      expect(
        consentHolds(mdebertaXnli, DownloadConsent(mdebertaXnli.id, mdebertaXnliFp16.bytes)),
        isFalse,
      );
    });
    test('guard: the float16 weights only where CoreML runs them, the 8-bit ones elsewhere', () {
      expect(deviceDecisionModelFor('ios'), same(mdebertaXnliFp16));
      expect(deviceDecisionModelFor('macos'), same(mdebertaXnliFp16));
      for (final os in ['android', 'linux', 'windows', 'web', 'fuchsia']) {
        expect(deviceDecisionModelFor(os), same(mdebertaXnli), reason: os);
      }
    });
    test('every part and every file the loop reads is a pinned file', () {
      final paths = {for (final f in mdebertaXnli.files) f.path};
      expect(paths, containsAll([...mdebertaXnli.parts.values, ...mdebertaXnli.texts]));
      expect(mdebertaXnli.externalData, isEmpty);
    });
    test('nothing is downloaded without the consent, and only with ITS size', () async {
      var asked = 0;
      final device = DeviceDecisionController(
        store: () async => _Store(),
        fetch: (url, signal) {
          asked++;
          throw StateError('no');
        },
        runtimeOf: (m, s) => _Runtime((_) => const []),
      );
      await device.download(const DownloadConsent('another-model', 1));
      expect(asked, 0);
      expect(device.status.phase, 'failed');
      await device.download(DownloadConsent(mdebertaXnli.id, mdebertaXnli.bytes - 1));
      expect(asked, 0);
      device.dispose();
    });
  });

  group('the decision model', () {
    test('the triage answered from the entailment logits, nothing billed', () async {
      final runtime = _Runtime((rows) => [3, 0, -1]);
      final (device, _) = await _device(runtime);
      final a = await device.decisionModel().decide(_triage, const DecisionCallOptions());
      expect(a.choice, 'direct');
      expect(a.confidence, closeTo(entailmentDistribution([3, 0, -1])[0], 1e-12));
      expect(a.usage, isNull);
      expect(device.decisionModel().name, 'device:mDeBERTa-v3 XNLI');
      // One batch of three pairs, [CLS] a [SEP] b [SEP] each.
      final ids = (runtime.lastFeeds!['input_ids']! as FeedTensor).tensor;
      expect(ids.shape.first, 3);
      expect(ids.ints.first, 1);
      // Loaded once: a second question runs on the same session.
      await device.decisionModel().decide(_triage, const DecisionCallOptions());
      expect(runtime.starts, 1);
      expect(runtime.runs, 2);
      device.dispose();
    });

    test('guard: not on this device - thrown before the runtime starts', () async {
      final runtime = _Runtime((rows) => [3, 0, -1]);
      final (device, _) = await _device(runtime, here: false);
      expect(device.status.phase, 'missing');
      await expectLater(
        device.decisionModel().decide(_triage, const DecisionCallOptions()),
        throwsStateError,
      );
      expect(runtime.starts, 0);
      device.dispose();
    });

    test('guard: fewer than 2 or more than 12 options are refused unasked', () async {
      final runtime = _Runtime((rows) => List.filled(rows, 0));
      final (device, _) = await _device(runtime);
      for (final n in [1, 13]) {
        await expectLater(
          device.decisionModel().decide(
            DecisionQuestion(
              id: 'route',
              prompt: 'Which?',
              options: [for (var i = 0; i < n; i++) DecisionOption(id: 'o$i')],
            ),
            const DecisionCallOptions(),
          ),
          throwsStateError,
        );
      }
      expect(runtime.starts, 0);
      final twelve = await device.decisionModel().decide(
        DecisionQuestion(
          id: 'route',
          prompt: 'Which?',
          options: [for (var i = 0; i < 12; i++) DecisionOption(id: 'o$i')],
        ),
        const DecisionCallOptions(),
      );
      expect(twelve.choice, 'o0');
      device.dispose();
    });

    test('guard: a stop ends the wait, never the runtime', () async {
      final runtime = _Runtime((rows) => [3, 0, -1])..hold = Completer<void>();
      final (device, _) = await _device(runtime);
      final stop = AbortController();
      final asked = device.decisionModel().decide(
        _triage,
        DecisionCallOptions(abortSignal: stop.signal),
      );
      await Future<void>.delayed(Duration.zero);
      stop.abort();
      await expectLater(asked, throwsA(isA<AbortError>()));
      expect(runtime.closed, 0);
      runtime.hold!.complete();
      final next = await device.decisionModel().decide(_triage, const DecisionCallOptions());
      expect(next.choice, 'direct');
      expect(runtime.starts, 1);
      device.dispose();
      expect(runtime.closed, 1);
    });

    test(
      'a runtime that fails is let go and started again; a missing file reads the state',
      () async {
        var fail = true;
        final runtime = _Runtime((rows) {
          if (fail) throw const PartsError('missing');
          return [3, 0, -1];
        });
        final (device, store) = await _device(runtime);
        await expectLater(
          device.decisionModel().decide(_triage, const DecisionCallOptions()),
          throwsA(isA<PartsError>()),
        );
        expect(runtime.closed, 1);
        store.files.clear();
        await Future<void>.delayed(const Duration(milliseconds: 10));
        expect(device.status.phase, 'missing');
        fail = false;
        device.dispose();
      },
    );

    test('entailment is the config\'s label, else 0 (as the app)', () {
      expect(
        entailmentIndexOf({
          'label2id': {'entailment': 2},
        }),
        2,
      );
      expect(entailmentIndexOf({}), 0);
      expect(
        entailmentIndexOf({
          'label2id': {'entailment': 'x'},
        }),
        0,
      );
    });
  });

  group('guard: the settings put it in effect only where it can answer', () {
    DemoSettings s(Map<String, Object?> patch) => DemoSettings(patch);
    final cloud = modelOptions(device: true).firstWhere((m) => m.id == 'anthropic');
    final onDeviceChat = modelOptions(device: true).firstWhere((m) => !m.isCloud);
    test('on this device: in effect while the classifier is ready, with no Google key', () {
      final on = s({'decision': true, 'decisionBy': 'device'});
      expect(effectOf(on, cloud, const {}, deviceDecisions: true).decisionOnDevice, isTrue);
      expect(effectOf(on, cloud, const {}, deviceDecisions: true).decision, isFalse);
      expect(effectOf(on, cloud, const {}).decisionOnDevice, isFalse);
      // A chat model on the device runs one direct step: nothing to decide.
      expect(effectOf(on, onDeviceChat, const {}, deviceDecisions: true).decisionOnDevice, isFalse);
      expect(
        effectOf(
          s({'decision': false, 'decisionBy': 'device'}),
          cloud,
          const {},
          deviceDecisions: true,
        ).decisionOnDevice,
        isFalse,
      );
      expect(
        effectOf(
          s({'decision': true, 'decisionBy': 'google'}),
          cloud,
          const {},
          deviceDecisions: true,
        ).decisionOnDevice,
        isFalse,
      );
    });
    test('the config: the device\'s model, its measured threshold, planning auto', () {
      final model = FunctionDecisionModel(
        (q, o) => const DecisionAnswer(choice: 'direct', confidence: 1),
        name: 'x',
      );
      final config = configOf(
        base: AgentConfig(
          model: const ProviderModelSpec(providerType: 'openai', model: 'x'),
        ),
        settings: s({'decision': true, 'decisionBy': 'device'}),
        effect: const SettingsEffect(decisionOnDevice: true),
        deviceDecisionModel: model,
      );
      expect(identical(config.decisionModel, model), isTrue);
      expect(config.decision!.confidenceThreshold, deviceDecisionThreshold);
      expect(config.planning, 'auto');
      // guard: the float16 weights' own threshold when they are what the device runs.
      final fp16 = configOf(
        base: AgentConfig(
          model: const ProviderModelSpec(providerType: 'openai', model: 'x'),
        ),
        settings: s({'decision': true, 'decisionBy': 'device'}),
        effect: const SettingsEffect(decisionOnDevice: true),
        deviceDecisionModel: model,
        decisionThreshold: mdebertaXnliFp16.threshold,
      );
      expect(fp16.decision!.confidenceThreshold, 0.995);
      final off = configOf(
        base: AgentConfig(
          model: const ProviderModelSpec(providerType: 'openai', model: 'x'),
        ),
        settings: s({'decision': true, 'decisionBy': 'device'}),
        effect: const SettingsEffect(),
        deviceDecisionModel: model,
      );
      expect(off.decisionModel, isNull);
      expect(off.planning, isNull);
    });
    test('a stored value of another kind follows the default', () {
      expect(s({'decisionBy': 'elsewhere'}).decisionBy, 'google');
      expect(storableSettings({'decisionBy': 'elsewhere'}), isNot(contains('decisionBy')));
      expect(storableSettings({'decisionBy': 'device'})['decisionBy'], 'device');
    });
  });
}
