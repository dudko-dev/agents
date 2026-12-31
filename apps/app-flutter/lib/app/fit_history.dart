// A chat switched to a model whose window cannot hold it (the web app's `agent/fit-history.ts`):
// the conversation is summarised to fit THAT window, on a model that can read it (the one the
// chat ran on before, else the connected model with the largest window) - never on the small
// model, which cannot read what it would summarise.
//
// The transcript is never rewritten for it: the summary is a VIEW ([FittingStore]) - the first
// messages replaced by one summary while the run's window is small. A model that holds the whole
// conversation drops the view and reads all of it again. A window the app does not know is never
// fitted to: the run's own compaction (the core's) is all there is.

import 'dart:async';
import 'dart:math' as math;

import 'package:dudko_agent/dudko_agent.dart';
import 'package:flutter/foundation.dart';

import '../settings/agent_settings_panel.dart' show shortTokens;
import 'i18n.dart';

/// What every call carries besides the transcript and the app's instruction (the core's
/// `BASE_PROMPT_TOKENS`).
const basePromptTokens = 1500;

/// The least a fitted summary may take.
const _minSummaryTokens = 200;

/// A bound on the summary's call (a long transcript, a slow model).
const _summaryTimeoutMs = 120000;

/// A model's window when it is the model's own (listed, or said by the person).
int? knownWindow(ModelInfo model) => model.windowAssumed ? null : model.contextWindow;

/// The smallest known window of the three roles' models.
int? knownRunWindow(RolePicks? picks) {
  if (picks == null) return null;
  final known = [for (final t in tiers) ?knownWindow(picks[t].model)];
  return known.isEmpty ? null : known.reduce(math.min);
}

/// The fixed part of every call: the core's base and the app's instruction.
int overheadTokens(String instruction) => basePromptTokens + estimateTokens(instruction);

/// The share of [window] a run's prompt may fill: the core's own threshold - the person's share
/// ([config]'s), less where the next answer would not fit after it - where a fitted conversation
/// can get under it.
double thresholdShare(AgentConfig config, int window, int overhead) {
  final reserved = compactionThresholdTokens(config, window);
  return reserved - overhead >= 2 * _minSummaryTokens
      ? reserved / window
      : resolveCompaction(config.compaction).thresholdRatio;
}

/// How much of the window the conversation may take.
int historyRoom(int window, int overhead, double ratio) => (window * ratio).floor() - overhead;

/// The conversation fits this window as it is.
bool historyFits(int tokens, int window, int overhead, double ratio) =>
    tokens <= historyRoom(window, overhead, ratio);

/// A model that may write the summary, with its window; built only when it is picked.
typedef Summariser = ({String label, int window, Future<LanguageModel?> Function() model});

/// Who summarises for [target]: the person's [chosen] one when its window is larger, else
/// [previous] when it holds the whole conversation, else the largest model that holds it, else
/// the largest of all (it reads the newest part that fits it).
Summariser? pickSummariser(
  int tokens,
  int target,
  double ratio, {
  Summariser? previous,
  List<Summariser> others = const [],
  Summariser? chosen,
}) {
  if (chosen != null && chosen.window > target) return chosen;
  bool holds(Summariser s) => tokens <= (s.window * ratio).floor();
  if (previous != null && previous.window > target && holds(previous)) return previous;
  final bigger = [?previous, ...others].where((s) => s.window > target).toList()
    ..sort((a, b) => b.window - a.window);
  return bigger.where(holds).firstOrNull ?? bigger.firstOrNull;
}

enum FitKind {
  /// Summarised to fit.
  compacted,

  /// Summarised as far as it goes, and still too long.
  tooLong,

  /// No model can write the summary, or it failed.
  noSummary,

  /// The instructions and tools alone do not fit: there is nothing to summarise.
  overhead,
}

/// What the fitting did - what the chat says. [by]: who wrote the summary.
typedef FitOutcome = ({FitKind kind, int window, String? by, int? tokens});

/// The summary in place of the first [covered] messages of a chat, made for [window].
typedef FitView = ({StoredMessage summary, int covered, int window});

/// The core's memory with a fitted view per chat: [load] gives the summary and what came after
/// it while a view is set; [append] always goes to the whole transcript underneath. The core's
/// own compaction ([replace]) rewrites the transcript as before, and the view goes.
class FittingStore implements ContextStore {
  FittingStore(this.inner);
  final ContextStore inner;
  final _views = <String, FitView>{};

  /// The whole transcript, whatever view is set.
  Future<List<StoredMessage>> full(String sessionId) => inner.load(sessionId);

  FitView? view(String sessionId) => _views[sessionId];

  void setView(String sessionId, FitView? view) {
    if (view == null) {
      _views.remove(sessionId);
    } else {
      _views[sessionId] = view;
    }
  }

  @override
  Future<List<StoredMessage>> load(String sessionId) async {
    final all = await inner.load(sessionId);
    final view = _views[sessionId];
    if (view == null || all.length < view.covered) return all;
    return [view.summary, ...all.sublist(view.covered)];
  }

  @override
  Future<void> append(String sessionId, StoredMessage message) => inner.append(sessionId, message);

  @override
  Future<void> replace(String sessionId, List<StoredMessage> messages) {
    _views.remove(sessionId);
    return inner.replace(sessionId, messages);
  }

  @override
  Future<void> clear(String sessionId) {
    _views.remove(sessionId);
    return inner.clear(sessionId);
  }
}

/// The most recent messages kept as they are: as many as fit half the room (at most 6).
int _keptRecent(List<StoredMessage> messages, int room) {
  for (final keep in [6, 4, 2]) {
    if (messages.length <= keep) continue;
    if (estimateMessagesTokens(messages.sublist(messages.length - keep)) <= room / 2) return keep;
  }
  return 0;
}

/// Fit a chat to a run's [window], before the run: nothing when the window is unknown or the
/// conversation fits (a view made for a smaller window is dropped then), else a summary on
/// [pickSummariser]'s model as a view. Never throws: a failed summary is said, and the run goes
/// on with the core's own compaction.
Future<FitOutcome?> fitHistory({
  required FittingStore store,
  required String sessionId,
  required int? window,
  required int overhead,
  required double ratio,
  Summariser? previous,
  List<Summariser> others = const [],
  Summariser? chosen,
}) async {
  if (window == null) {
    store.setView(sessionId, null);
    return null;
  }
  final room = historyRoom(window, overhead, ratio);
  if (room <= 0) {
    store.setView(sessionId, null);
    return (kind: FitKind.overhead, window: window, by: null, tokens: overhead);
  }
  final all = await store.full(sessionId);
  final tokens = estimateMessagesTokens(all);
  if (tokens <= room) {
    store.setView(sessionId, null);
    return null;
  }
  // A view made for this window or a smaller one still serves, when it fits.
  final held = store.view(sessionId);
  if (held != null &&
      held.window <= window &&
      all.length >= held.covered &&
      estimateMessagesTokens([held.summary, ...all.sublist(held.covered)]) <= room) {
    return null;
  }
  final none = (kind: FitKind.noSummary, window: window, by: null, tokens: null);
  final by = pickSummariser(
    tokens,
    window,
    ratio,
    previous: previous,
    others: others,
    chosen: chosen,
  );
  if (by == null) return none;
  LanguageModel? model;
  try {
    model = await by.model();
  } on Object {
    model = null;
  }
  if (model == null) return none;
  final keep = _keptRecent(all, room);
  final compacted = await compressHistory(
    all,
    model,
    CompressOptions(
      force: true,
      keepRecent: keep,
      // The summariser reads what its own window holds (the newest part, when not all of it).
      maxInputTokens: (by.window * 0.6).floor(),
      // Not a cap for a summariser that reasons: its thoughts would leave no summary.
      defaultMaxTokens: math.max(_minSummaryTokens, math.min(1500, room ~/ 3)),
      timeoutMs: _summaryTimeoutMs,
    ),
  );
  if (identical(compacted, all) || compacted.isEmpty || compacted.first.role != 'system') {
    return none;
  }
  store.setView(sessionId, (summary: compacted.first, covered: all.length - keep, window: window));
  return (
    kind: estimateMessagesTokens(compacted) <= room ? FitKind.compacted : FitKind.tooLong,
    window: window,
    by: by.label,
    tokens: null,
  );
}

/// What a fitting is made of: the chat, the window, and who may write the summary.
typedef FitRequest = ({
  String sessionId,
  int? window,
  int overhead,
  double ratio,
  // The model the chat is on, as the notice names it.
  String model,
  bool onDevice,
  Summariser? previous,
  List<Summariser> others,
  Summariser? chosen,
});

/// What the chat says after a fitting.
typedef FitNotice = ({String key, FitOutcome outcome, String model, bool onDevice});

/// The chats' conversations fitted to the run's window (the web app's `useFitHistory`): at a
/// switch of the models, when a chat is opened, after a run and, at the latest, before the next.
class ChatFit extends ChangeNotifier {
  ChatFit(this.store);
  final FittingStore store;

  /// The estimated size of the open chat, in tokens (the menu's "too small for this chat").
  int size = 0;

  String? _key;
  FitNotice? _notice;
  ({String key, Future<void> done})? _inFlight;
  var _gone = false;

  static String _keyOf(FitRequest r) => '${r.sessionId}|${r.window ?? 'unknown'}|${r.ratio}';

  /// The notice of the chat and window last prepared; one of another is not shown.
  FitNotice? get notice => _notice?.key == _key ? _notice : null;

  void dismiss() {
    _notice = null;
    _tell();
  }

  /// Two calls for the same chat and window share one fitting.
  Future<void> prepare(FitRequest r) {
    final key = _keyOf(r);
    if (_key != key) {
      _key = key;
      _tell();
    }
    if (_inFlight case (key: final k, :final done) when k == key) return done;
    final done = _fit(r, key);
    _inFlight = (key: key, done: done);
    unawaited(
      done.whenComplete(() {
        if (identical(_inFlight?.done, done)) _inFlight = null;
      }),
    );
    return done;
  }

  Future<void> _fit(FitRequest r, String key) async {
    try {
      final outcome = await fitHistory(
        store: store,
        sessionId: r.sessionId,
        window: r.window,
        overhead: r.overhead,
        ratio: r.ratio,
        previous: r.previous,
        others: r.others,
        chosen: r.chosen,
      );
      // Said until the chat or the window changes (a later look that finds it fitted keeps it).
      if (outcome != null) {
        _notice = (key: key, outcome: outcome, model: r.model, onDevice: r.onDevice);
      }
      size = estimateMessagesTokens(await store.full(r.sessionId));
    } on Object {
      // The run goes on with the core's own compaction.
    }
    _tell();
  }

  void _tell() {
    if (!_gone) notifyListeners();
  }

  @override
  void dispose() {
    _gone = true;
    super.dispose();
  }
}

/// The notice's words (`chat.fit*`).
String fitWords(FitNotice notice) {
  final (:kind, :window, :by, :tokens) = notice.outcome;
  final args = <String, Object>{'model': notice.model, 'window': shortTokens(window)};
  return switch (kind) {
    FitKind.compacted => tr('chat.fitDone', {...args, 'by': by!}),
    FitKind.tooLong => tr('chat.fitTooLong', {...args, 'by': by!}),
    FitKind.noSummary => tr('chat.fitNone', args),
    FitKind.overhead => tr(notice.onDevice ? 'chat.fitOverheadDevice' : 'chat.fitOverhead', {
      ...args,
      'tokens': shortTokens(tokens!),
    }),
  };
}
