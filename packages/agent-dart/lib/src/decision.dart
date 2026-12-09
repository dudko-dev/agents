// `config.decisionModel` (`decision.ts`): a small, fast model that does not write text - it
// answers a closed question with one of the options and a probability. The agent asks it where an
// ordinary model call only picks from a list: the replanner's continue / finish, a pipeline node's
// route, the triage (`planning: 'auto'`). Everything it says passes [askDecisionModel]: below the
// threshold, on an error, on a timeout, or when the answer is not one of the options, the ordinary
// model call runs exactly as it does without this feature.
//
// NEVER a security control. It is not consulted for tool approval or for anything that lets the
// model do more: those stay in code. A wrong answer here costs a step, not a breach.

import 'dart:async';

import 'abort.dart';
import 'events.dart';
import 'json.dart';
import 'loop_types.dart';

class DecisionOption {
  const DecisionOption({required this.id, this.description});

  /// What the model answers with. Unique within a question.
  final String id;

  /// When this option applies. Without one the option is judged by its id alone.
  final String? description;
}

class DecisionQuestion {
  const DecisionQuestion({
    required this.id,
    required this.prompt,
    required this.options,
    this.context,
  });

  /// Names the question in events ('replan', 'route', 'triage').
  final String id;
  final String prompt;
  final List<DecisionOption> options;

  /// What the question is about: the text the ordinary model call would have been given.
  final String? context;
}

class DecisionCallOptions {
  const DecisionCallOptions({this.abortSignal});

  /// Aborts when the run stops or the decision's time is up.
  final AbortSignal? abortSignal;
}

class DecisionAnswer {
  const DecisionAnswer({required this.choice, required this.confidence, this.usage});

  /// One of the question's option ids, exactly.
  final Object? choice;

  /// The probability that [choice] is right, 0..1.
  final Object? confidence;

  /// Tokens the API says it billed, when it says. Never estimated.
  final ({int? inputTokens, int? outputTokens})? usage;
}

/// The whole interface (`IDecisionModel`): questions in, a choice with a probability out.
abstract interface class DecisionModel {
  /// For events and logs.
  String? get name;
  Future<DecisionAnswer> decide(DecisionQuestion question, DecisionCallOptions options);
}

/// A [DecisionModel] from a function (an implementation of yours in a few lines).
class FunctionDecisionModel implements DecisionModel {
  FunctionDecisionModel(this._decide, {this.name});
  final FutureOr<DecisionAnswer> Function(DecisionQuestion question, DecisionCallOptions options)
  _decide;
  @override
  final String? name;
  @override
  Future<DecisionAnswer> decide(DecisionQuestion question, DecisionCallOptions options) async =>
      _decide(question, options);
}

/// `config.decision` (`IDecisionConfig`).
class DecisionConfig {
  const DecisionConfig({
    this.confidenceThreshold,
    this.timeoutMs,
    this.replan,
    this.route,
    this.triage,
  });

  /// A decision is used only when its confidence is at least this. Default 0.8.
  final double? confidenceThreshold;

  /// The whole call, in ms; past it the ordinary model call runs. Default 5000. 0 = no limit.
  final int? timeoutMs;

  /// Ask it for the replanner's continue / finish. Default true.
  final bool? replan;

  /// Ask it for a pipeline node's route. Default true.
  final bool? route;

  /// Ask it the triage question (`planning: 'auto'`). Default true.
  final bool? triage;
}

const defaultDecisionConfidenceThreshold = 0.8;
const defaultDecisionTimeoutMs = 5000;

/// 'replan' | 'route' | 'triage'
typedef DecisionPoint = String;

/// 'low-confidence' | 'invalid-choice' | 'invalid-confidence' | 'error' | 'timeout' |
/// 'needs-model'
typedef DecisionFallbackReason = String;

class DecisionOutcome {
  const DecisionOutcome({
    required this.accepted,
    this.choice,
    this.confidence,
    required this.threshold,
    this.reason,
    this.error,
    required this.durationMs,
    this.usage,
  });
  final bool accepted;
  final String? choice;
  final double? confidence;
  final double threshold;
  final DecisionFallbackReason? reason;
  final String? error;
  final int durationMs;
  final ({int? inputTokens, int? outputTokens})? usage;

  DecisionOutcome notAccepted(DecisionFallbackReason why) => DecisionOutcome(
    accepted: false,
    choice: choice,
    confidence: confidence,
    threshold: threshold,
    reason: why,
    error: error,
    durationMs: durationMs,
    usage: usage,
  );
}

double decisionThreshold(DecisionConfig? config) {
  final t = config?.confidenceThreshold;
  return t != null && t.isFinite ? t : defaultDecisionConfidenceThreshold;
}

int _decisionTimeout(DecisionConfig? config) {
  final t = config?.timeoutMs;
  return t != null && t >= 0 ? t : defaultDecisionTimeoutMs;
}

const _maxErrorChars = 300;

String _messageOf(Object? err) {
  final text = errorMessage(err);
  return text.length > _maxErrorChars ? '${text.substring(0, _maxErrorChars)}…' : text;
}

/// Ask one question and judge the answer. Resolves with an outcome whatever the model does - a
/// refusal, a slow answer and a made-up option are all "not accepted", never an exception. Only a
/// stop of the run ([signal]) throws.
Future<DecisionOutcome> askDecisionModel(
  DecisionModel model,
  DecisionQuestion question, [
  DecisionConfig? config,
  AbortSignal? signal,
]) async {
  final threshold = decisionThreshold(config);
  final timeoutMs = _decisionTimeout(config);
  final watch = Stopwatch()..start();
  DecisionOutcome rejected(
    DecisionFallbackReason reason, {
    String? error,
    String? choice,
    double? confidence,
    ({int? inputTokens, int? outputTokens})? usage,
  }) => DecisionOutcome(
    accepted: false,
    threshold: threshold,
    reason: reason,
    error: error,
    choice: choice,
    confidence: confidence,
    durationMs: watch.elapsedMilliseconds,
    usage: usage,
  );

  signal?.throwIfAborted();
  final controller = AbortController();
  final done = Completer<Object?>();
  const timedOut = #timedOut;
  Timer? timer;
  void Function()? removeAbort;
  // A `decide` that ignores its signal must not hold the run: the race ends at the deadline, and
  // what the call does afterwards is nobody's business (its late failure is swallowed).
  unawaited(
    Future.sync(() => model.decide(question, DecisionCallOptions(abortSignal: controller.signal)))
        .then(
          (a) {
            if (!done.isCompleted) done.complete(a);
          },
          onError: (Object e) {
            if (!done.isCompleted) done.completeError(e);
          },
        ),
  );
  if (timeoutMs > 0) {
    timer = Timer(Duration(milliseconds: timeoutMs), () {
      if (!done.isCompleted) done.complete(timedOut);
    });
  }
  if (signal != null) {
    removeAbort = signal.addListener(() {
      if (!done.isCompleted) done.completeError(signal.reason ?? AbortError());
    });
  }
  Object? answer;
  try {
    answer = await done.future;
  } catch (err) {
    if (signal?.aborted == true) rethrow;
    return rejected('error', error: _messageOf(err));
  } finally {
    timer?.cancel();
    removeAbort?.call();
    controller.abort();
  }
  if (answer == timedOut) {
    return rejected('timeout', error: 'no answer within $timeoutMs ms');
  }
  final a = answer as DecisionAnswer?;
  final usage = a?.usage;
  final choice = a?.choice;
  if (choice is! String || !question.options.any((o) => o.id == choice)) {
    return rejected(
      'invalid-choice',
      usage: usage,
      error:
          'not one of the options: ${_messageOf(choice == null ? 'undefined' : jsonStringify(choice))}',
    );
  }
  final raw = a!.confidence;
  final confidence = raw is num ? raw.toDouble() : null;
  if (confidence == null || !confidence.isFinite || confidence < 0 || confidence > 1) {
    return rejected('invalid-confidence', usage: usage, choice: choice);
  }
  if (confidence < threshold) {
    return rejected('low-confidence', usage: usage, choice: choice, confidence: confidence);
  }
  return DecisionOutcome(
    accepted: true,
    choice: choice,
    confidence: confidence,
    threshold: threshold,
    durationMs: watch.elapsedMilliseconds,
    usage: usage,
  );
}

DecisionEvent decisionEventOf(
  DecisionPoint point,
  DecisionOutcome outcome, [
  DecisionModel? model,
]) => DecisionEvent(
  point: point,
  accepted: outcome.accepted,
  choice: outcome.choice,
  confidence: outcome.confidence,
  threshold: outcome.threshold,
  reason: outcome.reason,
  error: outcome.error,
  durationMs: outcome.durationMs,
  model: model?.name != null && model!.name!.isNotEmpty ? model.name : null,
);

int _tokens(int? n) => n != null && n > 0 ? n : 0;

/// What one question cost: the tokens the API reported (zero when it reported none - nothing is
/// estimated) and ONE decision call.
Usage decisionUsageOf(DecisionOutcome outcome) {
  final input = _tokens(outcome.usage?.inputTokens);
  final output = _tokens(outcome.usage?.outputTokens);
  return Usage(
    inputTokens: input,
    outputTokens: output,
    totalTokens: input + output,
    decisionCalls: 1,
  );
}

/// The replanner's question. `revise` is an option so that the model can say "neither": a
/// revised plan is text, which a decision model cannot write.
const replanDecisionOptions = [
  DecisionOption(
    id: 'continue',
    description:
        'The remaining plan is still right: the next planned step should run as it is written.',
  ),
  DecisionOption(
    id: 'finish',
    description:
        'The request is already fully satisfied by the completed steps: no more steps are needed.',
  ),
  DecisionOption(
    id: 'revise',
    description: 'The remaining plan no longer fits (a step failed, was blocked, or showed the plan is wrong): it must be rewritten.',
  ),
];

DecisionQuestion replanDecisionQuestion(String context) => DecisionQuestion(
  id: 'replan',
  prompt: 'An agent is working through a plan and has just finished a step. Given the request, the plan and the results so far, what should happen next?',
  options: replanDecisionOptions,
  context: context,
);

DecisionQuestion routeDecisionQuestion(
  List<({String label, String? description})> routes,
  String context,
) => DecisionQuestion(
  id: 'route',
  prompt: 'One step of a pipeline has answered. Which ONE route does its answer take?',
  options: [for (final r in routes) DecisionOption(id: r.label, description: r.description)],
  context: context,
);
