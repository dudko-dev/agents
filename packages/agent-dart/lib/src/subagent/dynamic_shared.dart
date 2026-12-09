// Dynamic subagents (`config.subagents.dynamic`): the rules of the `spawn_subagent` tool, with
// which the MODEL starts a helper agent for a sub-task (`subagent/dynamic-shared.ts`, the same
// rules and the same words).
//
// This is a privilege boundary. A helper is started by model-written text, so everything here
// only NARROWS what the parent run has: its tools by name, a share of what is left of its
// budgets, one more level of depth. Nothing the model writes can name a model, a provider, a
// limit or an approval mode - the tool's input has no such parameter and any other key is
// refused. Every guard has a test (test/subagent_test.dart) and a mutation check.

import 'dart:async';

import '../abort.dart';
import '../events.dart';
import '../json.dart';
import '../limits.dart';
import '../loop_types.dart';

const spawnSubagentTool = 'spawn_subagent';

/// What a child gets when the model names no tools: 'read-only' | 'all'.
typedef SubagentDefaultTools = String;

/// `subagents.dynamic` as an object (`IDynamicSubagentsConfig`).
class DynamicSubagentsConfig {
  const DynamicSubagentsConfig({
    this.maxDepth,
    this.maxChildren,
    this.maxConcurrent,
    this.budgetShare,
    this.minTokens,
    this.timeoutMs,
    this.defaultTools,
  });

  /// How deep helpers may nest: 1 (default) = the run's helpers cannot start helpers of their
  /// own. At most [subagentMaxDepthLimit].
  final int? maxDepth;

  /// Helpers one run may start, the helpers of its helpers included. Default 8.
  final int? maxChildren;

  /// Helpers of ONE parent running at once; further calls wait. Default 3.
  final int? maxConcurrent;

  /// The share of what is LEFT of the parent's budgets one helper may take: 0 < share <= 1.
  /// Default 0.5.
  final double? budgetShare;

  /// A helper is not started with fewer tokens than this. Default 2000.
  final int? minTokens;

  /// Time limit of one helper, in ms (0 = none). Default 300000. It does not run while a person
  /// is asked something in the calling run or below it.
  final int? timeoutMs;

  /// What a helper gets when the model names no tools. Default 'read-only'.
  final SubagentDefaultTools? defaultTools;
}

/// `config.subagents` (`ISubagentsConfig`).
class SubagentsConfig {
  const SubagentsConfig({this.dynamic});

  /// Let the model start helper agents itself (the spawn_subagent tool): true or a
  /// [DynamicSubagentsConfig]. Off unless set.
  final Object? dynamic;
}

class ResolvedDynamicSubagents {
  const ResolvedDynamicSubagents({
    required this.maxDepth,
    required this.maxChildren,
    required this.maxConcurrent,
    required this.budgetShare,
    required this.minTokens,
    required this.timeoutMs,
    required this.defaultTools,
  });
  final int maxDepth;
  final int maxChildren;
  final int maxConcurrent;
  final double budgetShare;
  final int minTokens;
  final int timeoutMs;
  final SubagentDefaultTools defaultTools;
}

const subagentDefaults = ResolvedDynamicSubagents(
  maxDepth: 1,
  maxChildren: 8,
  maxConcurrent: 3,
  budgetShare: 0.5,
  minTokens: 2000,
  timeoutMs: 300000,
  defaultTools: 'read-only',
);

/// Whatever the host configures, helpers never nest deeper than this.
const subagentMaxDepthLimit = 4;
const subagentTaskMaxChars = 8000;
const subagentRoleMaxChars = 2000;
const subagentMaxToolNames = 64;

int _wholeNumber(Object? value, String name, int min, [int? max]) {
  if (value is! int || value < min || (max != null && value > max)) {
    throw ArgumentError(
      'subagents.dynamic.$name must be a whole number >= $min${max != null ? ' and <= $max' : ''}, got: ${jsonStringify(value)}',
    );
  }
  return value;
}

/// The effective settings, or null when the feature is off. A bad value is a configuration
/// error, thrown when the agent is created.
ResolvedDynamicSubagents? resolveDynamicSubagents(SubagentsConfig? subagents) {
  final dynamic = subagents?.dynamic;
  if (dynamic == null || dynamic == false) return null;
  final DynamicSubagentsConfig c;
  if (dynamic == true) {
    c = const DynamicSubagentsConfig();
  } else if (dynamic is DynamicSubagentsConfig) {
    c = dynamic;
  } else {
    throw ArgumentError('subagents.dynamic must be a bool or a DynamicSubagentsConfig');
  }
  const d = subagentDefaults;
  final budgetShare = c.budgetShare ?? d.budgetShare;
  if (!(budgetShare > 0) || budgetShare > 1) {
    throw ArgumentError(
      'subagents.dynamic.budgetShare must be a number above 0 and at most 1, got: ${jsonStringify(budgetShare)}',
    );
  }
  final defaultTools = c.defaultTools ?? d.defaultTools;
  if (defaultTools != 'read-only' && defaultTools != 'all') {
    throw ArgumentError(
      "subagents.dynamic.defaultTools must be 'read-only' | 'all', got: ${jsonStringify(defaultTools)}",
    );
  }
  return ResolvedDynamicSubagents(
    maxDepth: _wholeNumber(c.maxDepth ?? d.maxDepth, 'maxDepth', 1, subagentMaxDepthLimit),
    maxChildren: _wholeNumber(c.maxChildren ?? d.maxChildren, 'maxChildren', 1),
    maxConcurrent: _wholeNumber(c.maxConcurrent ?? d.maxConcurrent, 'maxConcurrent', 1),
    budgetShare: budgetShare,
    minTokens: _wholeNumber(c.minTokens ?? d.minTokens, 'minTokens', 1),
    timeoutMs: _wholeNumber(c.timeoutMs ?? d.timeoutMs, 'timeoutMs', 0),
    defaultTools: defaultTools,
  );
}

/// A spawn that was refused: the model reads the message as the tool's error and can correct
/// the call or carry on without a helper.
class SubagentSpawnError extends NamedError {
  SubagentSpawnError(String message) : _message = '$spawnSubagentTool: $message';
  final String _message;
  @override
  String get name => 'SubagentSpawnError';
  @override
  String get message => _message;
}

// ── the tool's input ─────────────────────────────────────────────────────

/// The WHOLE input: a task, an optional role, an optional list of the caller's own tool names.
const spawnInputSchema = <String, Object?>{
  'type': 'object',
  'properties': {
    'task': {
      'type': 'string',
      'description':
          'The complete, self-contained sub-task. The helper sees nothing of your context except this text: include every fact, id and constraint it needs, and say what to return.',
    },
    'role': {
      'type': 'string',
      'description':
          'Optional: who the helper should be for this task and how to work, in a sentence or two (e.g. "a careful code reviewer; report only real bugs").',
    },
    'tools': {
      'type': 'array',
      'items': {'type': 'string'},
      'description':
          'Optional: the names of YOUR tools the helper may use. Only tools you have can be named. Omit it for the default set; pass [] for a helper that only reasons.',
    },
  },
  'required': ['task'],
  'additionalProperties': false,
};

const spawnInputHint = '{ task: string, role?: string, tools?: string[] }';

class SpawnInput {
  const SpawnInput({required this.task, this.role, this.tools});
  final String task;
  final String? role;
  final List<String>? tools;
}

const _spawnInputKeys = ['task', 'role', 'tools'];

/// Validate what the model passed. Any key that is not in the schema is REFUSED, not ignored.
SpawnInput cleanSpawnInput(Object? raw) {
  if (raw is! Map) {
    throw SubagentSpawnError('the input must be an object $spawnInputHint');
  }
  final unknown = [
    for (final k in raw.keys)
      if (!_spawnInputKeys.contains(k)) '$k',
  ];
  if (unknown.isNotEmpty) {
    throw SubagentSpawnError(
      'unknown parameter(s) ${unknown.map(jsonStringify).join(', ')} - a helper runs on your models, limits and approval rules, and none of them can be set here. The only parameters are task, role and tools',
    );
  }
  final rawTask = raw['task'];
  final task = rawTask is String ? rawTask.trim() : '';
  if (task.isEmpty) {
    throw SubagentSpawnError('"task" is required: a complete, self-contained task');
  }
  if (task.length > subagentTaskMaxChars) {
    throw SubagentSpawnError(
      '"task" is ${task.length} characters; the limit is $subagentTaskMaxChars',
    );
  }
  String? role;
  final rawRole = raw['role'];
  // An empty value counts as "not given": models do send `role: ""`.
  if (rawRole != null && rawRole != '') {
    if (rawRole is! String) throw SubagentSpawnError('"role" must be a string');
    final r = rawRole.trim();
    if (r.length > subagentRoleMaxChars) {
      throw SubagentSpawnError(
        '"role" is ${r.length} characters; the limit is $subagentRoleMaxChars',
      );
    }
    if (r.isNotEmpty) role = r;
  }
  List<String>? tools;
  final rawTools = raw['tools'];
  if (rawTools != null) {
    if (rawTools is! List || rawTools.any((t) => t is! String)) {
      throw SubagentSpawnError('"tools" must be a list of tool names');
    }
    if (rawTools.length > subagentMaxToolNames) {
      throw SubagentSpawnError(
        '"tools" names ${rawTools.length} tools; the limit is $subagentMaxToolNames',
      );
    }
    final seen = <String>{};
    tools = [
      for (final t in rawTools.cast<String>().map((t) => t.trim()))
        if (t.isNotEmpty && seen.add(t)) t,
    ];
  }
  return SpawnInput(task: task, role: role, tools: tools);
}

/// What the helper is given as its request. The role is the model's text: it is part of the
/// TASK, under a line that says so - never the system prompt, which stays the operator's.
String renderSubagentTask(SpawnInput input) => input.role != null
    ? 'Your role for this task, as described by the agent that delegated it to you:\n${input.role}\n\nTask:\n${input.task}'
    : input.task;

// ── narrowing ────────────────────────────────────────────────────────────

class SpawnToolEntry {
  const SpawnToolEntry(this.name, this.readOnly);
  final String name;
  final bool readOnly;
}

String _quoteNames(List<String> names, [int max = 40]) => names.isEmpty
    ? '(none)'
    : '${names.take(max).map((n) => '"$n"').join(', ')}${names.length > max ? ', ... (${names.length - max} more)' : ''}';

/// The tools of a helper: a subset of [parent], the tools the CALLING run has right now. A name
/// the parent does not have is refused - not dropped. Without a list: the parent's read-only
/// tools (or all of them, by configuration). [implicit]: names a helper has (or lacks) by rule
/// whatever is asked; [withheld]: names a helper never gets.
List<String> narrowSubagentTools(
  List<SpawnToolEntry> parent,
  List<String>? requested, {
  required SubagentDefaultTools defaultTools,
  Iterable<String> implicit = const [],
  Iterable<String> withheld = const [],
}) {
  final implicitSet = implicit.toSet();
  final withheldSet = withheld.toSet();
  final grantable = [
    for (final t in parent)
      if (!implicitSet.contains(t.name) && !withheldSet.contains(t.name)) t,
  ];
  if (requested == null) {
    return [
      for (final t in grantable)
        if (defaultTools == 'all' || t.readOnly) t.name,
    ];
  }
  final asked = [
    for (final n in requested)
      if (!implicitSet.contains(n)) n,
  ];
  final refused = [
    for (final n in asked)
      if (withheldSet.contains(n)) n,
  ];
  if (refused.isNotEmpty) {
    throw SubagentSpawnError(
      '${_quoteNames(refused)} cannot be given to a helper: the notebook of lessons stays with you. Ask the helper to report what it learned, and write it down yourself',
    );
  }
  final have = {for (final t in grantable) t.name};
  final missing = [
    for (final n in asked)
      if (!have.contains(n)) n,
  ];
  if (missing.isNotEmpty) {
    throw SubagentSpawnError(
      'you do not have the tool(s) ${_quoteNames(missing)} - a helper can only use tools you have. Yours: ${_quoteNames(have.toList())}',
    );
  }
  return asked;
}

// ── limits ───────────────────────────────────────────────────────────────

/// Depth and the per-run count. Throws [SubagentSpawnError] when another helper may not start.
void assertSpawnAllowed({
  required int depth,
  required int spawned,
  required int maxDepth,
  required int maxChildren,
}) {
  if (depth >= maxDepth) {
    throw SubagentSpawnError(
      'a helper at depth $depth cannot start helpers of its own (the limit is $maxDepth). Do the work yourself',
    );
  }
  if (spawned >= maxChildren) {
    throw SubagentSpawnError(
      'this run has already started $spawned helper(s), the limit ($maxChildren). Do the rest yourself',
    );
  }
}

/// What a running helper was promised, and how much of it it has used (`ISpawnReservation`).
class SpawnReservation {
  SpawnReservation({
    required this.limits,
    this.maxToolCalls,
    required this.usage,
    required this.toolCalls,
  });
  final TokenLimits limits;
  final int? maxToolCalls;
  final Usage Function() usage;
  final int Function() toolCalls;
}

class SpawnParentBudget {
  const SpawnParentBudget({
    required this.limits,
    required this.usage,
    this.maxToolCalls,
    required this.toolCalls,
    required this.maxIterations,
  });
  final TokenLimits limits;
  final Usage usage;
  final int? maxToolCalls;
  final int toolCalls;
  final int maxIterations;
}

class SpawnBudget {
  const SpawnBudget({required this.limits, this.maxToolCalls, required this.maxIterations});

  /// The helper's own run limits: for each kind the parent caps, a share of what is left.
  final TokenLimits limits;
  final int? maxToolCalls;
  final int maxIterations;
}

bool _isCap(int? cap) => cap != null && cap > 0;

int? _capOf(TokenLimits l, String cap) => switch (cap) {
  'maxTotalTokens' => l.maxTotalTokens,
  'maxInputTokens' => l.maxInputTokens,
  'maxOutputTokens' => l.maxOutputTokens,
  _ => l.maxReasoningTokens,
};

int _fieldOf(Usage u, String field) => switch (field) {
  'totalTokens' => u.totalTokens,
  'inputTokens' => u.inputTokens,
  'outputTokens' => u.outputTokens,
  _ => u.reasoningTokens,
};

const _tokenKinds = [
  ('maxTotalTokens', 'totalTokens', 'total', 1),
  ('maxInputTokens', 'inputTokens', 'input', 1),
  ('maxOutputTokens', 'outputTokens', 'output', 4),
  ('maxReasoningTokens', 'reasoningTokens', 'reasoning', 0),
];

/// A helper's budgets: `budgetShare` of what is LEFT of each of the parent's - after what the
/// parent has spent and what its running helpers may still spend. Throws [SubagentSpawnError]
/// when what is left cannot cover a helper's minimum.
SpawnBudget shareSubagentBudget(
  SpawnParentBudget parent,
  List<SpawnReservation> running, {
  required double budgetShare,
  required int minTokens,
}) {
  final caps = <String, int>{};
  for (final (cap, field, label, divisor) in _tokenKinds) {
    final max = _capOf(parent.limits, cap);
    if (!_isCap(max)) continue;
    var promised = 0;
    for (final r in running) {
      final rc = _capOf(r.limits, cap);
      if (_isCap(rc)) {
        final left = rc! - _fieldOf(r.usage(), field);
        promised += left > 0 ? left : 0;
      }
    }
    final left = max! - _fieldOf(parent.usage, field) - promised;
    final leftOrZero = left > 0 ? left : 0;
    final share = (leftOrZero * budgetShare).floor();
    final min = divisor != 0 ? (minTokens / divisor).ceil() : 1;
    if (share < min) {
      throw SubagentSpawnError(
        'not enough of the $label-token budget is left for a helper ($leftOrZero left, a helper\'s share would be $share, the minimum is $min). Finish the work yourself, briefly',
      );
    }
    caps[cap] = share;
  }
  int? maxToolCalls;
  if (_isCap(parent.maxToolCalls)) {
    var promised = 0;
    for (final r in running) {
      if (_isCap(r.maxToolCalls)) {
        final left = r.maxToolCalls! - r.toolCalls();
        promised += left > 0 ? left : 0;
      }
    }
    final left = parent.maxToolCalls! - parent.toolCalls - promised;
    final leftOrZero = left > 0 ? left : 0;
    maxToolCalls = (leftOrZero * budgetShare).floor();
    if (maxToolCalls < 1) {
      throw SubagentSpawnError(
        'not enough of the tool-call budget is left for a helper ($leftOrZero call(s) left). Finish the work yourself',
      );
    }
  }
  final iterations = (parent.maxIterations * budgetShare).floor();
  return SpawnBudget(
    limits: TokenLimits(
      maxTotalTokens: caps['maxTotalTokens'],
      maxInputTokens: caps['maxInputTokens'],
      maxOutputTokens: caps['maxOutputTokens'],
      maxReasoningTokens: caps['maxReasoningTokens'],
    ),
    maxToolCalls: maxToolCalls,
    maxIterations: iterations < 1 ? 1 : iterations,
  );
}

/// At most [max] holders; the rest wait in order. Abort-aware. Returns the release.
Future<void Function()> Function([AbortSignal? signal]) createSpawnGate(int max) {
  var active = 0;
  final queue = <void Function()>[];
  return ([AbortSignal? signal]) {
    if (signal?.aborted == true) return Future.error(AbortError('Aborted'));
    final c = Completer<void Function()>();
    void Function()? removeAbort;
    late void Function() grant;
    grant = () {
      removeAbort?.call();
      active += 1;
      var released = false;
      c.complete(() {
        if (released) return;
        released = true;
        active -= 1;
        if (queue.isNotEmpty) queue.removeAt(0)();
      });
    };
    if (active < max) {
      grant();
      return c.future;
    }
    removeAbort = signal?.addListener(() {
      if (queue.remove(grant) && !c.isCompleted) c.completeError(AbortError('Aborted'));
    });
    queue.add(grant);
    return c.future;
  };
}

// ── what the model is told ───────────────────────────────────────────────

String spawnToolDescription(SubagentDefaultTools defaultTools) =>
    'Start a helper agent on a self-contained sub-task and get its final answer back. '
    'Worth it for a sub-task that is independent of the rest of your work (several helpers called in the same turn run in parallel), or one that means reading a lot when you only need the conclusion. '
    "Not worth it for a single tool call or a quick question: a helper plans, works and writes an answer of its own, and every token and tool call it spends comes out of THIS run's budget. "
    'The helper sees nothing of your context: put everything it needs into "task". '
    'It can use only tools you have - name them in "tools" (without it: ${defaultTools == 'all' ? 'all your tools' : 'your read-only tools'}) - and it works under the same approval rules as you.';

/// Run-stable notes for the system prompts of an agent with the tool.
const spawnPlannerNote =
    'A step may hand a self-contained sub-task to a helper agent with $spawnSubagentTool: independent sub-tasks (helpers started in one step run in parallel) or long reading whose conclusion is all that is needed. Helpers spend this run\'s budget, so plan one only where it saves more than it costs; a step that should use helpers lists $spawnSubagentTool among its tools.';

const spawnExecutorNote =
    '$spawnSubagentTool starts a helper agent for a self-contained sub-task and returns its answer. Use it for independent sub-tasks (call it several times in one turn to run them in parallel) or for long reading you only need the conclusion of - not for something one tool call does: a helper spends this run\'s budget. A helper knows only what you write in "task".';

// ── the event tree ───────────────────────────────────────────────────────

AgentEvent _deepenEvent(AgentEvent event) => switch (event) {
  SubagentStartEvent() => event.adopted(depth: (event.depth ?? 1) + 1),
  SubagentEventEvent() => event.withEvent(_deepenEvent(event.event)),
  _ => event,
};

/// A child's event on its way up through the subagent [parentId] (`adoptSubagentEvent`; the
/// `subagent.event` envelope is added by the caller). A `subagent.start` is emitted with
/// `depth: 1` and the id of the run that made the call as `parentId`; each subagent it passes
/// through on the way up adds one level, and the first one - its real parent - puts its own id
/// in `parentId`.
AgentEvent adoptSubagentEvent(AgentEvent event, String parentId) => switch (event) {
  SubagentStartEvent() => event.adopted(parentId: parentId, depth: (event.depth ?? 1) + 1),
  SubagentEventEvent() => event.withEvent(_deepenEvent(event.event)),
  _ => event,
};
