// The Decisions role ON THIS DEVICE (the app's `device-models/nli.ts`, ported word for word and
// held to it by `test/fixtures/decision_nli.json`, `tool/gen_device_extras.mjs`): a zero-shot NLI
// classifier (mDeBERTa-v3 XNLI, multilingual) answers the agent's closed questions. Pure: what the
// model is given and how its answer is read - `classifier.dart` runs it and makes it the core's
// `DecisionModel`.
//
// An NLI model judges whether a HYPOTHESIS follows from a PREMISE. The premise is what the question
// is about (the request, for the triage; the end of the plan's record, for the replan); each option
// is a hypothesis. The probabilities are the softmax of the ENTAILMENT logits over the options (the
// zero-shot pipeline's single label): a real distribution the model computed, so the core's
// threshold means something. A weaker judge than a decision model made for this: its threshold is
// the one the app MEASURED on the agent's own questions ([deviceDecisionThreshold]).

import 'dart:math' as math;

/// The confidence the classifier must reach before its answer is used (the core's
/// `decision.confidenceThreshold`) - the app's `DEVICE_DECISION_THRESHOLD`, MEASURED there on the
/// real weights (`tests/decision-device.test.ts`, 2026-12-08: the triage - 9 of 9 right at 0.7;
/// the replan never reached 0.6, so it always falls back to the replanner). Change it, or the
/// hypotheses, only with a new measurement there.
const deviceDecisionThreshold = 0.7;

/// The same, for the classifier's FLOAT16 weights (`mdebertaXnliFp16`, iOS / macOS on CoreML) - the
/// app's `DEVICE_DECISION_THRESHOLD_FP16`, MEASURED there the same way on the same labelled set
/// (`tests/decision-device.test.ts` with DEVICE_DECISION_DTYPE=fp16, 2026-12-17): they answer as
/// the float32 model does, surer and often wrongly so - the triage 25 of 30 right at 0.7, 16 of 17
/// at 0.94, 5 of 5 at 0.995; the replan wrong at 0.9931, so it answers nothing above 0.9932 and
/// falls back to the replanner, as the 8-bit weights' does at 0.7. Change it only with a new
/// measurement there.
const deviceDecisionThresholdFp16 = 0.995;

/// What the model reads at most of the premise: mDeBERTa takes 512 tokens with the hypothesis.
const nliPremiseChars = 1200;

/// The longest hypothesis sent.
const nliHypothesisChars = 300;

/// At most this many options (a pipeline's routes); more are not asked.
const nliMaxOptions = 12;

/// The agent's own questions as statements an NLI model can judge (the option descriptions are
/// written for a decision API: instructions, not claims) - the app's, chosen there among three
/// wordings on its labelled set. Anything else - a pipeline's routes - uses its descriptions.
const nliHypothesesOf = {
  'triage': {
    'direct': 'This is a short question or a single small action.',
    'plan': 'This asks for several different tasks to be done one after another.',
    'graph': 'This is a large project for several agents working together.',
  },
  'replan': {
    'continue': 'More steps of the plan are still needed.',
    'finish': 'Everything the user asked for has been done.',
    'revise': 'A step failed.',
  },
};

/// A question as the classifier sees it (the core's `DecisionQuestion`, its options' ids and
/// descriptions).
typedef NliQuestion = ({
  String id,
  String prompt,
  List<({String id, String? description})> options,
  String? context,
});

// JavaScript's `trim()`: its WhiteSpace and LineTerminator (Dart's own trim also takes U+0085).
final _jsSpace = RegExp(
  '^[\t\n\u000B\f\r    -     　﻿]+|'
  '[\t\n\u000B\f\r    -     　﻿]+\$',
);

/// [text] trimmed as JavaScript trims it.
String jsTrim(String text) => text.replaceAll(_jsSpace, '');

String _clip(String text, int max) => text.length > max ? text.substring(0, max) : text;

/// The premise: for the triage, the request itself (the part after "The request:"); otherwise the
/// END of the context (the latest results), bounded.
String nliPremise(NliQuestion q) {
  final context = jsTrim(q.context ?? q.prompt);
  const marker = 'The request:';
  final at = context.lastIndexOf(marker);
  final body = q.id == 'triage' && at >= 0
      ? jsTrim(context.substring(at + marker.length))
      : context;
  return body.length > nliPremiseChars ? body.substring(body.length - nliPremiseChars) : body;
}

/// One hypothesis per option, in the options' order.
List<String> nliHypotheses(NliQuestion q) => [
  for (final o in q.options)
    _clip(
      nliHypothesesOf[q.id]?[o.id] ??
          (o.description == null ? null : jsTrim(o.description!)) ??
          o.id,
      nliHypothesisChars,
    ),
];

/// The softmax of the options' entailment logits: their probabilities, summing to 1.
List<double> entailmentDistribution(List<double> logits) {
  if (logits.isEmpty || logits.any((x) => !x.isFinite)) throw StateError('not a distribution');
  final top = logits.reduce(math.max);
  final exps = [for (final x in logits) math.exp(x - top)];
  final sum = exps.fold(0.0, (a, b) => a + b);
  return [for (final e in exps) e / sum];
}

/// The choice and its probability.
({String choice, double confidence}) nliAnswer(NliQuestion q, List<double> probabilities) {
  if (probabilities.length != q.options.length) throw StateError('one score per option');
  var best = 0;
  for (var i = 1; i < probabilities.length; i++) {
    if (probabilities[i] > probabilities[best]) best = i;
  }
  return (choice: q.options[best].id, confidence: probabilities[best]);
}
