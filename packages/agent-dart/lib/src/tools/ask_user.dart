// `config.askUser`: the `ask_user` tool, with which the MODEL asks the person ONE closed question
// with 2-6 options and waits for the answer (`tools/ask-user-shared.ts` + `tools/ask-user.ts`).
// A consent-like boundary in two directions: the question is the model's text, checked and
// cleaned before a host sees it; the answer is the person's, only a label that was offered or -
// when allowed - their own words, which go to the model and NEVER into an event. At most
// `maxPerRun` questions a run, each bounded by `timeoutMs` and a stop. Every guard has a test.

import 'dart:async';
import 'dart:convert';

import '../abort.dart';
import '../events.dart';
import '../loop_types.dart';
import '../util.dart';
import 'tool.dart';
import 'wrap.dart';

const askUserTool = 'ask_user';
const askUserTimeoutMs = 300000;
const askUserTimeoutMaxMs = 2147483647;
const askUserMaxPerRun = 3;
const askUserMinOptions = 2;
const askUserMaxOptions = 6;
const askUserQuestionMaxChars = 500;
const askUserLabelMaxChars = 80;
const askUserDescriptionMaxChars = 200;
const askUserOtherMaxChars = 2000;
const askUserTruncated = '... [truncated]';

/// A question as checked and cleaned: what a host shows and an event carries.
class AskUserQuestion {
  const AskUserQuestion({
    required this.question,
    required this.options,
    required this.multiple,
    required this.allowOther,
  });
  final String question;
  final List<AskUserOption> options;
  final bool multiple;
  final bool allowOther;
}

/// What the host's `onQuestion` is given.
class AskUserRequest extends AskUserQuestion {
  AskUserRequest({
    required this.id,
    required AskUserQuestion q,
    this.step,
    this.runId,
    this.subagent,
  }) : super(
         question: q.question,
         options: q.options,
         multiple: q.multiple,
         allowOther: q.allowOther,
       );
  final String id;
  final PlanStep? step;
  final String? runId;
  final ({String id, int depth})? subagent;
}

/// The person's answer: labels picked, their own words, or that they would rather not answer.
sealed class AskUserAnswer {
  const AskUserAnswer();
}

class AskUserChoice extends AskUserAnswer {
  const AskUserChoice(this.choice);
  final List<String> choice;
}

class AskUserOther extends AskUserAnswer {
  const AskUserOther(this.other);
  final String other;
}

class AskUserDeclined extends AskUserAnswer {
  const AskUserDeclined();
}

/// [signal] aborts when the question ends WITHOUT the host's answer.
class AskUserContext {
  const AskUserContext(this.signal);
  final AbortSignal signal;
}

typedef AskUserHandler = FutureOr<AskUserAnswer> Function(
  AskUserRequest request,
  AskUserContext ctx,
);

class AskUserConfig {
  const AskUserConfig({this.onQuestion, this.timeoutMs, this.maxPerRun});
  final AskUserHandler? onQuestion;

  /// Default 300 000 (5 minutes); 0: no limit of its own; negative: a configuration error.
  final int? timeoutMs;

  /// Questions one run may ask. Default 3.
  final int? maxPerRun;
}

/// `askUser` resolved: `timeoutMs` 0 = no limit.
class AskUserSettings {
  const AskUserSettings({required this.timeoutMs, required this.maxPerRun});
  final int timeoutMs;
  final int maxPerRun;
}

/// A bad `ask_user` input: the tool call fails with this message, which says what to fix.
class AskUserInputError extends NamedError {
  AskUserInputError(this.message);
  @override
  final String message;
  @override
  String get name => 'AskUserInputError';
}

/// `config.askUser` as the agent uses it (null when off). [raw]: null, a bool or [AskUserConfig].
({AskUserSettings settings, AskUserHandler? onQuestion})? resolveAskUser(Object? raw) {
  if (raw == null || raw == false) return null;
  if (raw == true) {
    return (
      settings: const AskUserSettings(timeoutMs: askUserTimeoutMs, maxPerRun: askUserMaxPerRun),
      onQuestion: null,
    );
  }
  if (raw is! AskUserConfig) {
    throw ArgumentError('askUser must be true, false or AskUserConfig');
  }
  final t = raw.timeoutMs;
  if (t != null && t < 0) {
    throw ArgumentError(
      'askUser.timeoutMs must be a number of at least 0 (0 or Infinity: no limit) (got $t)',
    );
  }
  final m = raw.maxPerRun;
  if (m != null && m < 1) {
    throw ArgumentError('askUser.maxPerRun must be a whole number of at least 1 (got $m)');
  }
  return (
    settings: AskUserSettings(
      timeoutMs: t == null ? askUserTimeoutMs : (t == 0 || t > askUserTimeoutMaxMs ? 0 : t),
      maxPerRun: m ?? askUserMaxPerRun,
    ),
    onQuestion: raw.onQuestion,
  );
}

final _invisible = RegExp(
  r'[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]',
);

/// The model's text as a person may be shown it.
String cleanAskUserText(Object? raw, [bool oneLine = false]) {
  if (raw is! String) return '';
  final text = raw.replaceAll(RegExp(r'\r\n?'), '\n').replaceAll(_invisible, '');
  return (oneLine
          ? text.replaceAll(RegExp(r'\s+'), ' ')
          : text.replaceAll('\t', ' ').replaceAll(RegExp(r'\n{3,}'), '\n\n'))
      .trim();
}

AskUserInputError _fix(String problem) => AskUserInputError(
  '$askUserTool was not asked: $problem. Fix the arguments and call $askUserTool again - or decide yourself, and say what you assumed.',
);

bool _flagOf(Object? value, String name) {
  if (value == null) return false;
  if (value is! bool) throw _fix('"$name" must be true or false');
  return value;
}

/// Check and clean the model's `ask_user` arguments. Throws [AskUserInputError].
AskUserQuestion checkAskUserInput(Object? raw) {
  if (raw is! Map) {
    throw _fix('the arguments must be an object { question, options, multiple?, allowOther? }');
  }
  final question = cleanAskUserText(raw['question']);
  if (question.isEmpty) throw _fix('"question" must be a non-empty text');
  if (question.length > askUserQuestionMaxChars) {
    throw _fix('"question" is ${question.length} characters; keep it to $askUserQuestionMaxChars');
  }
  final rawOptions = raw['options'];
  if (rawOptions is! List) {
    throw _fix('"options" must be a list of $askUserMinOptions-$askUserMaxOptions options');
  }
  if (rawOptions.length < askUserMinOptions || rawOptions.length > askUserMaxOptions) {
    throw _fix('give $askUserMinOptions to $askUserMaxOptions options (got ${rawOptions.length})');
  }
  final options = <AskUserOption>[];
  final seen = <String>{};
  for (var i = 0; i < rawOptions.length; i += 1) {
    final at = 'option ${i + 1}';
    final item = rawOptions[i];
    final o = item is String ? {'label': item} : item;
    if (o is! Map) throw _fix('$at must be { label, description? }');
    final label = cleanAskUserText(o['label'], true);
    if (label.isEmpty) throw _fix('$at needs a non-empty "label"');
    if (label.length > askUserLabelMaxChars) {
      throw _fix(
        'the label of $at is ${label.length} characters; keep it to $askUserLabelMaxChars',
      );
    }
    final key = label.toLowerCase();
    if (seen.contains(key)) {
      throw _fix('two options have the label "$label"; labels must differ');
    }
    seen.add(key);
    if (o['description'] != null && o['description'] is! String) {
      throw _fix('the description of $at must be a text');
    }
    final description = cleanAskUserText(o['description'], true);
    if (description.length > askUserDescriptionMaxChars) {
      throw _fix(
        'the description of $at is ${description.length} characters; keep it to $askUserDescriptionMaxChars',
      );
    }
    options.add(AskUserOption(label: label, description: description.isEmpty ? null : description));
  }
  return AskUserQuestion(
    question: question,
    options: options,
    multiple: _flagOf(raw['multiple'], 'multiple'),
    allowOther: _flagOf(raw['allowOther'], 'allowOther'),
  );
}

/// Check the host's answer against the question: null + the reason when it is not an answer.
({AskUserAnswer? value, String? reason}) checkAskUserAnswer(AskUserQuestion q, Object? raw) {
  switch (raw) {
    case AskUserDeclined():
      return (value: raw, reason: null);
    case AskUserOther(:final other):
      if (!q.allowOther) {
        return (
          value: null,
          reason: 'the question did not allow an answer in the person\u2019s own words',
        );
      }
      final text = cleanAskUserText(other);
      if (text.isEmpty) return (value: null, reason: 'other must be a non-empty text');
      return (
        value: AskUserOther(
          text.length > askUserOtherMaxChars
              ? '${text.substring(0, askUserOtherMaxChars)}$askUserTruncated'
              : text,
        ),
        reason: null,
      );
    case AskUserChoice(:final choice):
      if (choice.isEmpty) {
        return (value: null, reason: 'choice must be a non-empty list of labels');
      }
      final offered = q.options.map((o) => o.label).toSet();
      final picked = <String>[];
      for (final label in choice) {
        if (!offered.contains(label)) {
          return (value: null, reason: 'choice holds a label that was not offered');
        }
        if (picked.contains(label)) return (value: null, reason: 'choice names a label twice');
        picked.add(label);
      }
      if (!q.multiple && picked.length > 1) {
        return (value: null, reason: 'the question allowed one option only');
      }
      return (value: AskUserChoice(picked), reason: null);
    default:
      return (value: null, reason: 'the answer is not an object');
  }
}

const _goOn =
    'Do not ask again: go on with your best judgment, and say in your answer what you assumed.';

String _quote(String s) => jsonEncode(s);

/// The tool's result, in plain words (`askUserResultText`).
String askUserResultText(Object kind, {AskUserAnswer? answer, int? maxPerRun}) {
  if (answer is AskUserChoice) {
    return 'The user chose: ${answer.choice.map(_quote).join(', ')}. Go on with that.';
  }
  if (answer is AskUserOther) {
    return 'The user did not pick an option and answered in their own words: ${_quote(answer.other)}. Go on with that.';
  }
  if (answer is AskUserDeclined) return 'The user chose not to answer. $_goOn';
  return switch (kind) {
    'timeout' => 'The user did not answer in time. $_goOn',
    'cap' =>
      'You have already asked the user $maxPerRun question(s) in this run - the most allowed. Do not ask again: decide yourself, and say in your answer what you assumed.',
    _ => 'The question could not be put to the user or was not answered. $_goOn',
  };
}

const askUserInputSchema = <String, Object?>{
  'type': 'object',
  'properties': {
    'question': {
      'type': 'string',
      'description':
          'One short question for the user, at most $askUserQuestionMaxChars characters.',
    },
    'options': {
      'type': 'array',
      'description': '$askUserMinOptions to $askUserMaxOptions options the user picks from.',
      'items': {
        'type': 'object',
        'properties': {
          'label': {
            'type': 'string',
            'description':
                'What the user picks: short and distinct, at most $askUserLabelMaxChars characters.',
          },
          'description': {
            'type': 'string',
            'description':
                'Optional: one line under the label, at most $askUserDescriptionMaxChars characters.',
          },
        },
        'required': ['label'],
        'additionalProperties': false,
      },
    },
    'multiple': {
      'type': 'boolean',
      'description': 'true: the user may pick several options. Default false.',
    },
    'allowOther': {
      'type': 'boolean',
      'description': 'true: the user may answer in their own words instead. Default false.',
    },
  },
  'required': ['question', 'options'],
  'additionalProperties': false,
};

const askUserPromptHint =
    '{ question: string, options: { label: string, description?: string }[], multiple?: boolean, allowOther?: boolean }';

String askUserDescription(int maxPerRun) =>
    'Ask the user ONE closed question with $askUserMinOptions-$askUserMaxOptions options and wait for the answer. '
    'Use it only when the work cannot be done well without a choice only the user can make (the options change the result, and no sensible default exists) - never for what the tools, the conversation or a sensible default can settle. '
    'Give one short question and short, distinct labels (a one-line description under a label is optional); "multiple": true lets the user pick several, "allowOther": true lets them answer in their own words. '
    'The result says what the user chose, or that they did not answer - then go on with your best judgment and say what you assumed. At most $maxPerRun question(s) per run.';

const askUserPlannerNote =
    'The executor can ask the user ONE closed question with $askUserMinOptions-$askUserMaxOptions options (the $askUserTool tool). This is the one exception to "never ask the user": plan such a step only when the request leaves a choice that only the user can make (the options change the result, and no sensible default exists), as its own step before the work that depends on the answer. Anything the tools, the conversation or a sensible default can settle is not asked.';

const askUserExecutorNote =
    'If the current step cannot be done well without a choice only the user can make, call $askUserTool with one short question and $askUserMinOptions-$askUserMaxOptions short options instead of guessing, then go on with the answer. If the user declined or did not answer, go on with your best judgment and say what you assumed. Never ask what the tools, the conversation or a sensible default can settle, and never ask the same thing twice.';

/// Internal - one run's way to the person.
class AskUserChannel {
  AskUserChannel({required this.handler, required this.settings, int asked = 0})
    : asked = AskedCount(asked),
      subagent = null;

  /// [channel] for a subagent the host defined: the same handler, settings and count, every
  /// question marked with [subagent] (`routeAskUser`).
  AskUserChannel.routed(AskUserChannel channel, this.subagent)
    : handler = channel.handler,
      settings = channel.settings,
      asked = channel.asked;
  final AskUserHandler handler;
  final AskUserSettings settings;

  /// The questions asked so far in the run the host started.
  final AskedCount asked;

  /// Set for a subagent the host defined: every question it asks says so.
  final ({String id, int depth})? subagent;
}

class AskedCount {
  AskedCount(this.count);
  int count;
}

/// Put one `ask_user` call's question to the host and wait (`askTheUser`). Returns the text the
/// model reads; a stop throws the run's reason.
Future<String> askTheUser({
  required AskUserChannel channel,
  required Object? raw,
  PlanStep? step,
  String? runId,
  ({String id, int depth})? subagent,
  AbortSignal? signal,
  void Function(AgentEvent event)? emit,
  void Function() Function()? pause,
  void Function(String message)? log,
}) async {
  final q = checkAskUserInput(raw);
  final settings = channel.settings;
  if (channel.asked.count >= settings.maxPerRun) {
    log?.call(
      '[ask_user] not asked: ${settings.maxPerRun} question(s) were already asked in this run (askUser.maxPerRun)',
    );
    return askUserResultText('cap', maxPerRun: settings.maxPerRun);
  }
  if (signal?.aborted == true) throw signal!.reason ?? AbortError();
  channel.asked.count += 1;
  final id = randomUuid();
  final request = AskUserRequest(id: id, q: q, step: step, runId: runId, subagent: subagent);
  emit?.call(
    UserQuestionAskedEvent(
      id: id,
      question: q.question,
      options: q.options,
      multiple: q.multiple,
      allowOther: q.allowOther,
      step: step,
      subagent: subagent,
    ),
  );
  final controller = AbortController();
  final resume = pause?.call();
  final done = Completer<(String, Object?)>();
  Timer? timer;
  if (settings.timeoutMs > 0) {
    timer = Timer(Duration(milliseconds: settings.timeoutMs), () {
      if (!done.isCompleted) done.complete(('timeout', null));
    });
  }
  final remove = signal?.addListener(() {
    if (!done.isCompleted) done.complete(('stopped', null));
  });
  unawaited(
    Future.sync(() => channel.handler(request, AskUserContext(controller.signal))).then(
      (v) {
        if (!done.isCompleted) done.complete(('answer', v));
      },
      onError: (Object e) {
        if (!done.isCompleted) done.complete(('error', e));
      },
    ),
  );
  final (kind, value) = await done.future;
  resume?.call();
  timer?.cancel();
  remove?.call();
  switch (kind) {
    case 'stopped':
      controller.abort(AbortError('the run was stopped while the question waited'));
      emit?.call(UserQuestionAnsweredEvent(id: id, action: 'stopped', automatic: true));
      throw signal?.reason ?? AbortError();
    case 'timeout':
      controller.abort(
        TimeoutError('no answer within ${settings.timeoutMs} ms (askUser.timeoutMs)'),
      );
      emit?.call(UserQuestionAnsweredEvent(id: id, action: 'timeout', automatic: true));
      return askUserResultText('timeout');
    case 'error':
      controller.abort(value);
      final name = errorName(value) ?? 'error';
      log?.call(
        "[ask_user] the host's onQuestion failed (${name.length > 40 ? name.substring(0, 40) : name}); the question counts as not answered",
      );
      emit?.call(
        UserQuestionAnsweredEvent(
          id: id,
          action: 'declined',
          automatic: true,
          reason: 'handler-error',
        ),
      );
      return askUserResultText('no-answer');
  }
  final checked = checkAskUserAnswer(q, value);
  final answer = checked.value;
  if (answer == null) {
    log?.call("[ask_user] the host's answer was not used: ${checked.reason}");
    emit?.call(
      UserQuestionAnsweredEvent(
        id: id,
        action: 'declined',
        automatic: true,
        reason: 'invalid-answer',
      ),
    );
    return askUserResultText('no-answer');
  }
  emit?.call(
    UserQuestionAnsweredEvent(
      id: id,
      action: switch (answer) {
        AskUserChoice() => 'choice',
        AskUserOther() => 'other',
        AskUserDeclined() => 'declined',
      },
      automatic: false,
      choice: answer is AskUserChoice ? List.of(answer.choice) : null,
    ),
  );
  return askUserResultText('answer', answer: answer);
}

/// A tool's result as a LOG line may show it: `ask_user`'s may hold the person's own words.
Object? toolResultForLog(String name, Object? output) =>
    name == askUserTool ? '[the answer to the question is not logged]' : output;

/// The `ask_user` tool. Its question goes through the run's channel.
AgentTool createAskUserTool(int maxPerRun, void Function(String message) log) => AgentTool(
  description: askUserDescription(maxPerRun),
  inputSchema: askUserInputSchema,
  promptHint: askUserPromptHint,
  execute: (input, options) {
    final run = toolRunContextOf(options);
    final channel = run?.askUser;
    if (run == null || channel == null) {
      throw StateError('$askUserTool can only be called inside a run');
    }
    return askTheUser(
      channel: channel,
      raw: input,
      step: run.step,
      runId: run.runId,
      // The closest asker: a helper the model started (the run's own mark), else the subagent
      // the channel was routed for.
      subagent: run.subagent ?? channel.subagent,
      signal: options.abortSignal ?? run.signal,
      emit: run.emit,
      pause: run.clock?.pause,
      log: log,
    );
  },
);
