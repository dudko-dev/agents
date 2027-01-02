// A board and a dispatcher without `undo` behave as they did before there was an undo: the same
// requests to the model (prompts, tool lists, schemas), approval events and dispatcher answers. The
// fixture was recorded by running this file against the code WITHOUT the feature
// (UPDATE_GOLDEN=1), so it uses nothing the feature added; write it again only after a deliberate
// change of a prompt, a schema or an event that has nothing to do with undo.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent/host_settings.dart';
import 'package:dudko_agent/src/tools/consent_mark.dart';
import 'package:test/test.dart';

import 'helpers/scripted_openai.dart';

typedef _Json = Map<String, Object?>;

const _golden = 'test/fixtures/requests_without_undo.json';

const _calls = <(String, _Json)>[
  ('fs_write', {'path': '/a.md', 'content': 'one'}),
  ('fs_write', {'path': '/a.md', 'content': '+two', 'append': true}),
  ('run_js', {'code': 'write'}),
  ('fs_delete', {'path': '/a.md'}),
  (
    'save_skill',
    {
      'name': 'convert',
      'description': 'When the converter fails',
      'instructions': 'Pass the format with the first call, not after the converter refused it.',
    },
  ),
  ('set_app_setting', {'setting': 'theme', 'value': 'dark'}),
  ('run_app_action', {'action': 'export'}),
  ('mail', {}),
];

// ── a run_js worker that writes one file ──

Future<Object?> _guest(
  _Json request, {
  required void Function() onStart,
  SandboxHostCall? hostCall,
}) async {
  onStart();
  await hostCall!('writeFile', ['/js.md', 'js']);
  return {'ok': true, 'stdout': '', 'truncated': false, 'durationMs': 0};
}

class _Port extends SandboxPort {
  _Port? other;
  void Function(Object? message)? _on;
  bool terminated = false;

  @override
  void post(Object? message) {
    final copy = jsonDecode(jsonEncode(message));
    Timer.run(() {
      if (terminated || (other?.terminated ?? true)) return;
      other?._on?.call(copy);
    });
  }

  @override
  void listen(void Function(Object? message) onMessage, [void Function(String reason)? onClose]) {
    _on = onMessage;
  }

  @override
  void terminate() => terminated = true;
}

SandboxPort _worker() {
  final parent = _Port();
  final child = _Port();
  parent.other = child;
  child.other = parent;
  serveSandbox(child, () async => _guest);
  return parent;
}

/// What changes from run to run, folded.
String _steady(Object? value) => jsonEncode(value)
    .replaceAll(RegExp('[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'), 'ID')
    .replaceAllMapped(RegExp(r'(\\*"durationMs\\*":)\d+'), (m) => '${m[1]}0');

/// The requests, each distinct message, tool list and schema written once: they repeat a lot.
_Json _wire(List<_Json> requests) {
  final said = <String>[];
  int at(Object? value) {
    final text = _steady(value);
    final found = said.indexOf(text);
    if (found >= 0) return found;
    said.add(text);
    return said.length - 1;
  }

  final sent = [
    for (final request in requests)
      {
        for (final e in request.entries)
          e.key: switch (e.key) {
            'messages' => [for (final m in e.value as List) at(m)],
            'tools' || 'response_format' => at(e.value),
            _ => e.value,
          },
      },
  ];
  return {
    'said': [for (final text in said) jsonDecode(text)],
    'requests': sent,
  };
}

Future<_Json> _recorded() async {
  final server = await startLocalOpenAI((request) {
    switch (stageOf(request)) {
      case 'planner':
        return ScriptedReply(
          text: jsonEncode({
            'thought': 'Plan.',
            'steps': [
              {'description': 'Do it'},
            ],
          }),
        );
      case 'replanner':
        return ScriptedReply(text: jsonEncode({'decision': 'continue', 'reason': 'on track'}));
      case 'executor':
        final done = toolResults(request).length;
        if (done >= _calls.length) return const ScriptedReply(text: 'finished');
        final (name, args) = _calls[done];
        return ScriptedReply(toolCalls: [(name: name, args: args)]);
    }
    return const ScriptedReply(text: 'All done.');
  });
  addTearDown(server.close);

  var theme = 'light';
  final settings = createHostSettings(
    HostSettingsDeclaration(
      settings: [
        HostSetting.choice(
          id: 'theme',
          label: 'Theme',
          choices: () => const [HostChoice('light', 'light'), HostChoice('dark', 'dark')],
          read: () => theme,
          write: (value) => theme = value,
        ),
      ],
      actions: [
        HostAction(
          id: 'export',
          label: 'Export',
          run: (_) => const HostActionOutcome.done(),
          undo: HostActionUndo(state: (_) => HostUndoState.applied, run: (_) {}),
        ),
      ],
    ),
  );
  final vfs = VirtualFileSystem();
  final agent = await createAgent(
    AgentConfig(
      model: ProviderModelSpec(
        providerType: 'openai-compatible',
        baseURL: server.baseURL,
        model: 'scripted',
        apiKey: 'not-a-real-key',
      ),
      toolMode: 'native',
      sandbox: const SandboxConfig(worker: _worker),
      learning: LearningConfig(store: MemorySkillStore()),
      tools: {
        ...createFileTools(vfs),
        ...settings.tools,
        'mail': defineTool(
          description: 'Send a mail.',
          inputSchema: const {'type': 'object', 'properties': <String, Object?>{}},
          execute: (_, _) => 'sent',
        ),
      },
      toolApproval: ToolApprovalConfig(
        mode: ToolApprovalMode.askWrites,
        onRequest: (_, _) async => const ToolApprovalDecision.allow(),
      ),
      maxStepsPerTask: 20,
      logLevel: 'silent',
    ),
  );
  final board = createTaskBoard(agent: () => agent);
  final events = <AgentEvent>[];
  final id = board
      .start(
        'Write the report',
        title: 'The report',
        options: RunOptions(onEvent: events.add),
      )
      .id;
  final info = await board.wait(id);
  expect(info?.state, TaskState.done, reason: '${board.outcome(id)?.error}');
  final dispatcher = createTaskDispatcher(board: board, tools: agent.listTools);
  // The words of a stop: a task that has not begun its first step yet.
  final second = board.start('Write it again', title: 'Again').id;
  final answer = await dispatcher.execute('task_stop', {'id': second});
  return {
    'calls': _wire([
      for (final request in server.requests)
        if (!userOf(request).contains('Write it again')) request,
    ]),
    'events': [
      for (final e in events) [e.type, (e.toJson().keys.toList()..sort()).join()],
    ],
    'dispatcher': {
      'prompt': dispatcher.prompt,
      'tools': [
        for (final t in dispatcher.tools)
          {'name': t.name, 'description': t.description, 'parameters': t.parameters},
      ],
    },
    'stopped': {'ok': answer['ok'], 'message': answer['message']},
    'unknown': await dispatcher.execute('task_undo', {'id': id}),
  };
}

void main() {
  test('off: a board and a dispatcher without undo send and say what they did before it', () async {
    final sent = await _recorded();
    final file = File(_golden);
    if (Platform.environment['UPDATE_GOLDEN'] == '1') {
      file.writeAsStringSync('${const JsonEncoder.withIndent('  ').convert(sent)}\n');
    }
    final golden = jsonDecode(file.readAsStringSync()) as _Json;
    // Encoded, so the order of keys and of tools counts too.
    for (final part in golden.keys) {
      expect(jsonEncode(sent[part]), jsonEncode(golden[part]), reason: part);
    }
    expect(sent.keys.toList(), golden.keys.toList());
    expect(
      jsonEncode([sent['events'], sent['dispatcher']]),
      isNot(matches(RegExp('undoable|task_undo'))),
    );
  });

  // No board of this file keeps versions, so nothing here is numbered or queued.
  test('off: a write of a setting that never ends holds back no other', () async {
    var theme = 'light';
    final writing = Completer<void>();
    final release = Completer<void>();
    final settings = createHostSettings(
      HostSettingsDeclaration(
        settings: [
          HostSetting.choice(
            id: 'theme',
            label: 'Theme',
            choices: () => const [
              HostChoice('light', 'light'),
              HostChoice('dark', 'dark'),
              HostChoice('blue', 'blue'),
            ],
            read: () => theme,
            write: (value) {
              if (value != 'blue') {
                theme = value;
                return null;
              }
              writing.complete();
              return release.future;
            },
          ),
        ],
      ),
    );
    final consent = consentEveryTimeOf(settings.tools['set_app_setting']!)!;
    Future<Object?> set(String value) async {
      final asked = await consent.prepare({'setting': 'theme', 'value': value}, false);
      return (asked as ConsentAsk).apply(() => null, null);
    }

    final hung = set('blue');
    await writing.future;
    await set('dark').timeout(const Duration(seconds: 2));
    expect(theme, 'dark');
    release.complete();
    await hung;
  });

  test('off: an Undo of an app action waits for no other', () async {
    var done = false;
    var takenBack = 0;
    final release = Completer<void>();
    final settings = createHostSettings(
      HostSettingsDeclaration(
        actions: [
          HostAction(
            id: 'do_it',
            label: 'Do it',
            run: (_) {
              done = true;
              return const HostActionOutcome.done();
            },
            undo: HostActionUndo(
              state: (_) => done ? HostUndoState.applied : HostUndoState.undone,
              run: (_) async {
                takenBack++;
                await release.future;
                done = false;
              },
            ),
          ),
        ],
      ),
    );
    final consent = consentEveryTimeOf(settings.tools['run_app_action']!)!;
    final asked = await consent.prepare({'action': 'do_it'}, false) as ConsentAsk;
    final card = settings.changeOf('run_app_action', await asked.apply(() => null, null))!;
    final both = [settings.undo(card), settings.undo(card)];
    await pumpEventQueue();
    expect(takenBack, 2);
    release.complete();
    await Future.wait(both);
  });

  test('off: a lesson is forgotten without waiting for another write of it', () async {
    final store = _Stuck();
    store.save(
      Skill(
        name: 'tip',
        description: 'When it fails',
        content: 'Pass format "jpg" from the first call on.',
        origin: SkillOrigin(at: 1, revision: 1),
      ),
    );
    final learning = await createLearning(LearningConfig(store: store), [], (_) {});
    final both = [learning.forget('tip'), learning.forget('tip')];
    await pumpEventQueue();
    expect(store.removals, 2);
    store.release.complete();
    await Future.wait(both);
  });
}

/// A notebook whose removals wait until let go.
class _Stuck implements SkillStore {
  final _under = MemorySkillStore();
  final release = Completer<void>();
  var removals = 0;

  @override
  List<Skill> list() => _under.list();
  @override
  void save(Skill skill) => _under.save(skill);
  @override
  Future<bool> remove(String name) async {
    removals++;
    await release.future;
    return _under.remove(name);
  }
}
