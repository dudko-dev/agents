// The Decisions role ON THIS DEVICE as the demo uses it (the app's `deviceDecisionModel` and its
// `classify` worker): the classifier's files - their state, the ONE download (only with the
// consent's yes), Stop, Delete - and its runtime, started on the first question; a question to the
// premise and its hypotheses (`nli.dart`), each pair `[CLS] premise [SEP] hypothesis [SEP]`
// (`DebertaTokenizer`), the batch padded to the longest, the model's ENTAILMENT logits to the
// probabilities. Nothing leaves the device and nothing is billed.
//
// A question it cannot answer throws: the classifier not here (deleted, or not downloaded yet),
// too few or too many options, the runtime failing - and the core's `askDecisionModel` falls back
// to the ordinary model call. A stop (the run's, or the decision's 5-second time) ends the wait,
// NOT the runtime: the next question finds the model loaded.

import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart'
    show
        AbortError,
        AbortSignal,
        DecisionAnswer,
        DecisionCallOptions,
        DecisionModel,
        DecisionQuestion;

import '../ondevice/parts.dart';
import '../search/device/download.dart';
import '../search/device/model.dart';
import '../search/device/tokenizer.dart';
import '../speech/asr.dart';
import 'decision_catalog.dart';
import 'nli.dart';

/// The classifier's model loaded: its tokenizer, which logit is ENTAILMENT, its session.
class _Loaded {
  _Loaded(this.runtime, this.tokenizer, this.entail);
  final PartsRuntime runtime;
  final DebertaTokenizer tokenizer;
  final int entail;
}

/// The index of ENTAILMENT among the model's logits: its `config.json`'s `label2id`, else 0 (the
/// app's `label2id.entailment ?? 0`).
int entailmentIndexOf(Map<String, Object?> config) {
  final labels = config['label2id'];
  final at = labels is Map ? labels['entailment'] : null;
  return at is int && at >= 0 ? at : 0;
}

/// The model's inputs for [pairs]: the ids of each pair padded to the longest with `[PAD]` (0),
/// the mask 1 over the ids and 0 over the padding - `input_ids` and `attention_mask` as int64.
Map<String, SttFeed> classifierFeeds(DebertaTokenizer tokenizer, List<(String, String)> pairs) {
  final rows = [for (final (a, b) in pairs) tokenizer.encodePair(a, b)];
  final width = rows.fold(0, (n, r) => r.length > n ? r.length : n);
  final ids = Int32List(rows.length * width);
  final mask = Int32List(rows.length * width);
  for (var r = 0; r < rows.length; r++) {
    for (var i = 0; i < rows[r].length; i++) {
      ids[r * width + i] = rows[r][i];
      mask[r * width + i] = 1;
    }
    // The rest stays 0: `[PAD]`'s id, and the mask's 0.
  }
  final shape = [rows.length, width];
  return {
    'input_ids': FeedTensor(SttTensor('int64', shape, ids)),
    'attention_mask': FeedTensor(SttTensor('int64', shape, mask)),
  };
}

/// One ENTAILMENT logit per row of [logits] (`[rows, labels]`).
List<double> entailmentLogits(SttTensor logits, int entail, int rows) {
  if (logits.shape.length != 2 || logits.shape[0] != rows || entail >= logits.shape[1]) {
    throw const PartsError('failed');
  }
  final f = logits.floats;
  final labels = logits.shape[1];
  return [for (var r = 0; r < rows; r++) f[r * labels + entail].toDouble()];
}

/// The classifier on the device: its files and its runtime.
class DeviceDecisionController extends DeviceFilesController {
  DeviceDecisionController({
    this.model = mdebertaXnli,
    required super.store,
    required super.fetch,
    required this.runtimeOf,
  });

  @override
  final DeviceClassifierModel model;
  final PartsRuntime Function(DeviceClassifierModel model, ModelFileStore store) runtimeOf;
  Future<_Loaded>? _loading;
  PartsRuntime? _runtime;

  @override
  void closeEngine() {
    _runtime?.close();
    _runtime = null;
    _loading = null;
  }

  Future<_Loaded> _load() => _loading ??= () async {
    final runtime = _runtime = runtimeOf(model, await theStore());
    try {
      final texts = await runtime.start();
      final tokenizer = DebertaTokenizer.fromJson(
        jsonDecode(utf8.decode(texts[classifierTokenizerPath]!)) as Map<String, Object?>,
      );
      final config = jsonDecode(utf8.decode(texts[classifierConfigPath]!)) as Map<String, Object?>;
      return _Loaded(runtime, tokenizer, entailmentIndexOf(config));
    } catch (e) {
      if (identical(_runtime, runtime)) closeEngine();
      if (e is PartsError && e.kind == 'missing') lost();
      rethrow;
    }
  }();

  /// The ENTAILMENT logit of each `(premise, hypothesis)` pair. [signal] ends the wait, never the
  /// runtime.
  Future<List<double>> classify(List<(String, String)> pairs, AbortSignal? signal) async {
    signal?.throwIfAborted();
    final work = () async {
      final loaded = await _load();
      try {
        final out = await loaded.runtime.run(
          'model',
          classifierFeeds(loaded.tokenizer, pairs),
          fetch: const ['logits'],
        );
        final logits = out['logits'];
        if (logits == null) throw const PartsError('failed');
        return entailmentLogits(logits, loaded.entail, pairs.length);
      } on PartsError catch (e) {
        // A runtime that failed is let go: the next question starts it again.
        if (identical(_runtime, loaded.runtime)) closeEngine();
        if (e.kind == 'missing') lost();
        rethrow;
      }
    }();
    if (signal == null) return work;
    final stopped = Completer<List<double>>();
    final remove = signal.addListener(() {
      if (!stopped.isCompleted) stopped.completeError(signal.reason ?? AbortError());
    });
    // The work goes on to its end (the model stays loaded); a late failure is nobody's.
    unawaited(work.then<void>((_) {}, onError: (Object _) {}));
    try {
      return await Future.any([work, stopped.future]);
    } finally {
      remove();
    }
  }

  /// Load the model now (the agent was built to ask it): the first question then finds it ready
  /// instead of waiting past the core's decision time. A failure is said at that question.
  void warm() {
    if (!status.ready) return;
    unawaited(_load().then<void>((_) {}, onError: (Object _) {}));
  }

  /// The core's decision model: the classifier, while it is on this device.
  DecisionModel decisionModel() => _DeviceDecisionModel(this);
}

class _DeviceDecisionModel implements DecisionModel {
  _DeviceDecisionModel(this.device);
  final DeviceDecisionController device;

  @override
  String get name => 'device:${device.model.label}';

  @override
  Future<DecisionAnswer> decide(DecisionQuestion question, DecisionCallOptions options) async {
    final n = question.options.length;
    if (n < 2 || n > nliMaxOptions) {
      throw StateError('the classifier takes 2 to $nliMaxOptions options');
    }
    // Not here (never downloaded, deleted, still downloading): the ordinary call answers.
    if (!device.status.ready) throw StateError('the classifier is not on this device');
    final q = nliQuestionOf(question);
    final premise = nliPremise(q);
    final logits = await device.classify([
      for (final h in nliHypotheses(q)) (premise, h),
    ], options.abortSignal);
    final a = nliAnswer(q, entailmentDistribution(logits));
    // Nothing is billed: no tokens to report.
    return DecisionAnswer(choice: a.choice, confidence: a.confidence);
  }
}

/// The core's question as the classifier sees it.
NliQuestion nliQuestionOf(DecisionQuestion q) => (
  id: q.id,
  prompt: q.prompt,
  options: [for (final o in q.options) (id: o.id, description: o.description)],
  context: q.context,
);
