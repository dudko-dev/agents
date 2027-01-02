// A hands-free conversation that drives a chat: a port of agent-web-ui's `voice/chat.ts`
// (`createVoiceChat`). What the person says goes to the chat's agent, what the agent answers is said
// aloud, and both are the chat's ordinary messages (text only; no sound is kept). It joins a
// [VoiceSession] to an [AgentController].

import 'dart:async';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:dudko_agent/dudko_agent.dart' show AbortController, AbortSignal;
import 'package:flutter/foundation.dart';

import '../../controller/controller.dart';
import '../../controller/local_controller.dart' show LocalAgentController;
import '../../state/json.dart' show Json;
import '../../state/types.dart';
import '../recognizer.dart' show TranscribeAudio;
import '../speak.dart';
import 'addressed.dart';
import 'approvals.dart';
import 'autopilot.dart';
import 'chained_transport.dart';
import 'chat_words.dart';
import 'clock.dart';
import 'cut_note.dart';
import 'endpointer.dart';
import 'gemini_live_audio.dart';
import 'gemini_live_connection.dart' show GeminiLiveConnect, GeminiLiveCredential;
import 'gemini_live_socket.dart' show openGeminiLiveSocket;
import 'gemini_live_transport.dart';
import 'level.dart';
import 'opening.dart';
import 'phrases.dart' show optionsSaid;
import 'session.dart';
import 'speech_queue.dart' show bargeInAfterMs, bargeInAfterVoicedMs;
import 'task_talk.dart';
import 'tasks.dart';
import 'transport.dart';

/// Which of the words heard are for the assistant.
enum VoiceListenFor {
  /// It is one of those talking and acts only when it is spoken to: a live model is told so, and
  /// the chain asks a quick model about every utterance ([AgentController.decide]). Words that are
  /// not for it are no message and are not kept: they show as [VoiceChatSnapshot.overheard].
  addressed,

  /// Whatever is heard.
  everything,
}

/// How the conversation hears and speaks; see `voiceWays` for which a host can offer.
sealed class VoiceChatTransport {
  const VoiceChatTransport();
}

/// Speech-to-text, the chat's agent, text-to-speech: the fields of [ChainedTransport].
class VoiceChatChain extends VoiceChatTransport {
  const VoiceChatChain({
    required this.inputs,
    required this.transcribe,
    this.synthesize,
    this.createPlayer,
    this.speak,
    this.bargeInMs = bargeInAfterMs,
    this.bargeInVoicedMs = bargeInAfterVoicedMs,
    this.fadeOutMs = voiceFadeOutMs,
    this.lang,
    this.langNow,
    this.endpointer = const EndpointerOptions(),
    this.openingGuardMs = voiceOpeningGuardMs,
  });
  final List<VoiceInput> inputs;
  final TranscribeAudio transcribe;
  final SynthesizeSpeech? synthesize;
  final SpeechAudioPlayer Function()? createPlayer;
  final SpeakText? speak;
  final num bargeInMs;
  final num bargeInVoicedMs;
  final num fadeOutMs;
  final String? lang;

  /// The language of now, asked at each use; null from it: [lang]. Default: the chat's own
  /// (`AgentController.setChatLanguage`) where it has one.
  final String? Function()? langNow;
  final EndpointerOptions endpointer;
  final num openingGuardMs;
}

/// Google's realtime model hears and speaks: the fields of [GeminiLiveTransport]. [instructions]
/// are added to the conversation's own.
class VoiceChatGeminiLive extends VoiceChatTransport {
  const VoiceChatGeminiLive({
    required this.credentials,
    required this.lang,
    this.langNow,
    required this.createAudio,
    this.model = geminiLiveModel,
    this.voice,
    this.instructions,
    this.thinkingLevel,
    this.turnDetection = const GeminiLiveTurnDetection(),
    this.source = VoiceSource.owner,
    this.synthesize,
    this.openingGuardMs = voiceOpeningGuardMs,
    this.fadeOutMs = voiceFadeOutMs,
    this.connect = openGeminiLiveSocket,
  });
  final Future<GeminiLiveCredential> Function() credentials;
  final String lang;

  /// As [VoiceChatChain.langNow]: a change is told to a new connection, the talk goes on.
  final String? Function()? langNow;
  final GeminiLiveAudio Function() createAudio;
  final String model;
  final String? voice;
  final String? instructions;
  final GeminiLiveThinking? thinkingLevel;
  final GeminiLiveTurnDetection turnDetection;
  final VoiceSource source;
  final SynthesizeSpeech? synthesize;
  final num openingGuardMs;
  final num fadeOutMs;
  final GeminiLiveConnect connect;
}

enum VoiceChatCloseReason {
  /// [VoiceChat.stop].
  stopped,

  /// Nobody spoke and nothing worked for `silenceTimeoutMs`.
  silence,

  /// `maxDurationMs` is over.
  maxDuration,

  /// It could not go on.
  error,

  /// The chat was left or disposed.
  left,

  /// Another conversation began.
  replaced,
}

enum VoiceChatApprovalStage {
  /// Being said aloud.
  announcing,

  /// Waiting for an objection.
  waiting,

  /// Asked: the card, and a spoken yes.
  asking,
}

/// The request the conversation is handling; the chat's card shows the same one.
@immutable
class VoiceChatApproval {
  const VoiceChatApproval({
    required this.id,
    required this.name,
    required this.input,
    required this.stage,
    this.waitMs,
    this.taskId,
  });
  final String id;
  final String name;
  final Object? input;
  final VoiceChatApprovalStage stage;

  /// With [VoiceChatApprovalStage.waiting]: how long the wait is.
  final num? waitMs;

  /// The background task that asks; null: the chat's own run.
  final String? taskId;
}

@immutable
class VoiceChatSnapshot {
  const VoiceChatSnapshot({
    this.session = const VoiceSessionSnapshot(),
    this.seconds = 0,
    this.heard = '',
    this.saying = '',
    this.level = 0,
    this.autopilot = true,
    this.approval,
    this.tasks = const [],
    this.overheard,
    this.assistantName,
    this.closed,
  });
  final VoiceSessionSnapshot session;

  /// Seconds since it began to listen.
  final int seconds;

  /// The person's latest words, as far as they are known.
  final String heard;

  /// What is being said.
  final String saying;

  /// How loud the microphone is, 0 to 1, a few times a second.
  final double level;
  final bool autopilot;
  final VoiceChatApproval? approval;

  /// The background tasks, as they were started: those going and the last finished ones. The same
  /// list until one changes. They outlive the conversation: show them while there are any.
  final List<VoiceChatTask> tasks;

  /// The last words taken as not said to the assistant; gone at the next words and at the end.
  final ({String id, String text})? overheard;

  /// The assistant's name as it is used.
  final String? assistantName;

  /// Why the last conversation ended; null while one goes.
  final ({VoiceChatCloseReason reason, Object? error})? closed;

  bool _same(VoiceChatSnapshot o) =>
      identical(session, o.session) &&
      seconds == o.seconds &&
      heard == o.heard &&
      saying == o.saying &&
      level == o.level &&
      autopilot == o.autopilot &&
      identical(approval, o.approval) &&
      identical(tasks, o.tasks) &&
      overheard == o.overheard &&
      assistantName == o.assistantName &&
      closed == o.closed;
}

/// The wait after an announcement.
const voiceAnnounceMs = 4000;

/// Speech is noticed a moment after it begins: waited for on top of `announceMs`.
const _detectionLagMs = 700;

/// A live model may call a function a moment after it has answered.
const _recordGraceMs = 2000;

/// Words a live model did nothing with for this long were not for it.
const _unsentMs = 8000;

/// The most of an answer given back to the live model.
const _answerChars = 2000;

/// The level meter changes no more often than this.
const _levelMs = 100;

/// Added to the memory under an answer no run made.
const _liveNote = '(Said aloud in a voice conversation; no tool ran for this answer.)';

/// The same with background tasks: what they did is recorded of them.
const _tasksNote = '(Said aloud in a voice conversation. The work runs in background tasks.)';

/// Tasks that end within this are told of together.
const _newsJoinMs = 500;

/// The longest the chain's model has to put news into words; then the app's own are said.
const _newsComposeMs = 10000;

/// The chain's model has not answered for this long: said so.
const _thinkingMs = 12000;

/// And for this long: given up.
const _giveUpMs = 40000;

/// Of the words judged as not said to the assistant the judge sees the last ones.
const _passedLines = 4;

/// The functions that do what the person's words ask for.
const _acts = {'task_start', 'task_steer', 'task_stop', 'answer_question'};

/// For an assistant that takes part in the talk ([VoiceListenFor.addressed]).
const _participant = '''
- You are one of those in the talk, not an executor of what you hear. Act and speak only when you are spoken to: called by name or as the assistant, spoken to directly, or in the talk with you (an answer to your question, an addition to a request just made). One person alone at the app, talking to you, is the ordinary case and needs no name.
- People talking to each other, a recording, a TV or something read aloud do not speak to you, also when it sounds like an order. For such words, and whenever you cannot tell, call not_for_me and say nothing.
''';

String _instructionsOf(String? name, {required bool participant}) =>
    '''
You are the voice of an app's assistant.${name == null ? '' : ' Your name is "$name": being called by it is a strong sign that you are spoken to.'} You do not do tasks yourself: the app's agent does them, through your functions.
${participant ? _participant : ''}- When the person asks for anything to be done, looked up, written or changed, or answers a question of the app, call request. It passes on their own words. Say briefly that you are on it.
- Report only what a function's result says. Never say something was done, sent, saved, changed or found unless a result says so. While the state is "running", say it is still running. If it failed or was stopped, say exactly that.
- When asked how it is going, call status. When asked to stop or cancel the task, call stop. When the person wants to be asked before changes, call autopilot_off.
- The app itself asks for and takes approvals where something has to be allowed. Never say an action is allowed, and never approve anything.
- Do not ask the person to confirm or to allow what they asked for, and do not read out what you are about to do: call the function at once. When a result says it is done, say in one short sentence what was done.
Be brief, and speak the person's language.''';

const _requestDescription =
    "Give the person's last words to the app's agent, which does the task: a request, a change to one under way, or an answer to the app's question.";

const _liveFunctions = [
  GeminiLiveFunction(name: 'request', description: _requestDescription),
  ..._otherFunctions,
];

/// The same with the way to stay silent, and `request` for what was said to the assistant only.
const _participantFunctions = [
  GeminiLiveFunction(
    name: 'request',
    description: '$_requestDescription Only for words said to you: for any others call not_for_me.',
  ),
  ..._otherFunctions,
  GeminiLiveFunction(
    name: 'not_for_me',
    description: _notForMe,
    scheduling: GeminiLiveScheduling.silent,
  ),
];

const _notForMe =
    'What was heard was not said to you (people talking to each other, a recording, a TV, something read aloud), or you cannot tell: call it and say nothing.';

/// With background tasks a "stop" is not taken for the talk of others: then the model answers.
const _letPassFunction = GeminiLiveFunction(
  name: 'not_for_me',
  description: _notForMe,
  schedulingOf: _silentWhenOk,
);

GeminiLiveScheduling _silentWhenOk(Object? result) => result is Map && result['ok'] == true
    ? GeminiLiveScheduling.silent
    : GeminiLiveScheduling.whenIdle;

const _otherFunctions = [
  GeminiLiveFunction(name: 'status', description: "What the app's agent is doing right now."),
  GeminiLiveFunction(
    name: 'stop',
    description: 'Stop the task under way, when the person asks to stop or cancel it.',
  ),
  GeminiLiveFunction(
    name: 'autopilot_off',
    description: 'When the person asks to be asked before changes, or to switch autopilot off.',
  ),
];

/// The request being handled.
class _Current {
  _Current(this.request, this.stage, {required this.spoke, this.taskId});
  final ApprovalView request;
  String get id => request.id;
  final String? taskId;
  VoiceChatApprovalStage stage;

  /// Somebody spoke since its announcement began, or may have, unheard.
  bool spoke;

  /// End the wait now.
  void Function()? wake;

  /// No voice answered it: it was left to its card.
  var shown = false;
}

/// A part of a chained answer that came from a message of the chat.
class _Segment {
  const _Segment({
    required this.messageId,
    required this.at,
    required this.turnAt,
    required this.length,
  });
  final String messageId;

  /// Where it begins in the message, and in the turn's text.
  final int at;
  final int turnAt;
  final int length;
}

/// Words of the person; [recorded]: they are in the chat already.
typedef _Carried = ({String text, bool recorded});

String _unrecorded(List<_Carried> words) => [
  for (final c in words)
    if (!c.recorded) c.text,
].join(' ');

/// What one conversation holds.
class _Talk {
  _Talk({
    required this.sessionId,
    required this.messages,
    required this.startedAt,
    required this.release,
    required this.decides,
    required this.earlier,
    required this.language,
    this.tasks,
  });
  final String sessionId;

  /// The chat's language (`AgentSnapshot.chatLanguage`) when last looked at.
  String language;

  /// The chat's transcript (its very list) when last looked at.
  Object? messages;
  num startedAt;
  VoiceChatCloseReason? why;
  late final void Function() replace;
  final void Function() release;

  /// Requests are this conversation's to decide: not those a server's policy raised.
  final bool decides;
  late final void Function() onChat;
  final timers = <void Function()>{};

  /// Who waits for the chat to change.
  final waiting = <void Function()>{};

  /// Requests and questions seen.
  final handled = <String>{};
  final asked = <String>{};

  /// Requests asked once more for a yes that was no answer.
  final askedAgain = <String>{};

  /// The chain's words that are such a yes: not for the run.
  String? yes;

  /// Asked before the conversation began.
  final Set<String> earlier;
  _Current? current;

  // ── the chain ──
  /// The message being read aloud, and what of it was given to the voice.
  var cursorId = '';
  var given = '';
  var segments = <_Segment>[];
  var turnLength = 0;

  /// Answers the voice was cut on: how much of each was heard.
  final cuts = <String, int>{};

  /// With tasks: what the person did not hear, told to the model that talks with their next words.
  String? unsaid;

  // ── the live model ──
  /// The person's words no run got and no answer was recorded for.
  final unsent = <String>[];

  /// Words the model answered by itself, a moment before they are recorded.
  ({String user, String assistant, String? unsaid})? answered;
  void Function()? stopRecord;

  /// The person has spoken since the model last had words for the agent or asked its status.
  var spoke = false;

  /// When the last of [unsent] was heard.
  late num unsentAt = startedAt;

  /// The messages as the last run left them: an exchange recorded after it is not of it.
  List<ChatMessageView>? left;

  /// The model's answer that is not over yet.
  String? answering;

  /// How many of [unsent] it answers: the rest was said over it.
  var answers = 0;

  /// Something was said over it, if only "mm-hm".
  var saidOver = false;

  /// A bare "stop" was taken at once: what came of the run is in the messages from here on.
  int? halted;

  /// The turn under way answers words the model says were not for it: nothing of it is kept.
  var quiet = false;

  /// The function calls under way, and the chain's questions whether words were for it.
  final calls = <String, AbortController>{};

  /// The turn in which a live model tells the news it was given.
  ({String id, VoiceTasksNews news})? announcing;

  /// The news that is being told: not heard yet.
  VoiceTasksNews? telling;

  /// The turn in which it asked for a result: what that one says is not the result yet.
  String? askedIn;

  // ── background tasks ──
  /// Null: one run of the chat at a time.
  final VoiceTasks? tasks;

  /// The chain's answer to these words is being written or said; '' once they are recorded.
  String? asking;

  /// All that this answer is for, with what was carried into it.
  var taken = <_Carried>[];

  /// What was heard last was not said to the agent: it says nothing until somebody speaks again.
  var silent = false;

  /// The chain's words for the agent that no turn has answered, or not all of them.
  var carried = <_Carried>[];

  /// Those in [carried] were given up at that moment: tried again when the person speaks to it.
  num? keptAt;

  /// How often the person pressed the button that stops the voice: it takes the request back.
  var hushed = 0;

  /// The same when the turn under way began.
  var hushedBefore = 0;

  /// What the app said while the model was still at its answer.
  var aside = '';

  /// The model took too long.
  var gaveUp = false;

  /// A chained answer is under way, from its first moment.
  var turning = false;

  /// The chain's model called a function in this turn.
  var called = false;

  /// Its answer is known: what is left is to say it.
  var replied = false;

  /// A call since the last words did something: with a live model, how many of [unsent] it had.
  var acted = 0;

  /// What was asked of the tasks started since, in the person's words.
  var started = <String>[];

  /// The tasks of the last turn, if its answer was cut or they spoke during it.
  var begun = <String>[];

  /// Somebody spoke while the turn was under way.
  var over = false;

  /// The chain's model did something else too.
  var besides = false;

  /// The last start it asked for was refused: that is for it to tell.
  var refused = false;

  /// When something was last said between the person and the assistant.
  num talkedAt = double.negativeInfinity;
  var newsDue = false;

  // ── for the assistant or not ──
  /// The last words judged as not said to the assistant.
  final passed = <({String text, num at})>[];

  /// How many times words were heard: what is older than the last is not shown as overheard.
  var hearings = 0;

  /// Bumped by a bare "stop": what was being judged then is dropped.
  var stops = 0;

  /// Completes when everything judged before has been acted on: words act in the order said.
  Future<void> judged = Future.value();

  /// Words being judged.
  final unjudged = <String>[];

  /// Words the person sent by hand: not judged.
  String? pressed;

  /// Without tasks: the question that was read out last, and when that was over.
  ({String id, num at})? read;

  /// When the person began to say their last words.
  num began = 0;

  /// The words nobody has taken yet, once; the first [count] of them, or those after [from].
  String takeUnsent([int? count, int from = 0]) {
    final to = math.min(count ?? unsent.length, unsent.length);
    final start = math.min(from, to);
    final said = unsent.sublist(start, to).join(' ');
    unsent.removeRange(start, to);
    return said;
  }
}

/// What became of words asked about: acted on; not for the assistant, they show as overheard; a
/// "stop" or the end came meanwhile.
enum _Judged { acted, kept, dropped }

/// Words for the assistant: said to it, or the answer to the question it waits with.
enum _For { addressed, answer }

/// The live transport is told its functions when it is made: made anew when these change.
class _RenewedTransport extends VoiceTransport implements VoiceAnnouncer, VoiceLanguageAware {
  _RenewedTransport(this.make, this.tasksOf);
  final VoiceTransport Function(VoiceTasks? of) make;
  final VoiceTasks? Function() tasksOf;
  late VoiceTransport _made = make(null);
  VoiceTasks? _of;

  @override
  Future<void> open(VoiceTransportHandlers handlers, {required num echoGuardMs}) {
    final of = tasksOf();
    if (of != _of) _made = make(_of = of);
    return _made.open(handlers, echoGuardMs: echoGuardMs);
  }

  @override
  void close() => _made.close();
  @override
  void respond({String? id, required String text, required VoiceSource source}) =>
      _made.respond(id: id, text: text, source: source);
  @override
  Future<SpokenText> say(String text) => _made.say(text);
  // Made for a live model only, which all announce.
  @override
  void languageChanged() {
    if (_made case final VoiceLanguageAware of) of.languageChanged();
  }

  @override
  String? announce(String note) => (_made as VoiceAnnouncer).announce(note);
  @override
  void note(String text) => (_made as VoiceAnnouncer).note(text);
  @override
  Future<SpokenText> ask(
    String text, {
    required AbortSignal signal,
    required void Function() onStart,
  }) => _made.ask(text, signal: signal, onStart: onStart);
  @override
  void hold(bool on) => _made.hold(on);
  @override
  void interrupt() => _made.interrupt();
  @override
  void sendFunctionResult(String id, Object? output) => _made.sendFunctionResult(id, output);
}

/// Reads its instructions at every connection: the name of the moment.
class _LiveTransport extends GeminiLiveTransport {
  _LiveTransport({
    required super.credentials,
    required super.lang,
    required super.langNow,
    required super.createAudio,
    required super.model,
    required super.voice,
    required super.functions,
    required super.thinkingLevel,
    required super.turnDetection,
    required super.source,
    required super.synthesize,
    required super.openingGuardMs,
    required super.fadeOutMs,
    required super.connect,
    required super.now,
    required super.setTimer,
    required this.read,
  });
  final String Function() read;
  @override
  String get instructions => read();
}

/// The conversation that goes on in this app: one microphone, one at a time.
void Function()? _active;

final _blank = RegExp(r'\s');
final _question = RegExp(r'[^.!?。！？؟\n]+[?？؟]+');

/// The questions in what a model said.
String _questionsIn(String text) => _question.allMatches(text).map((m) => m[0]).join(' ').trim();
final _between = RegExp(r'\s*(?:,|;|\band\b)\s*', caseSensitive: false);

/// How far into [text] what was [spoken] reaches; spaces between sentences do not count.
int _reachOf(String text, String spoken) {
  var left = spoken.replaceAll(_blank, '').length;
  var at = 0;
  for (; at < text.length && left > 0; at++) {
    if (!_blank.hasMatch(text[at])) left--;
  }
  return at;
}

String _capital(String text) {
  final first = String.fromCharCodes(text.runes.take(1));
  return first.toUpperCase() + text.substring(first.length);
}

String _upTo(String text, int length) => text.substring(0, math.min(text.length, length));

ChatMessageView? _lastAnswer(List<ChatMessageView> messages) =>
    messages.lastWhereOrNull((m) => m.role == 'assistant');

extension on List<ChatMessageView> {
  ChatMessageView? lastWhereOrNull(bool Function(ChatMessageView m) test) {
    final at = lastIndexWhere(test);
    return at < 0 ? null : this[at];
  }

  ChatMessageView? byId(String id) => lastWhereOrNull((m) => m.id == id);
}

/// The answer to the model's question in the person's words, or nothing: ask again.
QuestionAnswer? _answerTo(PendingQuestion question, String words, List<String> commands) {
  final labels = [for (final o in question.options) o.label];
  final said = optionsSaid(words, labels, commands);
  if (said.length == 1) return QuestionChoice(said);
  if (question.multiple) {
    final picked = [
      for (final part in words.split(_between))
        if (part.isNotEmpty) optionsSaid(part, labels, commands),
    ];
    if (picked.length > 1 && picked.every((some) => some.length == 1)) {
      return QuestionChoice({for (final some in picked) some.single}.toList());
    }
  }
  return question.allowOther ? QuestionOther(words) : null;
}

/// Hands a microphone's level on beside its frames.
class _MeteredDetector extends VoiceActivityDetector {
  _MeteredDetector(this.inner, this.onLevel);
  final VoiceActivityDetector inner;
  final void Function(num level) onLevel;

  @override
  FutureOr<void> start(
    void Function(VoiceFrame frame) onFrame,
    void Function(Object error) onError,
  ) => inner.start((frame) {
    onLevel(frame.level ?? (frame.speech ? 1 : 0));
    onFrame(frame);
  }, onError);

  @override
  void stop() => inner.stop();
}

class _MeteredAudio extends GeminiLiveAudio {
  _MeteredAudio(this.inner, this.onLevel);

  /// One that dies away where [inner] does.
  factory _MeteredAudio.of(GeminiLiveAudio inner, void Function(num level) onLevel) =>
      inner is FadingSound ? _FadingMeteredAudio(inner, onLevel) : _MeteredAudio(inner, onLevel);
  final GeminiLiveAudio inner;
  final void Function(num level) onLevel;

  @override
  Future<void> open({
    required void Function(Int16List pcm) onAudio,
    required void Function(Object error) onLost,
  }) => inner.open(
    onAudio: (pcm) {
      var sum = 0.0;
      for (final v in pcm) {
        sum += v * v;
      }
      onLevel(levelOfRms(math.sqrt(sum / math.max(1, pcm.length)) / 0x8000));
      onAudio(pcm);
    },
    onLost: onLost,
  );
  @override
  void play(Int16List pcm) => inner.play(pcm);
  @override
  num playedMs() => inner.playedMs();
  @override
  void silence() => inner.silence();
  @override
  Future<Int16List> decode(SpeechAudio audio) => inner.decode(audio);
  @override
  void close() => inner.close();
}

class _FadingMeteredAudio extends _MeteredAudio implements FadingSound {
  _FadingMeteredAudio(super.inner, super.onLevel);
  @override
  Future<void>? fadeOut(num ms) => (inner as FadingSound).fadeOut(ms);
}

/// A hands-free conversation over a chat (`createVoiceChat`).
class VoiceChat implements ValueListenable<VoiceChatSnapshot> {
  /// [autopilot]: the calls the agent asks about run without a question, also ones that cannot be
  /// undone. What a person has to decide is still asked ([voiceAutopilotStep]). Off: every request
  /// is asked. The chat's own `approvalMode` is not changed, and a stricter one is kept.
  ///
  /// [announce]: on autopilot, say what cannot be undone before it runs and wait [announceMs] for
  /// the owner to object (off by default).
  ///
  /// [undoable]: whether a call can be undone (default: the workspace's [voiceUndoableTools] of an
  /// agent on the device). It matters with [announce], and for what a background task wants to send
  /// to an address the person did not give: that is asked unless the call can be undone. False for
  /// anything you do not know.
  ///
  /// [toolTitle]: the title of a tool, where it has one (an MCP tool's): a call is named by it aloud,
  /// not by the tool's name. The card shows the name and every argument.
  ///
  /// [listenFor]: see [VoiceListenFor]; an agent that cannot be asked ([AgentController.decide]
  /// answers null) starts nothing by the chain unless it is [VoiceListenFor.everything].
  /// [assistantName]: as the person set it; being called by it is a strong sign that the words are
  /// for the assistant. Cleaned by [cleanAssistantName]; see [setAssistantName].
  ///
  /// [tasks]: background tasks, ON by default with an agent on the device: several requests go on at
  /// once, each asked after, corrected and stopped by voice. Null: one run of the chat at a time - as
  /// it is with an agent on a server.
  ///
  /// [approvals]: approvals by voice; without `read` only the card allows. [silenceTimeoutMs],
  /// [maxDurationMs], [goodbyeMs]: see [VoiceSession]. [liveInstructions]: instead of the default
  /// system instruction of the live model, the name and the rule included. [now] and [setTimer]: a monotonic clock in ms and its
  /// timers (tests).
  VoiceChat({
    required this.chat,
    required VoiceChatTransport transport,
    bool autopilot = true,
    this.announce = false,
    this.announceMs = voiceAnnounceMs,
    this.undoable,
    this.toolTitle,
    this.approvals = const VoiceApprovalOptions(),
    num silenceTimeoutMs = voiceSilenceTimeoutMs,
    num maxDurationMs = voiceMaxDurationMs,
    num goodbyeMs = 10000,
    this.words = const VoiceChatWords(),
    this.listenFor = VoiceListenFor.addressed,
    String? assistantName,
    this.liveInstructions,
    this.tasks = const VoiceTasksOptions(),
    this.onEvent,
    this.now = voiceNow,
    this.setTimer = voiceTimer,
  }) : _autopilot = autopilot,
       _chained = transport is VoiceChatChain,
       _silentAnswers = switch (transport) {
         VoiceChatGeminiLive(:final thinkingLevel?) => thinkingLevel == GeminiLiveThinking.minimal,
         _ => true,
       },
       _assistantName = cleanAssistantName(assistantName) {
    _transport = _chained
        ? _transportOf(transport)
        : _RenewedTransport((of) => _transportOf(transport, of), () => _talk?.tasks);
    _session = VoiceSession(
      transport: _transport,
      approvals: approvals,
      silenceTimeoutMs: silenceTimeoutMs,
      maxDurationMs: maxDurationMs,
      goodbyeMs: goodbyeMs,
      now: now,
      setTimer: setTimer,
      onEvent: _onEvent,
      onPartial: _onPartial,
    )..addListener(_onSession);
    _snapshot = VoiceChatSnapshot(
      session: _session.value,
      autopilot: autopilot,
      assistantName: _assistantName,
    );
  }

  final AgentController chat;
  final bool announce;
  final num announceMs;
  final bool Function(ApprovalView call)? undoable;
  final String? Function(String name)? toolTitle;
  final VoiceApprovalOptions approvals;

  /// What is said and listened for, in the person's language.
  final VoiceChatWords words;
  final VoiceListenFor listenFor;
  final String? liveInstructions;
  final VoiceTasksOptions? tasks;
  final void Function(VoiceSessionEvent event)? onEvent;
  final num Function() now;
  final VoiceSetTimer setTimer;

  final bool _chained;

  /// Above `minimal` thinking Google takes no scheduling: a result would be spoken to.
  final bool _silentAnswers;
  bool get _takesPart => listenFor == VoiceListenFor.addressed;
  late final VoiceTransport _transport;
  late final VoiceSession _session;
  final _listeners = <VoidCallback>[];
  _Talk? _talk;
  var _disposed = false;
  var _disposing = false;

  /// Made by the first conversation that can have them; it outlives each.
  VoiceTasks? _tasks;
  TaskTalk? _taskTalk;
  bool _autopilot;
  var _seconds = 0;
  var _heard = '';
  var _saying = '';
  var _sayingId = '';
  double _level = 0;
  num _levelAt = double.negativeInfinity;
  VoiceChatApproval? _approval;
  String? _assistantName;
  ({String id, String text})? _overheard;

  /// Numbers what is overheard and what is asked.
  var _ids = 0;
  ({VoiceChatCloseReason reason, Object? error})? _closed;
  var _wasHearing = false;

  /// The person's last words were a stop phrase, and something goes on: an option, or one of
  /// several.
  var _goesOn = false;

  /// Their words now are a stop phrase right after such a one: it stops everything, and is no
  /// option.
  var _insists = false;
  late VoiceChatSnapshot _snapshot;

  /// The state now; the same object until something changes.
  @override
  VoiceChatSnapshot get value => _snapshot;

  /// Call [listener] after every change, never at once.
  @override
  void addListener(VoidCallback listener) {
    if (!_disposed) _listeners.add(listener);
  }

  @override
  void removeListener(VoidCallback listener) => _listeners.remove(listener);

  /// Begin to listen. Call it from the person's tap. Ends another conversation of the app first.
  Future<void> start() async {
    if (_disposed) throw StateError('The voice chat is disposed');
    if (_talk != null) throw StateError('The voice conversation is already running');
    if (chat.disposed) throw StateError('The chat is disposed');
    // Another conversation lets the microphone go first.
    _active?.call();
    final s = chat.value;
    final several = _tasksNow();
    final release = chat.askAboutWrites();
    final t = _Talk(
      sessionId: s.sessionId,
      messages: s.json['messages'],
      startedAt: now(),
      release: release ?? () {},
      decides: release != null,
      earlier: {for (final a in s.pendingApprovals) a.id},
      language: s.chatLanguage,
      tasks: several,
    );
    t.replace = () => _end(t, VoiceChatCloseReason.replaced);
    t.onChat = () => _onChat(t);
    _talk = t;
    several?.begin(s.messages);
    _active = t.replace;
    _closed = null;
    chat.addListener(t.onChat);
    // In this very task: a browser counts the tap only so long.
    final opening = _session.start();
    _publish();
    try {
      await opening;
    } catch (error) {
      _finish(t, VoiceChatCloseReason.error, error);
      rethrow;
    }
  }

  /// End the conversation; a run under way goes on in the chat, and so do background tasks.
  void stop() {
    if (_talk case final t?) _end(t, VoiceChatCloseReason.stopped);
  }

  /// Stop a background task (the person's button), also when no conversation goes.
  bool stopTask(String id) => !_disposed && (_tasks?.stop(id, tapped: true) ?? false);

  /// Stop what is being said.
  void interrupt() {
    if (_talk case final t?) {
      t.hushed++;
      if (t.carried.isNotEmpty) _takeBack(t);
    }
    _session.interrupt();
  }

  /// The person's button, the only way to switch it on.
  void setAutopilot(bool on) {
    if (_disposed || _autopilot == on) return;
    _autopilot = on;
    if (_talk case final t?) {
      if (on) {
        _approvalsStep(t);
      } else {
        t.current?.wake?.call();
      }
    }
    _publish();
  }

  /// The person's button under [VoiceChatSnapshot.overheard]: send those words to the assistant
  /// after all. False: they are gone. Never a function of a model.
  bool sendOverheard(String id) {
    final t = _talk;
    final kept = _overheard;
    if (t == null || kept == null || kept.id != id || _session.value.closing != null) return false;
    _overheard = null;
    _publish();
    if (_chained) {
      t.pressed = kept.text;
      _transport.respond(text: kept.text, source: VoiceSource.owner);
    } else {
      unawaited(_deliver(t, kept.text));
    }
    return true;
  }

  /// Another name, or none. The chain asks with it at once; a live model at its next connection.
  void setAssistantName(String? name) {
    if (_disposed) return;
    _assistantName = cleanAssistantName(name);
    _publish();
  }

  void dispose() {
    if (_disposed) return;
    _disposing = true;
    stop();
    _disposed = true;
    _session.dispose();
    _tasks?.dispose();
    _listeners.clear();
  }

  // ── the snapshot ──

  void _publish() {
    final current = _talk?.current;
    if (current?.id != _approval?.id || current?.stage != _approval?.stage) {
      _approval = current == null
          ? null
          : VoiceChatApproval(
              id: current.id,
              name: current.request.name,
              input: current.request.input,
              stage: current.stage,
              waitMs: current.stage == VoiceChatApprovalStage.waiting ? announceMs : null,
              taskId: current.taskId,
            );
    }
    final next = VoiceChatSnapshot(
      session: _session.value,
      seconds: _seconds,
      heard: _heard,
      saying: _saying,
      level: _level,
      autopilot: _autopilot && (_talk?.decides ?? true),
      approval: _approval,
      tasks: _tasks?.list ?? const [],
      overheard: _overheard,
      assistantName: _assistantName,
      closed: _closed,
    );
    if (_snapshot._same(next)) return;
    _snapshot = next;
    for (final listener in [..._listeners]) {
      if (_listeners.contains(listener)) _safely(listener);
    }
  }

  void _safely(void Function() call) {
    try {
      call();
    } catch (error, stack) {
      FlutterError.reportError(
        FlutterErrorDetails(exception: error, stack: stack, library: 'dudko_agent_flutter'),
      );
    }
  }

  void _hearLevel(num value) {
    // A host's detector may give no number.
    final next = value.isFinite ? (value * 20).round() / 20 : 0.0;
    if (_talk == null || next == _level || now() - _levelAt < _levelMs) return;
    _level = next;
    _levelAt = now();
    _publish();
  }

  /// A timer the conversation's end takes with it.
  void Function() _later(_Talk t, void Function() run, num ms) {
    late final void Function() stop;
    late final void Function() cancel;
    cancel = () {
      t.timers.remove(cancel);
      stop();
    };
    stop = setTimer(() {
      t.timers.remove(cancel);
      if (_talk == t) run();
    }, ms);
    t.timers.add(cancel);
    return cancel;
  }

  /// Until the chat changes (or the signal, or the conversation's end).
  Future<void> _changed(_Talk t, AbortSignal signal) {
    final changed = Completer<void>();
    void done() {
      if (!changed.isCompleted) changed.complete();
    }

    t.waiting.add(done);
    final off = signal.addListener(done);
    return changed.future.whenComplete(() {
      t.waiting.remove(done);
      off();
    });
  }

  Future<SpokenText> _say(String text) async {
    if (text.isEmpty) return const SpokenText(completed: true, spoken: '');
    _saying = text;
    _sayingId = '';
    _publish();
    final said = await _session.say(text);
    if (_saying == text) _saying = '';
    // (What the app says by itself is no talk of the person with it: `talkedAt` stays.)
    _publish();
    return said;
  }

  // ── consent ──

  /// The session hears, and is not about to close.
  bool get _listening {
    final s = _session.value;
    return s.microphone == VoiceMicrophone.on && s.closing == null;
  }

  /// Somebody speaks, or could not be heard now: what is said while a connection is made again
  /// comes late.
  bool get _unheard => _session.value.hearing || _session.value.reconnecting;

  bool _canUndo(ApprovalView call) {
    if (undoable case final judge?) return judge(call);
    return chat is LocalAgentController && voiceUndoableTools.contains(call.name);
  }

  VoiceAutopilotStep _stepOf(_Talk t, ApprovalView request) => voiceAutopilotStep(
    request,
    autopilot: _autopilot && t.decides,
    mode: chat.value.approvalMode,
    undoable: _canUndo(request),
    // (That is: ask.) A task of another chat is not this conversation's to run by itself.
    earlier:
        t.earlier.contains(request.id) ||
        (_tasks?.ofAnotherChat(request.id, t.sessionId) ?? false) ||
        (!_canUndo(request) && (_tasks?.fromOthers(request) ?? false)),
    announce: announce,
  );

  /// What a request is said to do, and for which task.
  String _actionOf(ApprovalView request) {
    final action = words.describe(request, title: toolTitle?.call(request.name));
    final title = _tasks?.taskOf(request.id)?.title;
    return title == null ? action : words.actionOfTask(action, title);
  }

  /// The card answered it, or its run ended: nothing more is said or asked about it.
  void _dropCurrent(_Talk t, _Current current) {
    t.current = null;
    current.wake?.call();
    if (current.stage == VoiceChatApprovalStage.asking) _session.cancelApproval(current.id);
    _publish();
  }

  void _approvalsStep(_Talk t) {
    if (_talk != t || !_listening) return;
    final pending = {for (final a in chat.value.pendingApprovals) a.id: a};
    t.handled.removeWhere((id) => !pending.containsKey(id));
    if (t.current case final current? when !pending.containsKey(current.id)) {
      _dropCurrent(t, current);
    }
    for (final request in pending.values) {
      if (t.handled.contains(request.id) || _stepOf(t, request) != VoiceAutopilotStep.run) {
        continue;
      }
      t.handled.add(request.id);
      // Not from inside the chat's own notification: the request is queued after it.
      _later(t, () {
        if (!chat.value.pendingApprovals.any((a) => a.id == request.id)) return;
        // Autopilot may have been switched off meanwhile.
        if (_listening && _stepOf(t, request) == VoiceAutopilotStep.run) {
          return chat.approve(request.id);
        }
        t.handled.remove(request.id);
        _approvalsStep(t);
      }, 0);
    }
    if (t.current != null) return;
    final next = pending.values.where((a) => !t.handled.contains(a.id)).firstOrNull;
    if (next == null) return;
    t.handled.add(next.id);
    final announced = _stepOf(t, next) == VoiceAutopilotStep.announce;
    final current = t.current = _Current(
      next,
      announced ? VoiceChatApprovalStage.announcing : VoiceChatApprovalStage.asking,
      // What they are saying now, or have just said, may be about this very change.
      spoke: _unheard || _handling(t),
      taskId: _tasks?.taskOf(next.id)?.id,
    );
    _publish();
    _later(t, () => unawaited(announced ? _announce(t, current) : _ask(t, current)), 0);
  }

  /// The person's words are with a model that has neither done nor answered anything yet.
  bool _handling(_Talk t) {
    if (t.tasks == null) return false;
    if (!_chained) return t.unsent.length > t.acted && now() - t.unsentAt <= _unsentMs;
    if (t.unjudged.isNotEmpty || t.carried.isNotEmpty) return true;
    return t.asking != null && t.acted == 0 && !t.replied;
  }

  /// Say what is about to happen, wait, and allow it only if nobody spoke.
  Future<void> _announce(_Talk t, _Current current) async {
    bool still() => _talk == t && t.current == current;
    if (!still()) return;
    if (!current.spoke && _autopilot) {
      final said = await _say(words.announce(_actionOf(current.request)));
      if (!still()) return;
      // Not heard to its end: nobody was told.
      if (!said.completed) current.spoke = true;
    }
    if (!current.spoke && _autopilot && _listening) {
      current.stage = VoiceChatApprovalStage.waiting;
      _publish();
      final over = Completer<void>();
      final stop = _later(t, over.complete, announceMs + _detectionLagMs);
      current.wake = () {
        stop();
        if (!over.isCompleted) over.complete();
      };
      await over.future;
      current.wake = null;
      if (!still()) return;
    }
    if (!_listening) return;
    // Something was said that is still being made out: it may be about this.
    if (_chained && !t.turning && _session.value.status == VoiceSessionStatus.thinking) {
      current.spoke = true;
    }
    if (current.spoke || !_autopilot) {
      // "Wait!" is about all that is to come, not only about the task named first: what other
      // tasks already want to do is asked too.
      if (t.tasks != null && current.spoke) {
        t.earlier.addAll([for (final a in chat.value.pendingApprovals) a.id]);
      }
      return _ask(t, current);
    }
    t.current = null;
    _publish();
    chat.approve(current.id);
    _approvalsStep(t);
  }

  /// Words that say only yes while a request waits for a person.
  bool _yesToRequest(_Talk t, String text) {
    final s = chat.value;
    // A question of the model's own may have "yes" for an option.
    if (s.pendingApprovals.isEmpty || s.pendingQuestions.isNotEmpty || t.tasks?.asked != null) {
      return false;
    }
    return isMadeOfVoicePhrases(text, words.allowPhrases) &&
        s.pendingApprovals.any(
          (a) => a.id == t.current?.id || _stepOf(t, a) != VoiceAutopilotStep.run,
        );
  }

  /// Such a yes came too early or too late to be the answer: the request that was left to its card
  /// is asked once more. The yes itself allows nothing.
  void _askAgain(_Talk t) {
    if (_talk != t || !_listening) return;
    final current = t.current;
    // Announced, or being asked: what comes of that answers.
    if (current != null && !current.shown) return;
    final request = chat.value.pendingApprovals
        .where(
          (a) => current != null
              ? a.id == current.id
              : t.handled.contains(a.id) && _stepOf(t, a) != VoiceAutopilotStep.run,
        )
        .firstOrNull;
    if (request == null) return;
    if (!t.askedAgain.add(request.id)) {
      unawaited(_say(words.onScreen));
      return;
    }
    // Asked, never announced: an announcement nobody answers would run it.
    t.earlier.add(request.id);
    if (current != null) {
      current.shown = false;
      unawaited(_ask(t, current));
    } else {
      t.handled.remove(request.id);
      _approvalsStep(t);
    }
  }

  /// No voice can answer it: its card waits, and what other tasks ask has its turn.
  Future<void> _onScreen(_Talk t, _Current current) async {
    current.shown = true;
    await _say(words.onScreen);
    if (t.tasks == null || _talk != t || t.current != current) return;
    t.current = null;
    _onChat(t);
  }

  /// The card and a spoken yes, whichever answers first.
  Future<void> _ask(_Talk t, _Current current) async {
    bool still() => _talk == t && t.current == current;
    if (!still() || !_listening) return;
    current.stage = VoiceChatApprovalStage.asking;
    _publish();
    // A server's skill is read before it is allowed: the card shows it, a voice cannot.
    if (approvals.read == null || current.request.skill != null) return _onScreen(t, current);
    final action = _actionOf(current.request);
    final result = await _session.requestApproval(
      VoiceApprovalRequest.asking(
        id: current.id,
        question: ({required attempt, code}) => words.mayI(action, code),
        detail: _capital(words.describe(current.request, full: true)),
      ),
    );
    if (!still()) return;
    switch (result.reason) {
      case VoiceApprovalReason.spoken || VoiceApprovalReason.button:
        t.current = null;
        _publish();
        if (result.decision == VoiceApprovalDecision.allow) {
          chat.approve(current.id);
        } else {
          chat.deny(current.id, 'denied by voice');
        }
        _approvalsStep(t);
      case VoiceApprovalReason.closed || VoiceApprovalReason.cancelled:
        break;
      default:
        // No clear answer: the card waits.
        unawaited(_onScreen(t, current));
    }
  }

  /// Nobody speaks, or has just spoken, and nothing is being asked: a task may have its say.
  bool _quiet(_Talk t) {
    final s = _session.value;
    return _listening &&
        !_unheard &&
        s.status == VoiceSessionStatus.listening &&
        t.current == null &&
        s.approval == null;
  }

  void _questionsStep(_Talk t) {
    // Over the person's words those would be its answer. Asked again on every change of the session.
    if (_talk != t || !_listening || (t.tasks != null && !_quiet(t))) return;
    final question = chat.value.pendingQuestions.firstOrNull;
    if (question == null || !t.asked.add(question.id)) return;
    final title = _tasks?.taskOf(question.id)?.title;
    final asked = title == null
        ? question.question
        : words.questionOfTask(question.question, title);
    final text = words.question(asked, [for (final o in question.options) o.label]);
    Future<void> read() async {
      final said = await _say(text);
      final tasks = t.tasks;
      if (_talk != t) return;
      // Words answer it only once it was heard.
      if (said.spoken.isNotEmpty) {
        if (tasks == null) {
          t.read = (id: question.id, at: now());
        } else {
          tasks.questionRead(question.id);
        }
      } else if (tasks != null && t.asked.add('${question.id} again')) {
        t.asked.remove(question.id);
      }
    }

    _later(t, () => unawaited(read()), 0);
  }

  /// What became of the tasks, told when nobody speaks and nothing is asked.
  void _newsStep(_Talk t) {
    final tasks = t.tasks;
    if (t.newsDue || t.announcing != null || tasks == null || !tasks.hasNews) return;
    t.newsDue = true;
    Future<void> tell() async {
      if (_quiet(t)) {
        if (tasks.takeNews() case final news?) {
          // "Never mind" is about this now.
          t.begun = [];
          await _tellNews(t, news);
        }
      }
      t.newsDue = false;
      // What ended while this was said, or right after it.
      if (_talk == t && _quiet(t)) _newsStep(t);
    }

    _later(t, () => unawaited(tell()), _newsJoinMs);
  }

  /// The chain's model puts the news into words; '' when it cannot, or takes too long.
  Future<String> _compose(_Talk t, String note) async {
    final controller = AbortController();
    final id = 'news-${++_ids}';
    t.calls[id] = controller;
    try {
      final text = await _inTime(t, _taskTalk!.tell(note, controller.signal), _newsComposeMs);
      return text?.trim() ?? '';
    } catch (err) {
      if (!controller.signal.aborted) debugPrint('the news could not be put into words: $err');
      return '';
    } finally {
      controller.abort();
      t.calls.remove(id);
    }
  }

  /// In the assistant's own words where a model can say it: a live one is handed the news and
  /// speaks of it as a turn of its own, the chain's composes it first. In the app's words where
  /// none can, or one has failed twice.
  Future<void> _tellNews(_Talk t, VoiceTasksNews news) async {
    t.telling = news;
    void again({bool counted = true}) {
      t.telling = null;
      news.back(counted: counted);
    }

    if (!_chained && !news.last) {
      // (What was heard before was not for it: this is the app's own.)
      t.silent = false;
      if (_session.announce(news.note) case final sent?) {
        // Not now: somebody is about to speak, or an answer goes.
        if (sent.turn case final turn?) {
          t.announcing = (id: turn, news: news);
        } else {
          again(counted: false);
        }
        return;
      }
    }
    final composed = _chained && !news.last ? await _compose(t, news.note) : '';
    if (_talk != t) return;
    // They began to speak while it was put into words: at the next pause.
    if (composed.isNotEmpty && !_quiet(t)) return again(counted: false);
    final said = await _say(composed.isEmpty ? news.text : composed);
    if (_talk != t) return;
    if (!said.completed && said.spoken.isEmpty) return again();
    _told(
      t,
      said.spoken.isNotEmpty ? said.spoken : (composed.isEmpty ? news.text : composed),
      news,
    );
  }

  /// The news was heard: the chat shows what the assistant said of it.
  void _told(_Talk t, String said, VoiceTasksNews news) {
    // Before it: what was said to and by the model until now.
    _recordAnswered(t, forget: false);
    chat.record(assistant: said, note: _tasksNote, sessionId: t.sessionId);
    t.telling = null;
    news.said();
  }

  // ── what the person says ──

  bool _isStop(String said) => isVoicePhrase(said, words.stopPhrases);

  QuestionAnswer? _answerOf(PendingQuestion question, String said) => _insists && _isStop(said)
      ? null
      : _answerTo(question, said, [...words.stopPhrases, ...words.takeBackPhrases]);

  /// Whether the words are an option of the question that waits: its answer, "stop" too.
  bool _isChoice(_Talk t, String said) {
    final tasks = t.tasks;
    final waits = tasks != null ? tasks.asked : chat.value.pendingQuestions.firstOrNull;
    if (waits == null || _answerOf(waits, said) is! QuestionChoice) return false;
    // (With tasks no other question is `asked`.) A stop said before it was heard is not about it.
    if (tasks != null || !_isStop(said)) return true;
    final read = t.read;
    return read != null && read.id == waits.id && t.began >= read.at;
  }

  /// The person has spoken.
  void _hearStop(String text) {
    _insists = _goesOn && _isStop(text);
    // "I said stop!" is none by itself, but no other matter either.
    if (!hasVoicePhrase(text, words.stopPhrases)) _goesOn = false;
  }

  /// The same, to the assistant: the option of a question that waits, or a bare "stop".
  ({bool choice, bool stop}) _hear(_Talk t, String text) {
    _hearStop(text);
    final choice = _isChoice(t, text);
    final stop = _isStop(text);
    if (choice && stop) _goesOn = true;
    return (choice: choice, stop: stop && !choice);
  }

  int _goingNow(_Talk t) => (t.tasks?.going.length ?? 0) + (chat.value.isRunning ? 1 : 0);

  /// Whether a "stop" stops all that goes: which of several is meant is asked, once.
  bool _stopsAll(_Talk t) {
    if (_goingNow(t) < 2 || _insists) return true;
    _goesOn = true;
    return false;
  }

  /// What an utterance that answered a question for approval also says: "stop".
  void _stopByReply(_Talk t, String text, String? taskId, {required bool all}) {
    if (all) {
      t.tasks!.stopAll();
    } else if (taskId != null) {
      if (!(t.tasks?.stop(taskId) ?? false)) return;
    } else {
      if (!chat.value.isRunning) return;
      chat.stop();
    }
    chat.record(user: text, assistant: words.stopped, sessionId: t.sessionId);
    unawaited(_say(words.stopped));
  }

  // ── for the assistant or not ──

  void _keep(String text) {
    if (_talk case final t?) {
      t.passed.add((text: text, at: now()));
      if (t.passed.length > _passedLines) t.passed.removeAt(0);
    }
    _overheard = (id: 'overheard-${++_ids}', text: text);
    _publish();
  }

  /// Whether words were said to the assistant: only a "yes" of the quick model is one. When it gives
  /// no answer, or none in time, a request must not be lost in silence: then the name in the words
  /// is one too, or a talk with the assistant that goes on - not when the last words were said to
  /// somebody else, or a question [waits]: what comes then is an answer, or not for it.
  Future<_For?> _addressed(_Talk t, String text, PendingQuestion? waits) async {
    final s = chat.value;
    final goesOn =
        waits == null &&
        now() - t.talkedAt <= voiceExchangeMs &&
        !t.passed.any((p) => p.at > t.talkedAt);
    final likely = isCalled(text, _assistantName) || goesOn ? _For.addressed : null;
    final question = addressedQuestion(
      words: text,
      before: [...t.unjudged],
      passed: [
        for (final p in t.passed)
          if (now() - p.at <= voiceExchangeMs) p.text,
      ],
      waits: waits == null
          ? null
          : (text: waits.question, options: [for (final o in waits.options) o.label]),
      messages: s.messages,
      working: s.isRunning || (t.tasks?.going.isNotEmpty ?? false),
      assistantName: _assistantName,
    );
    final controller = AbortController();
    final id = 'addressed-${++_ids}';
    t.calls[id] = controller;
    final signal = controller.signal;
    final stop = _later(t, controller.abort, voiceAddressedMs);
    final given = Completer<String?>();
    final off = signal.addListener(() {
      if (!given.isCompleted) given.complete(null);
    });
    try {
      final asked = Future.sync(
        () => chat.decide(question, signal: signal, timeoutMs: voiceAddressedMs),
      );
      return switch (await Future.any([asked, given.future])) {
        'addressed' => _For.addressed,
        'answer' when waits != null => _For.answer,
        'not' || 'unclear' => null,
        _ => likely,
      };
    } catch (error) {
      debugPrint('could not ask whether the words were for the assistant: $error');
      return likely;
    } finally {
      stop();
      off();
      t.calls.remove(id);
    }
  }

  /// Ask, then [act] if the words are for the assistant - in the order they were said, however long
  /// each question takes.
  Future<_Judged> _judge(
    _Talk t,
    String text,
    void Function(_For how) act, [
    PendingQuestion? waits,
  ]) async {
    final _Talk(:stops, :hearings, judged: before) = t;
    final done = Completer<void>();
    t.judged = done.future;
    final asked = _addressed(t, text, waits);
    t.unjudged.add(text);
    try {
      final yes = await asked;
      await before;
      if (_talk != t || t.stops != stops) return _Judged.dropped;
      if (yes != null) {
        act(yes);
        return _Judged.acted;
      }
      if (t.hearings == hearings) _keep(text);
      return _Judged.kept;
    } finally {
      t.unjudged.remove(text);
      done.complete();
      _takeUpSoon(t);
    }
  }

  /// Give the person's words to the chat; returns what the voice says when there is nothing to
  /// follow. No waiting in it: words reach the chat in the order they were said.
  String? _give(_Talk t, String text) {
    String recorded(String assistant) {
      chat.record(user: text, assistant: assistant, sessionId: t.sessionId);
      return assistant;
    }

    final s = chat.value;
    if (s.pendingQuestions.firstOrNull case final question?) {
      final answer = _answerOf(question, text);
      // A re-ask is the voice's own: recorded, it would land after the run's answer.
      if (answer == null) {
        return words.chooseOption([for (final o in question.options) o.label]);
      }
      chat.answerQuestion(question.id, answer);
    } else if (s.isRunning) {
      if (!chat.send(text)) return recorded(words.notReady);
    } else if (!s.isReady) {
      return recorded(words.notReady);
    } else {
      chat.run(text).ignore();
      // Refused at once: what was said stays in the chat.
      if (!chat.value.isRunning) return recorded(words.failed);
    }
    return null;
  }

  /// The chained answer: the text of the chat's answer as it is written.
  Stream<String> _respond(
    String text, {
    required VoiceSource source,
    required AbortSignal signal,
  }) async* {
    final t = _talk;
    if (t == null) return;
    final pressed = t.pressed == text;
    if (pressed) t.pressed = null;
    t.segments = [];
    t.turnLength = 0;
    // Before a run is told how far its answer was heard.
    _applyCuts(t);
    // Only the owner drives the agent.
    if (source != VoiceSource.owner) return;
    t.turning = true;
    t.over = false;
    if (t.yes == text) {
      t.yes = null;
      // The answer it was said over goes on being told.
      if (t.tasks == null && chat.value.isRunning) yield* _follow(t, signal);
      return;
    }
    String fixed(String words) {
      t.turnLength += words.length;
      return words;
    }

    String answered(String assistant) {
      chat.record(user: text, assistant: assistant, sessionId: t.sessionId);
      return fixed(assistant);
    }

    final (:choice, :stop) = text.isEmpty ? (choice: false, stop: false) : _hear(t, text);
    if (hasVoicePhrase(text, words.autopilotOffPhrases)) {
      setAutopilot(false);
      if (!choice && isVoicePhrase(text, words.autopilotOffPhrases)) {
        yield answered(words.autopilotOff);
        return;
      }
    }
    if (t.tasks case final tasks?) {
      yield* _converse(t, tasks, (
        text: text,
        choice: choice,
        stop: stop,
        pressed: pressed,
      ), signal);
      return;
    }
    final s = chat.value;
    // A bare "stop" is taken at once: no name is waited for.
    if (stop) {
      t.stops++;
      if (!s.isRunning) return;
      chat.stop();
      yield answered(words.stopped);
      return;
    }
    String? reply;
    void act(_For _) => reply = _give(t, text);
    // Not asked when the assistant waits for an answer of theirs: what comes is it.
    if (_takesPart && !pressed && s.pendingQuestions.isEmpty) {
      final judged = await _judge(t, text, act);
      // Another turn began meanwhile: it says what there is to say.
      if (judged == _Judged.dropped || signal.aborted) return;
      // Not for the assistant: it goes on telling of a task under way.
      if (judged == _Judged.kept && !chat.value.isRunning) return;
    } else {
      act(_For.addressed);
    }
    if (reply case final said?) {
      yield fixed(said);
      return;
    }
    yield* _follow(t, signal);
  }

  /// The chained answer with background tasks: a fast model's; no [text]: to what was carried.
  Stream<String> _converse(
    _Talk t,
    VoiceTasks of,
    ({String text, bool choice, bool stop, bool pressed}) said,
    AbortSignal signal,
  ) async* {
    final (:text, :choice, :stop, :pressed) = said;
    final hushed = t.hushed;
    final waits = of.asked;
    if (!choice && isVoicePhrase(text, words.takeBackPhrases) && _takenBack(t, of)) {
      t.asking = text;
      if (t.begun.isNotEmpty) yield words.stopped;
      return;
    }
    if (text.isNotEmpty) t.begun = [];
    if (stop) {
      t.stops++;
      t.carried = [];
      t.keptAt = null;
      of.own
        ..mark()
        ..forget();
      final going = _goingNow(t);
      if (_stopsAll(t)) {
        t.asking = text;
        of.stopAll();
        if (going > 0) yield words.stopped;
        return;
      }
    }
    String? ask;
    var more = text.isEmpty;
    // Only now are they words a task may get; those of an answer are for the question only.
    void act(_For how) {
      t.talkedAt = now();
      if (how == _For.addressed) {
        // Taken back by the button while it was judged.
        if (t.hushed != hushed) {
          chat.record(user: text, sessionId: t.sessionId);
          return;
        }
        more = true;
        of.own.heard(text);
        t.carried.add((text: text, recorded: false));
        return;
      }
      // (It may be answered on the screen, or be over, by now.)
      if (of.asked != null && !of.answered(text)) {
        ask = words.chooseOption([for (final o in waits!.options) o.label]);
      }
      chat.record(user: text, assistant: ask, sessionId: t.sessionId);
      of.exchanged(text, ask ?? '');
    }

    // The very words of an option need no judge and no model.
    if (choice) {
      act(_For.answer);
    } else if (text.isNotEmpty && _takesPart && !pressed && !stop) {
      if (await _judge(t, text, act, waits) == _Judged.dropped) return;
    } else if (text.isNotEmpty) {
      act(_For.addressed);
    }
    // More was said meanwhile: the next turn takes these words along.
    if (signal.aborted) return;
    if (ask case final again?) yield again;
    // What was given up is not tried again at each word of others.
    if (t.carried.isEmpty || (t.keptAt != null && !more)) return;
    t.keptAt = null;
    t.hushedBefore = hushed;
    t.taken = t.carried;
    t.carried = [];
    t.asking = _unrecorded(t.taken);
    t.called = false;
    t.replied = false;
    t.acted = 0;
    t.started = [];
    t.begun = [];
    t.besides = false;
    t.refused = false;
    t.aside = '';
    t.gaveUp = false;
    if (chat.taskHost?.current == null) {
      yield words.notReady;
      return;
    }
    final asked = AbortController();
    final off = signal.addListener(asked.abort);
    try {
      final taken = t.taken.map((c) => c.text).join(' ');
      final answer = _taskTalk!.reply(taken, asked.signal, t.unsaid);
      t.unsaid = null;
      var reply = await _inTime(t, answer, _thinkingMs);
      if (reply == null && !signal.aborted) {
        t.aside = words.stillThinking;
        if (t.aside.isNotEmpty) yield '${t.aside}\n';
        reply = await _inTime(t, answer, _giveUpMs - _thinkingMs);
      }
      if (signal.aborted || _talk != t) return;
      t.replied = true;
      if (reply == null) {
        asked.abort();
        // What it did is done: only a request nothing was done of is tried again.
        t.gaveUp = t.acted == 0;
        yield t.started.isEmpty ? words.gaveUp(kept: t.gaveUp) : words.startedOnly(t.started);
      } else if (t.started.isNotEmpty && !t.besides && !t.refused) {
        // Nothing is done yet, whatever the model says; what it asks back is asked.
        yield [
          words.onIt(t.started),
          _questionsIn(reply),
        ].where((said) => said.isNotEmpty).join(' ');
      } else if (reply.trim().isNotEmpty) {
        yield reply;
      } else if (_takesPart && !pressed && !stop && !t.called) {
        // Nothing done and nothing said: the model let it pass.
        _letPass(t, of);
      }
    } catch (error) {
      if (signal.aborted) return;
      t.replied = true;
      debugPrint('the voice has no answer: $error');
      yield t.started.isEmpty ? words.failed : words.startedOnly(t.started);
    } finally {
      off();
    }
  }

  /// What the work gives, or null after [ms].
  Future<String?> _inTime(_Talk t, Future<String> work, num ms) async {
    final late = Completer<String?>();
    final stop = _later(t, () => late.complete(null), ms);
    // Given up or cut: how it fails then is nobody's to hear.
    work.ignore();
    try {
      return await Future.any<String?>([work, late.future]);
    } finally {
      stop();
    }
  }

  /// The person takes back what no turn has answered yet: it stays in the chat, nobody does it.
  void _takeBack(_Talk t) {
    final user = _unrecorded(t.carried);
    t.carried = [];
    t.keptAt = null;
    t.tasks?.own
      ?..mark()
      ..forget();
    if (user.isNotEmpty) chat.record(user: user, sessionId: t.sessionId);
  }

  /// "Never mind", said alone: what they asked just before is not done, and the one task just
  /// started from it is stopped. False: there is nothing of the kind, or it is not clear which.
  bool _takenBack(_Talk t, VoiceTasks of) {
    final begun = [
      for (final task in of.going)
        if (t.begun.contains(task.id)) task.id,
    ];
    t.begun = [];
    final waited = t.carried.isNotEmpty || t.unjudged.isNotEmpty;
    if (begun.length > 1 || !(begun.isNotEmpty || waited)) return false;
    t.stops++;
    _takeBack(t);
    t.begun = begun.where(of.stop).toList();
    return true;
  }

  /// Words that a turn left - it was cut before they were handled, by a noise too or by another
  /// phrase - are taken up as soon as nobody speaks.
  void _takeUp(_Talk t) {
    if (_talk != t ||
        !_chained ||
        t.tasks == null ||
        t.carried.isEmpty ||
        t.keptAt != null ||
        t.turning ||
        t.unjudged.isNotEmpty ||
        !_listening ||
        _unheard ||
        _session.value.status == VoiceSessionStatus.thinking) {
      return;
    }
    _transport.respond(text: '', source: VoiceSource.owner);
  }

  void _takeUpSoon(_Talk t) {
    // Not from inside the session's own event; checked again then.
    if (_talk == t && t.carried.isNotEmpty && !t.turning) _later(t, () => _takeUp(t), 0);
  }

  /// What was said, and what of the answer was heard: messages of the chat. [text]: all of the
  /// answer; [said]: what was heard of it.
  void _conversed(_Talk t, String said, String text, {required bool interrupted}) {
    final user = t.asking;
    t.asking = null;
    if (!interrupted && !t.over) t.begun = [];
    if (user == null) return;
    // "Still thinking" answers nothing.
    final heard = said.trim();
    final spoken = t.aside.startsWith(heard)
        ? ''
        : heard.startsWith(t.aside)
        ? heard.substring(t.aside.length).trim()
        : heard;
    final gaveUp = t.gaveUp;
    t.aside = '';
    t.gaveUp = false;
    void carry({required bool recorded}) => t.carried = [
      for (final c in t.taken) (text: c.text, recorded: c.recorded || recorded),
      ...t.carried,
    ];
    final back = t.hushed != t.hushedBefore;
    if (gaveUp && !back) {
      if (user.isNotEmpty) {
        chat.record(user: user, assistant: spoken, note: _tasksNote, sessionId: t.sessionId);
      }
      carry(recorded: true);
      final at = t.keptAt = now();
      _later(t, () {
        if (t.keptAt == at) _takeBack(t);
      }, voiceExchangeMs);
      return;
    }
    // Cut before all of it was handled: the next turn answers it too. What a task has of it is not
    // given again. Not when they cut it themselves, by the button, nor when all was handled and
    // only the answer was not heard.
    if (interrupted &&
        spoken.isEmpty &&
        !back &&
        !(t.replied && t.acted > 0) &&
        (t.tasks?.own.left ?? false)) {
      return carry(recorded: user.isEmpty);
    }
    t.tasks?.own
      ?..mark()
      ..forget();
    t.tasks?.exchanged(user, spoken);
    t.unsaid = interrupted ? cutNote(spoken, text.substring(_reachOf(text, said))) : null;
    // Its words may be in the chat already (`beforeRecord`).
    final note = [_tasksNote, ?t.unsaid].join('\n');
    if (user.isNotEmpty || spoken.isNotEmpty) {
      chat.record(user: user, assistant: spoken, note: note, sessionId: t.sessionId);
    }
  }

  Stream<String> _follow(_Talk t, AbortSignal signal) async* {
    // The message this turn reads: its end is read before the next one, though the change that
    // finishes it may be the one that begins the next.
    String? reading;
    String? failed;
    while (!signal.aborted && _talk == t) {
      final s = chat.value;
      if (s.sessionId != t.sessionId) return;
      final messages = s.messages;
      final latest = _lastAnswer(messages);
      final next = latest != null && latest.pending && latest.id != t.cursorId ? latest : null;
      final message = messages.byId(t.cursorId);
      if (message != null && (next == null || reading == message.id)) {
        if (message.pending) reading = message.id;
        if (message.error && !message.pending) {
          if (failed != message.id) {
            failed = message.id;
            t.turnLength += words.failed.length;
            yield words.failed;
            continue;
          }
        } else {
          final content = message.written ?? message.content;
          final given = t.given.trimRight();
          // What was rewritten is a new answer.
          final from = content.startsWith(given) ? given.length : 0;
          if (content.length > from && content != t.given) {
            final rest = content.substring(from);
            t.given = content;
            t.segments.add(
              _Segment(messageId: message.id, at: from, turnAt: t.turnLength, length: rest.length),
            );
            t.turnLength += rest.length;
            yield rest;
            continue;
          }
        }
      }
      // The next answer (the first one, or a follow-up run's).
      if (next != null) {
        if (t.turnLength > 0) {
          t.turnLength += 1;
          yield '\n';
        }
        t.cursorId = next.id;
        t.given = '';
        reading = next.id;
        continue;
      }
      if (!s.isRunning && !(message?.pending ?? false)) return;
      await _changed(t, signal);
    }
  }

  /// A chained answer ended: note how far the voice got.
  void _turnEnded(_Talk t, VoiceTurn turn) {
    final reach = _reachOf(turn.text, turn.spoken);
    final cut = <String>{};
    for (final segment in t.segments) {
      final id = segment.messageId;
      final got = (reach - segment.turnAt).clamp(0, segment.length);
      final before = t.cuts[id];
      if (turn.interrupted && got < segment.length) {
        // The voice failed: nobody stopped it, and what it did not say is not cut.
        if (turn.error != null || !cut.add(id)) continue;
        final heard = segment.at + got;
        t.cuts[id] = heard;
        // Still being written: a later utterance goes on from what was heard. A finished answer is
        // not read again.
        final message = chat.value.messages.byId(id);
        if ((message?.pending ?? false) && t.cursorId == id) t.given = _upTo(t.given, heard);
      } else if (before != null && segment.at + segment.length >= before) {
        t.cuts.remove(id);
      }
    }
    t.segments = [];
    // Not at once: a conversation that ends by itself cuts the voice too, and trims nothing.
    _later(t, () => _applyCuts(t), 0);
  }

  /// An answer that is written and will not be read on shows what was said of it.
  void _applyCuts(_Talk t) {
    for (final MapEntry(key: id, value: at) in t.cuts.entries.toList()) {
      // Being read on right now.
      if (t.segments.any((segment) => segment.messageId == id)) continue;
      final message = chat.value.messages.byId(id);
      if (message?.pending ?? false) continue;
      t.cuts.remove(id);
      if (message != null) {
        final spoken = _upTo(message.content, at).trimRight();
        chat.showSpoken(id, spoken, sessionId: t.sessionId);
      }
    }
  }

  // ── the live model ──

  void _recordAnswered(_Talk t, {bool forget = true}) {
    t.stopRecord?.call();
    t.stopRecord = null;
    _keepAnswered(t);
    if (forget) t.tasks?.own.forget();
  }

  void _keepAnswered(_Talk t) {
    final answered = t.answered;
    t.answered = null;
    if (answered == null) return;
    final note = [t.tasks == null ? _liveNote : _tasksNote, ?answered.unsaid].join('\n');
    chat.record(
      user: answered.user,
      assistant: answered.assistant,
      note: note,
      sessionId: t.sessionId,
    );
  }

  /// The person's words, as a live model has them too.
  void _liveHeard(_Talk t, String text) {
    final tasks = t.tasks;
    // What a task has got is over: what comes now is apart from it.
    if (t.acted > 0) {
      _recordAnswered(t, forget: false);
      final user = t.takeUnsent(t.acted);
      t.acted = 0;
      if (user.isNotEmpty) {
        chat.record(user: user, sessionId: t.sessionId);
        tasks?.exchanged(user, '');
      }
    }
    // What the model did not act on in a while was not for it, unless it is answering just that.
    if (_takesPart &&
        t.answering == null &&
        t.unsent.isNotEmpty &&
        now() - t.unsentAt > _unsentMs) {
      t.unsent.clear();
      tasks?.overheard();
    }
    // A model that said nothing with `not_for_me` had no turn to end.
    if (t.answering == null) t.quiet = false;
    final s = chat.value;
    // A bare "stop" takes back what was said before it: a call still on its way starts nothing.
    final (choice: _, :stop) = _hear(t, text);
    if (tasks != null && (stop || isVoicePhrase(text, words.takeBackPhrases))) {
      tasks.own
        ..mark()
        ..forget();
    }
    tasks?.own.heard(text);
    t.spoke = true;
    t.halted = null;
    // It is taken at once: neither a name nor the model's call is waited for.
    if (tasks != null) {
      if (stop && _goingNow(t) > 0 && _stopsAll(t)) _later(t, tasks.stopAll, 0);
    } else if (s.isRunning && stop) {
      t.halted = math.max(0, s.messages.length - 1);
      // Not from inside the session's event.
      _later(t, () {
        if (chat.value.isRunning) chat.stop();
        chat.record(user: text, sessionId: t.sessionId);
      }, 0);
      return;
    }
    t.unsent.add(text);
    t.unsentAt = now();
  }

  /// The live model says what it heard was not said to it: nothing of it is kept or sent.
  void _notForIt(_Talk t) {
    t.spoke = false;
    // Said over an answer: that answer and what it is to stay. Only for a transport whose answer goes
    // on under the person's words: Gemini Live's ends there, and is kept by then.
    if (t.answering != null && t.saidOver) {
      final over = t.takeUnsent(null, t.answers);
      if (over.isNotEmpty) _keep(over);
      return;
    }
    // Its turn may still say something: that is no answer to record.
    t.quiet = true;
    if (t.unsent.isNotEmpty) _keep(t.takeUnsent());
  }

  /// What was overheard, sent to a live conversation after all: the model is not asked again; the
  /// agent's answer is said.
  Future<void> _deliver(_Talk t, String text) async {
    if (t.tasks case final tasks?) {
      chat.record(user: text, sessionId: t.sessionId);
      if (!await tasks.sent(text)) await _say(words.failed);
      return;
    }
    final before = chat.value;
    if (_give(t, text) case final reply?) {
      await _say(reply);
      return;
    }
    // A task already under way is told of by whoever waits for it.
    if (before.isRunning || !await _runOver(t, AbortController().signal)) return;
    final last = _lastAnswer(_leftBy(t).skip(before.messages.length).toList());
    if (last == null || last.stopped) return;
    await _say(last.error ? words.failed : speakableText(last.content));
  }

  /// The model answered by itself: recorded unless a `request` call takes the words.
  void _liveTurnEnded(_Talk t, String spoken, String? unsaid) {
    final said = spoken.trim();
    final quiet = t.quiet;
    t.quiet = false;
    if (said.isEmpty || quiet) return;
    if (t.unsent.isNotEmpty) {
      // The one before it is its own exchange.
      _recordAnswered(t);
      final user = t.takeUnsent();
      t.answered = (user: user, assistant: said, unsaid: unsaid);
      t.acted = 0;
      t.tasks?.own.mark();
      t.tasks?.exchanged(user, said);
    } else if (t.answered case final before?) {
      t.answered = (user: before.user, assistant: '${before.assistant} $said', unsaid: unsaid);
      t.tasks?.exchanged('', said);
    } else {
      return;
    }
    t.stopRecord?.call();
    t.stopRecord = _later(t, () => _recordAnswered(t), _recordGraceMs);
  }

  /// The words of the person for the agent: theirs, never the model's retelling, each once.
  String _takeWords(_Talk t) {
    if (t.unsent.isNotEmpty) {
      _recordAnswered(t);
      t.answers = 0;
      return t.takeUnsent();
    }
    // The model said "on it" before it called.
    final said = t.answered?.user ?? '';
    t.stopRecord?.call();
    t.stopRecord = null;
    t.answered = null;
    return said;
  }

  List<Json> _callsOf(ChatMessageView? message) {
    final calls = [for (final step in message?.steps ?? const <StepView>[]) ...step.toolCalls];
    return [
      for (final call in calls.skip(math.max(0, calls.length - 20)))
        {
          'tool': call.name,
          'result': call.calling
              ? 'running'
              : call.ok == false
              ? 'failed'
              : 'done',
        },
    ];
  }

  List<ChatMessageView> _leftBy(_Talk t) => t.left ?? chat.value.messages;

  /// What exactly came of the runs since the chat had [before] messages.
  Json _outcomeOf(_Talk t, int before) {
    final answers = [
      for (final m in _leftBy(t).skip(before))
        if (m.role == 'assistant') m,
    ];
    final calls = [for (final m in answers) ..._callsOf(m)];
    final done = calls.isEmpty ? 'no tool ran' : calls;
    if (answers.isEmpty) {
      return {'state': 'failed', 'done': done, 'error': 'The task gave nothing back.'};
    }
    final last = answers.last;
    final text = _upTo(last.content, _answerChars);
    if (last.error) return {'state': 'failed', 'done': done, 'error': text};
    return {'state': last.stopped ? 'stopped' : 'finished', 'done': done, 'answer': text};
  }

  Json _statusOf() {
    final s = chat.value;
    return {
      'state': s.isRunning ? 'running' : 'not running',
      if (s.pendingApprovals.isNotEmpty)
        'waiting_for': 'approval'
      else if (s.pendingQuestions.isNotEmpty)
        'waiting_for': 'an answer of the person',
      if (s.isRunning) 'tool_calls_so_far': _callsOf(_lastAnswer(s.messages)),
    };
  }

  /// Until no run of the chat goes; false when the call is not wanted any more.
  Future<bool> _runOver(_Talk t, AbortSignal signal) async {
    while (!signal.aborted && _talk == t) {
      // A follow-up run starts in the same task as the one before ends.
      if (!chat.value.isRunning) return true;
      await _changed(t, signal);
    }
    return false;
  }

  Json _autopilotOff() {
    setAutopilot(false);
    return {'autopilot': 'off', 'note': 'Every request for approval now waits for the person.'};
  }

  /// What was heard was not said to the agent: not kept, not answered, never a task's.
  Json _letPass(_Talk t, VoiceTasks of) {
    if (_isStop(of.own.latest)) {
      return {'ok': false, 'message': 'They said to stop: that is always for you.'};
    }
    // What a task has got was said to the agent, whatever came after it.
    final got = _chained ? '' : t.takeUnsent(t.acted);
    t.acted = 0;
    if (got.isNotEmpty) chat.record(user: got, sessionId: t.sessionId);
    final unsent = t.unsent.join(' ');
    final passed = _chained
        ? t.asking
        : unsent.isNotEmpty
        ? unsent
        : t.answered?.user;
    // The words before these were answered; without newer ones it is what the model just said.
    if (t.unsent.isNotEmpty) _recordAnswered(t);
    t.answered = null;
    t.unsent.clear();
    t.asking = null;
    of.overheard();
    t.silent = true;
    if (passed != null && passed.isNotEmpty) _keep(passed);
    _hush(t);
    return {'ok': true};
  }

  /// The model's voice, not the app's own words.
  void _hush(_Talk t) {
    if (!t.silent) return;
    // Not from inside the transport's own callback.
    scheduleMicrotask(() {
      final s = _session.value;
      if (_talk == t &&
          t.silent &&
          s.status == VoiceSessionStatus.speaking &&
          !(_saying.isNotEmpty && _sayingId.isEmpty) &&
          s.approval == null) {
        _session.interrupt();
      }
    });
  }

  /// A function of a conversation with background tasks, called by either model.
  Future<Json> _taskCall(String name, Object? args, AbortSignal signal) async {
    if (signal.aborted) return {'ok': false};
    final t = _talk;
    t?.called = true;
    if (name == 'autopilot_off') {
      t?.besides = true;
      return _autopilotOff();
    }
    if (name == 'not_for_me' && _takesPart) {
      if (t?.tasks case final of?) return _letPass(t!, of);
    }
    final had = _chained ? 1 : (t?.unsent.length ?? 0);
    // A live model may say a word before it calls: that turn has not told the result.
    if (t != null && !_chained && name == 'task_result') t.askedIn = t.answering;
    final result = await _tasks!.execute(name, args, signal);
    if (t == null) return result;
    final id = result['id'];
    if (_acts.contains(name) && result['ok'] == true) {
      t.acted = _chained ? 1 : math.min(had, t.unsent.length);
      if (name == 'task_start') {
        final asked = t.tasks?.askedOf(id);
        if (asked != null && asked.isNotEmpty) t.started.add(asked);
        if (_chained && id is String) t.begun.add(id);
      }
    }
    if (name != 'task_start') {
      t.besides = true;
    } else if (result['error'] != 'already-given') {
      // (That a task has that part already is nothing to tell of.)
      t.refused = result['ok'] != true;
    }
    return result;
  }

  Future<void> _onCall(_Talk t, String id, String name, Object? arguments) async {
    final controller = t.calls[id] = AbortController();
    final signal = controller.signal;
    // Not from inside the transport's own callback.
    await Future<void>.value();
    // Only reached while the call is wanted: a cancelled one, or one of an ended conversation,
    // returns before.
    void reply(Json output) {
      t.calls.remove(id);
      _session.sendFunctionResult(id, output);
    }

    if (_talk != t || signal.aborted) return;
    if (t.tasks != null) {
      final result = await _taskCall(name, arguments, signal);
      if (_talk != t || signal.aborted) return;
      // As below: an answer to it would be spoken to.
      if (name == 'not_for_me' && t.silent && !_silentAnswers) {
        t.calls.remove(id);
      } else {
        reply(result);
      }
      return;
    }
    final s = chat.value;
    Future<void> halt() async {
      // Stopped already, when "stop" was heard: what came of it is what is told.
      final halted = t.halted;
      t.halted = null;
      if (halted == null && !s.isRunning) return reply({'state': 'nothing running'});
      final before = halted ?? math.max(0, s.messages.length - 1);
      if (s.isRunning) chat.stop();
      if (await _runOver(t, signal)) reply(_outcomeOf(t, before));
    }

    switch (name) {
      case 'not_for_me':
        // Silently: where an answer would be spoken to, it gets none.
        if (_silentAnswers) return reply({'state': 'ignored'});
        t.calls.remove(id);
        return;
      case 'status':
        t.spoke = false;
        return reply(_statusOf());
      case 'autopilot_off':
        return reply(_autopilotOff());
      case 'stop':
        // Only on fresh words of the person: a model does not stop a task on its own.
        if (!t.spoke) {
          return reply({'state': 'not stopped', 'reason': 'The person has not said to stop.'});
        }
        final latest = t.unsent.isNotEmpty ? t.unsent.join(' ') : (t.answered?.user ?? '');
        if (!_isChoice(t, latest)) return halt();
      // Those words answer the question that waits.
      case 'request':
        break;
      default:
        return reply({'error': 'There is no such function.'});
    }
    t.spoke = false;
    // A "stop" taken at once: this call is of it, not of the words before it.
    if (t.halted != null) return halt();
    final said = _takeWords(t);
    if (said.isEmpty) {
      return reply(
        s.pendingApprovals.isEmpty
            ? {'state': 'not started', 'reason': 'The person has said nothing new.'}
            : {'state': 'waiting for approval', 'note': 'The app asks the person itself.'},
      );
    }
    if (!_isChoice(t, said) && _isStop(said)) {
      chat.record(user: said, sessionId: t.sessionId);
      return halt();
    }
    if (s.pendingQuestions.firstOrNull case final question?) {
      final answer = _answerOf(question, said);
      if (answer == null) {
        return reply({
          'state': 'waiting for an answer',
          'question': question.question,
          'options': [for (final o in question.options) o.label],
        });
      }
      chat.answerQuestion(question.id, answer);
      return reply({'state': 'running', 'note': 'The answer was passed to the task.'});
    }
    if (s.isRunning) {
      if (chat.send(said)) {
        return reply({
          'state': 'running',
          'note': 'Passed to the task under way. It has not finished.',
        });
      }
      chat.record(user: said, sessionId: t.sessionId);
      return reply({'state': 'not passed', 'reason': 'The task did not take the words.'});
    }
    if (!s.isReady) {
      chat.record(user: said, sessionId: t.sessionId);
      return reply({'state': 'not started', 'reason': 'The agent is not ready.'});
    }
    final before = s.messages.length;
    chat.run(said).ignore();
    if (!chat.value.isRunning) {
      chat.record(user: said, sessionId: t.sessionId);
      return reply({
        'state': 'failed',
        'error': chat.value.error ?? 'The task could not be started.',
      });
    }
    if (await _runOver(t, signal)) reply(_outcomeOf(t, before));
  }

  // ── the session ──

  void _onChat(_Talk t) {
    if (_talk != t) return;
    final s = chat.value;
    // Another conversation is in view, or this one was cleared (a new, empty transcript).
    final messages = s.json['messages'];
    final cleared = !identical(messages, t.messages) && s.messages.isEmpty;
    if (s.sessionId != t.sessionId || cleared) return _end(t, VoiceChatCloseReason.left);
    t.messages = messages;
    if (s.chatLanguage != t.language) {
      t.language = s.chatLanguage;
      _session.languageChanged();
    }
    t.left = s.isRunning ? null : (t.left ?? s.messages);
    _session.setWorking(
      s.isRunning ||
          s.pendingApprovals.isNotEmpty ||
          s.pendingQuestions.isNotEmpty ||
          (t.tasks?.going.isNotEmpty ?? false) ||
          s.subagents.any((a) => a.status == 'running'),
    );
    for (final wake in [...t.waiting]) {
      wake();
    }
    _applyCuts(t);
    _approvalsStep(t);
    _questionsStep(t);
    _newsStep(t);
    _publish();
  }

  void _tick(_Talk t) {
    // A disposed chat tells nobody.
    if (chat.disposed) return _end(t, VoiceChatCloseReason.left);
    _seconds = (now() - t.startedAt) ~/ 1000;
    _publish();
    _later(t, () => _tick(t), 1000);
  }

  void _onSession() {
    final t = _talk;
    final hearing = _session.value.hearing;
    // New words: what was heard before is over.
    if (t != null && hearing && !_wasHearing) _heard = '';
    if (t?.current case final current? when _unheard) {
      current.spoke = true;
      current.wake?.call();
    }
    if (t != null && t.turning && hearing) t.over = true;
    _wasHearing = hearing;
    if (t != null) {
      _hush(t);
      if (t.tasks != null) _questionsStep(t);
      _newsStep(t);
      _takeUpSoon(t);
    }
    _publish();
  }

  void _onPartial(VoicePartial partial) {
    final t = _talk;
    if (partial.fromUser) {
      _heard = partial.text;
      if (t?.answering != null) t!.saidOver = true;
    } else {
      _saying = partial.text;
      _sayingId = partial.id;
      if (t != null && t.answering != partial.id) {
        t
          ..answering = partial.id
          ..answers = t.unsent.length
          ..saidOver = false;
      }
    }
    _publish();
  }

  void _onEvent(VoiceSessionEvent event) {
    if (_talk case final t?) _take(t, event);
    _safely(() => onEvent?.call(event));
  }

  void _take(_Talk t, VoiceSessionEvent event) {
    switch (event) {
      case VoiceStarted():
        t.startedAt = now();
        _tick(t);
        _onChat(t);
      case VoiceUserSaid(:final text, :final source, :final at, :final forApproval):
        _heard = text;
        // The next words: what was not for the assistant before them is gone.
        _overheard = null;
        t.tasks?.unconveyed();
        t.hearings++;
        t.current?.spoke = true;
        if (source == VoiceSource.owner) {
          t.began = at;
          if (!forApproval) t.silent = false;
          // A clear phrase works also when no model calls for it (the chain's own words are read
          // in `_respond`).
          if ((!_chained || forApproval) && hasVoicePhrase(text, words.autopilotOffPhrases)) {
            setAutopilot(false);
          }
          if (forApproval) {
            _hearStop(text);
            if (_isStop(text)) {
              final taskId = t.current?.taskId;
              final all = _stopsAll(t) && t.tasks != null && _goingNow(t) > 1;
              _later(t, () => _stopByReply(t, text, taskId, all: all), 0);
            }
          } else if (_yesToRequest(t, text)) {
            // Never a word for the run.
            if (_chained) t.yes = text;
            _later(t, () => _askAgain(t), 0);
          } else if (!_chained) {
            _liveHeard(t, text);
          }
        }
        _publish();
      case VoiceBargeIn():
        t.current?.spoke = true;
        t.current?.wake?.call();
      case VoiceAgentSaid(:final turn):
        if (turn.id == _sayingId) _saying = '';
        if (turn.id == t.answering) t.answering = null;
        if (!turn.interrupted) _heard = '';
        if (turn.spoken.trim().isNotEmpty) t.talkedAt = now();
        t.turning = false;
        if (t.announcing case final told? when told.id == turn.id) {
          t.announcing = null;
          final said = turn.spoken.trim();
          if (said.isEmpty) {
            t.telling = null;
            told.news.back();
          } else {
            _told(t, said, told.news);
          }
          _publish();
          // What ended meanwhile, or what was not heard.
          _newsStep(t);
          return;
        }
        // The answer that says a result which was read for them.
        if (turn.spoken.trim().isNotEmpty && turn.id != t.askedIn) t.tasks?.conveyed();
        if (turn.id == t.askedIn) t.askedIn = null;
        if (_chained && t.tasks != null) {
          // (Not said for want of a voice is not cut: asked again it would fail again.)
          final cut = turn.interrupted && turn.error == null;
          _conversed(t, turn.spoken, turn.text, interrupted: cut);
        } else if (_chained) {
          _turnEnded(t, turn);
        } else {
          final cut = turn.interrupted && turn.error == null;
          final rest = cut ? turn.text.substring(_reachOf(turn.text, turn.spoken)) : '';
          _liveTurnEnded(t, turn.spoken, cutNote(turn.spoken, rest));
        }
        _publish();
      case VoiceFunctionCall(:final id, :final name, :final arguments):
        // At once: its turn may end before anything else is done.
        if (_takesPart && t.tasks == null && name == 'not_for_me') _notForIt(t);
        unawaited(_onCall(t, id, name, arguments));
      case VoiceFunctionCallCancelled(:final id):
        t.calls.remove(id)?.abort();
      case VoiceClosing(:final reason, :final say):
        final text = reason == VoiceCloseReason.silence ? words.silence : words.maxDuration;
        if (text.isEmpty) return;
        _saying = text;
        say(text);
        _publish();
      case VoiceEnded(:final reason, :final error):
        _finish(t, t.why ?? VoiceChatCloseReason.values.byName(reason.name), error);
      case VoiceApprovalDecided() || VoiceProblem():
        break;
    }
  }

  void _finish(_Talk t, VoiceChatCloseReason reason, [Object? error]) {
    if (_talk != t) return;
    _talk = null;
    chat.removeListener(t.onChat);
    for (final stop in [...t.timers]) {
      stop();
    }
    t.current?.wake?.call();
    t.current = null;
    for (final controller in t.calls.values) {
      controller.abort();
    }
    t.calls.clear();
    for (final wake in [...t.waiting]) {
      wake();
    }
    // A cleared conversation gets nothing more.
    final cleared = reason == VoiceChatCloseReason.left && chat.value.sessionId == t.sessionId;
    if (!cleared) {
      _recordAnswered(t);
      final user = t.takeUnsent();
      final cut = _unrecorded(t.carried);
      if (cut.isNotEmpty) chat.record(user: cut, sessionId: t.sessionId);
      // Words nothing showed to be for the assistant are not kept.
      if (user.isNotEmpty && !_takesPart) chat.record(user: user, sessionId: t.sessionId);
    }
    t.telling?.back(counted: false);
    t.tasks?.left(t.sessionId, cleared: cleared || (_disposing && !t.tasks!.hosted));
    t.release();
    if (_active == t.replace) _active = null;
    _session.setWorking(false);
    _closed = (reason: reason, error: error);
    _seconds = 0;
    _heard = '';
    _saying = '';
    _level = 0;
    _overheard = null;
    _publish();
  }

  void _end(_Talk t, VoiceChatCloseReason why) {
    if (_talk != t) return;
    t.why = why;
    _session.stop();
    _finish(t, why);
  }

  // ── background tasks ──

  /// The tasks this conversation can have, or none: then the chat has one run at a time.
  VoiceTasks? _tasksNow() {
    final host = chat.taskHost;
    final options = tasks;
    // The agent is not there yet: nothing is known of its model. (One that is made is kept.)
    if (options == null || host == null || (_tasks == null && host.current == null)) return null;
    final of = _tasks ??= VoiceTasks(
      chat: chat,
      host: host,
      options: options,
      assistantName: () => _assistantName,
      words: words,
      now: now,
      judged: _chained || !_takesPart,
      answerOf: _answerOf,
      // (The chain's model is told at the start of each turn.)
      know: (note) {
        if (_talk != null && !_chained) _session.note(note);
      },
      beforeRecord: () {
        final t = _talk;
        if (t == null) return;
        _keepAnswered(t);
        // The answer is still being said: the words that began the task go before its end.
        final asking = t.asking ?? '';
        if (_chained && t.called && asking.isNotEmpty) {
          chat.record(user: asking, sessionId: t.sessionId);
          t.tasks?.exchanged(asking, '');
          t.asking = '';
        }
      },
      onChange: () {
        if (_tasks == null) return;
        if (_talk case final t?) {
          _onChat(t);
        } else {
          _publish();
        }
      },
    );
    if (_chained && !of.canTalk) return null;
    _taskTalk ??= TaskTalk(
      host: host,
      tasks: of,
      fast: options.fast,
      messages: () => chat.value.messages,
      sessionId: () => chat.value.sessionId,
      call: _taskCall,
      assistantName: () => _assistantName,
    );
    return of;
  }

  /// The language the chat in view has of its own, as the conversation hears it.
  String? _chatLanguage() {
    final own = chat.value.chatLanguage;
    return own == 'app' ? null : own;
  }

  // ── the transport ──

  VoiceTransport _transportOf(VoiceChatTransport transport, [VoiceTasks? of]) =>
      switch (transport) {
        final VoiceChatChain o => ChainedTransport(
          inputs: [
            for (final input in o.inputs)
              VoiceInput(
                source: input.source,
                detector: _MeteredDetector(input.detector, _hearLevel),
                record: input.record,
                partials: input.partials,
              ),
          ],
          transcribe: o.transcribe,
          respondTo: _respond,
          synthesize: o.synthesize,
          createPlayer: o.createPlayer,
          speak: o.speak,
          bargeInMs: o.bargeInMs,
          bargeInVoicedMs: o.bargeInVoicedMs,
          fadeOutMs: o.fadeOutMs,
          lang: o.lang,
          langNow: o.langNow ?? _chatLanguage,
          endpointer: o.endpointer,
          openingGuardMs: o.openingGuardMs,
          now: now,
        ),
        final VoiceChatGeminiLive o => _LiveTransport(
          credentials: o.credentials,
          lang: o.lang,
          langNow: o.langNow ?? _chatLanguage,
          createAudio: () => _MeteredAudio.of(o.createAudio(), _hearLevel),
          model: o.model,
          voice: o.voice,
          read: () => [
            ?liveInstructions ??
                (of == null ? _instructionsOf(_assistantName, participant: _takesPart) : null),
            ?of?.prompt(judges: _takesPart),
            if ((o.instructions ?? '').isNotEmpty) o.instructions!,
          ].join('\n\n'),
          functions: of != null
              ? [...geminiFunctionsOf(of.tools), if (_takesPart) _letPassFunction]
              : _takesPart
              ? _participantFunctions
              : _liveFunctions,
          thinkingLevel: o.thinkingLevel,
          turnDetection: o.turnDetection,
          source: o.source,
          synthesize: o.synthesize,
          openingGuardMs: o.openingGuardMs,
          fadeOutMs: o.fadeOutMs,
          connect: o.connect,
          now: now,
          setTimer: setTimer,
        ),
      };
}
