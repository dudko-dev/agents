// The controller of an agent ON THIS DEVICE: the Dart core `dudko_agent` built from an
// `AgentConfig` and run here - every model call from the app straight to the provider with the
// person's own key. A port of @dudko.dev/agent-web-ui's `createAgentController` (what has a
// meaning without a browser: no other tabs, no page context, no MCP Apps): build the agent, fold
// its events through the same reducer, run / stop / steer it, the consent and question queues.
//
// Each chat the controller holds is a lane: the one shown, and - with [BackgroundRuns] - those
// whose run goes on while another is shown.

import 'dart:async';
import 'dart:math' as math;

import 'package:dudko_agent/dudko_agent.dart';
import 'package:flutter/foundation.dart' show debugPrint, mapEquals, protected;

import '../page_context/page_context.dart';
import '../state/json.dart';
import '../vault/vault.dart';
import '../voice/session/read_position.dart' show heardTail;
import '../state/reducer.dart';
import 'controller.dart';
import 'hidden_chats.dart';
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

/// [next] when it is no looser than [now] (writes first), by the core's own rule; else [now].
ToolApprovalMode _stricter(ToolApprovalMode now, ToolApprovalMode next) {
  int rank(ToolApprovalMode mode, bool readOnly) =>
      decideToolPermission(toolName: '', readOnly: readOnly, mode: mode).index;
  final writes = rank(next, false) - rank(now, false);
  return (writes != 0 ? writes : rank(next, true) - rank(now, true)) >= 0 ? next : now;
}

bool _onDevice(LanguageModel model) => selectToolMode(model) == 'prompted';

/// A model on this device answers in one of the agent's stages.
bool _runsOnDevice(Agent agent) => [
  agent.plannerModel,
  agent.executorModel,
  agent.synthesizerModel,
  agent.summaryModel,
  ...?agent.tiers?.byTier.values.map((tier) => tier.model),
].any(_onDevice);

/// The id of what an event asks the person, a helper's too; null for any other event.
String? _askedBy(Json event) {
  var e = event;
  while (e['type'] == 'subagent.event') {
    final inner = obj(e, 'event');
    if (inner == null) return null;
    e = inner;
  }
  return switch (e['type']) {
    'tool.approval-requested' ||
    'user.question-asked' ||
    'mcp.elicitation-requested' => '${e['id']}',
    _ => null,
  };
}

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
    this.appLanguage,
    this.autoStart = true,
    this.approvals = true,
    this.questions = true,
    this.followUp = true,
    this.backgroundRuns,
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
    _mode = config.toolApproval?.mode ?? ToolApprovalMode.autopilot;
    _shown = _lane(config.sessionId ?? 'default', createInitialAgentState());
    _lanes.add(_shown);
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

  /// The app's interface language (BCP-47), asked as each turn begins: what a chat that has none
  /// of its own speaks, and what its messages keep (`ChatMessageView.lang`). Without it a chat has
  /// a language only once one is set ([setChatLanguage]).
  final String? Function()? appLanguage;
  final bool autoStart;

  /// Route consent requests here when the config has no `toolApproval.onRequest` of its own.
  final bool approvals;

  /// Route the model's questions here when `askUser` is on without an `onQuestion` of its own.
  final bool questions;

  /// Send what the run never showed the model as the next message once it ends.
  final bool followUp;

  @override
  final BackgroundRuns? backgroundRuns;
  bool get _background => backgroundRuns != null;

  final int Function() _now;
  final Future<Agent> Function(AgentConfig config) _create;

  late ToolApprovalMode _mode;
  Agent? _agent;

  // The chat shown, and with it those whose run goes on (or has not ended yet).
  late _Lane _shown;
  final _lanes = <_Lane>[];
  // MCP Apps' requests for consent: theirs, not a run's.
  final _appApprovals = ApprovalQueue();
  // Background tasks ([taskHost]): runs of the agent that are not a chat's. What they ask waits in
  // queues of their own, so no chat's run, Stop or switch answers it.
  final _taskApprovals = ApprovalQueue();
  late final _taskQuestions = QuestionQueue(
    timeoutMs: () => questionTimeoutOf(_config.askUser),
    now: _now,
    onChange: (_) {
      if (!disposed) changed();
    },
  );

  /// The host's own ([ChatTaskHost.ask]): the core has no time limit for them.
  late final _hostQuestions = QuestionQueue(
    now: _now,
    onChange: (_) {
      if (!disposed) changed();
    },
  );
  final _taskHeld = <String, Object?>{};
  final _taskSignals = <String, AbortController>{};
  // The chats a task goes in, with how many ([ChatTaskHost.keep]): one that is left stays a lane.
  final _working = <String, int>{};
  @override
  late final ChatTaskHost taskHost = _TaskHost(this);

  // Runs that ended unseen, until their chat is shown.
  final _unseen = <String, ChatActivity>{};
  Map<String, ChatActivity> _marks = const {};
  // How often each chat was cleared or deleted: what was asked before is for a chat that is gone.
  final _cleared = <String, int>{};
  // What still writes a chat's memory (runs, compactions, exchanges).
  final _writing = <Future<void>, String>{};
  // The chats whose consent requests a view answers itself ([askAboutWrites]), with how many do.
  final _held = <String, int>{};
  // Exchanges no run made: the last one of each chat, which the next one waits for, and which of
  // [_writing] they are.
  final _recording = <String, Future<void>>{};
  final _records = <Future<void>>{};
  // What was said of a chat that is not held: shown when it is again, for its writer to save.
  final _unshown = <String, List<AgentAction>>{};
  late final HiddenFeed _feed = HiddenFeed(_now);
  // The zone value that leads a follow-up's `run` to its chat.
  final _followKey = Object();
  // The same, without [BackgroundRuns]: whose words they are, and whether the run before asked.
  final _nextKey = Object();
  // What the person told a run that [loadChat] stopped and that never took it, by session: offered
  // in `undelivered` whenever that chat is in view, until they send or discard it.
  final _owed = <String, List<String>>{};
  int _generation = 0;
  int _build0 = 0;
  ({String status, String? error}) _buildStatus = (status: 'idle', error: null);

  /// The built agent, once ready.
  Agent? get agent => _agent;
  AgentConfig get config => _config;

  _Lane _lane(String sessionId, Json state) {
    final lane = _Lane(sessionId, state);
    lane.questions = QuestionQueue(
      timeoutMs: () => questionTimeoutOf(_config.askUser),
      now: _now,
      onChange: (pending) {
        if (disposed) return;
        lane.pendingQuestions = pending;
        if (lane == _shown) changed();
      },
    );
    return lane;
  }

  @override
  Json get state => _shown.state;

  @override
  Json get viewState => _shown.state;

  @override
  void apply(AgentAction action) => _applyTo(_shown, action);

  @override
  void setState(Json next) {
    _shown.state = next;
    changed();
  }

  /// Fold an action of the chat of [lane]. Of a chat not shown the listeners hear a change of its
  /// mark only, and the followers its view.
  void _applyTo(_Lane lane, AgentAction action) {
    if (disposed) return;
    final before = lane.state;
    final next = agentStateReducer(before, action);
    if (identical(next, before)) return;
    lane.state = next;
    // The notebook is the agent's: one for every chat.
    if (!identical(next['learned'], before['learned'])) {
      for (final other in _lanes) {
        if (other != lane) other.state = spread(other.state, {'learned': next['learned']});
      }
      if (lane != _shown) changed();
    }
    if (lane == _shown) return changed();
    if (lane.detached || !_lanes.contains(lane)) return;
    if (_syncMarks()) changed();
    if (_feed.followed) _feed.tell(_viewOf(lane));
  }

  Json _json(_Lane lane, Json s) => {
    ...s,
    'status': agentStatusOf(s),
    'isRunning': s['status'] == 'running',
    'isReady': s['status'] == 'ready',
    'pendingApprovals': pendingApprovalsOf(s),
    'pendingQuestions': lane.pendingQuestions,
    'approvalMode': _policyOf(lane).wire,
    'sessionId': lane.sessionId,
    'chatLanguage': chatLanguageOf(s) ?? 'app',
  };

  @override
  Json snapshotOf(Json s) => {
    ..._json(_shown, s),
    if (_taskHeld.isNotEmpty)
      'pendingApprovals': [...pendingApprovalsOf(s), ..._taskHeld.values.nonNulls],
    if ([..._taskQuestions.pending(), ..._hostQuestions.pending()] case final asked
        when asked.isNotEmpty)
      'pendingQuestions': [..._shown.pendingQuestions, ...asked],
    if (_marks.isNotEmpty)
      'chats': {for (final MapEntry(:key, :value) in _marks.entries) key: value.name},
  };

  AgentSnapshot _viewOf(_Lane lane) => AgentSnapshot({
    ..._json(lane, lane.state),
    'thinking': thinkingState.current,
    'thinkingLevels': thinkingState.levels,
  });

  /// What the writes of the chat of [lane] are judged by.
  ToolApprovalMode _policyOf(_Lane lane) =>
      (_background ? lane.run?.mode ?? lane.pending?.mode : null) ?? _mode;

  /// The marks as they are now; true when they changed.
  bool _syncMarks() {
    final next = {..._unseen};
    for (final lane in _lanes) {
      // (One kept for its tasks is answered by nobody: no mark.)
      if (lane == _shown || lane.detached || (!lane.busy && _keeps(lane.sessionId))) continue;
      if (lane.busy) {
        next[lane.sessionId] = waitsForPerson(lane.state)
            ? ChatActivity.waiting
            : ChatActivity.working;
      } else if (_marks[lane.sessionId] case final mark?) {
        // Its run has just ended: it keeps its mark until it is retired.
        next[lane.sessionId] = mark;
      }
    }
    next.remove(_shown.sessionId);
    if (mapEquals(next, _marks)) return false;
    _marks = next;
    return true;
  }

  /// A run of [session] cannot begin: it has one - or, without [BackgroundRuns], a stopped one is
  /// still winding down.
  bool _occupied(String session) =>
      _lanes.any((l) => l.busy && (l.sessionId == session || (!_background && l.detached)));

  /// Why another chat keeps [session] from being answered by [agent].
  RunRefusal? _refusalOf(String session, Agent agent) {
    final others = [
      for (final l in _lanes)
        if (l.busy && l.sessionId != session) l,
    ];
    final limit = math.max(1, backgroundRuns!.maxRuns);
    if (others.length >= limit) return TooManyChatsRefusal(limit);
    if (others.any((l) => l.holdsDevice) && _runsOnDevice(agent)) return const DeviceBusyRefusal();
    return null;
  }

  @override
  RunRefusal? runRefusal([RefusedWork of = RefusedWork.run]) {
    final current = _agent;
    if (!_background || current == null) return null;
    final session = _shown.sessionId;
    if (of == RefusedWork.run) {
      // (A chat that is running is steered, not refused.)
      if (_shown.run != null) return null;
      // Nothing to steer, and `run` takes no second one.
      if (_occupied(session)) return const MessagePendingRefusal();
      return _refusalOf(session, current);
    }
    final model = of == RefusedWork.sampling ? current.synthesizerModel : current.summaryModel;
    return _lanes.any((l) => l.sessionId != session && l.holdsDevice) && _onDevice(model)
        ? const DeviceBusyRefusal()
        : null;
  }

  void _setBuildStatus(String status, [String? error]) {
    _buildStatus = (status: status, error: error);
    if (!_occupied(_shown.sessionId)) apply(StatusAction(status, error));
  }

  /// The chat that asks [id] (a helper's run has an id of its own, [runId] is the chat's).
  _Lane _askerOf(String id, [String? runId]) =>
      _lanes.where((l) => l.run?.asked.contains(id) ?? false).firstOrNull ??
      _lanes.where((l) => runId != null && l.run?.info.runId == runId).firstOrNull ??
      _shown;

  Future<ToolApprovalDecision> _onRequest(ToolApprovalRequest req, ToolApprovalContext ctx) =>
      (req.app != null
              ? _appApprovals
              : _taskHeld.containsKey(req.id)
              ? _taskApprovals
              : _askerOf(req.id).approvals)
          .handler(req, ctx);

  Future<AskUserAnswer> _onQuestion(AskUserRequest request, AskUserContext ctx) =>
      (_taskHeld.containsKey(request.id)
              ? _taskQuestions
              : _askerOf(request.id, request.runId).questions)
          .handler(request, ctx);

  @override
  bool asksShownChat(String id) =>
      !_lanes.any((l) => l != _shown && (l.run?.asked.contains(id) ?? false));

  @override
  void Function() followHiddenChats(HiddenChatFollower follower) => disposed
      ? () {}
      : _feed.follow(follower, [
          for (final lane in _lanes)
            if (lane != _shown && !lane.detached && lane.busy) _viewOf(lane),
        ]);

  @override
  void flushHiddenChats() => _feed.flush();

  AgentConfig _routed(AgentConfig c) {
    final routeApprovals = approvals && c.toolApproval?.onRequest == null;
    final ask = c.askUser;
    Object? askUser = ask;
    if (questions && ask != null && ask != false) {
      if (ask == true) {
        askUser = AskUserConfig(onQuestion: _onQuestion);
      } else if (ask is AskUserConfig && ask.onQuestion == null) {
        askUser = AskUserConfig(
          onQuestion: _onQuestion,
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
              onRequest: _onRequest,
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
    bool byVoice = false,
  }) => _go(
    goal,
    label: label,
    attachments: attachments,
    files: files,
    mode: mode,
    context: context,
    byVoice: byVoice,
  );

  @override
  List<Map<String, Object?>> get skills => _agent?.skills ?? const [];

  @override
  ({bool? images, bool? pdf, bool? files})? get capabilities => _agent?.capabilities;

  /// Summarise the stored conversation now (the core's `compact`): a `context.compacted` event
  /// when it did. Null without an agent, while a run of this chat goes (it would lose the run's
  /// turns), and while the device's model answers another chat.
  @override
  Future<CompactResult?> compact() async {
    final current = _agent;
    if (disposed || current == null) return null;
    final lane = _shown;
    if (_background
        ? _occupied(lane.sessionId) || runRefusal(RefusedWork.compact) != null
        : _lanes.any((l) => l.busy)) {
      return null;
    }
    final pinned = _pin(lane);
    final done = current.compact(sessionId: lane.sessionId);
    final written = done.then<void>((_) {}, onError: (Object _) {});
    _writing[written] = lane.sessionId;
    unawaited(written.whenComplete(() => _writing.remove(written)));
    final result = await done;
    if (result.compacted && !disposed && (_background || lane == _shown)) {
      pinned(
        EventAction(
          {
            'type': 'context.compacted',
            'scope': 'history',
            'beforeTokens': result.beforeTokens,
            'afterTokens': result.afterTokens,
          },
          maxEvents: maxEvents,
          at: _now(),
        ),
      );
    }
    return result;
  }

  @override
  Future<String?> decide(ClosedQuestion question, {AbortSignal? signal, int? timeoutMs}) async {
    // (A disposed controller has no agent.)
    final current = _agent;
    if (current == null) return null;
    final lane = _shown;
    final pinned = _pin(lane);
    return current.decide(
      question,
      signal: signal,
      timeoutMs: timeoutMs,
      sessionId: lane.sessionId,
      // The only events: what it cost. For the chat that was asked.
      onEvent: (event) {
        if (disposed || !(_background || lane == _shown)) return;
        pinned(EventAction(event.toJson(), maxEvents: maxEvents, at: _now()));
      },
    );
  }

  /// Where an action of something asked now in [lane]'s chat lands: in that chat wherever it is
  /// then, and nowhere once it was cleared or deleted.
  void Function(AgentAction action) _pin(_Lane lane) {
    final cleared = _cleared[lane.sessionId];
    return (action) {
      if (!_background) return apply(action);
      if (_cleared[lane.sessionId] != cleared) return;
      final into = _shown.sessionId == lane.sessionId
          ? _shown
          : _lanes.where((l) => l.sessionId == lane.sessionId && !l.detached).firstOrNull;
      if (into != null) _applyTo(into, action);
    };
  }

  /// Continue a run that was checkpointed and did not finish (`persistence`: an app that was
  /// killed, a stop, a failure) - its goal, plan and finished steps come from the checkpoint
  /// (`PortRunStore.interrupted` lists them), only what is left runs. Resolves null when it
  /// could not start (a run is going, no agent yet); a checkpoint that cannot be resumed is an
  /// `error` event, as a failed run is.
  Future<ChatRunResult?> resume(String runId) => _go('', resumeFromRunId: runId);

  /// Run in the chat shown - or, a follow-up, in the chat whose words it takes.
  Future<ChatRunResult?> _go(
    String goal, {
    String? label,
    List<Json>? attachments,
    List<RunFile>? files,
    String? mode,
    String? resumeFromRunId,
    Map<String, Object?>? context,
    bool byVoice = false,
  }) async {
    final routed = Zone.current[_followKey];
    final follow = routed is _FollowUp && !routed.taken ? routed : null;
    follow?.taken = true;
    final lane = follow?.lane ?? _shown;
    if (follow != null && lane.pending == follow) lane.pending = null;
    final next = Zone.current[_nextKey];
    final after = next is _Next && !next.taken ? next : null;
    if (after != null) {
      after.taken = true;
      final session = after.lane.sessionId;
      if (disposed || _cleared[session] != after.cleared) return null;
      if (after.lane != _shown) {
        // The chat was left or loaded again on the way here: the words are offered there.
        _owe(session, [goal]);
        return null;
      }
    }
    // A view answers this chat's requests, or did when the run that this one follows was asked for.
    final asks =
        _held.containsKey(lane.sessionId) || (follow?.asks ?? false) || (after?.asks ?? false);
    Map<String, Object?>? pageCtx;
    // What the person is looking at is read when a run begins (a resume has its own goal). Words
    // of a chat not shown take none: the page in view is another chat's.
    Future<void> read() async {
      if (follow != null && (follow.carried || lane != _shown)) return;
      final got = pageContextFor(context);
      pageCtx = got is Future ? await got : got;
    }

    final current = _agent;
    if (disposed ||
        current == null ||
        (follow?.cancelled ?? false) ||
        _occupied(lane.sessionId) ||
        (_background && _refusalOf(lane.sessionId, current) != null)) {
      if (follow != null) _giveBack(follow);
      if (after != null && !disposed) _owe(lane.sessionId, [goal]);
      return null;
    }
    // Named before it begins, so that a chat saved while it waits already says whose turn it is.
    final runId = resumeFromRunId == null ? newUuid() : null;
    final run = _LaneRun(
      agent: current,
      info: AgentRunInfo(runId: resumeFromRunId ?? runId!, sessionId: lane.sessionId),
      device: _runsOnDevice(current),
      mode: follow?.mode ?? _mode,
      asks: asks,
    );
    lane.run = run;
    var left = <String>[];
    var stopped = false;
    final shownGoal = label ?? goal;
    // (Read before this message's turn is there.)
    final cut = _heardOf(lane.state);
    // A chat that was left without its run going on hears nothing more.
    void say(AgentAction action) {
      if (!lane.detached) _applyTo(lane, action);
    }

    say(const StatusAction('running'));
    // A resume shows no new message: the conversation already has the run's question.
    final shownAtAll =
        resumeFromRunId == null &&
        (shownGoal.trim().isNotEmpty || (attachments?.isNotEmpty ?? false));
    if (shownAtAll) {
      say(
        SubmittedAction(
          shownGoal,
          attachments: attachments,
          runId: runId,
          byVoice: byVoice,
          lang: _languageFor(lane.state),
        ),
      );
    }
    final written = Completer<void>();
    _writing[written.future] = lane.sessionId;
    try {
      // The run is shown as under way meanwhile, and can be stopped.
      if (resumeFromRunId == null) await read();
      // The chat was left, or everything closed: nothing is asked of a model, and what was said
      // goes back to its chat, what [send] took since too.
      if (disposed || lane.detached) {
        left = run.control.pending();
        return null;
      }
      // The person's pick for this run (`setThinking`); 'auto' sends nothing.
      run.thinking = follow != null && follow.carried ? follow.thinking : thinkingState.runLevel();
      final result = await current.run(
        goal,
        RunOptions(
          signal: run.abort.signal,
          control: run.control,
          sessionId: resumeFromRunId == null ? lane.sessionId : null,
          runId: runId,
          resumeFromRunId: resumeFromRunId,
          images: files == null || files.isEmpty ? null : files,
          mode: mode,
          context: pageCtx,
          byVoice: byVoice ? true : null,
          readAloudUpTo: cut,
          thinking: run.thinking,
          // Its own, so that a mode loosened in another chat is not this one's; and so that a run
          // whose requests a view answers asks about its writes ([askAboutWrites]).
          toolApprovalMode: _background
              ? run.gate(run.mode)
              // (With tasks beside the chat the agent's own mode only ever gets stricter: `_tell`.)
              : _taskSignals.isNotEmpty || (asks && _mode == ToolApprovalMode.autopilot)
              ? run.gate(_mode)
              : null,
          onEvent: (event) {
            var json = event.toJson();
            final start = json['type'] == 'run.start';
            final asked = _askedBy(json);
            if (asked != null) run.asked.add(asked);
            if (json['type'] == 'error' && json['phase'] == 'run') run.failed = true;
            if (start) {
              // (A start heard once the chat has left is nothing that chat saw.)
              if (!lane.detached) run.began = true;
              if (label != null) json = {...json, 'goal': label};
            }
            say(
              EventAction(
                json,
                maxEvents: maxEvents,
                at: _now(),
                attachments: start && (attachments?.isNotEmpty ?? false) ? attachments : null,
                byVoice: start && byVoice,
                lang: start ? _languageFor(lane.state) : null,
              ),
            );
            try {
              onEvent?.call(event);
            } catch (_) {
              // a bad host handler must not break the run
            }
            try {
              onRunEvent?.call(event, run.info);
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
      left = run.control.pending();
      run.failed = true;
      say(
        EventAction({
          'type': 'error',
          'phase': 'run',
          'error': errorText(err),
        }, maxEvents: maxEvents),
      );
      return null;
    } finally {
      _writing.remove(written.future);
      written.complete();
      lane.run = null;
      _settle(lane, 'the run ended');
      // The autopilot the agent was not told of while this run went.
      if (asks && !_background && _mode == ToolApprovalMode.autopilot) _tell(_mode);
      // Whatever the agent did meanwhile: rebuilt, still building, or gone.
      final built = StatusAction(_buildStatus.status, _buildStatus.error);
      if (!lane.detached) {
        say(built);
      } else if (_shown.run == null) {
        apply(built);
      }
      try {
        onRunEnd?.call(run.info);
      } catch (_) {
        // a bad host handler must not break the run
      }
      final gone = lane.detached;
      String? next;
      if (run.dropped) {
        // (`reset`, a delete: the conversation is gone, these words with it.)
        say(const UndeliveredAction([]));
      } else {
        // Stopped while it waited for the session: what the user sent goes back to them.
        if ((stopped || gone) && !run.began && shownAtAll && shownGoal.trim().isNotEmpty) {
          left = [shownGoal, ...left];
        }
        if (gone) {
          _owe(lane.sessionId, left);
        } else if (left.isEmpty) {
          say(const UndeliveredAction([]));
          // Words refused while this run went are still offered.
          if (lane == _shown) _offerOwed();
        } else if (!run.abort.signal.aborted &&
            !stopped &&
            followUp &&
            (!_background || _canFollow(lane))) {
          say(const UndeliveredAction([], settle: true));
          next = left.join('\n\n');
        } else {
          say(UndeliveredAction(left));
          // Of a chat not shown: offered when it is. And words refused while this run went still are.
          lane == _shown ? _offerOwed() : _owe(lane.sessionId, left);
        }
      }
      if (next != null) _followUp(lane, next, run);
      if (!run.dropped) _over(lane, failed: run.failed);
    }
  }

  bool _canFollow(_Lane lane) {
    final current = _agent;
    return current != null &&
        !_occupied(lane.sessionId) &&
        _refusalOf(lane.sessionId, current) == null;
  }

  /// Send [text] as the next message of [lane]'s chat, through [run]: a host's own `run` (a
  /// consent in front of it) is in its way too.
  void _followUp(_Lane lane, String text, _LaneRun? before) {
    final asks = before?.asks ?? false;
    if (!_background) {
      final next = _Next(lane, _cleared[lane.sessionId], asks: asks);
      unawaited(runZoned(() => run(text), zoneValues: {_nextKey: next}));
      return;
    }
    // Of a chat not shown: as the run before it was.
    final carried = lane != _shown && before != null;
    final current = _agent;
    final follow = _FollowUp(
      lane,
      text,
      device: current != null && _runsOnDevice(current),
      carried: carried,
      asks: asks,
      mode: carried ? before.mode : _mode,
      thinking: carried ? before.thinking : null,
    );
    lane.pending = follow;
    unawaited(
      runZoned(() => run(text), zoneValues: {_followKey: follow}).whenComplete(() {
        if (!follow.taken) _giveBack(follow);
      }),
    );
  }

  /// A follow-up that could not start: the words are offered again.
  void _giveBack(_FollowUp follow) {
    final lane = follow.lane;
    if (lane.pending == follow) lane.pending = null;
    if (disposed || follow.dropped) return;
    _owe(lane.sessionId, [follow.text]);
    _over(lane, failed: false);
  }

  /// [lane] may have no run left: then one not shown is retired. Either way, with nobody following
  /// to save it, its chat is kept for whoever follows next.
  void _over(_Lane lane, {required bool failed}) {
    if (lane.busy) return;
    if (lane != _shown) return _retire(lane, failed: failed);
    if (_background && !_feed.followed) _feed.keep(_viewOf(lane));
  }

  /// A chat that is not shown has no run left: its mark says how that ended.
  void _retire(_Lane lane, {required bool failed}) {
    if (!_lanes.contains(lane)) return;
    // (Unless a task of it goes: [ChatTaskHost.keep].)
    final kept = !lane.detached && _keeps(lane.sessionId);
    if (!kept) _lanes.remove(lane);
    if (!lane.detached) {
      _unseen[lane.sessionId] = failed ? ChatActivity.failed : ChatActivity.unseen;
      if (!_feed.followed) {
        _feed.keep(_viewOf(lane));
      } else if (!kept) {
        _feed.release(lane.sessionId);
      }
    }
    if (_syncMarks()) changed();
  }

  /// The chat of [session] is held for the tasks that go in it. (With nobody to save it a chat left
  /// is let go of: what is recorded shows when it is back.)
  bool _keeps(String session) => _feed.followed && _working.containsKey(session);

  /// The lane of a chat that was left, and that no run and no task needs.
  void _letLaneGo(String session) {
    for (final lane in [..._lanes]) {
      if (lane.sessionId != session || lane == _shown || lane.busy || lane.detached) continue;
      _lanes.remove(lane);
      _feed.release(session);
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
    final lane = _shown;
    final pinned = _pin(lane);
    await current.approveAppToolCall(
      call,
      signal: signal,
      // Judged by the mode of the chat the app is shown in.
      runId: _background || _taskSignals.isNotEmpty ? lane.run?.info.runId : null,
      mode: _background || _taskSignals.isNotEmpty ? _policyOf(lane) : null,
      onEvent: (event) {
        if (disposed) return;
        final json = event.toJson();
        final app = json['app'];
        if (frame != null && json['type'] == 'tool.approval-requested' && app is Map) {
          json['app'] = {...app.cast<String, Object?>(), 'frame': frame};
        }
        pinned(EventAction(json, maxEvents: maxEvents, at: _now()));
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
    if (runRefusal(RefusedWork.sampling) != null) {
      throw AppSamplingError('rate-limited', 'The model on this device is answering another chat');
    }
    final lane = _shown;
    final pinned = _pin(lane);
    return current.sampleForApp(
      server: server,
      resourceUri: resourceUri,
      params: params,
      approve: (view, _) => approve(view),
      signal: signal,
      sessionId: _background ? lane.sessionId : null,
      onEvent: (event) {
        if (!disposed) pinned(EventAction(event.toJson(), maxEvents: maxEvents, at: _now()));
      },
    );
  }

  @override
  bool send(String text, {Map<String, Object?>? context}) {
    final control = _shown.run?.control;
    if (control == null) return false;
    // A message into a running turn goes at once: the preview, never a request that waits.
    final got = pageContextFor(context, ask: false);
    return control.send(text, context: got is Future ? null : got);
  }

  @override
  bool stopSubagent(String id) => _shown.run?.control.stopSubagent(id) ?? false;

  /// Answer what the run of [lane] asks with no, for [reason].
  void _settle(_Lane lane, String reason) {
    final no = ToolApprovalDecision(false, reason: reason);
    lane.approvals.settleAll(no);
    // (Without background runs an app's request ends with the run too.)
    if (!_background) _appApprovals.settleAll(no);
    lane.questions.cancel();
  }

  void _halt(_Lane lane, String reason) {
    lane.run?.abort.abort();
    lane.pending?.cancelled = true;
    _settle(lane, reason);
  }

  @override
  void stop() => _halt(_shown, 'stopped by the user');

  @override
  void stopHiddenChats() {
    for (final lane in [..._lanes]) {
      if (lane != _shown) _halt(lane, 'stopped by the user');
    }
    _feed.flush();
  }

  @override
  void stopAll() {
    for (final lane in [..._lanes]) {
      _halt(lane, 'stopped by the user');
    }
    _appApprovals.settleAll(const ToolApprovalDecision(false, reason: 'stopped by the user'));
  }

  Iterable<ApprovalQueue> get _approvalQueues => [
    _appApprovals,
    _taskApprovals,
    for (final lane in _lanes) lane.approvals,
  ];

  @override
  void approve(String id, {bool remember = false}) {
    for (final queue in _approvalQueues) {
      if (queue.approve(id, remember: remember)) return;
    }
  }

  @override
  void deny(String id, [String? reason]) {
    for (final queue in _approvalQueues) {
      if (queue.deny(id, reason)) return;
    }
  }

  @override
  bool answerQuestion(String id, QuestionAnswer answer) {
    final told = switch (answer) {
      QuestionChoice(:final choice) => AskUserChoice(choice),
      QuestionOther(:final other) => AskUserOther(other),
      QuestionDeclined() => const AskUserDeclined(),
    };
    return _taskQuestions.answer(id, told) ||
        _hostQuestions.answer(id, told) ||
        [..._lanes].any((lane) => lane.questions.answer(id, told));
  }

  /// A looser choice is for the chat's run: a lone background task, whose changes a voice announces,
  /// would take it for its own (`choose` in the core: no run named, one going).
  void _tell(ToolApprovalMode next) {
    if (_taskSignals.isEmpty && _taskHeld.isEmpty) return _agent?.setToolApprovalMode(next);
    _agent?.setToolApprovalMode(next, forRun: (runId: _shown.run?.info.runId));
  }

  @override
  void setApprovalMode(String mode) {
    if (disposed) return;
    final next = _modeOfWire(mode);
    // A run a view answers is not loosened to autopilot: that choice is for the runs to come.
    final keeps = next == ToolApprovalMode.autopilot && (_shown.run?.asks ?? false);
    if (!_background) {
      // (The agent hears of it when that run is over.)
      if (!keeps) _tell(next);
      if (_mode == next) return;
      _mode = next;
      changed();
      return;
    }
    // A stricter mode applies to every run at once; a looser one to the chat shown and to new
    // runs only.
    final before = _policyOf(_shown);
    _mode = next;
    final agents = <Agent>{?_agent};
    final tightened = <_LaneRun>[];
    ToolApprovalMode of(_Lane lane, ToolApprovalMode now) =>
        lane == _shown ? next : _stricter(now, next);
    for (final lane in _lanes) {
      if (lane.pending case final pending?) pending.mode = of(lane, pending.mode);
      final run = lane.run;
      if (run == null) continue;
      final was = run.mode;
      run.mode = of(lane, was);
      if (lane != _shown && run.mode != was) tightened.add(run);
      agents.add(run.agent);
    }
    for (final agent in agents) {
      agent.setToolApprovalMode(next, forRun: (runId: keeps ? null : _shown.run?.info.runId));
    }
    // Named one by one: the core tightens other runs only by a choice stricter than its own mode,
    // and a run loosened by its own choice may be looser than that.
    for (final run in tightened) {
      run.agent.setToolApprovalMode(next, forRun: (runId: run.info.runId));
    }
    if (_policyOf(_shown) != before) changed();
  }

  @override
  void Function()? askAboutWrites() {
    final session = _shown.sessionId;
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
  bool record({String? user, String? assistant, String? note, String? sessionId}) =>
      _record(user, assistant, note, sessionId, unseen: false);

  @override
  bool recordUnseen({String? user, String? assistant, String? note, String? sessionId}) =>
      _record(user, assistant, note, sessionId, unseen: true);

  bool _record(
    String? user,
    String? assistant,
    String? note,
    String? sessionId, {
    required bool unseen,
  }) {
    final of = sessionId ?? _shown.sessionId;
    final said = user?.trim() ?? '';
    final answered = assistant?.trim() ?? '';
    if (disposed || (said.isEmpty && answered.isEmpty)) return false;
    final cleared = _cleared[of];
    final exchange = ExchangeAction(user: said, assistant: answered, at: _now());
    List<Future<void>> runs() => [
      for (final work in _writers(of))
        if (!_records.contains(work)) work,
    ];
    final before = _recording[of];
    Future<void> write() async {
      await before;
      // After the run or compaction under way (and a follow-up run it starts).
      for (var busy = runs(); busy.isNotEmpty; busy = runs()) {
        await Future.wait(busy);
      }
      if (_cleared[of] != cleared) return;
      if (!unseen) {
        final lane = _laneOf(of);
        _landIn(
          of,
          ExchangeAction(
            user: said,
            assistant: answered,
            at: exchange.at,
            lang: lane == null ? null : _languageFor(lane.state),
          ),
        );
      }
      final memory = _config.memory;
      if (memory == null) return;
      // Only the runner writes a "[done: ...]": a model's look-alike is made harmless.
      Future<void> keep(String role, String text) =>
          memory.append(of, StoredMessage(role: role, content: text));
      if (said.isNotEmpty) await keep('user', neutralizeActionRecords(said));
      if (answered.isNotEmpty) {
        final kept = neutralizeActionRecords(answered);
        // (A note may quote what the model wrote.)
        final noted = note == null || note.isEmpty ? '' : '\n${neutralizeActionRecords(note)}';
        await keep('assistant', '$kept$noted');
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
          if (_recording[of] == done) _recording.remove(of);
          _writing.remove(done);
        });
    _recording[of] = done;
    _records.add(done);
    _writing[done] = of;
    return true;
  }

  @override
  void showSpoken(String messageId, String spoken, {String? sessionId}) =>
      _landIn(sessionId ?? _shown.sessionId, SpokenAction(messageId, spoken));

  @override
  void markHeard(String messageId, int? offset, {String? sessionId}) =>
      _landIn(sessionId ?? _shown.sessionId, HeardAction(messageId, offset));

  /// What the last answer of a chat was heard up to, when it was not heard to its end: its reading
  /// was stopped, or the person spoke over it in a conversation (the message shows what was said,
  /// the agent's memory has all of it).
  String? _heardOf(Json state) {
    for (final m in objs(state, 'messages').reversed) {
      if (m['role'] != 'assistant') continue;
      final content = '${m['content'] ?? ''}';
      final at = numOf(m, 'heardUpTo')?.toInt();
      if (at != null) return heardTail(content, at);
      if (m['written'] != null) return heardTail(content, content.length);
      return isTruthy(m['unheard']) ? '' : null;
    }
    return null;
  }

  _Lane? _laneOf(String session) => session == _shown.sessionId
      ? _shown
      : _lanes.where((l) => l.sessionId == session && !l.detached).firstOrNull;

  // The language of a turn that begins in the chat of a state.
  String? _languageFor(Json state) => chatLanguageOf(state) ?? appLanguage?.call();

  @override
  bool setChatLanguage(String language, {String? sessionId}) {
    if (disposed || !AgentController.isChatLanguage(language)) return false;
    _landIn(
      sessionId ?? _shown.sessionId,
      ChatLanguageAction(language == 'app' ? appLanguage?.call() : language),
    );
    return true;
  }

  @override
  String getChatLanguage({String? sessionId}) {
    final of = sessionId ?? _shown.sessionId;
    final lane = _laneOf(of);
    if (lane != null) return chatLanguageOf(lane.state) ?? 'app';
    // Of a chat not held: what was set of it and waits for it to be shown.
    for (final action in (_unshown[of] ?? const <AgentAction>[]).reversed) {
      if (action is ChatLanguageAction) return action.lang ?? 'app';
    }
    return 'app';
  }

  /// What no run says of a chat lands in that chat, shown or not.
  void _landIn(String session, AgentAction action) {
    if (disposed) return;
    final lane = _laneOf(session);
    if (lane != null) {
      _applyTo(lane, action);
    } else {
      (_unshown[session] ??= []).add(action);
    }
  }

  /// The conversation of [session] is gone: what was asked of it before is not for what follows.
  void _clearedNow(String session) {
    _cleared[session] = (_cleared[session] ?? 0) + 1;
    _unshown.remove(session);
    _endTasksOf(session);
  }

  void _heldChanged() {
    if (!disposed) changed();
  }

  void _endTasksOf(String session) {
    _taskSignals.remove(session)?.abort();
    _working.remove(session);
    _letLaneGo(session);
  }

  /// Before a background task, or the small agent that starts them, sends anything: a host that
  /// asks for consent in front of [run] asks here too, and throws when it is refused.
  @protected
  Future<void> beforeTask() async {}

  /// The shown chat gives up the view. Without [BackgroundRuns] its run is stopped, since nobody
  /// could answer or stop it from here on, and nothing more is said to it or shown of it.
  void _leave() {
    final lane = _shown;
    if (_goesOn(lane) || (!lane.busy && _keeps(lane.sessionId))) return;
    if (lane.busy) _halt(lane, 'stopped by the user');
    lane.detached = true;
  }

  bool _goesOn(_Lane lane) =>
      _background && (lane.pending != null || (lane.run != null && !lane.run!.dropped));

  /// Show [next]. The chat left stays while its run goes.
  void _show(_Lane next) {
    final left = _shown;
    _shown = next;
    if (!_lanes.contains(next)) _lanes.add(next);
    _unseen.remove(next.sessionId);
    final kept = !left.detached && _keeps(left.sessionId) && left.sessionId != next.sessionId;
    if (left != next && !left.busy && !kept) _lanes.remove(left);
    _syncMarks();
    invalidate();
    if (left == next) return;
    _feed.release(next.sessionId);
    if (!left.detached && _feed.followed) _feed.tell(_viewOf(left));
  }

  /// What the chat of [session] was told and no run took stays that chat's.
  void _owe(String session, List<String> left) {
    if (left.isEmpty) return;
    _owed[session] = [...?_owed[session], ...left];
    if (session == _shown.sessionId) _offerOwed();
  }

  /// Offer what the chat in view was told and no run took ([_owed]); what its saved record offered
  /// already is not offered twice.
  void _offerOwed() {
    final have = [for (final x in list(state, 'undelivered')) '$x'];
    final offered = [...have];
    final more = [
      for (final text in _owed[_shown.sessionId] ?? const <String>[])
        if (!offered.remove(text)) text,
    ];
    if (more.isEmpty) return;
    apply(UndeliveredAction([...have, ...more], keepQueued: true));
  }

  @override
  void reset() {
    if (disposed) return;
    final session = _shown.sessionId;
    for (final lane in _lanes) {
      if (lane.sessionId != session) continue;
      lane.run?.dropped = true;
      lane.pending?.dropped = true;
    }
    _owed.remove(session);
    _feed.forget(session);
    _clearedNow(session);
    if (_shown.busy) _halt(_shown, 'stopped by the user');
    _shown.detached = true;
    _show(_lane(session, agentStateReducer(_shown.state, const ResetAction())));
    changed();
    unawaited(_config.memory?.clear(session).catchError((Object _) {}));
  }

  /// Stop the runs of a deleted chat for good: nothing is sent after them, nothing of them told.
  void _drop(String session) {
    _clearedNow(session);
    for (final lane in [..._lanes]) {
      if (lane.sessionId != session || !lane.busy) continue;
      lane.run?.dropped = true;
      lane.pending?.dropped = true;
      if (lane != _shown) lane.detached = true;
      _halt(lane, 'the chat was deleted');
      lane.pending = null;
      if (lane != _shown && !lane.busy) _lanes.remove(lane);
    }
    _feed.forget(session);
    _owed.remove(session);
    _unseen.remove(session);
    if (_syncMarks()) changed();
  }

  List<Future<void>> _writers(String session) => [
    for (final MapEntry(:key, :value) in _writing.entries)
      if (value == session) key,
  ];

  @override
  Future<void> stopSession(String sessionId) async {
    if (disposed) return;
    _drop(sessionId);
    await Future.wait(_writers(sessionId));
  }

  @override
  Future<void> forgetSession(String sessionId) async {
    if (disposed) return;
    _background ? _drop(sessionId) : _clearedNow(sessionId);
    final under = _writers(sessionId);
    final memory = _config.memory;
    if (memory == null) {
      if (_background) await Future.wait(under);
      return;
    }
    await memory.clear(sessionId);
    if (under.isEmpty) return;
    // What still wrote has written it again.
    await Future.wait(under);
    await memory.clear(sessionId);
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
    // A chat still being answered, or kept for its tasks, is shown as it is, not as it was stored.
    final live = _lanes
        .where(
          (l) =>
              l.sessionId == sessionId &&
              !l.detached &&
              (l.busy ? l != _shown || _goesOn(l) : l != _shown),
        )
        .firstOrNull;
    _leave();
    if (live != null) {
      _show(live);
    } else {
      final next = _lane(
        sessionId,
        agentStateReducer(_shown.state, LoadAction(messages ?? const [], totalUsage)),
      );
      // (The status of the chat left is its own.)
      if (_background && !_occupied(sessionId)) {
        next.state = agentStateReducer(
          next.state,
          StatusAction(_buildStatus.status, _buildStatus.error),
        );
      }
      _show(next);
    }
    changed();
    (_unshown.remove(sessionId) ?? const []).forEach(apply);
    _offerOwed();
  }

  @override
  void sendUndelivered() {
    final texts = [for (final x in list(state, 'undelivered')) '$x'];
    // (A run that is under way or still winding down takes no other: the words stay offered.)
    if (disposed || texts.isEmpty || _occupied(_shown.sessionId) || runRefusal() != null) return;
    _owed.remove(_shown.sessionId);
    apply(const UndeliveredAction([], settle: true));
    _followUp(_shown, texts.join('\n\n'), null);
  }

  @override
  void discardUndelivered() {
    _owed.remove(_shown.sessionId);
    super.discardUndelivered();
  }

  @override
  void dispose() {
    if (disposed) return;
    _feed.close();
    const closed = ToolApprovalDecision(false, reason: 'the view was closed');
    for (final lane in [..._lanes]) {
      lane.run?.abort.abort();
      lane.pending?.cancelled = true;
      lane.approvals.settleAll(closed);
      lane.questions.dispose();
    }
    _appApprovals.settleAll(closed);
    _taskSignals.keys.toList().forEach(_endTasksOf);
    _taskApprovals.settleAll(closed);
    _taskQuestions.dispose();
    _hostQuestions.dispose();
    _build0 += 1;
    _agent = null;
    super.dispose();
  }
}

class _TaskHost implements ChatTaskHost {
  _TaskHost(this.c);
  final LocalAgentController c;

  @override
  ({Agent agent, AgentConfig config})? get current => switch (c._agent) {
    final agent? when !c.disposed => (agent: agent, config: c._config),
    _ => null,
  };

  @override
  Future<Agent> agentForTask() async {
    await c.beforeTask();
    return current?.agent ?? (throw StateError('The agent is not ready'));
  }

  @override
  Future<Agent> create(AgentConfig config) => c._create(
    config.copyWith(
      credentials: switch (config.credentials) {
        final ProviderCredentialStore store => store.scopedTo(config),
        final other => other,
      },
    ),
  );

  @override
  void Function() hold(String id, AgentEvent event) {
    c._taskHeld[id] = pendingApprovalsOf(
      agentStateReducer(createInitialAgentState(), EventAction(event.toJson())),
    ).firstOrNull;
    c._heldChanged();
    return () {
      if (!c._taskHeld.containsKey(id)) return;
      c._taskHeld.remove(id);
      c._heldChanged();
    };
  }

  @override
  AbortSignal signal(String sessionId) {
    if (c.disposed) return (AbortController()..abort()).signal;
    return (c._taskSignals[sessionId] ??= AbortController()).signal;
  }

  @override
  void Function() keep(String sessionId) {
    c._working[sessionId] = (c._working[sessionId] ?? 0) + 1;
    final ended = c._taskSignals[sessionId]?.signal;
    var held = true;
    return () {
      if (!held) return;
      held = false;
      // What was recorded last lands first. (Of a cleared chat nothing is left to let go of.)
      unawaited(
        (c._recording[sessionId] ?? Future<void>.value()).then((_) {
          if ((ended?.aborted ?? false) || c.disposed) return;
          final left = (c._working[sessionId] ?? 0) - 1;
          if (left > 0) {
            c._working[sessionId] = left;
            return;
          }
          c._working.remove(sessionId);
          c._letLaneGo(sessionId);
        }),
      );
    };
  }

  @override
  void spent(String sessionId, Usage usage) => c._landIn(
    sessionId,
    EventAction(UsageEvent('app', usage).toJson(), maxEvents: c.maxEvents, at: c._now()),
  );

  @override
  Future<AskUserAnswer> ask(AskUserRequest request, AbortSignal signal) =>
      c._hostQuestions.handler(request, AskUserContext(signal));
}

/// A run in a lane.
class _LaneRun {
  _LaneRun({
    required this.agent,
    required this.info,
    required this.device,
    required this.mode,
    required this.asks,
  });
  final Agent agent;
  final AgentRunInfo info;
  final abort = AbortController();
  final control = createRunControl();

  /// A model on this device answers in one of its stages.
  final bool device;

  /// The chat's mode, which its writes are judged by - see [gate].
  ToolApprovalMode mode;

  /// Its requests are answered by a view ([AgentController.askAboutWrites]), for its whole life.
  final bool asks;

  ToolApprovalMode gate(ToolApprovalMode mode) =>
      asks && mode == ToolApprovalMode.autopilot ? ToolApprovalMode.askWrites : mode;
  String? thinking;
  bool began = false;

  /// Its chat was cleared or deleted: nothing more is sent after it.
  bool dropped = false;
  bool failed = false;

  /// The ids of what it asked the person.
  final asked = <String>{};
}

/// Words on their way to be a chat's next message.
class _FollowUp {
  _FollowUp(
    this.lane,
    this.text, {
    required this.device,
    required this.carried,
    required this.asks,
    required this.mode,
    required this.thinking,
  });
  final _Lane lane;
  final String text;
  final bool device;

  /// Of a chat not shown when asked: [thinking] is the run's before it, and so is [mode] (else
  /// the mode chosen then; a later choice reaches it as it reaches a run).
  final bool carried;

  /// The run before it asked about its writes: so does this one.
  final bool asks;
  ToolApprovalMode mode;
  final String? thinking;

  /// Its `run` reached the controller.
  bool taken = false;
  bool cancelled = false;
  bool dropped = false;
}

/// Words on their way to be the next message of [lane]'s chat, without [BackgroundRuns].
class _Next {
  _Next(this.lane, this.cleared, {required this.asks});
  final _Lane lane;

  /// How often its chat was cleared by then.
  final int? cleared;

  /// The run before asked about its writes: so does this one.
  final bool asks;

  /// Its `run` reached the controller.
  bool taken = false;
}

/// A chat the controller holds.
class _Lane {
  _Lane(this.sessionId, this.state);
  final String sessionId;
  Json state;
  final approvals = ApprovalQueue();
  late final QuestionQueue questions;
  List<Map<String, Object?>> pendingQuestions = const [];
  _LaneRun? run;
  _FollowUp? pending;

  /// Left for good: it is told and shown nothing more.
  bool detached = false;

  bool get busy => run != null || pending != null;
  bool get holdsDevice => run?.device ?? pending?.device ?? false;
}
