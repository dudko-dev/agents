// A conversation by voice in the shown chat (apps/app's voice-chat/Conversation.tsx): the
// package's `VoiceChat` and screen, joined to the app's ways, its consent and its settings.
//
// The rules it holds, each with a test (test/voice_chat_test.dart):
// - nothing is opened but by the person's own tap (the screen's `onStart` and Retry);
// - the sound goes to a provider only after the person agreed to it, asked before the first sound
//   and kept in the settings; a "no" starts nothing;
// - everything the chat's run sends to is allowed before the microphone opens, so a conversation
//   never waits on a question in the middle;
// - the conversation ends when the chat is left or hidden.
//
// What the person asks for is worked on as background tasks (`tasks.dart`), which go on when the
// conversation ends: the list of them stays, with a Stop for each.

import 'dart:async';

import 'package:dudko_agent/dudko_agent.dart' show AgentEvent, TaskAgent;
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/voice_screen.dart';
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter/widgets.dart';

import '../app/controls.dart';
import '../app/i18n.dart';
import 'logic.dart';
import 'speaker_check.dart';
import 'tasks.dart';
import 'words.dart';

/// Settings → Voice → Conversation, and what of the chat a conversation asks.
typedef ConversationSettings = ({
  bool on,
  String way,
  String name,
  int silenceMinutes,
  int maxMinutes,
  bool strict,
  bool autopilot,
  int autopilotSeenVersion,
  List<String> consent,
  String approvalMode,
  bool tasks,
  int taskTokens,

  /// Voice turn by turn: what the person's voice does to a reading ('off', 'auto', 'confirmed').
  String turnsBargeIn,
});

/// What a conversation runs on now: the ways' providers and voices.
typedef ConversationRoute = ({bool googleKey, ChainRoute chain, bool canSpeak});

/// What the app gives a conversation; read at each use.
class ConversationHost {
  const ConversationHost({
    required this.settings,
    required this.save,
    required this.route,
    required this.nameOf,
    required this.approvalModeName,
    required this.allowed,
    required this.allow,
    required this.soundKey,
    required this.askSound,
    required this.transport,
    required this.toolTitle,
    required this.taskAgent,
    required this.onTaskEvent,
  });

  /// The agent of a background task, asked at each start (`ConsentedAgentController.taskAgent`).
  final Future<TaskAgent> Function() taskAgent;

  /// Every event of a task's run, heard in that run: what is one run's is kept for it.
  final void Function(AgentEvent event, VoiceTaskRun task) onTaskEvent;

  final ConversationSettings Function() settings;

  /// The title of a tool of one of the person's servers, to name it aloud; null: its own name.
  final String? Function(String name) toolTitle;
  final void Function(Map<String, Object?> changes) save;
  final ConversationRoute Function() route;
  final String Function(String provider) nameOf;
  final String Function() approvalModeName;

  /// Everything a conversation this way sends text to was allowed already.
  final bool Function(String way) allowed;

  /// What a permission for a provider's getting sound is kept under.
  final String Function(String provider) soundKey;

  /// Ask what was not; false when the person said no.
  final Future<bool> Function(String way) allow;

  /// May the sound go to [providers]? Asked once, before the first sound.
  final Future<bool> Function(String way, List<String> providers) askSound;

  /// How a conversation this way hears and speaks. [agentSpeaks]: whether the agent is heard now.
  /// [onProblem]: a call for speech failed, in the app's words; null: one worked again.
  /// [speaker]: where the readings' echo is checked.
  final VoiceChatTransport Function(
    String way,
    bool Function() agentSpeaks,
    void Function(String? words) onProblem,
    SpeakerCheck speaker,
  )
  transport;
}

const _idle = VoiceViewState();

/// The conversation of one chat: what `AgentChat(voice: ...)` draws, and what stands behind it.
class Conversation extends ChangeNotifier implements AgentChatVoice {
  Conversation({required this.chat, required this.host}) {
    screen = VoiceScreenController(
      state: state,
      levels: level,
      tasks: tasks,
      onStopTask: (id) => _voice?.stopTask(id) ?? false,
      onStart: _start,
      onEnd: stop,
      // The person's tap, and nothing else, answers on the screen.
      onAnswer: (id, decision) =>
          decision == VoiceApprovalDecision.allow ? chat.approve(id) : chat.deny(id),
      onAutopilotOff: () => _voice?.setAutopilot(false),
      onSendOverheard: (id) => _voice?.sendOverheard(id),
      onRetry: _retry,
      onDismiss: _dismiss,
      onWayChange: (id) => host.save({'voiceChatWay': id}),
    );
    screen.addListener(notifyListeners);
    problem.addListener(notifyListeners);
    chat.addListener(_chatChanged);
    refresh();
  }

  final AgentController chat;
  final ConversationHost host;
  late final VoiceScreenController screen;

  /// The chat's background tasks: one board for all its conversations.
  late final taskBoard = VoiceTaskBoard(chat: chat, agent: host.taskAgent);

  /// The tasks listed: of the conversation that goes, and of the last one while they are there.
  final ValueNotifier<List<VoiceChatTask>> tasks = ValueNotifier(const []);

  /// What the screen is drawn from.
  final ValueNotifier<VoiceViewState> state = ValueNotifier(_idle);
  final ValueNotifier<double> level = ValueNotifier(0);

  /// A call for speech that failed, said over the message box while the conversation goes on.
  final ValueNotifier<String?> problem = ValueNotifier(null);

  /// Why the last conversation failed, as [failure] says it: the app's words for it go into the
  /// chat's labels, which are above the chat.
  final ValueNotifier<String?> kind = ValueNotifier(null);

  VoiceChat? _voice;
  ({String way, bool autopilot})? _begun;

  /// The echo check of the conversation going.
  SpeakerCheck? _speaker;
  var _asking = false;
  var _disposed = false;

  /// The conversation got as far as listening: a failure after that is not one to begin.
  var _listened = false;

  /// A request was left to the screen (a skill, no clear answer): only the chat has its card.
  var _leftToChat = false;

  /// A conversation holds the microphone.
  bool get active => state.value.microphone != VoiceMicrophone.off;

  /// A background task goes or waits, whether a conversation does or not.
  bool get tasksGo => taskBoard.isGoing;

  /// What ends the chats' answers ends the tasks too.
  void stopTasks() => taskBoard.stopAll();

  /// The background tasks going that were started in another chat than the one shown.
  Iterable<VoiceChatTask> get tasksElsewhere {
    final shown = chat.value.sessionId;
    return tasks.value.where((task) => !task.isOver && task.sessionId != shown);
  }

  void stopTasksElsewhere() {
    for (final task in [...tasksElsewhere]) {
      _voice?.stopTask(task.id);
    }
  }

  /// Why the last conversation failed, where the app knows better than the screen: 'key' - the
  /// provider refused it; 'start' - it did not begin, for no reason the screen can name.
  String? get failure {
    final s = state.value;
    if (active || s.error == null) return null;
    if (refusedKey(s.error)) return 'key';
    return !_listened && voiceProblemOf(s.error) == VoiceViewProblem.unknown ? 'start' : null;
  }

  /// The chat's sentences as this conversation says them: why it failed, and what an app on a
  /// device says where the web speaks of a browser.
  Map<String, Object> get labelOverrides => {
    ...voiceLabelOverrides(
      halfDuplex: (_begun?.way ?? wayOf(host.settings().way, _ways)) == voiceWayChain,
    ),
    if (failure == 'key') 'voice.errorUnknown': tr('talk.errorKey', {'provider': 'Google'}),
    if (failure == 'start') 'voice.errorUnknown': tr('talk.errorStart'),
  };

  @override
  AgentChatVoiceParts parts(BuildContext context, {required bool compact, bool composer = true}) {
    final parts = screen.parts(context, compact: compact, composer: composer);
    final words = problem.value;
    if (words == null || !active) return parts;
    return AgentChatVoiceParts(
      active: parts.active,
      approvalId: parts.approvalId,
      header: parts.header,
      entry: parts.entry,
      screen: parts.screen,
      side: parts.side,
      dock: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AppNote(words, key: const ValueKey('voice-problem')),
          ?parts.dock,
        ],
      ),
      dockAlone: parts.dockAlone,
      extra: parts.extra,
    );
  }

  var _waiting = false;

  /// A question of the chat's own waits for the person: the voice screen gives way to it.
  void _chatChanged() {
    if (_endIfNotAllowed()) return;
    final waiting = chat.value.pendingQuestions.isNotEmpty;
    if (waiting == _waiting) return;
    _waiting = waiting;
    refresh();
  }

  /// GUARD: another model picked while talking, or anything else that would send words or sound
  /// to someone the person has not allowed, ends the conversation: starting it again asks. The
  /// sound has a permission of its own, and speech to text may follow the model.
  bool _endIfNotAllowed() {
    final begun = _begun;
    if (begun == null || !active) return false;
    final sound = soundTo(begun.way, host.route().chain.stt);
    if (host.allowed(begun.way) &&
        notAgreed(sound, host.settings().consent, host.soundKey).isEmpty) {
      return false;
    }
    stop();
    return true;
  }

  List<String> get _ways {
    final route = host.route();
    return waysFor(googleKey: route.googleKey, chain: route.chain, canSpeak: route.canSpeak);
  }

  /// Tell the screen what the settings and the chat say now.
  void refresh() {
    if (_disposed) return;
    final talk = host.settings();
    taskBoard.limit(talk.taskTokens);
    final route = host.route();
    final ways = _ways;
    final snapshot = chat.value;
    screen.options = VoiceScreenOptions(
      ways: [
        for (final way in ways)
          VoiceScreenWay(
            id: way,
            title: wayTitle(way),
            // The dialog's line beside the name: who bills it, never an amount.
            price: isBilled(way, route.chain) ? tr('talk.billed') : null,
            note:
                '${soundSentence(way, route.chain, host.nameOf)} '
                        '${readSentence(way, route.chain, host.nameOf)}'
                    .trim(),
          ),
      ],
      way: wayOf(talk.way, ways),
      limits: VoiceScreenLimits(
        silenceMinutes: talk.silenceMinutes,
        maxMinutes: talk.maxMinutes,
        inSettings: true,
      ),
      warnAutopilot: warnsAutopilot(
        setting: talk.autopilot,
        mode: talk.approvalMode,
        seen: talk.autopilotSeenVersion,
      ),
      approvalModeName: host.approvalModeName(),
      needsChat: snapshot.pendingQuestions.isNotEmpty || _leftToChat,
      disabled: !talk.on || ways.isEmpty,
    );
    // Switched off in Settings: what goes on ends.
    if (!talk.on) stop();
    _endIfNotAllowed();
    if (_voice != null) _show();
  }

  void _start(VoiceStartChoice choice) {
    final talk = host.settings();
    final ways = _ways;
    final way = wayOf(choice.way ?? talk.way, ways);
    if (way == null || !talk.on) return;
    _askThenBegin(
      way,
      autopilotFor(
        setting: talk.autopilot,
        mode: talk.approvalMode,
        seen: talk.autopilotSeenVersion,
        accepted: choice.autopilot,
      ),
    );
  }

  void _retry() {
    final last = _begun;
    final talk = host.settings();
    if (last == null || !talk.on || !_ways.contains(last.way)) return;
    _askThenBegin(last.way, last.autopilot && talk.autopilot && carries(talk.approvalMode));
  }

  void _askThenBegin(String way, bool autopilot) {
    if (_asking) return;
    final talk = host.settings();
    final warned = warnsAutopilot(
      setting: talk.autopilot,
      mode: talk.approvalMode,
      seen: talk.autopilotSeenVersion,
    );
    final providers = notAgreed(soundTo(way, host.route().chain.stt), talk.consent, host.soundKey);
    // Nothing to ask: begun at once, inside the tap.
    if (providers.isEmpty && host.allowed(way)) return _begin(way, autopilot, warned);
    _asking = true;
    unawaited(() async {
      try {
        if (providers.isNotEmpty) {
          if (!await host.askSound(way, providers) || _disposed) return;
          host.save({
            'voiceChatConsent': {
              ...host.settings().consent,
              ...providers.map(host.soundKey),
            }.toList(),
          });
        }
        if (!host.allowed(way) && !await host.allow(way)) return;
        // Left, or switched off, while the person was asked.
        if (!_disposed && host.settings().on) _begin(way, autopilot, warned);
      } finally {
        _asking = false;
      }
    }());
  }

  void _begin(String way, bool autopilot, bool warned) {
    // Until the next one is made it keeps the list of its tasks.
    _voice?.stop();
    problem.value = null;
    kind.value = null;
    _listened = false;
    _begun = (way: way, autopilot: autopilot);
    final talk = host.settings();
    // Those that go are still asked after and stopped in it with the switch off.
    final board = talk.tasks || tasksGo ? taskBoard.of(talk.taskTokens) : null;
    VoiceChat? made;
    final VoiceChat voice;
    final speaker = SpeakerCheck()..addListener(_show);
    try {
      voice = made = VoiceChat(
        chat: chat,
        transport: host.transport(
          way,
          () => made?.value.session.status == VoiceSessionStatus.speaking,
          (words) {
            if (!_disposed) problem.value = words;
          },
          speaker,
        ),
        autopilot: autopilot,
        // Null: one run of the chat at a time.
        tasks: board == null
            ? null
            : VoiceTasksOptions(board: board, onTaskEvent: host.onTaskEvent),
        approvals: VoiceApprovalOptions(
          read: replyReaderOf((question, {signal}) => chat.decide(question, signal: signal)),
          strict: talk.strict ? VoiceApprovalStrictness.code : VoiceApprovalStrictness.off,
        ),
        words: voiceWords(),
        toolTitle: host.toolTitle,
        assistantName: talk.name.isEmpty ? null : talk.name,
        silenceTimeoutMs: talk.silenceMinutes * 60000,
        maxDurationMs: talk.maxMinutes * 60000,
      );
    } catch (error) {
      state.value = VoiceViewState(error: error);
      kind.value = failure;
      notifyListeners();
      return;
    }
    // The one before lets its tasks go to this one.
    _end();
    _voice = voice;
    // The streamed way is the provider's own: nothing of it is checked here.
    _speaker = way == voiceWayLive ? null : speaker;
    voice.addListener(_show);
    unawaited(
      voice.start().then(
        (_) {
          // The warning is shown once: accepted, and the conversation began.
          if (warned && autopilot && !_disposed) {
            host.save({'voiceChatAutopilotSeenVersion': autopilotWarningVersion});
          }
        },
        // The state says why (the microphone refused, no connection).
        onError: (Object _) {},
      ),
    );
    _show();
  }

  /// What the screen is drawn from, as the conversation stands.
  void _show() {
    final voice = _voice;
    if (voice == null || _disposed) return;
    final s = voice.value;
    final talk = host.settings();
    tasks.value = s.tasks;
    if (s.session.status == VoiceSessionStatus.listening) _listened = true;
    level.value = s.level;
    var next = voiceViewStateOf(
      s.session,
      elapsedSeconds: s.seconds,
      heard: s.heard,
      said: s.saying,
      level: 0,
      autopilot: s.autopilot && carries(talk.approvalMode),
      assistantName: s.assistantName,
      overheard: s.overheard,
      voiceInterrupts: !(_speaker?.blocked ?? false),
    );
    // The request in hand: said in words on its card, also while it is only announced.
    final request = s.approval;
    final call = request == null
        ? null
        : chat.value.pendingApprovals.where((a) => a.id == request.id).firstOrNull;
    if (request != null && call != null) {
      // All of it, on the card: aloud it is said short.
      final words = voiceWords().describe(call, full: true);
      final detail = words.isEmpty
          ? words
          : String.fromCharCode(words.runes.first).toUpperCase() +
                String.fromCharCodes(words.runes.skip(1));
      final asked = next.approval;
      if (asked != null) {
        next = next.copyWith(approval: asked.withDetail(detail));
      } else if (request.stage != VoiceChatApprovalStage.asking) {
        final stop = stopWord();
        final wait = request.waitMs;
        next = next.copyWith(
          approval: VoiceViewApproval(
            id: request.id,
            question: detail,
            attempt: 0,
            waiting: false,
            title: tr('talk.autoTitle'),
            detail: detail,
            auto: (
              line: wait == null || wait == 0
                  ? tr('talk.autoSoon', {'stop': stop})
                  : tr('talk.autoIn', {'seconds': (wait / 1000).ceil(), 'stop': stop}),
              stop: tr('talk.stop'),
            ),
          ),
        );
      }
    }
    final left =
        call != null && request?.stage == VoiceChatApprovalStage.asking && next.approval == null;
    if (left != _leftToChat) {
      _leftToChat = left;
      // Which draws the state again, with the chat brought forward or not.
      return refresh();
    }
    // Switched off by the button or the phrase: a retry keeps it off.
    if (!s.autopilot && _begun != null) _begun = (way: _begun!.way, autopilot: false);
    if (state.value != next) {
      final was = active;
      state.value = next;
      kind.value = failure;
      if (was != active) notifyListeners();
    }
  }

  /// End the conversation: the person's button, or the chat left, hidden or switched. Its tasks
  /// go on.
  void stop() => _voice?.stop();

  void _dismiss() {
    state.value = _idle;
    kind.value = null;
    problem.value = null;
    notifyListeners();
  }

  void _end() {
    final voice = _voice;
    _voice = null;
    voice?.removeListener(_show);
    voice?.dispose();
  }

  /// The microphone closed, the tasks stopped and the chat no longer listened to, at once and with
  /// nobody told: [dispose] is for after the chat that draws this conversation has let go of it.
  void close() {
    if (_disposed) return;
    _disposed = true;
    chat.removeListener(_chatChanged);
    taskBoard.close();
    _end();
  }

  @override
  void dispose() {
    close();
    screen.removeListener(notifyListeners);
    screen.dispose();
    taskBoard.dispose();
    tasks.dispose();
    state.dispose();
    level.dispose();
    problem.dispose();
    kind.dispose();
    super.dispose();
  }
}
