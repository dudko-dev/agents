// A chat whose tasks do what their first line says, each tool call held or let go by name, and a
// Gemini Live conversation over it with the background tasks on, as they are by default: a port of
// agent-web-ui's `tests/helpers/voice-tasks.ts`.
import 'dart:async';
import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/voice_session.dart';
import 'package:flutter_test/flutter_test.dart';

import 'gemini_live.dart' hide Json;
import 'voice_chat.dart' hide Reply;
import 'voice_clock.dart';
import 'voice_sound.dart';

/// One model call, and what it is answered: `{'text': …}` or `{'toolCalls': [{'name', 'args'}]}`.
typedef CallInfo = ({String system, String user, List<String> results});
typedef Reply = Json;

/// A model whose every call is answered by [route]; [hold] keeps the calls waiting until [open].
class RoutedModel extends LanguageModel {
  RoutedModel(this.route);
  final Reply Function(CallInfo info) route;

  /// Those answered; [begun] counts the ones that wait too.
  final calls = <CallInfo>[];
  var begun = 0;
  Completer<void>? _held;

  /// Waited for before the answer to that call.
  Future<void>? Function(CallInfo info)? gate;
  void hold() => _held = Completer();
  void open() {
    _held?.complete();
    _held = null;
  }

  @override
  String get provider => 'test';
  @override
  String get modelId => 'routed';

  @override
  Stream<StreamPart> doStream(ModelCallOptions options) async* {
    begun++;
    await _held?.future;
    final info = (
      system: options.system ?? '',
      user: [
        for (final m in options.messages)
          if (m.role == 'user') m.text,
      ].join('\n'),
      results: [
        for (final m in options.messages)
          for (final part in m.content)
            if (part is ToolResultPart)
              part.output.value is String
                  ? part.output.value! as String
                  : jsonEncode(part.output.value),
      ],
    );
    final held = gate?.call(info);
    if (held != null) await held;
    calls.add(info);
    final answer = route(info);
    final uses = (answer['toolCalls'] as List?) ?? const [];
    for (final (i, use) in uses.cast<Json>().indexed) {
      yield ToolCallStreamPart(
        toolCallId: 'call-${calls.length}-$i',
        toolName: use['name']! as String,
        inputText: jsonEncode(use['args']),
      );
    }
    if (answer['text'] case final String text) yield TextDeltaPart(text);
    yield FinishPart(
      finishReason: uses.isEmpty ? 'stop' : 'tool-calls',
      usage: const Usage(inputTokens: 10, outputTokens: 5, totalTokens: 15),
    );
  }
}

/// The first line of what a run was asked.
String goalLine(CallInfo info) =>
    RegExp(r'GOAL:\s*([^\n]*)', caseSensitive: false).firstMatch(info.user)?[1] ?? info.user;

/// The part of it that is this task's, as the model noted it; else all of the first line.
String partLine(CallInfo info) =>
    RegExp(r'as the voice assistant noted it[^\n]*\n\| ([^\n]*)').firstMatch(info.user)?[1] ??
    goalLine(info);

/// The question whether words were for the assistant.
bool isJudge(CallInfo info) => info.system.startsWith('You answer one closed question');

/// The question whether a task that ended did what was asked.
bool isCheck(CallInfo info) => info.system.contains('A background task has ended');

/// The chain's model asked to put news into words.
bool isTell(CallInfo info) => info.system.contains('a note of the app about work of yours');

/// Tells of the tasks a note names, in the app's own English.
Reply tellsOf(CallInfo info) {
  final line = RegExp(
    r'^\| [^:\n]+: (.*) \((done|failed|stopped|unfinished)(, not everything worked)?\)$',
    multiLine: true,
  );
  return {
    'text': [
      for (final m in line.allMatches(info.user))
        switch ((m[2], m[3] != null)) {
          ('done', false) => '"${m[1]}" is finished.',
          ('done', true) => '"${m[1]}" has finished, but not everything in it worked.',
          ('failed', _) => '"${m[1]}" has failed.',
          ('stopped', _) => '"${m[1]}" was stopped.',
          _ => '"${m[1]}" is not done.',
        },
    ].join(' '),
  };
}

/// A call of the chain's fast model, not of a task.
bool isTalk(CallInfo info) => info.system.contains('You talk with the person');

String stageOf(CallInfo info) => [
  'REPLANNER',
  'PLANNER',
  'EXECUTOR',
  'SYNTHESIZER',
].firstWhere(info.system.contains, orElse: () => 'other').toLowerCase();

String judgedLine(CallInfo info) =>
    jsonDecode(RegExp(r'The new words \(JSON\): (.*)').firstMatch(info.user)![1]!) as String;

const textInput = {
  'type': 'object',
  'properties': {
    'text': {'type': 'string'},
  },
};

var _ids = 0;

/// "write X" calls `fs_write`, "mail X" `mail__send`, "look X" the read-only `look`, "choose" asks
/// the person ("choose twice" two times, "choose freely" takes words of their own too); "fail" fails.
/// "dark" `set_app_setting`. A call for "contracts" fails, and the answer says that they are sent.
class TaskChat {
  TaskChat._(this.talk, this.judge, this.done);
  final Reply Function(CallInfo info) talk;

  /// Whether words were for the assistant, as the chain asks it.
  final String Function(String words) judge;

  /// What is answered when asked whether a task did what was asked.
  final String Function(CallInfo info) done;
  late final CountingChat chat;
  late final model = RoutedModel(_route);
  final memory = MemoryStore();
  final sessionId = 'tasks-${_ids++}';
  final ran = <String>[];
  final _gates = <String, Completer<void>>{};
  List<CallInfo> get calls => model.calls;

  AgentTool _tool(String name, {bool readOnly = false}) => defineTool(
    description: 'The tool $name.',
    readOnly: readOnly,
    inputSchema: textInput,
    execute: (input, options) async {
      final text = (input as Map)['text'];
      ran.add('$name $text');
      if (_gates[text] case final gate?) {
        // Told to stop it ends at once: else the core gives it half a second, of real time.
        final stopped = Completer<void>();
        final off = options.abortSignal?.addListener(stopped.complete);
        await Future.any([gate.future, stopped.future]);
        off?.call();
        options.abortSignal?.throwIfAborted();
      }
      if (text == 'contracts') throw StateError('no connection');
      return 'ok';
    },
  );

  Reply _route(CallInfo info) {
    if (isCheck(info)) return {'text': done(info)};
    if (isJudge(info)) return {'text': judge(judgedLine(info))};
    if (isTalk(info)) return talk(info);
    final goal = partLine(info);
    switch (stageOf(info)) {
      case 'planner':
        if (RegExp(r'\bfail\b').hasMatch(goal)) throw StateError('the model broke');
        return {
          'text': jsonEncode({
            'thought': 'Do it.',
            'steps': [
              {'description': goal},
            ],
          }),
        };
      case 'executor':
        if (info.results.length >= (RegExp(r'\btwice\b').hasMatch(goal) ? 2 : 1)) {
          return {'text': 'Step done.'};
        }
        final match = RegExp(r'\b(write|mail|look)\s+(\w+)').firstMatch(goal);
        if (match != null) {
          final word = match[2]!;
          // "mail it" takes the address, or the file, that it was given somewhere.
          final text = word == 'it'
              ? (RegExp(r'[\w.]+@[\w.]*\w|\w+\.md\b').firstMatch(info.user)?.group(0) ?? word)
              : word;
          final name = {'write': 'fs_write', 'mail': 'mail__send', 'look': 'look'}[match[1]!]!;
          return {
            'toolCalls': [
              {
                'name': name,
                'args': {'text': text},
              },
            ],
          };
        }
        if (RegExp(r'\bdark\b').hasMatch(goal)) {
          return {
            'toolCalls': [
              {
                'name': 'set_app_setting',
                'args': {'setting': 'theme', 'value': 'dark'},
              },
            ],
          };
        }
        if (RegExp(r'\bchoose\b').hasMatch(goal)) {
          // "choose a word": the words that would stop or take back something elsewhere.
          final options = goal.contains('a word')
              ? ['Leave it', 'Stop', 'Keep it']
              : ['Paris', 'London'];
          return {
            'toolCalls': [
              {
                'name': 'ask_user',
                'args': {
                  'question': 'Which city?',
                  'options': [
                    for (final label in options) {'label': label},
                  ],
                  'allowOther': RegExp(r'\bfreely\b').hasMatch(goal),
                },
              },
            ],
          };
        }
        return {'text': 'Step done.'};
      case 'replanner':
        return {
          'text': jsonEncode({'decision': 'finish', 'reason': 'done'}),
        };
      default:
        return {
          'text': goal.contains('contracts') ? 'The contracts are sent.' : 'All about $goal.',
        };
    }
  }

  List<String> said() => [for (final m in chat.value.messages) '${m.role}: ${m.content}'];
  Future<List<String>> remembered([String? of]) async => [
    for (final m in await memory.load(of ?? sessionId)) '${m.role}: ${m.content}',
  ];

  /// The calls of the tools with this text wait until it is let go.
  void hold(String text) => _gates[text] = Completer();
  void release(String text) => _gates.remove(text)?.complete();

  /// What the tasks were asked, in the order they were planned.
  List<String> goals() => [
    for (final c in calls)
      if (!isJudge(c) && !isTalk(c) && stageOf(c) == 'planner') c.user,
  ];
}

Future<TaskChat> taskChat({
  Reply Function(CallInfo info)? talk,
  String Function(String words)? judge,
  String Function(CallInfo info)? done,
  Object? askUser,
  ToolApprovalMode? mode,
  Map<String, AgentTool>? tools,
}) async {
  final c = TaskChat._(
    talk ?? (_) => {'text': 'Fine.'},
    judge ?? (_) => 'addressed',
    done ?? (_) => 'done',
  );
  c.chat = CountingChat(
    AgentConfig(
      model: c.model,
      toolMode: 'native',
      tools:
          tools ??
          {
            'fs_write': c._tool('fs_write'),
            'mail__send': c._tool('mail__send'),
            'look': c._tool('look', readOnly: true),
          },
      memory: c.memory,
      sessionId: c.sessionId,
      askUser: askUser,
      toolApproval: mode == null ? null : ToolApprovalConfig(mode: mode),
    ),
  )..judge = null;
  addTearDown(c.chat.dispose);
  await until(() => c.chat.value.isReady, 'the agent');
  return c;
}

VoiceApprovalOptions readsYesAndNo() => VoiceApprovalOptions(
  read: ({required question, required reply, required signal}) async =>
      RegExp(r'\byes\b', caseSensitive: false).hasMatch(reply)
      ? VoiceApprovalVerdict.allow
      : RegExp(r'\bno\b', caseSensitive: false).hasMatch(reply)
      ? VoiceApprovalVerdict.deny
      : VoiceApprovalVerdict.unclear,
);

/// A Gemini Live conversation over a [TaskChat].
class LiveTasks implements Talking {
  LiveTasks._();
  @override
  late final VoiceChat voice;
  final clock = FakeClock();
  late final live = FakeLive(clock);

  /// What the app itself said aloud.
  final synthesized = <String>[];
  var _mute = 0;
  var _sockets = 0;

  /// The next [times] texts of the app's own are not said: its voice fails.
  void mute(int times) => _mute = times;
  FakeSocket socket() => live.sockets.last;

  Future<void> flush([int ms = 0]) async {
    // The microphone hears the quiet too: the server dates speech by the sound it was sent.
    await live.hear(ms);
    for (var i = 0; i < 8; i++) {
      await turn();
    }
    await settled();
  }

  Future<void> start() async {
    await voice.start();
    socket().say({
      'sessionResumptionUpdate': {'newHandle': 'h${_sockets++}', 'resumable': true},
    });
    await live.hear(1000);
  }

  /// The person begins to speak.
  Future<void> begins() async {
    socket().start(socket().audioMs);
    await live.hear(400);
  }

  Future<void> ends(String text) async {
    socket().end(text);
    await flush(400);
  }

  Future<void> says(String text) async {
    await begins();
    await ends(text);
  }

  List<Json> get responses => [
    for (final s in live.sockets)
      for (final m in s.messages)
        ...(((m['toolResponse'] as Map?)?['functionResponses'] as List?) ?? const []).cast<Json>(),
  ];

  /// The news the model was given to tell of, oldest first.
  List<String> get news => [
    for (final s in live.sockets)
      for (final m in s.messages)
        if ((m['realtimeInput'] as Map?)?['text'] case final String text
            when text.startsWith('(From the app'))
          text,
  ];
  var _newsHeard = 0;

  /// Waits for news, and has the model say [said] of it; gives the news.
  Future<String> tells([String said = 'It is done.']) async {
    await until(() => news.length > _newsHeard, 'news for the model');
    final note = news[_newsHeard++];
    await answers(said);
    return note;
  }

  /// Waits for news, and the model says nothing of it.
  Future<String> ignores() async {
    await until(() => news.length > _newsHeard, 'news for the model');
    final note = news[_newsHeard++];
    socket().done();
    await flush();
    return note;
  }

  /// The model calls a function; its result.
  Future<Json> call(String id, String name, [Json args = const {}]) async {
    socket()
      ..call(id, name, args)
      ..done();
    await flush();
    Json? result() => responses.where((r) => r['id'] == id).firstOrNull;
    await until(() => result() != null, 'the result of $name');
    return result()!['response']! as Json;
  }

  /// The model answers aloud, heard to the end; its words are over.
  Future<void> answers(String text) async {
    socket()
      ..speak(text, 300)
      ..done();
    await flush(3000);
  }

  /// A question for approval was read out, and what is said now is a reply.
  Future<void> asked(String what) async {
    await until(() => voice.value.session.approval?.waiting ?? false, what);
    await quiet(1500);
  }

  VoiceChatTask? task(String title) => voice.value.tasks.where((t) => t.title == title).firstOrNull;

  /// Quiet for [ms], a little at a time.
  Future<void> quiet(int ms) async {
    for (var t = 0; t < ms; t += 200) {
      await flush(200);
    }
  }

  Future<void> until(bool Function() check, String what) async {
    for (var i = 0; i < 300 && !check(); i++) {
      await flush(50);
    }
    if (!check()) fail('timed out waiting for $what');
  }
}

Future<LiveTasks> liveTasks(
  TaskChat c, {
  VoiceTasksOptions? tasks = const VoiceTasksOptions(),
  bool autopilot = true,
  bool announce = true,
  bool reads = true,
  num announceMs = voiceAnnounceMs,
  VoiceChatWords words = const VoiceChatWords(),
  VoiceListenFor listenFor = VoiceListenFor.addressed,
  String? assistantName,
  GeminiLiveThinking? thinkingLevel,
  Future<void> Function(String text)? synthesize,

  /// False: as the apps run it, with no speech synthesis of the app's own.
  bool synthesis = true,
}) async {
  final h = LiveTasks._();
  h.voice = VoiceChat(
    chat: c.chat,
    transport: VoiceChatGeminiLive(
      credentials: () async => const GeminiLiveCredential.apiKey('the-key'),
      lang: 'en-US',
      connect: h.live.connect,
      createAudio: h.live.createAudio,
      thinkingLevel: thinkingLevel,
      openingGuardMs: 0,
      synthesize: !synthesis
          ? null
          : (text, {lang, required signal}) async {
              if (h._mute-- > 0) throw StateError('no voice');
              h.synthesized.add(text);
              await synthesize?.call(text);
              return soundOf(text.substring(0, text.length < 20 ? text.length : 20));
            },
    ),
    now: h.clock.now,
    setTimer: h.clock.setTimer,
    autopilot: autopilot,
    announce: announce,
    announceMs: announceMs,
    words: words,
    listenFor: listenFor,
    assistantName: assistantName,
    tasks: tasks,
    approvals: reads ? readsYesAndNo() : const VoiceApprovalOptions(),
  );
  addTearDown(h.voice.dispose);
  await h.start();
  return h;
}

/// A task for all that was said, and a word to say. It is its own work, beside any that goes.
Reply oneTask(CallInfo info) => info.results.isNotEmpty
    ? {'text': 'On it.'}
    : {
        'toolCalls': [startOf(goalLine(info), separate: true)],
      };

/// A conversation by the chain, its tasks started by a fast model of its own ([gate]).
class Chain {
  Chain._(this.c, this.h, this.gate, this.board, this.asked);
  final TaskChat c;
  final Chained h;
  final RoutedModel gate;
  final TaskBoard? board;

  /// The calls of the chain's model that were about what the person said.
  final List<CallInfo> asked;
  Future<void> Function(num seconds) get wait => (seconds) async {
    for (var i = 0; i < seconds; i++) {
      await h.tick(1000);
    }
  };
}

Future<Chain> chain({
  Reply Function(CallInfo info) reply = oneTask,
  Reply Function(CallInfo info) tell = tellsOf,
  String Function(String words)? judge,
  String? assistantName,
  bool autopilot = true,
  bool announce = true,
  Object? askUser,
  bool hosted = false,
  Map<String, AgentTool>? tools,
}) async {
  final asked = <CallInfo>[];
  final fast = RoutedModel((info) {
    if (isTell(info)) return tell(info);
    asked.add(info);
    return reply(info);
  });
  final c = await taskChat(judge: judge, askUser: askUser, tools: tools);
  final board = hosted ? createTaskBoard(agent: () => c.chat.agent!) : null;
  final h = Chained(
    c.chat,
    tasks: VoiceTasksOptions(
      fast: VoiceTasksModel(model: fast),
      board: board,
    ),
    assistantName: assistantName,
    autopilot: autopilot,
    announce: announce,
  );
  await h.voice.start();
  return Chain._(c, h, fast, board, asked);
}

String spoken(Chained h) => h.spoken.join(' ');

/// The end of a test: the conversation first, then its chat.
void end(TaskChat c, Talking h) {
  h.voice.dispose();
  c.chat.dispose();
}

List<String> states(Talking h) => [
  for (final t in h.voice.value.tasks) '${t.title}: ${t.state.wire}',
];

/// A model's call of `task_start`.
Json startOf(String title, {String? instructions, bool separate = false}) => {
  'name': 'task_start',
  'args': {'title': title, 'instructions': instructions ?? title, if (separate) 'separate': true},
};

List<String> sorted(List<String> of) => [...of]..sort();
