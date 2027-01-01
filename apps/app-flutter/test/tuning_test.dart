// A model's fine settings (`app/tuning.dart`) and the helpers on other providers' models
// (`app/helpers.dart`): pure, the app's rules.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_app/app/helpers.dart';
import 'package:dudko_agent_app/app/tuning.dart';
import 'package:dudko_agent_app/settings/demo_settings.dart';
import 'package:flutter_test/flutter_test.dart';

ModelInfo m(String id, {int? window, bool tools = true, bool assumed = false}) =>
    ModelInfo(id: id, label: id, tools: tools, contextWindow: window, windowAssumed: assumed);

ProviderModelSpec spec(String model) => ProviderModelSpec(providerType: 'google', model: model);

void main() {
  group('fine settings', () {
    test('checkNumber: separators ignored, whole numbers within the bounds', () {
      expect(checkNumber('window', '50,000').value, 50000);
      expect(checkNumber('window', '1 000 000').value, 1000000);
      // Not 25: a separator only between groups of three digits.
      expect(checkNumber('window', '2.5').error, 'number');
      expect(checkNumber('window', '20.480').value, 20480);
      expect(checkNumber('window', 'lots').error, 'number');
      expect(checkNumber('window', '-5').error, 'number');
      expect(checkNumber('window', '1.5e9').error, 'number');
      expect(checkNumber('window', '100').error, 'range');
      expect(checkNumber('window', '2048').value, 2048);
      expect(checkNumber('window', '10000001').error, 'range');
      expect(checkNumber('outputCap', '255').error, 'range');
      expect(checkNumber('budget', '128000').value, 128000);
    });

    test('a stored record is read field by field: out of bounds or of another shape is Auto', () {
      final t = ModelTuning.parse({
        'window': 1,
        'thinking': {'budget': 2000},
        'outputCap': 4096,
        'tools': 'telepathy',
      })!;
      expect(t.window, isNull);
      expect(t.thinking, 'budget');
      expect(t.budget, 2000);
      expect(t.outputCap, 4096);
      expect(t.tools, isNull);
      expect(ModelTuning.parse({'thinking': 'loud'}), isNull);
      expect(
        ModelTuning.parse({
          'thinking': {'budget': 10},
        }),
        isNull,
      );
      expect(ModelTuning.parse('x'), isNull);
      final all = parseTunings({
        'google|gemini-x': {'window': 50000},
        'nobar': {'window': 50000},
        '|lead': {'window': 50000},
        'trail|': {'window': 50000},
        'google|${'y' * 201}': {'window': 50000},
        'google|empty': {'window': 'no'},
      });
      expect(all.keys, ['google|gemini-x']);
    });

    test('withTuning: a patch over the stored, null back to Auto, an empty model taken out', () {
      var all = withTuning(const {}, 'google', 'g', {'window': 50000});
      all = withTuning(all, 'google', 'g', {'thinking': 'low', 'outputCap': 999999999});
      expect(all['google|g']!.toJson(), {'window': 50000, 'thinking': 'low'});
      all = withTuning(all, 'google', 'g', {
        'thinking': {'budget': 4000},
      });
      expect(all['google|g']!.toJson()['thinking'], {'budget': 4000});
      all = withTuning(all, 'google', 'g', {'window': null, 'thinking': null});
      expect(all, isEmpty);
    });

    test('tuneModel: the typed window, never over the listed one; the tool way', () {
      final listed = m('a', window: 100000);
      expect(tuneModel(listed, const ModelTuning(window: 50000)).contextWindow, 50000);
      expect(tuneModel(listed, const ModelTuning(window: 500000)).contextWindow, 100000);
      expect(windowSourceOf(listed, const ModelTuning(window: 500000)), 'clamped');
      expect(windowSourceOf(listed, const ModelTuning(window: 50000)), 'yours');
      expect(windowSourceOf(listed, null), 'provider');
      // An assumed window is no limit: the person's is taken as typed.
      final assumed = m('b', window: 8192, assumed: true);
      expect(windowSourceOf(assumed, null), 'assumed');
      final t = tuneModel(assumed, const ModelTuning(window: 32768));
      expect(t.contextWindow, 32768);
      expect(t.windowAssumed, isFalse);
      expect(tuneModel(listed, const ModelTuning(tools: 'prompted')).tools, isFalse);
      expect(tuneModel(m('c', tools: false), const ModelTuning(tools: 'native')).tools, isTrue);
      expect(identical(tuneModel(listed, null), listed), isTrue);
    });

    test('levels above High: by provider and model', () {
      expect(levelsAbove('anthropic', 'claude-x'), ['xhigh', 'max']);
      expect(levelsAbove('openai', 'gpt-x'), ['xhigh', 'max']);
      expect(levelsAbove('google', 'gemini-4-neon'), ['xhigh']);
      expect(levelsAbove('google', 'gemini-2.5-pro'), isEmpty);
      expect(levelsAbove('deepseek', 'deepseek-chat'), isEmpty);
    });

    RolePicks picksOf(ModelInfo smart, ModelInfo medium) => RolePicks(
      RolePick(smart, const PickReason('r'), 'google'),
      RolePick(medium, const PickReason('r'), 'google'),
      RolePick(medium, const PickReason('r'), 'google'),
    );

    test('tuneConfig: per stage the thinking and cap of its role\'s model', () {
      final base = AgentConfig(model: spec('b'));
      final picks = picksOf(m('a'), m('b'));
      final c = tuneConfig(
        base,
        picks: picks,
        tunings: {
          'google|a': const ModelTuning(thinking: 'max', outputCap: 9000),
          'google|b': const ModelTuning(thinking: 'off'),
        },
        window: 8000,
      );
      // Max is not Gemini 2's: High. The cap never over the window.
      expect(c.stageThinking!['planner'], 'high');
      expect(c.stageThinking!['synthesizer'], 'high');
      expect(c.stageThinking!['executor'], 'none');
      // The replanner runs on the planner's model (both cores): Smart's.
      expect(c.stageThinking!['replanner'], 'high');
      expect(c.limits!.perCall!.replanner, 8000);
      expect(c.limits!.perCall!.planner, 8000);
      expect(c.limits!.perCall!.executor, isNull);
      // The chat's own thinking chip wins over the models'.
      final chip = tuneConfig(
        base,
        picks: picks,
        tunings: {'google|a': const ModelTuning(thinking: 'low')},
        window: 8000,
        chatThinking: true,
      );
      expect(identical(chip, base), isTrue);
      expect(identical(tuneConfig(base, picks: picks, tunings: const {}, window: 1), base), isTrue);
    });

    group('a role\'s thinking', () {
      final base = AgentConfig(model: spec('b'), limits: const TokenLimits(maxTotalTokens: 9000));
      final picks = picksOf(m('a'), m('b'));
      AgentConfig tune(
        Map<String, String> roles, {
        Map<String, ModelTuning> tunings = const {},
        bool chat = false,
        RolePicks? on,
      }) => tuneConfig(
        base,
        picks: on ?? picks,
        tunings: tunings,
        roleTuning: roles,
        window: 100000,
        chatThinking: chat,
      );

      test('only the stages of its role, and nothing else moves', () {
        final smart = tune({'smart': 'low'});
        expect(smart.stageThinking, {'planner': 'low', 'synthesizer': 'low', 'replanner': 'low'});
        expect(identical(smart.limits, base.limits), isTrue);
        final medium = tune({'medium': 'off'});
        expect(medium.stageThinking, {'executor': 'none'});
      });

      test('over its model\'s setting; the other role keeps its model\'s', () {
        final c = tune(
          {'smart': 'low'},
          tunings: {
            'google|a': const ModelTuning(thinking: 'budget', budget: 4000),
            'google|b': const ModelTuning(thinking: 'medium'),
          },
        );
        expect(c.stageThinking!['planner'], 'low');
        expect(c.stageThinking!['executor'], 'medium');
      });

      test('under the chat\'s chip', () {
        expect(identical(tune({'smart': 'low', 'medium': 'high'}, chat: true), base), isTrue);
      });

      test('nothing set: the config itself', () {
        expect(identical(tune(const {}), base), isTrue);
      });

      test('clamped to what the role\'s model takes; the stored level stays', () {
        const roles = {'smart': 'max'};
        expect(tune(roles).stageThinking!['planner'], 'high');
        final claude = RolePicks(
          RolePick(m('claude-x'), const PickReason('r'), 'anthropic'),
          RolePick(m('b'), const PickReason('r'), 'google'),
          RolePick(m('b'), const PickReason('r'), 'google'),
        );
        expect(tune(roles, on: claude).stageThinking!['planner'], 'max');
        expect(roles, {'smart': 'max'});
      });

      test('stored: levels of the two roles only', () {
        expect(parseRoleTuning(null), isEmpty);
        expect(parseRoleTuning('high'), isEmpty);
        expect(
          parseRoleTuning({
            'smart': {'thinking': 'high'},
            'medium': {'thinking': 'budget'},
            'cheap': {'thinking': 'low'},
          }),
          {'smart': 'high'},
        );
        expect(
          parseRoleTuning({
            'smart': 'high',
            'medium': {'thinking': 'off'},
          }),
          {'medium': 'off'},
        );
        expect(withRoleThinking({'smart': 'high'}, 'medium', 'low'), {
          'smart': {'thinking': 'high'},
          'medium': {'thinking': 'low'},
        });
        expect(withRoleThinking({'smart': 'high'}, 'smart', null), isEmpty);
        expect(
          DemoSettings({
            'roleTuning': {
              'smart': {'thinking': 'high'},
              'cheap': {'thinking': 'low'},
            },
          }).roleTuning,
          {'smart': 'high'},
        );
        // Nothing else is written to the database.
        expect(
          storableSettings({
            'roleTuning': {
              'smart': {'thinking': 'high', 'key': 'sk-fake'},
              'cheap': {'thinking': 'low'},
            },
          }),
          {
            'roleTuning': {
              'smart': {'thinking': 'high'},
            },
          },
        );
      });
    });

    test('your own server: the ceiling for a thinking stage, the other limits kept', () {
      final base = AgentConfig(
        model: spec('m'),
        limits: const TokenLimits(maxTotalTokens: 9000, perCall: PerCallLimits(executor: 512)),
      );
      RolePick on(String provider) => RolePick(m('x'), const PickReason('r'), provider);
      final cloud = RolePicks(on('google'), on('google'), on('google'));
      expect(identical(ownServerConfig(base, picks: cloud), base), isTrue);
      expect(identical(ownServerConfig(base, picks: null), base), isTrue);
      // The roles the stages run on (`stageRole`): Smart or Balanced, not Fast alone.
      for (final picks in [
        RolePicks(on('local:main'), on('google'), on('google')),
        RolePicks(on('google'), on('local:main'), on('google')),
      ]) {
        final own = ownServerConfig(base, picks: picks).limits!;
        expect(
          (own.whenThinking, own.maxTotalTokens, own.perCall?.executor),
          ('ceiling', 9000, 512),
        );
      }
      final fast = RolePicks(on('google'), on('google'), on('local:main'));
      expect(identical(ownServerConfig(base, picks: fast), base), isTrue);
      // Without roles: the chosen model's own server.
      expect(ownServerConfig(base, picks: null, server: true).limits?.whenThinking, 'ceiling');
    });

    test('a budget that leaves no room for the answer is High', () {
      final base = AgentConfig(model: spec('b'));
      final picks = picksOf(m('a'), m('b'));
      Object? planner(int budget, {int? cap}) => tuneConfig(
        base,
        picks: picks,
        tunings: {'google|a': ModelTuning(thinking: 'budget', budget: budget, outputCap: cap)},
        window: 100000,
      ).stageThinking!['planner'];
      final kept = planner(4000)! as ThinkingConfig;
      expect(kept.budgetTokens, 4000);
      expect(kept.level, 'high');
      expect(planner(50000), 'high', reason: 'half the window');
      expect(planner(4000, cap: 4000), 'high', reason: 'the cap');
    });

    test('Auto\'s output cap: a share of the window, none while the model thinks', () {
      expect(autoCaps('gemini-2.5-pro', const ModelTuning(), 100000), isNull);
      final caps = autoCaps('gemini-2.0-flash', const ModelTuning(), 100000)!;
      expect(caps.answer, greaterThan(0));
      expect(caps.step, greaterThan(0));
      expect(autoCaps('gemini-2.0-flash', const ModelTuning(thinking: 'low'), 100000), isNull);
      expect(autoCaps('gemini-2.5-pro', const ModelTuning(thinking: 'off'), 100000), isNotNull);
    });
  });

  group('ask_model', () {
    final google = (
      provider: 'google',
      models: [
        m('gemini-2.5-pro', window: 1000000),
        m('gemini-2.5-flash', window: 1000000),
        m('gemini-2.5-flash-lite', window: 1000000),
      ],
    );
    final anthropic = (
      provider: 'anthropic',
      models: [
        m('claude-opus-4-1', window: 200000),
        m('claude-sonnet-4-5', window: 200000),
        m('claude-haiku-4-5', window: 200000),
      ],
    );
    String label(String p) => p == 'google' ? 'Google AI' : 'Anthropic';

    test('profiles only with more than one provider: deep, fast and one per provider', () {
      expect(helperProfiles([google], label), isEmpty);
      final profiles = helperProfiles([google, anthropic], label);
      expect(profiles.map((p) => p.name), ['deep', 'fast', 'gemini', 'claude']);
      final claude = profiles.last;
      expect(claude.provider, 'anthropic');
      expect(claude.description, contains('ask Claude to check this'));
      expect(profiles.first.description, startsWith('The strongest model available: '));
    });

    test('a helper\'s config: no tools, no memory, the loop bounded, autopilot', () {
      final c = helperConfig(spec('x'), window: 50000, prompted: true);
      expect(c.tools, isEmpty);
      expect(c.toolMode, 'prompted');
      expect(c.systemPrompt, helperInstruction);
      expect(c.toolApproval!.mode, ToolApprovalMode.autopilot);
      expect(c.subagents, isNull);
      expect(c.learning, isNull);
      expect(c.memory, isNull);
      expect(c.maxIterations, helperLimits.maxIterations);
      expect(c.maxToolCalls, helperLimits.maxToolCalls);
      expect(c.limits!.maxTotalTokens, helperLimits.maxTotalTokens);
      expect(c.compaction!.contextWindowTokens, 50000);
      expect(helperConfig(spec('x')).toolMode, isNull);
    });

    ToolCallOptions inRun(String id, {bool helper = false}) => ToolCallOptions(
      toolCallId: 't',
      agentRun: ToolRunContext(
        emit: (_) {},
        addUsage: (_, [_]) {},
        approve: (_, _, _, [_]) async {},
        runId: id,
        subagent: helper ? (id: 'h', depth: 1) : null,
      ),
    );

    test('GUARD: at most perRun per answer, counted by the run', () async {
      var calls = 0;
      final tool = limitPerRun(
        defineTool(
          description: 'x',
          inputSchema: const {'type': 'object'},
          execute: (_, _) async => ++calls,
        ),
        2,
      );
      await tool.execute!(const {}, inRun('a'));
      await tool.execute!(const {}, inRun('a'));
      await expectLater(
        () async => tool.execute!(const {}, inRun('a')),
        throwsA(predicate((e) => '$e'.contains(helpersUsedUp(2)))),
      );
      expect(calls, 2);
      await tool.execute!(const {}, inRun('b'));
      expect(calls, 3, reason: 'another answer counts afresh');
    });

    test('GUARD: a helper the model started cannot ask another model', () async {
      var calls = 0;
      final tool = limitPerRun(
        defineTool(
          description: 'x',
          inputSchema: const {'type': 'object'},
          execute: (_, _) async => ++calls,
        ),
        4,
      );
      await expectLater(
        () async => tool.execute!(const {}, inRun('c', helper: true)),
        throwsA(predicate((e) => '$e'.contains(noHelperInHelper))),
      );
      expect(calls, 0);
    });

    test('the tool: profiles for the model, read-only to start, none without profiles', () {
      final profiles = helperProfiles([google, anthropic], label);
      final tool = helperToolOf(
        profiles,
        specOf: (p) => ProviderModelSpec(
          providerType: p.provider,
          model: p.model.id,
          credentialRef: p.provider,
        ),
        credentials: null,
        tools: const {},
      )!;
      expect(tool.readOnly, isTrue);
      expect(tool.description, contains('At most 4 per answer'));
      for (final n in ['deep', 'fast', 'gemini', 'claude']) {
        expect(tool.description, contains('- $n: '));
      }
      expect(
        helperToolOf(const [], specOf: (_) => null, credentials: null, tools: const {}),
        isNull,
      );
      expect(
        helperToolOf(profiles, specOf: (_) => null, credentials: null, tools: const {}),
        isNull,
        reason: 'no model could be built',
      );
    });
  });
}
