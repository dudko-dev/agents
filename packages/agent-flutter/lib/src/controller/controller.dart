// One controller for two sources: an agent on this device (`LocalAgentController`, the Dart core
// `dudko_agent`) and an agent on a server (`RemoteAgentController`, the agent-protocol gateway).
// The same snapshot and the same methods as @dudko.dev/agent-web-ui's `createAgentController` /
// `createRemoteAgentController`, so a view draws either unchanged. A controller is a
// `ValueListenable<AgentSnapshot>`: a widget listens, reads `value`, calls the methods.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart'
    show
        AbortSignal,
        Agent,
        AgentConfig,
        AgentEvent,
        AskUserAnswer,
        AskUserRequest,
        CompactResult,
        ClosedQuestion,
        RunFile,
        Usage;
import 'package:flutter/foundation.dart';

import '../page_context/page_context.dart';
import '../page_context/page_env.dart';
import '../state/json.dart';
import '../state/reducer.dart';
import '../state/types.dart';
import 'hidden_chats.dart';
import 'thinking.dart';

/// An error as the person reads it (`errMessage`): its message, without Dart's prefixes.
String errorText(Object err) => switch (err) {
  StateError(:final message) => message,
  ArgumentError(:final message) => '$message',
  final String s => s,
  _ => '$err'.replaceFirst(RegExp(r'^(Exception|Bad state|Invalid argument\(s\)): '), ''),
};

/// The answer of a run (the core's `RunResult`, or a server turn's end).
class ChatRunResult {
  const ChatRunResult({
    required this.finalText,
    required this.stopped,
    required this.usage,
    this.runId = '',
    this.steps = 0,
  });
  final String finalText;
  final bool stopped;
  final Json usage;
  final String runId;
  final int steps;
}

/// An answer to one of the model's questions (`AskUserAnswer`): a choice of the labels offered,
/// the person's own words, or a decline.
sealed class QuestionAnswer {
  const QuestionAnswer();
  Json toJson();
}

class QuestionChoice extends QuestionAnswer {
  const QuestionChoice(this.choice);
  final List<String> choice;
  @override
  Json toJson() => {'choice': choice};
}

class QuestionOther extends QuestionAnswer {
  const QuestionOther(this.other);
  final String other;
  @override
  Json toJson() => {'other': other};
}

class QuestionDeclined extends QuestionAnswer {
  const QuestionDeclined();
  @override
  Json toJson() => {'declined': true};
}

/// A chat goes on answering after another one is opened: its run is not stopped, and what it
/// shows is there when the person comes back.
class BackgroundRuns {
  const BackgroundRuns({this.maxRuns = 3});

  /// How many chats answer at once, one that waits for the person included (at least 1). With a
  /// model on this device in any stage, one of them runs it.
  final int maxRuns;
}

/// What is refused because of the chats that answer meanwhile ([AgentController.runRefusal]).
enum RefusedWork { run, compact, sampling }

/// Why a chat cannot be answered now.
sealed class RunRefusal {
  const RunRefusal();
}

/// [BackgroundRuns.maxRuns] chats are answering.
final class TooManyChatsRefusal extends RunRefusal {
  const TooManyChatsRefusal(this.limit);
  final int limit;
}

/// Another chat is answering with the model on this device.
final class DeviceBusyRefusal extends RunRefusal {
  const DeviceBusyRefusal();
}

/// Something sent to this chat before is still on its way, and no run of it can be steered: a
/// follow-up held at a host's gate, say.
final class MessagePendingRefusal extends RunRefusal {
  const MessagePendingRefusal();
}

/// Everything a view renders at one moment: the state (`AgentUiState`) and what the controller
/// adds - `isRunning`, `isReady`, `pendingApprovals`, `pendingQuestions`, `approvalMode`,
/// `thinking`, `thinkingLevels`, `sessionId`, `restoring`. Immutable: a new snapshot on every change. [json] is exactly the web
/// UI controller's snapshot object.
@immutable
class AgentSnapshot extends AgentUiState {
  AgentSnapshot(super.json);

  bool get isRunning => json['isRunning'] == true;
  bool get isReady => json['isReady'] == true;
  List<ApprovalView> get pendingApprovals => [
    for (final a in objs(json, 'pendingApprovals')) ApprovalView(a),
  ];

  /// The model's questions waiting for the person in THIS view, oldest first.
  List<PendingQuestion> get pendingQuestions => [
    for (final q in objs(json, 'pendingQuestions')) PendingQuestion(q),
  ];
  String get approvalMode => '${json['approvalMode'] ?? 'autopilot'}';
  String get sessionId => '${json['sessionId'] ?? ''}';

  /// The language the chat in view speaks (BCP-47), or `'app'`: it has none of its own.
  String get chatLanguage => '${json['chatLanguage'] ?? 'app'}';

  /// The thinking the NEXT run asks for (`setThinking`; `'auto'`: nothing - the agent's config
  /// decides). A run already going keeps what it started with.
  ThinkingChoice get thinking => '${json['thinking'] ?? 'auto'}';

  /// The thinking levels offered (`thinkingLevels`), in menu order.
  List<ThinkingChoice> get thinkingLevels => [for (final l in list(json, 'thinkingLevels')) '$l'];

  /// A conversation is being read back from a server: show a placeholder, not the empty state.
  bool get restoring => json['restoring'] == true;

  /// The chats that are not shown and have something to say, by session id ([ChatActivity]):
  /// empty without [BackgroundRuns].
  Map<String, ChatActivity> get chats => {
    for (final MapEntry(key: id, value: mark) in (obj(json, 'chats') ?? const {}).entries)
      id: ChatActivity.values.byName('$mark'),
  };

  /// The snapshot without the raw event log - what the client traces record.
  Json toJson() => without(json, const ['events']);
}

/// A question waiting for the person (the core's `AskUserRequest`, plus `expiresAt`).
class PendingQuestion extends QuestionView {
  PendingQuestion(super.json);
  int? get expiresAt => numOf(json, 'expiresAt')?.toInt();
}

/// What runs of this agent that are not the chat's - background tasks - need of the chat they
/// belong to (`VoiceChat`'s tasks). Only an agent on this device has it.
abstract interface class ChatTaskHost {
  /// The agent in use and the config it was built from; null while there is none.
  ({Agent agent, AgentConfig config})? get current;

  /// The agent for a run beside the chat's that is about to begin, once the host lets it send
  /// ([LocalAgentController.beforeTask]). Throws when there is none, or it may not.
  Future<Agent> agentForTask();

  /// Another agent of the chat's, built as its own is: a key goes to its provider only.
  Future<Agent> create(AgentConfig config);

  /// A task asks the person: [event] announced the request or the question [id], and has not
  /// reached the controller's handler yet. It joins `pendingApprovals` / `pendingQuestions` of
  /// whatever chat is shown, is answered with `approve` / `deny` / `answerQuestion`, and the end of
  /// the chat's own run, its Stop or another chat do not answer it. Returns what takes it back.
  void Function() hold(String id, AgentEvent event);

  /// Aborted when that conversation is cleared or deleted, or the controller disposed.
  AbortSignal signal(String sessionId);

  /// A task of that chat goes: left for another one, the chat is kept until this is taken back (the
  /// function returned), so that what is recorded in it meanwhile is saved then, not when it is
  /// opened again.
  void Function() keep(String sessionId);

  /// What a run that is not the chat's spent, counted in that chat's `totalUsage`.
  void spent(String sessionId, Usage usage);

  /// The host's own question, in `pendingQuestions` until it is answered or [signal] aborts.
  Future<AskUserAnswer> ask(AskUserRequest request, AbortSignal signal);
}

/// What a view calls. Both controllers implement it.
abstract class AgentController extends ChangeNotifier implements ValueListenable<AgentSnapshot> {
  AgentController(
    Json initial, {
    ThinkingChoice? thinking,
    List<ThinkingChoice>? thinkingLevels,
    PageContextOptions? pageContextOptions,
    PageContextPlatform? pageContextPlatform,
  }) : _state = initial,
       _pageContextOptions = pageContextOptions {
    _pageContexts = PageContextCollector(
      () => pageContextOptionsNow,
      platform: pageContextPlatform ?? defaultPageContextPlatform(),
    )..start();
    // The thinking of the next run (`setThinking`): the view is told at once, even while a session
    // is read back (it is the person's own pick, not the stream's).
    _thinking = ThinkingChoiceState(notifyNow, thinking: thinking, thinkingLevels: thinkingLevels);
  }

  Json _state;
  late final ThinkingChoiceState _thinking;
  late final PageContextCollector _pageContexts;
  PageContextOptions? _pageContextOptions;

  /// What the person is looking at, sent with each message: the collectors (every one OFF by
  /// default), the host's own entries, the host page around an iframe (`page_context.dart`).
  /// Null shares nothing. A host may change it at any time ([setPageContextOptions]).
  PageContextOptions? get pageContextOptions => _pageContextOptions;

  /// The options the collector reads now (a subclass adds its own entries).
  @protected
  PageContextOptions? get pageContextOptionsNow => _pageContextOptions;

  /// Change what is shared from the next message on.
  void setPageContextOptions(PageContextOptions? options) {
    if (_disposed) return;
    _pageContextOptions = options;
    _pageContexts.start();
    changed();
  }

  /// The controller's page-context collector (the composer's "Sharing" chip previews it).
  PageContextCollector get pageContextCollector => _pageContexts;

  /// What the next message would share, read now without asking anything (null: nothing).
  Map<String, Object?>? previewPageContext() => _disposed ? null : _pageContexts.preview();

  /// The context of a message: [given] as it is (an empty map: the person turned sharing off for
  /// it), else collected now ([ask]: the host page around an iframe is asked for a fresh one).
  /// At once (no future) when it is given or nothing is shared.
  @protected
  FutureOr<Map<String, Object?>?> pageContextFor(Map<String, Object?>? given, {bool ask = true}) {
    if (given != null) return given.isEmpty ? null : given;
    if (_disposed || pageContextOff(pageContextOptionsNow)) return null;
    return ask ? _pageContexts.collect(ask: true) : _pageContexts.preview();
  }

  AgentSnapshot? _snapshot;
  bool _disposed = false;

  /// The state as the reducer keeps it.
  @protected
  Json get state => _state;

  /// The current snapshot: the same object until something changes.
  @override
  AgentSnapshot get value => _snapshot ??= AgentSnapshot({
    ...snapshotOf(viewState),
    'thinking': _thinking.current,
    'thinkingLevels': _thinking.levels,
  });

  /// The thinking part of the controller: the person's level, the levels offered, what the next
  /// run is given (`thinkingState.runLevel()`).
  @protected
  ThinkingChoiceState get thinkingState => _thinking;

  /// The state a view is shown (a remote controller holds the view while it reads a session back).
  @protected
  Json get viewState => _state;

  /// The snapshot's JSON for a state (the controller's own fields added).
  @protected
  Json snapshotOf(Json state);

  /// Fold an action; listeners are told when the state changed.
  @protected
  void apply(AgentAction action) {
    if (_disposed) return;
    final next = agentStateReducer(_state, action);
    if (identical(next, _state)) return;
    _state = next;
    changed();
  }

  /// Replace the state (a turn folded again).
  @protected
  void setState(Json next) {
    _state = next;
    changed();
  }

  /// The snapshot is stale: tell the listeners.
  @protected
  void changed() {
    invalidate();
    if (!_disposed && !holdView) notifyListeners();
  }

  /// The snapshot is stale: the next read of [value] makes it anew. Nobody is told.
  @protected
  void invalidate() => _snapshot = null;

  /// While true, changes are folded but nobody is told (a session read back).
  @protected
  bool get holdView => false;

  /// Tell the listeners now (after a held view is let go).
  @protected
  void notifyNow() {
    _snapshot = null;
    if (!_disposed) notifyListeners();
  }

  bool get disposed => _disposed;

  /// Run a goal (a new turn). Resolves with the result, or null when it could not start.
  /// Run [goal]. [label] is what the transcript shows instead of it, [attachments] the chips of
  /// the message (name, media type, size), [files] what goes to the MODEL with it (pictures,
  /// PDFs, files - an agent on a server takes text only and refuses them).
  ///
  /// [context] is what the person is looking at for this message: null collects it now from
  /// [pageContextOptions]; an empty map sends none (the person turned sharing off).
  ///
  /// [byVoice]: the words were recognized from the person's voice. The message keeps it, and the
  /// agent on the device is told that this is their spoken request, which speech to text may have
  /// misheard.
  Future<ChatRunResult?> run(
    String goal, {
    String? label,
    List<Json>? attachments,
    List<RunFile>? files,
    Map<String, Object?>? context,
    bool byVoice = false,
  });

  /// Summarise the conversation now (`/compact`): null when there is nothing to compact with (no
  /// agent, an agent on a server).
  Future<CompactResult?> compact() async => null;

  /// The agent's skills (name + description; `learned` for its own lessons): the composer offers
  /// each as a "/name" command.
  List<Map<String, Object?>> get skills => const [];

  /// What the agent's model takes besides text (null: not known yet / text only).
  ({bool? images, bool? pdf, bool? files})? get capabilities => null;

  /// Say something to the agent while it works. False when nothing runs or the text is empty.
  /// [context] as for [run] (null: the preview of [pageContextOptions], read without asking).
  bool send(String text, {Map<String, Object?>? context});

  /// Stop the run.
  void stop();

  /// Stop every run, those of chats that are not shown included.
  void stopAll() => stop();

  /// Stop the runs of the chats that are not shown; the one shown goes on. What each has answered
  /// stays its chat's: the followers ([followHiddenChats]) are told of it before this returns, so
  /// a host may let its history go right after.
  void stopHiddenChats() {}

  /// Whether chats go on answering after another one is opened. Null: leaving a chat stops its
  /// run.
  BackgroundRuns? get backgroundRuns => null;

  /// Why [run] - or a compaction, an MCP App's request for the model ([of]) - would be refused
  /// now because of the chats answering meanwhile; null: it would not. A view asks before it
  /// takes the message out of its box.
  RunRefusal? runRefusal([RefusedWork of = RefusedWork.run]) => null;

  /// Hear of the chats that answer while another one is shown, to save them: told of those there
  /// are now at once. Returns what ends it.
  void Function() followHiddenChats(HiddenChatFollower follower) => () {};

  /// Tell the followers now what still waits for its time: before the app may be put away.
  void flushHiddenChats() {}

  /// Whether a server's request to the person ([id]: an elicitation's) is of the chat shown: one
  /// asked by a chat that is not waits until that chat is shown.
  bool asksShownChat(String id) => true;

  /// Stop the run of the chat [sessionId] for good - nothing is sent after it - and wait until it
  /// is over: what a delete does first.
  Future<void> stopSession(String sessionId) async {}

  /// The chat [sessionId] is deleted: what is kept of it goes, and the agent's memory of it.
  Future<void> forgetSession(String sessionId) async {}

  /// Stop ONE running subagent of the run (`RunControl.stopSubagent`): its delegation fails with
  /// a message the model can route around, and the run goes on. False when no subagent with
  /// that id is running here (an agent on a server: always false - the protocol has no route).
  bool stopSubagent(String id) => false;

  /// Let a pending tool call run (`remember`: never ask for this tool again, where the source
  /// allows it).
  void approve(String id, {bool remember = false});

  /// Refuse a pending tool call.
  void deny(String id, [String? reason]);

  /// Answer one of `pendingQuestions`. False when no such question is waiting.
  bool answerQuestion(String id, QuestionAnswer answer);

  /// Switch the consent policy (`autopilot` | `ask-writes` | `ask-all` | `read-only`).
  void setApprovalMode(String mode);

  /// The thinking of the NEXT run (and every one after it, until changed): one of the snapshot's
  /// `thinkingLevels`. False - nothing changed - for a level not offered. A run going now keeps
  /// its own.
  bool setThinking(ThinkingChoice level) => !_disposed && _thinking.set(level);

  /// Offer other thinking levels on a LIVE chat (a model or a provider changed): the snapshot's
  /// `thinkingLevels` become these (in menu order, unknown entries left out, none = all). When the
  /// current `thinking` is no longer offered it becomes `'auto'` (or the first level offered,
  /// without `'auto'`) - the snapshot only: nothing is sent until the next message. Nothing else
  /// changes: no new agent, no new session, a draft kept.
  void setThinkingLevels(List<ThinkingChoice> levels) {
    if (!_disposed) _thinking.offer(thinkingLevels: levels);
  }

  /// For background tasks beside the chat's runs; null with an agent on a server.
  ChatTaskHost? get taskHost => null;

  /// A closed question to a quick model of the agent's, outside any run: nothing of it is a message
  /// or memory. Answers with the id of the chosen option, or null: no answer in time, or an agent
  /// that cannot be asked - one on a server.
  Future<String?> decide(ClosedQuestion question, {AbortSignal? signal, int? timeoutMs}) async =>
      null;

  /// While held, a run of the chat shown now started from then on asks about every write, also when
  /// the chat's mode is `autopilot` (a stricter mode stays as it is), and keeps asking until it is
  /// over: for a view that answers the requests itself, a voice conversation. No other chat's run is
  /// touched, and the snapshot's `approvalMode` does not change. Returns the release.
  /// Null: this controller cannot be made to ask (an agent on a server, whose policy raises the
  /// requests), so the view does not decide any by itself.
  void Function()? askAboutWrites() => null;

  /// An exchange no run made (a live voice model answered by itself): added to the transcript and
  /// to the agent's memory of the conversation, so the next run knows of it. It waits for whatever
  /// writes that memory (a run, a compaction). A conversation that has left the view ([sessionId])
  /// gets it in its memory, and in its transcript when it is shown again. [note] is added under the
  /// answer in the agent's MEMORY only, never shown ("no tool ran for this"). False: nothing was
  /// taken (empty, disposed, an agent on a server).
  bool record({String? user, String? assistant, String? note, String? sessionId}) => false;

  /// As [record], for the agent alone: kept in its memory, and not shown in the transcript. A
  /// controller that does not say otherwise records it as [record] does.
  bool recordUnseen({String? user, String? assistant, String? note, String? sessionId}) =>
      record(user: user, assistant: assistant, note: note, sessionId: sessionId);

  /// The voice was cut on this answer and did not go back to it: the message shows [spoken] (its
  /// beginning), the whole answer stays on it (`written`). Nothing changes while the answer is
  /// being written, or when [spoken] is not a proper beginning of it. [sessionId]: the chat the
  /// message is of (default: the one shown).
  void showSpoken(String messageId, String spoken, {String? sessionId}) {}

  /// The language a chat speaks (BCP-47, or `'app'`: back to the app's), from now on: what
  /// recognition and reading aloud are to use. That chat's alone - the app's and other chats'
  /// stay. The answer being written takes it, what was written keeps its own. [sessionId]: the
  /// chat (default: the one shown). False: not a language tag, or disposed.
  bool setChatLanguage(String language, {String? sessionId}) => false;

  /// The language a chat speaks (`'app'`: none of its own), of one not in view too while a run of
  /// it is held. [AgentSnapshot.chatLanguage] is the shown one's.
  String getChatLanguage({String? sessionId}) => value.chatLanguage;

  /// A BCP-47 tag, or `'app'`.
  @protected
  static bool isChatLanguage(String language) =>
      language == 'app' || _languageTag.hasMatch(language);
  static final _languageTag = RegExp(r'^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$');

  /// Reading this answer aloud was stopped at [offset] of its text, or (null) no longer is: the
  /// message shows it (`ChatMessageView.heardUpTo`), and the run after it is told how far the
  /// person heard. [sessionId]: the chat the message is of (default: the one shown).
  void markHeard(String messageId, int? offset, {String? sessionId}) {}

  /// Clear the whole conversation: the view and the agent's memory of it. This is not a new saved
  /// chat: an agent on the device keeps its session id, so what is sent afterwards is saved into the
  /// chat that was shown - a host that saves chats starts a new one with `loadChat` of a new id
  /// (`newChatId`). An agent on a server forgets the session.
  void reset();

  /// Build the agent again / open the stream again.
  void reload();

  /// Switch to another conversation (a saved chat).
  void loadChat(String sessionId, {List<Json>? messages, Json? totalUsage});

  /// Send the `undelivered` messages as a new message.
  void sendUndelivered();

  /// Drop the `undelivered` messages.
  void discardUndelivered() => apply(const UndeliveredAction([], settle: true));

  /// Forget one of the agent's own lessons (the notebook); false when there is none of that name
  /// (or this agent keeps no notebook: an agent on a server).
  Future<bool> forgetSkill(String name) async => false;

  /// Tear everything down; every method is then a no-op. Idempotent.
  @override
  @mustCallSuper
  void dispose() {
    if (_disposed) return;
    _disposed = true;
    _pageContexts.dispose();
    super.dispose();
  }
}
