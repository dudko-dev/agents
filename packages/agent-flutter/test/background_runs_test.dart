// `backgroundRuns`: a chat goes on answering after another one is opened. Over a real core with a
// model in the process: each chat keeps its own transcript, consent, questions and words; the
// limits refuse; a deleted chat stays deleted; the chats answered unseen reach the saver, which
// writes them over the real SQLite backend.

import 'dart:async';
import 'dart:developer';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:dudko_agent_flutter/src/store/chat_saver.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/gated_controller.dart';
import 'helpers/mcp_servers.dart';
import 'helpers/sqlite_backend.dart';
import 'helpers/tagged_model.dart';

Future<void> _until(bool Function() ok, String what) async {
  final end = DateTime.now().add(const Duration(seconds: 20));
  while (!ok()) {
    if (DateTime.now().isAfter(end)) fail('timed out waiting for $what');
    await Future<void>.delayed(const Duration(milliseconds: 2));
  }
}

Future<void> _breathe([int rounds = 40]) async {
  for (var i = 0; i < rounds; i++) {
    await Future<void>.delayed(Duration.zero);
  }
}

AgentConfig _config(
  LanguageModel model,
  HeldNotes note, {
  ToolApprovalMode mode = ToolApprovalMode.autopilot,
  bool askUser = false,
  ContextStore? memory,
  SubagentsConfig? subagents,
  bool? learning,
}) => AgentConfig(
  model: model,
  planning: false,
  // (What streams is the synthesizer's: a message sent meanwhile comes too late for its run.)
  synthesize: model is TaggedModel && model.streamed,
  logLevel: 'silent',
  tools: {'save_note': note.tool},
  toolApproval: ToolApprovalConfig(mode: mode),
  askUser: askUser ? true : null,
  memory: memory,
  subagents: subagents,
  learning: learning,
);

Future<void> _ready(LocalAgentController c) => _until(() => c.value.isReady, 'the agent');

/// A controller, ready, disposed of when the test ends.
Future<LocalAgentController> _chats(
  AgentConfig config, {
  BackgroundRuns? backgroundRuns = const BackgroundRuns(),
  bool followUp = true,
  void Function(AgentRunInfo run)? onRunEnd,
}) async {
  final c = LocalAgentController(
    config,
    backgroundRuns: backgroundRuns,
    followUp: followUp,
    onRunEnd: onRunEnd,
  );
  addTearDown(c.dispose);
  await _ready(c);
  return c;
}

/// Open the chat [id], new or as its host stored it.
void _open(AgentController c, String id) => c.loadChat(id, messages: const []);

/// Open the chat [id] and ask it `[id]`.
Future<ChatRunResult?> _ask(AgentController c, String id, [String? goal]) {
  _open(c, id);
  return c.run(goal ?? '[$id] go');
}

List<String> _said(AgentSnapshot s) => [for (final m in s.messages) m.content];

String? _lastAnswer(AgentSnapshot s) =>
    s.messages.where((m) => m.role == 'assistant').lastOrNull?.content;

List<String> _approvals(AgentController c) => [for (final a in c.value.pendingApprovals) a.id];

/// What a follower of the hidden chats was told.
class _Follower implements HiddenChatFollower {
  _Follower(AgentController c) {
    off = c.followHiddenChats(this);
  }
  late final void Function() off;
  final views = <String, AgentSnapshot>{};
  final told = <AgentSnapshot>[];
  final released = <String>[];

  @override
  void update(AgentSnapshot view) {
    views[view.sessionId] = view;
    told.add(view);
  }

  @override
  void release(String id) => released.add(id);
}

/// A saver wired as `AgentChat` wires it.
class _Host {
  _Host(this.c, this.store) {
    saver = ChatSaver(screen: () => c.value, history: store, failed: (e, _) => errors.add(e));
    saver.start();
    unfollow = c.followHiddenChats(saver);
    c.addListener(_changed);
    addTearDown(() {
      unfollow();
      c.removeListener(_changed);
      saver.stop();
      expect(errors, isEmpty);
    });
  }

  final AgentController c;
  final PortChatStore store;
  late final ChatSaver saver;
  late final void Function() unfollow;
  final errors = <Object>[];
  var _reading = false;

  void _changed() {
    if (!_reading) saver.update();
  }

  /// The person goes to another chat.
  Future<void> open(String id) async {
    if (id != c.value.sessionId) unawaited(saver.leave());
    await idle();
    final record = await store.get(id);
    _reading = true;
    c.loadChat(id, messages: record?.messages ?? const []);
    _reading = false;
    c.value.isRunning ? saver.update() : saver.read();
  }

  /// The writes asked for are over.
  Future<void> idle() async {
    for (var round = 0; round < 3; round++) {
      for (final id in [...saver.kept]) {
        await saver.waited(id);
      }
      await _breathe();
    }
  }

  Future<List<Object?>?> stored(String id) async =>
      (await store.get(id))?.messages.map((m) => m['content']).toList();
}

PortChatStore _store() {
  final backend = SqliteBackend.open();
  addTearDown(backend.dispose);
  return PortChatStore(backend);
}

/// Wait until the collector has been round: what nothing holds is gone.
Future<void> _collect() async {
  final from = reachabilityBarrier;
  final garbage = <List<int>>[];
  while (reachabilityBarrier < from + 3) {
    garbage.add(List<int>.filled(100000, 0));
    if (garbage.length > 10) garbage.removeAt(0);
    await Future<void>.delayed(Duration.zero);
  }
}

Future<MemoryStore> _longMemory(String id) async {
  final memory = MemoryStore();
  for (var i = 0; i < 12; i++) {
    await memory.append(
      id,
      StoredMessage(role: i.isOdd ? 'assistant' : 'user', content: 'turn $i ${'word ' * 200}'),
    );
  }
  return memory;
}

const _appCall = AppToolCallRequest(
  tool: 'demo__remove_trip',
  toolName: 'remove_trip',
  server: 'demo',
  resourceUri: 'ui://demo/board.html',
  input: <String, Object?>{},
  readOnly: false,
);

const _sampling = <String, Object?>{
  'messages': [
    {
      'role': 'user',
      'content': {'type': 'text', 'text': 'Suggest.'},
    },
  ],
  'maxTokens': 50,
};

void main() {
  group('off', () {
    test('leaving a chat stops its run and nothing is marked', () async {
      final note = HeldNotes();
      final c = await _chats(_config(TaggedModel(), note), backgroundRuns: null);
      final followed = _Follower(c);
      note.hold('a');
      final run = _ask(c, 'a');
      await _until(() => note.written.contains('a'), 'the held call');
      _open(c, 'b');
      expect(c.value.chats, isEmpty);
      expect(c.value.toJson(), isNot(contains('chats')));
      expect(await c.run('[b] meanwhile'), isNull, reason: 'one run at a time, winding down');
      expect(c.runRefusal(), isNull, reason: 'and that is not a limit');
      expect(_Follower(c).told, isEmpty);
      note.release('a');
      expect((await run)?.stopped, isTrue);
      expect(c.value.chats, isEmpty);
      expect(_said(c.value), isEmpty);
      expect(followed.told, isEmpty);
      expect(followed.released, isEmpty);
    });

    test('a mode chosen is the agent\'s for every run', () async {
      final note = HeldNotes();
      final c = await _chats(
        _config(TaggedModel(), note, mode: ToolApprovalMode.askWrites),
        backgroundRuns: null,
      );
      final run = _ask(c, 'wa');
      await _until(() => _approvals(c).length == 1, 'it asks');
      note.hold('wa');
      c.approve(_approvals(c).single);
      await _until(() => note.written.contains('wa'), 'the first write');
      c.setApprovalMode('autopilot');
      note.release('wa');
      await run;
      expect(note.written, ['wa', 'wa+']);
    });
  });

  group('a chat goes on', () {
    test('answering after another is opened, silently', () async {
      final note = HeldNotes();
      final c = await _chats(_config(TaggedModel(), note));
      note.hold('a');
      final run = _ask(c, 'a');
      await _until(() => note.written.contains('a'), 'the held call');
      _open(c, 'b');
      final b = c.value;
      expect((b.sessionId, b.isRunning, b.isReady), ('b', false, true));
      expect(b.messages, isEmpty);
      expect(b.chats, {'a': ChatActivity.working});
      var heard = 0;
      c.addListener(() => heard++);
      note.release('a');
      expect((await run)?.stopped, isFalse, reason: 'it was not stopped');
      expect(heard, 1, reason: 'of all it did while hidden, only the change of its mark');
      expect(c.value.chats, {'a': ChatActivity.unseen});
      expect(c.value.messages, isEmpty, reason: 'nothing of it in the chat shown');
      // Over: the host's stored copy is what is left of it.
      c.loadChat(
        'a',
        messages: [
          {'id': 'm', 'role': 'user', 'content': 'stored'},
        ],
      );
      expect(_said(c.value), ['stored']);
      expect(c.value.chats, isEmpty, reason: 'seen');
    });

    test('returning shows all of its answer, which streams on', () async {
      final model = TaggedModel(streamed: true);
      final c = await _chats(_config(model, HeldNotes()));
      final run = _ask(c, 'a');
      await _until(() => model.writing('a'), 'the answer');
      model.push('a', 'one ');
      await _until(() => _lastAnswer(c.value) == 'one ', 'the first part');
      _open(c, 'b');
      model.push('a', 'two ');
      await _breathe();
      // What the host stored of it is older: it is not loaded over the run.
      c.loadChat(
        'a',
        messages: [
          {'id': 'm', 'role': 'user', 'content': 'stale'},
        ],
      );
      expect(_said(c.value), ['[a] go', 'one two ']);
      expect(c.value.isRunning, isTrue);
      expect(c.value.chats, isEmpty);
      // Loading the chat already shown changes nothing either.
      _open(c, 'a');
      expect(_said(c.value), ['[a] go', 'one two ']);
      model.push('a', 'three');
      await _until(() => _lastAnswer(c.value) == 'one two three', 'it streams on');
      model.end('a');
      await run;
      expect(c.value.isReady, isTrue);
    });

    test('a new config is for new runs: a hidden one ends on the agent it started with', () async {
      final before = TaggedModel(streamed: true);
      final after = TaggedModel();
      final c = await _chats(_config(before, HeldNotes()));
      final run = _ask(c, 'a');
      await _until(() => before.writing('a'), 'the answer');
      _open(c, 'b');
      c.update(_config(after, HeldNotes()));
      await _ready(c);
      await _ask(c, 'b');
      expect(after.asked, contains('b'));
      expect(before.asked, isNot(contains('b')));
      before.push('a', 'on the old one');
      before.end('a');
      expect((await run)?.stopped, isFalse);
      expect(after.asked, isNot(contains('a')));
    });

    test('two chats answered at once never mix', () async {
      final model = TaggedModel(streamed: true);
      final c = await _chats(_config(model, HeldNotes()));
      final followed = _Follower(c);
      final runA = _ask(c, 'a');
      await _until(() => model.writing('a'), 'the answer of a');
      final runB = _ask(c, 'b');
      await _until(() => model.writing('b'), 'the answer of b');
      for (final part in ['1', '2', '3']) {
        model.push('a', 'a$part.');
        model.push('b', 'b$part.');
        await _breathe(5);
      }
      model.end('a');
      await runA;
      model.end('b');
      await runB;
      expect(_said(c.value), ['[b] go', 'b1.b2.b3.']);
      final a = followed.views['a']!;
      expect(_said(a), ['[a] go', 'a1.a2.a3.']);
      expect(a.isRunning, isFalse);
      expect(followed.released, ['a'], reason: 'over: not held any more');
      // Told of changes only.
      final told = [
        for (final view in followed.told)
          if (view.sessionId == 'a') view,
      ];
      for (var i = 1; i < told.length; i++) {
        final (before, after) = (told[i - 1], told[i]);
        expect(
          identical(before.json['messages'], after.json['messages']) &&
              identical(before.json['totalUsage'], after.json['totalUsage']) &&
              before.isRunning == after.isRunning &&
              before.json['sessionBusy'] == after.json['sessionBusy'] &&
              before.json['runMessageId'] == after.json['runMessageId'],
          isFalse,
          reason: 'told the same twice, at $i of ${told.length}',
        );
      }
    });

    test('the marks say what each hidden chat is at', () async {
      final note = HeldNotes();
      final c = await _chats(_config(TaggedModel(), note, mode: ToolApprovalMode.askWrites));
      final marks = <ChatActivity?>[];
      note.hold('a');
      final run = _ask(c, 'a');
      c.addListener(() {
        final mark = c.value.chats['a'];
        if (marks.isEmpty || mark != marks.last) marks.add(mark);
      });
      _open(c, 'b');
      await _until(() => c.value.chats['a'] == ChatActivity.waiting, 'it waits for the person');
      expect(c.value.pendingApprovals, isEmpty, reason: 'its request is not shown elsewhere');
      _open(c, 'a');
      expect(c.value.pendingApprovals, hasLength(1));
      expect(c.value.chats['a'], isNull, reason: 'the shown chat has no mark');
      c.approve(_approvals(c).single);
      await _until(() => note.written.contains('a'), 'the allowed call');
      _open(c, 'b');
      expect(c.value.chats['a'], ChatActivity.working);
      note.release('a');
      await run;
      expect(c.value.chats['a'], ChatActivity.unseen);
      _open(c, 'a');
      expect(c.value.chats, isEmpty);
      expect(marks, [
        ChatActivity.working,
        ChatActivity.waiting,
        null,
        ChatActivity.working,
        ChatActivity.unseen,
        null,
      ]);
    });

    test('a hidden run that fails is marked so, its error its own', () async {
      final c = await _chats(_config(TaggedModel(), HeldNotes()));
      final run = _ask(c, 'f');
      _open(c, 'b');
      expect(c.value.chats, {'f': ChatActivity.working});
      await run;
      expect(c.value.chats, {'f': ChatActivity.failed});
      expect(c.value.error, isNull);
      expect(_said(c.value), isEmpty);
      _open(c, 'f');
      expect(c.value.chats, isEmpty);
    });
  });

  group('one chat\'s consent and questions stay its own', () {
    test('a run\'s end leaves another chat\'s consent waiting, each approves its own', () async {
      final note = HeldNotes();
      final c = await _chats(_config(TaggedModel(), note, mode: ToolApprovalMode.askWrites));
      final runA = _ask(c, 'a');
      await _until(() => _approvals(c).length == 1, 'a asks');
      final askedA = _approvals(c).single;
      final runB = _ask(c, 'b');
      await _until(() => _approvals(c).length == 1, 'b asks');
      final askedB = _approvals(c).single;
      expect(askedB, isNot(askedA), reason: 'b shows its own request only');
      c.approve(askedB);
      await runB;
      expect(note.written, ['b']);
      expect(c.value.chats, {
        'a': ChatActivity.waiting,
      }, reason: 'b\'s end answered nothing of a\'s');
      _open(c, 'a');
      expect(_approvals(c), [askedA]);
      c.approve(askedA);
      await runA;
      expect(note.written, ['b', 'a']);
    });

    test('a question waits in its own chat, and another chat\'s run does not touch it', () async {
      final model = TaggedModel();
      final c = await _chats(_config(model, HeldNotes(), askUser: true));
      // Left before it asks.
      final runA = _ask(c, 'qa');
      _open(c, 'b');
      await _until(() => c.value.chats['qa'] == ChatActivity.waiting, 'a asks, unseen');
      expect(c.value.pendingQuestions, isEmpty, reason: 'not shown in another chat');
      _open(c, 'qa');
      final asked = c.value.pendingQuestions.single;
      final runB = _ask(c, 'b');
      expect(c.value.pendingQuestions, isEmpty);
      await runB;
      expect(c.value.chats, {'qa': ChatActivity.waiting});
      // Its own question only, in the chat that asks too.
      final runC = _ask(c, 'qc');
      await _until(() => c.value.pendingQuestions.length == 1, 'c asks');
      expect(c.value.pendingQuestions.single.question, 'Which, qc?');
      c.stop();
      await runC;
      _open(c, 'qa');
      expect(
        [for (final q in c.value.pendingQuestions) q.question],
        ['Which, qa?'],
        reason: 'c\'s stop declined nothing of a\'s',
      );
      expect(c.answerQuestion(asked.id, const QuestionChoice(['y'])), isTrue);
      expect((await runA)?.stopped, isFalse);
      expect(model.results.join(), contains('y'));
    });

    test('a helper\'s consent waits in its run\'s chat too', () async {
      final note = HeldNotes();
      final c = await _chats(
        _config(
          TaggedModel(),
          note,
          mode: ToolApprovalMode.askWrites,
          subagents: const SubagentsConfig(dynamic: true),
        ),
      );
      final run = _ask(c, 'h');
      _open(c, 'b');
      await _until(() => c.value.chats['h'] == ChatActivity.waiting, 'the helper asks');
      expect(c.value.pendingApprovals, isEmpty);
      _open(c, 'h');
      final asked = c.value.pendingApprovals.single;
      expect(asked.name, 'save_note');
      // By its id it can be answered from anywhere.
      _open(c, 'b');
      c.approve(asked.id);
      await run;
      expect(note.written, ['helped']);
    });

    test('a server\'s question marks its chat waiting, and is that chat\'s to answer', () async {
      final mcp = await LocalMcp.start({'elicitationTools': true});
      addTearDown(mcp.close);
      final servers = McpServers(
        vault: MemoryVaultForTests(),
        redirectUrl: 'dudkoagent://oauth/callback',
      );
      addTearDown(servers.dispose);
      await servers.add(McpServerSpec(name: 'local', url: mcp.url));
      final c = await _chats(servers.applyTo(_config(TaggedModel(), HeldNotes())));
      final run = _ask(c, 'e');
      _open(c, 'b');
      await _until(() => c.value.chats['e'] == ChatActivity.waiting, 'the server asks');
      await _until(() => servers.pendingElicitations.isNotEmpty, 'the question in the queue');
      final asked = servers.pendingElicitations.single;
      expect(c.asksShownChat(asked.id), isFalse, reason: 'not the chat shown to answer');
      expect(c.value.json['elicitations'] ?? const [], isEmpty);
      _open(c, 'e');
      expect(c.asksShownChat(asked.id), isTrue);
      expect((c.value.json['elicitations']! as List).single, containsPair('id', asked.id));
      servers.answerElicitation(asked.id, const McpElicitationResult.decline());
      expect((await run)?.stopped, isFalse);
    });

    test('an app\'s consent answered from another chat settles in its own', () async {
      final note = HeldNotes();
      final c = await _chats(_config(TaggedModel(), note, mode: ToolApprovalMode.askWrites));
      final run = _ask(c, 'a');
      await _until(() => _approvals(c).length == 1, 'a asks');
      final own = _approvals(c).single;
      final app = c.approveAppToolCall(_appCall);
      await _until(() => _approvals(c).length == 2, 'the app asks');
      final asked = _approvals(c).firstWhere((id) => id != own);
      _open(c, 'b');
      c.approve(asked);
      await app;
      _open(c, 'a');
      expect(_approvals(c), [own]);
      c.stop();
      await run;
    });

    test('a run\'s end leaves an app\'s request waiting', () async {
      final note = HeldNotes();
      final c = await _chats(_config(TaggedModel(), note, mode: ToolApprovalMode.askWrites));
      final app = c.approveAppToolCall(_appCall);
      var allowed = false;
      unawaited(app.then((_) => allowed = true));
      await _until(() => _approvals(c).length == 1, 'the app asks');
      final asked = _approvals(c).single;
      final run = c.run('[a] go');
      await _until(() => _approvals(c).length == 2, 'the run asks');
      c.stop();
      await run;
      c.approve(asked);
      await app;
      expect(allowed, isTrue);
    });

    test('an app\'s call with no run is judged by the mode chosen last', () async {
      final c = await _chats(_config(TaggedModel(), HeldNotes(), mode: ToolApprovalMode.askWrites));
      c.setApprovalMode('autopilot');
      await c.approveAppToolCall(_appCall).timeout(const Duration(seconds: 5));
      expect(c.value.pendingApprovals, isEmpty);
    });
  });

  group('stop, steering, words owed', () {
    test('stop ends the shown chat\'s run; stopAll ends every chat\'s', () async {
      final note = HeldNotes();
      final c = await _chats(_config(TaggedModel(), note));
      for (final id in ['a', 'b', 'c']) {
        note.hold(id);
      }
      final runA = _ask(c, 'a');
      await _until(() => note.written.contains('a'), 'a\'s call');
      final runB = _ask(c, 'b');
      await _until(() => note.written.contains('b'), 'b\'s call');
      c.stop();
      note.release('b');
      expect((await runB)?.stopped, isTrue);
      expect(c.value.chats, {'a': ChatActivity.working}, reason: 'a goes on');
      final runC = _ask(c, 'c');
      await _until(() => note.written.contains('c'), 'c\'s call');
      _open(c, 'elsewhere');
      c.stopAll();
      note.releaseAll();
      expect([(await runA)?.stopped, (await runC)?.stopped], [true, true]);
    });

    test('a message sent to the shown chat reaches its run only', () async {
      final note = HeldNotes();
      final c = await _chats(_config(TaggedModel(), note));
      final followed = _Follower(c);
      note
        ..hold('a')
        ..hold('b');
      final runA = _ask(c, 'a');
      await _until(() => note.written.contains('a'), 'a\'s call');
      final runB = _ask(c, 'b');
      await _until(() => note.written.contains('b'), 'b\'s call');
      expect(c.send('for b'), isTrue);
      note.releaseAll();
      await Future.wait([runA, runB]);
      expect('${c.value.json['messages']}', contains('for b'));
      expect('${followed.views['a']!.json['messages']}', isNot(contains('for b')));
    });

    test('what a hidden run never took is sent as its chat\'s next message', () async {
      final model = TaggedModel(streamed: true);
      final runs = <String>[];
      final c = await _chats(
        _config(model, HeldNotes()),
        onRunEnd: (run) => runs.add(run.sessionId),
      );
      final followed = _Follower(c);
      final run = _ask(c, 'a');
      await _until(() => model.writing('a'), 'the answer');
      model.push('a', 'first');
      expect(c.send('[a2] and this'), isTrue);
      _open(c, 'b');
      model.end('a');
      await run;
      await _until(() => model.writing('a2'), 'the follow-up, in a');
      expect(c.value.chats, {'a': ChatActivity.working});
      expect(_said(c.value), isEmpty, reason: 'nothing of it in b');
      model.push('a2', 'second');
      model.end('a2');
      await _until(() => c.value.chats['a'] == ChatActivity.unseen, 'the follow-up\'s end');
      expect(runs, ['a', 'a']);
      expect(_said(followed.views['a']!), ['[a] go', 'first', '[a2] and this', 'second']);
    });

    test('words of a hidden chat are sent on without what the person looks at now', () async {
      final model = TaggedModel(streamed: true);
      var page = 'the page of a';
      var read = 0;
      final c = LocalAgentController(
        _config(model, HeldNotes()),
        backgroundRuns: const BackgroundRuns(),
        pageContext: () {
          read++;
          return {'page': page};
        },
      );
      addTearDown(c.dispose);
      await _ready(c);
      final run = _ask(c, 'a');
      await _until(() => model.writing('a'), 'the answer');
      expect(model.prompts.join(), contains('the page of a'));
      c.send('[a2] and this');
      _open(c, 'b');
      page = 'the page of b';
      final before = read;
      model.end('a');
      await run;
      await _until(() => model.writing('a2'), 'the run of those words');
      expect(read, before, reason: 'nothing is collected, nor asked for');
      expect(model.prompts.join(), isNot(contains('the page of b')));
      model.end('a2');
      await _until(() => c.value.chats['a'] == ChatActivity.unseen, 'its end');
    });

    test('words of a chat left while a host holds them take no other chat\'s page', () async {
      final model = TaggedModel(streamed: true);
      var page = 'the page of a';
      final c = GatedController(_config(model, HeldNotes()), pageContext: () => {'page': page});
      addTearDown(c.dispose);
      await _ready(c);
      final run = _ask(c, 'a');
      await _until(() => model.writing('a'), 'the answer');
      c.send('[a2] and this');
      // Sent on while its chat is still shown, and held at the gate.
      c.gate = Completer<bool>();
      model.end('a');
      await run;
      expect(c.asked, ['[a] go', '[a2] and this']);
      _open(c, 'b');
      page = 'the page of b';
      c.gate!.complete(true);
      await _until(() => model.writing('a2'), 'the run of those words');
      expect(model.prompts.join(), isNot(contains('the page of b')));
      model.end('a2');
      await _until(() => c.value.chats['a'] == ChatActivity.unseen, 'its end');
    });

    test('a follow-up goes through the host\'s run, into its own chat', () async {
      final model = TaggedModel(streamed: true);
      final c = GatedController(_config(model, HeldNotes()));
      addTearDown(c.dispose);
      await _ready(c);
      final run = _ask(c, 'a');
      await _until(() => model.writing('a'), 'the answer');
      c.send('[a2] more');
      _open(c, 'b');
      c.gate = Completer<bool>();
      model.end('a');
      await run;
      // Held at the gate: the chat still counts as answering.
      await _breathe();
      expect(c.value.chats, {'a': ChatActivity.working});
      expect(c.asked, ['[a] go', '[a2] more']);
      c.gate!.complete(true);
      await _until(() => model.writing('a2'), 'the follow-up');
      expect(c.value.chats, {'a': ChatActivity.working});
      expect(_said(c.value), isEmpty);
      model.end('a2');
      await _until(() => c.value.chats['a'] == ChatActivity.unseen, 'its end');
      // Refused at the gate: the words are offered again in their chat.
      c.gate = null;
      final again = _ask(c, 'c');
      await _until(() => model.writing('c'), 'the answer of c');
      c.send('for c');
      _open(c, 'b');
      c.gate = Completer<bool>()..complete(false);
      model.end('c');
      await again;
      await _until(() => c.value.chats['c'] == ChatActivity.unseen, 'nothing sent');
      _open(c, 'c');
      expect(c.value.undelivered, ['for c']);
      expect(c.value.isRunning, isFalse);
    });

    test('a run that ends with nobody following is kept for the next follower, once', () async {
      final model = TaggedModel(streamed: true);
      final c = await _chats(_config(model, HeldNotes()));
      final runA = _ask(c, 'a');
      await _until(() => model.writing('a'), 'the answer of a');
      final runB = _ask(c, 'b');
      await _until(() => model.writing('b'), 'the answer of b');
      // One is over unseen, one on the screen.
      model
        ..push('a', 'for a')
        ..push('b', 'for b')
        ..end('a')
        ..end('b');
      await runA;
      await runB;
      final first = _Follower(c);
      expect(_lastAnswer(first.views['a']!), 'for a');
      expect(_lastAnswer(first.views['b']!), 'for b');
      expect(first.released, containsAll(['a', 'b']));
      expect(_Follower(c).told, isEmpty, reason: 'given once');
    });

    test('a run that was followed is not told again', () async {
      final model = TaggedModel(streamed: true);
      final c = await _chats(_config(model, HeldNotes()));
      final watching = _Follower(c);
      final runA = _ask(c, 'a');
      await _until(() => model.writing('a'), 'the answer of a');
      _open(c, 'b');
      final runB = c.run('[b] go');
      await _until(() => model.writing('b'), 'the answer of b');
      // One unseen, one on the screen.
      model
        ..end('a')
        ..end('b');
      await runA;
      await runB;
      watching.off();
      expect(_Follower(c).told, isEmpty);
    });

    test('without background runs nothing is kept', () async {
      final model = TaggedModel(streamed: true);
      final c = await _chats(_config(model, HeldNotes()), backgroundRuns: null);
      final run = _ask(c, 'a');
      await _until(() => model.writing('a'), 'the answer of a');
      model.end('a');
      await run;
      expect(_Follower(c).told, isEmpty);
    });

    test('a chat deleted or cleared is not kept', () async {
      final model = TaggedModel(streamed: true);
      final c = await _chats(_config(model, HeldNotes()));
      final runA = _ask(c, 'a');
      await _until(() => model.writing('a'), 'the answer of a');
      final runB = _ask(c, 'b');
      await _until(() => model.writing('b'), 'the answer of b');
      model.end('a');
      await runA;
      await c.forgetSession('a');
      model.end('b');
      await runB;
      c.reset();
      // Deleted on the screen while it is answered.
      final runC = _ask(c, 'c');
      await _until(() => model.writing('c'), 'the answer of c');
      await c.stopSession('c');
      await runC;
      expect(_Follower(c).told, isEmpty);
    });

    test('while a follow-up waits at the gate, nothing more can be sent', () async {
      final model = TaggedModel(streamed: true);
      final c = GatedController(_config(model, HeldNotes()));
      addTearDown(c.dispose);
      await _ready(c);
      final run = _ask(c, 'a');
      await _until(() => model.writing('a'), 'the answer');
      // (A chat that is running is steered, not refused.)
      expect(c.runRefusal(), isNull);
      c.send('[a2] more');
      c.gate = Completer<bool>();
      model.end('a');
      await run;
      expect(c.value.isRunning, isFalse);
      expect(c.runRefusal(), isA<MessagePendingRefusal>());
      // Offered words stay offered.
      c.sendUndelivered();
      expect(c.asked, ['[a] go', '[a2] more']);
      c.gate!.complete(true);
      c.gate = null;
      await _until(() => model.writing('a2'), 'the follow-up');
      expect(c.runRefusal(), isNull);
      model.end('a2');
      await _until(() => !c.value.isRunning, 'its end');
      expect(c.runRefusal(), isNull);
    });

    test('a cleared chat takes a message once its run has ended', () async {
      final model = TaggedModel(streamed: true);
      final c = GatedController(_config(model, HeldNotes()));
      addTearDown(c.dispose);
      await _ready(c);
      final run = _ask(c, 'a');
      await _until(() => model.writing('a'), 'the answer');
      c.reset();
      expect(c.runRefusal(), isA<MessagePendingRefusal>());
      await run;
      expect(c.runRefusal(), isNull);
    });

    test('a follow-up that cannot start is not put to the host\'s run', () async {
      final model = TaggedModel(streamed: true);
      final device = TaggedModel(provider: 'web-llm', streamed: true);
      final note = HeldNotes();
      final c = GatedController(_config(model, note));
      addTearDown(c.dispose);
      await _ready(c);
      final runA = _ask(c, 'a');
      await _until(() => model.writing('a'), 'the answer of a');
      c.send('more for a');
      // By the end of its run another chat answers with the model on this device.
      c.update(_config(device, note));
      _open(c, 'b');
      await _ready(c);
      final runB = c.run('[b] go');
      await _until(() => device.writing('b'), 'the answer of b');
      model.end('a');
      await runA;
      await _breathe();
      // (A host's consent in front of `run` would have asked the person for nothing.)
      expect(c.asked, ['[a] go', '[b] go']);
      _open(c, 'a');
      expect(c.value.undelivered, ['more for a']);
      c.stopAll();
      await runB;
    });

    test('words of a hidden run that is not followed up are offered in its chat', () async {
      final model = TaggedModel(streamed: true);
      final c = await _chats(_config(model, HeldNotes()), followUp: false);
      final run = _ask(c, 'a');
      await _until(() => model.writing('a'), 'the answer');
      c.send('later');
      _open(c, 'b');
      model.end('a');
      await run;
      expect(c.value.undelivered, isEmpty, reason: 'not offered in b');
      _open(c, 'a');
      expect(c.value.undelivered, ['later']);
    });

    test('words told to a run are dropped with its chat: reset, or deleted', () async {
      final model = TaggedModel(streamed: true);
      final c = await _chats(_config(model, HeldNotes()));
      final reset = _ask(c, 'a');
      await _until(() => model.writing('a'), 'the answer');
      c.send('for the old chat');
      c.reset();
      await reset;
      expect(c.value.undelivered, isEmpty);
      expect(_said(c.value), isEmpty);
      final deleted = _ask(c, 'b');
      await _until(() => model.writing('b'), 'the answer');
      c.send('for the deleted chat');
      _open(c, 'other');
      await c.forgetSession('b');
      await deleted;
      _open(c, 'b');
      expect(c.value.undelivered, isEmpty);
      expect(_said(c.value), isEmpty);
      expect(model.asked, ['a', 'b'], reason: 'no follow-up of either');
    });

    test('a follow-up that cannot start keeps its words', () async {
      final model = TaggedModel(streamed: true);
      final device = TaggedModel(provider: 'web-llm', streamed: true);
      final note = HeldNotes();
      var broken = false;
      final c = LocalAgentController(
        _config(model, note),
        backgroundRuns: const BackgroundRuns(),
        createAgentWith: (config) =>
            broken ? Future<Agent>.error(StateError('the model is gone')) : createAgent(config),
      );
      addTearDown(c.dispose);
      await _ready(c);
      final runA = _ask(c, 'a');
      await _until(() => model.writing('a'), 'the answer of a');
      c.send('more for a');
      // By the end of its run another chat answers with the model on this device.
      c.update(_config(device, note));
      _open(c, 'b');
      await _ready(c);
      final runB = c.run('[b] go');
      await _until(() => device.writing('b'), 'the answer of b');
      model.end('a');
      await runA;
      _open(c, 'a');
      expect(c.value.undelivered, ['more for a']);
      c.discardUndelivered();
      c.stopAll();
      await runB;
      // No agent by then (a model gone).
      c.update(_config(model, note));
      await _ready(c);
      final runC = _ask(c, 'c');
      await _until(() => model.writing('c'), 'the answer of c');
      c.send('more for c');
      broken = true;
      c.update(_config(model, note));
      model.end('c');
      await runC;
      expect(c.value.undelivered, ['more for c']);
    });
  });

  group('limits', () {
    test('a 4th chat is refused, keeps nothing of it, and is allowed once one ends', () async {
      final note = HeldNotes();
      final c = await _chats(_config(TaggedModel(), note, mode: ToolApprovalMode.askWrites));
      note
        ..hold('b')
        ..hold('c');
      final runA = _ask(c, 'a'); // waits for the person: it counts
      await _until(() => _approvals(c).length == 1, 'a asks');
      final approvalA = _approvals(c).single;
      final runs = [runA];
      for (final id in ['b', 'c']) {
        runs.add(_ask(c, id));
        await _until(() => _approvals(c).length == 1, '$id asks');
        c.approve(_approvals(c).single);
        await _until(() => note.written.contains(id), '$id\'s call');
      }
      _open(c, 'd');
      expect(c.runRefusal(), isA<TooManyChatsRefusal>().having((r) => r.limit, 'limit', 3));
      expect(await c.run('[d] go'), isNull);
      expect(_said(c.value), isEmpty, reason: 'nothing of it is shown');
      expect(c.value.isReady, isTrue);
      // A chat that is being answered takes no second run: no limit is named for that.
      _open(c, 'b');
      expect(c.runRefusal(), isNull);
      c.approve(approvalA);
      await runA;
      _open(c, 'd');
      expect(c.runRefusal(), isNull);
      final runD = c.run('[d] go');
      await _until(() => _approvals(c).length == 1, 'd asks');
      c.stopAll();
      note.releaseAll();
      await Future.wait([...runs, runD]);
    });

    test('maxRuns sets the limit, and a refused follow-up keeps its words', () async {
      final note = HeldNotes();
      final c = await _chats(
        _config(TaggedModel(), note),
        backgroundRuns: const BackgroundRuns(maxRuns: 1),
      );
      note.hold('a');
      final run = _ask(c, 'a');
      await _until(() => note.written.contains('a'), 'a\'s call');
      c.loadChat(
        'b',
        messages: [
          {'id': 'u', 'role': 'user', 'content': 'old', 'pending': false},
          {
            'id': 'v',
            'role': 'assistant',
            'content': 'answer',
            'pending': false,
            'queued': [
              {'id': 'q', 'text': 'kept'},
            ],
          },
        ],
      );
      expect(c.runRefusal(), isA<TooManyChatsRefusal>().having((r) => r.limit, 'limit', 1));
      c.sendUndelivered();
      expect(c.value.undelivered, ['kept']);
      note.release('a');
      await run;
      expect(c.runRefusal(), isNull);
    });

    test('the model on this device answers one chat at a time', () async {
      final note = HeldNotes();
      final model = TaggedModel(provider: 'web-llm', streamed: true);
      final c = await _chats(_config(model, note));
      final run = _ask(c, 'a');
      await _until(() => model.writing('a'), 'the answer');
      _open(c, 'b');
      expect(c.runRefusal(), isA<DeviceBusyRefusal>());
      expect(await c.run('[b] go'), isNull);
      // So are a compaction and an app's sampling meanwhile.
      expect(c.runRefusal(RefusedWork.compact), isA<DeviceBusyRefusal>());
      expect(c.runRefusal(RefusedWork.sampling), isA<DeviceBusyRefusal>());
      expect(await c.compact(), isNull);
      await expectLater(
        c.sampleForApp(
          server: 'demo',
          resourceUri: 'ui://demo/board.html',
          params: _sampling,
          approve: (_) async => true,
        ),
        throwsA(isA<AppSamplingError>().having((e) => e.code, 'code', 'rate-limited')),
      );
      expect(model.asked, ['a']);
      model.end('a');
      await run;
      expect(c.runRefusal(), isNull);
      expect(c.runRefusal(RefusedWork.compact), isNull);
      expect(c.runRefusal(RefusedWork.sampling), isNull);
    });

    test('a cloud run holds no device, and a device one does not stop it', () async {
      final note = HeldNotes();
      final cloud = TaggedModel(streamed: true);
      final local = TaggedModel(provider: 'web-llm', streamed: true);
      final c = await _chats(_config(cloud, note));
      final runA = _ask(c, 'a');
      await _until(() => cloud.writing('a'), 'a\'s answer');
      c.update(_config(local, note));
      _open(c, 'b');
      await _ready(c);
      final runB = c.run('[b] go');
      await _until(() => local.writing('b'), 'the device takes b beside a cloud run');
      c.update(_config(cloud, note));
      _open(c, 'd');
      await _ready(c);
      expect(c.runRefusal(), isNull, reason: 'a cloud run beside a device one');
      c.update(_config(local, note));
      await _ready(c);
      expect(c.runRefusal(), isA<DeviceBusyRefusal>());
      cloud.end('a');
      local.end('b');
      await Future.wait([runA, runB]);
    });
  });

  group('the consent mode', () {
    test('a looser mode reaches the shown chat and new runs only', () async {
      final note = HeldNotes();
      final c = await _chats(_config(TaggedModel(), note, mode: ToolApprovalMode.askWrites));
      // Two chats, each held in its first write: allowed, and its second still to be judged.
      final runs = <Future<ChatRunResult?>>[];
      for (final id in ['wa', 'wb']) {
        note.hold(id);
        runs.add(_ask(c, id));
        await _until(() => _approvals(c).length == 1, '$id asks');
        c.approve(_approvals(c).single);
        await _until(() => note.written.contains(id), '$id\'s first write');
      }
      // Chosen in wb, which is shown.
      c.setApprovalMode('autopilot');
      expect(c.value.approvalMode, 'autopilot');
      note.release('wb');
      await runs[1];
      expect(note.written, ['wa', 'wb', 'wb+'], reason: 'the shown chat\'s run is not asked');
      note.release('wa');
      await _until(() => c.value.chats['wa'] == ChatActivity.waiting, 'the hidden one asks');
      expect(c.value.approvalMode, 'autopilot', reason: 'what is in effect in the chat shown');
      _open(c, 'wa');
      expect(c.value.approvalMode, 'ask-writes', reason: 'wa keeps the mode it runs in');
      // A new run takes the choice.
      expect((await _ask(c, 'wd'))?.stopped, isFalse);
      expect(note.written.skip(3), ['wd', 'wd+'], reason: 'the new run was not asked');
      c.stopAll();
      await runs[0];
      expect(note.written, isNot(contains('wa+')));
    });

    test('a stricter mode holds for every chat at once', () async {
      final note = HeldNotes();
      final c = await _chats(_config(TaggedModel(), note));
      note.hold('wa');
      final run = _ask(c, 'wa');
      await _until(() => note.written.contains('wa'), 'the first write');
      _open(c, 'b');
      c.setApprovalMode('ask-writes');
      note.release('wa');
      await _until(() => c.value.chats['wa'] == ChatActivity.waiting, 'the hidden chat asks now');
      expect(note.written, ['wa']);
      // Chosen elsewhere, a looser one changes nothing for it.
      c.setApprovalMode('autopilot');
      expect(c.value.chats['wa'], ChatActivity.waiting);
      _open(c, 'wa');
      expect(c.value.approvalMode, 'ask-writes');
      c.stop();
      await run;
      expect(c.value.approvalMode, 'autopilot', reason: 'the next run takes the choice');
    });

    test('a mode set back in another chat holds for a hidden one that was loosened', () async {
      final note = HeldNotes();
      // The config's own mode is the one gone back to: to the core that is no change of its own.
      final c = await _chats(_config(TaggedModel(), note, mode: ToolApprovalMode.askWrites));
      _open(c, 'wa');
      c.setApprovalMode('autopilot');
      note.hold('wa');
      final run = c.run('[wa] go');
      await _until(() => note.written.contains('wa'), 'the first write, unasked');
      _open(c, 'b');
      c.setApprovalMode('ask-writes');
      note.release('wa');
      await _until(() => c.value.chats['wa'] == ChatActivity.waiting, 'the hidden chat asks now');
      expect(note.written, ['wa']);
      _open(c, 'wa');
      expect(c.value.approvalMode, 'ask-writes');
      c.stop();
      await run;
    });

    for (final held in [false, true]) {
      test('words sent on ${held ? 'from a chat left at a host\'s gate' : 'of a hidden chat'} are '
          'judged as their run was', () async {
        final note = HeldNotes();
        final model = TaggedModel(streamed: true);
        final c = GatedController(_config(model, note, mode: ToolApprovalMode.askWrites));
        addTearDown(c.dispose);
        await _ready(c);
        final run = _ask(c, 'a');
        await _until(() => _approvals(c).length == 1, 'the consent');
        c.approve(_approvals(c).single);
        await _until(() => model.writing('a'), 'the answer');
        c.send('[a2] and this');
        if (held) c.gate = Completer<bool>();
        if (!held) _open(c, 'b');
        if (held) {
          model.end('a');
          await run;
          expect(c.asked, ['[a] go', '[a2] and this'], reason: 'sent on, its chat still shown');
          _open(c, 'b');
        }
        // Looser, for this chat and the runs started from here.
        c.setApprovalMode('autopilot');
        if (held) {
          c.gate!.complete(true);
        } else {
          model.end('a');
          await run;
        }
        await _until(() => c.value.chats['a'] == ChatActivity.waiting, 'it asks before it writes');
        expect(note.written, ['a']);
        c.stopAll();
      });
    }

    test('a follow-up of a hidden chat keeps the mode it ran in', () async {
      final note = HeldNotes();
      final c = await _chats(_config(TaggedModel(), note, mode: ToolApprovalMode.askWrites));
      note.hold('wa');
      final run = _ask(c, 'wa');
      await _until(() => _approvals(c).length == 1, 'it asks');
      c.approve(_approvals(c).single);
      await _until(() => note.written.contains('wa'), 'the first write');
      expect(c.send('[w2] more'), isTrue);
      c.stop();
      note.release('wa');
      await run;
      // Offered, not sent: stopped. Sent by the person, in the chat, after a looser choice
      // elsewhere.
      expect(c.value.undelivered, ['[w2] more']);
      final stored = c.value.json['messages']! as List<Json>;
      _open(c, 'b');
      c.setApprovalMode('autopilot');
      c.loadChat('wa', messages: stored);
      expect(c.value.undelivered, ['[w2] more']);
      c.sendUndelivered();
      await _until(() => note.written.contains('w2'), 'the new run takes the choice');
    });
  });

  group('the saver', () {
    test('a hidden chat is saved as it is answered, and opening it shows what is live', () async {
      final model = TaggedModel(streamed: true);
      final c = await _chats(_config(model, HeldNotes()));
      final host = _Host(c, _store());
      await host.open('a');
      final run = c.run('[a] go');
      await _until(() => model.writing('a'), 'the answer');
      model.push('a', 'one ');
      await _until(() => _lastAnswer(c.value) == 'one ', 'the first part');
      await host.open('b');
      await host.idle();
      expect(await host.stored('a'), ['[a] go', 'one '], reason: 'a draft, as it was left');
      model.push('a', 'two ');
      await _breathe();
      await host.open('a');
      expect(_said(c.value), ['[a] go', 'one two '], reason: 'not the older stored copy');
      await host.open('b');
      model.push('a', 'three');
      model.end('a');
      await run;
      await host.idle();
      expect(await host.stored('a'), ['[a] go', 'one two three']);
      expect(await host.stored('b'), isNull, reason: 'and into no other chat');
      await host.open('a');
      expect(_said(c.value), ['[a] go', 'one two three']);
    });

    test('a follower gets the chats there are, then drafts no faster than the saver', () async {
      final model = TaggedModel(streamed: true);
      final c = await _chats(_config(model, HeldNotes()));
      final run = _ask(c, 'a');
      await _until(() => model.writing('a'), 'the answer');
      _open(c, 'b');
      final followed = _Follower(c);
      expect([for (final v in followed.told) (v.sessionId, v.isRunning)], [('a', true)]);
      for (var i = 0; i < 20; i++) {
        model.push('a', 'x');
      }
      await _breathe();
      expect(followed.told, hasLength(1), reason: 'words are not told one by one');
      // Left and shown again: released, and told anew when it is left.
      _open(c, 'a');
      expect(followed.released, ['a']);
      _open(c, 'b');
      expect(followed.told, hasLength(2));
      expect(followed.told[1].messages.last.content, 'x' * 20);
      model.end('a');
      await run;
      expect(followed.told.last.isRunning, isFalse, reason: 'the end is told at once');
      final count = followed.told.length;
      followed.off();
      final more = _ask(c, 'd');
      await _until(() => model.writing('d'), 'the answer of d');
      _open(c, 'e');
      model.end('d');
      await more;
      expect(followed.told, hasLength(count), reason: 'told nothing after it unsubscribed');
    });

    test('stopHiddenChats tells at once what a chat had, and the one shown goes on', () async {
      final model = TaggedModel(streamed: true);
      final c = await _chats(_config(model, HeldNotes()));
      final a = _ask(c, 'a');
      await _until(() => model.writing('a'), 'the answer of a');
      final b = _ask(c, 'b');
      await _until(() => model.writing('b'), 'the answer of b');
      final followed = _Follower(c);
      model.push('a', 'so far');
      await _breathe();
      expect(followed.views['a']!.messages.last.content, isNot(contains('so far')), reason: 'held');
      c.stopHiddenChats();
      // Before it returns: a host may let its history go right after.
      expect(followed.views['a']!.messages.last.content, contains('so far'));
      await a;
      expect(followed.views['a']!.isRunning, isFalse);
      expect(model.writing('b'), isTrue);
      expect(c.value.isRunning, isTrue);
      model.end('b');
      await b;
    });

    test('a follower that joins late does not make another hear an old view', () async {
      final model = TaggedModel(streamed: true);
      final c = await _chats(_config(model, HeldNotes()));
      final run = _ask(c, 'a');
      await _until(() => model.writing('a'), 'the answer');
      _open(c, 'b');
      final first = _Follower(c);
      // A draft waits for its turn when the second one joins.
      model.push('a', 'one ');
      await _breathe();
      final second = _Follower(c);
      model.end('a');
      await run;
      // Past the time the draft was to be told at.
      await Future<void>.delayed(const Duration(milliseconds: 3100));
      expect(first.told.last.isRunning, isFalse);
      expect(second.told.last.isRunning, isFalse);
    });

    test('a chat shown again is told of no more, whatever still waited its time', () async {
      final model = TaggedModel(streamed: true);
      final c = await _chats(_config(model, HeldNotes()));
      final followed = _Follower(c);
      final run = _ask(c, 'a');
      await _until(() => model.writing('a'), 'the answer');
      _open(c, 'b');
      await _breathe();
      model.push('a', 'more');
      await _breathe();
      _open(c, 'a');
      expect(followed.released, ['a']);
      final told = followed.told.length;
      // Past the time the draft was to be told at.
      await Future<void>.delayed(const Duration(milliseconds: 3100));
      expect(followed.told, hasLength(told));
      model.end('a');
      await run;
    });

    test('what waits its time is told when asked, and by dispose', () async {
      final model = TaggedModel(streamed: true);
      final c = await _chats(_config(model, HeldNotes()));
      final followed = _Follower(c);
      final run = _ask(c, 'a');
      await _until(() => model.writing('a'), 'the answer');
      _open(c, 'b');
      await _breathe();
      model.push('a', 'more');
      await _breathe();
      expect(followed.views['a']!.messages.last.content, isNot('more'));
      c.flushHiddenChats();
      expect(followed.views['a']!.messages.last.content, 'more');
      model.push('a', ' and the last words');
      await _breathe();
      c.dispose();
      await run;
      expect(_lastAnswer(followed.views['a']!), 'more and the last words');
    });

    for (final several in [true, false]) {
      test(
        'a run that ends while its chat is being left is saved (several chats: $several)',
        () async {
          final backend = SqliteBackend.open();
          addTearDown(backend.dispose);
          final model = TaggedModel(streamed: true);
          final c = await _chats(
            _config(model, HeldNotes()),
            backgroundRuns: several ? const BackgroundRuns() : null,
          );
          final host = _Host(c, PortChatStore(backend));
          await host.open('a');
          final run = c.run('[a] go');
          await _until(() => model.writing('a'), 'the answer');
          model.push('a', 'the answer');
          await _until(() => _lastAnswer(c.value) == 'the answer', 'its text');
          await host.idle();
          // The store takes its time over the chat as it is left.
          var slow = 0;
          backend.interceptor = (op, args) {
            if (op != 'messages.saveChat') return null;
            slow++;
            return Future<Object?>.delayed(
              const Duration(milliseconds: 30),
              () => backend.store.call(op, args),
            );
          };
          final leaving = host.saver.leave();
          model.end('a');
          await run;
          // The screen goes on while the run's end still waits for its turn behind the first write.
          c.loadChat('b', messages: const []);
          await leaving;
          await host.idle();
          expect(slow, greaterThan(0));
          final kept = await host.store.get('a');
          expect(
            [for (final m in kept!.messages) (m['content'], m['pending'] == true)],
            [('[a] go', false), ('the answer', false)],
          );
        },
      );
    }

    test('a freeze writes nothing of any chat', () async {
      final model = TaggedModel(streamed: true);
      final c = await _chats(_config(model, HeldNotes()));
      final host = _Host(c, _store());
      await host.open('a');
      final run = c.run('[a] go');
      await _until(() => model.writing('a'), 'the answer');
      model.push('a', 'one ');
      await _until(() => _lastAnswer(c.value) == 'one ', 'the first part');
      await host.open('b');
      await host.idle();
      final thaw = host.saver.freeze();
      model.push('a', 'two');
      model.end('a');
      await run;
      await host.idle();
      expect(await host.stored('a'), ['[a] go', 'one ']);
      thaw();
      await host.idle();
      expect(await host.stored('a'), ['[a] go', 'one two'], reason: 'written once thawed');
    });
  });

  group('deleting, clearing, disposing', () {
    test('a deleted chat that is answering is stopped, and nothing brings it back', () async {
      final note = HeldNotes();
      final memory = MemoryStore();
      final c = await _chats(_config(TaggedModel(), note, memory: memory));
      final host = _Host(c, _store());
      for (final (id, shown) in [('a', false), ('b', true)]) {
        note.hold(id);
        await host.open(id);
        final run = c.run('[$id] go');
        await _until(() => note.written.contains(id), 'the held call');
        await host.open('other');
        if (shown) await host.open(id);
        await host.idle();
        expect(await host.stored(id), isNotNull, reason: 'saved while it was answered');
        ChatRunResult? result;
        unawaited(run.then((r) => result = r));
        // As `AgentChat` deletes it: stopped and over, then out of the history, then forgotten.
        final stopping = c.stopSession(id);
        expect(c.value.chats, isEmpty);
        note.release(id);
        await stopping;
        expect(result?.stopped, isTrue, reason: 'over before it resolves');
        await host.saver.forget(id);
        await c.forgetSession(id);
        if (shown) await host.open('next');
        await host.idle();
        expect(await host.stored(id), isNull);
        expect(await memory.load(id), isEmpty);
        expect(c.value.chats, isEmpty);
      }
    });

    test('deleted before its run is over, its late end writes nothing', () async {
      final note = HeldNotes();
      final memory = MemoryStore();
      final c = await _chats(_config(TaggedModel(), note, memory: memory));
      final host = _Host(c, _store());
      for (final (id, shown) in [('a', false), ('b', true)]) {
        note.hold(id);
        await host.open(id);
        final run = c.run('[$id] go');
        await _until(() => note.written.contains(id), 'the held call');
        await host.open('other');
        if (shown) await host.open(id);
        await host.idle();
        await host.saver.forget(id);
        final forgetting = c.forgetSession(id);
        note.release(id);
        await forgetting;
        await run;
        if (shown) await host.open('next');
        await host.idle();
        expect(await host.stored(id), isNull);
        expect(await memory.load(id), isEmpty);
      }
    });

    test('deleting a chat answered unseen drops its mark and the words it is owed', () async {
      final model = TaggedModel(streamed: true);
      final c = await _chats(_config(model, HeldNotes()), followUp: false);
      final run = _ask(c, 'a');
      await _until(() => model.writing('a'), 'the answer');
      c.send('later');
      _open(c, 'b');
      model.end('a');
      await run;
      expect(c.value.chats, {'a': ChatActivity.unseen});
      await c.forgetSession('a');
      expect(c.value.chats, isEmpty);
      _open(c, 'a');
      expect(c.value.undelivered, isEmpty);
    });

    test('a deleted chat is released at once and told to nobody after', () async {
      final note = HeldNotes();
      final config = _config(TaggedModel(), note);
      final c = await _chats(config);
      final followed = _Follower(c);
      note.hold('a');
      final run = _ask(c, 'a');
      await _until(() => note.written.contains('a'), 'a\'s call');
      _open(c, 'b');
      final forgetting = c.forgetSession('a');
      expect(followed.released, ['a']);
      final told = followed.told.length;
      // What still reaches every chat (a new agent's notebook) does not reach a deleted one.
      c.reload();
      await _ready(c);
      expect(followed.told, hasLength(told));
      expect(_Follower(c).told, isEmpty, reason: 'nor a follower that comes now');
      note.release('a');
      await forgetting;
      await run;
    });

    test('a chat without a memory is forgotten once its run is over too', () async {
      final note = HeldNotes();
      final c = await _chats(_config(TaggedModel(), note));
      note.hold('a');
      final run = _ask(c, 'a');
      await _until(() => note.written.contains('a'), 'a\'s call');
      var over = false;
      unawaited(run.then((_) => over = true));
      final forgetting = c.forgetSession('a');
      note.release('a');
      await forgetting;
      expect(over, isTrue);
    });

    test('a deleted chat shown meanwhile is not left behind as a hidden one', () async {
      final note = HeldNotes();
      final c = await _chats(_config(TaggedModel(), note));
      note.hold('a');
      final run = _ask(c, 'a');
      await _until(() => note.written.contains('a'), 'a\'s call');
      final forgetting = c.forgetSession('a');
      _open(c, 'b');
      expect(c.value.chats, isEmpty);
      note.release('a');
      await forgetting;
      await run;
      expect(c.value.chats, isEmpty);
    });

    test('reset clears the shown chat and stops its run; a hidden one goes on', () async {
      final note = HeldNotes();
      final c = await _chats(_config(TaggedModel(), note));
      final followed = _Follower(c);
      note
        ..hold('a')
        ..hold('b');
      final runA = _ask(c, 'a');
      await _until(() => note.written.contains('a'), 'a\'s call');
      final runB = _ask(c, 'b');
      await _until(() => note.written.contains('b'), 'b\'s call');
      final told = followed.told.length;
      c.reset();
      expect(followed.told, hasLength(told), reason: 'the cleared chat is not handed over');
      expect(_said(c.value), isEmpty);
      expect(c.value.chats, {'a': ChatActivity.working});
      note.release('b');
      expect((await runB)?.stopped, isTrue);
      expect(_said(c.value), isEmpty, reason: 'nothing of the cleared run comes back');
      expect(c.value.isReady, isTrue);
      note.release('a');
      expect((await runA)?.stopped, isFalse);
      expect(_lastAnswer(followed.views['a']!), 'Answer a.');
    });

    test('dispose stops every chat\'s run', () async {
      final note = HeldNotes();
      final c = await _chats(_config(TaggedModel(), note));
      final followed = _Follower(c);
      note
        ..hold('a')
        ..hold('b');
      final runA = _ask(c, 'a');
      await _until(() => note.written.contains('a'), 'a\'s call');
      final runB = _ask(c, 'b');
      await _until(() => note.written.contains('b'), 'b\'s call');
      c.dispose();
      final told = followed.told.length;
      note.releaseAll();
      expect([(await runA)?.stopped, (await runB)?.stopped], [true, true]);
      expect(followed.told, hasLength(told), reason: 'nothing is told after');
    });
  });

  group('what answers later stays with its chat', () {
    test('a compaction and an app\'s sampling land in the chat that asked', () async {
      final note = HeldNotes();
      final c = await _chats(_config(TaggedModel(), note, memory: await _longMemory('a')));
      note.hold('a');
      final run = _ask(c, 'a');
      await _until(() => note.written.contains('a'), 'a\'s call');
      final allow = Completer<bool>();
      var asked = false;
      final sampled = c.sampleForApp(
        server: 'demo',
        resourceUri: 'ui://demo/board.html',
        params: _sampling,
        approve: (_) {
          asked = true;
          return allow.future;
        },
      );
      await _until(() => asked, 'the consent asked');
      final before = c.value.totalUsage.totalTokens;
      _open(c, 'b');
      allow.complete(true);
      await sampled;
      expect(c.value.totalUsage.totalTokens, 0, reason: 'not counted in another chat');
      _open(c, 'a');
      expect(c.value.totalUsage.totalTokens, greaterThan(before));
      c.stop();
      note.release('a');
      await run;
      final compacting = c.compact();
      _open(c, 'b');
      expect((await compacting)?.compacted, isTrue);
      expect(c.value.compactions, isEmpty);
    });

    test('a compaction shows in its chat when that one is back', () async {
      final model = TaggedModel()..holdSummary();
      final c = await _chats(_config(model, HeldNotes(), memory: await _longMemory('a')));
      _open(c, 'a');
      final compacting = c.compact();
      await _until(() => model.summarizing, 'the summary asked');
      _open(c, 'b');
      _open(c, 'a');
      model.releaseSummary();
      expect((await compacting)?.compacted, isTrue);
      expect(c.value.compactions, hasLength(1));
    });

    test('a compaction of a chat cleared meanwhile says nothing in the new one', () async {
      final model = TaggedModel()..holdSummary();
      final c = await _chats(_config(model, HeldNotes(), memory: await _longMemory('a')));
      _open(c, 'a');
      final compacting = c.compact();
      await _until(() => model.summarizing, 'the summary asked');
      c.reset();
      model.releaseSummary();
      expect((await compacting)?.compacted, isTrue);
      expect(c.value.compactions, isEmpty);
    });

    test('nor does one of a chat deleted meanwhile, still on screen', () async {
      final model = TaggedModel()..holdSummary();
      final c = await _chats(_config(model, HeldNotes(), memory: await _longMemory('a')));
      _open(c, 'a');
      final compacting = c.compact();
      await _until(() => model.summarizing, 'the summary asked');
      final forgetting = c.forgetSession('a');
      model.releaseSummary();
      await Future.wait([compacting, forgetting]);
      expect(c.value.compactions, isEmpty);
    });

    test('a lesson one chat learns shows in the others', () async {
      final c = await _chats(_config(TaggedModel(), HeldNotes(), learning: true));
      final run = _ask(c, 'l');
      _open(c, 'b');
      await run;
      expect([for (final s in c.value.learned) s.description], [lesson['description']]);
    });

    test('a chat left without a run is let go of', () async {
      final c = await _chats(_config(TaggedModel(), HeldNotes()));
      WeakReference<Object>? ref;
      () {
        c.loadChat(
          'a',
          messages: [
            {'id': 'm', 'role': 'user', 'content': 'old', 'pending': false},
          ],
        );
        ref = WeakReference<Object>(c.value.json['messages']!);
      }();
      _open(c, 'b');
      c.value;
      await _collect();
      expect(ref!.target, isNull);
    });

    test('a hidden chat that was seen has no mark when left again', () async {
      final c = await _chats(_config(TaggedModel(), HeldNotes()));
      final run = _ask(c, 'a');
      _open(c, 'b');
      await run;
      _open(c, 'a');
      _open(c, 'b');
      expect(c.value.chats, isEmpty);
    });
  });

  test('an agent on a server marks no chat: leaving one only closes its stream', () {
    final c = RemoteAgentController(baseUrl: 'http://127.0.0.1:9/api', sessionId: 'a');
    c.loadChat('b', messages: const []);
    expect(c.value.chats, isEmpty);
    expect(c.backgroundRuns, isNull);
    expect(c.runRefusal(), isNull);
    expect(c.asksShownChat('x'), isTrue);
    c.followHiddenChats(_Follower(c))();
    c.stopAll();
    c.dispose();
  });
}
