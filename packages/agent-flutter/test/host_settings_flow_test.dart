// The agent sets up its own app over the real Dart core and a scripted model: the request reaches
// the chat's state with what would change, "Always allow" of another tool does not answer it, a
// refusal writes nothing, and the change's line can be drawn from the tool's result.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent/host_settings.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/scripted_model.dart';

Future<void> _until(bool Function() ok, String what) async {
  final end = DateTime.now().add(const Duration(seconds: 10));
  while (!ok()) {
    if (DateTime.now().isAfter(end)) fail('timed out waiting for $what');
    await Future<void>.delayed(const Duration(milliseconds: 10));
  }
}

void main() {
  late ScriptedModel model;
  late ProviderCredentialStore credentials;
  setUpAll(() async => model = await ScriptedModel.start());
  tearDownAll(() => model.close());
  setUp(() async {
    credentials = ProviderCredentialStore(MemoryVaultForTests());
    await credentials.saveKey(
      ref: 'local',
      providerType: 'openai-compatible',
      baseURL: model.baseURL,
      apiKey: 'sk-test',
    );
  });

  test('a change is asked with its own words, even after "Always allow" elsewhere', () async {
    var theme = 'light';
    var notes = 0;
    final host = createHostSettings(
      HostSettingsDeclaration(
        settings: [
          HostSetting.choice(
            id: 'appearance',
            label: 'Appearance',
            choices: () => const [HostChoice('light', 'Light'), HostChoice('dark', 'Dark')],
            read: () => theme,
            write: (v) => theme = v,
          ),
        ],
      ),
    );
    model.use({
      'rules': [
        {
          'when': {'toolResults': 0},
          'reply': {
            'toolCalls': [
              {
                'name': 'write_note',
                'args': {'text': 'first'},
              },
            ],
          },
        },
        {
          'when': {'toolResults': 1},
          'reply': {
            'toolCalls': [
              {
                'name': 'set_app_setting',
                'args': {'setting': 'appearance', 'value': 'dark'},
              },
            ],
          },
        },
      ],
      'fallback': {'text': 'Done.'},
    });
    final c = LocalAgentController(
      AgentConfig(
        model: ProviderModelSpec(
          providerType: 'openai-compatible',
          model: 'conformance',
          baseURL: model.baseURL,
          credentialRef: 'local',
        ),
        credentials: credentials,
        planning: false,
        synthesize: false,
        toolApproval: const ToolApprovalConfig(mode: ToolApprovalMode.askWrites),
        tools: {
          'write_note': defineTool(
            description: 'Save a note.',
            readOnly: false,
            inputSchema: const {
              'type': 'object',
              'properties': {
                'text': {'type': 'string'},
              },
              'required': ['text'],
            },
            execute: (input, _) async {
              notes++;
              return {'saved': true};
            },
          ),
          ...host.tools,
        },
      ),
    );
    await _until(() => c.value.isReady, 'the agent');
    final run = c.run('Use the dark theme.');
    await _until(() => c.value.pendingApprovals.isNotEmpty, 'the note to be asked');
    expect(c.value.pendingApprovals.single.name, 'write_note');
    expect(c.value.pendingApprovals.single.change, isNull);
    c.approve(c.value.pendingApprovals.single.id, remember: true);

    await _until(
      () => c.value.pendingApprovals.any((a) => a.name == 'set_app_setting'),
      'the change to be asked',
    );
    final asked = c.value.pendingApprovals.single;
    final change = asked.change!;
    expect((change.kind, change.id, change.label), ('setting', 'appearance', 'Appearance'));
    expect(change.from?['text'], 'Light');
    expect(change.to?['text'], 'Dark');
    expect(theme, 'light', reason: 'nothing is written before the answer');
    // "Always allow" ticked for the change too: the core asks the next one all the same.
    c.approve(asked.id, remember: true);
    await run;
    expect(theme, 'dark');
    expect(notes, 1);

    final call = [
      for (final m in c.value.messages)
        for (final s in m.steps)
          for (final t in s.toolCalls)
            if (t.name == 'set_app_setting') t,
    ].single;
    final made = host.changeOf(call.name, call.output)!;
    expect((made.id, made.from?.value, made.to?.value), ('appearance', 'light', 'dark'));
    expect(await host.changeState(made), HostChangeState.applied);

    theme = 'light';
    model.use({
      'rules': [
        {
          'when': {'toolResults': 0},
          'reply': {
            'toolCalls': [
              {
                'name': 'set_app_setting',
                'args': {'setting': 'appearance', 'value': 'dark'},
              },
            ],
          },
        },
      ],
      'fallback': {'text': 'Kept.'},
    });
    c.reset();
    final again = c.run('Dark again.');
    await _until(() => c.value.pendingApprovals.isNotEmpty, 'the change to be asked again');
    expect(c.value.pendingApprovals.single.change?.id, 'appearance');
    c.deny(c.value.pendingApprovals.single.id, 'no');
    await again;
    expect(theme, 'light');
    c.dispose();
  });
}
