// The controller of an agent ON THIS DEVICE: the Dart core `dudko_agent` built from an
// `AgentConfig` and run here - every model call from the app straight to the provider with the
// person's own key. A port of @dudko.dev/agent-web-ui's `createAgentController` (what has a
// meaning without a browser: no other tabs, no page context, no MCP Apps): build the agent, fold
// its events through the same reducer, run / stop / steer it, the consent and question queues.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:flutter/foundation.dart' show debugPrint;

import '../page_context/page_context.dart';
import '../state/json.dart';
import '../vault/vault.dart';
import '../state/reducer.dart';
import 'controller.dart';
import 'ids.dart';
import 'thinking.dart';
import 'queues.dart';

/// The notebook as the state keeps it (`lessonsOf`): a lesson's name, description, revision,
/// size and sources - never its instructions.
List<Json> lessonsOf(List<Skill> skills) => [
  for (final s in skills)
    if (s.learned)
      {
        'name': s.name,
        'description': s.description,
        'revision': s.origin?.revision ?? 1,
        'chars': s.content.length,
        'sources': [...?s.origin?.sources, ...?s.origin?.fetched],
      },
];

ToolApprovalMode _modeOfWire(String wire) => ToolApprovalMode.values.firstWhere(
  (m) => m.wire == wire,
  orElse: () => ToolApprovalMode.autopilot,
);

/// Which run of a controller an event or an end is of.
class AgentRunInfo {
  const AgentRunInfo({required this.runId, required this.sessionId});

  /// The run's id (`run.start`'s `runId`). A resume keeps the id of the run it continues.
  final String runId;

  /// The session the run was started in: the chat, shown or not. (A resumed run writes the
  /// session of its checkpoint.)
  final String sessionId;
}

/// An agent on this device, as a controller. Built at once (unless [autoStart] is false);
/// [update] takes a new config and builds again.
class LocalAgentController extends AgentController {
  LocalAgentController(
    AgentConfig config, {
    this.onEvent,
    this.onRunEvent,
    this.onRunEnd,
    this.pageContext,
    this.maxEvents,
    this.autoStart = true,
    this.approvals = true,
    this.questions = true,
    this.followUp = true,
    int Function()? now,
    Future<Agent> Function(AgentConfig config)? createAgentWith,
    super.thinking,
    super.thinkingLevels,
    super.pageContextOptions,
    super.pageContextPlatform,
  }) : _config = config,
       _thinkingLevelsOption = thinkingLevels,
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

  // The host's `thinkingLevels` option as last given (the constructor's, `update`'s).
  List<ThinkingChoice>? _thinkingLevelsOption;

  /// Every event, after the reducer folded it.
  final void Function(AgentEvent event)? onEvent;

  /// The events of the runs this controller starts, each with the run it is of; after [onEvent].
  final void Function(AgentEvent event, AgentRunInfo run)? onRunEvent;

  /// A run this controller started is over, however it ended: the place to drop what the host
  /// keeps for that run. Called before a follow-up of the same run begins.
  final void Function(AgentRunInfo run)? onRunEnd;

  /// What the person is looking at right now - the screen's title, route, the selected item, a
  /// form's values: a flat map of strings, numbers and booleans (the core's page context,
  /// `RunOptions.context`). Read when a run starts and when a message is sent into a running one;
  /// null (or a null answer) sends none. The core cleans and caps it and shows it to the model as
  /// data, never as instructions (`config.pageContext` narrows the keys). It is the host's own
  /// entries on top of [pageContextOptions] (its `extra` first, then these).
  final Map<String, Object?>? Function()? pageContext;

  @override
  PageContextOptions? get pageContextOptionsNow {
    final own = pageContext;
    final o = pageContextOptions;
    if (own == null) return o;
    final extra = o?.extra;
    return PageContextOptions(
      collect: o?.collect ?? const PageContextCollect(),
      frame: o?.frame,
      include: o?.include,
      exclude: o?.exclude,
      // Only the host's own entries: the core's `config.pageContext` decides the cap, as before.
      maxChars: o?.maxChars ?? (o == null ? pageContextMaxCharsLimit : null),
      extra: () => {...?extra?.call(), ...?own()},
    );
  }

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
  // The chat in view, counted up by [loadChat] / [reset]: a run of an earlier one says nothing
  // into this one's state.
  int _view = 0;
  // The runs under way or about to be: the session each writes, and whether [reset] dropped that
  // conversation.
  final _lives = <_Live>{};
  // What the person told a run that [loadChat] stopped and that never took it, by session: offered
  // in `undelivered` whenever that chat is in view, until they send or discard it.
  final _owed = <String, List<String>>{};
  // What writes a conversation into the agent's memory - a run (with what it owes at its end), a
  // compaction, an exchange - and the session it writes.
  final _writing = <Future<void>, String>{};
  // The chats whose consent requests a view answers itself ([askAboutWrites]), with how many do.
  final _held = <String, int>{};
  // The run under way is answered by such a view, for the whole of its life.
  bool _asks = false;
  // Exchanges no run made, written one after another; which of [_writing] they are.
  Future<void> _recording = Future.value();
  final _records = <Future<void>>{};
  // Counted up when a conversation is dropped ([reset]): what waited for it goes too.
  final _dropped = <String, int>{};
  // What was said of a chat that was not in view: shown when it is again, for its writer to save.
  final _unshown = <String, List<AgentAction>>{};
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
    return c.copyWith(
      // Keys bound to their provider: each stage gets only the key saved for its provider and
      // endpoint (see `ProviderCredentialStore`).
      credentials: switch (c.credentials) {
        final ProviderCredentialStore store => store.scopedTo(c),
        final other => other,
      },
      toolApproval: routeApprovals
          ? ToolApprovalConfig(
              mode: _mode,
              rules: c.toolApproval?.rules,
              timeoutMs: c.toolApproval?.timeoutMs,
              onRequest: _approvalQueue.handler,
            )
          : c.toolApproval,
      askUser: askUser,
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
        // The notebook belongs to the agent just built: what its store brought back (or nothing).
        apply(NotebookAction(lessonsOf(next.listLearnedSkills())));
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
  Future<ChatRunResult?> run(
    String goal, {
    String? label,
    List<Json>? attachments,
    List<RunFile>? files,
    Map<String, Object?>? context,

    /// This run in another mode than the config's ('plan' | 'orchestrator' | 'auto'): the
    /// composer's `/orchestrate` runs one message as a graph of agents.
    String? mode,
  }) =>
      _go(goal, label: label, attachments: attachments, files: files, mode: mode, context: context);

  @override
  List<Map<String, Object?>> get skills => _agent?.skills ?? const [];

  @override
  ({bool? images, bool? pdf, bool? files})? get capabilities => _agent?.capabilities;

  /// Summarise the stored conversation now (the core's `compact`): a `context.compacted` event
  /// when it did. Null without an agent or while a run goes (it would lose the run's turns).
  @override
  Future<CompactResult?> compact() async {
    final current = _agent;
    if (disposed || current == null || _abort != null) return null;
    final view = _view;
    final result = await _writes(_sessionId, current.compact(sessionId: _sessionId));
    if (result.compacted && !disposed && view == _view) {
      _dispatchEvent({
        'type': 'context.compacted',
        'scope': 'history',
        'beforeTokens': result.beforeTokens,
        'afterTokens': result.afterTokens,
      });
    }
    return result;
  }

  @override
  Future<String?> decide(ClosedQuestion question, {AbortSignal? signal, int? timeoutMs}) async {
    // (A disposed controller has no agent.)
    final current = _agent;
    if (current == null) return null;
    final view = _view;
    return current.decide(
      question,
      signal: signal,
      timeoutMs: timeoutMs,
      sessionId: _sessionId,
      // The only events: what it cost. For the chat that was asked.
      onEvent: (event) {
        if (!disposed && view == _view) _dispatchEvent(event.toJson());
      },
    );
  }

  /// Continue a run that was checkpointed and did not finish (`persistence`: an app that was
  /// killed, a stop, a failure) - its goal, plan and finished steps come from the checkpoint
  /// (`PortRunStore.interrupted` lists them), only what is left runs. Resolves null when it
  /// could not start (a run is going, no agent yet); a checkpoint that cannot be resumed is an
  /// `error` event, as a failed run is.
  Future<ChatRunResult?> resume(String runId) => _go('', resumeFromRunId: runId);

  Future<ChatRunResult?> _go(
    String goal, {
    String? label,
    List<Json>? attachments,
    List<RunFile>? files,
    String? mode,
    String? resumeFromRunId,
    Map<String, Object?>? context,
  }) => _writes(
    _sessionId,
    _runNow(
      goal,
      label: label,
      attachments: attachments,
      files: files,
      mode: mode,
      resumeFromRunId: resumeFromRunId,
      context: context,
    ),
  );

  /// [work] writes the memory of [session] until it is over.
  Future<T> _writes<T>(String session, Future<T> work) {
    late final Future<void> over;
    over = work.then<void>((_) {}, onError: (Object _) {}).whenComplete(() {
      _writing.remove(over);
    });
    _writing[over] = session;
    return work;
  }

  Future<ChatRunResult?> _runNow(
    String goal, {
    String? label,
    List<Json>? attachments,
    List<RunFile>? files,
    String? mode,
    String? resumeFromRunId,
    Map<String, Object?>? context,
    bool asks = false,
  }) async {
    // A view answers this chat's requests, or did when the run that this one follows was asked for.
    final asked = asks || _held.containsKey(_sessionId);
    // The conversation this run belongs to: another one may be shown before it is over
    // ([loadChat], [reset]), and nothing of this one goes there.
    final view = _view;
    final mine = _Live(_sessionId);
    _lives.add(mine);
    final current = _agent;
    if (disposed || current == null || _abort != null) {
      _lives.remove(mine);
      return null;
    }
    final controller = AbortController();
    _abort = controller;
    _asks = asked;
    final control = createRunControl();
    _control = control;
    var left = <String>[];
    var stopped = false;
    var began = false;
    final shownGoal = label ?? goal;
    apply(const StatusAction('running'));
    // A resume shows no new message: the conversation already has the run's question.
    final shownAtAll =
        resumeFromRunId == null &&
        (shownGoal.trim().isNotEmpty || (attachments?.isNotEmpty ?? false));
    // Named before it begins, so that a chat saved while it waits already says whose turn it is.
    final runId = resumeFromRunId == null ? newUuid() : null;
    final info = AgentRunInfo(runId: resumeFromRunId ?? runId!, sessionId: mine.session);
    if (shownAtAll) {
      apply(SubmittedAction(shownGoal, attachments: attachments, runId: runId));
    }
    try {
      // What the person is looking at, read before the run starts (a resume has its own goal). The
      // run is shown as under way meanwhile, and can be stopped.
      Map<String, Object?>? pageCtx;
      if (resumeFromRunId == null) {
        final got = pageContextFor(context);
        pageCtx = got is Future ? await got : got;
        // Another chat, or none, meanwhile: the goal goes back to its own, and what [send] took since.
        if (disposed || view != _view) {
          left = control.pending();
          return null;
        }
      }
      final result = await current.run(
        goal,
        RunOptions(
          signal: controller.signal,
          control: control,
          sessionId: resumeFromRunId == null ? mine.session : null,
          runId: runId,
          resumeFromRunId: resumeFromRunId,
          images: files == null || files.isEmpty ? null : files,
          mode: mode,
          context: pageCtx,
          // The person's pick for this run (`setThinking`); 'auto' sends nothing.
          thinking: thinkingState.runLevel(),
          // Somebody answers the requests ([askAboutWrites]): this run's own mode, not the chat's.
          toolApprovalMode: asked && _mode == ToolApprovalMode.autopilot
              ? ToolApprovalMode.askWrites
              : null,
          onEvent: (event) {
            var json = event.toJson();
            final start = json['type'] == 'run.start';
            if (start) {
              // (A start heard once the chat has left the view is nothing that chat saw.)
              if (view == _view) began = true;
              if (label != null) json = {...json, 'goal': label};
            }
            if (view == _view) {
              _dispatchEvent(
                json,
                attachments: start && (attachments?.isNotEmpty ?? false) ? attachments : null,
              );
            }
            try {
              onEvent?.call(event);
            } catch (_) {
              // a bad host handler must not break the run
            }
            try {
              onRunEvent?.call(event, info);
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
      if (view == _view) {
        apply(
          EventAction({
            'type': 'error',
            'phase': 'run',
            'error': errorText(err),
          }, maxEvents: maxEvents),
        );
      }
      return null;
    } finally {
      _abort = null;
      _control = null;
      _asks = false;
      // The autopilot the agent was not told of while this run went.
      if (asked && _mode == ToolApprovalMode.autopilot) _agent?.setToolApprovalMode(_mode);
      _approvalQueue.settleAll(const ToolApprovalDecision(false, reason: 'the run ended'));
      _questionQueue.cancel();
      apply(StatusAction(_buildStatus.status, _buildStatus.error));
      _lives.remove(mine);
      try {
        onRunEnd?.call(info);
      } catch (_) {
        // a bad host handler must not break the run
      }
      final gone = view != _view;
      // Stopped while it waited for the session: what the user sent goes back to them.
      if ((stopped || gone) && !began && shownAtAll && shownGoal.trim().isNotEmpty) {
        left = [shownGoal, ...left];
      }
      if (gone) {
        _owe(mine, left);
      } else if (left.isEmpty) {
        apply(const UndeliveredAction([]));
      } else if (!controller.signal.aborted && !stopped && followUp) {
        apply(const UndeliveredAction([], settle: true));
        final next = left.join('\n\n');
        unawaited(_writes(_sessionId, _runNow(next, asks: asked)));
      } else {
        apply(UndeliveredAction(left));
      }
    }
  }

  @override
  Future<bool> forgetSkill(String name) async {
    final current = _agent;
    if (disposed || current == null) return false;
    return current.forgetSkill(
      name,
      (event) => apply(EventAction(event.toJson(), maxEvents: maxEvents, at: _now())),
    );
  }

  /// Read the notebook's store again (another window wrote to it).
  Future<void> reloadLearnedSkills() async {
    final current = _agent;
    if (disposed || current == null) return;
    final lessons = await current.reloadLearnedSkills();
    if (!disposed && identical(current, _agent)) apply(NotebookAction(lessonsOf(lessons)));
  }

  /// An MCP App asks to call a tool of its server: the agent's consent gate for it
  /// (`Agent.approveAppToolCall`). [frame] - the asking frame's app id - rides on the request's
  /// `app`, so the card is drawn with THAT frame. Throws when the agent is not ready or the call
  /// was refused.
  Future<void> approveAppToolCall(
    AppToolCallRequest call, {
    String? frame,
    AbortSignal? signal,
  }) async {
    final current = _agent;
    if (disposed || current == null) throw StateError('The agent is not ready');
    await current.approveAppToolCall(
      call,
      signal: signal,
      onEvent: (event) {
        if (disposed) return;
        final json = event.toJson();
        final app = json['app'];
        if (frame != null && json['type'] == 'tool.approval-requested' && app is Map) {
          json['app'] = {...app.cast<String, Object?>(), 'frame': frame};
        }
        apply(EventAction(json, maxEvents: maxEvents, at: _now()));
      },
    );
  }

  /// An MCP App asks the agent's model for an answer (`Agent.sampleForApp`), after [approve].
  Future<Map<String, Object?>> sampleForApp({
    required String server,
    required String resourceUri,
    required Object? params,
    required Future<bool> Function(AppSamplingView view) approve,
    AbortSignal? signal,
  }) async {
    final current = _agent;
    if (disposed || current == null) throw StateError('The agent is not ready');
    return current.sampleForApp(
      server: server,
      resourceUri: resourceUri,
      params: params,
      approve: (view, _) => approve(view),
      signal: signal,
      onEvent: (event) {
        if (!disposed) apply(EventAction(event.toJson(), maxEvents: maxEvents, at: _now()));
      },
    );
  }

  @override
  bool send(String text, {Map<String, Object?>? context}) {
    final control = _control;
    if (control == null) return false;
    // A message into a running turn goes at once: the preview, never a request that waits.
    final got = pageContextFor(context, ask: false);
    return control.send(text, context: got is Future ? null : got);
  }

  @override
  bool stopSubagent(String id) => _control?.stopSubagent(id) ?? false;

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
    // A run a view answers is not loosened to autopilot: that choice is for the runs to come, and
    // the agent hears of it when this one is over.
    if (!_asks || next != ToolApprovalMode.autopilot) _agent?.setToolApprovalMode(next);
    if (_mode == next) return;
    _mode = next;
    changed();
  }

  @override
  void Function()? askAboutWrites() {
    final session = _sessionId;
    _held[session] = (_held[session] ?? 0) + 1;
    var holds = true;
    return () {
      if (!holds) return;
      holds = false;
      final left = _held[session]! - 1;
      if (left > 0) {
        _held[session] = left;
      } else {
        _held.remove(session);
      }
    };
  }

  @override
  bool record({String? user, String? assistant, String? note, String? sessionId}) {
    final of = sessionId ?? _sessionId;
    final said = user?.trim() ?? '';
    final answered = assistant?.trim() ?? '';
    if (disposed || (said.isEmpty && answered.isEmpty)) return false;
    final generation = _dropped[of] ?? 0;
    final exchange = ExchangeAction(user: said, assistant: answered, at: _now());
    List<Future<void>> runs() => [
      for (final MapEntry(key: work, value: session) in _writing.entries)
        if (session == of && !_records.contains(work)) work,
    ];
    final before = _recording;
    Future<void> write() async {
      await before;
      // After the run or compaction under way (and a follow-up run it starts).
      for (var busy = runs(); busy.isNotEmpty; busy = runs()) {
        await Future.wait(busy);
      }
      if ((_dropped[of] ?? 0) != generation) return;
      _landIn(of, exchange);
      final memory = _config.memory;
      if (memory == null) return;
      // Only the runner writes a "[done: ...]": a model's look-alike is made harmless.
      Future<void> keep(String role, String text) =>
          memory.append(of, StoredMessage(role: role, content: text));
      if (said.isNotEmpty) await keep('user', neutralizeActionRecords(said));
      if (answered.isNotEmpty) {
        final kept = neutralizeActionRecords(answered);
        await keep('assistant', note == null || note.isEmpty ? kept : '$kept\n$note');
      }
    }

    // A memory that fails is told, as a run's failure to write it is.
    late final Future<void> done;
    done = write()
        .catchError((Object err) {
          debugPrint('the exchange was not kept in memory: ${errorText(err)}');
        })
        .whenComplete(() {
          _records.remove(done);
          _writing.remove(done);
        });
    _recording = done;
    _records.add(done);
    _writing[done] = of;
    return true;
  }

  @override
  void showSpoken(String messageId, String spoken, {String? sessionId}) =>
      _landIn(sessionId ?? _sessionId, SpokenAction(messageId, spoken));

  /// What no run says of a chat lands in that chat, whichever is shown by then.
  void _landIn(String session, AgentAction action) {
    if (session == _sessionId) {
      apply(action);
    } else {
      (_unshown[session] ??= []).add(action);
    }
  }

  /// Another conversation takes the view: the run of the one shown is stopped, since nobody could
  /// answer or stop it from here on, and nothing more is said to it or shown of it.
  void _leave() {
    if (_abort != null) stop();
    _control = null;
    _view += 1;
  }

  /// What the chat of [run] was told and no run took stays that chat's ([reset] drops the
  /// conversation, these words with it).
  void _owe(_Live run, List<String> left) {
    if (left.isEmpty || run.dropped) return;
    _owed[run.session] = [...?_owed[run.session], ...left];
    if (run.session == _sessionId) _offerOwed();
  }

  /// Offer what the chat in view was told and no run took ([_owed]); what its saved record offered
  /// already is not offered twice.
  void _offerOwed() {
    final have = [for (final x in list(state, 'undelivered')) '$x'];
    final offered = [...have];
    final more = [
      for (final text in _owed[_sessionId] ?? const <String>[])
        if (!offered.remove(text)) text,
    ];
    if (more.isEmpty) return;
    apply(UndeliveredAction([...have, ...more], keepQueued: true));
  }

  @override
  void reset() {
    if (disposed) return;
    for (final run in _lives) {
      if (run.session == _sessionId) run.dropped = true;
    }
    _owed.remove(_sessionId);
    _dropped[_sessionId] = (_dropped[_sessionId] ?? 0) + 1;
    _leave();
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
  void update(AgentConfig next, {bool rebuild = true, ThinkingOptions? options}) {
    if (disposed) return;
    _config = next;
    if (options != null) {
      final before = _thinkingLevelsOption;
      _thinkingLevelsOption = options.thinkingLevels;
      // Other levels offered: the current one stays when it is still among them. Only when the
      // option itself changed - so a `setThinkingLevels` stays until the host's option changes.
      if (!sameThinkingLevels(before, options.thinkingLevels)) {
        thinkingState.offer(thinking: options.thinking, thinkingLevels: options.thinkingLevels);
      }
    }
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
    _leave();
    final switched = sessionId != _sessionId;
    _sessionId = sessionId;
    final before = state;
    apply(LoadAction(messages ?? const [], totalUsage));
    if (switched && identical(state, before)) changed();
    (_unshown.remove(sessionId) ?? const []).forEach(apply);
    _offerOwed();
  }

  @override
  void sendUndelivered() {
    final texts = [for (final x in list(state, 'undelivered')) '$x'];
    // (A run that is under way or still winding down takes no other: the words stay offered.)
    if (disposed || _abort != null || texts.isEmpty) return;
    _owed.remove(_sessionId);
    apply(const UndeliveredAction([], settle: true));
    unawaited(run(texts.join('\n\n')));
  }

  @override
  void discardUndelivered() {
    _owed.remove(_sessionId);
    super.discardUndelivered();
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

class _Live {
  _Live(this.session);
  final String session;
  bool dropped = false;
}
