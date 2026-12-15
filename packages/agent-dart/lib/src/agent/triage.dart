// Triage (`planning: 'auto'`, `agent/triage.ts`) - one short question before a run starts, about
// HOW it will be carried out: the planner or not (and, for `mode: 'auto'`, a graph of agents). Asked
// of `config.decisionModel` when there is one (a closed question), else of a language model - the
// light tier when `executorTiers` names one, else the planner's model, as a 'planner' stage call:
// a structured answer where the model has structured output, one word where it does not. Whatever
// goes wrong - a refusal, an answer that is not an option, a low confidence, an error, a timeout -
// the answer is "plan": the full loop is the safe side. Only a stop of the run throws.

import '../abort.dart';
import '../decision.dart';
import '../events.dart';
import '../llm/generate.dart';
import '../loop_types.dart';
import '../memory/store.dart';
import '../util.dart';
import 'internal.dart';

const triageOptions = [
  DecisionOption(
    id: 'direct',
    description:
        'One piece of work: a question to answer, a lookup, a greeting, or one action - at most a few tool calls in a row, with nothing to lay out in advance.',
  ),
  DecisionOption(
    id: 'plan',
    description:
        'Several distinct pieces of work, or work whose parts depend on each other: it needs a plan of steps before it starts.',
  ),
];

const _prompt =
    'An agent received a request. Can it be carried out as ONE piece of work, or does it need a plan of several steps first?';

/// `mode: 'auto'`'s third answer - a graph of agents (the Orchestrator mode).
const orchestratorTriageOption = DecisionOption(
  id: 'graph',
  description:
      'Work for SEVERAL agents: parts that run in parallel, work that is checked by a reviewer and sent back for changes, or parts that need different tools or models - a graph of agents.',
);

const triageGraphOptions = [...triageOptions, orchestratorTriageOption];

const _graphPrompt =
    'An agent received a request. Can it be carried out as ONE piece of work, does it need a plan of several steps first, or work for several agents (a graph)?';

DecisionQuestion triageQuestion(String context, [bool graph = false]) => DecisionQuestion(
  id: 'triage',
  prompt: graph ? _graphPrompt : _prompt,
  options: graph ? triageGraphOptions : triageOptions,
  context: context,
);

const _requestChars = 4000;
const _turnChars = 400;
const _turns = 4;
const _tools = 40;

/// What the question is asked about: the request, the last few turns and the names of the tools -
/// each bounded, so the call stays a short one.
String triageContext(String goal, List<StoredMessage>? history, List<String> toolNames) {
  final parts = <String>[];
  final all = [
    for (final m in history ?? const <StoredMessage>[])
      if (m.role != 'system') m,
  ];
  final recent = all.length > _turns ? all.sublist(all.length - _turns) : all;
  if (recent.isNotEmpty) {
    parts.add(
      'Earlier in the conversation:\n${recent.map((t) => '${t.role}: ${clip(t.content.replaceAll(RegExp(r'\s+'), ' ').trim(), _turnChars)}').join('\n')}',
    );
  }
  if (toolNames.isNotEmpty) {
    final shown = toolNames.take(_tools).toList();
    parts.add(
      'Tools the agent has: ${shown.join(', ')}${toolNames.length > shown.length ? ', and ${toolNames.length - shown.length} more' : ''}',
    );
  }
  parts.add('The request:\n${clip(goal, _requestChars)}');
  return parts.join('\n\n');
}

Map<String, Object?> _schema(List<String> routes, String describe) => {
  'type': 'object',
  'properties': {
    'route': {'type': 'string', 'enum': routes, 'description': describe},
    'reason': {'type': 'string', 'description': 'One short sentence'},
  },
  'required': ['route', 'reason'],
  'additionalProperties': false,
};

final triageSchema = _schema(['direct', 'plan'], 'direct = one piece of work; plan = needs a plan');
final triageGraphSchema = _schema([
  'direct',
  'plan',
  'graph',
], 'direct = one piece of work; plan = needs a plan; graph = work for several agents');

final _system =
    '''You are the Triage of an agent. You do not answer the request and you call no tools: you only decide how it will be carried out.
$_prompt
${triageOptions.map((o) => '- "${o.id}": ${o.description}').join('\n')}
When in doubt, answer "plan".''';

final _oneWord = '''$_system
Answer with ONE word and nothing else: direct or plan.''';

final _graphSystem =
    '''You are the Triage of an agent. You do not answer the request and you call no tools: you only decide how it will be carried out.
$_graphPrompt
${triageGraphOptions.map((o) => '- "${o.id}": ${o.description}').join('\n')}
A graph costs more than a plan: choose it only when the work really splits into parts for different agents, or needs a reviewer. When in doubt between "plan" and "graph", answer "plan".''';

final _graphOneWord = '''$_graphSystem
Answer with ONE word and nothing else: direct, plan or graph.''';

final _word = RegExp(r'\b(direct|plan)\b', caseSensitive: false);
final _graphWord = RegExp(r'\b(direct|plan|graph)\b', caseSensitive: false);

/// The route in a one-word answer: the first of the words it says, if it says one.
String? triageWordOf(String text) => _word.firstMatch(text)?.group(1)?.toLowerCase();

class TriageOutcome {
  const TriageOutcome({
    required this.planning,
    required this.reason,
    required this.by,
    this.mode,
    this.usage = Usage.empty,
    this.decisionUsage,
  });

  /// true = make a plan with the planner; false = one direct step.
  final bool planning;
  final String reason;

  /// 'decision-model' | 'model' | 'fallback'
  final String by;

  /// `mode: 'auto'` only: 'orchestrator' (a graph of agents; then [planning] is true).
  final String? mode;

  /// What the language model's call cost (zero when it was not made).
  final Usage usage;

  /// What the decision model's call cost, when it was asked.
  final Usage? decisionUsage;
}

/// `agent.chooseMode`'s answer (`IModeChoice`).
class ModeChoice {
  const ModeChoice({
    required this.mode,
    required this.planning,
    required this.reason,
    required this.by,
    required this.usage,
    required this.events,
  });

  /// 'orchestrator': lay the request out as a graph; 'plan': run it in the plan mode.
  final String mode;

  /// false: one piece of work (`mode: 'auto'` then runs one direct step, no planner).
  final bool planning;
  final String reason;

  /// Who decided: 'decision-model', 'model', or 'fallback' (it failed: the plan mode).
  final String by;

  /// What the question cost: the decision model's call (`decisionCalls`) and the language
  /// model's.
  final Usage usage;

  /// What a run would have emitted: `decision` (when the decision model was asked) and
  /// `triage.decided`.
  final List<AgentEvent> events;
}

({bool planning, String? mode}) _decided(String choice) => choice == 'graph'
    ? (planning: true, mode: 'orchestrator')
    : (planning: choice == 'plan', mode: null);

/// The triage of one request (`triageRun`). [graph]: `mode: 'auto'` - the graph is a third answer.
Future<TriageOutcome> triageRun(AgentContext ctx, String goal, {bool graph = false}) async {
  final context = triageContext(goal, ctx.history, ctx.tools.keys.toList());
  Usage? decisionUsage;
  final decider = ctx.decisionModel;
  if (decider != null && ctx.raw.decision?.triage != false) {
    final outcome = await askDecisionModel(
      decider,
      triageQuestion(context, graph),
      ctx.raw.decision,
      ctx.signal,
    );
    decisionUsage = decisionUsageOf(outcome);
    ctx.emit(decisionEventOf('triage', outcome, decider));
    final choice = outcome.choice;
    if (outcome.accepted &&
        (choice == 'direct' || choice == 'plan' || (graph && choice == 'graph'))) {
      final d = _decided(choice!);
      return TriageOutcome(
        planning: d.planning,
        mode: d.mode,
        reason:
            'decision model: $choice (confidence ${(outcome.confidence ?? 0).toStringAsFixed(2)})',
        by: 'decision-model',
        decisionUsage: decisionUsage,
      );
    }
  }
  final light = ctx.tiers?.byTier[ModelTier.light];
  final model = light?.model ?? ctx.plannerModel;
  final mode = light?.mode ?? ctx.plannerMode;
  GenerateOptions call(String system) => stageCall(ctx, 'planner', system).generateOptions(
    prompt: context,
    temperature: ctx.config.temperature,
    signal: ctx.signal,
    timeoutMs: ctx.config.chatTimeoutMs,
  );
  var usage = Usage.empty;
  try {
    String route;
    String reason;
    if (mode == 'native') {
      final r = await generateStructured(
        model,
        graph ? triageGraphSchema : triageSchema,
        call(graph ? _graphSystem : _system),
      );
      usage = usage + r.usage;
      route = '${r.object['route']}';
      reason = '${r.object['reason'] ?? ''}';
    } else {
      final r = await generate(model, call(graph ? _graphOneWord : _oneWord));
      usage = usage + r.usage;
      final word = (graph ? _graphWord : _word).firstMatch(r.text)?.group(1)?.toLowerCase();
      if (word == null) throw StateError('not an answer: ${clip(r.text, 120)}');
      route = word;
      reason = 'the model answered "$word"';
    }
    final d = _decided(route);
    return TriageOutcome(
      planning: d.planning,
      mode: d.mode,
      reason: reason,
      by: 'model',
      usage: usage,
      decisionUsage: decisionUsage,
    );
  } catch (err) {
    if (ctx.signal?.aborted == true) rethrow;
    usage = usage + usageOfError(err);
    final why = clip(errorMessage(err), 300);
    ctx.log.warn('triage: could not decide whether the request needs a plan, planning it:', why);
    return TriageOutcome(
      planning: true,
      reason: 'could not decide: $why',
      by: 'fallback',
      usage: usage,
      decisionUsage: decisionUsage,
    );
  }
}
