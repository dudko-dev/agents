// A real chat (the controller over the Dart core with a scripted model) and what stands in for a
// voice around it: a port of agent-web-ui's `tests/helpers/voice-chat.ts`.
import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' hide Json;
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter/foundation.dart' show FlutterError, FlutterExceptionHandler;
import 'package:flutter_test/flutter_test.dart';

import 'fake_controller.dart';
import 'voice_clock.dart';
import 'voice_sound.dart';

typedef Json = Map<String, Object?>;

Future<void> turn() => Future<void>.delayed(Duration.zero);

Future<void> until(bool Function() check, String what) async {
  final end = DateTime.now().add(const Duration(seconds: 20));
  while (!check()) {
    if (DateTime.now().isAfter(end)) fail('timed out waiting for $what');
    await turn();
  }
}

/// One model call: whose it is, and what it was told.
typedef Call = ({String stage, String user, List<String> results});
typedef Reply = ({String? text, ({String name, Json args})? tool});

Reply says(String text) => (text: text, tool: null);
Reply uses(String name, Json args) => (text: null, tool: (name: name, args: args));

/// A model that answers as a function of the call.
class Scripted extends LanguageModel {
  Scripted(this.reply);
  final Reply Function(Call call) reply;
  final calls = <Call>[];
  void Function(Call call)? before;

  @override
  String get provider => 'test';
  @override
  String get modelId => 'scripted';

  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    final system = (options.system ?? '').toLowerCase();
    final call = (
      stage: [
        'replanner',
        'planner',
        'executor',
      ].firstWhere((s) => system.contains('you are the $s'), orElse: () => 'other'),
      user: [
        for (final m in options.messages)
          if (m.role == 'user') m.text,
      ].join('\n'),
      results: [
        for (final m in options.messages)
          for (final part in m.content)
            if (part is ToolResultPart) jsonEncode(part.output.value),
      ],
    );
    calls.add(call);
    before?.call(call);
    final answer = reply(call);
    if (answer.tool case (:final name, :final args)?) {
      yield ToolCallStreamPart(
        toolCallId: 'call-${calls.length}',
        toolName: name,
        inputText: jsonEncode(args),
      );
    } else {
      yield TextDeltaPart(answer.text!);
    }
    yield FinishPart(
      finishReason: answer.tool == null ? 'stop' : 'tool-calls',
      usage: const Usage(inputTokens: 3, outputTokens: 1, totalTokens: 4),
    );
  }
}

const answerText = 'It is done. Anything else?';

/// The goal says what the step does: "write" calls `fs_write`, "mail" `mail__send`, "choose" asks
/// the person; anything else only answers. [writes]: how many times "write" does.
Scripted scripted([String Function(String goal)? answer, int writes = 1]) => Scripted((call) {
  final goal =
      RegExp(r'GOAL:\s*([^\n]*)', caseSensitive: false).firstMatch(call.user)?[1] ?? call.user;
  bool wants(String word) => RegExp('\\b$word\\b').hasMatch(goal);
  switch (call.stage) {
    case 'planner':
      return says(
        jsonEncode({
          'thought': 'Do it.',
          'steps': [
            {'description': goal},
          ],
        }),
      );
    case 'executor':
      if (call.results.length >= (wants('write') ? writes : 1)) return says('Step done.');
      if (wants('write')) return uses('fs_write', {'text': 'notes.md'});
      if (wants('mail')) return uses('mail__send', {'text': 'to Bob'});
      if (wants('choose')) {
        return uses('ask_user', {
          'question': 'Which city?',
          'options': [
            {'label': 'Paris'},
            {'label': 'London'},
          ],
          'allowOther': false,
        });
      }
      return says('Step done.');
    case 'replanner':
      return says(jsonEncode({'decision': 'finish', 'reason': 'done'}));
    default:
      return says(answer?.call(goal) ?? answerText);
  }
});

/// Tools that count their calls; [hold] keeps every call open until [release].
class Kit {
  final ran = <String>[];
  Completer<void>? _gate;
  void hold() => _gate = Completer();
  void release() {
    _gate?.complete();
    _gate = null;
  }

  AgentTool _tool(String name) => defineTool(
    description: 'The tool $name.',
    readOnly: false,
    inputSchema: const {
      'type': 'object',
      'properties': {
        'text': {'type': 'string'},
      },
    },
    execute: (input, _) async {
      ran.add('$name ${(input as Map)['text'] ?? ''}');
      await _gate?.future;
      return 'ok';
    },
  );
  late final Map<String, AgentTool> tools = {
    for (final name in ['fs_write', 'mail__send']) name: _tool(name),
  };
}

var _ids = 0;

class TestChat {
  TestChat._(this.chat, this.kit, this.model, this.memory, this.sessionId);
  final CountingChat chat;
  final Kit kit;
  final Scripted model;
  final MemoryStore memory;
  final String sessionId;

  static Future<TestChat> open({
    String Function(String goal)? answer,
    Object? askUser,
    ToolApprovalMode? mode,
    Scripted? model,
  }) async {
    final kit = Kit();
    final m = model ?? scripted(answer);
    final memory = MemoryStore();
    final id = 'voice-${_ids++}';
    final chat = CountingChat(
      AgentConfig(
        model: m,
        toolMode: 'native',
        tools: kit.tools,
        memory: memory,
        sessionId: id,
        askUser: askUser,
        toolApproval: mode == null ? null : ToolApprovalConfig(mode: mode),
      ),
    );
    addTearDown(chat.dispose);
    await until(() => chat.value.isReady, 'the agent');
    return TestChat._(chat, kit, m, memory, id);
  }

  List<String> get said => [for (final m in chat.value.messages) '${m.role}: ${m.content}'];
  Future<List<String>> remembered() async => [
    for (final m in await memory.load(sessionId)) '${m.role}: ${m.content}',
  ];
  List<String> get users => [
    for (final m in said)
      if (m.startsWith('user: ')) m,
  ];
  List<ApprovalView> get pending => chat.value.pendingApprovals;
}

/// The words a question whether they were for the assistant is about.
String judgedWords(ClosedQuestion question) =>
    jsonDecode(RegExp(r'The new words \(JSON\): (.*)$').firstMatch(question.context)![1]!)
        as String;

/// Counts what is let go of the hold, and answers what the agent would (`Agent.decide`).
class CountingChat extends LocalAgentController {
  CountingChat(super.config);
  var releases = 0;

  /// Every question whether words were for the assistant, and what answers it.
  final judged = <ClosedQuestion>[];

  /// (Null: the agent itself.)
  FutureOr<String?> Function(ClosedQuestion question)? judge = (_) => 'addressed';

  /// Waited for before an answer.
  Future<void>? Function(ClosedQuestion question)? judging;
  @override
  Future<String?> decide(ClosedQuestion question, {AbortSignal? signal, int? timeoutMs}) async {
    judged.add(question);
    // (No await without one: what is asked begins at once.)
    final held = judging?.call(question);
    if (held != null) await held;
    return judge == null
        ? super.decide(question, signal: signal, timeoutMs: timeoutMs)
        : judge!(question);
  }

  /// As an agent on a server answers: it cannot be made to ask.
  var remote = false;
  @override
  void Function()? askAboutWrites() {
    final release = super.askAboutWrites()!;
    if (remote) return null;
    return () {
      releases++;
      release();
    };
  }
}

/// A conversation of a test.
abstract interface class Talking {
  VoiceChat get voice;
}

/// A conversation by the chain over a chat.
class Chained implements Talking {
  Chained(
    AgentController chat, {
    this.call = false,
    bool autopilot = true,
    // Most tests of what waits are of the announcing mode; the default has its own.
    bool announce = true,
    // Barge-in from the first word; the guard of the opening has its own tests.
    num openingGuardMs = 0,
    num announceMs = voiceAnnounceMs,
    String? Function(String name)? toolTitle,
    bool Function(ApprovalView call)? undoable,
    bool reads = true,
    num silenceTimeoutMs = voiceSilenceTimeoutMs,
    num maxDurationMs = voiceMaxDurationMs,
    num goodbyeMs = 10000,
    VoiceChatWords words = const VoiceChatWords(),
    VoiceListenFor listenFor = VoiceListenFor.addressed,
    String? assistantName,
    // One run at a time; the tests of the background tasks ask for them.
    VoiceTasksOptions? tasks,
  }) {
    sound.auto = true;
    voice = VoiceChat(
      chat: chat,
      transport: VoiceChatChain(
        inputs: call
            ? [mic.input, other.input]
            : [
                VoiceInput(
                  detector: mic,
                  record: mic.record,
                  partials: (onWords) => mic.partial = onWords,
                ),
              ],
        transcribe: (recorded, {required lang, required signal}) async {
          await hearing;
          final text = wordsOf(recorded);
          return text == nothing ? '' : text;
        },
        synthesize: (text, {lang, required signal}) async {
          if (broken?.hasMatch(text) ?? false) throw StateError('no voice');
          spoken.add(text);
          return soundOf(text);
        },
        createPlayer: sound.create,
        openingGuardMs: openingGuardMs,
      ),
      now: clock.now,
      setTimer: clock.setTimer,
      autopilot: autopilot,
      announce: announce,
      announceMs: announceMs,
      toolTitle: toolTitle,
      undoable: undoable,
      silenceTimeoutMs: silenceTimeoutMs,
      maxDurationMs: maxDurationMs,
      goodbyeMs: goodbyeMs,
      words: words,
      listenFor: listenFor,
      assistantName: assistantName,
      tasks: tasks,
      approvals: reads
          ? VoiceApprovalOptions(
              read: ({required question, required reply, required signal}) async =>
                  RegExp(r'\byes\b', caseSensitive: false).hasMatch(reply)
                  ? VoiceApprovalVerdict.allow
                  : RegExp(r'\bno\b', caseSensitive: false).hasMatch(reply)
                  ? VoiceApprovalVerdict.deny
                  : VoiceApprovalVerdict.unclear,
            )
          : const VoiceApprovalOptions(),
    );
    addTearDown(voice.dispose);
  }

  /// A second microphone, of somebody else in a call.
  final bool call;
  @override
  late final VoiceChat voice;
  final clock = FakeClock();
  final mic = FakeMic(VoiceSource.owner);
  final other = FakeMic(VoiceSource.other);
  final sound = FakeSound();

  /// Every sentence that was made into sound; those that cannot be; a recognition that waits.
  final spoken = <String>[];
  RegExp? broken;
  Future<void>? hearing;

  VoiceChatSnapshot get now => voice.value;
  String get allSpoken => spoken.join(' ');

  Future<void> _frames(FakeMic who, bool speech, int ms, [void Function()? each]) async {
    for (final f in frames(speech, ms)) {
      await clock.advance(f.ms);
      who.frame(f);
      (who == mic ? other : mic).frame(VoiceFrame(speech: false, ms: f.ms));
      each?.call();
    }
    await settled();
  }

  Future<void> feed(bool speech, int ms) => _frames(mic, speech, ms);

  /// The owner says [words], and falls silent.
  Future<void> say(String words) async {
    await feed(true, 200);
    mic.say(words);
    await feed(true, 400);
    await feed(false, 800);
  }

  /// The other one in the call does.
  Future<void> otherSays(String words) async {
    await _frames(other, true, 200);
    other.say(words);
    await _frames(other, true, 400);
    await _frames(other, false, 800);
  }

  /// [ms] in which the microphone hears nothing, and what is due right away.
  Future<void> tick([int ms = 0]) async {
    await feed(false, ms);
    for (var i = 0; i < 5; i++) {
      await turn();
    }
    await clock.advance(0);
  }

  Future<void> stage(VoiceChatApprovalStage stage) =>
      until(() => now.approval?.stage == stage, '$stage');

  /// The question is over, and an answer counts.
  Future<void> question() => until(() => now.session.approval?.waiting ?? false, 'the question');
}

/// A chat that only notes what it is asked, its snapshot set by the test.
class NotingChat extends FakeController {
  NotingChat([this._over = const {}]);
  Json _over;
  void Function()? onRun;
  bool get listened => hasListeners;
  var takes = true;

  @override
  Json snapshotOf(Json s) => {
    ...super.snapshotOf(s),
    'approvalMode': 'autopilot',
    'sessionId': 'fake',
    ..._over,
  };
  void set(Json next) {
    _over = {..._over, ...next};
    changed();
  }

  @override
  Future<ChatRunResult?> run(
    String goal, {
    String? label,
    List<Json>? attachments,
    List<RunFile>? files,
    Json? context,
    bool byVoice = false,
  }) async {
    calls.add('run $goal');
    onRun?.call();
    return null;
  }

  @override
  bool send(String text, {Json? context}) {
    calls.add('send $text');
    return takes;
  }

  @override
  void approve(String id, {bool remember = false}) => calls.add('approve $id');
  @override
  bool record({String? user, String? assistant, String? note, String? sessionId}) {
    calls.add('record $user | $assistant');
    return true;
  }

  @override
  Future<String?> decide(ClosedQuestion question, {AbortSignal? signal, int? timeoutMs}) async =>
      'addressed';

  @override
  void Function()? askAboutWrites() => () {};

  @override
  void showSpoken(String messageId, String spoken, {String? sessionId}) =>
      calls.add('showSpoken $messageId $spoken $sessionId');
  List<String> of(String what) => [
    for (final c in calls)
      if (c.startsWith(what)) c,
  ];
}

/// A run whose questions have stop phrases among their options; [done] is what came of each.
class StopOptions extends NotingChat {
  StopOptions({bool isRunning = true}) : super({'isReady': true, 'isRunning': isRunning});
  final done = <String>[];
  bool get waits => value.pendingQuestions.isNotEmpty;

  void question(String id) => set({
    'pendingQuestions': [
      {
        'id': id,
        'question': '$id?',
        'options': [
          for (final label in ['Go on', 'Ask me first', 'Stop', 'Cancel']) {'label': label},
        ],
        'multiple': false,
        'allowOther': false,
      },
    ],
  });

  @override
  bool answerQuestion(String id, QuestionAnswer answer) {
    done.add('$id: ${answer is QuestionChoice ? answer.choice.single : answer.toJson()}');
    set({'pendingQuestions': <Json>[]});
    return true;
  }

  @override
  void stop() {
    done.add('stopped');
    set({'isRunning': false, 'pendingQuestions': <Json>[]});
  }
}

Json request(String id, [String name = 'mail__send']) => {
  'id': id,
  'name': name,
  'input': <String, Object?>{},
  'readOnly': false,
  'status': 'pending',
};

/// Keeps what a host's callback threw, until [restore].
class FlutterErrorCatcher {
  FlutterErrorCatcher(List<Object> errors) : _before = FlutterError.onError {
    FlutterError.onError = (details) => errors.add(details.exception);
  }
  final FlutterExceptionHandler? _before;
  void restore() => FlutterError.onError = _before;
}
