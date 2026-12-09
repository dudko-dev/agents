// The controller of an agent ON THIS DEVICE: the Dart core `dudko_agent` built from an
// `AgentConfig` and run here - every model call from the app straight to the provider with the
// person's own key. A port of @dudko.dev/agent-web-ui's `createAgentController` (what has a
// meaning without a browser: no other tabs, no page context, no MCP Apps): build the agent, fold
// its events through the same reducer, run / stop / steer it, the consent and question queues.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';

import '../state/json.dart';
import '../vault/vault.dart';
import '../state/reducer.dart';
import 'controller.dart';
import 'queues.dart';

ToolApprovalMode _modeOfWire(String wire) => ToolApprovalMode.values.firstWhere(
  (m) => m.wire == wire,
  orElse: () => ToolApprovalMode.autopilot,
);

/// An agent on this device, as a controller. Built at once (unless [autoStart] is false);
/// [update] takes a new config and builds again.
class LocalAgentController extends AgentController {
  LocalAgentController(
    AgentConfig config, {
    this.onEvent,
    this.maxEvents,
    this.autoStart = true,
    this.approvals = true,
    this.questions = true,
    this.followUp = true,
    int Function()? now,
    Future<Agent> Function(AgentConfig config)? createAgentWith,
  }) : _config = config,
       _now = now ?? (() => DateTime.now().millisecondsSinceEpoch),
       _create = createAgentWith ?? createAgent,
       super(createInitialAgentState()) {
    _sessionId = config.sessionId ?? 'default';
    _mode = config.toolApproval?.mode ?? ToolApprovalMode.autopilot;
    _questionQueue = QuestionQueue(
      timeoutMs: () => questionTimeoutOf(_config.askUser),
      now: _now,
      onChange: (pending) {
        if (disposed) return;
        _pendingQuestions = pending;
        changed();
      },
    );
    _build();
  }

  AgentConfig _config;

  /// Every event, after the reducer folded it.
  final void Function(AgentEvent event)? onEvent;
  final int? maxEvents;
  final bool autoStart;

  /// Route consent requests here when the config has no `toolApproval.onRequest` of its own.
  final bool approvals;

  /// Route the model's questions here when `askUser` is on without an `onQuestion` of its own.
  final bool questions;

  /// Send what the run never showed the model as the next message once it ends.
  final bool followUp;
  final int Function() _now;
  final Future<Agent> Function(AgentConfig config) _create;

  late String _sessionId;
  late ToolApprovalMode _mode;
  late final QuestionQueue _questionQueue;
  final ApprovalQueue _approvalQueue = ApprovalQueue();
  List<Map<String, Object?>> _pendingQuestions = const [];
  Agent? _agent;
  AbortController? _abort;
  RunControl? _control;
  int _generation = 0;
  int _build0 = 0;
  ({String status, String? error}) _buildStatus = (status: 'idle', error: null);

  /// The built agent, once ready.
  Agent? get agent => _agent;
  AgentConfig get config => _config;

  @override
  Json snapshotOf(Json s) => {
    ...s,
    'status': agentStatusOf(s),
    'isRunning': s['status'] == 'running',
    'isReady': s['status'] == 'ready',
    'pendingApprovals': pendingApprovalsOf(s),
    'pendingQuestions': _pendingQuestions,
    'approvalMode': _mode.wire,
    'sessionId': _sessionId,
  };

  void _setBuildStatus(String status, [String? error]) {
    _buildStatus = (status: status, error: error);
    if (_abort == null) apply(StatusAction(status, error));
  }

  AgentConfig _routed(AgentConfig c) {
    final routeApprovals = approvals && c.toolApproval?.onRequest == null;
    final ask = c.askUser;
    Object? askUser = ask;
    if (questions && ask != null && ask != false) {
      if (ask == true) {
        askUser = AskUserConfig(onQuestion: _questionQueue.handler);
      } else if (ask is AskUserConfig && ask.onQuestion == null) {
        askUser = AskUserConfig(
          onQuestion: _questionQueue.handler,
          timeoutMs: ask.timeoutMs,
          maxPerRun: ask.maxPerRun,
        );
      }
    }
    return AgentConfig(
      model: c.model,
      planner: c.planner,
      synthesizer: c.synthesizer,
      executorTiers: c.executorTiers,
      escalation: c.escalation,
      // Keys bound to their provider: each stage gets only the key saved for its provider and
      // endpoint (see `ProviderCredentialStore`).
      credentials: switch (c.credentials) {
        final ProviderCredentialStore store => store.scopedTo(c),
        final other => other,
      },
      clientName: c.clientName,
      tools: c.tools,
      availableTools: c.availableTools,
      excludedTools: c.excludedTools,
      toolMode: c.toolMode,
      toolSelectionStrategy: c.toolSelectionStrategy,
      toolApproval: routeApprovals
          ? ToolApprovalConfig(
              mode: _mode,
              rules: c.toolApproval?.rules,
              timeoutMs: c.toolApproval?.timeoutMs,
              onRequest: _approvalQueue.handler,
            )
          : c.toolApproval,
      askUser: askUser,
      systemPrompt: c.systemPrompt,
      prompts: c.prompts,
      describeState: c.describeState,
      memory: c.memory,
      sessionId: c.sessionId,
      maxIterations: c.maxIterations,
      maxStepsPerTask: c.maxStepsPerTask,
      maxRevisions: c.maxRevisions,
      maxToolCalls: c.maxToolCalls,
      maxPlanSteps: c.maxPlanSteps,
      chatTimeoutMs: c.chatTimeoutMs,
      budgets: c.budgets,
      limits: c.limits,
      temperature: c.temperature,
      thinking: c.thinking,
      stageThinking: c.stageThinking,
      promptCaching: c.promptCaching,
      compaction: c.compaction,
      planning: c.planning,
      replan: c.replan,
      replanAfter: c.replanAfter,
      synthesize: c.synthesize,
      compressAfterChars: c.compressAfterChars,
      logLevel: c.logLevel,
      logger: c.logger,
      httpClient: c.httpClient,
    );
  }

  void _build() {
    final mine = ++_build0;
    _agent = null;
    if (!(autoStart || _generation > 0)) {
      _setBuildStatus('idle');
      return;
    }
    _setBuildStatus('initializing');
    final built = _routed(_config);
    _create(built).then(
      (next) {
        if (mine != _build0 || disposed) return;
        next.setToolApprovalMode(_mode);
        _agent = next;
        _setBuildStatus('ready');
      },
      onError: (Object err) {
        if (mine != _build0 || disposed) return;
        _setBuildStatus('error', errorText(err));
      },
    );
  }

  void _dispatchEvent(Json event, {List<Json>? attachments, String? goal}) => apply(
    EventAction(event, maxEvents: maxEvents, at: _now(), attachments: attachments, goal: goal),
  );

  @override
  Future<ChatRunResult?> run(String goal, {String? label, List<Json>? attachments}) async {
    final current = _agent;
    if (disposed || current == null || _abort != null) return null;
    final controller = AbortController();
    _abort = controller;
    final control = createRunControl();
    _control = control;
    var left = <String>[];
    var stopped = false;
    var began = false;
    final shownGoal = label ?? goal;
    apply(const StatusAction('running'));
    final shownAtAll = shownGoal.trim().isNotEmpty || (attachments?.isNotEmpty ?? false);
    if (shownAtAll) apply(SubmittedAction(shownGoal, attachments: attachments));
    try {
      final result = await current.run(
        goal,
        RunOptions(
          signal: controller.signal,
          control: control,
          sessionId: _sessionId,
          onEvent: (event) {
            var json = event.toJson();
            final start = json['type'] == 'run.start';
            if (start) {
              began = true;
              if (label != null) json = {...json, 'goal': label};
            }
            _dispatchEvent(
              json,
              attachments: start && (attachments?.isNotEmpty ?? false) ? attachments : null,
            );
            try {
              onEvent?.call(event);
            } catch (_) {
              // a bad host handler must not break the run
            }
          },
        ),
      );
      left = result.undelivered ?? [];
      stopped = result.stopped;
      return ChatRunResult(
        runId: result.runId,
        finalText: result.finalText,
        stopped: result.stopped,
        usage: result.usage.toJson(),
        steps: result.steps,
      );
    } catch (err) {
      left = control.pending();
      apply(
        EventAction({
          'type': 'error',
          'phase': 'run',
          'error': errorText(err),
        }, maxEvents: maxEvents),
      );
      return null;
    } finally {
      _abort = null;
      _control = null;
      _approvalQueue.settleAll(const ToolApprovalDecision(false, reason: 'the run ended'));
      _questionQueue.cancel();
      apply(StatusAction(_buildStatus.status, _buildStatus.error));
      if (stopped && !began && shownGoal.trim().isNotEmpty) left = [shownGoal, ...left];
      if (left.isNotEmpty) {
        if (!controller.signal.aborted && !stopped && followUp) {
          apply(const UndeliveredAction([]));
          unawaited(run(left.join('\n\n')));
        } else {
          apply(UndeliveredAction(left));
        }
      } else {
        apply(const UndeliveredAction([]));
      }
    }
  }

  @override
  bool send(String text) => _control?.send(text) ?? false;

  @override
  void stop() {
    _abort?.abort();
    _approvalQueue.settleAll(const ToolApprovalDecision(false, reason: 'stopped by the user'));
    _questionQueue.cancel();
  }

  @override
  void approve(String id, {bool remember = false}) =>
      _approvalQueue.approve(id, remember: remember);

  @override
  void deny(String id, [String? reason]) => _approvalQueue.deny(id, reason);

  @override
  bool answerQuestion(String id, QuestionAnswer answer) =>
      _questionQueue.answer(id, switch (answer) {
        QuestionChoice(:final choice) => AskUserChoice(choice),
        QuestionOther(:final other) => AskUserOther(other),
        QuestionDeclined() => const AskUserDeclined(),
      });

  @override
  void setApprovalMode(String mode) {
    if (disposed) return;
    final next = _modeOfWire(mode);
    _agent?.setToolApprovalMode(next);
    if (_mode == next) return;
    _mode = next;
    changed();
  }

  @override
  void reset() {
    if (disposed) return;
    apply(const ResetAction());
    unawaited(_config.memory?.clear(_sessionId).catchError((Object _) {}));
  }

  @override
  void reload() {
    if (disposed) return;
    _generation += 1;
    _build();
  }

  /// Take a new config and build the agent again (a new key, another model).
  void update(AgentConfig next, {bool rebuild = true}) {
    if (disposed) return;
    _config = next;
    final mode = next.toolApproval?.mode;
    if (mode != null && mode != _mode) setApprovalMode(mode.wire);
    if (rebuild) {
      _generation += 1;
      _build();
    }
  }

  @override
  void loadChat(String sessionId, {List<Json>? messages, Json? totalUsage}) {
    if (disposed) return;
    _abort?.abort();
    final switched = sessionId != _sessionId;
    _sessionId = sessionId;
    final before = state;
    apply(LoadAction(messages ?? const [], totalUsage));
    if (switched && identical(state, before)) changed();
  }

  @override
  void sendUndelivered() {
    final texts = [for (final x in list(state, 'undelivered')) '$x'];
    if (disposed || texts.isEmpty) return;
    apply(const UndeliveredAction([]));
    unawaited(run(texts.join('\n\n')));
  }

  @override
  void dispose() {
    if (disposed) return;
    _abort?.abort();
    _approvalQueue.settleAll(const ToolApprovalDecision(false, reason: 'the view was closed'));
    _questionQueue.dispose();
    _build0 += 1;
    _agent = null;
    super.dispose();
  }
}
